import json
import re
import sqlite3
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

from pypdf import PdfReader
import httpx

from app.db import PDF_DIR, rebuild_fts
from app.services.llm_provider import get_settings


def slugify(text: str) -> str:
    s = re.sub(r"[^a-zA-Z0-9]+", "-", (text or "").lower()).strip("-")
    return s[:90] or "untitled"


def make_bib_key(first_author: str, year: int, title: str) -> str:
    surname = re.sub(r"[^a-z]", "", (first_author.split()[-1] if first_author else "anon").lower()) or "anon"
    words = [re.sub(r"[^a-z]", "", w.lower()) for w in title.split() if len(w) > 3]
    stop = {"with", "from", "that", "this", "toward", "towards", "using", "based", "learning", "neural", "models", "model", "large", "language"}
    kw = next((w for w in words if w and w not in stop), words[0] if words else "paper")
    return f"{surname}{year}{kw}"


def detect_section(text_before: str) -> Tuple[str, str]:
    """Infer ML paper section name and Morozov-style where_loc bucket."""
    tail = text_before[-1800:].lower()
    section_patterns = [
        ("related work", "related_work", "Related Work"),
        ("background", "related_work", "Background"),
        ("experiment", "experiments", "Experiments"),
        ("evaluation", "experiments", "Experiments"),
        ("ablation", "experiments", "Ablations"),
        ("theorem", "proofs", "Theory & Proofs"),
        ("lemma", "proofs", "Theory & Proofs"),
        ("proof", "proofs", "Theory & Proofs"),
        ("appendix", "appendix", "Appendix"),
        ("method", "method", "Method"),
        ("architecture", "method", "Method"),
        ("introduction", "in_text", "Introduction"),
        ("discussion", "in_text", "Discussion"),
        ("limitation", "in_text", "Limitations"),
    ]
    best_pos = -1
    best = ("in_text", "Body")
    for pat, loc, label in section_patterns:
        idx = tail.rfind(pat)
        if idx > best_pos:
            best_pos = idx
            best = (loc, label)
    return best


def classify_stance_and_depth(context: str, frequency: int = 1) -> Tuple[str, str]:
    """Deterministic ML citation stance & depth classifier."""
    low = context.lower()
    if any(k in low for k in ["outperform", "compare against", "baseline", "table ", "sota", "beats ", "surpass"]):
        stance = "baseline"
    elif any(k in low for k in ["however", "fail", "limitation", "unlike", "contradict", "suffers from", "drawback", "bottleneck", "shortcoming", "flaw"]):
        stance = "criticizes"
    elif any(k in low for k in ["refute", "falsif", "disprove", "contrary to", "breaks down"]):
        stance = "refutes"
    elif any(k in low for k in ["theorem", "lemma", "bound", "proposition", "proof", "convergence"]):
        stance = "theorem"
    elif any(k in low for k in ["build on", "builds upon", "extend", "following", "adopt", "inspired by", "generaliz"]):
        stance = "builds_on"
    elif any(k in low for k in ["confirm", "consistent with", "corroborat", "evidence", "empirical"]):
        stance = "evidence"
    elif any(k in low for k in ["similar to", "in contrast", "compare", "whereas"]):
        stance = "comparison"
    else:
        stance = "cites"

    if frequency >= 5 or any(k in low for k in ["central", "foundation", "directly build", "primary baseline", "core motivation", "main foil"]):
        depth = "central"
    elif frequency >= 3 or stance in {"builds_on", "criticizes", "refutes", "theorem", "baseline"}:
        depth = "substantive"
    elif frequency >= 2:
        depth = "supporting"
    else:
        depth = "passing"

    return stance, depth


def ensure_thinker(
    conn: sqlite3.Connection,
    name: str,
    affiliation: str = "",
    openalex_id: str = "",
    bio: str = "",
    tags: Optional[List[str]] = None,
) -> int:
    clean = name.strip()
    slug = slugify(clean)
    row = conn.execute("SELECT id FROM thinkers WHERE slug = ? OR lower(name) = lower(?)", (slug, clean)).fetchone()
    if row:
        return int(row["id"])
    cur = conn.execute(
        """INSERT INTO thinkers (name, slug, entity_type, years_active, affiliation, bio, tags_json, openalex_id, last_audited_at)
           VALUES (?, ?, 'author', ?, ?, ?, ?, ?, ?)""",
        (
            clean,
            slug,
            f"{datetime.now().year}",
            affiliation,
            bio or f"ML Researcher indexed in Stacks & Referee ({clean}).",
            json.dumps(tags or ["machine learning"]),
            openalex_id,
            datetime.now().strftime("%Y-%m-%d"),
        ),
    )
    return int(cur.lastrowid)


def parse_pdf_document(pdf_path: Path) -> Dict[str, Any]:
    """Extract page-indexed text, sections, and bibliography entries from a real ML PDF using pypdf."""
    reader = PdfReader(str(pdf_path))
    pages: List[str] = []
    for page in reader.pages:
        pages.append(page.extract_text() or "")

    full_text = "\n\n".join(pages)
    # Split into rough sections
    section_re = re.compile(
        r"(?m)^(?:\d+(?:\.\d+)*\s+)?(Abstract|Introduction|Related Work|Background|Preliminaries|Method|Methodology|Approach|Architecture|Theory|Theoretical Analysis|Experiments|Experimental Setup|Results|Ablations?|Discussion|Limitations|Conclusion|References|Bibliography|Appendix)\b.*$",
        re.IGNORECASE,
    )
    matches = list(section_re.finditer(full_text))
    sections: List[Dict[str, Any]] = []
    if matches:
        for i, m in enumerate(matches):
            start = m.start()
            end = matches[i + 1].start() if i + 1 < len(matches) else len(full_text)
            heading = m.group(0).strip()[:120]
            body = full_text[m.end():end].strip()
            sections.append({"heading": heading, "text": body[:12000], "char_start": start})
    else:
        sections.append({"heading": "Full Text", "text": full_text[:25000], "char_start": 0})

    # Parse reference section if present
    ref_text = ""
    for s in reversed(sections):
        if re.search(r"\b(references|bibliography)\b", s["heading"], re.IGNORECASE):
            ref_text = s["text"]
            break

    references: List[Dict[str, Any]] = []
    if ref_text:
        # Handle numbered [1] or author-year paragraphs
        chunks = re.split(r"\n(?=\[\d+\]\s)|\n\n+", ref_text)
        for ch in chunks:
            line = re.sub(r"\s+", " ", ch).strip()
            if len(line) < 25:
                continue
            yr_m = re.search(r"\b(19[5-9]\d|20[0-2]\d)\b", line)
            year = int(yr_m.group(1)) if yr_m else 0
            # Rough author & title extraction
            parts = line.split(".")
            author = re.sub(r"^\[\d+\]\s*", "", parts[0]).strip()[:120]
            title = parts[1].strip()[:240] if len(parts) > 1 else line[:160]
            references.append({"raw": line[:400], "author": author, "title": title, "year": year})

    return {
        "page_count": len(pages),
        "pages": pages,
        "full_text": full_text,
        "sections": sections,
        "references": references[:160],
    }


def extract_citations_from_text_against_corpus(
    conn: sqlite3.Connection,
    citing_work_id: int,
    pages: List[str],
    parsed_refs: List[Dict[str, Any]],
) -> Dict[str, int]:
    """
    Matches in-text citations (Author, Year) and known corpus works/thinkers across all pages,
    populating citation_events with exact page numbers, sections, passages, stance, and depth.
    """
    thinkers = conn.execute("SELECT id, name FROM thinkers").fetchall()
    works = conn.execute("SELECT id, title, year, bib_key FROM works WHERE id != ?", (citing_work_id,)).fetchall()

    thinker_by_surname: Dict[str, Tuple[int, str]] = {}
    for t in thinkers:
        parts = t["name"].strip().split()
        if parts:
            surname = parts[-1].lower()
            if len(surname) >= 3:
                thinker_by_surname[surname] = (int(t["id"]), t["name"])

    work_by_title_kw: List[Tuple[int, str, int, str]] = []
    for w in works:
        short_title = re.sub(r"[^a-z0-9 ]", "", w["title"].lower())
        if len(short_title) >= 12:
            work_by_title_kw.append((int(w["id"]), w["title"], int(w["year"] or 0), short_title[:40]))

    events_created = 0
    unresolved = 0
    seen_keys = set()

    # 1. Scan pages for Author (Year) or (Author et al., Year) citations
    cite_re = re.compile(
        r"(?:\(([A-Z][a-zA-Z\-]+(?:\s+(?:et\s+al\.|&\s+[A-Z][a-zA-Z\-]+|and\s+[A-Z][a-zA-Z\-]+))?),?\s*((?:19|20)\d{2}[a-z]?)\))|"
        r"([A-Z][a-zA-Z\-]+(?:\s+et\s+al\.)?)\s*\(((?:19|20)\d{2}[a-z]?)\)"
    )

    mention_counts: Dict[str, int] = {}
    raw_matches: List[Tuple[int, str, int, str, str, str, str, str]] = []

    for page_idx, page_txt in enumerate(pages, start=1):
        for m in cite_re.finditer(page_txt):
            if m.group(1):
                author_raw = m.group(1)
                yr_str = m.group(2)[:4]
                how = "parenthetical"
            else:
                author_raw = m.group(3)
                yr_str = m.group(4)[:4]
                how = "explicit"
            surname = author_raw.split()[0].strip(",.").lower()
            if surname in {"figure", "table", "section", "appendix", "theorem", "lemma", "equation", "algorithm", "iclr", "neurips", "icml", "arxiv"}:
                continue
            year = int(yr_str)
            start = max(0, m.start() - 180)
            end = min(len(page_txt), m.end() + 220)
            snippet = re.sub(r"\s+", " ", page_txt[start:end]).strip()
            where_loc, sec_name = detect_section(page_txt[: m.start()])
            key = f"{surname}:{year}"
            mention_counts[key] = mention_counts.get(key, 0) + 1
            raw_matches.append((page_idx, author_raw, year, how, where_loc, sec_name, snippet, surname))

    for page_idx, author_raw, year, how, where_loc, sec_name, snippet, surname in raw_matches[:120]:
        dedup = (page_idx, surname, year, snippet[:40])
        if dedup in seen_keys:
            continue
        seen_keys.add(dedup)

        t_info = thinker_by_surname.get(surname)
        cited_thinker_id = t_info[0] if t_info else None
        cited_author_name = t_info[1] if t_info else author_raw

        # Try matching a reference entry or corpus work
        cited_work_id = None
        cited_title = f"{cited_author_name} ({year})"
        for ref in parsed_refs:
            if surname in ref["author"].lower() and (ref["year"] == year or ref["year"] == 0):
                cited_title = ref["title"] or cited_title
                break

        if cited_thinker_id:
            w_row = conn.execute(
                """SELECT w.id, w.title FROM works w
                   JOIN work_authors wa ON wa.work_id = w.id
                   WHERE wa.thinker_id = ? AND abs(w.year - ?) <= 1
                   LIMIT 1""",
                (cited_thinker_id, year),
            ).fetchone()
            if w_row:
                cited_work_id = int(w_row["id"])
                cited_title = w_row["title"]

        freq = mention_counts.get(f"{surname}:{year}", 1)
        stance, depth = classify_stance_and_depth(snippet, freq)
        resolved = 1 if (cited_work_id or cited_thinker_id) else 0
        if not resolved:
            unresolved += 1

        conn.execute(
            """INSERT INTO citation_events (
                 citing_work_id, cited_work_id, cited_thinker_id, cited_author_name, cited_title, cited_year,
                 where_loc, how_cited, stance, engagement_depth, page_num, section_name,
                 quote_passage, context_before, context_after, note_text, explanation, resolved, verified
               ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', '', ?, ?, 1)""",
            (
                citing_work_id,
                cited_work_id,
                cited_thinker_id,
                cited_author_name,
                cited_title,
                year,
                where_loc,
                how,
                stance,
                depth,
                page_idx,
                sec_name,
                snippet,
                f"Detected {how} {stance.replace('_', ' ')} citation in {sec_name} (p. {page_idx}); {freq} total mentions in text.",
                resolved,
            ),
        )
        events_created += 1

    # 2. Also link parsed bibliography entries that match held works
    for ref in parsed_refs[:60]:
        r_low = ref["title"].lower()
        for wid, wtitle, wyear, short_t in work_by_title_kw:
            if short_t and short_t[:22] in r_low:
                exists = conn.execute(
                    "SELECT 1 FROM citation_events WHERE citing_work_id = ? AND cited_work_id = ? LIMIT 1",
                    (citing_work_id, wid),
                ).fetchone()
                if not exists:
                    wa = conn.execute(
                        "SELECT thinker_id, author_name FROM work_authors WHERE work_id = ? ORDER BY author_order LIMIT 1",
                        (wid,),
                    ).fetchone()
                    conn.execute(
                        """INSERT INTO citation_events (
                             citing_work_id, cited_work_id, cited_thinker_id, cited_author_name, cited_title, cited_year,
                             where_loc, how_cited, stance, engagement_depth, page_num, section_name,
                             quote_passage, explanation, resolved, verified
                           ) VALUES (?, ?, ?, ?, ?, ?, 'reference_list', 'not_named', 'cites', 'supporting', ?, 'References', ?, ?, 1, 1)""",
                        (
                            citing_work_id,
                            wid,
                            wa["thinker_id"] if wa else None,
                            wa["author_name"] if wa else ref["author"],
                            wtitle,
                            wyear,
                            len(pages),
                            ref["raw"],
                            "Matched directly from paper bibliography to held Stacks corpus.",
                        ),
                    )
                    events_created += 1
                break

    declared = max(len(parsed_refs), events_created)
    ver_status = "ok" if declared == 0 or (events_created / max(declared, 1)) >= 0.4 else "warning"
    conn.execute(
        """UPDATE works SET declared_ref_count = ?, extracted_ref_count = ?, unresolved_ref_count = ?,
           verification_status = ?, read_status = 'verified' WHERE id = ?""",
        (declared, events_created, unresolved, ver_status, citing_work_id),
    )
    return {"events_created": events_created, "declared_refs": declared, "unresolved": unresolved}


async def ingest_arxiv_paper(
    conn: sqlite3.Connection,
    arxiv_id_or_url: str,
    download_pdf: bool = True,
    tags: Optional[List[str]] = None,
) -> Dict[str, Any]:
    """Fetch a live paper from arXiv Atom API, optionally download & parse its PDF, and index it in Stacks."""
    m = re.search(r"(\d{4}\.\d{4,5}(?:v\d+)?|[a-z\-]+/\d{7})", arxiv_id_or_url.strip())
    if not m:
        raise ValueError(f"Could not extract an arXiv ID from '{arxiv_id_or_url}'. Example: 2312.00752")
    arxiv_id = m.group(1)
    base_id = re.sub(r"v\d+$", "", arxiv_id)

    async with httpx.AsyncClient(timeout=30.0, follow_redirects=True) as client:
        resp = await client.get(f"https://export.arxiv.org/api/query?id_list={arxiv_id}")
        resp.raise_for_status()
        root = ET.fromstring(resp.text)
        ns = {"a": "http://www.w3.org/2005/Atom", "arxiv": "http://arxiv.org/schemas/atom"}
        entry = root.find("a:entry", ns)
        if entry is None:
            raise ValueError(f"arXiv ID {arxiv_id} not found.")

        title = re.sub(r"\s+", " ", (entry.findtext("a:title", "", ns) or "")).strip()
        summary = re.sub(r"\s+", " ", (entry.findtext("a:summary", "", ns) or "")).strip()
        published = entry.findtext("a:published", "2025-01-01", ns) or "2025-01-01"
        year = int(published[:4])
        authors = [a.findtext("a:name", "", ns).strip() for a in entry.findall("a:author", ns) if a.findtext("a:name", "", ns)]
        categories = [c.attrib.get("term", "") for c in entry.findall("a:category", ns) if c.attrib.get("term")]
        journal_ref = entry.findtext("arxiv:journal_ref", "", ns) or ""
        venue = journal_ref.strip() or (f"arXiv ({categories[0]})" if categories else "arXiv")

        pdf_path_str = ""
        full_text = summary
        sections: List[Dict[str, Any]] = [{"heading": "Abstract", "text": summary}]
        parsed_pages: List[str] = [summary]
        parsed_refs: List[Dict[str, Any]] = []

        if download_pdf:
            try:
                pdf_resp = await client.get(f"https://arxiv.org/pdf/{arxiv_id}.pdf", timeout=45.0)
                if pdf_resp.status_code == 200 and pdf_resp.content[:4] == b"%PDF":
                    pdf_file = PDF_DIR / f"arxiv_{base_id.replace('/', '_')}.pdf"
                    pdf_file.write_bytes(pdf_resp.content)
                    pdf_path_str = str(pdf_file)
                    parsed = parse_pdf_document(pdf_file)
                    full_text = parsed["full_text"]
                    sections = parsed["sections"]
                    parsed_pages = parsed["pages"]
                    parsed_refs = parsed["references"]
            except Exception:
                pass

    slug = slugify(f"{title}-{year}")
    bib_key = make_bib_key(authors[0] if authors else "arxiv", year, title)
    # Ensure unique bib_key & slug
    existing = conn.execute("SELECT id FROM works WHERE arxiv_id = ? OR slug = ?", (base_id, slug)).fetchone()
    all_tags = sorted(set((tags or []) + categories[:4] + ["arxiv-ingested"]))

    if existing:
        work_id = int(existing["id"])
        conn.execute(
            """UPDATE works SET title=?, abstract=?, full_text=?, sections_json=?, pdf_path=?, venue=?, held=1,
               tags_json=? WHERE id=?""",
            (title, summary, full_text, json.dumps(sections), pdf_path_str, venue, json.dumps(all_tags), work_id),
        )
    else:
        if conn.execute("SELECT 1 FROM works WHERE bib_key = ?", (bib_key,)).fetchone():
            bib_key = f"{bib_key}_{base_id.replace('.', '_')}"
        cur = conn.execute(
            """INSERT INTO works (
                 bib_key, title, slug, year, venue, venue_tier, work_type, kind, arxiv_id, url, pdf_path,
                 abstract, full_text, sections_json, held, read_status, added_at, tags_json, tldr
               ) VALUES (?, ?, ?, ?, ?, 'preprint', 'preprint', 'primary', ?, ?, ?, ?, ?, ?, 1, 'parsed', ?, ?, ?)""",
            (
                bib_key,
                title,
                slug,
                year,
                venue,
                base_id,
                f"https://arxiv.org/abs/{base_id}",
                pdf_path_str,
                summary,
                full_text,
                json.dumps(sections),
                datetime.now().strftime("%Y-%m-%d"),
                json.dumps(all_tags),
                summary[:260],
            ),
        )
        work_id = int(cur.lastrowid)

        for idx, author_name in enumerate(authors):
            tid = ensure_thinker(conn, author_name, tags=categories[:3])
            conn.execute(
                "INSERT INTO work_authors (work_id, thinker_id, author_name, author_order) VALUES (?, ?, ?, ?)",
                (work_id, tid, author_name, idx),
            )

    cite_stats = extract_citations_from_text_against_corpus(conn, work_id, parsed_pages, parsed_refs)
    rebuild_fts(conn)
    return {
        "work_id": work_id,
        "bib_key": bib_key,
        "title": title,
        "year": year,
        "authors": authors,
        "venue": venue,
        "pdf_downloaded": bool(pdf_path_str),
        "citation_extraction": cite_stats,
    }


def ingest_uploaded_pdf(
    conn: sqlite3.Connection,
    filename: str,
    file_bytes: bytes,
    title_override: str = "",
    authors_override: str = "",
    year_override: int = 0,
    venue_override: str = "",
) -> Dict[str, Any]:
    safe_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", filename)
    pdf_file = PDF_DIR / f"{datetime.now().strftime('%Y%m%d_%H%M%S')}_{safe_name}"
    pdf_file.write_bytes(file_bytes)

    parsed = parse_pdf_document(pdf_file)
    first_page_lines = [ln.strip() for ln in (parsed["pages"][0].splitlines() if parsed["pages"] else []) if ln.strip()]
    inferred_title = title_override.strip() or (first_page_lines[0][:220] if first_page_lines else Path(filename).stem)
    year = year_override or datetime.now().year
    yr_m = re.search(r"\b(20[1-2]\d)\b", "\n".join(first_page_lines[:12]))
    if not year_override and yr_m:
        year = int(yr_m.group(1))

    authors = [a.strip() for a in authors_override.split(",") if a.strip()] if authors_override else ["Uploaded Author"]
    abstract = ""
    for sec in parsed["sections"]:
        if "abstract" in sec["heading"].lower():
            abstract = sec["text"][:1500]
            break
    if not abstract:
        abstract = parsed["full_text"][:1000]

    slug = slugify(f"{inferred_title}-{year}-{datetime.now().strftime('%H%M%S')}")
    bib_key = make_bib_key(authors[0], year, inferred_title)
    if conn.execute("SELECT 1 FROM works WHERE bib_key = ?", (bib_key,)).fetchone():
        bib_key = f"{bib_key}_{datetime.now().strftime('%H%M%S')}"

    cur = conn.execute(
        """INSERT INTO works (
             bib_key, title, slug, year, venue, venue_tier, work_type, kind, pdf_path,
             abstract, full_text, sections_json, held, read_status, added_at, tags_json, tldr
           ) VALUES (?, ?, ?, ?, ?, 'conference', 'conference', 'primary', ?, ?, ?, ?, 1, 'parsed', ?, ?, ?)""",
        (
            bib_key,
            inferred_title,
            slug,
            year,
            venue_override.strip() or "Local PDF",
            str(pdf_file),
            abstract,
            parsed["full_text"],
            json.dumps(parsed["sections"]),
            datetime.now().strftime("%Y-%m-%d"),
            json.dumps(["pdf-upload"]),
            abstract[:240],
        ),
    )
    work_id = int(cur.lastrowid)
    for idx, author_name in enumerate(authors):
        tid = ensure_thinker(conn, author_name)
        conn.execute(
            "INSERT INTO work_authors (work_id, thinker_id, author_name, author_order) VALUES (?, ?, ?, ?)",
            (work_id, tid, author_name, idx),
        )

    cite_stats = extract_citations_from_text_against_corpus(conn, work_id, parsed["pages"], parsed["references"])
    rebuild_fts(conn)
    return {
        "work_id": work_id,
        "bib_key": bib_key,
        "title": inferred_title,
        "year": year,
        "page_count": parsed["page_count"],
        "sections_detected": len(parsed["sections"]),
        "citation_extraction": cite_stats,
    }


def ingest_bibtex_entries(conn: sqlite3.Connection, bibtex: str, tags: Optional[List[str]] = None) -> Dict[str, Any]:
    entries = re.split(r"(?=@\w+\s*\{)", bibtex.strip())
    imported = []
    for raw in entries:
        raw = raw.strip()
        if not raw.startswith("@"):
            continue
        header_m = re.match(r"@(\w+)\s*\{\s*([^,]+),", raw)
        if not header_m:
            continue
        entry_type = header_m.group(1).lower()
        bib_key = header_m.group(2).strip()

        def grab(field: str) -> str:
            fm = re.search(rf"\b{field}\s*=\s*(?:\{{((?:[^{{}}]|\{{[^{{}}]*\}})*)\}}|\"([^\"]*)\"|(\d+))", raw, re.IGNORECASE | re.DOTALL)
            if not fm:
                return ""
            val = fm.group(1) or fm.group(2) or fm.group(3) or ""
            return re.sub(r"\s+", " ", val.replace("{", "").replace("}", "")).strip()

        title = grab("title")
        if not title:
            continue
        year_s = grab("year")
        year = int(year_s[:4]) if year_s and year_s[:4].isdigit() else datetime.now().year
        venue = grab("booktitle") or grab("journal") or grab("publisher") or "BibTeX Import"
        authors_raw = grab("author")
        authors = [a.strip() for a in re.split(r"\s+and\s+", authors_raw) if a.strip()] or ["Unknown"]
        abstract = grab("abstract")
        url = grab("url")
        doi = grab("doi")

        slug = slugify(f"{title}-{year}")
        if conn.execute("SELECT 1 FROM works WHERE bib_key = ? OR slug = ?", (bib_key, slug)).fetchone():
            continue

        work_type = "conference" if entry_type == "inproceedings" else ("article" if entry_type == "article" else "preprint")
        cur = conn.execute(
            """INSERT INTO works (
                 bib_key, title, slug, year, venue, work_type, kind, doi, url, abstract, full_text,
                 held, read_status, added_at, tags_json, tldr
               ) VALUES (?, ?, ?, ?, ?, ?, 'primary', ?, ?, ?, ?, 0, 'unread', ?, ?, ?)""",
            (
                bib_key,
                title,
                slug,
                year,
                venue,
                work_type,
                doi,
                url,
                abstract,
                abstract,
                datetime.now().strftime("%Y-%m-%d"),
                json.dumps(sorted(set((tags or []) + ["bibtex-import"]))),
                abstract[:240],
            ),
        )
        wid = int(cur.lastrowid)
        for idx, a_name in enumerate(authors):
            # Convert "Last, First" -> "First Last"
            if "," in a_name:
                parts = [p.strip() for p in a_name.split(",", 1)]
                a_name = f"{parts[1]} {parts[0]}".strip()
            tid = ensure_thinker(conn, a_name)
            conn.execute(
                "INSERT INTO work_authors (work_id, thinker_id, author_name, author_order) VALUES (?, ?, ?, ?)",
                (wid, tid, a_name, idx),
            )
        imported.append({"work_id": wid, "bib_key": bib_key, "title": title, "year": year})

    rebuild_fts(conn)
    return {"imported_count": len(imported), "imported": imported}


def reconstruct_openalex_abstract(inverted_index: Optional[Dict[str, List[int]]]) -> str:
    if not inverted_index:
        return ""
    pos_map: Dict[int, str] = {}
    for word, positions in inverted_index.items():
        for p in positions:
            pos_map[p] = word
    return " ".join(pos_map[i] for i in sorted(pos_map.keys()))


async def harvest_from_openalex(
    conn: sqlite3.Connection,
    query: str,
    entity_type: str = "author",
    thinker_id: Optional[int] = None,
    max_works: int = 15,
    harvest_citations: bool = True,
) -> Dict[str, Any]:
    """
    Live OpenAlex harvester for The Referee: fetches an ML researcher's or topic's works +
    citing papers + reference overlap directly from OpenAlex (no API key required).
    """
    cfg = get_settings(conn)
    mailto = cfg.get("openalex_email", "stacks-iclr@local.research")
    headers = {"User-Agent": f"StacksICLR/1.0 (mailto:{mailto})"}

    async with httpx.AsyncClient(timeout=30.0, headers=headers) as client:
        oa_author_id = ""
        resolved_thinker_id = thinker_id
        resolved_name = query

        if entity_type == "author":
            if thinker_id:
                row = conn.execute("SELECT name, openalex_id FROM thinkers WHERE id = ?", (thinker_id,)).fetchone()
                if row:
                    resolved_name = row["name"]
                    oa_author_id = row["openalex_id"] or ""

            if not oa_author_id:
                r = await client.get(
                    "https://api.openalex.org/authors",
                    params={"search": resolved_name, "per-page": 5, "mailto": mailto},
                )
                r.raise_for_status()
                results = r.json().get("results", [])
                if not results:
                    raise ValueError(f"No OpenAlex author matched '{resolved_name}'.")
                top = results[0]
                oa_author_id = top["id"].split("/")[-1]
                aff = ""
                if top.get("affiliations"):
                    aff = top["affiliations"][0].get("institution", {}).get("display_name", "")
                if not resolved_thinker_id:
                    resolved_thinker_id = ensure_thinker(
                        conn,
                        top.get("display_name", resolved_name),
                        affiliation=aff,
                        openalex_id=oa_author_id,
                    )
                else:
                    conn.execute(
                        "UPDATE thinkers SET openalex_id = ?, works_expected = ?, citations_expected = ?, last_audited_at = ? WHERE id = ?",
                        (
                            oa_author_id,
                            top.get("works_count", 0),
                            top.get("cited_by_count", 0),
                            datetime.now().strftime("%Y-%m-%d"),
                            resolved_thinker_id,
                        ),
                    )

            w_resp = await client.get(
                "https://api.openalex.org/works",
                params={
                    "filter": f"author.id:{oa_author_id}",
                    "sort": "cited_by_count:desc",
                    "per-page": min(max_works, 30),
                    "mailto": mailto,
                },
            )
            w_resp.raise_for_status()
            oa_works = w_resp.json().get("results", [])
        else:
            w_resp = await client.get(
                "https://api.openalex.org/works",
                params={
                    "search": query,
                    "sort": "cited_by_count:desc",
                    "per-page": min(max_works, 30),
                    "mailto": mailto,
                },
            )
            w_resp.raise_for_status()
            oa_works = w_resp.json().get("results", [])

        added_works = []
        citing_added = 0
        oa_id_to_local: Dict[str, int] = {}

        for ow in oa_works:
            title = (ow.get("display_name") or "").strip()
            if not title:
                continue
            oa_wid = ow["id"].split("/")[-1]
            year = int(ow.get("publication_year") or 2024)
            cited_by = int(ow.get("cited_by_count") or 0)
            venue = (ow.get("primary_location") or {}).get("source", {}) or {}
            venue_name = venue.get("display_name") or "arXiv / OpenAlex"
            abstract = reconstruct_openalex_abstract(ow.get("abstract_inverted_index"))
            doi = (ow.get("doi") or "").replace("https://doi.org/", "")
            authorships = ow.get("authorships", [])
            author_names = [a.get("author", {}).get("display_name", "") for a in authorships if a.get("author", {}).get("display_name")]

            slug = slugify(f"{title}-{year}")
            existing = conn.execute("SELECT id FROM works WHERE openalex_id = ? OR slug = ?", (oa_wid, slug)).fetchone()
            if existing:
                local_wid = int(existing["id"])
                conn.execute("UPDATE works SET openalex_id = ?, citation_count = MAX(citation_count, ?) WHERE id = ?", (oa_wid, cited_by, local_wid))
            else:
                bib_key = make_bib_key(author_names[0] if author_names else "ml", year, title)
                if conn.execute("SELECT 1 FROM works WHERE bib_key = ?", (bib_key,)).fetchone():
                    bib_key = f"{bib_key}_{oa_wid[-4:].lower()}"
                cur = conn.execute(
                    """INSERT INTO works (
                         bib_key, title, slug, year, venue, venue_tier, work_type, kind, doi, openalex_id, url,
                         abstract, full_text, held, read_status, citation_count, declared_ref_count, extracted_ref_count,
                         verification_status, added_at, tags_json, tldr
                       ) VALUES (?, ?, ?, ?, ?, 'conference', 'conference', 'primary', ?, ?, ?, ?, ?, 1, 'parsed', ?, ?, ?, 'ok', ?, ?, ?)""",
                    (
                        bib_key,
                        title,
                        slug,
                        year,
                        venue_name,
                        doi,
                        oa_wid,
                        ow.get("id", ""),
                        abstract,
                        abstract,
                        cited_by,
                        len(ow.get("referenced_works") or []),
                        0,
                        datetime.now().strftime("%Y-%m-%d"),
                        json.dumps(["openalex-harvested"]),
                        abstract[:240],
                    ),
                )
                local_wid = int(cur.lastrowid)
                for idx, aname in enumerate(author_names[:10]):
                    tid = ensure_thinker(conn, aname)
                    conn.execute(
                        "INSERT INTO work_authors (work_id, thinker_id, author_name, author_order) VALUES (?, ?, ?, ?)",
                        (local_wid, tid, aname, idx),
                    )
                added_works.append({"work_id": local_wid, "title": title, "year": year, "citations": cited_by})

            oa_id_to_local[oa_wid] = local_wid

        # Optionally harvest top citing works for the top 3 harvested works to enrich the Referee graph
        if harvest_citations and oa_id_to_local and resolved_thinker_id:
            top_seeds = list(oa_id_to_local.items())[:3]
            for seed_oa_id, seed_local_id in top_seeds:
                seed_row = conn.execute("SELECT title, year FROM works WHERE id = ?", (seed_local_id,)).fetchone()
                try:
                    c_resp = await client.get(
                        "https://api.openalex.org/works",
                        params={
                            "filter": f"cites:{seed_oa_id}",
                            "sort": "cited_by_count:desc",
                            "per-page": 10,
                            "mailto": mailto,
                        },
                    )
                    if c_resp.status_code != 200:
                        continue
                    for cw in c_resp.json().get("results", []):
                        ctitle = (cw.get("display_name") or "").strip()
                        if not ctitle:
                            continue
                        coa_id = cw["id"].split("/")[-1]
                        cyear = int(cw.get("publication_year") or 2024)
                        c_cites = int(cw.get("cited_by_count") or 0)
                        cslug = slugify(f"{ctitle}-{cyear}")
                        c_auths = [a.get("author", {}).get("display_name", "") for a in cw.get("authorships", []) if a.get("author", {}).get("display_name")]
                        ex = conn.execute("SELECT id FROM works WHERE openalex_id = ? OR slug = ?", (coa_id, cslug)).fetchone()
                        if ex:
                            c_local_id = int(ex["id"])
                        else:
                            cbib = make_bib_key(c_auths[0] if c_auths else "ref", cyear, ctitle)
                            if conn.execute("SELECT 1 FROM works WHERE bib_key = ?", (cbib,)).fetchone():
                                cbib = f"{cbib}_{coa_id[-4:].lower()}"
                            c_venue = ((cw.get("primary_location") or {}).get("source") or {}).get("display_name") or "arXiv"
                            c_abs = reconstruct_openalex_abstract(cw.get("abstract_inverted_index"))
                            cur = conn.execute(
                                """INSERT INTO works (
                                     bib_key, title, slug, year, venue, venue_tier, work_type, kind, openalex_id, url,
                                     abstract, full_text, held, read_status, citation_count, added_at, tags_json, tldr
                                   ) VALUES (?, ?, ?, ?, ?, 'conference', 'conference', 'primary', ?, ?, ?, ?, 0, 'unread', ?, ?, ?, ?)""",
                                (
                                    cbib,
                                    ctitle,
                                    cslug,
                                    cyear,
                                    c_venue,
                                    coa_id,
                                    cw.get("id", ""),
                                    c_abs,
                                    c_abs,
                                    c_cites,
                                    datetime.now().strftime("%Y-%m-%d"),
                                    json.dumps(["referee-harvested"]),
                                    c_abs[:220],
                                ),
                            )
                            c_local_id = int(cur.lastrowid)
                            for idx, an in enumerate(c_auths[:6]):
                                conn.execute(
                                    "INSERT INTO work_authors (work_id, thinker_id, author_name, author_order) VALUES (?, NULL, ?, ?)",
                                    (c_local_id, an, idx),
                                )
                        # Add citation event if not present
                        if not conn.execute(
                            "SELECT 1 FROM citation_events WHERE citing_work_id = ? AND cited_work_id = ?",
                            (c_local_id, seed_local_id),
                        ).fetchone():
                            conn.execute(
                                """INSERT INTO citation_events (
                                     citing_work_id, cited_work_id, cited_thinker_id, cited_author_name, cited_title, cited_year,
                                     where_loc, how_cited, stance, engagement_depth, page_num, section_name,
                                     quote_passage, explanation, resolved, verified
                                   ) VALUES (?, ?, ?, ?, ?, ?, 'in_text', 'explicit', 'builds_on', 'supporting', 1, 'OpenAlex Citation Graph', ?, ?, 1, 1)""",
                                (
                                    c_local_id,
                                    seed_local_id,
                                    resolved_thinker_id,
                                    resolved_name,
                                    seed_row["title"],
                                    seed_row["year"],
                                    f"Cites {seed_row['title']} ({seed_row['year']}) — harvested via OpenAlex citation graph.",
                                    "Harvested from OpenAlex live citation network.",
                                ),
                            )
                            citing_added += 1
                except Exception:
                    continue

        if resolved_thinker_id:
            w_cnt = conn.execute("SELECT COUNT(DISTINCT work_id) AS c FROM work_authors WHERE thinker_id = ?", (resolved_thinker_id,)).fetchone()["c"]
            c_cnt = conn.execute("SELECT COUNT(*) AS c FROM citation_events WHERE cited_thinker_id = ?", (resolved_thinker_id,)).fetchone()["c"]
            conn.execute(
                "UPDATE thinkers SET works_harvested = MAX(works_harvested, ?), citations_harvested = MAX(citations_harvested, ?), last_audited_at = ? WHERE id = ?",
                (w_cnt, c_cnt, datetime.now().strftime("%Y-%m-%d"), resolved_thinker_id),
            )

        rebuild_fts(conn)
        return {
            "thinker_id": resolved_thinker_id,
            "thinker_name": resolved_name,
            "openalex_author_id": oa_author_id,
            "works_added": len(added_works),
            "citing_edges_added": citing_added,
            "works": added_works,
        }
