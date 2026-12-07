"""
Defense-in-depth security layer for Stacks & Referee exposed via Cloudflare Tunnel + Access.

Enforces on EVERY route (HTML, JS/CSS assets, and /api/*):
  1. Fail-closed Cloudflare Access RS256 JWT verification (`Cf-Access-Jwt-Assertion`)
     validating `alg == RS256`, `kid`, RSA signature via Cloudflare Access JWKS,
     `iss`, `aud`, `exp`, `nbf`, and constant-time single-email match (`ALLOWED_EMAIL`).
  2. Never trusts loopback TCP IP (`127.0.0.1`) alone because `cloudflared` forwards
     internet traffic over loopback! Public/tunneled traffic is ALWAYS fail-closed.
  3. Strict same-origin CSRF enforcement on all state-mutating methods (POST/PATCH/PUT/DELETE).
  4. Hard payload caps (256 KiB JSON, 25 MiB PDF uploads) and SSRF host allowlist.
  5. Strict CSP, HSTS, X-Frame-Options: DENY, no-store, noindex, no-referrer.
"""

from __future__ import annotations

import hmac
import json
import os
import re
import time
from dataclasses import dataclass
from typing import Any, Awaitable, Callable, Dict, List, Optional, Tuple
from urllib.parse import urlparse

import httpx
import jwt
from jwt.algorithms import RSAAlgorithm
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import JSONResponse, Response

SECURITY_HEADERS: Dict[str, str] = {
    "x-content-type-options": "nosniff",
    "x-frame-options": "DENY",
    "referrer-policy": "no-referrer",
    "cache-control": "private, no-store",
    "x-robots-tag": "noindex, nofollow",
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "permissions-policy": "camera=(), microphone=(), geolocation=()",
}

APP_CSP = (
    "default-src 'self'; "
    "script-src 'self'; "
    "style-src 'self' 'unsafe-inline'; "
    "img-src 'self' data: blob:; "
    "font-src 'self' data:; "
    "connect-src 'self'; "
    "frame-src 'self' blob:; "
    "object-src 'self' blob:; "
    "base-uri 'none'; "
    "frame-ancestors 'none'; "
    "form-action 'self'"
)

MAX_JSON_BYTES = 256 * 1024  # 256 KiB
MAX_PDF_BYTES = 25 * 1024 * 1024  # 25 MiB

ALLOWED_ACADEMIC_HOSTS = frozenset({
    "api.openalex.org",
    "export.arxiv.org",
    "arxiv.org",
    "api.semanticscholar.org",
})

ALLOWED_PDF_PREVIEW_HOSTS = frozenset({
    "arxiv.org",
    "export.arxiv.org",
    "aclanthology.org",
    "openreview.net",
    "proceedings.mlr.press",
    "ojs.aaai.org",
    "cdn.aaai.org",
    "proceedings.neurips.cc",
    "papers.nips.cc",
    "direct.mit.edu",
    "jmlr.org",
})


def assert_allowed_pdf_url(raw_url: str) -> str:
    parsed = urlparse(raw_url)
    if parsed.scheme != "https":
        raise ValueError("Only HTTPS academic PDF endpoints are allowed")
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_PDF_PREVIEW_HOSTS:
        raise ValueError(f"Blocked PDF preview host: {host}")
    return raw_url

JwksFetcher = Callable[[str], Awaitable[List[Dict[str, Any]]]]

_JWKS_CACHE: Dict[str, Tuple[float, List[Dict[str, Any]]]] = {}
_JWKS_TTL_SECONDS = 600.0


def clear_jwks_cache() -> None:
    _JWKS_CACHE.clear()


@dataclass(frozen=True)
class AccessPolicy:
    team_domain: str
    audience: str
    email: str
    allowed_origins: Tuple[str, ...]
    require_cf_access: bool
    gateway_secret: str = ""


def load_access_policy() -> AccessPolicy:
    team_domain = os.environ.get("ACCESS_TEAM_DOMAIN", "").strip()
    audience = os.environ.get("ACCESS_AUD", "").strip()
    email = os.environ.get("ALLOWED_EMAIL", "").strip()
    raw_origins = os.environ.get("ALLOWED_ORIGINS", "")
    allowed_origins = tuple(o.strip().rstrip("/") for o in raw_origins.split(",") if o.strip())
    require_cf_access = os.environ.get("STACKS_REQUIRE_CF_ACCESS", "1").strip() != "0"
    gateway_secret = os.environ.get("STACKS_GATEWAY_SECRET", "").strip()
    return AccessPolicy(
        team_domain=team_domain,
        audience=audience,
        email=email,
        allowed_origins=allowed_origins,
        require_cf_access=require_cf_access,
        gateway_secret=gateway_secret,
    )


def valid_team_domain(team_domain: str) -> bool:
    return bool(
        team_domain
        and re.fullmatch(r"[A-Za-z0-9.-]+", team_domain)
        and team_domain.endswith(".cloudflareaccess.com")
        and ".." not in team_domain
    )


def constant_time_equal(a: str, b: str) -> bool:
    left = a.encode("utf-8")
    right = b.encode("utf-8")
    if not left or not right:
        return False
    return hmac.compare_digest(left, right)


def assert_allowed_academic_url(raw_url: str) -> str:
    parsed = urlparse(raw_url)
    if parsed.scheme != "https":
        raise ValueError("Only HTTPS academic endpoints are allowed")
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_ACADEMIC_HOSTS:
        raise ValueError(f"Blocked academic host: {host}")
    return raw_url


async def default_fetch_jwks(team_domain: str) -> List[Dict[str, Any]]:
    if not valid_team_domain(team_domain):
        raise ValueError("Invalid Cloudflare Access team domain")
    url = f"https://{team_domain}/cdn-cgi/access/certs"
    async with httpx.AsyncClient(timeout=8.0, follow_redirects=False) as client:
        res = await client.get(url)
        if res.status_code != 200:
            raise RuntimeError(f"jwks_http_{res.status_code}")
        data = res.json()
        keys = data.get("keys")
        return keys if isinstance(keys, list) else []


async def _resolve_jwk(
    team_domain: str,
    kid: str,
    now_s: float,
    fetcher: JwksFetcher,
) -> Optional[Dict[str, Any]]:
    cached = _JWKS_CACHE.get(team_domain)
    if cached and (now_s - cached[0]) < _JWKS_TTL_SECONDS:
        for k in cached[1]:
            if k.get("kid") == kid:
                return k
    keys = await fetcher(team_domain)
    _JWKS_CACHE[team_domain] = (now_s, keys)
    for k in keys:
        if k.get("kid") == kid:
            return k
    return None


def _audience_matches(aud: Any, expected: str) -> bool:
    if not expected:
        return False
    if isinstance(aud, str):
        return constant_time_equal(aud, expected)
    if isinstance(aud, list):
        return any(isinstance(x, str) and constant_time_equal(x, expected) for x in aud)
    return False


async def verify_access_jwt(
    token: Optional[str],
    policy: AccessPolicy,
    now_s: Optional[float] = None,
    jwks_fetcher: JwksFetcher = default_fetch_jwks,
) -> Tuple[bool, int, str]:
    """
    Returns (ok, http_status, email_or_reason).
    FAILS CLOSED whenever ACCESS_AUD or policy is missing or invalid.
    """
    if not policy.audience or policy.audience.startswith("PENDING_"):
        return False, 503, "access_aud_not_configured"
    if not policy.email or not valid_team_domain(policy.team_domain):
        return False, 503, "access_policy_misconfigured"
    if not token or not token.strip():
        return False, 401, "missing_access_jwt"

    now_val = float(now_s if now_s is not None else time.time())
    try:
        header = jwt.get_unverified_header(token)
        # Strictly enforce RS256 only (blocks alg:none & HS256 confusion attacks)
        if not isinstance(header, dict) or header.get("alg") != "RS256":
            return False, 401, "invalid_jwt_alg"
        kid = header.get("kid")
        if not isinstance(kid, str) or not kid.strip():
            return False, 401, "missing_jwt_kid"

        jwk_dict = await _resolve_jwk(policy.team_domain, kid, now_val, jwks_fetcher)
        if not jwk_dict:
            return False, 401, "unknown_signing_key"

        public_key = RSAAlgorithm.from_jwk(json.dumps(jwk_dict))
        payload = jwt.decode(
            token,
            key=public_key,
            algorithms=["RS256"],
            options={
                "verify_signature": True,
                "verify_exp": False,  # Verified explicitly with controllable now_val
                "verify_nbf": False,
                "verify_aud": False,
                "verify_iss": False,
            },
        )
        if not isinstance(payload, dict):
            return False, 401, "invalid_payload"

        iss = payload.get("iss")
        if not isinstance(iss, str) or not constant_time_equal(iss, f"https://{policy.team_domain}"):
            return False, 401, "invalid_issuer"

        if not _audience_matches(payload.get("aud"), policy.audience):
            return False, 401, "invalid_audience"

        exp = payload.get("exp")
        if not isinstance(exp, (int, float)) or float(exp) <= now_val:
            return False, 401, "token_expired"

        nbf = payload.get("nbf")
        if isinstance(nbf, (int, float)) and float(nbf) > now_val:
            return False, 401, "token_not_yet_valid"

        # Explicitly reject service-token / empty-email JWTs — require human Google email!
        email = payload.get("email")
        if not isinstance(email, str) or not email.strip():
            return False, 401, "missing_email_claim"

        if not constant_time_equal(email.strip().lower(), policy.email.strip().lower()):
            return False, 401, "email_not_allowed"

        return True, 200, email.strip()
    except Exception:
        return False, 401, "jwt_verification_error"


def is_tunneled_or_public_request(request: Request) -> bool:
    """
    Detect any request arriving through Cloudflare / external host so local-dev bypass
    can NEVER accidentally open a public or tunneled request!
    """
    if request.headers.get("cf-ray") or request.headers.get("cf-connecting-ip") or request.headers.get("cf-access-jwt-assertion"):
        return True
    host = (request.headers.get("host") or "").split(":")[0].lower().strip()
    if host not in {"127.0.0.1", "localhost", "testserver", ""}:
        return True
    return False


def enforce_same_origin(request: Request, allowed_origins: Tuple[str, ...]) -> bool:
    method = request.method.upper()
    if method in {"GET", "HEAD", "OPTIONS"}:
        return True

    origin = (request.headers.get("origin") or "").strip().rstrip("/")
    fetch_site = (request.headers.get("sec-fetch-site") or "").strip().lower()

    if origin:
        return any(constant_time_equal(origin, ao) for ao in allowed_origins)
    if fetch_site:
        return fetch_site == "same-origin"
    return False


def apply_security_headers(response: Response, include_csp: bool = False) -> Response:
    ctype = (response.headers.get("content-type") or "").lower()
    for k, v in SECURITY_HEADERS.items():
        response.headers[k] = v
    if "application/pdf" in ctype:
        # Allow our own same-origin SPA iframe to preview PDFs inline while still blocking cross-origin framing
        response.headers["x-frame-options"] = "SAMEORIGIN"
    if "text/event-stream" in ctype:
        response.headers["cache-control"] = "private, no-cache, no-store"
        response.headers["x-accel-buffering"] = "no"
    if include_csp:
        response.headers["content-security-policy"] = APP_CSP
    return response


class StacksSecurityMiddleware(BaseHTTPMiddleware):
    def __init__(
        self,
        app,
        policy_loader: Callable[[], AccessPolicy] = load_access_policy,
        jwks_fetcher: JwksFetcher = default_fetch_jwks,
        clock: Callable[[], float] = time.time,
    ):
        super().__init__(app)
        self._policy_loader = policy_loader
        self._jwks_fetcher = jwks_fetcher
        self._clock = clock

    async def dispatch(self, request: Request, call_next):
        policy = self._policy_loader()
        tunneled = is_tunneled_or_public_request(request)
        must_verify_access = policy.require_cf_access or tunneled

        # ---------------------------------------------------------------
        # LAYER 1+2: FAIL-CLOSED GATEWAY SECRET + CLOUDFLARE ACCESS RS256 JWT
        # Applies to EVERY path (HTML, JS/CSS assets, and /api/*)!
        # ---------------------------------------------------------------
        if must_verify_access:
            if policy.gateway_secret:
                provided_secret = (request.headers.get("x-stacks-gateway-secret") or "").strip()
                if not constant_time_equal(provided_secret, policy.gateway_secret):
                    return apply_security_headers(
                        JSONResponse(
                            {"error": "gateway_secret_rejected", "detail": "Origin accepts requests only from the authenticated Cloudflare Edge Gateway."},
                            status_code=403,
                        ),
                        include_csp=False,
                    )
            token = request.headers.get("cf-access-jwt-assertion")
            ok, status, info = await verify_access_jwt(
                token,
                policy,
                now_s=self._clock(),
                jwks_fetcher=self._jwks_fetcher,
            )
            if not ok:
                detail = (
                    "Cloudflare Access AUD is not configured yet; failing closed for safety."
                    if status == 503
                    else "Google Sign-In via Cloudflare Access is required."
                )
                return apply_security_headers(
                    JSONResponse({"error": info, "detail": detail}, status_code=status),
                    include_csp=False,
                )
            request.state.access_email = info
        else:
            request.state.access_email = "local-dev-loopback"

        # ---------------------------------------------------------------
        # LAYER 3: STRICT SAME-ORIGIN CSRF ENFORCEMENT ON ALL MUTATIONS
        # ---------------------------------------------------------------
        allowed_origins = list(policy.allowed_origins)
        if not must_verify_access:
            host = request.headers.get("host") or "127.0.0.1:8000"
            allowed_origins.extend([f"http://{host}", "http://127.0.0.1:8000", "http://localhost:8000", "http://testserver"])
        if not enforce_same_origin(request, tuple(allowed_origins)):
            return apply_security_headers(
                JSONResponse(
                    {"error": "csrf_origin_rejected", "detail": "Cross-origin state-mutating request rejected."},
                    status_code=403,
                ),
                include_csp=False,
            )

        # ---------------------------------------------------------------
        # LAYER 4: HARD PAYLOAD SIZE CAP
        # ---------------------------------------------------------------
        if request.method.upper() in {"POST", "PATCH", "PUT"}:
            max_bytes = MAX_PDF_BYTES if request.url.path == "/api/ingest/pdf" else MAX_JSON_BYTES
            cl = request.headers.get("content-length")
            if cl:
                try:
                    if int(cl) > max_bytes:
                        return apply_security_headers(
                            JSONResponse({"error": "payload_too_large", "detail": "Request exceeds size limit."}, status_code=413),
                            include_csp=False,
                        )
                except ValueError:
                    return apply_security_headers(
                        JSONResponse({"error": "invalid_content_length"}, status_code=400),
                        include_csp=False,
                    )
            if request.url.path != "/api/ingest/pdf":
                body = await request.body()
                if len(body) > max_bytes:
                    return apply_security_headers(
                        JSONResponse({"error": "payload_too_large", "detail": "Request exceeds 256 KiB limit."}, status_code=413),
                        include_csp=False,
                    )

        response = await call_next(request)
        ctype = (response.headers.get("content-type") or "").lower()
        return apply_security_headers(response, include_csp=("text/html" in ctype))
