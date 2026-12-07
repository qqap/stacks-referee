"""
Graph-Grounded ML Research Agent powered by the official Antigravity CLI (`agy -p`,
using the user's own Antigravity credits under Section 6 ToS) with optional fallback
to `google-antigravity` Python SDK (`GEMINI_API_KEY`) and deterministic graph synthesis.

Security design:
  - Runs the official unmodified `agy` CLI strictly inside an empty sandbox directory
    (`backend/data/agy_sandbox`) with `--disable-slash-commands` and NEVER passes
    `--dangerously-skip-permissions` (so any shell or file-write tool is denied).
  - Model slugs are validated against a strict allowlist (Gemini 4 Neon, Gemini 4 Carbon,
    Gemini 4 Hydrogen, Claude Opus 5.5, Claude Sonnet 5.5).
  - All outbound academic calls go through `assert_allowed_academic_url` (`api.openalex.org`
    and `export.arxiv.org` only, `follow_redirects=False`).
"""

from __future__ import annotations

import asyncio
import datetime
import json
import os
from pathlib import Path
import re
import shutil
import sqlite3
import time
from typing import Any, AsyncGenerator, Dict, List, Optional, Tuple
from urllib.parse import quote

import httpx

from app.db import DATA_DIR, db_session, json_loads, rebuild_fts
from app.security import assert_allowed_academic_url
from app.services.citation_engine import get_citation_universe, get_shared_universe
from app.services.hypothesis_engine import _extract_keywords, verify_claim_passage
from app.services.iclr_studio import get_iclr_draft_workspace
from app.services.ingestor import ensure_thinker, make_bib_key, reconstruct_openalex_abstract, slugify
from app.services.llm_provider import get_settings
from app.services.referee_engine import run_cross_entity_analysis

AGY_SANDBOX_DIR = DATA_DIR / "agy_sandbox"
AGY_SANDBOX_DIR.mkdir(parents=True, exist_ok=True)

ALLOWED_GEMINI_4_MODELS = frozenset({
    "gemini-4-neon",
    "gemini-4-carbon",
    "gemini-4-hydrogen",
})

ALLOWED_AGY_CLI_MODELS = frozenset({
    "gemini-4-neon-high",
    "gemini-4-neon-xhigh",
    "gemini-4-neon-medium",
    "gemini-4-neon-low",
    "gemini-4-carbon-high",
    "gemini-4-carbon-medium",
    "gemini-4-carbon-low",
    "gemini-4-hydrogen-high",
    "gemini-4-hydrogen-xhigh",
    "gemini-4-hydrogen-medium",
    "gemini-4-hydrogen-low",
    "claude-opus-5-5-high",
    "claude-opus-5-5-medium",
    "claude-opus-5-5-low",
    "claude-sonnet-5-5-high",
    "claude-sonnet-5-5-medium",
    "claude-sonnet-5-5-low",
})

THINKING_LEVEL_MAP = {
    "low": "LOW",
    "medium": "MEDIUM",
    "high": "HIGH",
    "xhigh": "EXTRA_HIGH",
    "extra_high": "EXTRA_HIGH",
}


def resolve_agy_cli_binary() -> Optional[str]:
    env_bin = os.environ.get("AGY_CLI_PATH", "").strip()
    if env_bin and Path(env_bin).is_file():
        return env_bin
    on_path = shutil.which("agy")
    if on_path:
        return on_path
    local_app = os.environ.get("LOCALAPPDATA", "")
    if local_app:
        win_bin = Path(local_app) / "agy" / "bin" / "agy.exe"
        if win_bin.is_file():
            return str(win_bin)
    home_bin = Path.home() / ".local" / "bin" / "agy"
    if home_bin.is_file():
        return str(home_bin)
    return None


def resolve_agy_cli_model_slug(model_id: str, thinking_level: str) -> str:
    m = (model_id or "gemini-4-neon").strip().lower()
    if m in ALLOWED_AGY_CLI_MODELS:
        return m
    lvl = (thinking_level or "high").strip().lower()
    if lvl == "extra_high":
        lvl = "xhigh"
    if lvl not in {"low", "medium", "high", "xhigh"}:
        lvl = "high"
    candidate = f"{m}-{lvl}"
    if candidate in ALLOWED_AGY_CLI_MODELS:
        return candidate
    # Fallback to -high for models without xhigh (e.g., gemini-4-carbon, claude-opus-5-5)
    fallback_high = f"{m}-high"
    if fallback_high in ALLOWED_AGY_CLI_MODELS:
        return fallback_high
    return "gemini-4-neon-high"


def get_agy_sdk_status(conn: sqlite3.Connection) -> Dict[str, Any]:
    cfg = get_settings(conn)
    api_key = (cfg.get("llm_api_key") or os.environ.get("GEMINI_API_KEY", "")).strip()
    agy_bin = resolve_agy_cli_binary()

    sdk_version = ""
    sdk_installed = False
    try:
        import importlib.metadata
        import google.antigravity  # noqa: F401

        sdk_installed = True
        try:
            sdk_version = importlib.metadata.version("google-antigravity")
        except Exception:
            sdk_version = "installed"
    except Exception:
        sdk_installed = False

    return {
        "agy_cli_available": bool(agy_bin),
        "agy_credits_mode": bool(agy_bin),
        "sdk_installed": sdk_installed,
        "sdk_version": sdk_version,
        "gemini_api_key_set": bool(api_key),
        "default_model": "gemini-4-neon",
        "available_models": [
            "gemini-4-neon",
            "gemini-4-carbon",
            "gemini-4-hydrogen",
            "claude-opus-5-5",
            "claude-sonnet-5-5",
        ],
        "sandbox_mode": "zero-shell-zero-fs-custom-graph-tools-only",
    }


async def run_agy_cli_headless(
    prompt: str,
    model_slug: str,
    timeout_seconds: int = 150,
) -> Optional[Dict[str, Any]]:
    """
    Runs the official unmodified `agy` CLI (`agy -p`) using the user's personal
    Antigravity subscription credits, strictly isolated in an empty sandbox cwd
    with `--disable-slash-commands` and NO `--dangerously-skip-permissions`.
    """
    agy_bin = resolve_agy_cli_binary()
    if not agy_bin:
        return None
    safe_slug = model_slug if model_slug in ALLOWED_AGY_CLI_MODELS else "gemini-4-neon-high"
    AGY_SANDBOX_DIR.mkdir(parents=True, exist_ok=True)

    proc = await asyncio.create_subprocess_exec(
        agy_bin,
        "-p",
        prompt,
        "--model",
        safe_slug,
        "--output-format",
        "json",
        "--disable-slash-commands",
        "--print-timeout",
        f"{timeout_seconds}s",
        cwd=str(AGY_SANDBOX_DIR),
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        stdout_b, _stderr_b = await asyncio.wait_for(proc.communicate(), timeout=timeout_seconds + 15)
    except asyncio.TimeoutError:
        proc.kill()
        return None

    raw = stdout_b.decode("utf-8", errors="replace").strip()
    if not raw:
        return None
    # Parse last JSON line cleanly in case any banner precedes it
    for line in reversed(raw.splitlines()):
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            try:
                data = json.loads(line)
                if data.get("status") == "SUCCESS" and str(data.get("response") or "").strip():
                    return {
                        "response": str(data["response"]).strip(),
                        "conversation_id": str(data.get("conversation_id") or ""),
                        "duration_seconds": round(float(data.get("duration_seconds") or 0), 2),
                        "usage": data.get("usage") or {},
                        "model_slug": safe_slug,
                    }
            except Exception:
                continue
    return None


def _openalex_mailto() -> str:
    return os.environ.get("OPENALEX_EMAIL", "research@example.com").strip() or "research@example.com"


_CONVERSATIONAL_NOISE = frozenset({
    "there", "was", "were", "what", "which", "where", "when", "why", "how", "does", "did",
    "have", "has", "had", "that", "this", "these", "those", "with", "from", "into", "about",
    "right", "makes", "make", "made", "harder", "easier", "better", "worse", "cannot", "cant",
    "could", "would", "should", "correctly", "really", "actually", "basically", "think",
    "issues", "issue", "problem", "problems", "thing", "things", "something", "stuff",
    "find", "search", "compare", "bridging", "papers", "paper", "study", "studies", "tell",
    "please", "check", "verify", "audit", "kill", "test", "hypothesis", "oral", "iclr",
    "recent", "latest", "current", "model", "models", "data", "using", "based", "between",
    "more", "most", "less", "very", "also", "just", "only", "even", "than", "then", "they",
    "their", "them", "some", "many", "much", "such", "your", "mine", "ours",
})


_ML_SHORT_TERMS = frozenset({
    "llm", "llms", "ssm", "ssms", "moe", "rag", "cot", "sft", "dpo", "grpo", "ppo",
    "nlp", "vlm", "vlms", "rnn", "cnn", "mlp", "svd", "cka", "lora", "peft", "reft",
    "tke", "gpu", "hbm", "fp8", "bf16", "rope", "kv", "mqa", "gqa", "mla", "ocr", "htr",
})


_GENERIC_ML_FTS_STOP = frozenset({
    "model", "models", "weights", "weight", "data", "learning", "neural", "network",
    "networks", "training", "computation", "system", "systems", "method", "methods",
    "correctly", "harder", "easier", "cannot", "makes", "issues", "issue", "right",
    "paper", "papers", "problem", "problems", "performance", "results", "study",
})

_DEFAULT_OFF_MODALITIES = (
    "video", "visual", "vision", "image", "multimodal", "speech", "audio",
    "medical", "clinical", "patient", "radiology", "histopathology",
    "brain", "neuroscience", "neuron biology", "robot", "robotics",
    "autonomous driving", "eeg", "fmri", "traffic", "weather",
    "precipitation", "3d printing", "polymer", "nanocluster",
    "superconducting", "cognitive model", "protein", "genomic", "molecular",
)


def _extract_json_block(text: str) -> Optional[Dict[str, Any]]:
    raw = (text or "").strip()
    if not raw:
        return None
    # Strip markdown code fences if present
    raw = re.sub(r"^```(?:json)?\s*", "", raw, flags=re.I)
    raw = re.sub(r"\s*```$", "", raw)
    start = raw.find("{")
    end = raw.rfind("}")
    if start == -1 or end <= start:
        return None
    try:
        parsed = json.loads(raw[start : end + 1])
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None


async def plan_academic_queries_llm(
    prompt: str,
    matched_thinkers: Optional[List[Dict[str, Any]]] = None,
    use_llm: bool = True,
) -> Dict[str, Any]:
    """
    General-purpose multi-angle academic query planner.
    Uses fast `gemini-4-carbon-low` (when available) to decompose any ML research question
    into 4 distinct scholarly search angles + arXiv queries + off-domain modality exclusions,
    falling back gracefully to deterministic `build_academic_queries`.
    """
    heuristic = build_academic_queries(prompt, matched_thinkers)
    fallback_queries = [q for q in [heuristic["oa_primary"], heuristic["oa_secondary"]] if q]
    fallback_plan = {
        "queries": fallback_queries,
        "arxiv_queries": [" ".join(heuristic["arxiv_terms"][:3])] if heuristic["arxiv_terms"] else [],
        "exclude_terms": [m for m in _DEFAULT_OFF_MODALITIES if m not in prompt.lower()],
        "planned_by": "heuristic",
    }

    allow_cli = use_llm and os.environ.get("STACKS_DISABLE_AGY_CLI_IN_TESTS", "0") != "1"
    if not allow_cli or not resolve_agy_cli_binary():
        return fallback_plan

    thinker_hint = ""
    if matched_thinkers:
        thinker_hint = "Matched researchers in local graph: " + ", ".join(t["name"] for t in matched_thinkers[:3]) + "\n"

    planner_prompt = (
        "You are an academic literature search planner for top ML venues (ICLR, NeurIPS, ICML, ACL, EMNLP, TACL). "
        "Do NOT call any tools.\n"
        "Decompose the user's research question into 4 SHORT, high-precision academic search queries (3-5 words each, never over-stuffed) "
        "covering distinct research facets:\n"
        "  1. Core empirical phenomenon & benchmarks\n"
        "  2. Mechanistic interpretability, internal representations, or weight geometry\n"
        "  3. Algorithmic methods (editing, adaptation, steering, routing, training)\n"
        "  4. Continual learning, interference, forgetting, or counter-evidence\n"
        "Return ONLY raw JSON with keys:\n"
        '{"queries": [4 short 3-5 word strings], "arxiv_queries": [2 concise 2-3 word queries], '
        '"exclude_terms": [6-10 off-domain modality/topic words NOT relevant to the question, e.g. video, visual, brain, medical, clinical, robot, traffic, weather]}\n\n'
        f"{thinker_hint}"
        f"Research question: {prompt}"
    )
    try:
        res = await run_agy_cli_headless(planner_prompt, "gemini-4-carbon-low", timeout_seconds=25)
        parsed = _extract_json_block((res or {}).get("response", ""))
        if not parsed:
            return fallback_plan
        queries = [str(q).strip()[:140] for q in (parsed.get("queries") or []) if isinstance(q, str) and len(str(q).strip()) >= 4][:4]
        arxiv_qs = [str(q).strip()[:100] for q in (parsed.get("arxiv_queries") or []) if isinstance(q, str) and len(str(q).strip()) >= 3][:2]
        raw_excl = [str(x).strip().lower() for x in (parsed.get("exclude_terms") or []) if isinstance(x, str) and len(str(x).strip()) >= 2]
        low_p = prompt.lower()
        # Never exclude a term the user explicitly asked about!
        excl = [t for t in dict.fromkeys(raw_excl + list(_DEFAULT_OFF_MODALITIES)) if t not in low_p][:18]
        if queries:
            return {
                "queries": queries,
                "arxiv_queries": arxiv_qs or fallback_plan["arxiv_queries"],
                "exclude_terms": excl,
                "planned_by": "gemini-4-carbon-low",
            }
    except Exception:
        pass
    return fallback_plan


def _rerank_and_dedup_papers(
    papers: List[Dict[str, Any]],
    prompt: str,
    queries: List[str],
    exclude_terms: Optional[List[str]] = None,
    limit: int = 12,
) -> List[Dict[str, Any]]:
    """
    Global multi-source deduplication + relevance reranking + facet-diversity balancing.
    Prevents noisy off-modality OpenAlex hits from crowding out core mechanistic papers
    or recent arXiv preprints.
    """
    import math

    low_prompt = prompt.lower()
    excl = [t.lower() for t in (exclude_terms or []) if t and t.lower() not in low_prompt]

    # Build weighted domain vocabulary from user prompt + planned queries
    prompt_terms = {
        t for t in re.findall(r"[a-z][a-z0-9-]{2,}", low_prompt)
        if t not in _CONVERSATIONAL_NOISE and t not in _GENERIC_ML_FTS_STOP
    }
    query_terms = {
        t for q in queries for t in re.findall(r"[a-z][a-z0-9-]{2,}", q.lower())
        if t not in _CONVERSATIONAL_NOISE and t not in _GENERIC_ML_FTS_STOP
    }
    all_terms = prompt_terms | query_terms

    # 1. Deduplicate by normalized title, preserving best venue/abstract copy
    best: Dict[str, Dict[str, Any]] = {}
    for p in papers:
        raw_t = str(p.get("title") or "").strip()
        if not raw_t:
            continue
        key = re.sub(r"[^a-z0-9]", "", raw_t.lower())[:54]
        if not key:
            continue
        if key not in best:
            best[key] = dict(p)
        else:
            prev = best[key]
            prev_bad = any(x in str(prev.get("venue") or "").lower() for x in ("underline", "zenodo"))
            curr_bad = any(x in str(p.get("venue") or "").lower() for x in ("underline", "zenodo"))
            prev_score = int(prev.get("citation_count") or 0) + (5 if prev.get("abstract") else 0)
            curr_score = int(p.get("citation_count") or 0) + (5 if p.get("abstract") else 0)
            if (prev_bad and not curr_bad) or (curr_score > prev_score and not curr_bad):
                merged = dict(p)
                if not merged.get("abstract") and prev.get("abstract"):
                    merged["abstract"] = prev["abstract"]
                best[key] = merged

    # 2. Score every unique candidate globally
    scored: List[Tuple[float, Dict[str, Any]]] = []
    for p in best.values():
        title_l = str(p.get("title") or "").lower()
        abs_l = str(p.get("abstract") or "").lower()
        venue_l = str(p.get("venue") or "").lower()
        year = int(p.get("year") or 2024)
        cites = int(p.get("citation_count") or 0)

        score = 0.0
        # Core prompt & planned-facet lexical matches
        title_hits = sum(1 for t in all_terms if re.search(rf"\b{re.escape(t)}", title_l))
        prompt_title_hits = sum(1 for t in prompt_terms if re.search(rf"\b{re.escape(t)}", title_l))
        prompt_abs_hits = sum(1 for t in prompt_terms if re.search(rf"\b{re.escape(t)}", abs_l))
        abs_hits = sum(1 for t in all_terms if re.search(rf"\b{re.escape(t)}", abs_l))
        score += title_hits * 2.8 + prompt_title_hits * 3.0 + min(abs_hits, 8) * 0.85

        # Prompt-Anchor Gate: prevent off-topic papers that matched only generic planner helper
        # words (e.g. "mechanistic", "representations") with ZERO overlap to the user's core terms!
        if prompt_terms and prompt_title_hits == 0 and prompt_abs_hits == 0:
            score -= 12.0

        # Strong penalty for off-modality / off-domain hits not asked for by the user
        for ex in excl:
            if re.search(rf"\b{re.escape(ex)}", title_l) or re.search(rf"\b{re.escape(ex)}", venue_l):
                score -= 10.0
            elif re.search(rf"\b{re.escape(ex)}", abs_l):
                score -= 2.5

        # Penalize pure dataset/supplementary Zenodo dumps when actual papers exist
        if "zenodo" in venue_l or title_l.startswith("data for ") or ": data for " in title_l:
            score -= 5.0

        # Reward top ML venues + recency (2024–2026) + log citations
        if any(v in venue_l for v in ("iclr", "neurips", "icml", "acl", "emnlp", "tacl", "aaai", "naacl", "colm", "arxiv")):
            score += 1.5
        if year >= 2025:
            score += 2.2
        elif year == 2024:
            score += 1.4
        elif year < 2021:
            score -= 1.0
        score += 0.9 * math.log10(cites + 1)
        if p.get("source") == "arxiv":
            score += 1.2

        scored.append((score, p))

    scored.sort(key=lambda x: x[0], reverse=True)
    # Strictly drop negatively-scored off-domain / unanchored candidates whenever any positive hits exist
    positive = [(s, p) for s, p in scored if s > 0.5]
    pool = positive if positive else scored

    # 3. Facet-balanced selection ordered by facet peak score so all relevant angles + arXiv are represented
    selected: List[Tuple[float, Dict[str, Any]]] = []
    selected_ids = set()
    by_facet: Dict[str, List[Tuple[float, Dict[str, Any]]]] = {}
    for s, p in pool:
        f = str(p.get("_facet") or p.get("source") or "general")
        by_facet.setdefault(f, []).append((s, p))

    facets_by_best = sorted(by_facet.keys(), key=lambda fk: by_facet[fk][0][0], reverse=True)

    # First pass: up to 2 top papers from each relevant facet
    for facet_key in facets_by_best:
        for s, p in by_facet[facet_key][:2]:
            pid = (p.get("source"), p.get("external_id"), p.get("title"))
            if pid not in selected_ids and len(selected) < limit:
                selected_ids.add(pid)
                selected.append((s, p))

    # Second pass: fill remaining slots by highest global score
    for s, p in pool:
        pid = (p.get("source"), p.get("external_id"), p.get("title"))
        if pid not in selected_ids and len(selected) < limit:
            selected_ids.add(pid)
            selected.append((s, p))

    # Final global sort by relevance score so the best papers always appear first
    selected.sort(key=lambda x: x[0], reverse=True)

    # Strip internal _facet tag cleanly
    cleaned: List[Dict[str, Any]] = []
    for _s, p in selected[:limit]:
        copy_p = {k: v for k, v in p.items() if not k.startswith("_")}
        cleaned.append(copy_p)
    return cleaned


def _dedup_papers(papers: List[Dict[str, Any]], limit: int = 8) -> List[Dict[str, Any]]:
    return _rerank_and_dedup_papers(papers, prompt="", queries=[], exclude_terms=[], limit=limit)


def build_academic_queries(
    prompt: str,
    matched_thinkers: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Converts a raw conversational research question into clean CS/ML technical queries
    so OpenAlex and arXiv return relevant ML papers instead of noisy keyword matches.
    Preserves short researcher names (e.g., Tri Dao, Albert Gu) when matched.
    """
    thinker_names = [str(t.get("name") or "").strip() for t in (matched_thinkers or []) if t.get("name")][:2]
    thinker_name_tokens = {
        tok for name in thinker_names for tok in re.findall(r"[A-Za-z]+", name.lower())
    }

    tokens = re.findall(r"[A-Za-z][A-Za-z0-9-]{1,}", prompt.lower())
    seen: List[str] = []
    for tok in tokens:
        if tok in _CONVERSATIONAL_NOISE or tok in seen or tok in thinker_name_tokens:
            continue
        if len(tok) < 4 and tok not in _ML_SHORT_TERMS:
            continue
        seen.append(tok)

    low = prompt.lower()
    ml_anchor = "language model" if any(k in low for k in ["llm", "language model", "transformer", "weights", "model"]) else "machine learning"
    core_terms = seen[:5]

    if thinker_names:
        author_phrase = " ".join(thinker_names)
        topic_tail = " ".join(core_terms[:3])
        oa_primary = f"{author_phrase} {topic_tail}".strip() if topic_tail else f"{author_phrase} {ml_anchor}"
        oa_secondary = f"{' '.join(core_terms[:4])} {ml_anchor}".strip() if len(core_terms) >= 2 else ""
        arxiv_terms = [n.split()[-1].lower() for n in thinker_names] + core_terms[:2]
        return {
            "core_terms": core_terms or [n.split()[-1].lower() for n in thinker_names],
            "oa_primary": oa_primary[:140],
            "oa_secondary": oa_secondary[:140],
            "arxiv_terms": arxiv_terms[:4],
        }

    if not core_terms:
        core_terms = _extract_keywords(prompt, 4)

    oa_primary = " ".join(core_terms[:4] + ([ml_anchor] if "language" not in core_terms and "transformer" not in core_terms else []))

    oa_secondary = ""
    if any(k in low for k in ["inject", "weights", "edit", "update", "forgetting", "continual", "memory", "routing"]):
        anchor2 = "knowledge editing" if ("inject" in low or "edit" in low or "weights" in low) else "continual learning"
        oa_secondary = f"{core_terms[0]} {anchor2} {ml_anchor}" if core_terms else f"{anchor2} {ml_anchor}"
    elif len(core_terms) >= 3:
        oa_secondary = " ".join(core_terms[:3]) + " neural network"

    return {
        "core_terms": core_terms,
        "oa_primary": oa_primary.strip()[:140],
        "oa_secondary": oa_secondary.strip()[:140],
        "arxiv_terms": core_terms[:4],
    }


async def _safe_academic_get(url: str, timeout: float = 15.0) -> Optional[httpx.Response]:
    safe_url = assert_allowed_academic_url(url)
    mailto = _openalex_mailto()
    try:
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
            resp = await client.get(
                safe_url,
                headers={
                    "User-Agent": f"StacksResearchICLR/1.0 (mailto:{mailto})",
                    "Accept": "application/json, application/atom+xml",
                },
            )
            return resp if resp.status_code == 200 else None
    except Exception:
        return None


async def search_openalex_works(query: str, limit: int = 6, min_year: int = 2018) -> List[Dict[str, Any]]:
    import math

    q = quote(query.strip()[:160])
    if not q:
        return []
    mailto = quote(_openalex_mailto())
    url = (
        f"https://api.openalex.org/works?search={q}"
        f"&filter=concepts.id:C41008148,publication_year:>{min_year - 1}"
        f"&sort=relevance_score:desc&per-page={min(limit * 2, 16)}&mailto={mailto}"
    )
    resp = await _safe_academic_get(url, timeout=10.0)
    if not resp:
        return []
    out: List[Dict[str, Any]] = []
    for w in resp.json().get("results", []):
        oa_id = str(w.get("id") or "").split("/")[-1]
        doi = str(w.get("doi") or "").replace("https://doi.org/", "")
        loc = w.get("primary_location") or {}
        src = loc.get("source") or {}
        venue = src.get("display_name") or "OpenAlex / Preprint"
        authors = [
            a["author"]["display_name"]
            for a in (w.get("authorships") or [])
            if isinstance(a, dict) and isinstance(a.get("author"), dict) and a["author"].get("display_name")
        ][:8]
        cites = int(w.get("cited_by_count") or 0)
        year = int(w.get("publication_year") or 2025)
        rel = float(w.get("relevance_score") or 1.0)
        # Re-rank: preserve semantic relevance while modestly rewarding citations & 2023–2026 recency
        score = rel * (1.0 + 0.14 * math.log10(cites + 1)) * (1.12 if year >= 2023 else 1.0)
        out.append({
            "source": "openalex",
            "external_id": oa_id,
            "title": str(w.get("display_name") or "").strip(),
            "year": year,
            "authors": authors,
            "venue": venue,
            "citation_count": cites,
            "url": w.get("id") or (f"https://doi.org/{doi}" if doi else ""),
            "doi": doi,
            "arxiv_id": "",
            "abstract": reconstruct_openalex_abstract(w.get("abstract_inverted_index"))[:1200],
            "_score": score,
        })
    out = [p for p in out if p["title"]]
    out.sort(key=lambda x: x["_score"], reverse=True)
    for p in out:
        p.pop("_score", None)
    return out[:limit]


async def live_openalex_bridging(author_names: List[str]) -> Dict[str, Any]:
    mailto = quote(_openalex_mailto())
    resolved: List[Dict[str, Any]] = []
    for name in author_names[:4]:
        q = quote(name.strip()[:120])
        if not q:
            continue
        r = await _safe_academic_get(
            f"https://api.openalex.org/authors?search={q}&per-page=3&mailto={mailto}"
        )
        if not r:
            continue
        top_list = r.json().get("results") or []
        if not top_list:
            continue
        top = top_list[0]
        oa_aid = str(top.get("id") or "").split("/")[-1]
        if not re.fullmatch(r"A\d+", oa_aid):
            continue
        wr = await _safe_academic_get(
            f"https://api.openalex.org/works?filter=author.id:{oa_aid}&sort=cited_by_count:desc&per-page=4&mailto={mailto}"
        )
        if not wr:
            continue
        wids = [
            str(w.get("id") or "").split("/")[-1]
            for w in (wr.json().get("results") or [])
            if re.fullmatch(r"W\d+", str(w.get("id") or "").split("/")[-1])
        ]
        if wids:
            resolved.append({"name": top.get("display_name") or name, "oa_id": oa_aid, "top_work_ids": wids})

    if len(resolved) < 2:
        return {"resolved_authors": resolved, "bridging_papers": []}

    filter_clauses = [f"cites:{'|'.join(r['top_work_ids'][:3])}" for r in resolved]
    flt = quote(",".join(filter_clauses))
    br = await _safe_academic_get(
        f"https://api.openalex.org/works?filter={flt}&sort=cited_by_count:desc&per-page=8&mailto={mailto}"
    )
    if not br:
        return {"resolved_authors": resolved, "bridging_papers": []}

    papers: List[Dict[str, Any]] = []
    for w in br.json().get("results", []):
        oa_id = str(w.get("id") or "").split("/")[-1]
        doi = str(w.get("doi") or "").replace("https://doi.org/", "")
        loc = w.get("primary_location") or {}
        src = loc.get("source") or {}
        authors = [
            a["author"]["display_name"]
            for a in (w.get("authorships") or [])
            if isinstance(a, dict) and isinstance(a.get("author"), dict) and a["author"].get("display_name")
        ][:6]
        papers.append({
            "source": "openalex",
            "external_id": oa_id,
            "title": str(w.get("display_name") or "").strip(),
            "year": int(w.get("publication_year") or 2025),
            "authors": authors,
            "venue": src.get("display_name") or "OpenAlex",
            "citation_count": int(w.get("cited_by_count") or 0),
            "url": w.get("id") or "",
            "doi": doi,
            "arxiv_id": "",
            "abstract": reconstruct_openalex_abstract(w.get("abstract_inverted_index"))[:900],
        })
    return {"resolved_authors": resolved, "bridging_papers": papers}


async def search_arxiv_live(query_or_id: str, limit: int = 5, terms_override: Optional[List[str]] = None) -> List[Dict[str, Any]]:
    id_match = re.search(r"(\d{4}\.\d{4,5}(?:v\d+)?)", query_or_id.strip())

    def _parse_atom(xml: str) -> List[Dict[str, Any]]:
        entries = xml.split("<entry>")[1:]
        parsed: List[Dict[str, Any]] = []
        for raw in entries:
            def grab(tag: str) -> str:
                m = re.search(rf"<{tag}[^>]*>([\s\S]*?)</{tag}>", raw, re.I)
                return re.sub(r"\s+", " ", m.group(1)).strip() if m else ""

            id_url = grab("id")
            ax_id = re.sub(r"v\d+$", "", id_url.split("/abs/")[-1] if "/abs/" in id_url else "")
            title = grab("title")
            if not title:
                continue
            summary = grab("summary")
            published = grab("published")
            year = int(published[:4]) if published[:4].isdigit() else 2025
            authors = [re.sub(r"\s+", " ", m).strip() for m in re.findall(r"<author>\s*<name>([\s\S]*?)</name>", raw, re.I)][:8]
            cat_m = re.search(r'<category[^>]*term="([^"]+)"', raw, re.I)
            parsed.append({
                "source": "arxiv",
                "external_id": ax_id,
                "title": title,
                "year": year,
                "authors": authors,
                "venue": f"arXiv ({cat_m.group(1)})" if cat_m else "arXiv",
                "citation_count": 0,
                "url": f"https://arxiv.org/abs/{ax_id}" if ax_id else "",
                "doi": "",
                "arxiv_id": ax_id,
                "abstract": summary[:1200],
            })
        return parsed

    if id_match:
        resp = await _safe_academic_get(f"https://export.arxiv.org/api/query?id_list={quote(id_match.group(1))}")
        return _parse_atom(resp.text) if resp else []

    terms = terms_override or build_academic_queries(query_or_id)["arxiv_terms"]
    terms = [re.sub(r"[^A-Za-z0-9-]", "", t) for t in terms if len(t) >= 3][:3]
    if not terms:
        return []

    cat_clause = "(cat:cs.LG OR cat:cs.CL OR cat:cs.AI)"
    # Try focused multi-term AND first, then gracefully relax to top 2 terms if sparse
    for k in (len(terms), min(2, len(terms))):
        sub = terms[:k]
        if not sub:
            continue
        term_clause = " AND ".join(f"all:{t}" for t in sub)
        q_str = f"{cat_clause} AND {term_clause}"
        url = f"https://export.arxiv.org/api/query?search_query={quote(q_str)}&sortBy=relevance&max_results={min(limit, 8)}"
        resp = await _safe_academic_get(url, timeout=6.0)
        if resp:
            hits = _parse_atom(resp.text)
            if len(hits) >= 2 or k <= 2:
                return hits
    return []


def ingest_live_paper_to_sqlite(conn: sqlite3.Connection, paper: Dict[str, Any], tag: str = "agent-saved") -> Dict[str, Any]:
    title = str(paper.get("title") or "").strip()
    if not title:
        raise ValueError("Paper title is required")
    year = int(paper.get("year") or 2025)
    authors = [str(a).strip() for a in (paper.get("authors") or []) if str(a).strip()]
    first_author = authors[0] if authors else "ML Research"
    bib_key = make_bib_key(first_author, year, title)
    sl = slugify(title)

    existing = conn.execute("SELECT id, bib_key FROM works WHERE slug = ? OR bib_key = ?", (sl, bib_key)).fetchone()
    if existing:
        return {"work_id": existing["id"], "bib_key": existing["bib_key"], "already_existed": True}

    now = datetime.date.today().isoformat()
    cur = conn.execute(
        """INSERT INTO works (
             bib_key, title, slug, year, venue, venue_tier, work_type, kind,
             arxiv_id, doi, openalex_id, url, abstract, full_text, language, held,
             read_status, citation_count, verification_status, referee_status,
             added_at, tags_json, collections_json, tldr
           ) VALUES (?, ?, ?, ?, ?, 'preprint', 'preprint', 'primary', ?, ?, ?, ?, ?, ?, 'EN', 1, 'parsed', ?, 'ok', 'accepted', ?, ?, '["Agent Saved"]', ?)""",
        (
            bib_key,
            title,
            sl,
            year,
            str(paper.get("venue") or "OpenAlex / arXiv"),
            str(paper.get("arxiv_id") or ""),
            str(paper.get("doi") or ""),
            str(paper.get("external_id") or "") if paper.get("source") == "openalex" else "",
            str(paper.get("url") or ""),
            str(paper.get("abstract") or ""),
            str(paper.get("abstract") or ""),
            int(paper.get("citation_count") or 0),
            now,
            json.dumps([tag, str(paper.get("source") or "live")]),
            str(paper.get("abstract") or title)[:220],
        ),
    )
    work_id = int(cur.lastrowid)
    for idx, author_name in enumerate(authors[:6]):
        tid = ensure_thinker(conn, author_name)
        conn.execute(
            "INSERT INTO work_authors (work_id, thinker_id, author_name, author_order, role) VALUES (?, ?, ?, ?, 'author')",
            (work_id, tid, author_name, idx),
        )
    rebuild_fts(conn)
    return {"work_id": work_id, "bib_key": bib_key, "already_existed": False}


def list_chat_history(conn: sqlite3.Connection, session_id: str = "default") -> List[Dict[str, Any]]:
    rows = conn.execute(
        "SELECT * FROM chat_messages WHERE session_id = ? ORDER BY id ASC LIMIT 60",
        (session_id,),
    ).fetchall()
    return [
        {
            "id": r["id"],
            "role": r["role"],
            "content": r["content"],
            "thoughts": r["thoughts"] or "",
            "tools_used": json_loads(r["tools_used_json"], []),
            "evidence": json_loads(r["evidence_json"], {}),
            "model_used": r["model_used"] or "",
            "created_at": r["created_at"] or "",
        }
        for r in rows
    ]


def clear_chat_history(conn: sqlite3.Connection, session_id: str = "default") -> None:
    conn.execute("DELETE FROM chat_messages WHERE session_id = ?", (session_id,))


def build_sandboxed_agy_config(
    api_key: str,
    model_id: str,
    thinking_level: str,
    system_instructions: str,
    custom_tools: List[Any],
):
    import google.antigravity as ga

    safe_model = model_id if model_id in ALLOWED_GEMINI_4_MODELS else "gemini-4-neon"
    t_attr = THINKING_LEVEL_MAP.get((thinking_level or "high").lower(), "HIGH")
    t_enum = getattr(ga.ThinkingLevel, t_attr, ga.ThinkingLevel.HIGH)

    target = ga.ModelTarget(
        name=safe_model,
        endpoint=ga.GeminiAPIEndpoint(
            api_key=api_key,
            options=ga.GeminiModelOptions(thinking_level=t_enum),
        ),
    )
    return ga.LocalAgentConfig(
        model=target,
        system_instructions=system_instructions,
        capabilities=ga.CapabilitiesConfig(
            enable_subagents=False,
            enabled_tools=[],
        ),
        tools=custom_tools,
        workspaces=[],
    )


def _create_readonly_graph_tools(
    captured_tools: List[Dict[str, str]],
    include_live_scholar: bool,
) -> List[Any]:
    def search_local_corpus(query: str) -> str:
        """Search the researcher's held local SQLite ML/ICLR paper corpus via FTS5."""
        kws = _extract_keywords(query, 4)
        with db_session() as conn:
            if kws:
                fts = " OR ".join(f'"{k}"' for k in kws)
                rows = conn.execute(
                    """SELECT w.id, w.bib_key, w.title, w.year, w.venue, w.tldr
                       FROM works_fts f JOIN works w ON w.id = f.work_id
                       WHERE works_fts MATCH ? LIMIT 6""",
                    (fts,),
                ).fetchall()
            else:
                rows = conn.execute("SELECT id, bib_key, title, year, venue, tldr FROM works LIMIT 6").fetchall()
            items = [dict(r) for r in rows]
        captured_tools.append({"tool": "agy_tool:search_local_corpus", "label": "AGY Tool · Corpus Search", "summary": f"Matched {len(items)} held papers"})
        return json.dumps(items)

    def get_thinker_citation_universe(thinker_name: str) -> str:
        """Inspect a researcher's Stacks Citation Universe."""
        with db_session() as conn:
            row = conn.execute("SELECT id, name FROM thinkers WHERE LOWER(name) LIKE ? LIMIT 1", (f"%{thinker_name.lower().strip()}%",)).fetchone()
            if not row:
                return json.dumps({"error": f"No thinker matched '{thinker_name}'"})
            uni = get_citation_universe(conn, row["id"], top_n=10)
            summary = {
                "thinker": uni["thinker"]["name"],
                "total_events": uni["summary"]["total_events"],
                "total_persons": uni["summary"]["total_persons"],
                "top_nodes": [
                    {"name": n["name"], "events": n["events"], "depth": n["deepest_engagement"], "stance": n["dominant_stance"]}
                    for n in uni["nodes"][:8]
                ],
            }
        captured_tools.append({"tool": "agy_tool:citation_universe", "label": f"AGY Tool · {summary['thinker']} Universe", "summary": f"{summary['total_events']} events"})
        return json.dumps(summary)

    def compare_shared_citation_universe(thinker_a: str, thinker_b: str) -> str:
        """Compute the Shared Citation Universe (A ∩ B) Jaccard overlap."""
        with db_session() as conn:
            ra = conn.execute("SELECT id, name FROM thinkers WHERE LOWER(name) LIKE ? LIMIT 1", (f"%{thinker_a.lower().strip()}%",)).fetchone()
            rb = conn.execute("SELECT id, name FROM thinkers WHERE LOWER(name) LIKE ? LIMIT 1", (f"%{thinker_b.lower().strip()}%",)).fetchone()
            if not ra or not rb:
                return json.dumps({"error": "One or both thinkers not found"})
            sh = get_shared_universe(conn, ra["id"], rb["id"])
            out = {
                "thinker_a": sh["thinker_a"]["name"],
                "thinker_b": sh["thinker_b"]["name"],
                "jaccard": sh["jaccard"],
                "top_shared": sh["shared_persons"][:6],
            }
        captured_tools.append({"tool": "agy_tool:shared_universe", "label": f"AGY Tool · {out['thinker_a']} ∩ {out['thinker_b']}", "summary": f"Jaccard {out['jaccard']['persons_pct']}%"})
        return json.dumps(out)

    def find_bridging_papers(researcher_names: str) -> str:
        """Find Referee bridging papers citing multiple comma-separated researchers."""
        names = [x.strip() for x in researcher_names.split(",") if x.strip()]
        with db_session() as conn:
            tids = []
            for nm in names[:5]:
                r = conn.execute("SELECT id FROM thinkers WHERE LOWER(name) LIKE ? LIMIT 1", (f"%{nm.lower()}%",)).fetchone()
                if r:
                    tids.append(r["id"])
            if len(tids) < 2:
                tids = [r["id"] for r in conn.execute("SELECT id FROM thinkers ORDER BY id ASC LIMIT 5").fetchall()]
            ca = run_cross_entity_analysis(conn, entity_ids=tids, min_entities=2, sort_by="relevance")
            out = {"entities": [e["name"] for e in ca["entities"]], "total_bridging": ca["total_bridging"], "top_papers": ca["papers"][:6]}
        captured_tools.append({"tool": "agy_tool:bridging", "label": "AGY Tool · Bridging", "summary": f"{out['total_bridging']} bridging papers"})
        return json.dumps(out)

    async def verify_claim_against_corpus(claim: str) -> str:
        """Verify or falsify a research claim against full-text passages."""
        with db_session() as conn:
            res = await verify_claim_passage(conn, claim)
        captured_tools.append({"tool": "agy_tool:verify_claim", "label": "AGY Tool · Claim Auditor", "summary": f"Verdict: {res['verdict']}"})
        return json.dumps({"verdict": res["verdict"], "flags": res["flags"], "matched_passages": res["matched_passages"][:4]})

    async def search_live_academic_literature(query: str) -> str:
        """Query live OpenAlex (250M+ works) and arXiv APIs."""
        if not include_live_scholar:
            return json.dumps({"disabled": True, "papers": []})
        oa, ax = await asyncio.gather(search_openalex_works(query, 4), search_arxiv_live(query, 3))
        merged = (oa + ax)[:6]
        captured_tools.append({"tool": "agy_tool:live_scholar", "label": "AGY Tool · Live Scholar", "summary": f"{len(merged)} live hits"})
        return json.dumps(merged)

    return [
        search_local_corpus,
        get_thinker_citation_universe,
        compare_shared_citation_universe,
        find_bridging_papers,
        verify_claim_against_corpus,
        search_live_academic_literature,
    ]


async def run_graph_research_chat(
    conn: sqlite3.Connection,
    message: str,
    mode: str = "auto",
    model_id: str = "gemini-4-neon",
    thinking_level: str = "high",
    session_id: str = "default",
    include_live_scholar: bool = True,
    use_llm: bool = True,
) -> Dict[str, Any]:
    prompt = message.strip()[:2000]
    if not prompt:
        raise ValueError("Empty prompt")

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    conn.execute(
        "INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', ?, ?)",
        (session_id, prompt, now_iso),
    )

    # Fetch recent turns for continuity
    prior_rows = conn.execute(
        "SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY id DESC LIMIT 6",
        (session_id,),
    ).fetchall()
    prior_turns = list(reversed([dict(r) for r in prior_rows]))[:-1]

    thinkers = [dict(r) for r in conn.execute("SELECT id, name, slug FROM thinkers ORDER BY id ASC").fetchall()]
    low = prompt.lower()
    matched_thinkers = []
    for t in thinkers:
        full = t["name"].lower()
        last = full.split()[-1]
        if full in low or (len(last) >= 4 and re.search(rf"\b{re.escape(last)}\b", prompt, re.I)):
            matched_thinkers.append(t)

    tools_used: List[Dict[str, str]] = []
    evidence: Dict[str, Any] = {
        "local_papers": [],
        "bridging_papers": [],
        "shared_universe": None,
        "universe_summary": None,
        "claim_audit": None,
        "blind_spots": [],
        "hypotheses": [],
        "live_scholar_papers": [],
        "live_bridging_papers": [],
    }

    wants_bridge = mode == "bridging" or (
        mode == "auto" and len(matched_thinkers) >= 2 and bool(re.search(r"\b(bridg\w*|at once|both cite|all of|together|intersect\w*|secondary|overlap\w*)\b", prompt, re.I))
    )
    wants_compare = mode == "compare" or (
        mode == "auto" and len(matched_thinkers) >= 2 and bool(re.search(r"\b(compar\w*|vs\.?|versus|shared|differ\w*|diverg\w*)\b|∩", prompt, re.I))
    )
    wants_falsify = mode == "falsify" or (
        mode == "auto" and bool(re.search(r"\b(hypothes\w*|kill.?test|falsif\w*|refut\w*|kill-log|stress.?test)\b", prompt, re.I))
    )
    wants_verify = mode == "verify" or (
        mode == "auto" and bool(re.search(r"\b(verify|re-read|fact.?check|misquot\w*)\b|\\cite\{", prompt, re.I))
    )
    wants_iclr = mode == "iclr" or (
        mode == "auto" and bool(re.search(r"\b(iclr|oral|blind.?spot\w*|related work|reviewer\w*|rebuttal|draft|scoop\w*)\b", prompt, re.I))
    )
    wants_live = include_live_scholar and mode in {"scholar", "bridging", "auto"}

    # 1. Deterministic Stacks/Referee graph tools + live OpenAlex/arXiv
    kws = _extract_keywords(prompt, 5)
    if kws:
        fts_q = " OR ".join(f'"{k}"' for k in kws[:3])
        rows = conn.execute(
            """SELECT w.id, w.bib_key, w.title, w.year, w.venue, w.tldr
               FROM works_fts f JOIN works w ON w.id = f.work_id
               WHERE works_fts MATCH ? LIMIT 6""",
            (fts_q,),
        ).fetchall()
        evidence["local_papers"] = [dict(r) for r in rows]
        if evidence["local_papers"]:
            tools_used.append({
                "tool": "sqlite_corpus_search",
                "label": "SQLite Stacks Corpus",
                "summary": f"Matched {len(evidence['local_papers'])} held papers",
            })

    if wants_compare and len(matched_thinkers) >= 2:
        sh = get_shared_universe(conn, matched_thinkers[0]["id"], matched_thinkers[1]["id"])
        evidence["shared_universe"] = {
            "thinker_a": sh["thinker_a"]["name"],
            "thinker_b": sh["thinker_b"]["name"],
            "thinker_a_id": sh["thinker_a"]["id"],
            "thinker_b_id": sh["thinker_b"]["id"],
            "jaccard": sh["jaccard"],
            "cross_citations": sh["cross_citations"],
            "top_shared": sh["shared_persons"][:6],
            "only_a": [{"name": x["name"], "events": x["events"]} for x in sh["only_a"][:4]],
            "only_b": [{"name": x["name"], "events": x["events"]} for x in sh["only_b"][:4]],
        }
        tools_used.append({
            "tool": "shared_universe",
            "label": f"{sh['thinker_a']['name']} ∩ {sh['thinker_b']['name']}",
            "summary": f"Jaccard {sh['jaccard']['persons_pct']}% researchers · {sh['jaccard']['shared_works_total']} shared works",
        })
    elif len(matched_thinkers) == 1:
        uni = get_citation_universe(conn, matched_thinkers[0]["id"], top_n=12)
        evidence["universe_summary"] = {
            "thinker_id": uni["thinker"]["id"],
            "thinker_name": uni["thinker"]["name"],
            "total_events": uni["summary"]["total_events"],
            "total_persons": uni["summary"]["total_persons"],
            "top_nodes": [
                {"name": n["name"], "events": n["events"], "depth": n["deepest_engagement"], "stance": n["dominant_stance"]}
                for n in uni["nodes"][:6]
            ],
        }
        tools_used.append({
            "tool": "citation_universe",
            "label": f"{uni['thinker']['name']} Universe",
            "summary": f"{uni['summary']['total_events']} events across {uni['summary']['total_persons']} cited researchers",
        })

    if wants_bridge:
        target_ids = [t["id"] for t in matched_thinkers[:5]] if len(matched_thinkers) >= 2 else [t["id"] for t in thinkers[:5]]
        ca = run_cross_entity_analysis(conn, entity_ids=target_ids, min_entities=2, sort_by="relevance")
        evidence["bridging_papers"] = [
            {
                "work_id": p["work_id"],
                "bib_key": p["bib_key"],
                "title": p["title"],
                "authors": p["authors"],
                "year": p["year"],
                "venue": p["venue"],
                "entities_hit": p["entities_hit"],
                "entities_total": p["entities_total"],
                "balance_pct": p["balance_pct"],
                "relevance": p["relevance"],
                "distribution": p["distribution"],
            }
            for p in ca["papers"][:6]
        ]
        tools_used.append({
            "tool": "referee_bridging",
            "label": "Referee Bridging Matrix",
            "summary": f"{ca['total_bridging']} bridging papers across {len(ca['entities'])} researchers",
        })
        if wants_live and len(matched_thinkers) >= 2:
            try:
                live_b = await live_openalex_bridging([t["name"] for t in matched_thinkers[:3]])
                evidence["live_bridging_papers"] = live_b["bridging_papers"][:6]
                if evidence["live_bridging_papers"]:
                    tools_used.append({
                        "tool": "openalex_live_bridging",
                        "label": "OpenAlex 250M+ Live Bridging",
                        "summary": f"Found {len(evidence['live_bridging_papers'])} global multi-author bridging papers",
                    })
            except Exception:
                pass

    if wants_verify or wants_falsify:
        audit = await verify_claim_passage(
            conn,
            prompt,
            matched_thinkers[0]["id"] if matched_thinkers else None,
            use_llm=False,
        )
        evidence["claim_audit"] = {
            "verdict": audit["verdict"],
            "confidence": audit["confidence"],
            "flags": audit["flags"],
            "matched_passages": audit["matched_passages"][:4],
        }
        tools_used.append({
            "tool": "claim_verifier",
            "label": "Claim & Passage Auditor",
            "summary": f"Verdict: {audit['verdict']} ({len(audit['flags'])} flags)",
        })

    if wants_falsify:
        hyps = [dict(r) for r in conn.execute("SELECT code, title, status, kill_reason, contradicting_evidence_json FROM hypotheses ORDER BY id ASC LIMIT 5").fetchall()]
        evidence["hypotheses"] = [
            {
                "code": h["code"],
                "title": h["title"],
                "status": h["status"],
                "kill_reason": h["kill_reason"],
                "contradicting_count": len(json_loads(h["contradicting_evidence_json"], [])),
            }
            for h in hyps
        ]
        tools_used.append({
            "tool": "hypothesis_ledger",
            "label": "Hypothesis Kill-Log",
            "summary": f"Audited {len(hyps)} hypotheses ({sum(1 for h in hyps if h['status'] == 'killed')} killed)",
        })

    if wants_iclr:
        ws = get_iclr_draft_workspace(conn, 1)
        if ws:
            evidence["blind_spots"] = ws["blind_spots"][:6]
            tools_used.append({
                "tool": "iclr_blindspots",
                "label": "ICLR Oral Studio Audit",
                "summary": f"Oral Readiness {ws['oral_readiness']['overall_score']}/100 · {len(ws['blind_spots'])} blind spots",
            })

    if wants_live:
        plan = await plan_academic_queries_llm(prompt, matched_thinkers, use_llm=use_llm)
        planned_qs = plan.get("queries") or []
        arxiv_qs = plan.get("arxiv_queries") or []
        tasks = []
        meta = []
        for idx, q_text in enumerate(planned_qs[:4]):
            tasks.append(search_openalex_works(q_text, 5, min_year=2019))
            meta.append(("oa", f"facet_{idx}"))
        for idx, aq_str in enumerate(arxiv_qs[:2]):
            ax_terms = [t for t in re.findall(r"[A-Za-z][A-Za-z0-9-]{1,}", aq_str) if len(t) >= 3][:3]
            if ax_terms:
                tasks.append(search_arxiv_live(aq_str, 5, terms_override=ax_terms))
                meta.append(("ax", f"arxiv_{idx}"))
        try:
            results = await asyncio.wait_for(
                asyncio.gather(*tasks, return_exceptions=True),
                timeout=16.0,
            )
        except asyncio.TimeoutError:
            results = []
        cands: List[Dict[str, Any]] = []
        oa_cnt = 0
        ax_cnt = 0
        for (kind, fid), res_item in zip(meta, results):
            if not isinstance(res_item, list):
                continue
            if kind == "oa":
                oa_cnt += len(res_item)
            else:
                ax_cnt += len(res_item)
            for p in res_item:
                pc = dict(p)
                pc["_facet"] = fid
                cands.append(pc)
        evidence["live_scholar_papers"] = _rerank_and_dedup_papers(
            cands, prompt=prompt, queries=planned_qs, exclude_terms=plan.get("exclude_terms"), limit=12
        )
        if evidence["live_scholar_papers"]:
            tools_used.append({
                "tool": "live_scholar_graph",
                "label": "Multi-Angle OpenAlex + arXiv (CS/ML)",
                "summary": f"Reranked top {len(evidence['live_scholar_papers'])} from {oa_cnt} OpenAlex + {ax_cnt} arXiv ML hits",
            })

    # 2. Deterministic grounded fallback
    fallback_lines = [
        "### Graph-Grounded Research Synthesis",
        f"Executed **{len(tools_used)} citation-graph tools** across your local SQLite Stacks/Referee database and live OpenAlex/arXiv indices.",
    ]
    if evidence["shared_universe"]:
        su = evidence["shared_universe"]
        fallback_lines.append(
            f"\n**Shared Citation Universe ({su['thinker_a']} ∩ {su['thinker_b']})**: Jaccard overlap is **{su['jaccard']['persons_pct']}%** across researchers ({su['jaccard']['shared_works_total']} shared works). Top shared anchors: "
            + ", ".join(f"{x['name']} ({x['a_events']}|{x['b_events']})" for x in su["top_shared"])
        )
    if evidence["bridging_papers"]:
        fallback_lines.append(
            "\n**Top Referee Bridging Papers (citing multiple entities simultaneously):**\n"
            + "\n".join(
                f"- **{p['title']}** ({p['year']}, `\\cite{{{p['bib_key']}}}`) — {p['entities_hit']}/{p['entities_total']} entities · Balance {p['balance_pct']}% · Relev. {p['relevance']}"
                for p in evidence["bridging_papers"][:4]
            )
        )
    if evidence["claim_audit"] and evidence["claim_audit"].get("flags"):
        fallback_lines.append(
            "\n**Falsification / Verification Flags:**\n"
            + "\n".join(f"- {f}" for f in evidence["claim_audit"]["flags"])
        )
    if evidence["blind_spots"]:
        fallback_lines.append(
            "\n**ICLR Oral Related Work Blind Spots:**\n"
            + "\n".join(f"- **{b['title']}** ({b['year']}) [{b['priority'].upper()}] — {b['reason']}" for b in evidence["blind_spots"][:4])
        )
    if evidence["live_scholar_papers"]:
        fallback_lines.append(
            "\n**Live OpenAlex / arXiv Hits (click '+ Save to Graph' below to ingest):**\n"
            + "\n".join(f"- **{p['title']}** ({p['year']}, {p['venue']}, {p['citation_count']} cites)" for p in evidence["live_scholar_papers"][:4])
        )

    answer_text = "\n".join(fallback_lines)
    thoughts_text = ""
    model_used = "graph-deterministic-engine"

    # 3. PRIMARY ENGINE: Official Unmodified Antigravity CLI (`agy -p`) using User's Own Antigravity Credits!
    cfg = get_settings(conn)
    provider = (cfg.get("llm_provider") or "agy-cli").lower().strip()
    allow_agy_cli = use_llm and os.environ.get("STACKS_DISABLE_AGY_CLI_IN_TESTS", "0") != "1"

    if allow_agy_cli and provider in {"agy-cli", "agy-sdk", "auto", ""} and resolve_agy_cli_binary():
        cli_slug = resolve_agy_cli_model_slug(model_id, thinking_level)
        evidence_json = json.dumps(evidence, ensure_ascii=False)[:42000]
        history_block = ""
        if prior_turns:
            history_block = "RECENT CONVERSATION CONTEXT:\n" + "\n".join(
                f"{t['role'].upper()}: {t['content'][:500]}" for t in prior_turns[-4:]
            ) + "\n\n"

        cli_prompt = (
            "You are an elite ICLR Area Chair and ML Research Assistant inside the user's private Stacks & Referee citation-graph workbench.\n"
            "STRICT RULES:\n"
            "1. Do NOT call any filesystem, shell, or workspace tools — answer purely from the RETRIEVED GRAPH & LIVE SCHOLAR EVIDENCE below (plus web search only if critical).\n"
            "2. Ground EVERY citation, number, and claim strictly in the provided evidence — never invent papers or fake metrics.\n"
            "3. Help rapidly reject weak hypotheses, pinpoint Oral-level novelty gaps, highlight Related Work blind spots, and explain multi-entity bridging papers.\n"
            "4. Write sharp, high-signal markdown citing exact \\cite{bib_key} or (Author, Year) from the evidence.\n\n"
            f"{history_block}"
            f"RESEARCH QUESTION:\n{prompt}\n\n"
            f"RETRIEVED GRAPH & LIVE SCHOLAR EVIDENCE (SQLite Stacks/Referee + OpenAlex 250M+ + arXiv):\n{evidence_json}"
        )
        try:
            cli_res = await run_agy_cli_headless(cli_prompt, cli_slug, timeout_seconds=150)
            if cli_res and cli_res.get("response"):
                answer_text = cli_res["response"]
                usage = cli_res.get("usage") or {}
                in_t = usage.get("input_tokens", 0)
                out_t = usage.get("output_tokens", 0)
                th_t = usage.get("thinking_tokens", 0)
                dur = cli_res.get("duration_seconds", 0)
                model_used = f"agy-credits:{cli_res['model_slug']} ({dur}s · {out_t} out / {th_t} think tok)"
                tools_used.append({
                    "tool": "agy_cli_credits",
                    "label": f"Antigravity Credits · {cli_res['model_slug']}",
                    "summary": f"{dur}s · {in_t:,} in / {out_t:,} out / {th_t:,} thinking tokens",
                })
        except Exception:
            pass

    # 4. SECONDARY FALLBACK: `google-antigravity` Python SDK if GEMINI_API_KEY explicitly configured
    elif use_llm:
        api_key = (cfg.get("llm_api_key") or os.environ.get("GEMINI_API_KEY", "")).strip()
        if api_key:
            try:
                import google.antigravity as ga

                safe_model = model_id if model_id in ALLOWED_GEMINI_4_MODELS else "gemini-4-neon"
                sdk_tools = _create_readonly_graph_tools(tools_used, include_live_scholar)
                agent_cfg = build_sandboxed_agy_config(
                    api_key=api_key,
                    model_id=safe_model,
                    thinking_level=thinking_level,
                    system_instructions="You are an elite ICLR Area Chair grounded strictly in the citation graph.",
                    custom_tools=sdk_tools,
                )
                async with ga.Agent(agent_cfg) as agent:
                    resp = await agent.chat(f"{prompt}\n\nEVIDENCE:\n{json.dumps(evidence)[:32000]}")
                    text_chunks: List[str] = []
                    thought_chunks: List[str] = []

                    async def _rt():
                        async for tok in resp:
                            text_chunks.append(tok)

                    async def _rth():
                        try:
                            async for th in resp.thoughts:
                                thought_chunks.append(th)
                        except Exception:
                            pass

                    await asyncio.gather(_rt(), _rth())
                    if "".join(text_chunks).strip():
                        answer_text = "".join(text_chunks).strip()
                        thoughts_text = "".join(thought_chunks).strip()[:4000]
                        model_used = f"agy-sdk:{safe_model} ({thinking_level.upper()})"
            except Exception:
                pass

    saved_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    cur = conn.execute(
        """INSERT INTO chat_messages (session_id, role, content, thoughts, tools_used_json, evidence_json, model_used, created_at)
           VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?)""",
        (
            session_id,
            answer_text,
            thoughts_text,
            json.dumps(tools_used),
            json.dumps(evidence),
            model_used,
            saved_at,
        ),
    )
    return {
        "message": {
            "id": int(cur.lastrowid),
            "role": "assistant",
            "content": answer_text,
            "thoughts": thoughts_text,
            "tools_used": tools_used,
            "evidence": evidence,
            "model_used": model_used,
            "created_at": saved_at,
        },
        "agy_status": get_agy_sdk_status(conn),
    }


async def stream_graph_research_chat(
    message: str,
    mode: str = "auto",
    model_id: str = "gemini-4-neon",
    thinking_level: str = "high",
    session_id: str = "default",
    include_live_scholar: bool = True,
    use_llm: bool = True,
) -> AsyncGenerator[Dict[str, Any], None]:
    """
    Real-time SSE event generator emitting live step progress, early graph & live
    OpenAlex/arXiv evidence cards, and real-time token/thought deltas from `agy -p --output-format stream-json`.
    """
    t0 = time.monotonic()
    prompt = message.strip()[:2000]
    if not prompt:
        yield {"type": "error", "detail": "Empty prompt"}
        return

    def elapsed_ms() -> int:
        return int((time.monotonic() - t0) * 1000)

    steps_log: List[Dict[str, Any]] = []

    def make_step(step_id: str, title: str, status: str, detail: str = "") -> Dict[str, Any]:
        ev = {
            "type": "step",
            "id": step_id,
            "title": title,
            "status": status,
            "detail": detail,
            "elapsed_ms": elapsed_ms(),
        }
        # Track final state for persistence
        found = False
        for i, s in enumerate(steps_log):
            if s["id"] == step_id:
                steps_log[i] = {"id": step_id, "title": title, "status": status, "detail": detail, "elapsed_ms": ev["elapsed_ms"]}
                found = True
                break
        if not found:
            steps_log.append({"id": step_id, "title": title, "status": status, "detail": detail, "elapsed_ms": ev["elapsed_ms"]})
        return ev

    # Step 1: Parse prompt & plan graph tools
    yield make_step("route", "Plan citation-graph & scholar queries", "running", "Detecting researchers, claims, and routing mode…")

    now_iso = datetime.datetime.now(datetime.timezone.utc).isoformat()
    with db_session() as conn:
        conn.execute(
            "INSERT INTO chat_messages (session_id, role, content, created_at) VALUES (?, 'user', ?, ?)",
            (session_id, prompt, now_iso),
        )
        prior_rows = conn.execute(
            "SELECT role, content FROM chat_messages WHERE session_id = ? ORDER BY id DESC LIMIT 6",
            (session_id,),
        ).fetchall()
        prior_turns = list(reversed([dict(r) for r in prior_rows]))[:-1]
        thinkers = [dict(r) for r in conn.execute("SELECT id, name, slug FROM thinkers ORDER BY id ASC").fetchall()]
        cfg = get_settings(conn)

    low = prompt.lower()
    matched_thinkers = []
    for t in thinkers:
        full = t["name"].lower()
        last = full.split()[-1]
        if full in low or (len(last) >= 4 and re.search(rf"\b{re.escape(last)}\b", prompt, re.I)):
            matched_thinkers.append(t)

    kws = _extract_keywords(prompt, 6)
    specific_kws = [k for k in kws if k.lower() not in _GENERIC_ML_FTS_STOP and k.lower() not in _CONVERSATIONAL_NOISE]
    wants_bridge = mode == "bridging" or (
        mode == "auto" and len(matched_thinkers) >= 2 and bool(re.search(r"\b(bridg\w*|at once|both cite|all of|together|intersect\w*|secondary|overlap\w*)\b", prompt, re.I))
    )
    wants_compare = mode == "compare" or (
        mode == "auto" and len(matched_thinkers) >= 2 and bool(re.search(r"\b(compar\w*|vs\.?|versus|shared|differ\w*|diverg\w*)\b|∩", prompt, re.I))
    )
    wants_falsify = mode == "falsify" or (
        mode == "auto" and bool(re.search(r"\b(hypothes\w*|kill.?test|falsif\w*|refut\w*|kill-log|stress.?test)\b", prompt, re.I))
    )
    wants_verify = mode == "verify" or (
        mode == "auto" and bool(re.search(r"\b(verify|re-read|fact.?check|misquot\w*)\b|\\cite\{", prompt, re.I))
    )
    wants_iclr = mode == "iclr" or (
        mode == "auto" and bool(re.search(r"\b(iclr|oral|blind.?spot\w*|related work|reviewer\w*|rebuttal|draft|scoop\w*)\b", prompt, re.I))
    )
    wants_live = include_live_scholar and mode in {"scholar", "bridging", "auto"}

    # Optional multi-angle query planning (fast gemini-4-carbon-low with hard 18s ceiling)
    scholar_plan: Dict[str, Any] = {"queries": [], "arxiv_queries": [], "exclude_terms": [], "planned_by": "skipped"}
    if wants_live:
        try:
            scholar_plan = await asyncio.wait_for(
                plan_academic_queries_llm(prompt, matched_thinkers, use_llm=use_llm),
                timeout=18.0,
            )
        except Exception:
            hq = build_academic_queries(prompt, matched_thinkers)
            scholar_plan = {
                "queries": [q for q in [hq["oa_primary"], hq["oa_secondary"]] if q],
                "arxiv_queries": [" ".join(hq["arxiv_terms"][:3])] if hq["arxiv_terms"] else [],
                "exclude_terms": [m for m in _DEFAULT_OFF_MODALITIES if m not in low],
                "planned_by": "heuristic-timeout-fallback",
            }

    route_parts = [f"mode={mode}"]
    if matched_thinkers:
        route_parts.append("researchers=" + ", ".join(t["name"] for t in matched_thinkers[:3]))
    if scholar_plan.get("queries"):
        route_parts.append(f"{len(scholar_plan['queries'])} planned angles ({scholar_plan['planned_by']})")
    elif specific_kws:
        route_parts.append("terms=" + ", ".join(specific_kws[:4]))
    yield make_step("route", "Plan citation-graph & multi-angle scholar queries", "done", " · ".join(route_parts))

    tools_used: List[Dict[str, str]] = []
    evidence: Dict[str, Any] = {
        "local_papers": [],
        "bridging_papers": [],
        "shared_universe": None,
        "universe_summary": None,
        "claim_audit": None,
        "blind_spots": [],
        "hypotheses": [],
        "live_scholar_papers": [],
        "live_bridging_papers": [],
        "planned_queries": scholar_plan.get("queries", []),
    }

    # Step 2: Query local SQLite Stacks & Referee citation graph (strictly fast deterministic!)
    yield make_step("graph", "Query SQLite Stacks & Referee citation graph", "running", "Searching FTS5 corpus, universes, and citation ledgers…")
    graph_summaries: List[str] = []
    with db_session() as conn:
        if specific_kws:
            rows = []
            if len(specific_kws) >= 2:
                and_q = " AND ".join(f'"{k}"' for k in specific_kws[:2])
                rows = conn.execute(
                    """SELECT w.id, w.bib_key, w.title, w.year, w.venue, w.tldr
                       FROM works_fts f JOIN works w ON w.id = f.work_id
                       WHERE works_fts MATCH ? ORDER BY bm25(works_fts) LIMIT 6""",
                    (and_q,),
                ).fetchall()
            if not rows:
                or_q = " OR ".join(f'"{k}"' for k in specific_kws[:3])
                rows = conn.execute(
                    """SELECT w.id, w.bib_key, w.title, w.year, w.venue, w.tldr
                       FROM works_fts f JOIN works w ON w.id = f.work_id
                       WHERE works_fts MATCH ? ORDER BY bm25(works_fts) LIMIT 5""",
                    (or_q,),
                ).fetchall()
            evidence["local_papers"] = [dict(r) for r in rows]
            if evidence["local_papers"]:
                s = f"{len(evidence['local_papers'])} held papers"
                graph_summaries.append(s)
                tools_used.append({"tool": "sqlite_corpus_search", "label": "SQLite Stacks Corpus", "summary": f"Matched {s}"})

        if wants_compare and len(matched_thinkers) >= 2:
            sh = get_shared_universe(conn, matched_thinkers[0]["id"], matched_thinkers[1]["id"])
            evidence["shared_universe"] = {
                "thinker_a": sh["thinker_a"]["name"],
                "thinker_b": sh["thinker_b"]["name"],
                "thinker_a_id": sh["thinker_a"]["id"],
                "thinker_b_id": sh["thinker_b"]["id"],
                "jaccard": sh["jaccard"],
                "cross_citations": sh["cross_citations"],
                "top_shared": sh["shared_persons"][:6],
                "only_a": [{"name": x["name"], "events": x["events"]} for x in sh["only_a"][:4]],
                "only_b": [{"name": x["name"], "events": x["events"]} for x in sh["only_b"][:4]],
            }
            s = f"Jaccard {sh['jaccard']['persons_pct']}% ({sh['thinker_a']['name']} ∩ {sh['thinker_b']['name']})"
            graph_summaries.append(s)
            tools_used.append({"tool": "shared_universe", "label": f"{sh['thinker_a']['name']} ∩ {sh['thinker_b']['name']}", "summary": s})
        elif len(matched_thinkers) == 1:
            uni = get_citation_universe(conn, matched_thinkers[0]["id"], top_n=12)
            evidence["universe_summary"] = {
                "thinker_id": uni["thinker"]["id"],
                "thinker_name": uni["thinker"]["name"],
                "total_events": uni["summary"]["total_events"],
                "total_persons": uni["summary"]["total_persons"],
                "top_nodes": [
                    {"name": n["name"], "events": n["events"], "depth": n["deepest_engagement"], "stance": n["dominant_stance"]}
                    for n in uni["nodes"][:6]
                ],
            }
            s = f"{uni['summary']['total_events']} events in {uni['thinker']['name']} universe"
            graph_summaries.append(s)
            tools_used.append({"tool": "citation_universe", "label": f"{uni['thinker']['name']} Universe", "summary": s})

        if wants_bridge:
            target_ids = [t["id"] for t in matched_thinkers[:5]] if len(matched_thinkers) >= 2 else [t["id"] for t in thinkers[:5]]
            ca = run_cross_entity_analysis(conn, entity_ids=target_ids, min_entities=2, sort_by="relevance")
            evidence["bridging_papers"] = [
                {
                    "work_id": p["work_id"],
                    "bib_key": p["bib_key"],
                    "title": p["title"],
                    "authors": p["authors"],
                    "year": p["year"],
                    "venue": p["venue"],
                    "entities_hit": p["entities_hit"],
                    "entities_total": p["entities_total"],
                    "balance_pct": p["balance_pct"],
                    "relevance": p["relevance"],
                    "distribution": p["distribution"],
                }
                for p in ca["papers"][:6]
            ]
            s = f"{ca['total_bridging']} bridging papers"
            graph_summaries.append(s)
            tools_used.append({"tool": "referee_bridging", "label": "Referee Bridging Matrix", "summary": f"{s} across {len(ca['entities'])} researchers"})

        if wants_verify or wants_falsify:
            audit = await verify_claim_passage(
                conn,
                prompt,
                matched_thinkers[0]["id"] if matched_thinkers else None,
                use_llm=False,
            )
            evidence["claim_audit"] = {
                "verdict": audit["verdict"],
                "confidence": audit["confidence"],
                "flags": audit["flags"],
                "matched_passages": audit["matched_passages"][:4],
            }
            graph_summaries.append(f"claim audit: {audit['verdict']}")
            tools_used.append({"tool": "claim_verifier", "label": "Claim & Passage Auditor", "summary": f"Verdict: {audit['verdict']} ({len(audit['flags'])} flags)"})

        if wants_falsify:
            hyps = [dict(r) for r in conn.execute("SELECT code, title, status, kill_reason, contradicting_evidence_json FROM hypotheses ORDER BY id ASC LIMIT 5").fetchall()]
            evidence["hypotheses"] = [
                {"code": h["code"], "title": h["title"], "status": h["status"], "kill_reason": h["kill_reason"], "contradicting_count": len(json_loads(h["contradicting_evidence_json"], []))}
                for h in hyps
            ]
            tools_used.append({"tool": "hypothesis_ledger", "label": "Hypothesis Kill-Log", "summary": f"Audited {len(hyps)} hypotheses"})

        if wants_iclr:
            ws = get_iclr_draft_workspace(conn, 1)
            if ws:
                evidence["blind_spots"] = ws["blind_spots"][:6]
                graph_summaries.append(f"{len(ws['blind_spots'])} ICLR blind spots")
                tools_used.append({"tool": "iclr_blindspots", "label": "ICLR Oral Studio Audit", "summary": f"Readiness {ws['oral_readiness']['overall_score']}/100 · {len(ws['blind_spots'])} blind spots"})

    yield make_step(
        "graph",
        "Query SQLite Stacks & Referee citation graph",
        "done",
        " · ".join(graph_summaries) if graph_summaries else "Scanned corpus (no direct keyword hits — expanding to live scholar)",
    )

    # Step 3: Live OpenAlex (CS/ML multi-angle relevance + recency) & arXiv (cs.LG/CL/AI) parallel sweep
    if wants_live:
        planned_qs = scholar_plan.get("queries") or []
        arxiv_qs = scholar_plan.get("arxiv_queries") or []
        exclude_terms = scholar_plan.get("exclude_terms") or []
        q_preview = " | ".join(f'"{q}"' for q in planned_qs[:3]) if planned_qs else prompt[:80]
        yield make_step("scholar", "Search live OpenAlex (CS/ML) & arXiv across angles", "running", q_preview)

        all_candidates: List[Dict[str, Any]] = []
        oa_raw_count = 0
        ax_raw_count = 0
        live_b_count = 0
        tasks = []
        task_meta: List[Tuple[str, str]] = []

        for idx, q_text in enumerate(planned_qs[:4]):
            facet_id = f"facet_{idx}"
            tasks.append(search_openalex_works(q_text, 6, min_year=2019))
            task_meta.append(("oa", facet_id))
            # Also pull bleeding-edge 2024–2026 work on every facet!
            tasks.append(search_openalex_works(q_text, 4, min_year=2024))
            task_meta.append(("oa", facet_id))

        for idx, aq_str in enumerate(arxiv_qs[:2]):
            ax_terms = [t for t in re.findall(r"[A-Za-z][A-Za-z0-9-]{1,}", aq_str) if len(t) >= 3][:3]
            if ax_terms:
                tasks.append(search_arxiv_live(aq_str, 5, terms_override=ax_terms))
                task_meta.append(("ax", f"arxiv_{idx}"))

        if wants_bridge and len(matched_thinkers) >= 2:
            tasks.append(live_openalex_bridging([t["name"] for t in matched_thinkers[:3]]))
            task_meta.append(("bridge", "bridge"))

        try:
            results = await asyncio.wait_for(
                asyncio.gather(*tasks, return_exceptions=True),
                timeout=16.0,
            )
        except asyncio.TimeoutError:
            results = []
        for (kind, facet_id), res_item in zip(task_meta, results):
            if kind == "oa" and isinstance(res_item, list):
                oa_raw_count += len(res_item)
                for p in res_item:
                    p_copy = dict(p)
                    p_copy["_facet"] = facet_id
                    all_candidates.append(p_copy)
            elif kind == "ax" and isinstance(res_item, list):
                ax_raw_count += len(res_item)
                for p in res_item:
                    p_copy = dict(p)
                    p_copy["_facet"] = facet_id
                    all_candidates.append(p_copy)
            elif kind == "bridge" and isinstance(res_item, dict):
                evidence["live_bridging_papers"] = res_item.get("bridging_papers", [])[:6]
                live_b_count = len(evidence["live_bridging_papers"])
                if live_b_count:
                    tools_used.append({"tool": "openalex_live_bridging", "label": "OpenAlex 250M+ Live Bridging", "summary": f"Found {live_b_count} multi-author bridging papers"})

        evidence["live_scholar_papers"] = _rerank_and_dedup_papers(
            all_candidates,
            prompt=prompt,
            queries=planned_qs,
            exclude_terms=exclude_terms,
            limit=12,
        )
        if evidence["live_scholar_papers"]:
            tools_used.append({
                "tool": "live_scholar_graph",
                "label": "Multi-Angle OpenAlex + arXiv (CS/ML)",
                "summary": f"Reranked top {len(evidence['live_scholar_papers'])} from {oa_raw_count} OpenAlex + {ax_raw_count} arXiv hits across {len(planned_qs)} angles",
            })
        yield make_step(
            "scholar",
            "Search live OpenAlex (CS/ML) & arXiv across angles",
            "done",
            f"Top {len(evidence['live_scholar_papers'])} ranked from {oa_raw_count} OpenAlex + {ax_raw_count} arXiv hits" + (f" + {live_b_count} live bridging" if live_b_count else ""),
        )
    else:
        yield make_step("scholar", "Search live OpenAlex (CS/ML) & arXiv across angles", "skipped", "Disabled by toggle")

    # Emit evidence cards IMMEDIATELY so the user can inspect papers while the LLM reasons!
    yield {"type": "evidence", "evidence": evidence, "tools_used": tools_used}

    # Build deterministic fallback text
    fallback_lines = [
        "### Graph-Grounded Research Synthesis",
        f"Executed **{len(tools_used)} citation-graph tools** across your local SQLite Stacks/Referee database and live OpenAlex/arXiv indices.",
    ]
    if evidence["shared_universe"]:
        su = evidence["shared_universe"]
        fallback_lines.append(
            f"\n**Shared Citation Universe ({su['thinker_a']} ∩ {su['thinker_b']})**: Jaccard overlap is **{su['jaccard']['persons_pct']}%** across researchers."
        )
    if evidence["bridging_papers"]:
        fallback_lines.append(
            "\n**Top Referee Bridging Papers:**\n"
            + "\n".join(f"- **{p['title']}** ({p['year']}, `\\cite{{{p['bib_key']}}}`) — {p['entities_hit']}/{p['entities_total']} entities" for p in evidence["bridging_papers"][:4])
        )
    if evidence["live_scholar_papers"]:
        fallback_lines.append(
            "\n**Live OpenAlex / arXiv Hits:**\n"
            + "\n".join(f"- **{p['title']}** ({p['year']}, {p['venue']}, {p['citation_count']} cites)" for p in evidence["live_scholar_papers"][:4])
        )

    answer_text = "\n".join(fallback_lines)
    thoughts_text = ""
    model_used = "graph-deterministic-engine"

    # Step 4: Real-time streaming synthesis via official unmodified `agy -p --output-format stream-json`
    provider = (cfg.get("llm_provider") or "agy-cli").lower().strip()
    allow_agy_cli = use_llm and os.environ.get("STACKS_DISABLE_AGY_CLI_IN_TESTS", "0") != "1"
    agy_bin = resolve_agy_cli_binary()

    if allow_agy_cli and provider in {"agy-cli", "agy-sdk", "auto", ""} and agy_bin:
        cli_slug = resolve_agy_cli_model_slug(model_id, thinking_level)
        yield make_step("llm", f"Synthesize with {cli_slug} (Antigravity Credits)", "running", "Thinking over retrieved citation-graph & live scholar evidence…")

        evidence_json = json.dumps(evidence, ensure_ascii=False)[:42000]
        history_block = ""
        if prior_turns:
            history_block = "RECENT CONVERSATION CONTEXT:\n" + "\n".join(
                f"{t['role'].upper()}: {t['content'][:500]}" for t in prior_turns[-4:]
            ) + "\n\n"

        cli_prompt = (
            "You are a rigorous peer reviewer and scholarly research assistant inside the user's private Stacks & The Referee workbench.\n"
            "STRICT RULES:\n"
            "1. Do NOT call any filesystem, shell, or workspace tools.\n"
            "2. You SHOULD proactively run 3-6 targeted `search_web` queries (prioritizing arxiv.org and peer-reviewed conferences/journals from 2024-2026) "
            "to uncover cutting-edge mechanistic interpretability, representation/weight geometry, editing/adaptation, and negative-result papers "
            "beyond what OpenAlex already returned below — verify exact paper titles, authors, years, venues/arXiv IDs, and concrete metrics.\n"
            "3. Ground EVERY citation, number, and claim strictly in retrieved OpenAlex/arXiv evidence or verified search_web results — NEVER invent papers, arXiv IDs, or metrics. Whenever a verified paper has an arXiv ID or DOI (or local `\\cite{bib_key}`), include it inline as `arXiv:XXXX.XXXXX` or `DOI: 10.xxxx/...` so the user gets 1-click inline PDF preview pills directly inside your text.\n"
            "4. IGNORE unrelated local SQLite corpus entries (`local_papers`, `hypotheses`, `blind_spots`) if they come from a different subfield; only cite local `\\cite{bib_key}` papers when they genuinely connect.\n"
            "5. Structure your answer with high-signal scientific rigor:\n"
            "   - **Critical Assessment & Causal Decomposition** (directly test whether the user's premise conflates distinct mechanisms)\n"
            "   - **Mechanistic & Representation Evidence** (what actually happens inside the system, model layers, or subspaces — citing exact papers & empirical metrics)\n"
            "   - **Empirical Failure Modes vs. What Actually Works** (clean comparison table across paradigms and baselines)\n"
            "   - **Falsifiable Research Directions & Kill Criteria**\n"
            "   - **Key Papers to Ingest Next** (curated high-signal list with exact title, author, year/venue, and why it matters)\n"
            "6. Formatting: Write clean GitHub-Flavored Markdown with standard LaTeX math rendered by KaTeX (`$...$` for inline math like `$W' = W + \\Delta W$` or `$\\mathcal{O}(1)$`, and `$$...$$` on its own line for display equations). Escape literal currency dollars as `\\$`.\n\n"
            f"{history_block}"
            f"RESEARCH QUESTION:\n{prompt}\n\n"
            f"RETRIEVED GRAPH & MULTI-ANGLE LIVE SCHOLAR EVIDENCE:\n{evidence_json}"
        )

        AGY_SANDBOX_DIR.mkdir(parents=True, exist_ok=True)
        proc = await asyncio.create_subprocess_exec(
            agy_bin,
            "-p",
            cli_prompt,
            "--model",
            cli_slug,
            "--output-format",
            "stream-json",
            "--disable-slash-commands",
            "--print-timeout",
            "180s",
            cwd=str(AGY_SANDBOX_DIR),
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.PIPE,
        )
        streamed_chunks: List[str] = []
        streamed_thoughts: List[str] = []
        final_result: Optional[Dict[str, Any]] = None
        first_token_seen = False
        web_started: set[int] = set()
        web_done: set[int] = set()
        llm_deadline = time.monotonic() + 195.0

        try:
            assert proc.stdout is not None
            while True:
                if time.monotonic() > llm_deadline:
                    yield make_step("llm", f"Synthesize with {cli_slug} (Antigravity Credits)", "error", "Timed out after 195s")
                    break
                try:
                    line_b = await asyncio.wait_for(proc.stdout.readline(), timeout=2.0)
                except asyncio.TimeoutError:
                    # Emit smooth heartbeat tick so user sees live progress during deep thinking
                    yield {
                        "type": "heartbeat",
                        "elapsed_ms": elapsed_ms(),
                        "phase": "streaming" if first_token_seen else "thinking",
                    }
                    if proc.returncode is not None:
                        break
                    continue

                if not line_b:
                    break
                line = line_b.decode("utf-8", errors="replace").strip()
                if not line.startswith("{"):
                    continue
                try:
                    evt = json.loads(line)
                except Exception:
                    continue

                ev_name = evt.get("event")
                if ev_name == "step_update":
                    su = evt.get("step_update") or {}
                    st_type = str(su.get("step_type") or "")
                    st_state = str(su.get("state") or "").upper()
                    is_terminal = st_state in {"DONE", "COMPLETED", "FINISHED", "ERROR", "FAILED", "CANCELLED"}
                    td = su.get("text_delta")
                    th = su.get("thinking_delta") or su.get("thought_delta")
                    if th:
                        streamed_thoughts.append(str(th))
                        yield {"type": "thought_delta", "delta": str(th)}
                    if td:
                        if not first_token_seen:
                            first_token_seen = True
                            # Auto-close web verification step as soon as synthesis streaming starts!
                            if web_started:
                                web_done.update(web_started)
                                yield make_step(
                                    "web_verify",
                                    "Verify recent literature via web search",
                                    "done",
                                    f"{len(web_done)} web literature lookups completed",
                                )
                            yield make_step("llm", f"Synthesize with {cli_slug} (Antigravity Credits)", "running", "Streaming grounded response…")
                        streamed_chunks.append(str(td))
                        yield {"type": "text_delta", "delta": str(td)}
                    elif st_type and st_type not in {"user_input", "agent_response"}:
                        tool_nm = str(su.get("tool_name") or "").strip()
                        sidx = int(su.get("step_index") or 0)
                        if tool_nm == "search_web":
                            web_started.add(sidx)
                            if is_terminal:
                                web_done.add(sidx)
                            in_flight = max(0, len(web_started - web_done))
                            detail_txt = (
                                f"{len(web_done)} completed · {in_flight} running…"
                                if in_flight > 0
                                else f"{len(web_done)} web literature lookups completed"
                            )
                            yield make_step(
                                "web_verify",
                                "Verify recent literature via web search",
                                "running" if in_flight > 0 else "done",
                                detail_txt,
                            )
                        elif tool_nm:
                            yield make_step(
                                f"agy_{sidx}",
                                f"Agent tool: {tool_nm}",
                                "done" if is_terminal else "running",
                                st_state.lower() or "running",
                            )
                elif ev_name == "result":
                    final_result = evt.get("result") or {}

            await proc.wait()
        finally:
            if proc.returncode is None:
                try:
                    proc.kill()
                except Exception:
                    pass

        # Guarantee ZERO steps are ever left stuck as "running" once synthesis ends!
        if web_started and len(web_done) < len(web_started):
            web_done.update(web_started)
            yield make_step(
                "web_verify",
                "Verify recent literature via web search",
                "done",
                f"{len(web_done)} web literature lookups completed",
            )
        for s_item in steps_log:
            if s_item["id"] != "llm" and s_item["status"] == "running":
                s_item["status"] = "done"

        joined_stream = "".join(streamed_chunks).strip()
        final_resp = str((final_result or {}).get("response") or "").strip() or joined_stream
        if final_resp:
            answer_text = final_resp
            thoughts_text = "".join(streamed_thoughts).strip()[:4000]
            usage = (final_result or {}).get("usage") or {}
            in_t = int(usage.get("input_tokens") or 0)
            out_t = int(usage.get("output_tokens") or 0)
            th_t = int(usage.get("thinking_tokens") or 0)
            dur = round(float((final_result or {}).get("duration_seconds") or (elapsed_ms() / 1000.0)), 2)
            model_used = f"agy-credits:{cli_slug} ({dur}s · {out_t} out / {th_t} think tok)"
            tools_used.append({
                "tool": "agy_cli_credits",
                "label": f"Antigravity Credits · {cli_slug}",
                "summary": f"{dur}s · {in_t:,} in / {out_t:,} out / {th_t:,} thinking tokens",
            })
            yield make_step(
                "llm",
                f"Synthesize with {cli_slug} (Antigravity Credits)",
                "done",
                f"{dur}s · {out_t:,} output / {th_t:,} thinking tokens",
            )
        else:
            yield make_step("llm", f"Synthesize with {cli_slug} (Antigravity Credits)", "error", "Fell back to deterministic graph synthesis")
    else:
        yield make_step("llm", "Deterministic Graph Synthesis", "done", "Compiled grounded citation-graph summary")

    # Persist final assistant message + step trace in SQLite
    saved_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    evidence["steps"] = steps_log
    with db_session() as conn:
        cur = conn.execute(
            """INSERT INTO chat_messages (session_id, role, content, thoughts, tools_used_json, evidence_json, model_used, created_at)
               VALUES (?, 'assistant', ?, ?, ?, ?, ?, ?)""",
            (
                session_id,
                answer_text,
                thoughts_text,
                json.dumps(tools_used),
                json.dumps(evidence),
                model_used,
                saved_at,
            ),
        )
        msg_id = int(cur.lastrowid)
        agy_status = get_agy_sdk_status(conn)

    yield {
        "type": "done",
        "message": {
            "id": msg_id,
            "role": "assistant",
            "content": answer_text,
            "thoughts": thoughts_text,
            "tools_used": tools_used,
            "evidence": evidence,
            "steps": steps_log,
            "model_used": model_used,
            "created_at": saved_at,
        },
        "agy_status": agy_status,
        "elapsed_ms": elapsed_ms(),
    }
