"""
Manuscript Citations Map & Introduction Auditor (inspired by Evgeny Morozov's
manuscript `CITATIONS · Map / By person / By chapter` audit workspace).

Analyzes every section/chapter unit of a manuscript draft:
  - Separates main body text from footnotes (`\\footnote{...}`, `[^n]: ...`, `Notes:`)
    and parenthetical `\\cite{...}` keys.
  - Tracks every named person (Thinkers, Public Figures, Critics/Journalists) across units.
  - Detects whether a person is properly introduced on first appearance in prose
    (`introduced here`, green outline) vs. dropped in without framing
    (`first named here, no word of who they are`, amber dashed outline + alarm).
  - Surfaces editorial review findings, unresolved citations, long absence gaps,
    heavy notes-only presence, and high name-density chapters (`names per 1,000 words`).
"""

from __future__ import annotations

import re
import sqlite3
from datetime import datetime
from typing import Any, Dict, List, Optional, Set, Tuple

from app.db import json_loads


# Supplemental historical/public figures & critics so real long-form manuscripts
# automatically classify thinkers vs. public figures vs. critics/journalists.
KNOWN_PUBLIC_FIGURES: List[Tuple[str, str, List[str]]] = [
    ("Claude Shannon", "thinker", ["Claude Shannon", "Shannon"]),
    ("Alan Turing", "thinker", ["Alan Turing", "Turing"]),
    ("Norbert Wiener", "thinker", ["Norbert Wiener", "Wiener"]),
    ("John von Neumann", "thinker", ["John von Neumann", "von Neumann"]),
    ("Marvin Minsky", "thinker", ["Marvin Minsky", "Minsky"]),
    ("Frank Rosenblatt", "thinker", ["Frank Rosenblatt", "Rosenblatt"]),
    ("Sepp Hochreiter", "thinker", ["Sepp Hochreiter", "Hochreiter"]),
    ("Jürgen Schmidhuber", "thinker", ["Jürgen Schmidhuber", "Jurgen Schmidhuber", "Schmidhuber"]),
    ("Geoffrey Hinton", "thinker", ["Geoffrey Hinton", "Hinton"]),
    ("Yann LeCun", "thinker", ["Yann LeCun", "LeCun"]),
    ("Ilya Sutskever", "thinker", ["Ilya Sutskever", "Sutskever"]),
    ("Ashish Vaswani", "thinker", ["Ashish Vaswani", "Vaswani"]),
    ("Jensen Huang", "figure", ["Jensen Huang", "Huang"]),
    ("Sam Altman", "figure", ["Sam Altman", "Altman"]),
    ("Dario Amodei", "figure", ["Dario Amodei", "Amodei"]),
    ("Demis Hassabis", "figure", ["Demis Hassabis", "Hassabis"]),
    ("Satya Nadella", "figure", ["Satya Nadella", "Nadella"]),
    ("Mark Zuckerberg", "figure", ["Mark Zuckerberg", "Zuckerberg"]),
    ("Elon Musk", "figure", ["Elon Musk", "Musk"]),
    ("Gary Marcus", "critic", ["Gary Marcus", "Marcus"]),
    ("Emily Bender", "critic", ["Emily Bender", "Bender"]),
    ("Timnit Gebru", "critic", ["Timnit Gebru", "Gebru"]),
    ("Karen Hao", "critic", ["Karen Hao"]),
    ("Cade Metz", "critic", ["Cade Metz"]),
    ("Will Knight", "critic", ["Will Knight"]),
    ("Dylan Patel", "critic", ["Dylan Patel"]),
]

# Very short or high-collision surnames that should only match via full name or explicit author-year context
AMBIGUOUS_SHORT_SURNAMES = {
    "gu", "li", "wu", "he", "xu", "yu", "re", "ré", "do", "ma", "ho", "lu",
    "sun", "chen", "wang", "yang", "dong", "liu", "zhang", "zhao", "zhou", "wei", "guo", "dai", "patel",
}

ORG_AUTHOR_BLOCKLIST = {"deepseek-ai", "openai", "anthropic", "google", "nvidia", "meta", "microsoft", "qwen team", "llama team"}

# Linguistic cues indicating the prose actually introduces who a person is on first mention
INTRO_CUES_RE = re.compile(
    r"(?:"
    r",\s+(?:a|an|the|who|whose|formerly|now|then|professor|researcher|theorist|mathematician|"
    r"computer scientist|physicist|engineer|economist|historian|philosopher|critic|journalist|"
    r"founder|co-founder|co-creator|co-inventor|chief scientist|director|author|architect|ceo|analyst)\b"
    r"|\b(?:professor|researcher|theorist|mathematician|computer scientist|physicist|engineer|"
    r"historian|philosopher|critic|journalist|founder|co-founder|co-creator|co-inventor|"
    r"chief scientist|director|ceo|stanford|princeton|cmu|mit|berkeley|deepmind|nvidia|openai|"
    r"anthropic|meta|google|hazy research|together ai|cartesia)\b"
    r"|\b(?:pioneered|introduced|co-authored|formalized|proved in|established in|proposed in|"
    r"demonstrated in|showed in|formulated|invented|developed|coined|authored|published)\b"
    r"|\(\d{4}(?:[–-]\d{4})?\)"
    r")",
    re.I,
)


def _ensure_review_table(conn: sqlite3.Connection) -> None:
    conn.execute(
        """CREATE TABLE IF NOT EXISTS manuscript_person_reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            draft_id INTEGER NOT NULL,
            person_key TEXT NOT NULL,
            signed_off INTEGER DEFAULT 0,
            signed_off_at TEXT DEFAULT '',
            note TEXT DEFAULT '',
            UNIQUE(draft_id, person_key)
        )"""
    )


def _extract_footnotes(raw_text: str) -> Tuple[str, str]:
    """
    Cleanly splits LaTeX `\\footnote{...}` (handling nested braces), Markdown `[^n]: ...`
    definitions, and trailing `Notes:` blocks into (body_text, notes_text).
    """
    text = raw_text or ""
    notes_parts: List[str] = []

    # 1. Extract LaTeX \footnote{...} with balanced brace matching
    out_chars: List[str] = []
    i = 0
    n = len(text)
    marker = "\\footnote{"
    mlen = len(marker)
    while i < n:
        if text[i : i + mlen] == marker:
            j = i + mlen
            depth = 1
            while j < n and depth > 0:
                if text[j] == "{":
                    depth += 1
                elif text[j] == "}":
                    depth -= 1
                j += 1
            notes_parts.append(text[i + mlen : j - 1].strip())
            out_chars.append(" ")
            i = j
        else:
            out_chars.append(text[i])
            i += 1
    body = "".join(out_chars)

    # 2. Extract Markdown footnote definitions `[^1]: ...`
    def _grab_md_fn(m: re.Match) -> str:
        notes_parts.append(m.group(1).strip())
        return ""

    body = re.sub(r"(?m)^\[\^[^\]]+\]:\s*(.+)$", _grab_md_fn, body)

    # 3. Extract trailing `Notes:` / `Footnotes:` section if present
    notes_split = re.split(r"(?im)^\s*(?:###?\s*)?(?:footnotes|notes)\s*:\s*$", body, maxsplit=1)
    if len(notes_split) == 2:
        body = notes_split[0]
        notes_parts.append(notes_split[1].strip())

    return body.strip(), "\n".join(p for p in notes_parts if p).strip()


def _extract_sentences_around(text: str, start: int, end: int, radius: int = 160) -> str:
    lo = max(0, start - radius)
    hi = min(len(text), end + radius)
    snippet = text[lo:hi].replace("\n", " ")
    snippet = re.sub(r"\s+", " ", snippet).strip()
    if lo > 0:
        snippet = "…" + snippet
    if hi < len(text):
        snippet = snippet + "…"
    return snippet


def _parse_unit_header(sec: Dict[str, Any], idx: int, total: int) -> Tuple[str, str, str]:
    title = str(sec.get("title") or f"Section {idx + 1}").strip()
    part = str(sec.get("part") or "").strip()
    short_label = str(sec.get("short_label") or "").strip()

    if not short_label:
        m_ch = re.match(r"^(?:Ch(?:apter)?\.?\s*)?(\d+)\b", title, re.I)
        low = title.lower()
        if "intro" in low and idx == 0:
            short_label = "Intro·1" if total >= 6 else "Intro"
        elif "concl" in low or "limit" in low and idx == total - 1:
            short_label = "Concl."
        elif "opening" in low:
            short_label = "opening"
        elif m_ch:
            short_label = f"Ch {m_ch.group(1)}" if total >= 6 else f"Sec {m_ch.group(1)}"
        else:
            short_label = title[:10]

    if not part:
        if total >= 8:
            # Automatically group long manuscripts into Parts I–IV if not explicitly set
            q = max(1, (total + 3) // 4)
            part_names = ["PART I", "PART II", "PART III", "PART IV"]
            part = part_names[min(3, idx // q)]
        else:
            part = "MANUSCRIPT"

    return part, short_label, title


def _build_person_registry(conn: sqlite3.Connection) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, List[str]]]:
    """
    Returns:
      - people_by_key: metadata + regex match patterns for every known thinker/figure/critic
      - bibkey_to_people: maps lowercase bib_key -> list of person_keys of its authors
    """
    people: Dict[str, Dict[str, Any]] = {}
    name_to_key: Dict[str, str] = {}

    def register(
        name: str,
        kind: str = "thinker",
        thinker_id: Optional[int] = None,
        aliases: Optional[List[str]] = None,
        affiliation: str = "",
    ) -> str:
        clean = re.sub(r"\s+", " ", (name or "").strip())
        if not clean or len(clean) < 3:
            return ""
        low = clean.lower()
        if low in ORG_AUTHOR_BLOCKLIST or any(low.endswith(sfx) for sfx in (" team", " lab", " group", "-ai")):
            return ""
        if low in name_to_key:
            key = name_to_key[low]
            if thinker_id and not people[key]["thinker_id"]:
                people[key]["thinker_id"] = thinker_id
            return key

        key = re.sub(r"[^a-z0-9]+", "-", low).strip("-")
        if not key:
            return ""

        parts = clean.split()
        surname = parts[-1] if len(parts) >= 2 else clean
        raw_aliases = list(aliases or [clean])
        if clean not in raw_aliases:
            raw_aliases.insert(0, clean)

        # Add accent-folded variant (e.g., Christopher Re / Jurgen Schmidhuber)
        folded = (
            clean.replace("é", "e")
            .replace("è", "e")
            .replace("ü", "u")
            .replace("ö", "o")
            .replace("á", "a")
            .replace("í", "i")
            .replace("ó", "o")
            .replace("ñ", "n")
        )
        if folded != clean and folded not in raw_aliases:
            raw_aliases.append(folded)

        # Build exact full-name regex and safe surname regex
        full_alts = sorted({re.escape(a) for a in raw_aliases if " " in a}, key=len, reverse=True)
        full_re = re.compile(rf"\b(?:{'|'.join(full_alts)})(?:'s|’s)?\b", re.I) if full_alts else None

        sur_low = surname.lower()
        sur_folded = folded.split()[-1] if len(folded.split()) >= 2 else folded
        sur_alts = sorted({re.escape(s) for s in {surname, sur_folded} if len(s) >= 2}, key=len, reverse=True)
        if sur_low in AMBIGUOUS_SHORT_SURNAMES or len(surname) <= 3:
            # Safe contextual match for short surnames: "Gu et al.", "Gu (2024)", "Gu's", "Yang et al."
            sur_re = re.compile(
                rf"\b(?:{'|'.join(sur_alts)})(?=(?:\s+et\s+al\.?|\s*\(\d{{4}}|\s*['’]s\b|\s+and\s+[A-Z]))",
            )
        else:
            sur_re = re.compile(rf"\b(?:{'|'.join(sur_alts)})(?:'s|’s)?\b")

        people[key] = {
            "key": key,
            "name": clean,
            "surname": surname,
            "kind": kind,
            "thinker_id": thinker_id,
            "affiliation": affiliation,
            "full_re": full_re,
            "sur_re": sur_re,
        }
        name_to_key[low] = key
        name_to_key[folded.lower()] = key
        return key

    # 1. All thinkers in SQLite graph
    for r in conn.execute("SELECT id, name, affiliation, tags_json FROM thinkers ORDER BY id ASC").fetchall():
        tags = [str(t).lower() for t in json_loads(r["tags_json"], [])]
        kind = "critic" if any(k in tags for k in ("critic", "journalist", "skeptic")) else (
            "figure" if any(k in tags for k in ("figure", "industry", "executive", "policy")) else "thinker"
        )
        register(r["name"], kind=kind, thinker_id=int(r["id"]), affiliation=r["affiliation"] or "")

    # 2. Supplemental historical & public figures / critics
    for nm, kind, aliases in KNOWN_PUBLIC_FIGURES:
        register(nm, kind=kind, aliases=aliases)

    # 3. Map bib_key -> author person_keys (for \cite{} resolution into notes/text!)
    bibkey_to_people: Dict[str, List[str]] = {}
    work_by_bib: Dict[str, Dict[str, Any]] = {}
    for w in conn.execute("SELECT id, bib_key, title, year, arxiv_id, doi FROM works").fetchall():
        bk = (w["bib_key"] or "").strip().lower()
        if not bk:
            continue
        work_by_bib[bk] = dict(w)
        a_rows = conn.execute(
            "SELECT thinker_id, author_name FROM work_authors WHERE work_id = ? ORDER BY author_order ASC",
            (w["id"],),
        ).fetchall()
        pkeys = []
        for a in a_rows[:3]:
            pk = register(a["author_name"], kind="thinker", thinker_id=a["thinker_id"])
            if pk and pk not in pkeys:
                pkeys.append(pk)
        bibkey_to_people[bk] = pkeys

    return people, bibkey_to_people


def _count_person_in_text(
    person: Dict[str, Any],
    text: str,
    reserved_full_spans: Optional[List[Tuple[int, int, str]]] = None,
) -> Tuple[int, List[Tuple[int, int, bool]]]:
    """
    Counts non-overlapping mentions of a person in `text`, returning
    (count, list of (start, end, is_full_name)).
    Ignores surname matches overlapping another person's already-matched full name.
    """
    if not text:
        return 0, []
    spans: List[Tuple[int, int, bool]] = []
    if person["full_re"] is not None:
        for m in person["full_re"].finditer(text):
            spans.append((m.start(), m.end(), True))

    for m in person["sur_re"].finditer(text):
        s, e = m.start(), m.end()
        if any(not (e <= ps or s >= pe) for ps, pe, _ in spans):
            continue
        if reserved_full_spans and any(
            owner != person["key"] and not (e <= rs or s >= re_)
            for rs, re_, owner in reserved_full_spans
        ):
            continue
        spans.append((s, e, False))

    spans.sort(key=lambda x: x[0])
    return len(spans), spans


def analyze_manuscript_citations(conn: sqlite3.Connection, draft_id: int) -> Dict[str, Any]:
    _ensure_review_table(conn)

    draft = conn.execute("SELECT * FROM iclr_drafts WHERE id = ?", (draft_id,)).fetchone()
    if not draft:
        raise ValueError("Manuscript draft not found")

    sections: List[Dict[str, Any]] = json_loads(draft["sections_json"], [])
    people_reg, bibkey_to_people = _build_person_registry(conn)
    known_bib_keys = set(bibkey_to_people.keys())

    # Load saved sign-offs for this draft
    signoffs: Dict[str, Dict[str, Any]] = {}
    for sr in conn.execute(
        "SELECT person_key, signed_off, signed_off_at, note FROM manuscript_person_reviews WHERE draft_id = ?",
        (draft_id,),
    ).fetchall():
        signoffs[sr["person_key"]] = dict(sr)

    units_meta: List[Dict[str, Any]] = []
    # Per-person accumulator across units
    p_cells: Dict[str, Dict[int, Dict[str, Any]]] = {}
    p_unresolved_cites: Dict[str, List[Tuple[int, str]]] = {}

    # Track unresolved \cite{...} keys per unit
    unit_unresolved_keys: Dict[int, List[str]] = {}

    for u_idx, sec in enumerate(sections):
        raw_content = str(sec.get("content") or "")
        body_text, notes_text = _extract_footnotes(raw_content)
        part, short_label, title = _parse_unit_header(sec, u_idx, len(sections))

        # Strip LaTeX commands for accurate prose word count
        prose_clean = re.sub(r"\\cite[tp]?\{[^}]*\}", " ", body_text)
        prose_clean = re.sub(r"\\[a-zA-Z]+\{([^}]*)\}", r" \1 ", prose_clean)
        word_count = max(1, len(re.findall(r"[A-Za-z0-9'-]+", prose_clean)))

        # Parse \cite{...}, \citep{...}, \citet{...} in body & notes
        body_cite_keys: List[Tuple[str, bool]] = []  # (bib_key, is_textual_citet)
        for cm in re.finditer(r"\\cite([tp]?)\{([^}]+)\}", body_text):
            is_citet = cm.group(1).lower() == "t"
            for k in cm.group(2).split(","):
                ck = k.strip().lower()
                if ck:
                    body_cite_keys.append((ck, is_citet))
                    if ck not in known_bib_keys:
                        unit_unresolved_keys.setdefault(u_idx, []).append(ck)

        notes_cite_keys: List[str] = []
        for cm in re.finditer(r"\\cite[tp]?\{([^}]+)\}", notes_text):
            for k in cm.group(1).split(","):
                ck = k.strip().lower()
                if ck:
                    notes_cite_keys.append(ck)
                    if ck not in known_bib_keys:
                        unit_unresolved_keys.setdefault(u_idx, []).append(ck)

        # Reserve full-name spans first so e.g. "Xin Dong" never falsely credits "Li Dong"
        body_full_spans: List[Tuple[int, int, str]] = []
        notes_full_spans: List[Tuple[int, int, str]] = []
        for pkey, person in people_reg.items():
            if person["full_re"] is not None:
                for m in person["full_re"].finditer(body_text):
                    body_full_spans.append((m.start(), m.end(), pkey))
                for m in person["full_re"].finditer(notes_text):
                    notes_full_spans.append((m.start(), m.end(), pkey))

        # Determine which people share a surname so bare surname matches only fire for unambiguously named figures
        surname_counts: Dict[str, int] = {}
        for p in people_reg.values():
            sl = p["surname"].lower()
            surname_counts[sl] = surname_counts.get(sl, 0) + 1

        # Match every registered person in body & notes
        for pkey, person in people_reg.items():
            t_cnt, t_spans = _count_person_in_text(person, body_text, body_full_spans)
            n_cnt, n_spans = _count_person_in_text(person, notes_text, notes_full_spans)
            # If multiple registered people share a surname and this person had zero full-name mentions anywhere in unit,
            # skip bare surname attribution unless they are the only one with a thinker_id
            if surname_counts.get(person["surname"].lower(), 1) > 1:
                if t_cnt > 0 and not any(sp[2] for sp in t_spans) and not person["thinker_id"]:
                    t_cnt, t_spans = 0, []
                if n_cnt > 0 and not any(sp[2] for sp in n_spans) and not person["thinker_id"]:
                    n_cnt, n_spans = 0, []

            # Attribute \cite{...} citations for this person
            cite_in_body_notes = 0
            for ck, is_citet in body_cite_keys:
                if pkey in bibkey_to_people.get(ck, []):
                    if is_citet and t_cnt == 0:
                        t_cnt += 1
                    elif not is_citet:
                        cite_in_body_notes += 1
            for ck in notes_cite_keys:
                if pkey in bibkey_to_people.get(ck, []):
                    n_cnt += 1

            total_notes = n_cnt + cite_in_body_notes
            if t_cnt == 0 and total_notes == 0:
                continue

            quotes: List[Dict[str, Any]] = []
            for s, e, is_full in t_spans[:3]:
                quotes.append({
                    "where": "text",
                    "is_full_name": is_full,
                    "excerpt": _extract_sentences_around(body_text, s, e, 130),
                })
            for s, e, is_full in n_spans[:2]:
                quotes.append({
                    "where": "note",
                    "is_full_name": is_full,
                    "excerpt": _extract_sentences_around(notes_text, s, e, 130),
                })

            p_cells.setdefault(pkey, {})[u_idx] = {
                "unit_idx": u_idx,
                "text": t_cnt,
                "notes": total_notes,
                "introduced": False,
                "missing_intro": False,
                "first_span_is_full": t_spans[0][2] if t_spans else False,
                "first_span_context": _extract_sentences_around(body_text, t_spans[0][0], t_spans[0][1], 190) if t_spans else "",
                "quotes": quotes,
            }

        units_meta.append({
            "id": str(sec.get("id") or f"u{u_idx}"),
            "index": u_idx,
            "part": part,
            "short_label": short_label,
            "title": title,
            "word_count": word_count,
            "persons_in_text": 0,
            "new_persons_here": 0,
            "introduced_here": 0,
            "missing_intro_here": 0,
            "notes_only_here": 0,
            "names_per_1k": 0.0,
            "density_alarm": False,
            "unresolved_cites": sorted(set(unit_unresolved_keys.get(u_idx, []))),
        })

    # Post-process each person: entrance unit, introduction quality, editorial findings & alarms
    persons_out: List[Dict[str, Any]] = []
    for pkey, unit_map in p_cells.items():
        person = people_reg[pkey]
        text_units = sorted(u for u, c in unit_map.items() if c["text"] > 0)
        all_units = sorted(unit_map.keys())
        text_total = sum(c["text"] for c in unit_map.values())
        notes_total = sum(c["notes"] for c in unit_map.values())

        first_text_idx: Optional[int] = text_units[0] if text_units else None
        intro_idx: Optional[int] = None
        missing_intro_idx: Optional[int] = None

        findings: List[Dict[str, Any]] = []

        if first_text_idx is not None:
            first_cell = unit_map[first_text_idx]
            ctx = first_cell.get("first_span_context") or ""
            is_full = bool(first_cell.get("first_span_is_full"))
            has_cue = bool(INTRO_CUES_RE.search(ctx))

            # Morozov introduction rule: first mention in text must frame who the person is
            if is_full and has_cue:
                first_cell["introduced"] = True
                intro_idx = first_text_idx
                units_meta[first_text_idx]["introduced_here"] += 1
            else:
                first_cell["missing_intro"] = True
                missing_intro_idx = first_text_idx
                units_meta[first_text_idx]["missing_intro_here"] += 1
                reason = (
                    f"First named in {units_meta[first_text_idx]['title']} by surname alone without introducing who they are."
                    if not is_full
                    else f"First named in {units_meta[first_text_idx]['title']} with no framing of their role, work, or intellectual context."
                )
                findings.append({
                    "id": f"{pkey}-missing-intro",
                    "kind": "missing_intro",
                    "severity": "alarm",
                    "unit_idx": first_text_idx,
                    "unit_label": units_meta[first_text_idx]["short_label"],
                    "message": reason,
                    "quote": ctx[:240],
                })

            units_meta[first_text_idx]["new_persons_here"] += 1

            # Check for a long gap (4+ chapters absent) followed by bare surname reappearance
            for prev_u, next_u in zip(text_units, text_units[1:]):
                if next_u - prev_u >= 4 and not unit_map[next_u].get("first_span_is_full"):
                    findings.append({
                        "id": f"{pkey}-gap-{next_u}",
                        "kind": "long_gap",
                        "severity": "finding",
                        "unit_idx": next_u,
                        "unit_label": units_meta[next_u]["short_label"],
                        "message": f"Reappears in {units_meta[next_u]['title']} after a {next_u - prev_u}-unit gap by surname only — consider a brief reminder.",
                        "quote": (unit_map[next_u].get("first_span_context") or "")[:220],
                    })
                    break

            # Check notes-heavy imbalance (cited much more in footnotes than explained in prose)
            if notes_total >= max(4, text_total * 2) and text_total <= 2:
                findings.append({
                    "id": f"{pkey}-notes-imbalance",
                    "kind": "notes_imbalance",
                    "severity": "finding",
                    "unit_idx": first_text_idx,
                    "unit_label": units_meta[first_text_idx]["short_label"],
                    "message": f"Heavy footnote footprint ({notes_total} in notes vs. {text_total} in text) — verify whether key argument belongs in main prose.",
                    "quote": "",
                })
        else:
            # Notes-only person
            if notes_total >= 2 and len(all_units) >= 2:
                u0 = all_units[0]
                findings.append({
                    "id": f"{pkey}-notes-only-recurring",
                    "kind": "notes_only",
                    "severity": "finding",
                    "unit_idx": u0,
                    "unit_label": units_meta[u0]["short_label"],
                    "message": f"Cited {notes_total}× across {len(all_units)} units in footnotes only, never named in the text.",
                    "quote": (unit_map[u0]["quotes"][0]["excerpt"] if unit_map[u0]["quotes"] else "")[:220],
                })

        # Update per-unit aggregates
        for u_idx, c in unit_map.items():
            if c["text"] > 0:
                units_meta[u_idx]["persons_in_text"] += 1
            elif c["notes"] > 0:
                units_meta[u_idx]["notes_only_here"] += 1

        # Exact Morozov main cast definition: "named three times or more in the text, or in the text of two units or more"
        main_cast = (text_total >= 3) or (len(text_units) >= 2)

        sr = signoffs.get(pkey) or {}
        signed_off = bool(sr.get("signed_off"))
        active_findings = [] if signed_off else findings
        has_alarm = any(f["severity"] == "alarm" for f in active_findings)

        # Clean cell dict for JSON
        clean_cells: Dict[str, Any] = {}
        for u_idx, c in unit_map.items():
            clean_cells[str(u_idx)] = {
                "text": c["text"],
                "notes": c["notes"],
                "introduced": c["introduced"],
                "missing_intro": c["missing_intro"],
                "quotes": c["quotes"],
            }

        persons_out.append({
            "key": pkey,
            "thinker_id": person["thinker_id"],
            "name": person["name"],
            "kind": person["kind"],
            "affiliation": person["affiliation"],
            "text_mentions": text_total,
            "notes_mentions": notes_total,
            "units_count": len(all_units),
            "text_units_count": len(text_units),
            "first_text_unit_idx": first_text_idx,
            "first_text_unit_title": units_meta[first_text_idx]["title"] if first_text_idx is not None else "",
            "intro_unit_idx": intro_idx,
            "intro_unit_title": units_meta[intro_idx]["title"] if intro_idx is not None else "",
            "missing_intro_unit_idx": missing_intro_idx,
            "main_cast": main_cast,
            "findings": findings,
            "findings_count": len(active_findings),
            "total_findings_count": len(findings),
            "has_alarm": has_alarm,
            "signed_off": signed_off,
            "signed_off_at": sr.get("signed_off_at") or "",
            "review_note": sr.get("note") or "",
            "cells": clean_cells,
        })

    # Compute names_per_1k and density_alarm per unit
    for u in units_meta:
        u["names_per_1k"] = round((u["persons_in_text"] / max(u["word_count"], 1)) * 1000.0, 1)
    if units_meta:
        # Flag chapters exceeding 25 names/1k (for concise drafts) or >6.0 names/1k (for full-length chapters)
        avg_words = sum(u["word_count"] for u in units_meta) / len(units_meta)
        threshold = 6.0 if avg_words >= 800 else max(18.0, sorted(u["names_per_1k"] for u in units_meta)[int(len(units_meta) * 0.8)])
        for u in units_meta:
            if u["persons_in_text"] >= 4 and (u["names_per_1k"] >= threshold or u["missing_intro_here"] > 0):
                u["density_alarm"] = True

    # Default sort: mentions in text descending, then notes, then name
    persons_out.sort(key=lambda p: (-p["text_mentions"], -p["notes_mentions"], p["name"].lower()))

    in_text_cnt = sum(1 for p in persons_out if p["text_mentions"] > 0)
    notes_only_cnt = sum(1 for p in persons_out if p["text_mentions"] == 0 and p["notes_mentions"] > 0)
    need_work_cnt = sum(1 for p in persons_out if p["findings_count"] > 0)
    main_cast_cnt = sum(1 for p in persons_out if p["main_cast"])
    kind_counts = {
        "all": len(persons_out),
        "thinker": sum(1 for p in persons_out if p["kind"] == "thinker"),
        "figure": sum(1 for p in persons_out if p["kind"] == "figure"),
        "critic": sum(1 for p in persons_out if p["kind"] == "critic"),
    }

    latest_signoff = max((sr.get("signed_off_at") or "" for sr in signoffs.values() if sr.get("signed_off")), default="")
    now_str = datetime.now().strftime("%d %b %Y, %H:%M")
    read_hm = datetime.now().strftime("%H:%M")

    return {
        "draft": {
            "id": int(draft["id"]),
            "title": draft["title"],
            "target_venue": draft["target_venue"],
            "total_words": sum(u["word_count"] for u in units_meta),
            "units_total": len(units_meta),
        },
        "summary": {
            "persons_named": len(persons_out),
            "in_text": in_text_cnt,
            "in_notes_only": notes_only_cnt,
            "need_work": need_work_cnt,
            "main_cast_count": main_cast_cnt,
            "kinds": kind_counts,
            "counted_at": now_str,
            "read_at": read_hm,
            "signed_off_at": latest_signoff or read_hm,
        },
        "units": units_meta,
        "persons": persons_out,
    }


def set_person_signoff(
    conn: sqlite3.Connection,
    draft_id: int,
    person_key: str,
    signed_off: bool,
    note: str = "",
) -> Dict[str, Any]:
    _ensure_review_table(conn)
    ts = datetime.now().strftime("%H:%M") if signed_off else ""
    conn.execute(
        """INSERT INTO manuscript_person_reviews (draft_id, person_key, signed_off, signed_off_at, note)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(draft_id, person_key) DO UPDATE SET
             signed_off = excluded.signed_off,
             signed_off_at = excluded.signed_off_at,
             note = CASE WHEN excluded.note != '' THEN excluded.note ELSE manuscript_person_reviews.note END""",
        (draft_id, person_key, 1 if signed_off else 0, ts, note),
    )
    return analyze_manuscript_citations(conn, draft_id)
