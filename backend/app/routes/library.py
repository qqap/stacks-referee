import json
import re
import sqlite3
from collections import Counter
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query

from app.db import db_session, json_loads
from app.models import BundleCreate, BundleItemAdd
from app.services.citation_engine import get_citation_universe
from app.services.ingestor import slugify

router = APIRouter(prefix="/api", tags=["library"])


@router.get("/bootstrap")
def bootstrap() -> Dict[str, Any]:
    with db_session() as conn:
        thinkers = [
            {
                **dict(r),
                "tags": json_loads(r["tags_json"], []),
                "watching": bool(r["watching"]),
                "verified_ok": bool(r["verified_ok"]),
            }
            for r in conn.execute(
                """SELECT t.*,
                          (SELECT COUNT(DISTINCT wa.work_id) FROM work_authors wa WHERE wa.thinker_id = t.id) AS local_works_count,
                          (SELECT COUNT(*) FROM citation_events ce WHERE ce.cited_thinker_id = t.id) AS incoming_events_count,
                          (SELECT COUNT(*) FROM citation_events ce
                           JOIN work_authors wa ON wa.work_id = ce.citing_work_id
                           WHERE wa.thinker_id = t.id) AS outgoing_events_count
                   FROM thinkers t
                   ORDER BY outgoing_events_count DESC, incoming_events_count DESC, t.name ASC"""
            ).fetchall()
        ]
        schools = [
            {
                **dict(r),
                "members_count": conn.execute("SELECT COUNT(*) AS c FROM school_members WHERE school_id = ?", (r["id"],)).fetchone()["c"],
            }
            for r in conn.execute("SELECT * FROM schools ORDER BY id ASC").fetchall()
        ]
        bundles = _list_bundles_internal(conn)
        saved_views = [
            {**dict(r), "query": json_loads(r["query_json"], {})}
            for r in conn.execute("SELECT * FROM saved_views ORDER BY id ASC").fetchall()
        ]
        drafts = [dict(r) for r in conn.execute("SELECT id, title, target_venue, track, updated_at FROM iclr_drafts ORDER BY id ASC").fetchall()]
        counts = {
            "works_total": conn.execute("SELECT COUNT(*) AS c FROM works").fetchone()["c"],
            "works_held": conn.execute("SELECT COUNT(*) AS c FROM works WHERE held = 1").fetchone()["c"],
            "citation_events": conn.execute("SELECT COUNT(*) AS c FROM citation_events").fetchone()["c"],
            "thinkers": len(thinkers),
            "hypotheses_total": conn.execute("SELECT COUNT(*) AS c FROM hypotheses").fetchone()["c"],
            "hypotheses_killed": conn.execute("SELECT COUNT(*) AS c FROM hypotheses WHERE status = 'killed'").fetchone()["c"],
            "bundles": len(bundles),
            "memos": conn.execute("SELECT COUNT(*) AS c FROM memos_essays").fetchone()["c"],
        }
        return {
            "counts": counts,
            "thinkers": thinkers,
            "schools": schools,
            "bundles": bundles,
            "saved_views": saved_views,
            "drafts": drafts,
        }


def _list_bundles_internal(conn: sqlite3.Connection) -> List[Dict[str, Any]]:
    bundles = conn.execute("SELECT * FROM bundles ORDER BY id ASC").fetchall()
    out = []
    for b in bundles:
        items_rows = conn.execute(
            """SELECT bi.*, w.bib_key, w.title, w.year, w.venue, w.venue_tier, w.held, w.citation_count,
                      COALESCE((SELECT GROUP_CONCAT(wa.author_name, ', ') FROM work_authors wa WHERE wa.work_id = w.id), '') AS authors
               FROM bundle_items bi
               JOIN works w ON w.id = bi.work_id
               WHERE bi.bundle_id = ?
               ORDER BY bi.section_order ASC, bi.item_order ASC""",
            (b["id"],),
        ).fetchall()
        groups: Dict[str, List[Dict[str, Any]]] = {}
        for it in items_rows:
            g = it["section_group"] or "1. Core Papers"
            groups.setdefault(g, []).append(
                {
                    "id": it["id"],
                    "work_id": it["work_id"],
                    "bib_key": it["bib_key"],
                    "title": it["title"],
                    "authors": it["authors"],
                    "year": it["year"],
                    "venue": it["venue"],
                    "venue_tier": it["venue_tier"],
                    "held": bool(it["held"]),
                    "citation_count": it["citation_count"],
                    "note": it["note"],
                }
            )
        out.append(
            {
                "id": b["id"],
                "name": b["name"],
                "slug": b["slug"],
                "color": b["color"],
                "description": b["description"],
                "stale": bool(b["stale"]),
                "wanted": json_loads(b["wanted_json"], []),
                "updated_at": b["updated_at"],
                "items_count": len(items_rows),
                "groups": [{"name": k, "items": v} for k, v in groups.items()],
            }
        )
    return out


@router.get("/works")
def search_works(
    q: str = "",
    look_in: str = "full_text",  # full_text | metadata | authors
    kind: str = "all",  # all | primary | analysis | review | press
    author: str = "",
    exclude_author: str = "",
    venue: str = "",
    venue_tier: str = "",
    work_type: str = "",
    tag: str = "",
    year_from: Optional[int] = None,
    year_to: Optional[int] = None,
    held_only: bool = False,
    hide_bundled: bool = False,
    sort_by: str = "usual",  # usual | year_desc | year_asc | citations | added
) -> Dict[str, Any]:
    with db_session() as conn:
        all_rows = conn.execute(
            """SELECT w.*,
                      (SELECT COUNT(*) FROM citation_events ce WHERE ce.citing_work_id = w.id) AS out_events,
                      (SELECT COUNT(*) FROM citation_events ce WHERE ce.cited_work_id = w.id) AS in_events,
                      (SELECT COUNT(DISTINCT bi.bundle_id) FROM bundle_items bi WHERE bi.work_id = w.id) AS bundle_count
               FROM works w"""
        ).fetchall()

        authors_by_work: Dict[int, List[Dict[str, Any]]] = {}
        for r in conn.execute("SELECT work_id, thinker_id, author_name FROM work_authors ORDER BY author_order ASC").fetchall():
            authors_by_work.setdefault(int(r["work_id"]), []).append(
                {"thinker_id": r["thinker_id"], "name": r["author_name"]}
            )

        # Optional FTS5 pre-filter when query is supplied
        fts_matched_ids = None
        q_clean = (q or "").strip()
        if q_clean:
            fts_terms = [re.sub(r"[^a-zA-Z0-9]", "", t) for t in q_clean.split() if len(re.sub(r"[^a-zA-Z0-9]", "", t)) >= 2]
            if fts_terms:
                fts_q = " OR ".join(f'"{t}"' for t in fts_terms[:6])
                try:
                    fts_matched_ids = set(
                        int(r["work_id"])
                        for r in conn.execute("SELECT work_id FROM works_fts WHERE works_fts MATCH ?", (fts_q,)).fetchall()
                    )
                except Exception:
                    fts_matched_ids = None

        # Facets across base set & filtered results
        author_facet = Counter()
        year_facet = Counter()
        venue_facet = Counter()
        type_facet = Counter()
        tag_facet = Counter()
        kind_counts = Counter()

        items = []
        q_low = q_clean.lower()
        auth_low = (author or "").strip().lower()
        ex_auth_low = (exclude_author or "").strip().lower()
        ven_low = (venue or "").strip().lower()
        tag_low = (tag or "").strip().lower()

        for w in all_rows:
            wid = int(w["id"])
            w_auths = authors_by_work.get(wid, [])
            auth_names = [a["name"] for a in w_auths]
            auth_str = ", ".join(auth_names)
            tags = json_loads(w["tags_json"], [])

            # Collect global facets before narrow filters for rich sidebar counts
            for a in auth_names:
                author_facet[a] += 1
            year_facet[int(w["year"])] += 1
            if w["venue"]:
                venue_facet[w["venue"]] += 1
            type_facet[w["work_type"]] += 1
            for tg in tags:
                tag_facet[tg] += 1
            kind_counts[w["kind"]] += 1

            # Apply filters
            if kind != "all" and w["kind"] != kind:
                continue
            if held_only and not w["held"]:
                continue
            if hide_bundled and int(w["bundle_count"]) > 0:
                continue
            if year_from and int(w["year"]) < year_from:
                continue
            if year_to and int(w["year"]) > year_to:
                continue
            if venue_tier and w["venue_tier"] != venue_tier:
                continue
            if work_type and w["work_type"] != work_type:
                continue
            if auth_low and auth_low not in auth_str.lower():
                continue
            if ex_auth_low and ex_auth_low in auth_str.lower():
                continue
            if ven_low and ven_low not in (w["venue"] or "").lower():
                continue
            if tag_low and not any(tag_low in tg.lower() for tg in tags):
                continue
            if q_low:
                if look_in == "authors":
                    if q_low not in auth_str.lower():
                        continue
                elif look_in == "metadata":
                    if q_low not in f"{w['title']} {auth_str} {w['venue']} {w['bib_key']} {' '.join(tags)}".lower():
                        continue
                else:
                    in_sub = q_low in f"{w['title']} {auth_str} {w['venue']} {w['abstract']} {w['full_text']} {' '.join(tags)}".lower()
                    in_fts = (fts_matched_ids is not None and wid in fts_matched_ids)
                    if not (in_sub or in_fts):
                        continue

            items.append(
                {
                    "id": wid,
                    "bib_key": w["bib_key"],
                    "title": w["title"],
                    "year": w["year"],
                    "venue": w["venue"],
                    "venue_tier": w["venue_tier"],
                    "work_type": w["work_type"],
                    "kind": w["kind"],
                    "arxiv_id": w["arxiv_id"],
                    "url": w["url"],
                    "held": bool(w["held"]),
                    "read_status": w["read_status"],
                    "opened_count": w["opened_count"],
                    "starred": bool(w["starred"]),
                    "citation_count": w["citation_count"],
                    "out_events": w["out_events"],
                    "in_events": w["in_events"],
                    "bundle_count": w["bundle_count"],
                    "verification_status": w["verification_status"],
                    "declared_ref_count": w["declared_ref_count"],
                    "extracted_ref_count": w["extracted_ref_count"],
                    "added_at": w["added_at"],
                    "authors": w_auths,
                    "authors_display": ", ".join(auth_names[:3]) + (" et al." if len(auth_names) > 3 else ""),
                    "tags": tags,
                    "tldr": w["tldr"],
                }
            )

        if sort_by == "year_desc":
            items.sort(key=lambda x: (x["year"], x["citation_count"]), reverse=True)
        elif sort_by == "year_asc":
            items.sort(key=lambda x: (x["year"], -x["citation_count"]))
        elif sort_by == "citations":
            items.sort(key=lambda x: x["citation_count"], reverse=True)
        elif sort_by == "added":
            items.sort(key=lambda x: (x["added_at"], x["id"]), reverse=True)
        else:  # usual first (starred, opened_count, held, citations)
            items.sort(key=lambda x: (x["starred"], x["opened_count"], x["held"], x["citation_count"]), reverse=True)

        years_sorted = sorted(year_facet.items())
        return {
            "total": len(items),
            "kind_counts": dict(kind_counts),
            "items": items,
            "facets": {
                "authors": [{"name": k, "count": v} for k, v in author_facet.most_common(18)],
                "years": [{"year": y, "count": c} for y, c in years_sorted],
                "venues": [{"name": k, "count": v} for k, v in venue_facet.most_common(15)],
                "types": [{"name": k, "count": v} for k, v in type_facet.most_common(10)],
                "tags": [{"name": k, "count": v} for k, v in tag_facet.most_common(18)],
            },
        }


@router.get("/works/{work_id}")
def get_work_detail(work_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        w = conn.execute("SELECT * FROM works WHERE id = ?", (work_id,)).fetchone()
        if not w:
            raise HTTPException(status_code=404, detail="Work not found")
        conn.execute("UPDATE works SET opened_count = opened_count + 1 WHERE id = ?", (work_id,))
        auths = [dict(r) for r in conn.execute("SELECT thinker_id, author_name, role FROM work_authors WHERE work_id = ? ORDER BY author_order", (work_id,)).fetchall()]
        outgoing = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM citation_events WHERE citing_work_id = ? ORDER BY page_num ASC, id ASC",
                (work_id,),
            ).fetchall()
        ]
        incoming = [
            dict(r)
            for r in conn.execute(
                """SELECT ce.*, cw.title AS citing_title, cw.year AS citing_year, cw.venue AS citing_venue, cw.bib_key AS citing_bib_key
                   FROM citation_events ce
                   JOIN works cw ON cw.id = ce.citing_work_id
                   WHERE ce.cited_work_id = ?
                   ORDER BY cw.year DESC""",
                (work_id,),
            ).fetchall()
        ]
        return {
            "work": {
                **dict(w),
                "held": bool(w["held"]),
                "starred": bool(w["starred"]),
                "sections": json_loads(w["sections_json"], []),
                "tags": json_loads(w["tags_json"], []),
            },
            "authors": auths,
            "outgoing_citations": outgoing,
            "incoming_citations": incoming,
        }


@router.post("/works/{work_id}/star")
def toggle_star(work_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        w = conn.execute("SELECT starred FROM works WHERE id = ?", (work_id,)).fetchone()
        if not w:
            raise HTTPException(status_code=404, detail="Work not found")
        new_val = 0 if w["starred"] else 1
        conn.execute("UPDATE works SET starred = ? WHERE id = ?", (new_val, work_id))
        return {"work_id": work_id, "starred": bool(new_val)}


@router.get("/thinkers/{thinker_id}/profile")
def get_thinker_profile(thinker_id: int) -> Dict[str, Any]:
    """Full Morozov Thinker Profile (media_1.jpg & media_2.jpg)."""
    with db_session() as conn:
        t = conn.execute("SELECT * FROM thinkers WHERE id = ?", (thinker_id,)).fetchone()
        if not t:
            raise HTTPException(status_code=404, detail="Thinker not found")

        authored = conn.execute(
            """SELECT w.* FROM works w JOIN work_authors wa ON wa.work_id = w.id
               WHERE wa.thinker_id = ? ORDER BY w.year DESC, w.citation_count DESC""",
            (thinker_id,),
        ).fetchall()
        authored_ids = [int(w["id"]) for w in authored]

        # Co-authors
        coauthors = []
        if authored_ids:
            ph = ",".join("?" for _ in authored_ids)
            coauthors = [
                dict(r)
                for r in conn.execute(
                    f"""SELECT wa.author_name AS name, wa.thinker_id, COUNT(DISTINCT wa.work_id) AS count
                        FROM work_authors wa
                        WHERE wa.work_id IN ({ph}) AND (wa.thinker_id IS NULL OR wa.thinker_id != ?)
                        GROUP BY wa.author_name
                        ORDER BY count DESC, wa.author_name ASC LIMIT 24""",
                    authored_ids + [thinker_id],
                ).fetchall()
            ]

        # Epistemic relations (Defines / Criticizes / Builds on / Answers)
        ep_rows = conn.execute("SELECT * FROM epistemic_relations WHERE thinker_id = ? ORDER BY count DESC", (thinker_id,)).fetchall()
        epistemic: Dict[str, List[Dict[str, Any]]] = {"defines": [], "criticizes": [], "builds_on": [], "answers": []}
        for r in ep_rows:
            epistemic.setdefault(r["relation_type"], []).append(
                {
                    "id": r["id"],
                    "label": r["target_label"],
                    "target_thinker_id": r["target_thinker_id"],
                    "count": r["count"],
                    "work_ids": json_loads(r["work_ids_json"], []),
                }
            )

        # Debates, Position Shifts, Objections, Our Research Delta
        deb_rows = conn.execute("SELECT * FROM debates_positions WHERE thinker_id = ? ORDER BY id ASC", (thinker_id,)).fetchall()
        debates = []
        position_shifts = []
        objections = []
        our_delta = None
        for r in deb_rows:
            item = {
                **dict(r),
                "years": json_loads(r["years_json"], []),
                "supporting_work_ids": json_loads(r["supporting_work_ids_json"], []),
                "refuting_work_ids": json_loads(r["refuting_work_ids_json"], []),
            }
            if r["category"] == "position_shift":
                position_shifts.append(item)
            elif r["category"] == "objection":
                objections.append(item)
            elif r["category"] == "our_delta":
                our_delta = item
            else:
                debates.append(item)

        # Universe summary for the CITES section
        uni = get_citation_universe(conn, thinker_id, top_n=15)

        # Recommended shared-universe peers (other thinkers who have outgoing events)
        peers = [
            dict(r)
            for r in conn.execute(
                """SELECT t.id, t.name, COUNT(ce.id) AS out_cnt
                   FROM thinkers t
                   JOIN work_authors wa ON wa.thinker_id = t.id
                   JOIN citation_events ce ON ce.citing_work_id = wa.work_id
                   WHERE t.id != ?
                   GROUP BY t.id
                   HAVING out_cnt > 0
                   ORDER BY out_cnt DESC LIMIT 8""",
                (thinker_id,),
            ).fetchall()
        ]

        # Cited-back summary for top 4 most-cited persons
        cited_back_checks = []
        for node in uni["nodes"][:4]:
            tid = node.get("thinker_id")
            if not tid:
                continue
            tgt_wids = [int(r["work_id"]) for r in conn.execute("SELECT DISTINCT work_id FROM work_authors WHERE thinker_id = ?", (tid,)).fetchall()]
            cb_ev = 0
            if tgt_wids:
                ph2 = ",".join("?" for _ in tgt_wids)
                cb_ev = conn.execute(
                    f"SELECT COUNT(*) AS c FROM citation_events WHERE citing_work_id IN ({ph2}) AND cited_thinker_id = ?",
                    tgt_wids + [thinker_id],
                ).fetchone()["c"]
            cited_back_checks.append(
                {
                    "thinker_id": tid,
                    "name": node["name"],
                    "held_works": len(tgt_wids),
                    "cites_back_events": int(cb_ev),
                }
            )

        return {
            "thinker": {
                **dict(t),
                "tags": json_loads(t["tags_json"], []),
                "watching": bool(t["watching"]),
                "verified_ok": bool(t["verified_ok"]),
            },
            "holdings": {
                "records": len(authored),
                "held": sum(1 for w in authored if w["held"]),
                "last_audited_at": t["last_audited_at"],
            },
            "coauthors": coauthors,
            "epistemic": epistemic,
            "our_delta": our_delta,
            "debates": debates,
            "position_shifts": position_shifts,
            "objections": objections,
            "cites_summary": {
                "summary": uni["summary"],
                "essay": uni["essay"],
                "memos": uni["memos"],
                "most_cited_persons": uni["nodes"][:12],
                "most_cited_works": uni["works"][:10],
                "cited_back": cited_back_checks,
                "shared_peers": peers,
            },
        }


@router.get("/bundles")
def list_bundles() -> List[Dict[str, Any]]:
    with db_session() as conn:
        return _list_bundles_internal(conn)


@router.post("/bundles")
def create_bundle(req: BundleCreate) -> Dict[str, Any]:
    with db_session() as conn:
        slug = slugify(req.name)
        if conn.execute("SELECT 1 FROM bundles WHERE slug = ?", (slug,)).fetchone():
            slug = f"{slug}-{datetime.now().strftime('%H%M%S')}"
        cur = conn.execute(
            "INSERT INTO bundles (name, slug, color, description, stale, wanted_json, updated_at) VALUES (?, ?, ?, ?, 0, '[]', ?)",
            (req.name, slug, req.color, req.description, datetime.now().strftime("%Y-%m-%d")),
        )
        bid = int(cur.lastrowid)
        for idx, wid in enumerate(req.work_ids, start=1):
            conn.execute(
                "INSERT INTO bundle_items (bundle_id, work_id, section_group, section_order, item_order, note) VALUES (?, ?, '1. Core Papers', 1, ?, '')",
                (bid, wid, idx),
            )
        return next(b for b in _list_bundles_internal(conn) if b["id"] == bid)


@router.post("/bundles/{bundle_id}/items")
def add_bundle_item(bundle_id: int, req: BundleItemAdd) -> Dict[str, Any]:
    with db_session() as conn:
        if not conn.execute("SELECT 1 FROM bundles WHERE id = ?", (bundle_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Bundle not found")
        exists = conn.execute(
            "SELECT id FROM bundle_items WHERE bundle_id = ? AND work_id = ?",
            (bundle_id, req.work_id),
        ).fetchone()
        if not exists:
            max_ord = conn.execute("SELECT COALESCE(MAX(item_order), 0) AS m FROM bundle_items WHERE bundle_id = ?", (bundle_id,)).fetchone()["m"]
            conn.execute(
                "INSERT INTO bundle_items (bundle_id, work_id, section_group, section_order, item_order, note) VALUES (?, ?, ?, 5, ?, ?)",
                (bundle_id, req.work_id, req.section_group, int(max_ord) + 1, req.note),
            )
            conn.execute("UPDATE bundles SET updated_at = ? WHERE id = ?", (datetime.now().strftime("%Y-%m-%d"), bundle_id))
        return next(b for b in _list_bundles_internal(conn) if b["id"] == bundle_id)


@router.delete("/bundles/{bundle_id}/items/{item_id}")
def remove_bundle_item(bundle_id: int, item_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        conn.execute("DELETE FROM bundle_items WHERE id = ? AND bundle_id = ?", (item_id, bundle_id))
        return next(b for b in _list_bundles_internal(conn) if b["id"] == bundle_id)


@router.get("/bundles/{bundle_id}/export")
def export_bundle(bundle_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        bundles = _list_bundles_internal(conn)
        b = next((x for x in bundles if x["id"] == bundle_id), None)
        if not b:
            raise HTTPException(status_code=404, detail="Bundle not found")
        md_lines = [f"# Bundle: {b['name']}", f"*{b['description']}*\n"]
        bib_lines = []
        for g in b["groups"]:
            md_lines.append(f"## {g['name']}")
            for it in g["items"]:
                md_lines.append(f"- **{it['title']}** ({it['year']}, {it['venue']}) [`\\cite{{{it['bib_key']}}}`] — {it['authors']}. {it['note']}")
                bib_lines.append(
                    f"@inproceedings{{{it['bib_key']},\n  title = {{{{{it['title']}}}}},\n  author = {{{it['authors'].replace(', ', ' and ')}}},\n  year = {{{it['year']}}},\n  booktitle = {{{it['venue'] or 'arXiv'}}}\n}}"
                )
            md_lines.append("")
        return {
            "bundle_id": bundle_id,
            "name": b["name"],
            "markdown": "\n".join(md_lines),
            "bibtex": "\n\n".join(bib_lines),
        }
