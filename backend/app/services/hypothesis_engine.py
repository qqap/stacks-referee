import json
import re
import sqlite3
import time
from datetime import datetime
from typing import Any, AsyncIterator, Dict, List, Optional

from app.db import db_session, json_loads
from app.services.citation_engine import DEPTH_RANK
from app.services.llm_provider import get_settings, stream_with_llm, synthesize_with_llm


STOPWORDS = {
    "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has", "had",
    "not", "but", "can", "into", "over", "under", "their", "they", "them", "when", "where", "which",
    "while", "using", "based", "more", "than", "also", "such", "only", "both", "between", "across",
    "paper", "model", "models", "method", "methods", "show", "shows", "showed", "prove", "proves",
}


def _clean_excerpt(text: str, limit: int = 210) -> str:
    s = re.sub(r"\s+", " ", (text or "")).strip()
    if len(s) <= limit:
        return s
    cut = s[:limit].rsplit(" ", 1)[0].rstrip(" ,;:-")
    return f"{cut}…"


def _extract_keywords(text: str, limit: int = 12) -> List[str]:
    tokens = re.findall(r"[a-zA-Z0-9_\-]{3,}", (text or "").lower())
    freq: Dict[str, int] = {}
    for tok in tokens:
        if tok in STOPWORDS or tok.isdigit():
            continue
        freq[tok] = freq.get(tok, 0) + 1
    ranked = sorted(freq.items(), key=lambda x: (-x[1], -len(x[0])))
    return [k for k, _ in ranked[:limit]]


def _fts_or_query(keywords: List[str]) -> str:
    clean = [re.sub(r"[^a-zA-Z0-9]", "", k) for k in keywords if len(re.sub(r"[^a-zA-Z0-9]", "", k)) >= 3]
    if not clean:
        return ""
    return " OR ".join(f'"{k}"' for k in clean[:8])


async def verify_claim_passage(
    conn: sqlite3.Connection,
    passage: str,
    thinker_id: Optional[int] = None,
    work_id: Optional[int] = None,
    use_llm: bool = True,
) -> Dict[str, Any]:
    """
    Morozov's 'Re-read a claim about [Entity]' verifier (bottom of media_1.jpg) supercharged for ML/ICLR:
    Finds the cited place in the held corpus, extracts numbers/claims/citations, checks alignment,
    and flags potential misquotes, overclaiming, or missing caveats.
    """
    keywords = _extract_keywords(passage, limit=10)
    years_mentioned = [int(y) for y in re.findall(r"\b(19\d{2}|20[0-2]\d)\b", passage)]
    numbers_mentioned = re.findall(r"\b\d+(?:\.\d+)?%?(?:x|×|k|M|B|T)?\b", passage)
    bib_keys = re.findall(r"\\cite[pt]?\{([^}]+)\}", passage)
    explicit_keys = [k.strip() for grp in bib_keys for k in grp.split(",") if k.strip()]

    matched_works: List[Dict[str, Any]] = []
    matched_passages: List[Dict[str, Any]] = []
    seen_wids = set()

    # 1. Exact \cite{bib_key} resolution
    for bk in explicit_keys:
        row = conn.execute("SELECT * FROM works WHERE bib_key = ?", (bk,)).fetchone()
        if row and row["id"] not in seen_wids:
            seen_wids.add(row["id"])
            matched_works.append(dict(row))

    # 2. Explicit work_id or thinker_id scope
    if work_id and work_id not in seen_wids:
        row = conn.execute("SELECT * FROM works WHERE id = ?", (work_id,)).fetchone()
        if row:
            seen_wids.add(row["id"])
            matched_works.append(dict(row))

    # 3. FTS5 search over works_fts
    fts_q = _fts_or_query(keywords)
    if fts_q:
        try:
            sql = """
                SELECT w.*, bm25(works_fts) AS rank
                FROM works_fts
                JOIN works w ON w.id = works_fts.work_id
                WHERE works_fts MATCH ?
            """
            params: List[Any] = [fts_q]
            if thinker_id:
                sql += " AND w.id IN (SELECT work_id FROM work_authors WHERE thinker_id = ? UNION SELECT cited_work_id FROM citation_events WHERE cited_thinker_id = ?)"
                params.extend([thinker_id, thinker_id])
            sql += " ORDER BY rank LIMIT 8"
            for r in conn.execute(sql, params).fetchall():
                if r["id"] not in seen_wids:
                    seen_wids.add(r["id"])
                    matched_works.append(dict(r))
        except Exception:
            pass

    # 4. FTS5 search over citation_events passages_fts
    if fts_q:
        try:
            p_rows = conn.execute(
                """SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.bib_key AS citing_bib_key,
                          bm25(passages_fts) AS rank
                   FROM passages_fts
                   JOIN citation_events ce ON ce.id = passages_fts.event_id
                   JOIN works cw ON cw.id = ce.citing_work_id
                   WHERE passages_fts MATCH ?
                   ORDER BY rank LIMIT 8""",
                (fts_q,),
            ).fetchall()
            for r in p_rows:
                matched_passages.append(
                    {
                        "event_id": r["id"],
                        "citing_work_id": r["citing_work_id"],
                        "citing_title": r["citing_title"],
                        "citing_year": r["citing_year"],
                        "citing_bib_key": r["citing_bib_key"],
                        "cited_author_name": r["cited_author_name"],
                        "cited_title": r["cited_title"],
                        "cited_year": r["cited_year"],
                        "page_num": r["page_num"],
                        "section_name": r["section_name"],
                        "stance": r["stance"],
                        "quote_passage": r["quote_passage"],
                        "explanation": r["explanation"],
                    }
                )
        except Exception:
            pass

    # Deterministic fidelity & risk scoring
    corpus_blob = " ".join((w.get("abstract", "") + " " + w.get("full_text", "")) for w in matched_works[:5]).lower()
    corpus_blob += " " + " ".join(p["quote_passage"] for p in matched_passages[:6]).lower()

    kw_hits = [k for k in keywords if k in corpus_blob]
    kw_coverage = len(kw_hits) / max(len(keywords), 1)
    num_hits = [n for n in numbers_mentioned if n.lower() in corpus_blob]
    num_misses = [n for n in numbers_mentioned if n.lower() not in corpus_blob and not re.match(r"^(19|20)\d{2}$", n)]
    contradicting_events = [p for p in matched_passages if p["stance"] in {"criticizes", "refutes"}]
    overclaim_words = [w for w in ["always", "proves unconditionally", "completely eliminates", "strictly dominates everywhere", "solves", "bypasses"] if w in passage.lower()]

    if not matched_works and not matched_passages:
        verdict = "ungrounded"
        confidence = 0.2
    elif contradicting_events and (overclaim_words or num_misses):
        verdict = "contested_or_overclaimed"
        confidence = 0.48
    elif num_misses or overclaim_words:
        verdict = "needs_qualification"
        confidence = 0.64
    elif kw_coverage >= 0.45:
        verdict = "supported"
        confidence = round(min(0.95, 0.65 + kw_coverage * 0.3), 2)
    else:
        verdict = "partial_match"
        confidence = round(0.4 + kw_coverage * 0.3, 2)

    flags: List[str] = []
    if explicit_keys:
        missing_keys = [bk for bk in explicit_keys if not any(w["bib_key"] == bk for w in matched_works)]
        if missing_keys:
            flags.append(f"Unresolved LaTeX \\cite keys not in corpus: {', '.join(missing_keys)}")
    if num_misses:
        flags.append(f"Quantitative claims not literally matched in held snippets: {', '.join(num_misses[:5])} — verify exact table/figure in PDF.")
    if overclaim_words:
        flags.append(f"Strong universal phrasing detected ({', '.join(overclaim_words)}): ICLR reviewers frequently penalize unqualified claims.")
    if contradicting_events:
        flags.append(f"Found {len(contradicting_events)} critical/refuting citation passage(s) in the corpus on this exact topic.")

    fallback_analysis = (
        f"**Verdict: {verdict.replace('_', ' ').upper()}** (keyword alignment {int(kw_coverage * 100)}% across {len(matched_works)} held works & {len(matched_passages)} indexed passages).\n\n"
        + ("**Audit Flags:**\n" + "\n".join(f"- {fl}" for fl in flags) + "\n\n" if flags else "**Audit Flags:** None — claim terminology aligns cleanly with held sources.\n\n")
        + (
            "**Closest Ground-Truth Sources:**\n"
            + "\n".join(f"- **{w['title']}** ({w['year']}, `{w['bib_key']}`, {w['venue']}): {_clean_excerpt(w['abstract'], 210)}" for w in matched_works[:4])
            if matched_works
            else "No matching held papers found — consider ingesting the cited paper via arXiv ID or PDF upload first."
        )
    )

    if use_llm:
        llm_summary, model_used = await synthesize_with_llm(
            conn,
            "You are a meticulous scholarly fact-checker in Stacks & The Referee verifying a claim or quotation against held source papers. Respond in crisp Markdown with KaTeX math (`$...$`) where relevant.",
            f"Claim to verify:\n{passage}\n\nMatched source abstracts:\n"
            + "\n---\n".join(f"{w['title']} ({w['year']}): {w['abstract']}" for w in matched_works[:4])
            + "\n\nMatched citation passages:\n"
            + "\n".join(f"[{p['citing_title']} p.{p['page_num']}, stance={p['stance']}]: {p['quote_passage']}" for p in matched_passages[:4])
            + "\n\nWeigh the claim strictly against the source texts: is it accurate, distorted, missing conditions/assumptions, or refuted?",
            fallback_analysis,
            thinking_level="low",
        )
    else:
        llm_summary, model_used = fallback_analysis, "deterministic-claim-auditor"

    return {
        "verdict": verdict,
        "confidence": confidence,
        "keywords": keywords,
        "explicit_cite_keys": explicit_keys,
        "numbers_checked": {"matched": num_hits, "unmatched": num_misses},
        "flags": flags,
        "analysis_markdown": llm_summary,
        "model_used": model_used,
        "matched_works": [
            {
                "id": w["id"],
                "bib_key": w["bib_key"],
                "title": w["title"],
                "year": w["year"],
                "venue": w["venue"],
                "held": bool(w["held"]),
                "abstract": w["abstract"],
            }
            for w in matched_works[:6]
        ],
        "matched_passages": matched_passages[:6],
    }


async def stress_test_hypothesis(conn: sqlite3.Connection, hypothesis_id: int) -> Dict[str, Any]:
    """
    Rapid Hypothesis Rejection Engine:
    Scans the entire Stacks full-text corpus + citation stances for supporting evidence,
    contradicting/hypothesis-killing evidence, and prior-art scoop risks.
    """
    h = conn.execute("SELECT * FROM hypotheses WHERE id = ?", (hypothesis_id,)).fetchone()
    if not h:
        raise ValueError("Hypothesis not found")

    query_text = f"{h['title']} {h['claim']} {h['falsification_criterion']}"
    keywords = _extract_keywords(query_text, limit=10)
    fts_q = _fts_or_query(keywords)

    supporting: List[Dict[str, Any]] = []
    contradicting: List[Dict[str, Any]] = []
    scoop_risks: List[Dict[str, Any]] = []

    if fts_q:
        try:
            w_rows = conn.execute(
                """SELECT w.*, bm25(works_fts) AS rank
                   FROM works_fts
                   JOIN works w ON w.id = works_fts.work_id
                   WHERE works_fts MATCH ?
                   ORDER BY rank LIMIT 12""",
                (fts_q,),
            ).fetchall()
            for w in w_rows:
                tags = json_loads(w["tags_json"], [])
                item = {
                    "work_id": w["id"],
                    "bib_key": w["bib_key"],
                    "title": w["title"],
                    "year": w["year"],
                    "venue": w["venue"],
                    "note": _clean_excerpt(w["tldr"] or w["abstract"], 210),
                }
                if "hypothesis-killer" in tags or any(k in (w["abstract"] or "").lower() for k in ["lower bound", "cannot", "fail", "mirage", "refute", "limitation", "degrade"]):
                    contradicting.append(item)
                else:
                    supporting.append(item)
                if w["year"] >= 2024 and ("bridging-paper" in tags or w["venue_tier"] in {"oral", "spotlight"}):
                    scoop_risks.append({**item, "risk": f"Recent {w['venue']} ({w['year']}) paper overlapping core concepts—audit delta before claiming novelty."})
        except Exception:
            pass

        try:
            p_rows = conn.execute(
                """SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.bib_key AS citing_bib_key
                   FROM passages_fts
                   JOIN citation_events ce ON ce.id = passages_fts.event_id
                   JOIN works cw ON cw.id = ce.citing_work_id
                   WHERE passages_fts MATCH ?
                   LIMIT 12""",
                (fts_q,),
            ).fetchall()
            for p in p_rows:
                entry = {
                    "work_id": p["citing_work_id"],
                    "bib_key": p["citing_bib_key"],
                    "title": f"{p['citing_title']} (p. {p['page_num']}, {p['stance']})",
                    "year": p["citing_year"],
                    "note": _clean_excerpt(p["quote_passage"], 220),
                }
                if p["stance"] in {"criticizes", "refutes"}:
                    contradicting.append(entry)
                elif p["stance"] in {"builds_on", "evidence", "theorem", "ally"}:
                    supporting.append(entry)
        except Exception:
            pass

    # Deduplicate by work_id
    def dedup(lst: List[Dict[str, Any]], cap: int = 6) -> List[Dict[str, Any]]:
        seen = set()
        out = []
        for x in lst:
            k = (x.get("work_id"), x.get("title"))
            if k in seen:
                continue
            seen.add(k)
            out.append(x)
            if len(out) >= cap:
                break
        return out

    supporting = dedup(supporting, 6)
    contradicting = dedup(contradicting, 6)
    scoop_risks = dedup(scoop_risks, 4)

    kill_ratio = len(contradicting) / max(len(supporting) + len(contradicting), 1)
    recommended_action = (
        "STRONG KILL / NARROW SIGNAL — review contradicting bounds immediately before spending GPU hours."
        if kill_ratio >= 0.55
        else ("SHARPEN SCOPE — credible support exists, but explicit counter-evidence & recent Oral papers require tighter theoretical conditions."
              if contradicting or scoop_risks
              else "GREEN LIGHT — proceed to minimal falsification ablation.")
    )

    fallback_brief = (
        f"### Rapid Falsification Verdict\n**Recommendation:** {recommended_action}\n\n"
        f"- **Supporting signals found:** {len(supporting)}\n"
        f"- **Contradicting / Killer signals found:** {len(contradicting)}\n"
        f"- **Recent Scoop-Risk papers (2024+):** {len(scoop_risks)}\n\n"
        f"**Fastest Cheap Experiment to Kill/Validate:** Design a 1-day synthetic probe testing `{h['falsification_criterion'][:180]}` before launching full-scale pretraining."
    )
    stress_brief, model_used = await synthesize_with_llm(
        conn,
        "You are a rigorous scholarly falsification auditor in Stacks & The Referee helping researchers reject weak hypotheses early. Output structured Markdown with KaTeX math where helpful.",
        f"Hypothesis {h['code']}: {h['title']}\nClaim: {h['claim']}\nFalsification criterion: {h['falsification_criterion']}\nSupporting evidence: {json.dumps(supporting[:4])}\nContradicting evidence: {json.dumps(contradicting[:4])}\nScoop risk: {json.dumps(scoop_risks[:3])}\nGive a sharp, concrete verdict: should they kill, narrow, or pursue this hypothesis, and what exact killer experiment should they run first?",
        fallback_brief,
        thinking_level="medium",
    )

    now = datetime.now().strftime("%Y-%m-%d")
    conn.execute(
        """UPDATE hypotheses SET supporting_evidence_json = ?, contradicting_evidence_json = ?,
           scoop_risk_json = ?, updated_at = ? WHERE id = ?""",
        (json.dumps(supporting), json.dumps(contradicting), json.dumps(scoop_risks), now, hypothesis_id),
    )
    return {
        "hypothesis_id": hypothesis_id,
        "recommended_action": recommended_action,
        "supporting_evidence": supporting,
        "contradicting_evidence": contradicting,
        "scoop_risk": scoop_risks,
        "stress_brief_markdown": stress_brief,
        "model_used": model_used,
    }


async def stream_verify_claim_passage(
    passage: str,
    thinker_id: Optional[int] = None,
    work_id: Optional[int] = None,
) -> AsyncIterator[Dict[str, Any]]:
    t0 = time.monotonic()

    def elapsed_ms() -> int:
        return int((time.monotonic() - t0) * 1000)

    yield {
        "type": "step",
        "id": "corpus",
        "title": "Scan held corpus & citation passages (FTS5)",
        "status": "running",
        "detail": "Matching explicit keys, numbers, and source passages…",
        "elapsed_ms": elapsed_ms(),
    }
    with db_session() as conn:
        base = await verify_claim_passage(conn, passage, thinker_id, work_id, use_llm=False)
        cfg = get_settings(conn)

    mw = base["matched_works"]
    mp = base["matched_passages"]
    yield {
        "type": "step",
        "id": "corpus",
        "title": "Scan held corpus & citation passages (FTS5)",
        "status": "done",
        "detail": f"{len(mw)} works · {len(mp)} passages · baseline verdict: {base['verdict'].replace('_', ' ')}",
        "elapsed_ms": elapsed_ms(),
    }

    sys_p = (
        "You are a meticulous scholarly fact-checker in Stacks & The Referee verifying a claim against held source papers. "
        "Respond in crisp GitHub-Flavored Markdown with concise bullets and KaTeX math (`$...$`) where relevant."
    )
    usr_p = (
        f"Claim to verify:\n{passage}\n\nMatched source abstracts:\n"
        + "\n---\n".join(f"{w['title']} ({w['year']}, `\\cite{{{w['bib_key']}}}`): {w['abstract']}" for w in mw[:4])
        + "\n\nMatched citation passages:\n"
        + "\n".join(f"[{p['citing_title']} p.{p['page_num']}, stance={p['stance']}]: {p['quote_passage']}" for p in mp[:4])
        + "\n\nWeigh the claim strictly against the source texts: is it accurate, distorted, missing conditions/assumptions, or refuted?"
    )

    final_md = base["analysis_markdown"]
    model_used = base["model_used"]
    thoughts = ""
    async for ev in stream_with_llm(
        cfg,
        sys_p,
        usr_p,
        base["analysis_markdown"],
        thinking_level="low",
        timeout_seconds=75,
        task_label="Verify claim against held copies",
    ):
        if ev.get("type") == "llm_done":
            final_md = str(ev.get("text") or final_md)
            model_used = str(ev.get("model_used") or model_used)
            thoughts = str(ev.get("thoughts") or "")
        else:
            yield ev

    base["analysis_markdown"] = final_md
    base["model_used"] = model_used
    yield {
        "type": "done",
        "result": base,
        "thoughts": thoughts,
        "elapsed_ms": elapsed_ms(),
    }


async def stream_stress_test_hypothesis(hypothesis_id: int) -> AsyncIterator[Dict[str, Any]]:
    t0 = time.monotonic()

    def elapsed_ms() -> int:
        return int((time.monotonic() - t0) * 1000)

    yield {
        "type": "step",
        "id": "corpus",
        "title": "Scan corpus for counter-evidence & scoop risk",
        "status": "running",
        "detail": f"Auditing hypothesis #{hypothesis_id} across held papers & passages…",
        "elapsed_ms": elapsed_ms(),
    }
    with db_session() as conn:
        h = conn.execute("SELECT * FROM hypotheses WHERE id = ?", (hypothesis_id,)).fetchone()
        if not h:
            yield {"type": "error", "detail": "Hypothesis not found"}
            return
        h_dict = dict(h)
        cfg = get_settings(conn)

        query_text = f"{h['title']} {h['claim']} {h['falsification_criterion']}"
        keywords = _extract_keywords(query_text, limit=10)
        fts_q = _fts_or_query(keywords)

        supporting: List[Dict[str, Any]] = []
        contradicting: List[Dict[str, Any]] = []
        scoop_risks: List[Dict[str, Any]] = []

        if fts_q:
            try:
                w_rows = conn.execute(
                    """SELECT w.*, bm25(works_fts) AS rank
                       FROM works_fts
                       JOIN works w ON w.id = works_fts.work_id
                       WHERE works_fts MATCH ?
                       ORDER BY rank LIMIT 12""",
                    (fts_q,),
                ).fetchall()
                for w in w_rows:
                    tags = json_loads(w["tags_json"], [])
                    item = {
                        "work_id": w["id"],
                        "bib_key": w["bib_key"],
                        "title": w["title"],
                        "year": w["year"],
                        "venue": w["venue"],
                        "note": _clean_excerpt(w["tldr"] or w["abstract"], 210),
                    }
                    if "hypothesis-killer" in tags or any(k in (w["abstract"] or "").lower() for k in ["lower bound", "cannot", "fail", "mirage", "refute", "limitation", "degrade"]):
                        contradicting.append(item)
                    else:
                        supporting.append(item)
                    if w["year"] >= 2024 and ("bridging-paper" in tags or w["venue_tier"] in {"oral", "spotlight"}):
                        scoop_risks.append({**item, "risk": f"Recent {w['venue']} ({w['year']}) paper overlapping core concepts—audit delta before claiming novelty."})
            except Exception:
                pass
            try:
                p_rows = conn.execute(
                    """SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.bib_key AS citing_bib_key
                       FROM passages_fts
                       JOIN citation_events ce ON ce.id = passages_fts.event_id
                       JOIN works cw ON cw.id = ce.citing_work_id
                       WHERE passages_fts MATCH ?
                       LIMIT 12""",
                    (fts_q,),
                ).fetchall()
                for p in p_rows:
                    entry = {
                        "work_id": p["citing_work_id"],
                        "bib_key": p["citing_bib_key"],
                        "title": f"{p['citing_title']} (p. {p['page_num']}, {p['stance']})",
                        "year": p["citing_year"],
                        "note": _clean_excerpt(p["quote_passage"], 220),
                    }
                    if p["stance"] in {"criticizes", "refutes"}:
                        contradicting.append(entry)
                    elif p["stance"] in {"builds_on", "evidence", "theorem", "ally"}:
                        supporting.append(entry)
            except Exception:
                pass

    def _dedup(lst: List[Dict[str, Any]], cap: int = 6) -> List[Dict[str, Any]]:
        seen = set()
        out = []
        for x in lst:
            k = (x.get("work_id"), x.get("title"))
            if k in seen:
                continue
            seen.add(k)
            out.append(x)
            if len(out) >= cap:
                break
        return out

    supporting = _dedup(supporting, 6)
    contradicting = _dedup(contradicting, 6)
    scoop_risks = _dedup(scoop_risks, 4)

    kill_ratio = len(contradicting) / max(len(supporting) + len(contradicting), 1)
    recommended_action = (
        "STRONG KILL / NARROW SIGNAL — review contradicting bounds immediately before committing resources."
        if kill_ratio >= 0.55
        else ("SHARPEN SCOPE — credible support exists, but explicit counter-evidence & recent works require tighter theoretical conditions."
              if contradicting or scoop_risks
              else "GREEN LIGHT — proceed to minimal falsification probe.")
    )
    fallback_brief = (
        f"### Rapid Falsification Verdict\n**Recommendation:** {recommended_action}\n\n"
        f"- **Supporting signals found:** {len(supporting)}\n"
        f"- **Contradicting / Killer signals found:** {len(contradicting)}\n"
        f"- **Recent Scoop-Risk papers (2024+):** {len(scoop_risks)}\n\n"
        f"**Fastest Cheap Experiment to Kill/Validate:** Design a 1-day synthetic probe testing `{h_dict['falsification_criterion'][:180]}` before launching full-scale experiments."
    )

    yield {
        "type": "step",
        "id": "corpus",
        "title": "Scan corpus for counter-evidence & scoop risk",
        "status": "done",
        "detail": f"{len(supporting)} supporting · {len(contradicting)} contradicting · {len(scoop_risks)} scoop-risk hits",
        "elapsed_ms": elapsed_ms(),
    }

    sys_p = "You are a rigorous scholarly falsification auditor in Stacks & The Referee. Output structured Markdown with KaTeX math (`$...$`) where helpful."
    usr_p = (
        f"Hypothesis {h_dict['code']}: {h_dict['title']}\nClaim: {h_dict['claim']}\n"
        f"Falsification criterion: {h_dict['falsification_criterion']}\n"
        f"Supporting evidence: {json.dumps(supporting[:4])}\n"
        f"Contradicting evidence: {json.dumps(contradicting[:4])}\n"
        f"Scoop risk: {json.dumps(scoop_risks[:3])}\n"
        "Give a sharp, concrete verdict: should they kill, narrow, or pursue this hypothesis, and what exact minimal falsification experiment should they run first?"
    )

    stress_brief = fallback_brief
    model_used = "deterministic-engine"
    thoughts = ""
    async for ev in stream_with_llm(
        cfg,
        sys_p,
        usr_p,
        fallback_brief,
        thinking_level="medium",
        timeout_seconds=95,
        task_label=f"Falsification audit · {h_dict['code']}",
    ):
        if ev.get("type") == "llm_done":
            stress_brief = str(ev.get("text") or fallback_brief)
            model_used = str(ev.get("model_used") or "deterministic-engine")
            thoughts = str(ev.get("thoughts") or "")
        else:
            yield ev

    now = datetime.now().strftime("%Y-%m-%d")
    with db_session() as conn:
        conn.execute(
            """UPDATE hypotheses SET supporting_evidence_json = ?, contradicting_evidence_json = ?,
               scoop_risk_json = ?, updated_at = ? WHERE id = ?""",
            (json.dumps(supporting), json.dumps(contradicting), json.dumps(scoop_risks), now, hypothesis_id),
        )

    yield {
        "type": "done",
        "result": {
            "hypothesis_id": hypothesis_id,
            "recommended_action": recommended_action,
            "supporting_evidence": supporting,
            "contradicting_evidence": contradicting,
            "scoop_risk": scoop_risks,
            "stress_brief_markdown": stress_brief,
            "model_used": model_used,
        },
        "thoughts": thoughts,
        "elapsed_ms": elapsed_ms(),
    }


def list_cohorts_for_thinker(conn: sqlite3.Connection, source_thinker_id: int) -> List[Dict[str, Any]]:
    """Enrich cohorts with live citation ledger counts for every cohort member (exact media_12.jpg!)."""
    src_work_ids = [
        int(r["work_id"])
        for r in conn.execute("SELECT DISTINCT work_id FROM work_authors WHERE thinker_id = ?", (source_thinker_id,)).fetchall()
    ]
    ph = ",".join("?" for _ in src_work_ids) if src_work_ids else "0"

    cohorts = conn.execute(
        """SELECT c.*, s.name AS school_name, s.color AS school_color
           FROM cohorts c
           LEFT JOIN schools s ON s.id = c.school_id
           WHERE c.source_thinker_id = ?
           ORDER BY c.id ASC""",
        (source_thinker_id,),
    ).fetchall()

    out = []
    for c in cohorts:
        members_rows = conn.execute(
            """SELECT cm.*, t.name AS member_name, t.bio AS member_bio,
                      t.works_harvested, t.citations_harvested
               FROM cohort_members cm
               JOIN thinkers t ON t.id = cm.member_thinker_id
               WHERE cm.cohort_id = ?
               ORDER BY cm.struck ASC, cm.id ASC""",
            (c["id"],),
        ).fetchall()

        members = []
        engaged_cnt = 0
        never_cited_cnt = 0

        for m in members_rows:
            mtid = int(m["member_thinker_id"])
            stats = conn.execute(
                f"""SELECT COUNT(DISTINCT COALESCE(cited_work_id, cited_title)) AS refs,
                           COUNT(*) AS events,
                           COUNT(DISTINCT citing_work_id) AS texts,
                           MIN(cw.year) AS y_min, MAX(cw.year) AS y_max
                    FROM citation_events ce
                    JOIN works cw ON cw.id = ce.citing_work_id
                    WHERE ce.citing_work_id IN ({ph}) AND ce.cited_thinker_id = ?""",
                (src_work_ids + [mtid]) if src_work_ids else [mtid],
            ).fetchone()

            held_by_member = conn.execute(
                "SELECT COUNT(DISTINCT w.id) AS c FROM works w JOIN work_authors wa ON wa.work_id = w.id WHERE wa.thinker_id = ? AND w.held = 1",
                (mtid,),
            ).fetchone()["c"]

            ev = int(stats["events"] or 0)
            if not m["struck"]:
                if ev > 0:
                    engaged_cnt += 1
                else:
                    never_cited_cnt += 1

            years_str = ""
            if stats["y_min"] and stats["y_max"]:
                years_str = f"{stats['y_min']}–{stats['y_max']}" if stats["y_min"] != stats["y_max"] else str(stats["y_min"])

            members.append(
                {
                    "id": m["id"],
                    "member_thinker_id": mtid,
                    "name": m["member_name"],
                    "bio": (m["member_bio"] or "")[:130],
                    "circle": m["circle"],
                    "referee_status": m["referee_status"],
                    "works_harvested": m["works_harvested"],
                    "citations_harvested": m["citations_harvested"],
                    "refs": int(stats["refs"] or 0),
                    "events": ev,
                    "texts": int(stats["texts"] or 0),
                    "years": years_str or "—",
                    "works_held": int(held_by_member),
                    "lens_accuracy": bool(m["lens_accuracy"]),
                    "lens_reception": bool(m["lens_reception"]),
                    "lens_baselines": bool(m["lens_baselines"]),
                    "executor": m["executor"],
                    "struck": bool(m["struck"]),
                    "dossier_status": m["dossier_status"],
                    "dossier_markdown": m["dossier_markdown"],
                }
            )

        members.sort(key=lambda x: (x["struck"], -x["events"], x["name"]))
        out.append(
            {
                "id": c["id"],
                "source_thinker_id": c["source_thinker_id"],
                "school_id": c["school_id"],
                "school_name": c["school_name"],
                "school_color": c["school_color"],
                "title": c["title"],
                "phrase": c["phrase"],
                "plan_markdown": c["plan_markdown"],
                "cohort_memo_markdown": c["cohort_memo_markdown"],
                "status": c["status"],
                "created_at": c["created_at"],
                "engaged_count": engaged_cnt,
                "never_cited_count": never_cited_cnt,
                "active_total": engaged_cnt + never_cited_cnt,
                "members": members,
            }
        )
    return out
