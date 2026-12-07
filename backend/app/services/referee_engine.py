import json
import math
import sqlite3
from collections import Counter, defaultdict
from datetime import datetime
from typing import Any, Dict, List, Optional, Set

from app.db import json_loads
from app.services.hypothesis_engine import _extract_keywords

ENTITY_PALETTE = [
    "#6366f1",  # indigo
    "#e11d48",  # crimson
    "#eab308",  # amber
    "#10b981",  # emerald
    "#0ea5e9",  # sky
    "#a855f7",  # purple
]


def _works_authored_by_thinker(conn: sqlite3.Connection, thinker_id: int) -> Set[int]:
    return set(
        int(r["work_id"])
        for r in conn.execute("SELECT DISTINCT work_id FROM work_authors WHERE thinker_id = ?", (thinker_id,)).fetchall()
    )


def get_referee_entity_hub(conn: sqlite3.Connection, thinker_id: int) -> Dict[str, Any]:
    """
    Powers The Referee thinker hub (media_16, media_17, media_18):
    Harvest telemetry, Schools, Works (All/Accepted/Uncertain/Rejected),
    Thinkers with shared citing papers, Schools with shared citing papers, and Venue Atlas.
    """
    t = conn.execute("SELECT * FROM thinkers WHERE id = ?", (thinker_id,)).fetchone()
    if not t:
        raise ValueError(f"Thinker {thinker_id} not found")

    schools = [
        dict(r)
        for r in conn.execute(
            """SELECT s.*, sm.circle
               FROM schools s
               JOIN school_members sm ON sm.school_id = s.id
               WHERE sm.thinker_id = ?""",
            (thinker_id,),
        ).fetchall()
    ]

    # Authored works
    works = [
        dict(r)
        for r in conn.execute(
            """SELECT w.*
               FROM works w
               JOIN work_authors wa ON wa.work_id = w.id
               WHERE wa.thinker_id = ?
               ORDER BY w.citation_count DESC, w.year DESC""",
            (thinker_id,),
        ).fetchall()
    ]
    for w in works:
        w["tags"] = json_loads(w["tags_json"], [])
        w["held"] = bool(w["held"])

    # Papers that cite this thinker (directly via cited_thinker_id or via citing one of their authored works)
    authored_ids = [w["id"] for w in works]
    citing_work_ids = set(
        int(r["citing_work_id"])
        for r in conn.execute("SELECT DISTINCT citing_work_id FROM citation_events WHERE cited_thinker_id = ?", (thinker_id,)).fetchall()
    )
    if authored_ids:
        ph = ",".join("?" for _ in authored_ids)
        for r in conn.execute(f"SELECT DISTINCT citing_work_id FROM citation_events WHERE cited_work_id IN ({ph})", authored_ids).fetchall():
            citing_work_ids.add(int(r["citing_work_id"]))

    # Find other thinkers with shared citing papers!
    co_cited_thinkers: List[Dict[str, Any]] = []
    if citing_work_ids:
        ph_c = ",".join("?" for _ in citing_work_ids)
        rows = conn.execute(
            f"""SELECT ce.cited_thinker_id AS tid, t.name, t.citations_harvested, t.works_harvested,
                       COUNT(DISTINCT ce.citing_work_id) AS shared_papers,
                       COUNT(*) AS shared_events
                FROM citation_events ce
                JOIN thinkers t ON t.id = ce.cited_thinker_id
                WHERE ce.citing_work_id IN ({ph_c}) AND ce.cited_thinker_id != ?
                GROUP BY ce.cited_thinker_id
                ORDER BY shared_papers DESC, shared_events DESC
                LIMIT 30""",
            list(citing_work_ids) + [thinker_id],
        ).fetchall()
        for r in rows:
            co_cited_thinkers.append(
                {
                    "id": r["tid"],
                    "name": r["name"],
                    "shared_papers": r["shared_papers"],
                    "shared_events": r["shared_events"],
                    "total_citations": r["citations_harvested"],
                    "works_count": r["works_harvested"],
                }
            )

    # All schools with shared citing papers
    all_schools = conn.execute("SELECT * FROM schools ORDER BY id").fetchall()
    schools_shared: List[Dict[str, Any]] = []
    for s in all_schools:
        m_ids = [
            int(r["thinker_id"])
            for r in conn.execute("SELECT thinker_id FROM school_members WHERE school_id = ?", (s["id"],)).fetchall()
        ]
        shared_p = 0
        if m_ids and citing_work_ids:
            ph_m = ",".join("?" for _ in m_ids)
            ph_c = ",".join("?" for _ in citing_work_ids)
            shared_p = conn.execute(
                f"SELECT COUNT(DISTINCT citing_work_id) AS c FROM citation_events WHERE citing_work_id IN ({ph_c}) AND cited_thinker_id IN ({ph_m})",
                list(citing_work_ids) + m_ids,
            ).fetchone()["c"]
        schools_shared.append(
            {
                "id": s["id"],
                "name": s["name"],
                "slug": s["slug"],
                "color": s["color"],
                "discipline": s["discipline"],
                "tradition": s["tradition"],
                "thinkers_count": len(m_ids),
                "shared_papers": int(shared_p),
            }
        )
    schools_shared.sort(key=lambda x: (-x["shared_papers"], x["name"]))

    # Venue Atlas
    venue_rows = conn.execute(
        "SELECT venue, COUNT(*) AS cnt FROM works WHERE venue != '' GROUP BY venue ORDER BY cnt DESC LIMIT 30"
    ).fetchall()
    venues = [{"venue": r["venue"], "articles": r["cnt"]} for r in venue_rows]

    w_exp = max(t["works_expected"], len(works), 1)
    w_harv = max(t["works_harvested"], len(works))
    c_exp = max(t["citations_expected"], 1)
    c_harv = max(t["citations_harvested"], len(citing_work_ids))

    return {
        "thinker": {
            "id": t["id"],
            "name": t["name"],
            "slug": t["slug"],
            "years_active": t["years_active"],
            "affiliation": t["affiliation"],
            "bio": t["bio"],
            "tags": json_loads(t["tags_json"], []),
            "watching": bool(t["watching"]),
            "verified_ok": bool(t["verified_ok"]),
            "last_audited_at": t["last_audited_at"],
            "openalex_id": t["openalex_id"],
            "works_expected": w_exp,
            "works_harvested": w_harv,
            "works_pct": min(100, int(round((w_harv / w_exp) * 100))),
            "citations_expected": c_exp,
            "citations_harvested": c_harv,
            "citations_pct": int(round((c_harv / c_exp) * 100)),
            "local_citing_papers": len(citing_work_ids),
        },
        "schools": schools,
        "works": works,
        "shared_thinkers": co_cited_thinkers,
        "shared_schools": schools_shared,
        "venues": venues,
    }


def run_cross_entity_analysis(
    conn: sqlite3.Connection,
    entity_ids: List[int],
    school_ids: Optional[List[int]] = None,
    min_entities: int = 2,
    mode: str = "all",
    db_filter: str = "all",
    query: str = "",
    sort_by: str = "relevance",
) -> Dict[str, Any]:
    """
    Exact Morozov Referee Cross-Entity Bridging Paper Engine (media_15, media_19, media_20, media_21):
    Locates papers citing works from the highest number of selected thinkers/schools AT ONCE,
    computing Distribution, Balance %, Composite Relevance, MinW, Breadth Distribution,
    Coverage Matrix heatmap cells, and per-entity cited seed works!
    """
    entities: List[Dict[str, Any]] = []
    entity_member_thinkers: Dict[str, Set[int]] = {}

    for idx, tid in enumerate(entity_ids):
        row = conn.execute("SELECT id, name, works_harvested FROM thinkers WHERE id = ?", (tid,)).fetchone()
        if not row:
            continue
        key = f"t:{tid}"
        color = ENTITY_PALETTE[len(entities) % len(ENTITY_PALETTE)]
        entities.append(
            {
                "key": key,
                "kind": "thinker",
                "id": int(row["id"]),
                "name": row["name"],
                "works_count": int(row["works_harvested"]),
                "color": color,
            }
        )
        entity_member_thinkers[key] = {int(tid)}

    for sid in (school_ids or []):
        row = conn.execute("SELECT id, name, color FROM schools WHERE id = ?", (sid,)).fetchone()
        if not row:
            continue
        key = f"s:{sid}"
        m_ids = set(
            int(r["thinker_id"])
            for r in conn.execute("SELECT thinker_id FROM school_members WHERE school_id = ?", (sid,)).fetchall()
        )
        color = row["color"] or ENTITY_PALETTE[len(entities) % len(ENTITY_PALETTE)]
        entities.append(
            {
                "key": key,
                "kind": "school",
                "id": int(row["id"]),
                "name": row["name"],
                "works_count": len(m_ids),
                "color": color,
            }
        )
        entity_member_thinkers[key] = m_ids

    if not entities:
        return {"entities": [], "total_bridging": 0, "breadth_distribution": [], "papers": []}

    all_target_thinkers = set().union(*entity_member_thinkers.values())
    if not all_target_thinkers:
        return {"entities": entities, "total_bridging": 0, "breadth_distribution": [], "papers": []}

    ph_t = ",".join("?" for _ in all_target_thinkers)
    # Also resolve by cited_work_id authored by target thinkers
    authored_map: Dict[int, Set[int]] = defaultdict(set)  # work_id -> set of thinker_ids
    for r in conn.execute(
        f"SELECT work_id, thinker_id FROM work_authors WHERE thinker_id IN ({ph_t})",
        list(all_target_thinkers),
    ).fetchall():
        authored_map[int(r["work_id"])].add(int(r["thinker_id"]))

    # Pull all citation events pointing to any of the target thinkers or their works
    all_events = conn.execute(
        """SELECT ce.citing_work_id, ce.cited_work_id, ce.cited_thinker_id, ce.cited_title, ce.cited_year, ce.cited_author_name
           FROM citation_events ce"""
    ).fetchall()

    # paper_id -> entity_key -> dict of cited works {title_key: {title, year, work_id, events}}
    paper_entity_works: Dict[int, Dict[str, Dict[str, Dict[str, Any]]]] = defaultdict(lambda: defaultdict(dict))

    for ev in all_events:
        cwid = int(ev["citing_work_id"])
        matched_tids: Set[int] = set()
        if ev["cited_thinker_id"] and int(ev["cited_thinker_id"]) in all_target_thinkers:
            matched_tids.add(int(ev["cited_thinker_id"]))
        if ev["cited_work_id"] and int(ev["cited_work_id"]) in authored_map:
            matched_tids.update(authored_map[int(ev["cited_work_id"])])
        if not matched_tids:
            continue

        work_label_key = f"{ev['cited_work_id'] or ev['cited_title']}:{ev['cited_year']}"
        for ent in entities:
            ekey = ent["key"]
            if matched_tids & entity_member_thinkers[ekey]:
                if work_label_key not in paper_entity_works[cwid][ekey]:
                    paper_entity_works[cwid][ekey][work_label_key] = {
                        "work_id": ev["cited_work_id"],
                        "title": ev["cited_title"],
                        "year": ev["cited_year"],
                        "author": ev["cited_author_name"],
                        "events": 0,
                    }
                paper_entity_works[cwid][ekey][work_label_key]["events"] += 1

    # Build candidate paper rows
    n_entities = len(entities)
    effective_min = n_entities if mode == "strict" else max(1, min(min_entities, n_entities))
    q_low = (query or "").strip().lower()

    breadth_counter: Counter[int] = Counter()
    papers_out: List[Dict[str, Any]] = []
    in_db_count = 0
    external_count = 0

    for paper_id, ent_dict in paper_entity_works.items():
        # Count distinct works cited per entity
        counts_per_entity: List[int] = []
        events_per_entity: List[int] = []
        breakdown: Dict[str, Dict[str, Any]] = {}
        entities_hit = 0
        for ent in entities:
            ek = ent["key"]
            w_dict = ent_dict.get(ek, {})
            w_cnt = len(w_dict)
            e_cnt = sum(x["events"] for x in w_dict.values())
            counts_per_entity.append(w_cnt)
            events_per_entity.append(e_cnt)
            if w_cnt > 0:
                entities_hit += 1
            breakdown[ek] = {
                "entity_name": ent["name"],
                "color": ent["color"],
                "works_count": w_cnt,
                "events_count": e_cnt,
                "works": sorted(w_dict.values(), key=lambda x: (-x["events"], x["year"])),
            }

        if entities_hit < effective_min:
            continue

        w_row = conn.execute("SELECT * FROM works WHERE id = ?", (paper_id,)).fetchone()
        if not w_row:
            continue

        # Exclude self-authored papers if paper is written exclusively by one of the single seed thinkers?
        # Keep bridging works visible, mark held vs external!
        auths = [
            r["author_name"]
            for r in conn.execute("SELECT author_name FROM work_authors WHERE work_id = ? ORDER BY author_order", (paper_id,)).fetchall()
        ]
        authors_str = ", ".join(auths[:4]) + (" et al." if len(auths) > 4 else "")
        if q_low and q_low not in f"{w_row['title']} {authors_str} {w_row['venue']}".lower():
            continue

        is_held = bool(w_row["held"])
        if is_held:
            in_db_count += 1
        else:
            external_count += 1

        if db_filter == "in_db" and not is_held:
            continue
        if db_filter == "external" and is_held:
            continue

        breadth_counter[entities_hit] += 1

        total_works = sum(counts_per_entity)
        total_events = sum(events_per_entity)
        nonzero_counts = [c for c in counts_per_entity if c > 0]
        min_w = min(counts_per_entity) if entities_hit == n_entities else (min(nonzero_counts) if nonzero_counts else 0)
        max_c = max(nonzero_counts) if nonzero_counts else 1

        # Exact Morozov-style Balance % (combines min/max ratio + normalized entropy across ALL N entities)
        if total_works > 0 and n_entities > 1:
            probs = [c / total_works for c in counts_per_entity if c > 0]
            entropy = -sum(p * math.log(p) for p in probs)
            norm_entropy = entropy / math.log(n_entities)
            min_max_ratio = (min(counts_per_entity) / max_c) if max_c > 0 else 0.0
            balance_pct = int(round((0.55 * min_max_ratio + 0.45 * norm_entropy * (entities_hit / n_entities)) * 100))
        else:
            balance_pct = 100 if entities_hit == n_entities else 0

        # Composite Relevance score (just like Relev. 1.4..12.4 in media_15.jpg!)
        relevance = round(
            (entities_hit / n_entities) * (1.2 + min_w * 1.4 + math.log1p(total_works) * 1.1) * (0.45 + balance_pct / 85.0),
            1,
        )

        papers_out.append(
            {
                "work_id": paper_id,
                "bib_key": w_row["bib_key"],
                "title": w_row["title"],
                "authors": authors_str or "Unknown",
                "year": w_row["year"],
                "venue": w_row["venue"],
                "venue_tier": w_row["venue_tier"],
                "held": is_held,
                "citation_count": w_row["citation_count"],
                "tldr": w_row["tldr"] or (w_row["abstract"] or "")[:180],
                "entities_hit": entities_hit,
                "entities_total": n_entities,
                "min_works": min_w,
                "total_works": total_works,
                "total_events": total_events,
                "balance_pct": balance_pct,
                "relevance": relevance,
                "distribution": counts_per_entity,
                "events_distribution": events_per_entity,
                "breakdown": breakdown,
            }
        )

    # Sort papers
    if sort_by == "balance":
        papers_out.sort(key=lambda x: (x["entities_hit"], x["balance_pct"], x["total_works"]), reverse=True)
    elif sort_by == "min_works":
        papers_out.sort(key=lambda x: (x["entities_hit"], x["min_works"], x["total_works"]), reverse=True)
    elif sort_by == "total_works":
        papers_out.sort(key=lambda x: (x["entities_hit"], x["total_works"], x["total_events"]), reverse=True)
    elif sort_by == "citations":
        papers_out.sort(key=lambda x: (x["citation_count"], x["entities_hit"]), reverse=True)
    elif sort_by == "year":
        papers_out.sort(key=lambda x: (x["year"], x["entities_hit"], x["relevance"]), reverse=True)
    else:  # relevance (default)
        papers_out.sort(key=lambda x: (x["entities_hit"], x["relevance"], x["total_works"], x["total_events"]), reverse=True)

    breadth_dist = []
    for k in range(n_entities, max(1, effective_min) - 1, -1):
        breadth_dist.append({"hit": k, "total": n_entities, "count": breadth_counter.get(k, 0)})

    return {
        "entities": entities,
        "total_bridging": len(papers_out),
        "in_db_count": in_db_count,
        "external_count": external_count,
        "breadth_distribution": breadth_dist,
        "papers": papers_out,
    }


def run_research_triage(
    conn: sqlite3.Connection,
    research_question: str,
    work_ids: List[int],
    bundle_id: Optional[int] = None,
) -> Dict[str, Any]:
    """
    Referee Research Triage: scores candidate bridging papers against the user's ICLR research question
    and auto-parks the top matches into triage_items (and optionally a Stacks Bundle).
    """
    kws = _extract_keywords(research_question, limit=12)
    if not work_ids:
        work_ids = [int(r["id"]) for r in conn.execute("SELECT id FROM works ORDER BY citation_count DESC LIMIT 30").fetchall()]

    scored = []
    now = datetime.now().strftime("%Y-%m-%d")
    for wid in work_ids:
        w = conn.execute("SELECT * FROM works WHERE id = ?", (wid,)).fetchone()
        if not w:
            continue
        blob = f"{w['title']} {w['abstract']} {w['tags_json']} {w['venue']}".lower()
        hits = [k for k in kws if k in blob]
        score = round(min(10.0, (len(hits) / max(len(kws), 1)) * 8.5 + (1.0 if w["venue_tier"] == "oral" else 0.3) + (0.5 if w["year"] >= 2024 else 0.0)), 1)
        status = "essential" if score >= 5.5 else ("parked" if score >= 3.0 else "rejected")
        rationale = f"Matched {len(hits)}/{len(kws)} research terms ({', '.join(hits[:5]) or 'semantic context'}); {w['venue']} ({w['year']})."
        scored.append({"work_id": wid, "bib_key": w["bib_key"], "title": w["title"], "year": w["year"], "venue": w["venue"], "score": score, "status": status, "rationale": rationale})

    scored.sort(key=lambda x: -x["score"])
    parked = [s for s in scored if s["status"] in {"essential", "parked"}][:10]

    for item in parked:
        conn.execute(
            "INSERT INTO triage_items (research_question, work_id, score, status, rationale, created_at) VALUES (?, ?, ?, ?, ?, ?)",
            (research_question, item["work_id"], item["score"], item["status"], item["rationale"], now),
        )
        if bundle_id:
            exists = conn.execute("SELECT 1 FROM bundle_items WHERE bundle_id = ? AND work_id = ?", (bundle_id, item["work_id"])).fetchone()
            if not exists:
                conn.execute(
                    "INSERT INTO bundle_items (bundle_id, work_id, section_group, section_order, item_order, note) VALUES (?, ?, 'Triage · Auto-Parked', 9, 1, ?)",
                    (bundle_id, item["work_id"], f"Score {item['score']}: {item['rationale']}"),
                )

    return {"research_question": research_question, "evaluated": len(scored), "parked_count": len(parked), "results": scored[:20]}


def run_verification_audit(conn: sqlite3.Connection) -> Dict[str, Any]:
    """
    Mechanical Citation Extraction Verification Audit (Morozov Tweet 6 + 'Verification OK' in Referee):
    Audits extraction completeness, unresolved links, missing full-text/abstracts, and BibTeX integrity.
    """
    works = conn.execute("SELECT * FROM works ORDER BY held DESC, year DESC").fetchall()
    total_held = sum(1 for w in works if w["held"])
    total_external = len(works) - total_held
    total_events = conn.execute("SELECT COUNT(*) AS c FROM citation_events").fetchone()["c"]
    unresolved_events = conn.execute("SELECT COUNT(*) AS c FROM citation_events WHERE resolved = 0").fetchone()["c"]
    verified_events = conn.execute("SELECT COUNT(*) AS c FROM citation_events WHERE verified = 1").fetchone()["c"]

    issues = []
    coverage_sum = 0.0
    coverage_cnt = 0

    for w in works:
        if not w["held"]:
            continue
        decl = int(w["declared_ref_count"] or 0)
        extr = int(w["extracted_ref_count"] or 0)
        unres = int(w["unresolved_ref_count"] or 0)
        if decl > 0:
            ratio = min(1.0, extr / decl)
            coverage_sum += ratio
            coverage_cnt += 1
            if ratio < 0.85:
                issues.append({"work_id": w["id"], "bib_key": w["bib_key"], "title": w["title"], "severity": "warning", "issue": f"Extracted {extr}/{decl} declared references ({int(ratio*100)}%)."})
        if unres > 2:
            issues.append({"work_id": w["id"], "bib_key": w["bib_key"], "title": w["title"], "severity": "warning", "issue": f"{unres} unresolved citation references require entity linking."})
        if not (w["abstract"] or "").strip():
            issues.append({"work_id": w["id"], "bib_key": w["bib_key"], "title": w["title"], "severity": "minor", "issue": "Missing abstract text for FTS5 claim verification."})

    avg_extraction_pct = round((coverage_sum / max(coverage_cnt, 1)) * 100, 1)
    overall_ok = unresolved_events <= max(5, int(total_events * 0.05)) and avg_extraction_pct >= 85.0

    return {
        "overall_status": "OK" if overall_ok else "NEEDS AUDIT",
        "total_works": len(works),
        "held_works": total_held,
        "external_referee_works": total_external,
        "total_citation_events": total_events,
        "verified_events": verified_events,
        "unresolved_events": unresolved_events,
        "avg_reference_extraction_pct": avg_extraction_pct,
        "issues_count": len(issues),
        "issues": issues[:25],
    }
