import json
import math
import sqlite3
import time
from collections import Counter, defaultdict
from datetime import datetime
from typing import Any, AsyncIterator, Dict, List, Optional, Set, Tuple

from app.db import db_session, json_loads
from app.services.llm_provider import get_settings, stream_with_llm, synthesize_with_llm

DEPTH_RANK = {
    "central": 4,
    "substantive": 3,
    "supporting": 2,
    "passing": 1,
    "undetermined": 0,
}

DEPTH_WEIGHT = {
    "central": 12.0,
    "substantive": 5.5,
    "supporting": 2.0,
    "passing": 0.8,
    "undetermined": 0.4,
}


def _get_thinker_work_ids(conn: sqlite3.Connection, thinker_id: int) -> List[sqlite3.Row]:
    return conn.execute(
        """SELECT DISTINCT w.*
           FROM works w
           JOIN work_authors wa ON wa.work_id = w.id
           WHERE wa.thinker_id = ?
           ORDER BY w.year DESC, w.citation_count DESC""",
        (thinker_id,),
    ).fetchall()


def _filter_events(
    conn: sqlite3.Connection,
    thinker_id: int,
    min_events: int = 1,
    include_self: bool = False,
    year_from: Optional[int] = None,
    year_to: Optional[int] = None,
    work_types: Optional[List[str]] = None,
    where_locs: Optional[List[str]] = None,
    how_cited: Optional[List[str]] = None,
    search_q: str = "",
) -> Tuple[List[sqlite3.Row], List[sqlite3.Row], Dict[str, Any]]:
    all_works = _get_thinker_work_ids(conn, thinker_id)
    work_type_counts = Counter(w["work_type"] for w in all_works)

    in_scope_works = []
    for w in all_works:
        if year_from and w["year"] < year_from:
            continue
        if year_to and w["year"] > year_to:
            continue
        if work_types and w["work_type"] not in work_types:
            continue
        in_scope_works.append(w)

    in_scope_ids = [int(w["id"]) for w in in_scope_works]
    if not in_scope_ids:
        return all_works, [], {
            "in_scope_count": 0,
            "work_type_counts": dict(work_type_counts),
            "where_counts": {},
            "how_counts": {},
            "self_citations_excluded": 0,
            "unresolved_count": 0,
            "ref_list_only": 0,
        }

    placeholders = ",".join("?" for _ in in_scope_ids)
    raw_events = conn.execute(
        f"""SELECT ce.*, cw.year AS citing_year, cw.title AS citing_title, cw.venue AS citing_venue,
                   cw.work_type AS citing_work_type, cw.bib_key AS citing_bib_key,
                   tw.held AS cited_work_held, tw.venue AS cited_work_venue, tw.bib_key AS cited_work_bib_key,
                   tw.citation_count AS cited_work_cites
            FROM citation_events ce
            JOIN works cw ON cw.id = ce.citing_work_id
            LEFT JOIN works tw ON tw.id = ce.cited_work_id
            WHERE ce.citing_work_id IN ({placeholders})""",
        in_scope_ids,
    ).fetchall()

    where_counts = Counter(e["where_loc"] for e in raw_events)
    how_counts = Counter(e["how_cited"] for e in raw_events)
    self_excluded = 0
    unresolved_cnt = sum(1 for e in raw_events if not e["resolved"])
    ref_list_only = sum(1 for e in raw_events if e["where_loc"] == "reference_list")

    filtered = []
    q_low = (search_q or "").strip().lower()
    for e in raw_events:
        if not include_self and e["cited_thinker_id"] == thinker_id:
            self_excluded += 1
            continue
        if where_locs and e["where_loc"] not in where_locs:
            continue
        if how_cited and e["how_cited"] not in how_cited:
            continue
        if q_low:
            hay = f"{e['cited_author_name']} {e['cited_title']} {e['quote_passage']} {e['citing_title']}".lower()
            if q_low not in hay:
                continue
        filtered.append(e)

    meta = {
        "in_scope_count": len(in_scope_works),
        "work_type_counts": dict(work_type_counts),
        "where_counts": dict(where_counts),
        "how_counts": dict(how_counts),
        "self_citations_excluded": self_excluded,
        "unresolved_count": unresolved_cnt,
        "ref_list_only": ref_list_only,
    }
    return all_works, filtered, meta


def get_citation_universe(
    conn: sqlite3.Connection,
    thinker_id: int,
    min_events: int = 1,
    include_self: bool = False,
    top_n: int = 60,
    rank_by: str = "engagement_importance",
    year_from: Optional[int] = None,
    year_to: Optional[int] = None,
    work_types: Optional[List[str]] = None,
    where_locs: Optional[List[str]] = None,
    how_cited: Optional[List[str]] = None,
    search_q: str = "",
) -> Dict[str, Any]:
    thinker = conn.execute("SELECT * FROM thinkers WHERE id = ?", (thinker_id,)).fetchone()
    if not thinker:
        raise ValueError(f"Thinker {thinker_id} not found")

    all_works, events, meta = _filter_events(
        conn,
        thinker_id,
        min_events=min_events,
        include_self=include_self,
        year_from=year_from,
        year_to=year_to,
        work_types=work_types,
        where_locs=where_locs,
        how_cited=how_cited,
        search_q=search_q,
    )

    # Aggregate by cited person
    person_map: Dict[str, Dict[str, Any]] = {}
    work_agg: Dict[str, Dict[str, Any]] = {}
    yearly_totals: Dict[int, int] = defaultdict(int)
    person_yearly: Dict[str, Dict[int, int]] = defaultdict(lambda: defaultdict(int))

    # Memo lookup
    memo_targets = set(
        r["target_thinker_id"]
        for r in conn.execute(
            "SELECT target_thinker_id FROM memos_essays WHERE source_thinker_id = ? AND kind = 'citation_memo' AND target_thinker_id IS NOT NULL",
            (thinker_id,),
        ).fetchall()
    )

    held_thinkers = set(
        r["thinker_id"]
        for r in conn.execute(
            "SELECT DISTINCT wa.thinker_id FROM work_authors wa JOIN works w ON w.id = wa.work_id WHERE w.held = 1 AND wa.thinker_id IS NOT NULL"
        ).fetchall()
    )
    referee_thinkers = set(r["id"] for r in conn.execute("SELECT id FROM thinkers").fetchall())

    for e in events:
        pkey = str(e["cited_thinker_id"]) if e["cited_thinker_id"] else f"name:{e['cited_author_name']}"
        cyear = int(e["citing_year"] or 2024)
        yearly_totals[cyear] += 1
        person_yearly[pkey][cyear] += 1

        if pkey not in person_map:
            person_map[pkey] = {
                "key": pkey,
                "thinker_id": e["cited_thinker_id"],
                "name": e["cited_author_name"],
                "events": 0,
                "citing_work_ids": set(),
                "cited_work_keys": set(),
                "first_year": cyear,
                "last_year": cyear,
                "deepest_engagement": "undetermined",
                "depth_counts": Counter(),
                "stances": Counter(),
                "top_work_title": e["cited_title"],
                "top_work_year": e["cited_year"],
                "sample_explanation": e["explanation"],
                "sample_quote": e["quote_passage"],
                "held": bool(e["cited_thinker_id"] in held_thinkers) if e["cited_thinker_id"] else False,
                "referee": bool(e["cited_thinker_id"] in referee_thinkers) if e["cited_thinker_id"] else False,
                "has_memo": bool(e["cited_thinker_id"] in memo_targets) if e["cited_thinker_id"] else False,
            }
        p = person_map[pkey]
        p["events"] += 1
        p["citing_work_ids"].add(e["citing_work_id"])
        wkey = str(e["cited_work_id"]) if e["cited_work_id"] else f"{e['cited_title']}:{e['cited_year']}"
        p["cited_work_keys"].add(wkey)
        p["first_year"] = min(p["first_year"], cyear)
        p["last_year"] = max(p["last_year"], cyear)
        d = e["engagement_depth"] or "supporting"
        p["depth_counts"][d] += 1
        if DEPTH_RANK.get(d, 0) > DEPTH_RANK.get(p["deepest_engagement"], 0):
            p["deepest_engagement"] = d
            p["top_work_title"] = e["cited_title"]
            p["top_work_year"] = e["cited_year"]
            p["sample_explanation"] = e["explanation"]
        p["stances"][e["stance"] or "cites"] += 1

        # Work-level aggregation
        if wkey not in work_agg:
            work_agg[wkey] = {
                "key": wkey,
                "work_id": e["cited_work_id"],
                "title": e["cited_title"],
                "year": e["cited_year"],
                "author_name": e["cited_author_name"],
                "thinker_id": e["cited_thinker_id"],
                "events": 0,
                "citing_work_ids": set(),
                "deepest_engagement": "undetermined",
                "stances": Counter(),
                "held": bool(e["cited_work_held"]),
                "rationale": e["explanation"],
                "sample_quote": e["quote_passage"],
            }
        wa = work_agg[wkey]
        wa["events"] += 1
        wa["citing_work_ids"].add(e["citing_work_id"])
        wa["stances"][e["stance"] or "cites"] += 1
        if DEPTH_RANK.get(d, 0) > DEPTH_RANK.get(wa["deepest_engagement"], 0):
            wa["deepest_engagement"] = d
            wa["rationale"] = e["explanation"]

    # Score & sort persons
    nodes: List[Dict[str, Any]] = []
    for pkey, p in person_map.items():
        if p["events"] < min_events:
            continue
        texts_count = len(p["citing_work_ids"])
        works_cited = len(p["cited_work_keys"])
        eng_score = (
            DEPTH_WEIGHT.get(p["deepest_engagement"], 1.0) * 4.0
            + sum(DEPTH_WEIGHT.get(k, 1.0) * v for k, v in p["depth_counts"].items())
            + texts_count * 6.0
        )
        dominant_stance = p["stances"].most_common(1)[0][0] if p["stances"] else "cites"
        dc_parts = []
        for lvl in ["central", "substantive", "supporting", "passing", "undetermined"]:
            if p["depth_counts"][lvl]:
                dc_parts.append(f"{p['depth_counts'][lvl]} {lvl}")
        blurb = f"Across {works_cited} cited work{'s' if works_cited != 1 else ''} ({', '.join(dc_parts)}): {p['top_work_title']} ({p['top_work_year']}): {p['sample_explanation']}"

        nodes.append(
            {
                "key": pkey,
                "thinker_id": p["thinker_id"],
                "name": p["name"],
                "events": p["events"],
                "texts_count": texts_count,
                "works_cited": works_cited,
                "first_year": p["first_year"],
                "last_year": p["last_year"],
                "deepest_engagement": p["deepest_engagement"],
                "engagement_score": round(eng_score, 2),
                "depth_counts": dict(p["depth_counts"]),
                "stances": dict(p["stances"]),
                "dominant_stance": dominant_stance,
                "top_work_title": p["top_work_title"],
                "top_work_year": p["top_work_year"],
                "blurb": blurb,
                "held": p["held"],
                "referee": p["referee"],
                "has_memo": p["has_memo"],
            }
        )

    if rank_by == "total_citations":
        nodes.sort(key=lambda x: (x["events"], x["texts_count"]), reverse=True)
    elif rank_by == "breadth_texts":
        nodes.sort(key=lambda x: (x["texts_count"], x["events"]), reverse=True)
    elif rank_by == "first_cited_year":
        nodes.sort(key=lambda x: (x["first_year"], -x["events"]))
    else:  # engagement_importance
        nodes.sort(key=lambda x: (DEPTH_RANK.get(x["deepest_engagement"], 0), x["engagement_score"], x["events"]), reverse=True)

    total_persons = len(nodes)
    shown_nodes = nodes[:top_n]

    # Cited works summary & engagement ribbon
    works_list: List[Dict[str, Any]] = []
    engagement_counts = Counter()
    for wk in work_agg.values():
        engagement_counts[wk["deepest_engagement"]] += 1
        works_list.append(
            {
                "key": wk["key"],
                "work_id": wk["work_id"],
                "title": wk["title"],
                "year": wk["year"],
                "author_name": wk["author_name"],
                "thinker_id": wk["thinker_id"],
                "events": wk["events"],
                "texts_count": len(wk["citing_work_ids"]),
                "deepest_engagement": wk["deepest_engagement"],
                "stances": dict(wk["stances"]),
                "held": wk["held"],
                "rationale": wk["rationale"],
            }
        )
    works_list.sort(key=lambda x: (DEPTH_RANK.get(x["deepest_engagement"], 0), x["events"]), reverse=True)
    featured_central = [w for w in works_list if w["deepest_engagement"] == "central"][:3]
    if len(featured_central) < 3:
        featured_central = works_list[:3]

    # Timeline data (yearly totals + top 12 leading persons aligned spark-bars)
    all_years = sorted(yearly_totals.keys()) if yearly_totals else [2020, 2021, 2022, 2023, 2024, 2025]
    min_y, max_y = min(all_years), max(all_years)
    year_axis = list(range(min_y, max_y + 1))
    timeline_totals = [{"year": y, "count": yearly_totals.get(y, 0)} for y in year_axis]

    top12_for_timeline = sorted(shown_nodes[:12], key=lambda x: x["events"], reverse=True)
    max_row_peak = 1
    timeline_rows = []
    for n in top12_for_timeline:
        series = [{"year": y, "count": person_yearly[n["key"]].get(y, 0)} for y in year_axis]
        peak_pt = max(series, key=lambda pt: pt["count"]) if series else {"year": max_y, "count": 0}
        max_row_peak = max(max_row_peak, peak_pt["count"])
        timeline_rows.append(
            {
                "key": n["key"],
                "thinker_id": n["thinker_id"],
                "name": n["name"],
                "total": n["events"],
                "first_year": n["first_year"],
                "last_year": n["last_year"],
                "peak_year": peak_pt["year"],
                "peak_count": peak_pt["count"],
                "series": series,
            }
        )

    # Essays & Memos
    essays = [
        dict(r)
        for r in conn.execute(
            "SELECT * FROM memos_essays WHERE source_thinker_id = ? AND kind = 'universe_essay' ORDER BY updated_at DESC",
            (thinker_id,),
        ).fetchall()
    ]
    memos = [
        dict(r)
        for r in conn.execute(
            """SELECT m.*, t.name AS target_name
               FROM memos_essays m
               LEFT JOIN thinkers t ON t.id = m.target_thinker_id
               WHERE m.source_thinker_id = ? AND m.kind = 'citation_memo'
               ORDER BY m.updated_at DESC""",
            (thinker_id,),
        ).fetchall()
    ]

    # Texts held by this thinker
    texts_out = []
    for w in all_works:
        ev_cnt = sum(1 for e in events if e["citing_work_id"] == w["id"])
        texts_out.append(
            {
                "id": w["id"],
                "bib_key": w["bib_key"],
                "title": w["title"],
                "year": w["year"],
                "venue": w["venue"],
                "venue_tier": w["venue_tier"],
                "work_type": w["work_type"],
                "held": bool(w["held"]),
                "citation_events_extracted": ev_cnt,
                "declared_ref_count": w["declared_ref_count"],
                "extracted_ref_count": w["extracted_ref_count"],
                "unresolved_ref_count": w["unresolved_ref_count"],
                "verification_status": w["verification_status"],
            }
        )

    return {
        "thinker": {
            "id": thinker["id"],
            "name": thinker["name"],
            "slug": thinker["slug"],
            "years_active": thinker["years_active"],
            "affiliation": thinker["affiliation"],
            "bio": thinker["bio"],
            "works_expected": thinker["works_expected"],
            "works_harvested": thinker["works_harvested"],
            "last_audited_at": thinker["last_audited_at"],
        },
        "summary": {
            "total_references": len(work_agg),
            "total_events": len(events),
            "total_persons": total_persons,
            "shown_persons": len(shown_nodes),
            "texts_held": len(all_works),
            "texts_read": sum(1 for w in all_works if w["read_status"] in {"parsed", "verified"}),
            "texts_in_scope": meta["in_scope_count"],
            "unresolved_citations": meta["unresolved_count"],
            "ref_list_only": meta["ref_list_only"],
            "self_citations_excluded": meta["self_citations_excluded"],
            "memos_count": len(memos),
            "year_min": min_y,
            "year_max": max_y,
            "work_type_counts": meta["work_type_counts"],
            "where_counts": meta["where_counts"],
            "how_counts": meta["how_counts"],
        },
        "source_engagement": {
            "total_cited_works": len(works_list),
            "assessed_works": sum(v for k, v in engagement_counts.items() if k != "undetermined"),
            "counts": {
                "central": engagement_counts.get("central", 0),
                "substantive": engagement_counts.get("substantive", 0),
                "supporting": engagement_counts.get("supporting", 0),
                "passing": engagement_counts.get("passing", 0),
                "undetermined": engagement_counts.get("undetermined", 0),
            },
            "featured_central": featured_central,
        },
        "nodes": shown_nodes,
        "works": works_list,
        "texts": texts_out,
        "timeline": {
            "years": year_axis,
            "totals": timeline_totals,
            "max_row_peak": max_row_peak,
            "rows": timeline_rows,
        },
        "essay": essays[0] if essays else None,
        "memos": memos,
    }


def get_shared_universe(
    conn: sqlite3.Connection,
    thinker_a_id: int,
    thinker_b_id: int,
    min_events: int = 1,
    include_self: bool = False,
    top_n: int = 60,
    search_q: str = "",
) -> Dict[str, Any]:
    """Exact Morozov A ∩ B Split-Circle Asymmetric Comparison."""
    uni_a = get_citation_universe(conn, thinker_a_id, min_events=1, include_self=include_self, top_n=500, search_q=search_q)
    uni_b = get_citation_universe(conn, thinker_b_id, min_events=1, include_self=include_self, top_n=500, search_q=search_q)

    # Direct cross-citation check: A cites B & B cites A
    a_work_ids = [t["id"] for t in uni_a["texts"]]
    b_work_ids = [t["id"] for t in uni_b["texts"]]

    def direct_cites(src_wids: List[int], tgt_tid: int) -> Tuple[int, int]:
        if not src_wids:
            return 0, 0
        ph = ",".join("?" for _ in src_wids)
        row = conn.execute(
            f"SELECT COUNT(*) AS ev, COUNT(DISTINCT citing_work_id) AS tx FROM citation_events WHERE citing_work_id IN ({ph}) AND cited_thinker_id = ?",
            src_wids + [tgt_tid],
        ).fetchone()
        return int(row["ev"]), int(row["tx"])

    a_cites_b_ev, a_cites_b_tx = direct_cites(a_work_ids, thinker_b_id)
    b_cites_a_ev, b_cites_a_tx = direct_cites(b_work_ids, thinker_a_id)

    map_a = {n["key"]: n for n in uni_a["nodes"]}
    map_b = {n["key"]: n for n in uni_b["nodes"]}
    keys_a, keys_b = set(map_a.keys()), set(map_b.keys())
    shared_keys = keys_a & keys_b
    union_keys = keys_a | keys_b

    only_a = sorted([map_a[k] for k in (keys_a - keys_b)], key=lambda x: (DEPTH_RANK.get(x["deepest_engagement"], 0), x["events"]), reverse=True)[:25]
    only_b = sorted([map_b[k] for k in (keys_b - keys_a)], key=lambda x: (DEPTH_RANK.get(x["deepest_engagement"], 0), x["events"]), reverse=True)[:25]

    shared_persons = []
    for k in shared_keys:
        na, nb = map_a[k], map_b[k]
        if min(na["events"], nb["events"]) < min_events:
            continue
        ratio = (nb["events"] + 0.5) / (na["events"] + 0.5)
        log_ratio = math.log(ratio, 3.0)  # -2 -> 9x A, -1 -> 3x A, 0 -> equal, +1 -> 3x B, +2 -> 9x B
        shared_persons.append(
            {
                "key": k,
                "thinker_id": na["thinker_id"],
                "name": na["name"],
                "a_events": na["events"],
                "a_texts": na["texts_count"],
                "a_depth": na["deepest_engagement"],
                "b_events": nb["events"],
                "b_texts": nb["texts_count"],
                "b_depth": nb["deepest_engagement"],
                "min_events": min(na["events"], nb["events"]),
                "sum_events": na["events"] + nb["events"],
                "log_ratio": round(max(-2.3, min(2.3, log_ratio)), 3),
                "held": na["held"] or nb["held"],
                "referee": na["referee"] or nb["referee"],
                "has_memo": na["has_memo"] or nb["has_memo"],
            }
        )
    shared_persons.sort(key=lambda x: (x["min_events"], x["sum_events"]), reverse=True)

    # Shared Works (exact papers cited by both A and B — media_8.jpg!)
    wmap_a = {w["key"]: w for w in uni_a["works"]}
    wmap_b = {w["key"]: w for w in uni_b["works"]}
    wkeys_shared = set(wmap_a.keys()) & set(wmap_b.keys())
    wkeys_union = set(wmap_a.keys()) | set(wmap_b.keys())
    shared_works = []
    for wk in wkeys_shared:
        wa, wb = wmap_a[wk], wmap_b[wk]
        shared_works.append(
            {
                "key": wk,
                "work_id": wa["work_id"],
                "title": wa["title"],
                "author_name": wa["author_name"],
                "year": wa["year"],
                "a_events": wa["events"],
                "a_texts": wa["texts_count"],
                "a_depth": wa["deepest_engagement"],
                "b_events": wb["events"],
                "b_texts": wb["texts_count"],
                "b_depth": wb["deepest_engagement"],
                "min_events": min(wa["events"], wb["events"]),
                "sum_events": wa["events"] + wb["events"],
                "held": wa["held"],
            }
        )
    shared_works.sort(key=lambda x: (x["min_events"], x["sum_events"]), reverse=True)

    jaccard_persons = round((len(shared_keys) / max(len(union_keys), 1)) * 100, 1)
    jaccard_works = round((len(wkeys_shared) / max(len(wkeys_union), 1)) * 100, 1)

    shared_essay = conn.execute(
        """SELECT * FROM memos_essays
           WHERE kind = 'shared_essay'
             AND ((source_thinker_id = ? AND target_thinker_id = ?) OR (source_thinker_id = ? AND target_thinker_id = ?))
           ORDER BY updated_at DESC LIMIT 1""",
        (thinker_a_id, thinker_b_id, thinker_b_id, thinker_a_id),
    ).fetchone()

    return {
        "thinker_a": uni_a["thinker"],
        "thinker_b": uni_b["thinker"],
        "summary_a": uni_a["summary"],
        "summary_b": uni_b["summary"],
        "cross_citations": {
            "a_cites_b_events": a_cites_b_ev,
            "a_cites_b_texts": a_cites_b_tx,
            "b_cites_a_events": b_cites_a_ev,
            "b_cites_a_texts": b_cites_a_tx,
            "a_self_excluded": uni_a["summary"]["self_citations_excluded"],
            "b_self_excluded": uni_b["summary"]["self_citations_excluded"],
        },
        "jaccard": {
            "persons_pct": jaccard_persons,
            "works_pct": jaccard_works,
            "shared_persons_total": len(shared_persons),
            "shared_works_total": len(shared_works),
        },
        "only_a": only_a,
        "only_b": only_b,
        "shared_persons": shared_persons[:top_n],
        "shared_works": shared_works,
        "essay": dict(shared_essay) if shared_essay else None,
    }


def get_citation_ledger(
    conn: sqlite3.Connection,
    source_thinker_id: int,
    target_thinker_id: Optional[int] = None,
    target_author_name: Optional[str] = None,
) -> Dict[str, Any]:
    """Exact Morozov CITATION LEDGER right-hand drawer (media_6.jpg & media_9.jpg)."""
    src = conn.execute("SELECT id, name, slug FROM thinkers WHERE id = ?", (source_thinker_id,)).fetchone()
    if not src:
        raise ValueError("Source thinker not found")

    src_work_ids = [int(r["id"]) for r in _get_thinker_work_ids(conn, source_thinker_id)]
    if not src_work_ids:
        return {"source": dict(src), "target_name": target_author_name or "", "total_events": 0, "works_by_importance": [], "texts": []}

    ph = ",".join("?" for _ in src_work_ids)
    if target_thinker_id:
        tgt = conn.execute("SELECT id, name, slug FROM thinkers WHERE id = ?", (target_thinker_id,)).fetchone()
        tgt_name = tgt["name"] if tgt else (target_author_name or "Unknown")
        rows = conn.execute(
            f"""SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.venue AS citing_venue,
                       cw.bib_key AS citing_bib_key, cw.pdf_path AS citing_pdf_path
                FROM citation_events ce
                JOIN works cw ON cw.id = ce.citing_work_id
                WHERE ce.citing_work_id IN ({ph}) AND ce.cited_thinker_id = ?
                ORDER BY cw.year ASC, ce.page_num ASC""",
            src_work_ids + [target_thinker_id],
        ).fetchall()
    else:
        tgt_name = target_author_name or "Unknown"
        rows = conn.execute(
            f"""SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.venue AS citing_venue,
                       cw.bib_key AS citing_bib_key, cw.pdf_path AS citing_pdf_path
                FROM citation_events ce
                JOIN works cw ON cw.id = ce.citing_work_id
                WHERE ce.citing_work_id IN ({ph}) AND lower(ce.cited_author_name) = lower(?)
                ORDER BY cw.year ASC, ce.page_num ASC""",
            src_work_ids + [tgt_name],
        ).fetchall()

    # Group by cited work (for "Cited works by importance")
    cited_works_map: Dict[str, Dict[str, Any]] = {}
    citing_texts_map: Dict[int, Dict[str, Any]] = {}
    where_counts = Counter()
    how_counts = Counter()
    stance_counts = Counter()
    depth_work_counts = Counter()

    for r in rows:
        where_counts[r["where_loc"]] += 1
        how_counts[r["how_cited"]] += 1
        stance_counts[r["stance"]] += 1

        wk = f"{r['cited_work_id'] or r['cited_title']}:{r['cited_year']}"
        if wk not in cited_works_map:
            cited_works_map[wk] = {
                "work_id": r["cited_work_id"],
                "title": r["cited_title"],
                "year": r["cited_year"],
                "depth": r["engagement_depth"],
                "events_count": 0,
                "citing_work_ids": set(),
                "rationale": r["explanation"],
                "passages": [],
            }
        cw_item = cited_works_map[wk]
        cw_item["events_count"] += 1
        cw_item["citing_work_ids"].add(r["citing_work_id"])
        if DEPTH_RANK.get(r["engagement_depth"], 0) > DEPTH_RANK.get(cw_item["depth"], 0):
            cw_item["depth"] = r["engagement_depth"]
            cw_item["rationale"] = r["explanation"]
        if len(cw_item["passages"]) < 4:
            cw_item["passages"].append(
                {
                    "event_id": r["id"],
                    "quote": r["quote_passage"],
                    "citing_title": r["citing_title"],
                    "citing_year": r["citing_year"],
                    "page_num": r["page_num"],
                    "section_name": r["section_name"],
                    "stance": r["stance"],
                }
            )

        cwid = int(r["citing_work_id"])
        if cwid not in citing_texts_map:
            citing_texts_map[cwid] = {
                "work_id": cwid,
                "bib_key": r["citing_bib_key"],
                "title": r["citing_title"],
                "year": r["citing_year"],
                "venue": r["citing_venue"],
                "events": [],
            }
        citing_texts_map[cwid]["events"].append(
            {
                "id": r["id"],
                "cited_work_id": r["cited_work_id"],
                "cited_title": r["cited_title"],
                "cited_year": r["cited_year"],
                "where_loc": r["where_loc"],
                "how_cited": r["how_cited"],
                "stance": r["stance"],
                "engagement_depth": r["engagement_depth"],
                "page_num": r["page_num"],
                "section_name": r["section_name"],
                "quote_passage": r["quote_passage"],
                "explanation": r["explanation"],
                "word_count": len((r["quote_passage"] or "").split()),
            }
        )

    works_by_importance = []
    for item in cited_works_map.values():
        depth_work_counts[item["depth"]] += 1
        works_by_importance.append(
            {
                "work_id": item["work_id"],
                "title": item["title"],
                "year": item["year"],
                "depth": item["depth"],
                "events_count": item["events_count"],
                "texts_count": len(item["citing_work_ids"]),
                "rationale": item["rationale"],
                "passages": item["passages"],
            }
        )
    works_by_importance.sort(key=lambda x: (DEPTH_RANK.get(x["depth"], 0), x["events_count"]), reverse=True)

    # Check "cited back?" reciprocity!
    cited_back = {"checked": True, "events": 0, "texts": 0, "sample_works": []}
    if target_thinker_id:
        tgt_wids = [int(r["id"]) for r in _get_thinker_work_ids(conn, target_thinker_id)]
        if tgt_wids:
            ph2 = ",".join("?" for _ in tgt_wids)
            cb_rows = conn.execute(
                f"""SELECT cw.id, cw.title, cw.year, COUNT(*) AS cnt
                    FROM citation_events ce
                    JOIN works cw ON cw.id = ce.citing_work_id
                    WHERE ce.citing_work_id IN ({ph2}) AND ce.cited_thinker_id = ?
                    GROUP BY cw.id ORDER BY cnt DESC""",
                tgt_wids + [source_thinker_id],
            ).fetchall()
            cited_back["events"] = sum(int(r["cnt"]) for r in cb_rows)
            cited_back["texts"] = len(cb_rows)
            cited_back["sample_works"] = [{"id": r["id"], "title": r["title"], "year": r["year"], "events": r["cnt"]} for r in cb_rows[:5]]

    # Existing memo for this pair?
    existing_memo = None
    if target_thinker_id:
        m = conn.execute(
            "SELECT * FROM memos_essays WHERE source_thinker_id = ? AND target_thinker_id = ? AND kind = 'citation_memo' ORDER BY updated_at DESC LIMIT 1",
            (source_thinker_id, target_thinker_id),
        ).fetchone()
        if m:
            existing_memo = dict(m)

    return {
        "source": dict(src),
        "target_thinker_id": target_thinker_id,
        "target_name": tgt_name,
        "total_events": len(rows),
        "total_places": len(rows),
        "total_texts": len(citing_texts_map),
        "depth_summary": dict(depth_work_counts),
        "where_counts": dict(where_counts),
        "how_counts": dict(how_counts),
        "stance_counts": dict(stance_counts),
        "works_by_importance": works_by_importance,
        "texts": list(citing_texts_map.values()),
        "cited_back": cited_back,
        "memo": existing_memo,
    }


def _build_citation_event_prompt(row: sqlite3.Row) -> Tuple[str, str, str]:
    fallback = (
        f"**Rhetorical Function ({row['stance'].replace('_', ' ').title()} · {row['engagement_depth'].title()} Engagement)**\n\n"
        f"In *{row['citing_title']}* ({row['citing_year']}, {row['section_name']}, p. {row['page_num']}), the authors cite "
        f"*{row['cited_title']}* ({row['cited_year']}) via an **{row['how_cited']}** reference.\n\n"
        f"- **Logged note:** {row['explanation']}\n"
        f"- **Verification check:** Confirm whether the claim in this passage holds under the exact experimental or theoretical assumptions of {row['cited_author_name']} ({row['cited_year']})."
    )
    sys_prompt = (
        "You are a scholarly citation-forensics analyst in Stacks & The Referee. "
        "Respond in crisp, scannable GitHub-Flavored Markdown (3 short bulleted sections: "
        "**Technical Role**, **Relationship to Source**, and **Verification Caveat**; <= 180 words total). "
        "Use standard KaTeX math (`$...$`) when referencing complexity or formal bounds, and cite local keys via `\\cite{bib_key}` if provided."
    )
    citing_ref = f" (`\\cite{{{row['citing_bib_key']}}}`)" if row["citing_bib_key"] else ""
    cited_ref = f" (`\\cite{{{row['cited_bib_key']}}}`)" if row["cited_bib_key"] else ""
    user_prompt = (
        f"Citing paper: {row['citing_title']} ({row['citing_year']}){citing_ref} — {row['section_name']}, PDF p. {row['page_num']}\n"
        f"Cited work: {row['cited_title']} ({row['cited_year']}) by {row['cited_author_name']}{cited_ref}\n"
        f"Logged stance / depth: {row['stance']} / {row['engagement_depth']} ({row['how_cited']})\n"
        f"Passage:\n> {row['quote_passage']}\n\n"
        f"Cited work abstract:\n{row['cited_abstract'] or 'Not indexed locally.'}\n\n"
        "Explain the exact technical role of this citation, how it builds on / answers / critiques the source, "
        "and one concrete methodological or scope caveat a reader should verify."
    )
    return sys_prompt, user_prompt, fallback


def _fetch_citation_event_row(conn: sqlite3.Connection, event_id: int) -> sqlite3.Row:
    row = conn.execute(
        """SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.venue AS citing_venue,
                  cw.bib_key AS citing_bib_key, tw.bib_key AS cited_bib_key, tw.abstract AS cited_abstract
           FROM citation_events ce
           JOIN works cw ON cw.id = ce.citing_work_id
           LEFT JOIN works tw ON tw.id = ce.cited_work_id
           WHERE ce.id = ?""",
        (event_id,),
    ).fetchone()
    if not row:
        raise ValueError("Citation event not found")
    return row


async def explain_citation_event(conn: sqlite3.Connection, event_id: int) -> Dict[str, Any]:
    row = _fetch_citation_event_row(conn, event_id)
    sys_prompt, user_prompt, fallback = _build_citation_event_prompt(row)
    analysis, model_used = await synthesize_with_llm(
        conn,
        sys_prompt,
        user_prompt,
        fallback,
        thinking_level="low",
    )
    conn.execute("UPDATE citation_events SET explanation = ? WHERE id = ?", (analysis, event_id))
    return {"event_id": event_id, "explanation": analysis, "model_used": model_used}


async def stream_explain_citation_event(event_id: int) -> AsyncIterator[Dict[str, Any]]:
    t0 = time.monotonic()

    def elapsed_ms() -> int:
        return int((time.monotonic() - t0) * 1000)

    yield {
        "type": "step",
        "id": "context",
        "title": "Load citation passage & source abstract",
        "status": "running",
        "detail": f"Reading citation event #{event_id}…",
        "elapsed_ms": elapsed_ms(),
    }
    with db_session() as conn:
        try:
            row = _fetch_citation_event_row(conn, event_id)
        except ValueError as e:
            yield {"type": "error", "detail": str(e)}
            return
        sys_prompt, user_prompt, fallback = _build_citation_event_prompt(row)
        cfg = get_settings(conn)
        ctx_detail = f"{row['citing_title'][:44]} ({row['citing_year']}) → {row['cited_title'][:40]} · p. {row['page_num']}"

    yield {
        "type": "step",
        "id": "context",
        "title": "Load citation passage & source abstract",
        "status": "done",
        "detail": ctx_detail,
        "elapsed_ms": elapsed_ms(),
    }

    final_text = fallback
    model_used = "deterministic-engine"
    thoughts = ""

    async for ev in stream_with_llm(
        cfg,
        sys_prompt,
        user_prompt,
        fallback,
        thinking_level="low",
        timeout_seconds=75,
        task_label="Analyze citation forensics",
    ):
        if ev.get("type") == "llm_done":
            final_text = str(ev.get("text") or fallback)
            model_used = str(ev.get("model_used") or "deterministic-engine")
            thoughts = str(ev.get("thoughts") or "")
        else:
            yield ev

    with db_session() as conn:
        conn.execute("UPDATE citation_events SET explanation = ? WHERE id = ?", (final_text, event_id))

    yield {
        "type": "done",
        "event_id": event_id,
        "explanation": final_text,
        "model_used": model_used,
        "thoughts": thoughts,
        "elapsed_ms": elapsed_ms(),
    }


def _prepare_memo_context(
    conn: sqlite3.Connection,
    kind: str,
    source_thinker_id: int,
    target_thinker_id: Optional[int] = None,
    title: str = "",
    focus_prompt: str = "",
) -> Tuple[str, str, str, str, str]:
    src = conn.execute("SELECT id, name FROM thinkers WHERE id = ?", (source_thinker_id,)).fetchone()
    if not src:
        raise ValueError("Source thinker not found")

    if kind == "citation_memo" and target_thinker_id:
        ledger = get_citation_ledger(conn, source_thinker_id, target_thinker_id)
        tgt_name = ledger["target_name"]
        memo_title = title.strip() or f"{src['name']} ↔ {tgt_name}: Engagement, Stance & Methodological Fault Line"
        works_md = "\n".join(
            f"- **{w['title']} ({w['year']})** [{w['depth'].upper()}, {w['events_count']} events in {w['texts_count']} texts]: {w['rationale']}"
            for w in ledger["works_by_importance"][:6]
        )
        fallback = (
            f"### Overview\nAcross **{ledger['total_texts']} held texts** ({ledger['total_events']} citation events), "
            f"**{src['name']}** engages **{tgt_name}** with dominant stances: "
            f"{', '.join(f'{k} ({v})' for k, v in ledger['stance_counts'].items())}.\n\n"
            f"### Key Cited Works\n{works_md or '- No indexed works yet.'}\n\n"
            f"### Reciprocity (`Cited back?`)\n"
            f"{tgt_name} cites {src['name']} **{ledger['cited_back']['events']}×** across **{ledger['cited_back']['texts']}** held papers.\n\n"
            f"### Positioning Takeaway\n"
            f"Trace the shift in engagement depth across this lineage and verify primary passages directly in the citation ledger."
        )
        sys_p = "You are a scholarly citation-graph synthesizer in Stacks & The Referee. Output clean GitHub-Flavored Markdown with concise headings, bullet points, and KaTeX math (`$...$`) where helpful."
        usr_p = f"Write a sharp, passage-grounded Citation Memo analyzing how {src['name']} cites and engages {tgt_name}.\nFocus: {focus_prompt or 'Intellectual trajectory, methodological disagreements, and theoretical/empirical fault lines.'}\nData:\n{fallback}"
        ctx_detail = f"{ledger['total_events']} events across {ledger['total_texts']} held texts ({src['name']} → {tgt_name})"
        return memo_title, sys_p, usr_p, fallback, ctx_detail

    if kind == "shared_essay" and target_thinker_id:
        sh = get_shared_universe(conn, source_thinker_id, target_thinker_id)
        memo_title = title.strip() or f"Shared Citation Universe: {sh['thinker_a']['name']} ∩ {sh['thinker_b']['name']}"
        top_shared = ", ".join(f"{p['name']} ({p['a_events']}|{p['b_events']})" for p in sh["shared_persons"][:8])
        only_a = ", ".join(p["name"] for p in sh["only_a"][:5])
        only_b = ", ".join(p["name"] for p in sh["only_b"][:5])
        fallback = (
            f"- **Jaccard Overlap**: **{sh['jaccard']['persons_pct']}%** shared cited authors ({sh['jaccard']['shared_persons_total']} in common) and **{sh['jaccard']['works_pct']}%** shared exact papers ({sh['jaccard']['shared_works_total']}).\n"
            f"- **Direct Cross-Citation**: {sh['thinker_a']['name']} cites {sh['thinker_b']['name']} **{sh['cross_citations']['a_cites_b_events']}×**, while {sh['thinker_b']['name']} cites {sh['thinker_a']['name']} **{sh['cross_citations']['b_cites_a_events']}×**.\n"
            f"- **Common Canon**: Anchored by {top_shared or 'minimal overlap'}.\n"
            f"- **Asymmetric Flanks**: Only {sh['thinker_a']['name']} heavily cites *{only_a or 'none'}*; only {sh['thinker_b']['name']} heavily cites *{only_b or 'none'}*.\n"
            f"- **Bridging Opportunity**: Connecting the two exclusive flanks surfaces literature neither tradition covers alone."
        )
        sys_p = "You synthesize comparative citation universes in Stacks & The Referee using crisp Markdown headings and grounded metrics."
        usr_p = f"Synthesize the shared citation universe between {sh['thinker_a']['name']} and {sh['thinker_b']['name']}.\nMetrics:\n{fallback}"
        ctx_detail = f"{sh['jaccard']['shared_persons_total']} shared authors ({sh['jaccard']['persons_pct']}% Jaccard)"
        return memo_title, sys_p, usr_p, fallback, ctx_detail

    uni = get_citation_universe(conn, source_thinker_id)
    memo_title = title.strip() or f"{src['name']}'s Citation Universe: Core Anchors, Foils & Paradigm Trajectory"
    top_p = "\n".join(
        f"- **{n['name']}** ({n['events']}× across {n['texts_count']} texts, since {n['first_year']}, {n['deepest_engagement'].upper()}): {n['top_work_title']}"
        for n in uni["nodes"][:8]
    )
    fallback = (
        f"Synthesized across **{uni['summary']['texts_in_scope']} held papers** and **{uni['summary']['total_events']} citation events** "
        f"({uni['summary']['year_min']}–{uni['summary']['year_max']}):\n\n{top_p}\n\n"
        f"**Engagement Profile**: {uni['source_engagement']['counts']['central']} central, "
        f"{uni['source_engagement']['counts']['substantive']} substantive, {uni['source_engagement']['counts']['supporting']} supporting works."
    )
    sys_p = "You synthesize a researcher's citation universe into crisp, grounded scholarly Markdown bullets."
    usr_p = f"Write a concise Citation Universe Essay for {src['name']}.\nData:\n{fallback}"
    ctx_detail = f"{uni['summary']['total_events']} events across {uni['summary']['texts_in_scope']} held works"
    return memo_title, sys_p, usr_p, fallback, ctx_detail


async def generate_memo_or_essay(
    conn: sqlite3.Connection,
    kind: str,
    source_thinker_id: int,
    target_thinker_id: Optional[int] = None,
    title: str = "",
    focus_prompt: str = "",
) -> Dict[str, Any]:
    memo_title, sys_p, usr_p, fallback, _ctx = _prepare_memo_context(
        conn, kind, source_thinker_id, target_thinker_id, title, focus_prompt
    )
    content, model_used = await synthesize_with_llm(conn, sys_p, usr_p, fallback, thinking_level="medium")

    now = datetime.now().strftime("%Y-%m-%d")
    cur = conn.execute(
        """INSERT INTO memos_essays (kind, source_thinker_id, target_thinker_id, title, content_markdown, versions_count, model_used, updated_at)
           VALUES (?, ?, ?, ?, ?, 1, ?, ?)""",
        (kind, source_thinker_id, target_thinker_id, memo_title, content, model_used, now),
    )
    return {
        "id": int(cur.lastrowid),
        "kind": kind,
        "source_thinker_id": source_thinker_id,
        "target_thinker_id": target_thinker_id,
        "title": memo_title,
        "content_markdown": content,
        "model_used": model_used,
        "updated_at": now,
    }


async def stream_generate_memo_or_essay(
    kind: str,
    source_thinker_id: int,
    target_thinker_id: Optional[int] = None,
    title: str = "",
    focus_prompt: str = "",
    cohort_member_id: Optional[int] = None,
) -> AsyncIterator[Dict[str, Any]]:
    t0 = time.monotonic()

    def elapsed_ms() -> int:
        return int((time.monotonic() - t0) * 1000)

    label_map = {
        "citation_memo": "Synthesize citation memo",
        "shared_essay": "Synthesize shared universe essay",
        "universe_essay": "Synthesize citation universe essay",
    }
    task_label = "Synthesize cohort pair dossier" if cohort_member_id else label_map.get(kind, "Synthesize scholarly memo")

    yield {
        "type": "step",
        "id": "context",
        "title": "Compile citation-graph ledger & metrics",
        "status": "running",
        "detail": "Aggregating passages, stances, and reciprocity…",
        "elapsed_ms": elapsed_ms(),
    }
    with db_session() as conn:
        try:
            memo_title, sys_p, usr_p, fallback, ctx_detail = _prepare_memo_context(
                conn, kind, source_thinker_id, target_thinker_id, title, focus_prompt
            )
            cfg = get_settings(conn)
        except ValueError as e:
            yield {"type": "error", "detail": str(e)}
            return

    yield {
        "type": "step",
        "id": "context",
        "title": "Compile citation-graph ledger & metrics",
        "status": "done",
        "detail": ctx_detail,
        "elapsed_ms": elapsed_ms(),
    }

    content = fallback
    model_used = "deterministic-engine"
    thoughts = ""
    async for ev in stream_with_llm(
        cfg,
        sys_p,
        usr_p,
        fallback,
        thinking_level="medium",
        timeout_seconds=105,
        task_label=task_label,
    ):
        if ev.get("type") == "llm_done":
            content = str(ev.get("text") or fallback)
            model_used = str(ev.get("model_used") or "deterministic-engine")
            thoughts = str(ev.get("thoughts") or "")
        else:
            yield ev

    now = datetime.now().strftime("%Y-%m-%d")
    with db_session() as conn:
        cur = conn.execute(
            """INSERT INTO memos_essays (kind, source_thinker_id, target_thinker_id, title, content_markdown, versions_count, model_used, updated_at)
               VALUES (?, ?, ?, ?, ?, 1, ?, ?)""",
            (kind, source_thinker_id, target_thinker_id, memo_title, content, model_used, now),
        )
        memo_obj = {
            "id": int(cur.lastrowid),
            "kind": kind,
            "source_thinker_id": source_thinker_id,
            "target_thinker_id": target_thinker_id,
            "title": memo_title,
            "content_markdown": content,
            "model_used": model_used,
            "updated_at": now,
        }
        if cohort_member_id is not None:
            conn.execute(
                "UPDATE cohort_members SET dossier_status = 'done', dossier_markdown = ? WHERE id = ?",
                (content, cohort_member_id),
            )

    yield {
        "type": "done",
        "memo": memo_obj,
        "member_id": cohort_member_id,
        "dossier_status": "done" if cohort_member_id is not None else None,
        "dossier_markdown": content if cohort_member_id is not None else None,
        "model_used": model_used,
        "thoughts": thoughts,
        "elapsed_ms": elapsed_ms(),
    }
