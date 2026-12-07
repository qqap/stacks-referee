import json
import os
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Any, Generator

ROOT_DIR = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT_DIR / "data"
PDF_DIR = DATA_DIR / "pdfs"
DB_PATH = Path(os.environ.get("STACKS_DB_PATH", str(DATA_DIR / "stacks_iclr.db")))

DATA_DIR.mkdir(parents=True, exist_ok=True)
PDF_DIR.mkdir(parents=True, exist_ok=True)


def get_connection() -> sqlite3.Connection:
    conn = sqlite3.connect(str(DB_PATH), check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    return conn


@contextmanager
def db_session() -> Generator[sqlite3.Connection, None, None]:
    conn = get_connection()
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS thinkers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    entity_type TEXT NOT NULL DEFAULT 'author', -- author | paradigm | draft
    years_active TEXT DEFAULT '',
    affiliation TEXT DEFAULT '',
    bio TEXT DEFAULT '',
    aliases_json TEXT DEFAULT '[]',
    tags_json TEXT DEFAULT '[]',
    works_expected INTEGER DEFAULT 0,
    works_harvested INTEGER DEFAULT 0,
    citations_expected INTEGER DEFAULT 0,
    citations_harvested INTEGER DEFAULT 0,
    openalex_id TEXT DEFAULT '',
    semantic_scholar_id TEXT DEFAULT '',
    watching INTEGER DEFAULT 0,
    verified_ok INTEGER DEFAULT 1,
    last_audited_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS schools (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    color TEXT DEFAULT '#6366f1',
    discipline TEXT DEFAULT 'Machine Learning',
    tradition TEXT DEFAULT '',
    description TEXT DEFAULT '',
    parent_id INTEGER REFERENCES schools(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS school_members (
    school_id INTEGER NOT NULL REFERENCES schools(id) ON DELETE CASCADE,
    thinker_id INTEGER NOT NULL REFERENCES thinkers(id) ON DELETE CASCADE,
    circle TEXT DEFAULT 'member', -- founder | core | major | member | associate
    PRIMARY KEY (school_id, thinker_id)
);

CREATE TABLE IF NOT EXISTS works (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bib_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    year INTEGER NOT NULL,
    venue TEXT DEFAULT '',
    venue_tier TEXT DEFAULT 'conference', -- oral | spotlight | poster | journal | preprint | workshop | survey | blog
    work_type TEXT DEFAULT 'conference', -- conference | preprint | article | chapter | book | workshop | survey | blog | interview
    kind TEXT DEFAULT 'primary', -- primary | analysis | review | press
    arxiv_id TEXT DEFAULT '',
    doi TEXT DEFAULT '',
    openalex_id TEXT DEFAULT '',
    url TEXT DEFAULT '',
    pdf_path TEXT DEFAULT '',
    abstract TEXT DEFAULT '',
    full_text TEXT DEFAULT '',
    sections_json TEXT DEFAULT '[]',
    language TEXT DEFAULT 'EN',
    held INTEGER DEFAULT 1,
    read_status TEXT DEFAULT 'parsed', -- unread | parsed | verified
    opened_count INTEGER DEFAULT 0,
    starred INTEGER DEFAULT 0,
    citation_count INTEGER DEFAULT 0,
    declared_ref_count INTEGER DEFAULT 0,
    extracted_ref_count INTEGER DEFAULT 0,
    unresolved_ref_count INTEGER DEFAULT 0,
    verification_status TEXT DEFAULT 'ok', -- ok | warning | pending
    referee_status TEXT DEFAULT 'accepted', -- accepted | uncertain | rejected
    editions_count INTEGER DEFAULT 1,
    added_at TEXT DEFAULT '',
    tags_json TEXT DEFAULT '[]',
    collections_json TEXT DEFAULT '[]',
    tldr TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS work_authors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    thinker_id INTEGER REFERENCES thinkers(id) ON DELETE SET NULL,
    author_name TEXT NOT NULL,
    author_order INTEGER DEFAULT 0,
    role TEXT DEFAULT 'author'
);

CREATE INDEX IF NOT EXISTS idx_work_authors_work ON work_authors(work_id);
CREATE INDEX IF NOT EXISTS idx_work_authors_thinker ON work_authors(thinker_id);

CREATE TABLE IF NOT EXISTS citation_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    citing_work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    cited_work_id INTEGER REFERENCES works(id) ON DELETE SET NULL,
    cited_thinker_id INTEGER REFERENCES thinkers(id) ON DELETE SET NULL,
    cited_author_name TEXT NOT NULL,
    cited_title TEXT NOT NULL,
    cited_year INTEGER DEFAULT 0,
    where_loc TEXT DEFAULT 'in_text', -- in_text | related_work | method | experiments | proofs | footnotes | appendix | reference_list
    how_cited TEXT DEFAULT 'explicit', -- explicit | parenthetical | baseline_table | not_named
    stance TEXT DEFAULT 'cites', -- builds_on | criticizes | baseline | evidence | ally | comparison | theorem | subject | refutes | cites
    engagement_depth TEXT DEFAULT 'supporting', -- central | substantive | supporting | passing | undetermined
    page_num INTEGER DEFAULT 1,
    section_name TEXT DEFAULT '',
    quote_passage TEXT DEFAULT '',
    context_before TEXT DEFAULT '',
    context_after TEXT DEFAULT '',
    note_text TEXT DEFAULT '',
    explanation TEXT DEFAULT '',
    resolved INTEGER DEFAULT 1,
    verified INTEGER DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_ce_citing ON citation_events(citing_work_id);
CREATE INDEX IF NOT EXISTS idx_ce_cited_work ON citation_events(cited_work_id);
CREATE INDEX IF NOT EXISTS idx_ce_cited_thinker ON citation_events(cited_thinker_id);

CREATE TABLE IF NOT EXISTS engagement_assessments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_thinker_id INTEGER NOT NULL REFERENCES thinkers(id) ON DELETE CASCADE,
    target_thinker_id INTEGER REFERENCES thinkers(id) ON DELETE CASCADE,
    target_work_id INTEGER REFERENCES works(id) ON DELETE CASCADE,
    depth TEXT NOT NULL DEFAULT 'supporting',
    rationale TEXT DEFAULT '',
    key_event_ids_json TEXT DEFAULT '[]',
    updated_at TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_ea_source ON engagement_assessments(source_thinker_id);

CREATE TABLE IF NOT EXISTS epistemic_relations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thinker_id INTEGER NOT NULL REFERENCES thinkers(id) ON DELETE CASCADE,
    relation_type TEXT NOT NULL, -- defines | criticizes | builds_on | answers
    target_label TEXT NOT NULL,
    target_thinker_id INTEGER REFERENCES thinkers(id) ON DELETE SET NULL,
    count INTEGER DEFAULT 1,
    work_ids_json TEXT DEFAULT '[]',
    notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS debates_positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thinker_id INTEGER NOT NULL REFERENCES thinkers(id) ON DELETE CASCADE,
    category TEXT NOT NULL DEFAULT 'debate', -- debate | position_shift | objection | our_delta
    group_title TEXT DEFAULT '',
    title TEXT NOT NULL,
    status TEXT DEFAULT 'developed', -- developed | sharpened | contested | refuted | shifted | open
    summary TEXT NOT NULL,
    shift_from TEXT DEFAULT '',
    shift_to TEXT DEFAULT '',
    years_json TEXT DEFAULT '[]',
    positions_count INTEGER DEFAULT 1,
    objections_count INTEGER DEFAULT 0,
    supporting_work_ids_json TEXT DEFAULT '[]',
    refuting_work_ids_json TEXT DEFAULT '[]',
    updated_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS hypotheses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    code TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    claim TEXT NOT NULL,
    falsification_criterion TEXT NOT NULL,
    assumptions_json TEXT DEFAULT '[]',
    competing_explanations TEXT DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active', -- active | sharpened | contested | killed | proven
    kill_reason TEXT DEFAULT '',
    confidence REAL DEFAULT 0.5,
    supporting_evidence_json TEXT DEFAULT '[]',
    contradicting_evidence_json TEXT DEFAULT '[]',
    scoop_risk_json TEXT DEFAULT '[]',
    linked_draft_section TEXT DEFAULT '',
    created_at TEXT DEFAULT '',
    updated_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS cohorts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    source_thinker_id INTEGER NOT NULL REFERENCES thinkers(id) ON DELETE CASCADE,
    school_id INTEGER REFERENCES schools(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    phrase TEXT NOT NULL,
    plan_markdown TEXT DEFAULT '',
    cohort_memo_markdown TEXT DEFAULT '',
    status TEXT DEFAULT 'active',
    created_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS cohort_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cohort_id INTEGER NOT NULL REFERENCES cohorts(id) ON DELETE CASCADE,
    member_thinker_id INTEGER NOT NULL REFERENCES thinkers(id) ON DELETE CASCADE,
    circle TEXT DEFAULT 'member',
    referee_status TEXT DEFAULT 'in cohort school · core',
    lens_accuracy INTEGER DEFAULT 0,
    lens_reception INTEGER DEFAULT 0,
    lens_baselines INTEGER DEFAULT 0,
    executor TEXT DEFAULT 'memo lane',
    struck INTEGER DEFAULT 0,
    dossier_status TEXT DEFAULT 'waiting',
    dossier_markdown TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS bundles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    color TEXT DEFAULT '#6366f1',
    description TEXT DEFAULT '',
    stale INTEGER DEFAULT 0,
    wanted_json TEXT DEFAULT '[]',
    updated_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS bundle_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bundle_id INTEGER NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
    work_id INTEGER NOT NULL REFERENCES works(id) ON DELETE CASCADE,
    section_group TEXT DEFAULT '1. Core Papers',
    section_order INTEGER DEFAULT 1,
    item_order INTEGER DEFAULT 1,
    note TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS memos_essays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL, -- universe_essay | shared_essay | citation_memo | cohort_memo | triage_note
    source_thinker_id INTEGER REFERENCES thinkers(id) ON DELETE CASCADE,
    target_thinker_id INTEGER REFERENCES thinkers(id) ON DELETE SET NULL,
    title TEXT NOT NULL,
    content_markdown TEXT NOT NULL,
    versions_count INTEGER DEFAULT 1,
    model_used TEXT DEFAULT 'deterministic-synthesizer',
    updated_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS saved_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL, -- project | view | saved_search | recent_search
    name TEXT NOT NULL,
    query_json TEXT DEFAULT '{}',
    result_count INTEGER DEFAULT 0,
    updated_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS iclr_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    target_venue TEXT DEFAULT 'ICLR 2027 (Oral Target)',
    track TEXT DEFAULT 'Representation Learning / Reasoning & Sequence Modeling',
    abstract TEXT DEFAULT '',
    sections_json TEXT DEFAULT '[]',
    target_thinker_ids_json TEXT DEFAULT '[]',
    reproducibility_json TEXT DEFAULT '[]',
    updated_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS iclr_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draft_id INTEGER NOT NULL REFERENCES iclr_drafts(id) ON DELETE CASCADE,
    section TEXT NOT NULL,
    claim_text TEXT NOT NULL,
    claim_type TEXT DEFAULT 'empirical', -- theoretical | empirical | novelty | related_work
    evidence_status TEXT DEFAULT 'unverified', -- verified | needs_ablation | needs_proof | contested | unverified
    linked_work_ids_json TEXT DEFAULT '[]',
    proof_or_exp_ref TEXT DEFAULT '',
    verification_note TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS iclr_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draft_id INTEGER NOT NULL REFERENCES iclr_drafts(id) ON DELETE CASCADE,
    dimension TEXT NOT NULL, -- soundness | presentation | contribution | novelty | baselines | theory | reproducibility
    severity TEXT DEFAULT 'major', -- killer | major | minor
    attack_text TEXT NOT NULL,
    defense_text TEXT DEFAULT '',
    linked_work_ids_json TEXT DEFAULT '[]',
    resolved INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS triage_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    research_question TEXT NOT NULL,
    work_id INTEGER REFERENCES works(id) ON DELETE CASCADE,
    score REAL DEFAULT 0.0,
    status TEXT DEFAULT 'parked', -- parked | essential | rejected
    rationale TEXT DEFAULT '',
    created_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL DEFAULT 'default',
    role TEXT NOT NULL,
    content TEXT NOT NULL,
    thoughts TEXT DEFAULT '',
    tools_used_json TEXT DEFAULT '[]',
    evidence_json TEXT DEFAULT '{}',
    model_used TEXT DEFAULT '',
    created_at TEXT DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_chat_session ON chat_messages(session_id, id);

CREATE VIRTUAL TABLE IF NOT EXISTS works_fts USING fts5(
    work_id UNINDEXED,
    title,
    abstract,
    full_text,
    authors,
    venue,
    tags,
    tokenize = 'porter unicode61'
);

CREATE TABLE IF NOT EXISTS manuscript_person_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draft_id INTEGER NOT NULL,
    person_key TEXT NOT NULL,
    signed_off INTEGER DEFAULT 0,
    signed_off_at TEXT DEFAULT '',
    note TEXT DEFAULT '',
    UNIQUE(draft_id, person_key)
);

CREATE VIRTUAL TABLE IF NOT EXISTS passages_fts USING fts5(
    event_id UNINDEXED,
    citing_work_id UNINDEXED,
    cited_author_name,
    cited_title,
    quote_passage,
    context_before,
    context_after,
    note_text,
    tokenize = 'porter unicode61'
);
"""


def init_db() -> None:
    with db_session() as conn:
        conn.executescript(SCHEMA_SQL)


def rebuild_fts(conn: sqlite3.Connection) -> None:
    conn.execute("DELETE FROM works_fts;")
    rows = conn.execute(
        """
        SELECT w.id, w.title, w.abstract, w.full_text, w.venue, w.tags_json,
               COALESCE(GROUP_CONCAT(wa.author_name, ', '), '') AS authors
        FROM works w
        LEFT JOIN work_authors wa ON wa.work_id = w.id
        GROUP BY w.id
        """
    ).fetchall()
    for r in rows:
        tags = " ".join(json.loads(r["tags_json"] or "[]"))
        conn.execute(
            "INSERT INTO works_fts (work_id, title, abstract, full_text, authors, venue, tags) VALUES (?, ?, ?, ?, ?, ?, ?)",
            (r["id"], r["title"], r["abstract"], r["full_text"], r["authors"], r["venue"], tags),
        )

    conn.execute("DELETE FROM passages_fts;")
    ce_rows = conn.execute(
        """
        SELECT id, citing_work_id, cited_author_name, cited_title, quote_passage, context_before, context_after, note_text
        FROM citation_events
        """
    ).fetchall()
    for r in ce_rows:
        conn.execute(
            """INSERT INTO passages_fts (event_id, citing_work_id, cited_author_name, cited_title, quote_passage, context_before, context_after, note_text)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                r["id"],
                r["citing_work_id"],
                r["cited_author_name"],
                r["cited_title"],
                r["quote_passage"],
                r["context_before"],
                r["context_after"],
                r["note_text"],
            ),
        )


def json_loads(val: Any, default: Any) -> Any:
    if val is None or val == "":
        return default
    if isinstance(val, (list, dict)):
        return val
    try:
        return json.loads(val)
    except Exception:
        return default
