-- Stacks & Referee ML / ICLR Research OS — Cloudflare D1 Schema

CREATE TABLE IF NOT EXISTS thinkers (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    entity_type TEXT NOT NULL DEFAULT 'author',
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
    parent_id INTEGER
);

CREATE TABLE IF NOT EXISTS school_members (
    school_id INTEGER NOT NULL,
    thinker_id INTEGER NOT NULL,
    circle TEXT DEFAULT 'member',
    PRIMARY KEY (school_id, thinker_id)
);

CREATE TABLE IF NOT EXISTS works (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bib_key TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    slug TEXT NOT NULL UNIQUE,
    year INTEGER NOT NULL,
    venue TEXT DEFAULT '',
    venue_tier TEXT DEFAULT 'conference',
    work_type TEXT DEFAULT 'conference',
    kind TEXT DEFAULT 'primary',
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
    read_status TEXT DEFAULT 'parsed',
    opened_count INTEGER DEFAULT 0,
    starred INTEGER DEFAULT 0,
    citation_count INTEGER DEFAULT 0,
    declared_ref_count INTEGER DEFAULT 0,
    extracted_ref_count INTEGER DEFAULT 0,
    unresolved_ref_count INTEGER DEFAULT 0,
    verification_status TEXT DEFAULT 'ok',
    referee_status TEXT DEFAULT 'accepted',
    editions_count INTEGER DEFAULT 1,
    added_at TEXT DEFAULT '',
    tags_json TEXT DEFAULT '[]',
    collections_json TEXT DEFAULT '[]',
    tldr TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS work_authors (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    work_id INTEGER NOT NULL,
    thinker_id INTEGER,
    author_name TEXT NOT NULL,
    author_order INTEGER DEFAULT 0,
    role TEXT DEFAULT 'author'
);

CREATE INDEX IF NOT EXISTS idx_wa_work ON work_authors(work_id);
CREATE INDEX IF NOT EXISTS idx_wa_thinker ON work_authors(thinker_id);

CREATE TABLE IF NOT EXISTS citation_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    citing_work_id INTEGER NOT NULL,
    cited_work_id INTEGER,
    cited_thinker_id INTEGER,
    cited_author_name TEXT NOT NULL,
    cited_title TEXT NOT NULL,
    cited_year INTEGER DEFAULT 0,
    where_loc TEXT DEFAULT 'in_text',
    how_cited TEXT DEFAULT 'explicit',
    stance TEXT DEFAULT 'cites',
    engagement_depth TEXT DEFAULT 'supporting',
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

CREATE TABLE IF NOT EXISTS epistemic_relations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thinker_id INTEGER NOT NULL,
    relation_type TEXT NOT NULL,
    target_label TEXT NOT NULL,
    target_thinker_id INTEGER,
    count INTEGER DEFAULT 1,
    work_ids_json TEXT DEFAULT '[]',
    notes TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS debates_positions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    thinker_id INTEGER NOT NULL,
    category TEXT NOT NULL DEFAULT 'debate',
    group_title TEXT DEFAULT '',
    title TEXT NOT NULL,
    status TEXT DEFAULT 'developed',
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
    status TEXT NOT NULL DEFAULT 'active',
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
    source_thinker_id INTEGER NOT NULL,
    school_id INTEGER,
    title TEXT NOT NULL,
    phrase TEXT NOT NULL,
    plan_markdown TEXT DEFAULT '',
    cohort_memo_markdown TEXT DEFAULT '',
    status TEXT DEFAULT 'active',
    created_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS cohort_members (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    cohort_id INTEGER NOT NULL,
    member_thinker_id INTEGER NOT NULL,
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
    bundle_id INTEGER NOT NULL,
    work_id INTEGER NOT NULL,
    section_group TEXT DEFAULT '1. Core Papers',
    section_order INTEGER DEFAULT 1,
    item_order INTEGER DEFAULT 1,
    note TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS memos_essays (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    source_thinker_id INTEGER,
    target_thinker_id INTEGER,
    title TEXT NOT NULL,
    content_markdown TEXT NOT NULL,
    versions_count INTEGER DEFAULT 1,
    model_used TEXT DEFAULT 'workers-ai',
    updated_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS saved_views (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    query_json TEXT DEFAULT '{}',
    result_count INTEGER DEFAULT 0,
    updated_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS iclr_drafts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    target_venue TEXT DEFAULT 'ICLR 2027 (Oral Target)',
    track TEXT DEFAULT 'Sequence Modeling, Efficient Architectures & Theory',
    abstract TEXT DEFAULT '',
    sections_json TEXT DEFAULT '[]',
    target_thinker_ids_json TEXT DEFAULT '[]',
    reproducibility_json TEXT DEFAULT '[]',
    updated_at TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS iclr_claims (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draft_id INTEGER NOT NULL,
    section TEXT NOT NULL,
    claim_text TEXT NOT NULL,
    claim_type TEXT DEFAULT 'empirical',
    evidence_status TEXT DEFAULT 'unverified',
    linked_work_ids_json TEXT DEFAULT '[]',
    proof_or_exp_ref TEXT DEFAULT '',
    verification_note TEXT DEFAULT ''
);

CREATE TABLE IF NOT EXISTS iclr_reviews (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draft_id INTEGER NOT NULL,
    dimension TEXT NOT NULL,
    severity TEXT DEFAULT 'major',
    attack_text TEXT NOT NULL,
    defense_text TEXT DEFAULT '',
    linked_work_ids_json TEXT DEFAULT '[]',
    resolved INTEGER DEFAULT 0
);

CREATE TABLE IF NOT EXISTS triage_items (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    research_question TEXT NOT NULL,
    work_id INTEGER,
    score REAL DEFAULT 0.0,
    status TEXT DEFAULT 'parked',
    rationale TEXT DEFAULT '',
    created_at TEXT DEFAULT ''
);

-- Graph-Grounded ML Research Chatbot history & daily Workers AI neuron guard
CREATE TABLE IF NOT EXISTS chat_messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    session_id TEXT NOT NULL DEFAULT 'default',
    role TEXT NOT NULL, -- user | assistant
    content TEXT NOT NULL,
    tools_used_json TEXT DEFAULT '[]',
    evidence_json TEXT DEFAULT '{}',
    model_used TEXT DEFAULT '',
    neurons_used INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_chat_session ON chat_messages(session_id, id);

CREATE TABLE IF NOT EXISTS ai_usage_day (
    day TEXT PRIMARY KEY,
    calls INTEGER NOT NULL DEFAULT 0,
    neurons INTEGER NOT NULL DEFAULT 0
);
