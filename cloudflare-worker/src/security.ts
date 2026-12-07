/**
 * Defense-in-depth security layer for Stacks & Referee Edge Gateway.
 *
 * Enforces:
 *  1. Fail-closed Cloudflare Access RS256 JWT verification on EVERY route (HTML, JS/CSS assets, and API).
 *  2. Exact issuer, audience (AUD), expiry, not-before, and constant-time single-email match (`ALLOWED_EMAIL`).
 *  3. Strict same-origin CSRF enforcement on all mutating HTTP methods (POST / PATCH / DELETE).
 *  4. Request body size caps, strict CSP, HSTS, X-Frame-Options: DENY, no-store, noindex.
 *  5. Zero SSRF: strict HTTPS host allowlist for live academic API calls.
 */

export interface AccessPolicy {
  teamDomain: string;
  audience: string;
  email: string;
  allowedOrigin: string;
}

export type AuthVerdict =
  | { ok: true; email: string }
  | { ok: false; status: 401 | 403 | 503; reason: string };

export const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "DENY",
  "referrer-policy": "no-referrer",
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex, nofollow",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "permissions-policy": "camera=(), microphone=(), geolocation=()",
};

export const APP_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'self' blob:; object-src 'self' blob:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

export const MAX_MUTATION_BYTES = 256 * 1024; // 256 KiB hard ceiling

// In-isolate JWKS cache (refreshes every 10 min or immediately on unknown kid)
type JwkWithKid = JsonWebKey & { kid?: string };
let cachedJwks: { domain: string; fetchedAt: number; keys: JwkWithKid[] } | null = null;
const JWKS_TTL_MS = 10 * 60 * 1000;

export function clearJwksCache(): void {
  cachedJwks = null;
}

export function extractAssertion(request: Request): string | null {
  const hdr = request.headers.get("Cf-Access-Jwt-Assertion");
  if (hdr && hdr.trim().length > 0) return hdr.trim();
  return null;
}

export function validTeamDomain(teamDomain: string): boolean {
  return (
    teamDomain.length > 0 &&
    /^[A-Za-z0-9.-]+$/.test(teamDomain) &&
    teamDomain.endsWith(".cloudflareaccess.com") &&
    !teamDomain.includes("..")
  );
}

export function constantTimeEqual(a: string, b: string): boolean {
  const left = new TextEncoder().encode(a);
  const right = new TextEncoder().encode(b);
  if (left.byteLength === 0 || right.byteLength === 0) return false;
  const maxLen = Math.max(left.byteLength, right.byteLength);
  let diff = left.byteLength ^ right.byteLength;
  for (let i = 0; i < maxLen; i++) {
    diff |= (left[i] ?? 0) ^ (right[i] ?? 0);
  }
  return diff === 0;
}

function audienceMatches(aud: unknown, expected: string): boolean {
  if (!expected) return false;
  if (typeof aud === "string") return constantTimeEqual(aud, expected);
  if (Array.isArray(aud)) {
    return aud.some((item) => typeof item === "string" && constantTimeEqual(item, expected));
  }
  return false;
}

export function claimsAllow(payload: unknown, policy: AccessPolicy, nowMs: number): boolean {
  if (!payload || typeof payload !== "object") return false;
  const rec = payload as Record<string, unknown>;
  if (typeof rec.iss !== "string" || !constantTimeEqual(rec.iss, `https://${policy.teamDomain}`)) {
    return false;
  }
  if (!audienceMatches(rec.aud, policy.audience)) return false;
  if (typeof rec.exp !== "number" || !Number.isFinite(rec.exp) || rec.exp * 1000 <= nowMs) {
    return false;
  }
  if (typeof rec.nbf === "number" && rec.nbf * 1000 > nowMs) {
    return false;
  }
  // Reject service-token / non-human identities explicitly — require human Google email!
  if (typeof rec.email !== "string" || rec.email.trim() === "") return false;
  return constantTimeEqual(rec.email.toLowerCase(), policy.email.toLowerCase());
}

export type JwksFetcher = (teamDomain: string) => Promise<JwkWithKid[]>;

async function defaultFetchJwks(teamDomain: string): Promise<JwkWithKid[]> {
  const res = await fetch(`https://${teamDomain}/cdn-cgi/access/certs`, {
    redirect: "manual",
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) throw new Error(`jwks_http_${res.status}`);
  const data = (await res.json()) as { keys?: JwkWithKid[] };
  return Array.isArray(data.keys) ? data.keys : [];
}

async function resolveJwk(
  teamDomain: string,
  kid: string,
  nowMs: number,
  fetcher: JwksFetcher,
): Promise<JwkWithKid | null> {
  if (cachedJwks && cachedJwks.domain === teamDomain && nowMs - cachedJwks.fetchedAt < JWKS_TTL_MS) {
    const hit = cachedJwks.keys.find((k) => k.kid === kid);
    if (hit) return hit;
  }
  const keys = await fetcher(teamDomain);
  cachedJwks = { domain: teamDomain, fetchedAt: nowMs, keys };
  return keys.find((k) => k.kid === kid) ?? null;
}

function base64UrlDecode(segment: string): Uint8Array {
  if (!/^[A-Za-z0-9\-_]+$/.test(segment)) throw new Error("invalid_b64url");
  const padded = segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(segment.length / 4) * 4, "=");
  const bin = atob(padded);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function parseJsonSegment(segment: string): unknown {
  return JSON.parse(new TextDecoder().decode(base64UrlDecode(segment)));
}

export async function verifyAccessJwt(
  jwt: string | null,
  policy: AccessPolicy,
  nowMs: number,
  jwksFetcher: JwksFetcher = defaultFetchJwks,
): Promise<AuthVerdict> {
  // FAIL CLOSED if Access AUD or policy is not configured!
  if (!policy.audience || policy.audience.trim() === "" || policy.audience.startsWith("PENDING_")) {
    return { ok: false, status: 503, reason: "access_aud_not_configured" };
  }
  if (!policy.email || !validTeamDomain(policy.teamDomain)) {
    return { ok: false, status: 503, reason: "access_policy_misconfigured" };
  }
  if (!jwt) {
    return { ok: false, status: 401, reason: "missing_access_jwt" };
  }

  try {
    const parts = jwt.split(".");
    if (parts.length !== 3) return { ok: false, status: 401, reason: "malformed_jwt" };

    const header = parseJsonSegment(parts[0]) as Record<string, unknown>;
    const payload = parseJsonSegment(parts[1]) as Record<string, unknown>;

    // Strictly enforce RS256 only (blocks alg:none & HS256 confusion attacks)
    if (!header || header.alg !== "RS256" || typeof header.kid !== "string" || header.kid.length === 0) {
      return { ok: false, status: 401, reason: "invalid_jwt_header" };
    }

    const jwk = await resolveJwk(policy.teamDomain, header.kid, nowMs, jwksFetcher);
    if (!jwk) return { ok: false, status: 401, reason: "unknown_signing_key" };

    const cryptoKey = await crypto.subtle.importKey(
      "jwk",
      jwk,
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"],
    );

    const validSig = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      cryptoKey,
      base64UrlDecode(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
    );
    if (!validSig) return { ok: false, status: 401, reason: "invalid_signature" };

    if (!claimsAllow(payload, policy, nowMs)) {
      return { ok: false, status: 401, reason: "claims_rejected" };
    }

    return { ok: true, email: String(payload.email) };
  } catch {
    return { ok: false, status: 401, reason: "jwt_verification_error" };
  }
}

/**
 * Same-Origin CSRF gate for all state-mutating requests (POST, PATCH, PUT, DELETE).
 */
export function enforceSameOrigin(request: Request, allowedOrigin: string): boolean {
  const method = request.method.toUpperCase();
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") return true;

  const origin = request.headers.get("Origin");
  const fetchSite = request.headers.get("Sec-Fetch-Site");

  if (origin) {
    return constantTimeEqual(origin, allowedOrigin);
  }
  if (fetchSite) {
    return fetchSite === "same-origin";
  }
  // Reject ambiguous cross-site mutations lacking Origin & Sec-Fetch-Site
  return false;
}

export function isLocalDevBypassAllowed(request: Request, flag?: string): boolean {
  if (flag !== "true") return false;
  try {
    const u = new URL(request.url);
    return u.hostname === "127.0.0.1" || u.hostname === "localhost";
  } catch {
    return false;
  }
}

export function withSecurityHeaders(res: Response, includeCsp = false): Response {
  const headers = new Headers(res.headers);
  const ctype = (headers.get("content-type") || "").toLowerCase();
  for (const [k, v] of Object.entries(SECURITY_HEADERS)) {
    headers.set(k, v);
  }
  if (ctype.includes("application/pdf")) {
    headers.set("x-frame-options", "SAMEORIGIN");
  }
  if (ctype.includes("text/event-stream")) {
    headers.set("cache-control", "private, no-cache, no-store");
    headers.set("x-accel-buffering", "no");
  }
  if (includeCsp) {
    headers.set("content-security-policy", APP_CSP);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export function secureJson(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...SECURITY_HEADERS,
      "content-type": "application/json; charset=utf-8",
    },
  });
}

export function secureError(status: number, error: string, detail?: string): Response {
  return secureJson(detail ? { error, detail } : { error }, status);
}
