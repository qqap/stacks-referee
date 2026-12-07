export const DEPTH_COLORS: Record<string, string> = {
  central: '#5aa0ff',
  substantive: '#3d72c7',
  supporting: '#385587',
  passing: '#2a3954',
  undetermined: '#1b2230',
};

export const STANCE_COLORS: Record<string, string> = {
  builds_on: '#5aa0ff',
  criticizes: '#f43f5e',
  refutes: '#e11d48',
  baseline: '#f59e0b',
  theorem: '#a855f7',
  evidence: '#10b981',
  ally: '#14b8a6',
  comparison: '#38bdf8',
  answers: '#ec4899',
  cites: '#64748b',
};

export interface ThinkerSummary {
  id: number;
  name: string;
  slug: string;
  years_active: string;
  affiliation: string;
  bio: string;
  tags: string[];
  works_expected: number;
  works_harvested: number;
  citations_expected: number;
  citations_harvested: number;
  watching: boolean;
  verified_ok: boolean;
  local_works_count: number;
  incoming_events_count: number;
  outgoing_events_count: number;
}

export interface SchoolSummary {
  id: number;
  name: string;
  slug: string;
  color: string;
  discipline: string;
  tradition: string;
  description: string;
  members_count: number;
}

export interface BundleItem {
  id: number;
  work_id: number;
  bib_key: string;
  title: string;
  authors: string;
  year: number;
  venue: string;
  venue_tier: string;
  held: boolean;
  citation_count: number;
  note: string;
}

export interface Bundle {
  id: number;
  name: string;
  slug: string;
  color: string;
  description: string;
  stale: boolean;
  wanted: { title: string; status: string }[];
  updated_at: string;
  items_count: number;
  groups: { name: string; items: BundleItem[] }[];
}

export interface SavedView {
  id: number;
  kind: 'project' | 'view' | 'saved_search' | 'recent_search';
  name: string;
  query: Record<string, any>;
  result_count: number;
}

export interface BootstrapData {
  counts: {
    works_total: number;
    works_held: number;
    citation_events: number;
    thinkers: number;
    hypotheses_total: number;
    hypotheses_killed: number;
    bundles: number;
    memos: number;
  };
  thinkers: ThinkerSummary[];
  schools: SchoolSummary[];
  bundles: Bundle[];
  saved_views: SavedView[];
  drafts: { id: number; title: string; target_venue: string; track: string; updated_at: string }[];
}

export interface WorkRow {
  id: number;
  bib_key: string;
  title: string;
  year: number;
  venue: string;
  venue_tier: string;
  work_type: string;
  kind: string;
  arxiv_id: string;
  url: string;
  held: boolean;
  read_status: string;
  opened_count: number;
  starred: boolean;
  citation_count: number;
  out_events: number;
  in_events: number;
  bundle_count: number;
  verification_status: string;
  declared_ref_count: number;
  extracted_ref_count: number;
  added_at: string;
  authors: { thinker_id: number | null; name: string }[];
  authors_display: string;
  tags: string[];
  tldr: string;
}

export interface UniverseNode {
  key: string;
  thinker_id: number | null;
  name: string;
  events: number;
  texts_count: number;
  works_cited: number;
  first_year: number;
  last_year: number;
  deepest_engagement: string;
  engagement_score: number;
  depth_counts: Record<string, number>;
  stances: Record<string, number>;
  dominant_stance: string;
  top_work_title: string;
  top_work_year: number;
  blurb: string;
  held: boolean;
  referee: boolean;
  has_memo: boolean;
}

export interface SharedPerson {
  key: string;
  thinker_id: number | null;
  name: string;
  a_events: number;
  a_texts: number;
  a_depth: string;
  b_events: number;
  b_texts: number;
  b_depth: string;
  min_events: number;
  sum_events: number;
  log_ratio: number;
  held: boolean;
  referee: boolean;
  has_memo: boolean;
}

export interface CitationLedgerData {
  source: { id: number; name: string; slug: string };
  target_thinker_id: number | null;
  target_name: string;
  total_events: number;
  total_places: number;
  total_texts: number;
  depth_summary: Record<string, number>;
  where_counts: Record<string, number>;
  how_counts: Record<string, number>;
  stance_counts: Record<string, number>;
  works_by_importance: {
    work_id: number | null;
    title: string;
    year: number;
    depth: string;
    events_count: number;
    texts_count: number;
    rationale: string;
    passages: {
      event_id: number;
      quote: string;
      citing_title: string;
      citing_year: number;
      page_num: number;
      section_name: string;
      stance: string;
    }[];
  }[];
  texts: {
    work_id: number;
    bib_key: string;
    title: string;
    year: number;
    venue: string;
    events: {
      id: number;
      cited_work_id?: number | null;
      cited_title: string;
      cited_year: number;
      where_loc: string;
      how_cited: string;
      stance: string;
      engagement_depth: string;
      page_num: number;
      section_name: string;
      quote_passage: string;
      explanation: string;
      word_count: number;
    }[];
  }[];
  cited_back: {
    checked: boolean;
    events: number;
    texts: number;
    sample_works: { id: number; title: string; year: number; events: number }[];
  };
  memo: any | null;
}

export interface Hypothesis {
  id: number;
  code: string;
  title: string;
  claim: string;
  falsification_criterion: string;
  assumptions: string[];
  competing_explanations: string;
  status: 'active' | 'sharpened' | 'contested' | 'killed' | 'proven';
  kill_reason: string;
  confidence: number;
  supporting_evidence: any[];
  contradicting_evidence: any[];
  scoop_risk: any[];
  linked_draft_section: string;
  created_at: string;
  updated_at: string;
}
