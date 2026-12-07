import { describe, expect, test } from "bun:test";
import { type GatewayEnv, handleGatewayRequest } from "../src/gateway";
import { clearJwksCache } from "../src/security";

const TEAM_DOMAIN = "example-team.cloudflareaccess.com";
const ACCESS_AUD = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const OTHER_AUD = "different-app-aud-should-fail";
const ALLOWED_EMAIL = "researcher@example.com";
const KID = "cf-access-key-2026";
const NOW_MS = 1_800_000_000_000;

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlJson(obj: unknown): string {
  return b64url(new TextEncoder().encode(JSON.stringify(obj)));
}

async function generateRsaPair() {
  const pair = (await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const pubJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as JsonWebKey & { kid?: string };
  pubJwk.kid = KID;
  return { privateKey: pair.privateKey, pubJwk };
}

async function signJwt(
  privateKey: CryptoKey,
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: "RS256", kid: KID, typ: "JWT" },
): Promise<string> {
  const signingInput = `${b64urlJson(header)}.${b64urlJson(payload)}`;
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(signingInput));
  return `${signingInput}.${b64url(new Uint8Array(sig))}`;
}

describe("Stacks & Referee Edge VPC Gateway Security", () => {
  test("redirects /research cleanly to Access-protected /archive/research/ leaking zero bytes", async () => {
    let originCalled = false;
    const env: GatewayEnv = {
      ORIGIN: { fetch: async () => { originCalled = true; return new Response("SECRET"); } } as any,
      ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
      ACCESS_AUD,
      ALLOWED_EMAIL,
      ALLOWED_ORIGIN: "https://example.com",
    };

    const res = await handleGatewayRequest(new Request("https://example.com/research"), env, { nowMs: NOW_MS });
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("https://example.com/archive/research/");
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(originCalled).toBe(false);

    const badPost = await handleGatewayRequest(
      new Request("https://example.com/research/api/chat", { method: "POST" }),
      env,
      { nowMs: NOW_MS },
    );
    expect(badPost.status).toBe(405);
    expect(originCalled).toBe(false);
  });

  test("fails closed with 503 leaking zero bytes when ACCESS_AUD is unset", async () => {
    clearJwksCache();
    let originCalled = false;
    const env: GatewayEnv = {
      ORIGIN: { fetch: async () => { originCalled = true; return new Response("SECRET"); } } as any,
      ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
      ACCESS_AUD: "",
      ALLOWED_EMAIL,
      ALLOWED_ORIGIN: "https://example.com",
    };

    const res = await handleGatewayRequest(new Request("https://example.com/archive/research/"), env, { nowMs: NOW_MS });
    expect(res.status).toBe(503);
    expect(originCalled).toBe(false);
    expect(res.headers.get("x-frame-options")).toBe("DENY");
  });

  test("blocks missing, alg:none, tampered, expired, wrong-AUD, and wrong-email JWTs", async () => {
    clearJwksCache();
    const { privateKey, pubJwk } = await generateRsaPair();
    const other = await generateRsaPair();
    const jwksFetcher = async () => [pubJwk];
    let originCalls = 0;

    const env: GatewayEnv = {
      ORIGIN: { fetch: async () => { originCalls++; return new Response("OK"); } } as any,
      ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
      ACCESS_AUD,
      ALLOWED_EMAIL,
      ALLOWED_ORIGIN: "https://example.com",
      GATEWAY_SECRET: "super-random-secret-256bit",
    };

    const basePayload = {
      iss: `https://${TEAM_DOMAIN}`,
      aud: [ACCESS_AUD],
      exp: Math.floor(NOW_MS / 1000) + 3600,
      nbf: Math.floor(NOW_MS / 1000) - 60,
      email: ALLOWED_EMAIL,
    };

    const badTokens: (string | null)[] = [
      null,
      "malformed.token",
      `${b64urlJson({ alg: "none", kid: KID })}.${b64urlJson(basePayload)}.`,
      await signJwt(other.privateKey, basePayload),
      await signJwt(privateKey, { ...basePayload, aud: [OTHER_AUD] }),
      await signJwt(privateKey, { ...basePayload, iss: "https://evil.cloudflareaccess.com" }),
      await signJwt(privateKey, { ...basePayload, exp: Math.floor(NOW_MS / 1000) - 5 }),
      await signJwt(privateKey, { ...basePayload, nbf: Math.floor(NOW_MS / 1000) + 500 }),
      await signJwt(privateKey, { ...basePayload, email: "attacker@gmail.com" }),
      await signJwt(privateKey, { ...basePayload, email: "" }),
    ];

    for (const tok of badTokens) {
      const headers = new Headers();
      if (tok) headers.set("Cf-Access-Jwt-Assertion", tok);
      const res = await handleGatewayRequest(
        new Request("https://example.com/archive/research/api/bootstrap", { headers }),
        env,
        { nowMs: NOW_MS, jwksFetcher },
      );
      expect(res.status).toBe(401);
    }
    expect(originCalls).toBe(0);
  });

  test("enforces same-origin CSRF, rewrites /archive/research cleanly, injects GATEWAY_SECRET, and preserves CSP", async () => {
    clearJwksCache();
    const { privateKey, pubJwk } = await generateRsaPair();
    const jwksFetcher = async () => [pubJwk];
    const validJwt = await signJwt(privateKey, {
      iss: `https://${TEAM_DOMAIN}`,
      aud: ACCESS_AUD,
      exp: Math.floor(NOW_MS / 1000) + 3600,
      email: "Researcher@example.com",
    });

    let seenUrl = "";
    let seenSecret = "";
    let seenJwt = "";

    const env: GatewayEnv = {
      ORIGIN: {
        fetch: async (req: Request) => {
          seenUrl = req.url;
          seenSecret = req.headers.get("x-stacks-gateway-secret") || "";
          seenJwt = req.headers.get("cf-access-jwt-assertion") || "";
          if (req.url.endsWith("/")) {
            return new Response("<html><body>Stacks</body></html>", { headers: { "content-type": "text/html" } });
          }
          return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
        },
      } as any,
      ACCESS_TEAM_DOMAIN: TEAM_DOMAIN,
      ACCESS_AUD,
      ALLOWED_EMAIL,
      ALLOWED_ORIGIN: "https://example.com",
      GATEWAY_SECRET: "gw-secret-256bit-test",
    };

    const resHtml = await handleGatewayRequest(
      new Request("https://example.com/archive/research/", { headers: { "Cf-Access-Jwt-Assertion": validJwt } }),
      env,
      { nowMs: NOW_MS, jwksFetcher },
    );
    expect(resHtml.status).toBe(200);
    expect(seenUrl).toBe("http://127.0.0.1:8000/");
    expect(seenSecret).toBe("gw-secret-256bit-test");
    expect(seenJwt).toBe(validJwt);
    expect(resHtml.headers.get("content-security-policy")).toContain("default-src 'self'");

    const resCsrf = await handleGatewayRequest(
      new Request("https://example.com/archive/research/api/chat", {
        method: "POST",
        headers: { "Cf-Access-Jwt-Assertion": validJwt, Origin: "https://evil.com", "Content-Type": "application/json" },
        body: JSON.stringify({ message: "hi" }),
      }),
      env,
      { nowMs: NOW_MS, jwksFetcher },
    );
    expect(resCsrf.status).toBe(403);

    const resPost = await handleGatewayRequest(
      new Request("https://example.com/archive/research/api/chat", {
        method: "POST",
        headers: { "Cf-Access-Jwt-Assertion": validJwt, Origin: "https://example.com", "Content-Type": "application/json" },
        body: JSON.stringify({ message: "hi" }),
      }),
      env,
      { nowMs: NOW_MS, jwksFetcher },
    );
    expect(resPost.status).toBe(200);
    expect(seenUrl).toBe("http://127.0.0.1:8000/api/chat");
  });
});
