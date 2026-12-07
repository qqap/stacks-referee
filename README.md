# Stacks & The Referee — Citation-Graph Scholarly Research Workbench

An open-source scholarly research workbench inspired by **Evgeny Morozov's Stacks + The Referee** methodology for deep citation-graph analysis, shared-canon comparison, multi-entity bridging discovery, cohort audits, claim verification, and rapid hypothesis falsification.

## Core Modules

- **Citation Universe (`PolarUniverseChart`) & Shared Canon (`A ∩ B`):** D3 polar and split-circle log-ratio diagrams with 2D bounding-box collision-free label placement, depth-of-engagement & citation-stance encoding, chronological timelines, and atomic quote-level Citation Ledgers.
- **The Referee — Schools of Thought & Cross-Entity Bridging (`School A × School B`):** Nested hierarchy of intellectual schools & sub-schools (`+N sub` descendant cones), per-thinker corpus coverage audits (`Works %`, `Citations %`, held gaps), and multi-school/multi-thinker/venue/topic cross-examination (`Distribution`, `Balance %`, `Relev.`, `MinW`, `Think.`, `Wrks`, side-by-side School Attribution Cards, thinker-level `Coverage Matrix`, and live OpenAlex 250M+ external bridging discovery).
- **Cohorts & School Audits:** Test any intellectual tradition, school, or debate against an author's citation ledger — distinguishing engaged sources from uncited blind spots — with pair dossiers and synthesis memos.
- **Hypothesis Falsification Lab & Claim Re-Reader:** Kill-switch ledger and passage-level claim auditor designed to stress-test arguments against held primary texts and surface counter-evidence early.
- **Manuscript & Related-Work Studio:** Claim-to-evidence coverage matrix, citation blind-spot detector, adversarial review checklist, and verified LaTeX/BibTeX export.
- **Live-Streaming Research Agent (`POST /api/chat/stream`):**
  - Real-time SSE progress card with aggregated web-verification counters, bounded timeouts, elapsed timers, early interactive paper cards (`+ Save to Graph`), self-hosted **KaTeX** LaTeX math (`$...$` / `$$...$$` / `\(...\)` / `\[...\]`), and **1-click inline citation PDF preview** (`\cite{bib_key}`, `arXiv:XXXX.XXXXX`, `DOI:...`, and paper/bridging cards via an SSRF-hardened same-origin PDF proxy drawer).
  - Multi-angle query planner + CS/scholarly OpenAlex (`relevance_score:desc`) + arXiv retrieval with global Prompt-Anchor & modality-aware reranking.
  - Runs sandboxed headless synthesis (`agy -p --output-format stream-json`, `--disable-slash-commands`, review permissions enforced) with optional Python SDK or deterministic graph-only mode.

## Zero-Trust Architecture (4-Layer Defense in Depth)

1. **Cloudflare Access Edge:** Self-hosted Access application restricted to a single human identity provider account (no OTP, no service tokens, no bypass rules).
2. **Cloudflare Edge Gateway Worker (`cloudflare-worker/src/gateway.ts`):** `workers_dev: false`, `preview_urls: false`. Fails closed (`HTTP 503`) when `ACCESS_AUD` is unset, cryptographically verifies RS256 `Cf-Access-Jwt-Assertion` on every route (HTML, JS/CSS, API, SSE), enforces Same-Origin CSRF (`403`) & payload ceilings (`413`), injects a 256-bit `GATEWAY_SECRET`, and forwards only verified traffic over a private **Cloudflare Workers VPC Service**.
3. **Private Cloudflare Tunnel → Hardened Local FastAPI (`127.0.0.1:8000`):** Zero open inbound firewall ports. FastAPI independently re-verifies BOTH `X-Stacks-Gateway-Secret` and `Cf-Access-Jwt-Assertion` RS256 JWT + Same-Origin CSRF + strict CSP + SSRF academic host allowlist (`api.openalex.org`, `export.arxiv.org`, `api.semanticscholar.org`).
4. **Sandboxed Agent Execution:** Executes inside an isolated empty sandbox directory (`backend/data/agy_sandbox`) with slash commands disabled and write/shell review permissions preserved.

## Quick Start

### 1. Local Development (Loopback Only)
```powershell
# Build frontend (self-hosted Inter Variable + JetBrains Mono Variable)
cd frontend
bun install
bun run build

# Run FastAPI backend locally
cd ..\backend
uv sync
$env:STACKS_REQUIRE_CF_ACCESS = "0"
uv run uvicorn app.main:app --host 127.0.0.1 --port 8000
```
Open `http://127.0.0.1:8000/`.

### 2. Zero-Trust Public Deployment (Cloudflare Access + Workers VPC Tunnel)
1. Copy `.env.public.example` → `.env.public` (gitignored) and configure `ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`, `ALLOWED_EMAIL`, `ALLOWED_ORIGINS`, `STACKS_GATEWAY_SECRET`, `CLOUDFLARE_TUNNEL_ID`, and `OPENALEX_EMAIL`.
2. Copy `cloudflare-worker/wrangler.example.jsonc` → `cloudflare-worker/wrangler.jsonc` (gitignored) and configure your domain routes, VPC service ID, and Access variables.
3. Upload the shared gateway secret and deploy the Edge Worker:
   ```powershell
   cd cloudflare-worker
   bun install
   bunx wrangler secret put GATEWAY_SECRET
   bunx wrangler deploy
   ```
4. Build the frontend for your mount path (e.g., `VITE_BASE_PATH='/archive/research/' bun run build`) and launch the hardened origin + tunnel:
   ```powershell
   .\start-public-tunnel.ps1
   ```

## Verification & Security Test Suites

```powershell
# Backend: RS256 Access JWT, Gateway Secret, CSRF, SSRF, reranker hygiene & citation engines
cd backend
$env:STACKS_DISABLE_AGY_CLI_IN_TESTS = "1"
uv run python -m unittest tests/test_security_and_agent.py -v
uv run python verify_engines.py

# Edge Gateway Worker: TypeScript check + cryptographic JWT/CSRF/mount security tests
cd ..\cloudflare-worker
bun run typecheck
bun test

# Repository cleanliness audit (verifies zero leaked secrets/PII in tracked files)
cd ..
python scripts/check_clean_repo.py
```
