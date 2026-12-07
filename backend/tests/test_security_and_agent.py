"""
Deep security, cryptographic Access JWT, CSRF, SSRF, google-antigravity SDK sandbox,
and full graph-agent API verification suite.
"""

from __future__ import annotations

import asyncio
import json
import os
import time
import unittest
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric import rsa
import httpx
import jwt
from jwt.algorithms import RSAAlgorithm

from app.db import db_session, init_db
from app.main import create_app
from app.security import AccessPolicy, assert_allowed_academic_url, clear_jwks_cache
from app.seed_ml_corpus import seed_if_empty
from app.services.research_agent import _create_readonly_graph_tools, build_sandboxed_agy_config

TEAM_DOMAIN = "example-team.cloudflareaccess.com"
RESEARCH_AUD = "research-aud-7f9a393c-strict-unique-tag"
OTHER_APP_AUD = "other-app-aud-00112233445566778899aabbccddeeff00112233445566778899"
ALLOWED_EMAIL = "researcher@example.com"
ALLOWED_ORIGIN = "https://research.example.com"
KID = "test-cf-access-key-2026"
FIXED_NOW = 1_800_000_000.0


def _make_rsa_keypair():
    priv = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    pub_jwk = json.loads(RSAAlgorithm.to_jwk(priv.public_key()))
    pub_jwk["kid"] = KID
    pub_jwk["alg"] = "RS256"
    pub_jwk["use"] = "sig"
    return priv, pub_jwk


PRIV_KEY, PUB_JWK = _make_rsa_keypair()


async def _mock_jwks(_domain: str):
    return [PUB_JWK]


def _sign_token(
    email: str | None = ALLOWED_EMAIL,
    aud: str | list[str] = RESEARCH_AUD,
    iss: str = f"https://{TEAM_DOMAIN}",
    exp: float = FIXED_NOW + 3600,
    nbf: float | None = FIXED_NOW - 60,
    kid: str = KID,
    priv_key=PRIV_KEY,
) -> str:
    payload = {"iss": iss, "aud": aud, "exp": exp}
    if nbf is not None:
        payload["nbf"] = nbf
    if email is not None:
        payload["email"] = email
    return jwt.encode(payload, priv_key, algorithm="RS256", headers={"kid": kid})


def _make_test_app(aud: str = RESEARCH_AUD, require_cf_access: bool = True, gateway_secret: str = ""):
    clear_jwks_cache()
    policy = AccessPolicy(
        team_domain=TEAM_DOMAIN,
        audience=aud,
        email=ALLOWED_EMAIL,
        allowed_origins=(ALLOWED_ORIGIN, "https://example.com"),
        require_cf_access=require_cf_access,
        gateway_secret=gateway_secret,
    )
    return create_app(
        policy_loader=lambda: policy,
        jwks_fetcher=_mock_jwks,
        clock=lambda: FIXED_NOW,
    )


class TestStacksSecurityAndAgySdk(unittest.IsolatedAsyncioTestCase):
    @classmethod
    def setUpClass(cls):
        init_db()
        with db_session() as conn:
            seed_if_empty(conn)

    async def test_01_fail_closed_when_aud_unconfigured(self):
        app = _make_test_app(aud="")
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://research.example.com") as client:
            for path in ["/", "/api/health", "/api/bootstrap"]:
                r = await client.get(path)
                self.assertEqual(r.status_code, 503, f"Expected 503 fail-closed on {path}")
                self.assertEqual(r.json()["error"], "access_aud_not_configured")
                self.assertNotIn("<html", r.text.lower())
                self.assertEqual(r.headers.get("x-frame-options"), "DENY")
                self.assertEqual(r.headers.get("x-robots-tag"), "noindex, nofollow")

    async def test_02_rejects_missing_malformed_and_forged_jwts(self):
        app = _make_test_app()
        other_priv, _ = _make_rsa_keypair()

        cases = [
            ("missing", None),
            ("malformed", "not.a.jwt"),
            ("alg_none", jwt.encode({"email": ALLOWED_EMAIL, "aud": RESEARCH_AUD, "iss": f"https://{TEAM_DOMAIN}", "exp": FIXED_NOW + 3600}, "", algorithm="none")),
            ("alg_hs256", jwt.encode({"email": ALLOWED_EMAIL, "aud": RESEARCH_AUD, "iss": f"https://{TEAM_DOMAIN}", "exp": FIXED_NOW + 3600}, "secret", algorithm="HS256", headers={"kid": KID})),
            ("wrong_sig_key", _sign_token(priv_key=other_priv)),
            ("unknown_kid", _sign_token(kid="unknown-kid")),
            ("wrong_issuer", _sign_token(iss="https://evil.cloudflareaccess.com")),
            ("other_app_aud_replay", _sign_token(aud=OTHER_APP_AUD)),
            ("expired", _sign_token(exp=FIXED_NOW - 1)),
            ("future_nbf", _sign_token(nbf=FIXED_NOW + 600)),
            ("wrong_email", _sign_token(email="attacker@gmail.com")),
            ("lookalike_email", _sign_token(email="researcher@evil.com")),
            ("service_token_no_email", _sign_token(email=None)),
            ("empty_email", _sign_token(email="")),
        ]

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://research.example.com") as client:
            for label, tok in cases:
                headers = {"Cf-Access-Jwt-Assertion": tok} if tok is not None else {}
                r = await client.get("/api/bootstrap", headers=headers)
                self.assertEqual(r.status_code, 401, f"Case '{label}' should return 401, got {r.status_code}")
                r_root = await client.get("/", headers=headers)
                self.assertEqual(r_root.status_code, 401, f"Case '{label}' should block HTML / too")

    async def test_03_tunneled_request_never_bypasses_auth(self):
        # Even if require_cf_access=False (local dev flag), CF-Ray / external Host MUST still require Access JWT!
        app = _make_test_app(require_cf_access=False)
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://research.example.com") as client:
            r1 = await client.get("/api/bootstrap", headers={"Host": "research.example.com"})
            self.assertEqual(r1.status_code, 401)
            r2 = await client.get("/api/bootstrap", headers={"Host": "127.0.0.1:8000", "CF-Ray": "8f123abc-SJC"})
            self.assertEqual(r2.status_code, 401)

    async def test_04_valid_jwt_and_security_headers_and_csrf(self):
        app = _make_test_app()
        # Case-insensitive email matching (Google OIDC may return Researcher@example.com)
        valid_jwt = _sign_token(email="Researcher@example.com", aud=[RESEARCH_AUD])
        auth_headers = {"Cf-Access-Jwt-Assertion": valid_jwt}

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://research.example.com") as client:
            # HTML + strict CSP + security headers
            r_html = await client.get("/", headers=auth_headers)
            self.assertEqual(r_html.status_code, 200)
            self.assertIn("default-src 'self'", r_html.headers.get("content-security-policy", ""))
            self.assertIn("frame-ancestors 'none'", r_html.headers.get("content-security-policy", ""))
            self.assertEqual(r_html.headers.get("x-frame-options"), "DENY")
            self.assertEqual(r_html.headers.get("x-content-type-options"), "nosniff")
            self.assertEqual(r_html.headers.get("cache-control"), "private, no-store")
            self.assertEqual(r_html.headers.get("x-robots-tag"), "noindex, nofollow")
            self.assertIn("max-age=31536000", r_html.headers.get("strict-transport-security", ""))

            # Health confirms verified identity + agy SDK installed
            r_health = await client.get("/api/health", headers=auth_headers)
            self.assertEqual(r_health.status_code, 200)
            hdata = r_health.json()
            self.assertEqual(hdata["access_email"], "Researcher@example.com")
            self.assertTrue(hdata["agy_sdk"]["sdk_installed"])
            self.assertEqual(hdata["agy_sdk"]["sandbox_mode"], "zero-shell-zero-fs-custom-graph-tools-only")

            # CSRF rejection on bad Origin, null Origin, and missing Origin
            for bad_headers in [
                {**auth_headers, "Origin": "https://evil.com"},
                {**auth_headers, "Origin": "null"},
                {**auth_headers},  # missing both Origin & Sec-Fetch-Site
            ]:
                r_csrf = await client.post("/api/chat", headers=bad_headers, json={"message": "hello", "include_live_scholar": False})
                self.assertEqual(r_csrf.status_code, 403, f"CSRF should block {bad_headers}")

            # Payload size cap > 256 KiB -> 413
            big_body = json.dumps({"message": "A" * (270 * 1024)})
            r_big = await client.post(
                "/api/chat",
                headers={**auth_headers, "Origin": ALLOWED_ORIGIN, "Content-Type": "application/json"},
                content=big_body,
            )
            self.assertEqual(r_big.status_code, 413)

            # Invalid PDF magic header -> 400
            r_pdf = await client.post(
                "/api/ingest/pdf",
                headers={**auth_headers, "Origin": ALLOWED_ORIGIN},
                files={"file": ("evil.pdf", b"NOT_A_PDF_SCRIPT", "application/pdf")},
            )
            self.assertEqual(r_pdf.status_code, 400)

            # Path traversal never leaks OS files
            r_trav = await client.get("/../../Windows/win.ini", headers=auth_headers)
            self.assertNotIn("[fonts]", r_trav.text.lower())

    def test_05_ssrf_allowlist(self):
        self.assertTrue(assert_allowed_academic_url("https://api.openalex.org/works?search=mamba").startswith("https://"))
        self.assertTrue(assert_allowed_academic_url("https://export.arxiv.org/api/query?id_list=2405.21060").startswith("https://"))
        for bad in [
            "http://169.254.169.254/latest/meta-data/",
            "http://127.0.0.1:8000/api/settings",
            "http://api.openalex.org/works",
            "https://evil.com/works",
            "file:///C:/Windows/win.ini",
        ]:
            with self.assertRaises(ValueError, msg=f"SSRF check failed to block {bad}"):
                assert_allowed_academic_url(bad)

    def test_06_agy_sdk_sandbox_enforces_zero_shell_and_fs_tools(self):
        import google.antigravity as ga

        captured = []
        tools = _create_readonly_graph_tools(captured, include_live_scholar=False)
        self.assertEqual(len(tools), 6)

        cfg = build_sandboxed_agy_config(
            api_key="dummy-test-key",
            model_id="gemini-4-neon",
            thinking_level="xhigh",
            system_instructions="test",
            custom_tools=tools,
        )
        # Verify ZERO builtin shell/FS tools, ZERO subagents, ZERO mounted workspaces!
        self.assertFalse(cfg.capabilities.enable_subagents)
        self.assertEqual(cfg.capabilities.enabled_tools, [])
        self.assertEqual(cfg.workspaces, [])
        self.assertEqual(cfg.model.name, "gemini-4-neon")
        self.assertEqual(cfg.model.endpoint.options.thinking_level, ga.ThinkingLevel.EXTRA_HIGH)

        # Verify unknown model falls back strictly to gemini-4-neon
        cfg_bad = build_sandboxed_agy_config("dummy", "../../../etc/passwd", "high", "test", tools)
        self.assertEqual(cfg_bad.model.name, "gemini-4-neon")

        # Exercise read-only custom graph tools directly against local SQLite!
        res_search = json.loads(tools[0]("Mamba state space"))
        self.assertGreater(len(res_search), 0)
        res_uni = json.loads(tools[1]("Tri Dao"))
        self.assertGreater(res_uni["total_events"], 20)
        res_shared = json.loads(tools[2]("Tri Dao", "Albert Gu"))
        self.assertGreater(res_shared["jaccard"]["persons_pct"], 10)
        res_bridge = json.loads(tools[3]("Tri Dao, Albert Gu, Songlin Yang"))
        self.assertGreater(res_bridge["total_bridging"], 5)

    async def test_07_authenticated_chat_and_live_paper_roundtrip(self):
        # Also verify X-Stacks-Gateway-Secret enforcement when set
        app = _make_test_app(gateway_secret="test-gw-secret-256")
        valid_jwt = _sign_token()
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://example.com") as client:
            r_no_gw = await client.get("/api/health", headers={"Cf-Access-Jwt-Assertion": valid_jwt})
            self.assertEqual(r_no_gw.status_code, 403)
            r_bad_gw = await client.get("/api/health", headers={"Cf-Access-Jwt-Assertion": valid_jwt, "X-Stacks-Gateway-Secret": "wrong"})
            self.assertEqual(r_bad_gw.status_code, 403)

        headers = {"Cf-Access-Jwt-Assertion": valid_jwt, "Origin": "https://example.com", "X-Stacks-Gateway-Secret": "test-gw-secret-256"}

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="https://example.com") as client:
            # Bridging + shared comparison query through full API
            r_chat = await client.post(
                "/api/chat",
                headers=headers,
                json={
                    "message": "Compare Tri Dao and Albert Gu and find bridging papers citing both of them.",
                    "mode": "auto",
                    "model": "gemini-4-neon",
                    "thinking_level": "low",
                    "session_id": "test-suite-session",
                    "include_live_scholar": False,
                },
            )
            self.assertEqual(r_chat.status_code, 200)
            body = r_chat.json()
            msg = body["message"]
            self.assertIn("bridging_papers", msg["evidence"])
            self.assertGreater(len(msg["evidence"]["bridging_papers"]), 0)
            self.assertIsNotNone(msg["evidence"]["shared_universe"])
            self.assertGreater(len(msg["tools_used"]), 0)

            # History persisted & clearable
            r_hist = await client.get("/api/chat/history?session_id=test-suite-session", headers=headers)
            self.assertEqual(r_hist.status_code, 200)
            self.assertGreaterEqual(len(r_hist.json()["messages"]), 2)

            r_del = await client.delete("/api/chat/history?session_id=test-suite-session", headers=headers)
            self.assertEqual(r_del.status_code, 200)

    def test_08_academic_query_builder_and_reranker_hygiene(self):
        from app.services.research_agent import _rerank_and_dedup_papers, build_academic_queries

        # Preserves short researcher surnames like Tri Dao & Albert Gu
        q = build_academic_queries(
            "Compare Tri Dao and Albert Gu bridging papers",
            matched_thinkers=[{"name": "Tri Dao"}, {"name": "Albert Gu"}],
        )
        self.assertIn("Tri Dao", q["oa_primary"])
        self.assertIn("Albert Gu", q["oa_primary"])

        # Prompt-Anchor Gate + off-modality filter eliminates neuroscience/vision noise
        candidates = [
            {
                "source": "openalex",
                "external_id": "W1",
                "title": "Decoding the brain: From neural representations to mechanistic models",
                "year": 2024,
                "venue": "Cell",
                "citation_count": 200,
                "abstract": "Neuroscience mechanistic models of cortical brain representations.",
                "_facet": "facet_1",
            },
            {
                "source": "openalex",
                "external_id": "W2",
                "title": "Visual Representations inside the Language Model",
                "year": 2025,
                "venue": "arXiv",
                "citation_count": 50,
                "abstract": "Probing visual object features inside multimodal language models.",
                "_facet": "facet_1",
            },
            {
                "source": "openalex",
                "external_id": "W3",
                "title": "History Matters: Temporal Knowledge Editing in Large Language Model",
                "year": 2024,
                "venue": "AAAI",
                "citation_count": 53,
                "abstract": "Evaluates temporal knowledge editing and catastrophic forgetting of historical knowledge in weights.",
                "_facet": "facet_2",
            },
            {
                "source": "openalex",
                "external_id": "W4",
                "title": "CHRONOEXPERT: A Temporal Mixture-of-Experts for Knowledge Editing",
                "year": 2026,
                "venue": "Findings of EMNLP",
                "citation_count": 5,
                "abstract": "Mid-layer temporal key collinearity causes catastrophic temporal interference during weight edits.",
                "_facet": "facet_2",
            },
        ]
        ranked = _rerank_and_dedup_papers(
            candidates,
            prompt="model cannot do temporal computation correctly and this makes it harder to inject temporal data into weights",
            queries=["mechanistic interpretability temporal representations", "temporal knowledge editing language models"],
            exclude_terms=["video", "visual", "brain", "medical"],
            limit=4,
        )
        titles = [p["title"] for p in ranked]
        self.assertIn("History Matters: Temporal Knowledge Editing in Large Language Model", titles[:2])
        self.assertIn("CHRONOEXPERT: A Temporal Mixture-of-Experts for Knowledge Editing", titles[:2])
        self.assertNotIn("Decoding the brain: From neural representations to mechanistic models", titles[:2])
        self.assertNotIn("Visual Representations inside the Language Model", titles[:2])

    async def test_09_schools_forest_and_school_cross_examination(self):
        app = _make_test_app()
        valid_jwt = _sign_token()
        headers = {"Cf-Access-Jwt-Assertion": valid_jwt, "Origin": ALLOWED_ORIGIN}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=ALLOWED_ORIGIN) as client:
            # 1. Schools forest with nested parent trees + sub-schools
            r_forest = await client.get("/api/referee/schools", headers=headers)
            self.assertEqual(r_forest.status_code, 200)
            forest = r_forest.json()
            self.assertGreaterEqual(forest["summary"]["total_schools"], 8)
            self.assertGreaterEqual(forest["summary"]["tree_roots"], 2)
            tree_roots = [n for n in forest["tree"] if n["subschools_count"] > 0]
            self.assertGreaterEqual(len(tree_roots), 2)

            # 2. School Detail Hub (Thinkers coverage audit table + citing papers)
            s_a = tree_roots[0]
            s_b = tree_roots[1]
            r_det = await client.get(f"/api/referee/schools/{s_a['id']}", headers=headers)
            self.assertEqual(r_det.status_code, 200)
            det = r_det.json()
            self.assertGreater(len(det["thinkers"]), 0)
            self.assertIn("works_pct", det["thinkers"][0])
            self.assertIn("citations_pct", det["thinkers"][0])

            # 3. School A (+N sub cone) × School B (+N sub cone) Cross-Examination
            r_cross = await client.post(
                "/api/referee/cross-analysis",
                headers=headers,
                json={
                    "school_cone_ids": [s_a["id"], s_b["id"]],
                    "min_entities": 2,
                    "sort_by": "balance",
                },
            )
            self.assertEqual(r_cross.status_code, 200)
            cdata = r_cross.json()
            self.assertEqual(len(cdata["entities"]), 2)
            self.assertGreater(cdata["total_bridging"], 0)
            top = cdata["papers"][0]
            self.assertGreater(top["thinkers_hit"], 0)
            self.assertGreater(top["works_hit"], 0)
            ek0 = cdata["entities"][0]["key"]
            self.assertIn("thinkers", top["breakdown"][ek0])
            self.assertGreater(len(top["breakdown"][ek0]["thinkers"]), 0)
            self.assertGreater(len(top["breakdown"][ek0]["thinkers"][0]["works"]), 0)
            self.assertGreater(len(cdata["coverage_columns"]), 0)

    async def test_10_inline_citation_resolver_and_pdf_ssrf_guard(self):
        app = _make_test_app()
        valid_jwt = _sign_token()
        headers = {"Cf-Access-Jwt-Assertion": valid_jwt, "Origin": ALLOWED_ORIGIN}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=ALLOWED_ORIGIN) as client:
            # Local held bib_key resolves cleanly to same-origin arXiv PDF preview URL
            r_res = await client.get("/api/works/resolve-citation?bib_key=gu2022s4", headers=headers)
            self.assertEqual(r_res.status_code, 200)
            data = r_res.json()
            self.assertTrue(data["found"])
            self.assertTrue(data["pdf_available"])
            self.assertIn("/api/works/pdf-preview?", data["pdf_preview_url"])

            # SSRF guard blocks arbitrary non-academic PDF preview URLs!
            r_ssrf = await client.get(
                "/api/works/pdf-preview?pdf_url=https://evil.example.com/payload.pdf",
                headers=headers,
            )
            self.assertEqual(r_ssrf.status_code, 400)

            r_meta = await client.get(
                "/api/works/pdf-preview?pdf_url=http://169.254.169.254/latest/meta-data/",
                headers=headers,
            )
            self.assertEqual(r_meta.status_code, 400)

    async def test_11_streaming_analysis_progress_endpoints(self):
        app = _make_test_app()
        valid_jwt = _sign_token()
        headers = {"Cf-Access-Jwt-Assertion": valid_jwt, "Origin": ALLOWED_ORIGIN}

        def parse_sse(text: str):
            out = []
            for line in text.splitlines():
                line = line.strip()
                if line.startswith("data:"):
                    out.append(json.loads(line[5:].strip()))
            return out

        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=ALLOWED_ORIGIN) as client:
            # 1. Stream citation event explanation (used by CitationLedgerDrawer)
            r_ev = await client.post("/api/events/1/explain/stream", headers=headers)
            self.assertEqual(r_ev.status_code, 200)
            self.assertIn("text/event-stream", r_ev.headers.get("content-type", ""))
            evs = parse_sse(r_ev.text)
            types = [e.get("type") for e in evs]
            self.assertIn("step", types)
            self.assertIn("text_delta", types)
            self.assertIn("done", types)
            done_ev = next(e for e in evs if e.get("type") == "done")
            self.assertTrue(done_ev.get("explanation"))
            self.assertGreaterEqual(done_ev.get("elapsed_ms", 0), 0)

            # 2. Stream citation memo synthesis
            r_memo = await client.post(
                "/api/memos/stream",
                headers=headers,
                json={"kind": "citation_memo", "source_thinker_id": 1, "target_thinker_id": 2},
            )
            self.assertEqual(r_memo.status_code, 200)
            mevs = parse_sse(r_memo.text)
            self.assertTrue(any(e.get("type") == "done" and e.get("memo", {}).get("content_markdown") for e in mevs))

            # 3. Stream claim verification & hypothesis stress-test
            r_claim = await client.post(
                "/api/claims/verify/stream",
                headers=headers,
                json={"passage": "Mamba-2 achieves linear scaling in sequence length while bridging attention via SSD."},
            )
            self.assertEqual(r_claim.status_code, 200)
            cevs = parse_sse(r_claim.text)
            self.assertTrue(any(e.get("type") == "done" and e.get("result", {}).get("analysis_markdown") for e in cevs))

            r_st = await client.post("/api/hypotheses/1/stress-test/stream", headers=headers)
            self.assertEqual(r_st.status_code, 200)
            sevs = parse_sse(r_st.text)
            self.assertTrue(any(e.get("type") == "done" and e.get("result", {}).get("stress_brief_markdown") for e in sevs))

    async def test_12_manuscript_citations_map_and_signoff(self):
        app = _make_test_app()
        valid_jwt = _sign_token()
        headers = {"Cf-Access-Jwt-Assertion": valid_jwt, "Origin": ALLOWED_ORIGIN}
        async with httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url=ALLOWED_ORIGIN) as client:
            r_drafts = await client.get("/api/iclr/drafts", headers=headers)
            self.assertEqual(r_drafts.status_code, 200)
            drafts = r_drafts.json()
            mono = next((d for d in drafts if "State, Memory" in d["title"]), drafts[0])

            r_map = await client.get(f"/api/iclr/drafts/{mono['id']}/citations-map", headers=headers)
            self.assertEqual(r_map.status_code, 200)
            mdata = r_map.json()
            self.assertGreaterEqual(mdata["summary"]["persons_named"], 25)
            self.assertGreaterEqual(mdata["summary"]["in_text"], 15)
            self.assertGreaterEqual(mdata["summary"]["in_notes_only"], 5)
            self.assertGreater(mdata["summary"]["need_work"], 0)
            self.assertEqual(len(mdata["units"]), 12)

            # Verify green intro + amber missing-intro detection
            intros = [p for p in mdata["persons"] if p["intro_unit_idx"] is not None]
            missing = [p for p in mdata["persons"] if p["missing_intro_unit_idx"] is not None]
            self.assertGreater(len(intros), 10)
            self.assertGreater(len(missing), 3)

            # Verify sign-off decrements need_work and toggles back cleanly
            target = missing[0]
            before_nw = mdata["summary"]["need_work"]
            r_so = await client.post(
                f"/api/iclr/drafts/{mono['id']}/citations-map/signoff",
                headers=headers,
                json={"person_key": target["key"], "signed_off": True},
            )
            self.assertEqual(r_so.status_code, 200)
            self.assertEqual(r_so.json()["summary"]["need_work"], before_nw - 1)

            r_reopen = await client.post(
                f"/api/iclr/drafts/{mono['id']}/citations-map/signoff",
                headers=headers,
                json={"person_key": target["key"], "signed_off": False},
            )
            self.assertEqual(r_reopen.status_code, 200)
            self.assertEqual(r_reopen.json()["summary"]["need_work"], before_nw)


if __name__ == "__main__":
    unittest.main(verbosity=2)
