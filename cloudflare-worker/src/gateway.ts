/**
 * Hardened Edge Gateway Worker mounted at:
 *  - <ALLOWED_ORIGIN>/archive/research (& /archive/research/*) — protected by Cloudflare Access Google Sign-In (ALLOWED_EMAIL ONLY)
 *  - <ALLOWED_ORIGIN>/research (& /research/*) — clean 302 redirect into the Access-protected /archive/research/ mount
 *
 * Security architecture (Zero Trust + Private Workers VPC Tunnel):
 *  1. Fail-closed RS256 Cloudflare Access JWT verification on EVERY request (HTML, JS/CSS, API)
 *     for `ALLOWED_EMAIL` ONLY (fails closed 503 if ACCESS_AUD is unset).
 *  2. Strict Same-Origin CSRF gate on all state-mutating HTTP methods.
 *  3. Hard request size caps (256 KiB JSON / 25 MiB PDF uploads).
 *  4. Injects 256-bit encrypted GATEWAY_SECRET header and forwards ONLY verified traffic
 *     over private Cloudflare Workers VPC binding (`env.ORIGIN`) -> local FastAPI (`127.0.0.1:8000`),
 *     which independently re-verifies BOTH the gateway secret AND the Cloudflare Access RS256 JWT!
 */

import {
  type AccessPolicy,
  enforceSameOrigin,
  extractAssertion,
  type JwksFetcher,
  MAX_MUTATION_BYTES,
  SECURITY_HEADERS,
  secureError,
  verifyAccessJwt,
  withSecurityHeaders,
} from "./security";

export interface GatewayEnv {
  ORIGIN: Fetcher;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  ALLOWED_EMAIL: string;
  ALLOWED_ORIGIN: string;
  GATEWAY_SECRET?: string;
}

const PROTECTED_MOUNT = "/archive/research";
const SHORT_MOUNT = "/research";
const MAX_PDF_BYTES = 25 * 1024 * 1024;

export function gatewayPolicyFromEnv(env: GatewayEnv): AccessPolicy {
  return {
    teamDomain: (env.ACCESS_TEAM_DOMAIN || "").trim(),
    audience: (env.ACCESS_AUD || "").trim(),
    email: (env.ALLOWED_EMAIL || "").trim(),
    allowedOrigin: (env.ALLOWED_ORIGIN || "").trim().replace(/\/+$/, ""),
  };
}

function stripMount(pathname: string): string {
  for (const prefix of [PROTECTED_MOUNT, SHORT_MOUNT]) {
    if (pathname === prefix || pathname === `${prefix}/`) return "/";
    if (pathname.startsWith(`${prefix}/`)) return pathname.slice(prefix.length);
  }
  return pathname;
}

export async function handleGatewayRequest(
  request: Request,
  env: GatewayEnv,
  options?: { nowMs?: number; jwksFetcher?: JwksFetcher },
): Promise<Response> {
  const url = new URL(request.url);
  const policy = gatewayPolicyFromEnv(env);
  const nowMs = options?.nowMs ?? Date.now();

  // Clean shortcut: /research -> 302 into Cloudflare-Access-gated /archive/research/
  // Leaks zero app bytes; Cloudflare Access immediately enforces Google Sign-In on /archive/research/!
  if (url.pathname === SHORT_MOUNT || url.pathname.startsWith(`${SHORT_MOUNT}/`)) {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return secureError(405, "method_not_allowed");
    }
    const suffix = url.pathname === SHORT_MOUNT ? "/" : url.pathname.slice(SHORT_MOUNT.length);
    return new Response(null, {
      status: 302,
      headers: {
        ...SECURITY_HEADERS,
        location: `${policy.allowedOrigin}${PROTECTED_MOUNT}${suffix}${url.search}`,
      },
    });
  }

  // LAYER 1: FAIL-CLOSED CLOUDFLARE ACCESS RS256 JWT VERIFICATION ON EVERY ROUTE
  const assertion = extractAssertion(request);
  const verdict = await verifyAccessJwt(assertion, policy, nowMs, options?.jwksFetcher);
  if (!verdict.ok) {
    return secureError(
      verdict.status,
      verdict.reason,
      verdict.status === 503
        ? "Cloudflare Access AUD is not configured yet; failing closed for safety."
        : "Google Sign-In via Cloudflare Access is required.",
    );
  }

  // LAYER 2: STRICT SAME-ORIGIN CSRF ENFORCEMENT ON ALL MUTATIONS
  if (!enforceSameOrigin(request, policy.allowedOrigin)) {
    return secureError(403, "csrf_origin_rejected", "Cross-origin state-mutating request rejected.");
  }

  // LAYER 3: PAYLOAD SIZE GUARD
  const method = request.method.toUpperCase();
  const upstreamPath = stripMount(url.pathname);
  if (method === "POST" || method === "PATCH" || method === "PUT") {
    const cap = upstreamPath === "/api/ingest/pdf" ? MAX_PDF_BYTES : MAX_MUTATION_BYTES;
    const cl = Number(request.headers.get("content-length") || "0");
    if (Number.isFinite(cl) && cl > cap) {
      return secureError(413, "payload_too_large", "Request exceeds maximum payload ceiling.");
    }
  }

  // LAYER 4: FORWARD VERIFIED REQUEST OVER PRIVATE CLOUDFLARE VPC TUNNEL TO LOCAL ORIGIN
  const upstreamUrl = `http://127.0.0.1:8000${upstreamPath}${url.search}`;
  const fwdHeaders = new Headers();
  for (const h of [
    "accept",
    "content-type",
    "content-length",
    "origin",
    "sec-fetch-site",
    "cf-access-jwt-assertion",
    "cf-ray",
    "cf-connecting-ip",
  ]) {
    const val = request.headers.get(h);
    if (val) fwdHeaders.set(h, val);
  }
  fwdHeaders.set("x-forwarded-host", url.host);
  fwdHeaders.set("x-forwarded-proto", "https");
  if (env.GATEWAY_SECRET && env.GATEWAY_SECRET.trim()) {
    fwdHeaders.set("x-stacks-gateway-secret", env.GATEWAY_SECRET.trim());
  }

  try {
    const init: RequestInit = {
      method,
      headers: fwdHeaders,
      redirect: "manual",
    };
    if (method !== "GET" && method !== "HEAD") {
      init.body = request.body;
    }
    const upstreamRes = await env.ORIGIN.fetch(new Request(upstreamUrl, init));
    const isHtml = (upstreamRes.headers.get("content-type") || "").toLowerCase().includes("text/html");
    return withSecurityHeaders(upstreamRes, isHtml);
  } catch {
    return secureError(
      503,
      "origin_tunnel_offline",
      "Your authenticated local Stacks & Referee machine tunnel is currently offline. Start the local tunnel on your PC to connect.",
    );
  }
}

export default {
  async fetch(request: Request, env: GatewayEnv): Promise<Response> {
    return handleGatewayRequest(request, env);
  },
} satisfies ExportedHandler<GatewayEnv>;
