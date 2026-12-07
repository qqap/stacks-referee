import json
import math
import re
import sqlite3
from collections import Counter, defaultdict
from datetime import datetime
from typing import Any, Dict, List, Optional, Set, Tuple

from app.db import json_loads
from app.services.hypothesis_engine import _extract_keywords


def _slugify_school(name: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", (name or "").strip().lower()).strip("-")
    return s[:64] or "school"


def _school_children_map(conn: sqlite3.Connection) -> Tuple[Dict[int, Dict[str, Any]], Dict[Optional[int], List[int]]]:
    rows = [dict(r) for r in conn.execute("SELECT * FROM schools ORDER BY name ASC").fetchall()]
    by_id = {int(r["id"]): r for r in rows}
    children: Dict[Optional[int], List[int]] = defaultdict(list)
    for r in rows:
        pid = int(r["parent_id"]) if r["parent_id"] is not None else None
        if pid is not None and pid not in by_id:
            pid = None
        children[pid].append(int(r["id"]))
    return by_id, children


def _resolve_school_cone_ids(conn: sqlite3.Connection, school_id: int, include_subschools: bool = True) -> List[int]:
    by_id, children = _school_children_map(conn)
    if school_id not in by_id:
        return []
    if not include_subschools:
        return [school_id]
    out: List[int] = []
    seen: Set[int] = set()
    stack = [school_id]
    while stack:
        cur = stack.pop(0)
        if cur in seen:
            continue
        seen.add(cur)
        out.append(cur)
        stack.extend(children.get(cur, []))
    return out


def _resolve_school_thinkers(
    conn: sqlite3.Connection,
    school_id: int,
    include_subschools: bool = False,
) -> Tuple[Set[int], Dict[int, str]]:
    sids = _resolve_school_cone_ids(conn, school_id, include_subschools=include_subschools)
    if not sids:
        return set(), {}
    ph = ",".join("?" for _ in sids)
    rows = conn.execute(
        f"""SELECT sm.thinker_id, s.name AS school_name, sm.school_id
            FROM school_members sm
            JOIN schools s ON s.id = sm.school_id
            WHERE sm.school_id IN ({ph})""",
        sids,
    ).fetchall()
    tids: Set[int] = set()
    via_map: Dict[int, str] = {}
    for r in rows:
        tid = int(r["thinker_id"])
        tids.add(tid)
        if tid not in via_map or int(r["school_id"]) == school_id:
            via_map[tid] = r["school_name"]
    return tids, via_map


def list_schools_forest(conn: sqlite3.Connection) -> Dict[str, Any]:
    """
    Powers Evgeny Morozov's hierarchical Schools of Thought tree (schools_3.jpg)
    and Cross-Entity school/sub-school cone picker (schools_1.jpg).
    """
    by_id, children = _school_children_map(conn)

    # Preload thinker stats & memberships
    thinkers_by_id = {
        int(r["id"]): dict(r)
        for r in conn.execute("SELECT * FROM thinkers ORDER BY citations_harvested DESC, name ASC").fetchall()
    }
    direct_members: Dict[int, Set[int]] = defaultdict(set)
    for r in conn.execute("SELECT school_id, thinker_id FROM school_members").fetchall():
        direct_members[int(r["school_id"])].add(int(r["thinker_id"]))

    def build_node(sid: int, depth: int = 0) -> Dict[str, Any]:
        s = by_id[sid]
        cone_sids = _resolve_school_cone_ids(conn, sid, include_subschools=True)
        sub_count = max(0, len(cone_sids) - 1)
        dir_tids = direct_members.get(sid, set())
        cone_tids: Set[int] = set()
        for csid in cone_sids:
            cone_tids.update(direct_members.get(csid, set()))

        active_tids = cone_tids if (not dir_tids and cone_tids) else dir_tids
        works_sum = sum(int(thinkers_by_id[t]["works_harvested"]) for t in cone_tids if t in thinkers_by_id)
        works_exp_sum = sum(max(int(thinkers_by_id[t]["works_expected"]), int(thinkers_by_id[t]["works_harvested"]), 1) for t in cone_tids if t in thinkers_by_id)
        cites_sum = sum(int(thinkers_by_id[t]["citations_harvested"]) for t in cone_tids if t in thinkers_by_id)
        cov_pct = min(100, int(round((works_sum / max(works_exp_sum, 1)) * 100))) if cone_tids else 0

        child_nodes = [build_node(cid, depth + 1) for cid in children.get(sid, [])]
        return {
            "id": sid,
            "name": s["name"],
            "slug": s["slug"],
            "color": s["color"] or "#6366f1",
            "discipline": s["discipline"] or "",
            "tradition": s["tradition"] or "",
            "description": s["description"] or "",
            "parent_id": s["parent_id"],
            "depth": depth,
            "is_overview": len(dir_tids) == 0 and sub_count > 0,
            "direct_thinkers_count": len(dir_tids),
            "cone_thinkers_count": len(cone_tids),
            "effective_thinkers_count": len(active_tids),
            "subschools_count": sub_count,
            "works_count": works_sum,
            "citations_total": cites_sum,
            "coverage_pct": cov_pct,
            "children": child_nodes,
        }

    root_ids = children.get(None, [])
    tree = [build_node(rid, 0) for rid in root_ids]

    flat: List[Dict[str, Any]] = []

    def flatten(nodes: List[Dict[str, Any]]) -> None:
        for n in nodes:
            flat.append({k: v for k, v in n.items() if k != "children"})
            flatten(n["children"])

    flatten(tree)

    tree_roots = sum(1 for n in tree if n["subschools_count"] > 0)
    standalone = sum(1 for n in tree if n["subschools_count"] == 0)
    edges_count = sum(1 for s in by_id.values() if s["parent_id"] is not None)

    # Pickers for Cross-Entity bottom 3-column shelf (Thinkers | Venues | Topics)
    thinkers_picker = [
        {
            "id": int(t["id"]),
            "name": t["name"],
            "affiliation": t["affiliation"],
            "works_harvested": int(t["works_harvested"] or 0),
            "citations_harvested": int(t["citations_harvested"] or 0),
        }
        for t in thinkers_by_id.values()
    ]
    venues_picker = [
        {"venue": r["venue"], "papers_count": int(r["cnt"])}
        for r in conn.execute(
            "SELECT venue, COUNT(*) AS cnt FROM works WHERE venue != '' GROUP BY venue ORDER BY cnt DESC LIMIT 40"
        ).fetchall()
    ]
    tag_counter: Counter[str] = Counter()
    for r in conn.execute("SELECT tags_json FROM works").fetchall():
        for tg in json_loads(r["tags_json"], []):
            if isinstance(tg, str) and tg.strip():
                tag_counter[tg.strip()] += 1
    topics_picker = [{"topic": tg, "papers_count": cnt} for tg, cnt in tag_counter.most_common(40)]

    return {
        "summary": {
            "total_schools": len(by_id),
            "tree_roots": tree_roots,
            "standalone": standalone,
            "edges": edges_count,
            "total_thinkers": len(thinkers_by_id),
            "total_venues": len(venues_picker),
            "total_topics": len(topics_picker),
        },
        "tree": tree,
        "flat": flat,
        "thinkers": thinkers_picker,
        "venues": venues_picker,
        "topics": topics_picker,
    }


def get_school_detail_hub(
    conn: sqlite3.Connection,
    school_id: int,
    include_subschools: bool = True,
) -> Dict[str, Any]:
    """
    Powers the School of Thought Detail Hub (schools_2.jpg, schools_1.jpg, schools_0.jpg):
    Thinker coverage audit table, citing papers/authors/venues, chronological growth,
    sub-school children, and co-cited schools ranked for 1-click School × School cross-examination.
    """
    s = conn.execute("SELECT * FROM schools WHERE id = ?", (school_id,)).fetchone()
    if not s:
        raise ValueError(f"School {school_id} not found")

    by_id, children_map = _school_children_map(conn)
    cone_sids = _resolve_school_cone_ids(conn, school_id, include_subschools=True)
    subschools_count = max(0, len(cone_sids) - 1)
    direct_tids, _ = _resolve_school_thinkers(conn, school_id, include_subschools=False)
    # If this is an umbrella overview school with 0 direct members, automatically show its cone thinkers
    eff_cone = include_subschools or (len(direct_tids) == 0 and subschools_count > 0)
    member_tids, via_map = _resolve_school_thinkers(conn, school_id, include_subschools=eff_cone)

    # Parent breadcrumb
    breadcrumb: List[Dict[str, Any]] = []
    cur_pid = s["parent_id"]
    guard = set()
    while cur_pid is not None and int(cur_pid) in by_id and int(cur_pid) not in guard:
        guard.add(int(cur_pid))
        p_row = by_id[int(cur_pid)]
        breadcrumb.insert(0, {"id": int(p_row["id"]), "name": p_row["name"]})
        cur_pid = p_row["parent_id"]

    # Circle map for direct members
    circle_map = {
        int(r["thinker_id"]): r["circle"]
        for r in conn.execute("SELECT thinker_id, circle FROM school_members WHERE school_id = ?", (school_id,)).fetchall()
    }

    # Build per-thinker coverage rows (exact schools_2.jpg table!)
    thinker_rows: List[Dict[str, Any]] = []
    complete_cnt = 0
    incomplete_cnt = 0
    total_works_harv = 0
    total_works_exp = 0
    total_cites_harv = 0

    if member_tids:
        ph = ",".join("?" for _ in member_tids)
        t_records = conn.execute(
            f"SELECT * FROM thinkers WHERE id IN ({ph}) ORDER BY name ASC",
            list(member_tids),
        ).fetchall()
        for t in t_records:
            tid = int(t["id"])
            held_local = conn.execute(
                "SELECT COUNT(DISTINCT w.id) AS c FROM works w JOIN work_authors wa ON wa.work_id = w.id WHERE wa.thinker_id = ? AND w.held = 1",
                (tid,),
            ).fetchone()["c"]
            local_citing = conn.execute(
                "SELECT COUNT(DISTINCT citing_work_id) AS c FROM citation_events WHERE cited_thinker_id = ?",
                (tid,),
            ).fetchone()["c"]
            w_exp = max(int(t["works_expected"] or 0), int(t["works_harvested"] or 0), held_local, 1)
            w_harv = max(int(t["works_harvested"] or 0), held_local)
            w_pct = min(100, int(round((w_harv / w_exp) * 100)))
            c_exp = max(int(t["citations_expected"] or 0), 1)
            c_harv = max(int(t["citations_harvested"] or 0), local_citing)
            c_pct = int(round((c_harv / c_exp) * 100))

            if w_pct >= 98 and c_pct >= 95:
                status = "All held" if held_local > 0 else "Complete"
                complete_cnt += 1
            else:
                status = "Gaps"
                incomplete_cnt += 1

            total_works_harv += w_harv
            total_works_exp += w_exp
            total_cites_harv += c_harv

            thinker_rows.append(
                {
                    "id": tid,
                    "name": t["name"],
                    "slug": t["slug"],
                    "years_active": t["years_active"] or "",
                    "affiliation": t["affiliation"] or "",
                    "circle": circle_map.get(tid, "sub-school"),
                    "via_school": via_map.get(tid, s["name"]),
                    "is_direct": tid in direct_tids,
                    "status": status,
                    "works_held": w_harv,
                    "works_expected": w_exp,
                    "works_pct": w_pct,
                    "citations_harvested": c_harv,
                    "citations_expected": c_exp,
                    "citations_pct": c_pct,
                    "local_held_papers": int(held_local),
                    "local_citing_papers": int(local_citing),
                }
            )

    # Citing papers, authors, venues & chronological growth for this school
    citing_papers: List[Dict[str, Any]] = []
    citing_authors_counter: Counter[str] = Counter()
    citing_venues_counter: Counter[str] = Counter()
    growth_counter: Dict[int, Dict[str, int]] = defaultdict(lambda: {"papers": 0, "events": 0})
    school_citing_wids: Set[int] = set()

    if member_tids:
        ph = ",".join("?" for _ in member_tids)
        c_rows = conn.execute(
            f"""SELECT w.id, w.bib_key, w.title, w.year, w.venue, w.citation_count, w.held,
                       COUNT(DISTINCT ce.cited_thinker_id) AS thinkers_cited,
                       COUNT(DISTINCT COALESCE(ce.cited_work_id, ce.cited_title)) AS works_cited,
                       COUNT(*) AS events_count
                FROM citation_events ce
                JOIN works w ON w.id = ce.citing_work_id
                WHERE ce.cited_thinker_id IN ({ph})
                GROUP BY w.id
                ORDER BY thinkers_cited DESC, works_cited DESC, events_count DESC
                LIMIT 50""",
            list(member_tids),
        ).fetchall()
        for r in c_rows:
            wid = int(r["id"])
            school_citing_wids.add(wid)
            auths = [
                a["author_name"]
                for a in conn.execute("SELECT author_name FROM work_authors WHERE work_id = ? ORDER BY author_order", (wid,)).fetchall()
            ]
            for a in auths:
                citing_authors_counter[a] += 1
            if r["venue"]:
                citing_venues_counter[r["venue"]] += 1
            yr = int(r["year"] or 2024)
            growth_counter[yr]["papers"] += 1
            growth_counter[yr]["events"] += int(r["events_count"])
            citing_papers.append(
                {
                    "work_id": wid,
                    "bib_key": r["bib_key"],
                    "title": r["title"],
                    "authors": ", ".join(auths[:4]) + (" et al." if len(auths) > 4 else ""),
                    "year": yr,
                    "venue": r["venue"],
                    "held": bool(r["held"]),
                    "citation_count": int(r["citation_count"] or 0),
                    "thinkers_cited": int(r["thinkers_cited"]),
                    "works_cited": int(r["works_cited"]),
                    "events_count": int(r["events_count"]),
                }
            )

    # Co-cited peer schools ranked by shared citing papers (for 1-click School × School suggestions!)
    co_cited_schools: List[Dict[str, Any]] = []
    for other_id, other in by_id.items():
        if other_id == school_id:
            continue
        other_tids, _ = _resolve_school_thinkers(conn, other_id, include_subschools=True)
        shared_cnt = 0
        if other_tids and school_citing_wids:
            ph_m = ",".join("?" for _ in other_tids)
            ph_w = ",".join("?" for _ in school_citing_wids)
            shared_cnt = conn.execute(
                f"SELECT COUNT(DISTINCT citing_work_id) AS c FROM citation_events WHERE citing_work_id IN ({ph_w}) AND cited_thinker_id IN ({ph_m})",
                list(school_citing_wids) + list(other_tids),
            ).fetchone()["c"]
        co_cited_schools.append(
            {
                "id": other_id,
                "name": other["name"],
                "color": other["color"] or "#6366f1",
                "thinkers_count": len(other_tids),
                "subschools_count": max(0, len(_resolve_school_cone_ids(conn, other_id, True)) - 1),
                "shared_papers": int(shared_cnt),
            }
        )
    co_cited_schools.sort(key=lambda x: (-x["shared_papers"], x["name"]))

    overall_cov = min(100.0, round((total_works_harv / max(total_works_exp, 1)) * 100, 1)) if thinker_rows else 0.0

    return {
        "school": {
            "id": int(s["id"]),
            "name": s["name"],
            "slug": s["slug"],
            "color": s["color"] or "#6366f1",
            "discipline": s["discipline"] or "",
            "tradition": s["tradition"] or "",
            "description": s["description"] or "",
            "parent_id": s["parent_id"],
            "breadcrumb": breadcrumb,
            "direct_thinkers_count": len(direct_tids),
            "cone_thinkers_count": len(member_tids),
            "subschools_count": subschools_count,
            "include_subschools": eff_cone,
            "coverage_pct": overall_cov,
            "complete_count": complete_cnt,
            "incomplete_count": incomplete_cnt,
            "total_works": total_works_harv,
            "total_citations": total_cites_harv,
            "subschools": [
                {"id": cid, "name": by_id[cid]["name"], "color": by_id[cid]["color"]}
                for cid in children_map.get(school_id, [])
            ],
        },
        "thinkers": thinker_rows,
        "citing_papers": citing_papers,
        "citing_authors": [{"author": a, "papers": cnt} for a, cnt in citing_authors_counter.most_common(25)],
        "citing_venues": [{"venue": v, "papers": cnt} for v, cnt in citing_venues_counter.most_common(20)],
        "growth": [{"year": yr, **vals} for yr, vals in sorted(growth_counter.items())],
        "co_cited_schools": co_cited_schools,
    }


def create_school_record(
    conn: sqlite3.Connection,
    name: str,
    description: str = "",
    discipline: str = "Interdisciplinary",
    tradition: str = "",
    color: str = "#6366f1",
    parent_id: Optional[int] = None,
    thinker_ids: Optional[List[int]] = None,
) -> Dict[str, Any]:
    clean_name = name.strip()
    if not clean_name:
        raise ValueError("School name is required")
    base_slug = _slugify_school(clean_name)
    slug = base_slug
    suffix = 2
    while conn.execute("SELECT 1 FROM schools WHERE slug = ?", (slug,)).fetchone():
        slug = f"{base_slug}-{suffix}"
        suffix += 1
    cur = conn.execute(
        "INSERT INTO schools (name, slug, color, discipline, tradition, description, parent_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (clean_name, slug, color or "#6366f1", discipline, tradition, description, parent_id),
    )
    sid = int(cur.lastrowid)
    for tid in (thinker_ids or []):
        conn.execute(
            "INSERT OR IGNORE INTO school_members (school_id, thinker_id, circle) VALUES (?, ?, 'member')",
            (sid, int(tid)),
        )
    return get_school_detail_hub(conn, sid, include_subschools=True)


def update_school_record(conn: sqlite3.Connection, school_id: int, patch: Dict[str, Any]) -> Dict[str, Any]:
    row = conn.execute("SELECT * FROM schools WHERE id = ?", (school_id,)).fetchone()
    if not row:
        raise ValueError(f"School {school_id} not found")
    allowed = {"name", "description", "discipline", "tradition", "color", "parent_id"}
    sets = []
    vals: List[Any] = []
    for k, v in patch.items():
        if k in allowed and v is not None:
            if k == "parent_id" and int(v) == school_id:
                continue
            sets.append(f"{k} = ?")
            vals.append(v)
    if sets:
        vals.append(school_id)
        conn.execute(f"UPDATE schools SET {', '.join(sets)} WHERE id = ?", vals)
    return get_school_detail_hub(conn, school_id, include_subschools=True)


def patch_school_member(
    conn: sqlite3.Connection,
    school_id: int,
    thinker_id: int,
    action: str = "add",
    circle: str = "member",
) -> Dict[str, Any]:
    if not conn.execute("SELECT 1 FROM schools WHERE id = ?", (school_id,)).fetchone():
        raise ValueError(f"School {school_id} not found")
    if action == "remove":
        conn.execute("DELETE FROM school_members WHERE school_id = ? AND thinker_id = ?", (school_id, thinker_id))
    else:
        conn.execute(
            "INSERT INTO school_members (school_id, thinker_id, circle) VALUES (?, ?, ?) ON CONFLICT(school_id, thinker_id) DO UPDATE SET circle = excluded.circle",
            (school_id, thinker_id, circle or "member"),
        )
    return get_school_detail_hub(conn, school_id, include_subschools=True)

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
    school_cone_ids: Optional[List[int]] = None,
    venues: Optional[List[str]] = None,
    topic_tags: Optional[List[str]] = None,
    min_entities: int = 2,
    mode: str = "all",
    db_filter: str = "all",
    query: str = "",
    sort_by: str = "balance",
) -> Dict[str, Any]:
    """
    Morozov Referee Cross-Entity & School × School Bridging Paper Engine (schools_0..3.jpg & media_15..21):
    Cross-examines citations across any combination of Schools of Thought (direct members or full `+N sub`
    descendant cones), individual Thinkers, Venues, and Topics — computing Distribution, Balance %,
    Composite Relevance, MinW, Think. (distinct thinkers cited), Wrks (distinct works cited),
    side-by-side Thinker → Cited Works attribution cards, and Coverage Matrix cells!
    """
    entities: List[Dict[str, Any]] = []
    entity_member_thinkers: Dict[str, Set[int]] = {}
    entity_topic_tags: Dict[str, str] = {}
    entity_venues: Dict[str, str] = {}

    thinker_name_map = {
        int(r["id"]): r["name"]
        for r in conn.execute("SELECT id, name FROM thinkers").fetchall()
    }
    thinker_works_map = {
        int(r["id"]): int(r["works_harvested"] or 0)
        for r in conn.execute("SELECT id, works_harvested FROM thinkers").fetchall()
    }

    cone_set = {int(x) for x in (school_cone_ids or [])}
    seen_school_ids: Set[int] = set()

    # 1. Schools (direct members OR full `+N sub` descendant cone)
    all_req_schools: List[Tuple[int, bool]] = []
    for sid in (school_cone_ids or []):
        if int(sid) not in seen_school_ids:
            seen_school_ids.add(int(sid))
            all_req_schools.append((int(sid), True))
    for sid in (school_ids or []):
        if int(sid) not in seen_school_ids:
            seen_school_ids.add(int(sid))
            # If an umbrella school has 0 direct members, automatically resolve its descendant cone
            dir_tids, _ = _resolve_school_thinkers(conn, int(sid), include_subschools=False)
            auto_cone = (int(sid) in cone_set) or (len(dir_tids) == 0)
            all_req_schools.append((int(sid), auto_cone))

    for sid, use_cone in all_req_schools:
        row = conn.execute("SELECT id, name, color FROM schools WHERE id = ?", (sid,)).fetchone()
        if not row:
            continue
        m_ids, _ = _resolve_school_thinkers(conn, sid, include_subschools=use_cone)
        sub_cnt = max(0, len(_resolve_school_cone_ids(conn, sid, True)) - 1)
        key = f"s:{sid}{':cone' if use_cone else ''}"
        color = row["color"] or ENTITY_PALETTE[len(entities) % len(ENTITY_PALETTE)]
        total_school_works = sum(thinker_works_map.get(tid, 0) for tid in m_ids)
        entities.append(
            {
                "key": key,
                "kind": "school",
                "id": int(row["id"]),
                "name": row["name"],
                "include_subschools": use_cone,
                "subschools_count": sub_cnt,
                "thinkers_count": len(m_ids),
                "works_count": total_school_works or len(m_ids),
                "bridging_thinkers_cited": 0,
                "color": color,
            }
        )
        entity_member_thinkers[key] = m_ids

    # 2. Individual Thinkers
    for tid in entity_ids:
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
                "include_subschools": False,
                "subschools_count": 0,
                "thinkers_count": 1,
                "works_count": int(row["works_harvested"] or 0),
                "bridging_thinkers_cited": 0,
                "color": color,
            }
        )
        entity_member_thinkers[key] = {int(tid)}

    # 3. Optional Venues / Topics as cross-entities
    for vn in (venues or []):
        vclean = vn.strip()
        if not vclean:
            continue
        key = f"v:{vclean.lower()}"
        w_cnt = conn.execute("SELECT COUNT(*) AS c FROM works WHERE LOWER(venue) = LOWER(?)", (vclean,)).fetchone()["c"]
        entities.append(
            {
                "key": key,
                "kind": "venue",
                "id": 0,
                "name": vclean,
                "include_subschools": False,
                "subschools_count": 0,
                "thinkers_count": 0,
                "works_count": int(w_cnt),
                "bridging_thinkers_cited": 0,
                "color": ENTITY_PALETTE[len(entities) % len(ENTITY_PALETTE)],
            }
        )
        entity_venues[key] = vclean.lower()

    for tg in (topic_tags or []):
        tclean = tg.strip()
        if not tclean:
            continue
        key = f"tag:{tclean.lower()}"
        entities.append(
            {
                "key": key,
                "kind": "topic",
                "id": 0,
                "name": tclean,
                "include_subschools": False,
                "subschools_count": 0,
                "thinkers_count": 0,
                "works_count": 0,
                "bridging_thinkers_cited": 0,
                "color": ENTITY_PALETTE[len(entities) % len(ENTITY_PALETTE)],
            }
        )
        entity_topic_tags[key] = tclean.lower()

    if not entities:
        return {"entities": [], "total_bridging": 0, "breadth_distribution": [], "papers": [], "coverage_matrix": []}

    all_target_thinkers: Set[int] = set().union(*entity_member_thinkers.values()) if entity_member_thinkers else set()
    authored_map: Dict[int, Set[int]] = defaultdict(set)
    if all_target_thinkers:
        ph_t = ",".join("?" for _ in all_target_thinkers)
        for r in conn.execute(
            f"SELECT work_id, thinker_id FROM work_authors WHERE thinker_id IN ({ph_t})",
            list(all_target_thinkers),
        ).fetchall():
            authored_map[int(r["work_id"])].add(int(r["thinker_id"]))

    work_meta_lookup: Dict[int, Dict[str, Any]] = {
        int(r["id"]): {"venue": (r["venue"] or "").lower(), "tags": [str(x).lower() for x in json_loads(r["tags_json"], [])]}
        for r in conn.execute("SELECT id, venue, tags_json FROM works").fetchall()
    }

    all_events = conn.execute(
        """SELECT ce.citing_work_id, ce.cited_work_id, ce.cited_thinker_id, ce.cited_title,
                  ce.cited_year, ce.cited_author_name, ce.stance, ce.engagement_depth
           FROM citation_events ce"""
    ).fetchall()

    # paper_id -> entity_key -> {works: {...}, thinkers: {tid_or_name: {id, name, works: {...}}}}
    paper_entity_works: Dict[int, Dict[str, Dict[str, Dict[str, Any]]]] = defaultdict(lambda: defaultdict(dict))
    paper_entity_thinkers: Dict[int, Dict[str, Dict[str, Dict[str, Any]]]] = defaultdict(lambda: defaultdict(dict))

    for ev in all_events:
        cwid = int(ev["citing_work_id"])
        cited_wid = int(ev["cited_work_id"]) if ev["cited_work_id"] is not None else None
        matched_tids: Set[int] = set()
        if ev["cited_thinker_id"] and int(ev["cited_thinker_id"]) in all_target_thinkers:
            matched_tids.add(int(ev["cited_thinker_id"]))
        if cited_wid and cited_wid in authored_map:
            matched_tids.update(authored_map[cited_wid])

        cited_meta = work_meta_lookup.get(cited_wid, {"venue": "", "tags": []}) if cited_wid else {"venue": "", "tags": []}
        work_label_key = f"{cited_wid or ev['cited_title']}:{ev['cited_year']}"

        for ent in entities:
            ekey = ent["key"]
            hit_tids: Set[int] = set()
            matched = False
            if ekey in entity_member_thinkers:
                hit_tids = matched_tids & entity_member_thinkers[ekey]
                matched = bool(hit_tids)
            elif ekey in entity_venues:
                matched = cited_meta["venue"] == entity_venues[ekey]
            elif ekey in entity_topic_tags:
                matched = entity_topic_tags[ekey] in cited_meta["tags"]

            if not matched:
                continue

            if work_label_key not in paper_entity_works[cwid][ekey]:
                paper_entity_works[cwid][ekey][work_label_key] = {
                    "work_id": cited_wid,
                    "title": ev["cited_title"],
                    "year": ev["cited_year"],
                    "author": ev["cited_author_name"],
                    "stance": ev["stance"],
                    "depth": ev["engagement_depth"],
                    "events": 0,
                }
            paper_entity_works[cwid][ekey][work_label_key]["events"] += 1

            # Record nested Thinker -> Cited Works attribution (exact schools_0.jpg expanded drawer!)
            attrib_targets: List[Tuple[str, Optional[int], str]] = []
            if hit_tids:
                for htid in hit_tids:
                    attrib_targets.append((f"id:{htid}", htid, thinker_name_map.get(htid, ev["cited_author_name"])))
            else:
                aname = ev["cited_author_name"] or "Unknown"
                attrib_targets.append((f"name:{aname.lower()}", None, aname))

            for tkey, htid, tname in attrib_targets:
                if tkey not in paper_entity_thinkers[cwid][ekey]:
                    paper_entity_thinkers[cwid][ekey][tkey] = {
                        "id": htid,
                        "name": tname,
                        "events": 0,
                        "works": {},
                    }
                trec = paper_entity_thinkers[cwid][ekey][tkey]
                trec["events"] += 1
                if work_label_key not in trec["works"]:
                    trec["works"][work_label_key] = {
                        "work_id": cited_wid,
                        "title": ev["cited_title"],
                        "year": ev["cited_year"],
                        "author": ev["cited_author_name"],
                        "events": 0,
                    }
                trec["works"][work_label_key]["events"] += 1

    # Build candidate paper rows
    n_entities = len(entities)
    effective_min = n_entities if mode == "strict" else max(1, min(min_entities, n_entities))
    q_low = (query or "").strip().lower()

    breadth_counter: Counter[int] = Counter()
    entity_bridging_thinkers: Dict[str, Set[str]] = defaultdict(set)
    papers_out: List[Dict[str, Any]] = []
    in_db_count = 0
    external_count = 0

    for paper_id, ent_dict in paper_entity_works.items():
        counts_per_entity: List[int] = []
        events_per_entity: List[int] = []
        breakdown: Dict[str, Dict[str, Any]] = {}
        entities_hit = 0
        paper_distinct_thinkers: Set[str] = set()
        paper_distinct_works: Set[str] = set()

        for ent in entities:
            ek = ent["key"]
            w_dict = ent_dict.get(ek, {})
            t_dict = paper_entity_thinkers.get(paper_id, {}).get(ek, {})
            w_cnt = len(w_dict)
            e_cnt = sum(x["events"] for x in w_dict.values())
            counts_per_entity.append(w_cnt)
            events_per_entity.append(e_cnt)
            if w_cnt > 0:
                entities_hit += 1
            paper_distinct_works.update(w_dict.keys())
            paper_distinct_thinkers.update(t_dict.keys())

            nested_thinkers = []
            for trec in sorted(t_dict.values(), key=lambda x: (-len(x["works"]), -x["events"], x["name"])):
                nested_thinkers.append(
                    {
                        "id": trec["id"],
                        "name": trec["name"],
                        "events": trec["events"],
                        "works": sorted(trec["works"].values(), key=lambda x: (-x["events"], x["year"])),
                    }
                )
            breakdown[ek] = {
                "entity_name": ent["name"],
                "kind": ent["kind"],
                "include_subschools": ent["include_subschools"],
                "color": ent["color"],
                "thinkers_count": len(nested_thinkers),
                "works_count": w_cnt,
                "events_count": e_cnt,
                "thinkers": nested_thinkers,
                "works": sorted(w_dict.values(), key=lambda x: (-x["events"], x["year"])),
            }

        if entities_hit < effective_min:
            continue

        w_row = conn.execute("SELECT * FROM works WHERE id = ?", (paper_id,)).fetchone()
        if not w_row:
            continue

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
        for ent in entities:
            ek = ent["key"]
            for tk in paper_entity_thinkers.get(paper_id, {}).get(ek, {}).keys():
                entity_bridging_thinkers[ek].add(tk)

        total_works = sum(counts_per_entity)
        distinct_works_total = len(paper_distinct_works)
        distinct_thinkers_total = len(paper_distinct_thinkers)
        total_events = sum(events_per_entity)
        nonzero_counts = [c for c in counts_per_entity if c > 0]
        min_w = min(counts_per_entity) if entities_hit == n_entities else (min(nonzero_counts) if nonzero_counts else 0)
        max_c = max(nonzero_counts) if nonzero_counts else 1

        # Exact Morozov-style Balance % (100% when all hit entities are cited equally!)
        if total_works > 0 and n_entities > 1:
            probs = [c / total_works for c in counts_per_entity if c > 0]
            entropy = -sum(p * math.log(p) for p in probs)
            norm_entropy = entropy / math.log(n_entities)
            min_max_ratio = (min(counts_per_entity) / max_c) if max_c > 0 else 0.0
            balance_pct = int(round((0.55 * min_max_ratio + 0.45 * norm_entropy * (entities_hit / n_entities)) * 100))
        else:
            balance_pct = 100 if entities_hit == n_entities else 0

        # Composite Relevance score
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
                "thinkers_hit": distinct_thinkers_total,
                "works_hit": distinct_works_total,
                "total_works": total_works,
                "total_events": total_events,
                "balance_pct": balance_pct,
                "relevance": relevance,
                "distribution": counts_per_entity,
                "events_distribution": events_per_entity,
                "breakdown": breakdown,
            }
        )

    for ent in entities:
        ent["bridging_thinkers_cited"] = len(entity_bridging_thinkers.get(ent["key"], set()))

    # Sort papers
    if sort_by == "balance":
        papers_out.sort(key=lambda x: (x["entities_hit"], x["balance_pct"], x["min_works"], x["thinkers_hit"], x["total_works"]), reverse=True)
    elif sort_by == "min_works":
        papers_out.sort(key=lambda x: (x["entities_hit"], x["min_works"], x["thinkers_hit"], x["total_works"]), reverse=True)
    elif sort_by == "thinkers_hit":
        papers_out.sort(key=lambda x: (x["entities_hit"], x["thinkers_hit"], x["works_hit"], x["balance_pct"]), reverse=True)
    elif sort_by == "total_works":
        papers_out.sort(key=lambda x: (x["entities_hit"], x["works_hit"], x["total_works"], x["total_events"]), reverse=True)
    elif sort_by == "citations":
        papers_out.sort(key=lambda x: (x["citation_count"], x["entities_hit"]), reverse=True)
    elif sort_by == "year":
        papers_out.sort(key=lambda x: (x["year"], x["entities_hit"], x["relevance"]), reverse=True)
    else:  # relevance
        papers_out.sort(key=lambda x: (x["entities_hit"], x["relevance"], x["thinkers_hit"], x["total_works"]), reverse=True)

    breadth_dist = []
    for k in range(n_entities, max(1, effective_min) - 1, -1):
        breadth_dist.append({"hit": k, "total": n_entities, "count": breadth_counter.get(k, 0)})

    # Build top thinker-level Coverage Matrix columns per selected entity (for Coverage Matrix tab)
    thinker_freq_by_ent: Dict[str, Counter[str]] = defaultdict(Counter)
    for p in papers_out[:40]:
        for ent in entities:
            ek = ent["key"]
            for t in p["breakdown"].get(ek, {}).get("thinkers", []):
                thinker_freq_by_ent[ek][t["name"]] += len(t["works"])

    coverage_columns: List[Dict[str, Any]] = []
    for ent in entities:
        ek = ent["key"]
        for tname, total_hits in thinker_freq_by_ent[ek].most_common(6):
            coverage_columns.append(
                {
                    "entity_key": ek,
                    "entity_name": ent["name"],
                    "color": ent["color"],
                    "thinker_name": tname,
                    "hits": total_hits,
                }
            )

    return {
        "entities": entities,
        "total_bridging": len(papers_out),
        "in_db_count": in_db_count,
        "external_count": external_count,
        "breadth_distribution": breadth_dist,
        "papers": papers_out,
        "coverage_columns": coverage_columns,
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
