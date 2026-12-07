import json
import re
import sqlite3
from datetime import datetime
from typing import Any, Dict, List, Set

from app.db import json_loads
from app.services.citation_engine import DEPTH_RANK, get_citation_universe
from app.services.llm_provider import synthesize_with_llm


def _extract_cite_keys_from_sections(sections: List[Dict[str, Any]]) -> List[str]:
    keys: List[str] = []
    seen = set()
    for sec in sections:
        text = sec.get("content", "") or ""
        for grp in re.findall(r"\\cite[pt]?\{([^}]+)\}", text):
            for k in grp.split(","):
                clean = k.strip()
                if clean and clean not in seen:
                    seen.add(clean)
                    keys.append(clean)
    return keys


def get_iclr_draft_workspace(conn: sqlite3.Connection, draft_id: int) -> Dict[str, Any]:
    draft = conn.execute("SELECT * FROM iclr_drafts WHERE id = ?", (draft_id,)).fetchone()
    if not draft:
        raise ValueError("ICLR Draft not found")

    sections = json_loads(draft["sections_json"], [])
    target_tids = json_loads(draft["target_thinker_ids_json"], [])
    repro = json_loads(draft["reproducibility_json"], [])

    cited_keys = _extract_cite_keys_from_sections(sections)
    resolved_works = []
    missing_keys = []
    cited_work_ids: Set[int] = set()

    for bk in cited_keys:
        w = conn.execute("SELECT * FROM works WHERE bib_key = ?", (bk,)).fetchone()
        if w:
            cited_work_ids.add(int(w["id"]))
            auths = [
                r["author_name"]
                for r in conn.execute("SELECT author_name FROM work_authors WHERE work_id = ? ORDER BY author_order", (w["id"],)).fetchall()
            ]
            resolved_works.append(
                {
                    "id": w["id"],
                    "bib_key": w["bib_key"],
                    "title": w["title"],
                    "year": w["year"],
                    "venue": w["venue"],
                    "venue_tier": w["venue_tier"],
                    "authors": ", ".join(auths),
                    "held": bool(w["held"]),
                }
            )
        else:
            missing_keys.append(bk)

    # Related Work Blind-Spot Analyzer: compare our draft citations against Central/Substantive works of target thinkers + recent Oral/Bridging papers!
    blind_spots: List[Dict[str, Any]] = []
    seen_bs: Set[int] = set()

    for tid in target_tids:
        try:
            uni = get_citation_universe(conn, int(tid), top_n=40)
            for wk in uni["works"]:
                wid = wk.get("work_id")
                if not wid or wid in cited_work_ids or wid in seen_bs:
                    continue
                if wk["deepest_engagement"] in {"central", "substantive"}:
                    seen_bs.add(wid)
                    w_row = conn.execute("SELECT bib_key, venue, venue_tier, year FROM works WHERE id = ?", (wid,)).fetchone()
                    blind_spots.append(
                        {
                            "work_id": wid,
                            "bib_key": w_row["bib_key"] if w_row else "",
                            "title": wk["title"],
                            "author": wk["author_name"],
                            "year": wk["year"],
                            "venue": w_row["venue"] if w_row else "",
                            "reason": f"{wk['deepest_engagement'].upper()} in {uni['thinker']['name']}'s Citation Universe ({wk['events']} events across {wk['texts_count']} texts).",
                            "priority": "high" if wk["deepest_engagement"] == "central" else "medium",
                        }
                    )
        except Exception:
            continue

    # Also check recent 2024–2026 Oral/Spotlight bridging papers uncited in draft
    recent_rows = conn.execute(
        "SELECT * FROM works WHERE year >= 2024 AND (venue_tier IN ('oral', 'spotlight') OR tags_json LIKE '%bridging-paper%' OR tags_json LIKE '%hypothesis-killer%') ORDER BY citation_count DESC LIMIT 20"
    ).fetchall()
    for r in recent_rows:
        wid = int(r["id"])
        if wid in cited_work_ids or wid in seen_bs:
            continue
        seen_bs.add(wid)
        auths = [a["author_name"] for a in conn.execute("SELECT author_name FROM work_authors WHERE work_id = ? ORDER BY author_order LIMIT 2", (wid,)).fetchall()]
        blind_spots.append(
            {
                "work_id": wid,
                "bib_key": r["bib_key"],
                "title": r["title"],
                "author": ", ".join(auths),
                "year": r["year"],
                "venue": r["venue"],
                "reason": f"Recent {r['year']} {r['venue']} ({r['venue_tier'].upper()}) paper relevant to your target subfield.",
                "priority": "high" if r["venue_tier"] == "oral" else "medium",
            }
        )
    blind_spots.sort(key=lambda x: (0 if x["priority"] == "high" else 1, -x["year"]))

    claims = [
        {
            **dict(r),
            "linked_work_ids": json_loads(r["linked_work_ids_json"], []),
        }
        for r in conn.execute("SELECT * FROM iclr_claims WHERE draft_id = ? ORDER BY id ASC", (draft_id,)).fetchall()
    ]
    reviews = [
        {
            **dict(r),
            "linked_work_ids": json_loads(r["linked_work_ids_json"], []),
            "resolved": bool(r["resolved"]),
        }
        for r in conn.execute("SELECT * FROM iclr_reviews WHERE draft_id = ? ORDER BY resolved ASC, id ASC", (draft_id,)).fetchall()
    ]

    # Compute Oral Readiness Score (0-100)
    cite_grounding = 100 if not missing_keys and len(resolved_works) >= 8 else max(25, 100 - len(missing_keys) * 20)
    verified_claims_pct = round((sum(1 for c in claims if c["evidence_status"] == "verified") / max(len(claims), 1)) * 100)
    killer_unresolved = sum(1 for rv in reviews if rv["severity"] == "killer" and not rv["resolved"])
    resolved_reviews_pct = round((sum(1 for rv in reviews if rv["resolved"]) / max(len(reviews), 1)) * 100)
    repro_pct = round((sum(1 for it in repro if it.get("done")) / max(len(repro), 1)) * 100)
    blindspot_score = max(30, 100 - sum(1 for b in blind_spots if b["priority"] == "high") * 8)

    overall_oral_score = int(
        round(
            0.20 * cite_grounding
            + 0.25 * verified_claims_pct
            + 0.25 * max(0, resolved_reviews_pct - killer_unresolved * 15)
            + 0.15 * repro_pct
            + 0.15 * blindspot_score
        )
    )

    return {
        "draft": {
            "id": draft["id"],
            "title": draft["title"],
            "target_venue": draft["target_venue"],
            "track": draft["track"],
            "abstract": draft["abstract"],
            "sections": sections,
            "target_thinker_ids": target_tids,
            "reproducibility": repro,
            "updated_at": draft["updated_at"],
        },
        "citations": {
            "total_cited": len(cited_keys),
            "resolved": resolved_works,
            "missing_keys": missing_keys,
        },
        "blind_spots": blind_spots[:12],
        "claims": claims,
        "reviews": reviews,
        "oral_readiness": {
            "overall_score": overall_oral_score,
            "citation_grounding": cite_grounding,
            "claim_verification": verified_claims_pct,
            "reviewer_defense": resolved_reviews_pct,
            "reproducibility": repro_pct,
            "blindspot_coverage": blindspot_score,
            "killer_attacks_open": killer_unresolved,
        },
    }


async def run_adversarial_iclr_review(conn: sqlite3.Connection, draft_id: int) -> Dict[str, Any]:
    ws = get_iclr_draft_workspace(conn, draft_id)
    draft = ws["draft"]
    missing = ws["citations"]["missing_keys"]
    high_bs = [b for b in ws["blind_spots"] if b["priority"] == "high"][:3]

    new_attacks: List[Dict[str, Any]] = []
    if missing:
        new_attacks.append(
            {
                "dimension": "presentation",
                "severity": "major",
                "attack_text": f"Manuscript contains unresolved \\cite keys not verified in your BibTeX corpus: {', '.join(missing)}.",
                "defense_text": "Ingest missing works into Stacks and link exact verified bib_keys before submission.",
                "linked_work_ids": [],
            }
        )
    if high_bs:
        bs_titles = "; ".join(f"{b['title']} ({b['year']})" for b in high_bs)
        new_attacks.append(
            {
                "dimension": "baselines",
                "severity": "major",
                "attack_text": f"Related Work & Experimental Blind Spot: High-engagement Oral/Central works in this subfield are missing from the manuscript: {bs_titles}. Reviewers will ask why these were omitted from baselines or discussion.",
                "defense_text": "Add explicit Related Work contrast and wall-clock/recall comparison rows for each uncited Central paper.",
                "linked_work_ids": [b["work_id"] for b in high_bs],
            }
        )

    # Check if LLM is configured for an extra deep Area Chair critique
    sections_preview = "\n\n".join(f"## {s['title']}\n{s['content']}" for s in draft["sections"])
    fallback_extra = (
        "Controlled Scaling & Variance Critique: Ensure every headline gain (e.g., 80% KV reduction and >99% recall recovery) "
        "is evaluated across at least 3 random seeds at 1.3B+ scale AND under matched wall-clock H100 latency—not theoretical FLOPs alone—including worst-case uniform-entropy adversarial sequences."
    )
    llm_attack, model_used = await synthesize_with_llm(
        conn,
        "You are a notoriously rigorous ICLR Area Chair deciding whether a paper deserves Oral (top 1.5%) vs Weak Reject. Identify the single sharpest, most lethal technical weakness in 3 concise sentences.",
        f"Title: {draft['title']}\nAbstract: {draft['abstract']}\n\nDraft:\n{sections_preview[:4000]}",
        fallback_extra,
    )
    new_attacks.append(
        {
            "dimension": "soundness",
            "severity": "killer",
            "attack_text": llm_attack,
            "defense_text": "Add matched-latency H100 profiler trace + multi-seed error bars + adversarial uniform-entropy stress test in Section 4 & Appendix.",
            "linked_work_ids": [],
        }
    )

    inserted = []
    for atk in new_attacks:
        exists = conn.execute(
            "SELECT 1 FROM iclr_reviews WHERE draft_id = ? AND attack_text = ?",
            (draft_id, atk["attack_text"]),
        ).fetchone()
        if not exists:
            cur = conn.execute(
                """INSERT INTO iclr_reviews (draft_id, dimension, severity, attack_text, defense_text, linked_work_ids_json, resolved)
                   VALUES (?, ?, ?, ?, ?, ?, 0)""",
                (draft_id, atk["dimension"], atk["severity"], atk["attack_text"], atk["defense_text"], json.dumps(atk["linked_work_ids"])),
            )
            inserted.append({"id": int(cur.lastrowid), **atk, "resolved": False})

    return {"added_count": len(inserted), "model_used": model_used, "attacks": inserted}


def export_iclr_latex_and_bibtex(conn: sqlite3.Connection, draft_id: int) -> Dict[str, Any]:
    ws = get_iclr_draft_workspace(conn, draft_id)
    draft = ws["draft"]

    # Build clean verified BibTeX for every cited work
    bib_entries = []
    for cw in ws["citations"]["resolved"]:
        w = conn.execute("SELECT * FROM works WHERE id = ?", (cw["id"],)).fetchone()
        entry_type = "inproceedings" if w["work_type"] in {"conference", "workshop"} else ("article" if w["work_type"] == "article" else "misc")
        venue_field = "booktitle" if entry_type == "inproceedings" else ("journal" if entry_type == "article" else "howpublished")
        authors_bib = cw["authors"].replace(", ", " and ")
        lines = [
            f"@{entry_type}{{{w['bib_key']},",
            f"  title     = {{{{{w['title']}}}}},",
            f"  author    = {{{authors_bib}}},",
            f"  year      = {{{w['year']}}},",
            f"  {venue_field} = {{{w['venue'] or 'arXiv preprint'}}},",
        ]
        if w["arxiv_id"]:
            lines.append(f"  eprint    = {{{w['arxiv_id']}}},")
            lines.append("  archivePrefix = {arXiv},")
        if w["doi"]:
            lines.append(f"  doi       = {{{w['doi']}}},")
        if w["url"]:
            lines.append(f"  url       = {{{w['url']}}},")
        lines.append("}")
        bib_entries.append("\n".join(lines))

    bibtex_str = "% Verified by Stacks & Referee ICLR Studio — 0 hallucinated entries\n\n" + "\n\n".join(bib_entries)

    # Build clean ICLR conference LaTeX
    sec_tex = []
    for s in draft["sections"]:
        clean_title = re.sub(r"^\d+\.\s*", "", s["title"])
        body = s["content"]
        # Convert simple markdown **bold** to \textbf{}
        body = re.sub(r"\*\*([^*]+)\*\*", r"\\textbf{\1}", body)
        sec_tex.append(f"\\section{{{clean_title}}}\n{body}\n")

    latex_str = f"""\\documentclass{{article}}
\\usepackage{{iclr2027_conference,times}}
\\usepackage{{amsmath,amssymb,amsthm}}
\\usepackage{{hyperref}}
\\usepackage{{booktabs}}

\\title{{{draft['title']}}}
\\author{{Anonymous ICLR Submission \\\\ Track: {draft['track']}}}

\\begin{{document}}
\\maketitle

\\begin{{abstract}}
{draft['abstract']}
\\end{{abstract}}

{chr(10).join(sec_tex)}

\\bibliography{{references}}
\\bibliographystyle{{iclr2027_conference}}
\\end{{document}}
"""

    return {
        "draft_id": draft_id,
        "title": draft["title"],
        "verified_bib_count": len(bib_entries),
        "missing_keys": ws["citations"]["missing_keys"],
        "latex": latex_str,
        "bibtex": bibtex_str,
    }
