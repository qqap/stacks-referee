import hashlib
import json
import os
import re
import sqlite3
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import quote, urlencode

import httpx
from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import FileResponse, Response

from app.db import PDF_DIR, db_session, json_loads
from app.models import BundleCreate, BundleItemAdd
from app.security import assert_allowed_academic_url, assert_allowed_pdf_url

MAX_PDF_PREVIEW_BYTES = 150 * 1024 * 1024  # 150 MiB cap for large academic/arXiv PDFs with high-res figures
from app.services.citation_engine import get_citation_universe
from app.services.ingestor import reconstruct_openalex_abstract, slugify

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


_ARXIV_ID_RE = re.compile(r"^\d{4}\.\d{4,5}(?:v\d+)?$")
_PDF_CACHE_DIR = PDF_DIR / "cache"
_PDF_CACHE_DIR.mkdir(parents=True, exist_ok=True)


def _clean_arxiv_id(raw: str) -> str:
    s = (raw or "").strip()
    m = re.search(r"(\d{4}\.\d{4,5}(?:v\d+)?)", s)
    if not m:
        return ""
    cand = m.group(1)
    return cand if _ARXIV_ID_RE.fullmatch(cand) else ""


def _safe_local_pdf(pdf_path_str: str) -> Optional[Path]:
    if not pdf_path_str:
        return None
    try:
        p = Path(pdf_path_str).resolve()
        if p.is_file() and str(p).startswith(str(PDF_DIR.resolve())):
            return p
    except Exception:
        return None
    return None


async def _fetch_openalex_single(url: str) -> Optional[Dict[str, Any]]:
    try:
        safe = assert_allowed_academic_url(url)
        mailto = os.environ.get("OPENALEX_EMAIL", "research@example.com").strip() or "research@example.com"
        async with httpx.AsyncClient(timeout=9.0, follow_redirects=False) as client:
            r = await client.get(safe, headers={"User-Agent": f"StacksReferee/1.0 (mailto:{mailto})", "Accept": "application/json"})
            if r.status_code == 200:
                return r.json()
    except Exception:
        return None
    return None


@router.get("/works/resolve-citation")
async def resolve_citation_preview(
    bib_key: str = Query(""),
    work_id: Optional[int] = Query(None),
    arxiv_id: str = Query(""),
    doi: str = Query(""),
    title: str = Query(""),
) -> Dict[str, Any]:
    """
    Resolves any inline citation (local bib_key, work_id, arXiv ID, DOI, or paper title)
    into full paper metadata + same-origin PDF preview URL for 1-click inline viewing.
    """
    clean_ax = _clean_arxiv_id(arxiv_id)
    clean_doi = re.sub(r"^https?://(?:dx\.)?doi\.org/", "", (doi or "").strip(), flags=re.I).strip()
    clean_bib = (bib_key or "").strip()
    clean_title = (title or "").strip()

    # 1. Check local SQLite corpus first
    local_work: Optional[Dict[str, Any]] = None
    local_authors: List[str] = []
    with db_session() as conn:
        row = None
        if work_id:
            row = conn.execute("SELECT * FROM works WHERE id = ?", (work_id,)).fetchone()
        if not row and clean_bib:
            row = conn.execute("SELECT * FROM works WHERE LOWER(bib_key) = LOWER(?)", (clean_bib,)).fetchone()
        if not row and clean_ax:
            row = conn.execute("SELECT * FROM works WHERE arxiv_id = ? OR arxiv_id LIKE ?", (clean_ax, f"{clean_ax}%")).fetchone()
        if not row and clean_doi:
            row = conn.execute("SELECT * FROM works WHERE LOWER(doi) = LOWER(?)", (clean_doi,)).fetchone()
        if not row and clean_title and len(clean_title) >= 8:
            row = conn.execute("SELECT * FROM works WHERE LOWER(title) LIKE LOWER(?) LIMIT 1", (f"%{clean_title[:60]}%",)).fetchone()
        if row:
            local_work = dict(row)
            local_authors = [
                a["author_name"]
                for a in conn.execute("SELECT author_name FROM work_authors WHERE work_id = ? ORDER BY author_order", (row["id"],)).fetchall()
            ]

    if local_work:
        w_ax = _clean_arxiv_id(local_work.get("arxiv_id") or "") or clean_ax
        w_doi = (local_work.get("doi") or "").strip() or clean_doi
        has_local_pdf = _safe_local_pdf(local_work.get("pdf_path") or "") is not None
        pdf_params: Dict[str, str] = {}
        if has_local_pdf:
            pdf_params["work_id"] = str(local_work["id"])
        elif w_ax:
            pdf_params["arxiv_id"] = w_ax

        ext_pdf = f"https://arxiv.org/pdf/{w_ax}.pdf" if w_ax else ""
        # If neither local PDF nor arXiv ID, probe OpenAlex OA PDF via DOI
        if not pdf_params and w_doi:
            oa = await _fetch_openalex_single(f"https://api.openalex.org/works/https://doi.org/{quote(w_doi)}")
            if oa:
                oa_pdf = ((oa.get("best_oa_location") or {}).get("pdf_url") or (oa.get("open_access") or {}).get("oa_url") or "").strip()
                if oa_pdf:
                    ext_pdf = oa_pdf
                    try:
                        assert_allowed_pdf_url(oa_pdf)
                        pdf_params["pdf_url"] = oa_pdf
                    except ValueError:
                        pass

        return {
            "found": True,
            "held": bool(local_work.get("held")),
            "work_id": int(local_work["id"]),
            "bib_key": local_work.get("bib_key") or "",
            "title": local_work.get("title") or "",
            "authors": local_authors,
            "year": int(local_work.get("year") or 0),
            "venue": local_work.get("venue") or "",
            "citation_count": int(local_work.get("citation_count") or 0),
            "abstract": local_work.get("abstract") or local_work.get("tldr") or "",
            "arxiv_id": w_ax,
            "doi": w_doi,
            "external_url": local_work.get("url") or (f"https://arxiv.org/abs/{w_ax}" if w_ax else (f"https://doi.org/{w_doi}" if w_doi else "")),
            "pdf_available": bool(pdf_params),
            "pdf_preview_url": f"/api/works/pdf-preview?{urlencode(pdf_params)}" if pdf_params else "",
            "pdf_external_url": ext_pdf,
        }

    # 2. Live resolution for arXiv ID (always has direct PDF!)
    if clean_ax:
        meta_title = f"arXiv:{clean_ax}"
        meta_authors: List[str] = []
        meta_year = int(f"20{clean_ax[:2]}") if clean_ax[:2].isdigit() else 2025
        meta_venue = "arXiv"
        meta_abstract = ""
        meta_cites = 0
        # Fast metadata lookup via OpenAlex DOI (10.48550/arxiv.XXXX.XXXXX), fallback to arXiv Atom
        oa = await _fetch_openalex_single(f"https://api.openalex.org/works/https://doi.org/10.48550/arXiv.{quote(clean_ax)}")
        if oa and oa.get("display_name"):
            meta_title = str(oa["display_name"]).strip()
            meta_year = int(oa.get("publication_year") or meta_year)
            meta_cites = int(oa.get("cited_by_count") or 0)
            meta_authors = [
                a["author"]["display_name"]
                for a in (oa.get("authorships") or [])
                if isinstance(a, dict) and isinstance(a.get("author"), dict) and a["author"].get("display_name")
            ][:8]
            meta_abstract = reconstruct_openalex_abstract(oa.get("abstract_inverted_index"))[:2000]
            src = ((oa.get("primary_location") or {}).get("source") or {}).get("display_name")
            if src:
                meta_venue = src
        else:
            try:
                safe_ax = assert_allowed_academic_url(f"https://export.arxiv.org/api/query?id_list={quote(clean_ax)}")
                async with httpx.AsyncClient(timeout=7.0, follow_redirects=False) as client:
                    ar = await client.get(safe_ax)
                    if ar.status_code == 200 and "<entry>" in ar.text:
                        entry = ar.text.split("<entry>", 1)[1]
                        tm = re.search(r"<title[^>]*>([\s\S]*?)</title>", entry, re.I)
                        sm = re.search(r"<summary[^>]*>([\s\S]*?)</summary>", entry, re.I)
                        if tm:
                            meta_title = re.sub(r"\s+", " ", tm.group(1)).strip()
                        if sm:
                            meta_abstract = re.sub(r"\s+", " ", sm.group(1)).strip()[:2000]
                        meta_authors = [re.sub(r"\s+", " ", m).strip() for m in re.findall(r"<author>\s*<name>([\s\S]*?)</name>", entry, re.I)][:8]
            except Exception:
                pass

        return {
            "found": True,
            "held": False,
            "work_id": None,
            "bib_key": "",
            "title": meta_title,
            "authors": meta_authors,
            "year": meta_year,
            "venue": meta_venue,
            "citation_count": meta_cites,
            "abstract": meta_abstract,
            "arxiv_id": clean_ax,
            "doi": f"10.48550/arXiv.{clean_ax}",
            "external_url": f"https://arxiv.org/abs/{clean_ax}",
            "pdf_available": True,
            "pdf_preview_url": f"/api/works/pdf-preview?{urlencode({'arxiv_id': clean_ax})}",
            "pdf_external_url": f"https://arxiv.org/pdf/{clean_ax}.pdf",
        }

    # 3. Live resolution via DOI or Title on OpenAlex
    oa_work: Optional[Dict[str, Any]] = None
    if clean_doi:
        oa_work = await _fetch_openalex_single(f"https://api.openalex.org/works/https://doi.org/{quote(clean_doi)}")
    if not oa_work and clean_title:
        sr = await _fetch_openalex_single(f"https://api.openalex.org/works?search={quote(clean_title[:140])}&per-page=1")
        if sr and sr.get("results"):
            oa_work = sr["results"][0]

    if oa_work and oa_work.get("display_name"):
        # Check for arXiv ID in ids/locations or open-access PDF URL
        found_ax = ""
        oa_pdf = ""
        for loc in [oa_work.get("best_oa_location"), oa_work.get("primary_location"), *(oa_work.get("locations") or [])]:
            if not isinstance(loc, dict):
                continue
            for cand_u in (loc.get("pdf_url") or "", loc.get("landing_page_url") or ""):
                if "arxiv.org" in cand_u.lower() and not found_ax:
                    found_ax = _clean_arxiv_id(cand_u)
                if loc.get("pdf_url") and not oa_pdf:
                    oa_pdf = str(loc["pdf_url"]).strip()
        if not found_ax:
            found_ax = _clean_arxiv_id(str(oa_work.get("doi") or ""))
        if not oa_pdf:
            oa_pdf = str((oa_work.get("open_access") or {}).get("oa_url") or "").strip()

        pdf_params = {}
        if found_ax:
            pdf_params["arxiv_id"] = found_ax
            oa_pdf = oa_pdf or f"https://arxiv.org/pdf/{found_ax}.pdf"
        elif oa_pdf:
            try:
                assert_allowed_pdf_url(oa_pdf)
                pdf_params["pdf_url"] = oa_pdf
            except ValueError:
                pass

        res_doi = str(oa_work.get("doi") or "").replace("https://doi.org/", "").strip() or clean_doi
        src = ((oa_work.get("primary_location") or {}).get("source") or {}).get("display_name") or "OpenAlex"
        authors = [
            a["author"]["display_name"]
            for a in (oa_work.get("authorships") or [])
            if isinstance(a, dict) and isinstance(a.get("author"), dict) and a["author"].get("display_name")
        ][:8]
        return {
            "found": True,
            "held": False,
            "work_id": None,
            "bib_key": "",
            "title": str(oa_work["display_name"]).strip(),
            "authors": authors,
            "year": int(oa_work.get("publication_year") or 0),
            "venue": src,
            "citation_count": int(oa_work.get("cited_by_count") or 0),
            "abstract": reconstruct_openalex_abstract(oa_work.get("abstract_inverted_index"))[:2200],
            "arxiv_id": found_ax,
            "doi": res_doi,
            "external_url": oa_work.get("id") or (f"https://doi.org/{res_doi}" if res_doi else ""),
            "pdf_available": bool(pdf_params),
            "pdf_preview_url": f"/api/works/pdf-preview?{urlencode(pdf_params)}" if pdf_params else "",
            "pdf_external_url": oa_pdf,
        }

    return {
        "found": False,
        "held": False,
        "title": clean_title or clean_bib or clean_doi or "Citation not found",
        "authors": [],
        "year": 0,
        "venue": "",
        "citation_count": 0,
        "abstract": "Could not resolve an open-access PDF for this citation.",
        "arxiv_id": "",
        "doi": clean_doi,
        "external_url": f"https://doi.org/{clean_doi}" if clean_doi else "",
        "pdf_available": False,
        "pdf_preview_url": "",
        "pdf_external_url": "",
    }


@router.get("/works/pdf-preview")
async def stream_pdf_preview(
    work_id: Optional[int] = Query(None),
    bib_key: str = Query(""),
    arxiv_id: str = Query(""),
    pdf_url: str = Query(""),
):
    """
    SSRF-hardened same-origin inline PDF preview endpoint.
    Streams either a local held PDF (strictly inside PDF_DIR) or a verified academic PDF
    from our strict academic host allowlist (streamed to disk cache, max 150 MiB, %PDF- checked).
    """
    # 1. Local DB held PDF or arXiv fallback
    clean_ax = _clean_arxiv_id(arxiv_id)
    if work_id or bib_key.strip():
        with db_session() as conn:
            row = (
                conn.execute("SELECT id, bib_key, pdf_path, arxiv_id FROM works WHERE id = ?", (work_id,)).fetchone()
                if work_id
                else conn.execute("SELECT id, bib_key, pdf_path, arxiv_id FROM works WHERE LOWER(bib_key) = LOWER(?)", (bib_key.strip(),)).fetchone()
            )
            if row:
                local_p = _safe_local_pdf(row["pdf_path"] or "")
                if local_p:
                    return FileResponse(
                        str(local_p),
                        media_type="application/pdf",
                        headers={"Content-Disposition": f'inline; filename="{row["bib_key"]}.pdf"'},
                    )
                if not clean_ax:
                    clean_ax = _clean_arxiv_id(row["arxiv_id"] or "")

    # 2. Verified arXiv PDF (with disk cache)
    target_url = ""
    cache_path: Optional[Path] = None
    fname = "paper.pdf"

    if clean_ax:
        target_url = f"https://arxiv.org/pdf/{clean_ax}.pdf"
        cache_path = _PDF_CACHE_DIR / f"arxiv_{clean_ax}.pdf"
        fname = f"arxiv-{clean_ax}.pdf"
    elif pdf_url.strip():
        try:
            target_url = assert_allowed_pdf_url(pdf_url.strip())
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))
        h = hashlib.sha256(target_url.encode("utf-8")).hexdigest()[:24]
        cache_path = _PDF_CACHE_DIR / f"oa_{h}.pdf"
        fname = f"paper-{h[:10]}.pdf"
    else:
        raise HTTPException(status_code=404, detail="No PDF available for this citation")

    if cache_path and cache_path.is_file() and cache_path.stat().st_size > 1000:
        return FileResponse(
            str(cache_path),
            media_type="application/pdf",
            headers={"Content-Disposition": f'inline; filename="{fname}"'},
        )

    # Stream-fetch safely to atomic temp file with size cap, redirect allowlist check, and %PDF- magic verification
    tmp_path = cache_path.with_suffix(f".{os.getpid()}.{id(cache_path)}.tmp") if cache_path else None
    try:
        timeout = httpx.Timeout(connect=12.0, read=60.0, write=15.0, pool=15.0)
        async with httpx.AsyncClient(timeout=timeout, follow_redirects=False) as client:
            cur_url = target_url
            for _ in range(5):
                assert_allowed_pdf_url(cur_url)
                async with client.stream(
                    "GET",
                    cur_url,
                    headers={"User-Agent": "StacksReferee/1.0", "Accept": "application/pdf"},
                ) as resp:
                    if resp.status_code in {301, 302, 303, 307, 308} and resp.headers.get("location"):
                        nxt = httpx.URL(cur_url).join(resp.headers["location"])
                        cur_url = str(nxt)
                        continue
                    if resp.status_code != 200:
                        raise HTTPException(status_code=502, detail=f"Could not retrieve upstream PDF (HTTP {resp.status_code})")

                    cl_hdr = resp.headers.get("content-length", "").strip()
                    if cl_hdr.isdigit() and int(cl_hdr) > MAX_PDF_PREVIEW_BYTES:
                        raise HTTPException(
                            status_code=413,
                            detail=f"Upstream PDF exceeds {MAX_PDF_PREVIEW_BYTES // (1024 * 1024)} MiB preview cap",
                        )

                    total = 0
                    header_checked = False
                    if tmp_path is not None:
                        _PDF_CACHE_DIR.mkdir(parents=True, exist_ok=True)
                        with tmp_path.open("wb") as fh:
                            async for chunk in resp.aiter_bytes(chunk_size=65536):
                                if not chunk:
                                    continue
                                if not header_checked:
                                    if not chunk.startswith(b"%PDF-"):
                                        raise HTTPException(status_code=422, detail="Upstream resource is not a valid PDF document")
                                    header_checked = True
                                total += len(chunk)
                                if total > MAX_PDF_PREVIEW_BYTES:
                                    raise HTTPException(
                                        status_code=413,
                                        detail=f"Upstream PDF exceeds {MAX_PDF_PREVIEW_BYTES // (1024 * 1024)} MiB preview cap",
                                    )
                                fh.write(chunk)
                        if not header_checked or total == 0:
                            raise HTTPException(status_code=422, detail="Upstream PDF response was empty")
                        os.replace(str(tmp_path), str(cache_path))
                        tmp_path = None
                        return FileResponse(
                            str(cache_path),
                            media_type="application/pdf",
                            headers={"Content-Disposition": f'inline; filename="{fname}"'},
                        )

                    # Fallback when no cache_path is set
                    buf = bytearray()
                    async for chunk in resp.aiter_bytes(chunk_size=65536):
                        if not chunk:
                            continue
                        if not header_checked:
                            if not chunk.startswith(b"%PDF-"):
                                raise HTTPException(status_code=422, detail="Upstream resource is not a valid PDF document")
                            header_checked = True
                        total += len(chunk)
                        if total > MAX_PDF_PREVIEW_BYTES:
                            raise HTTPException(
                                status_code=413,
                                detail=f"Upstream PDF exceeds {MAX_PDF_PREVIEW_BYTES // (1024 * 1024)} MiB preview cap",
                            )
                        buf.extend(chunk)
                    return Response(
                        content=bytes(buf),
                        media_type="application/pdf",
                        headers={"Content-Disposition": f'inline; filename="{fname}"'},
                    )
            raise HTTPException(status_code=502, detail="Too many redirects fetching upstream PDF")
    except HTTPException:
        raise
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception:
        raise HTTPException(status_code=502, detail="Failed fetching upstream PDF")
    finally:
        if tmp_path is not None and tmp_path.exists():
            try:
                tmp_path.unlink()
            except Exception:
                pass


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
