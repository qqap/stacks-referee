from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class ClaimVerifyRequest(BaseModel):
    passage: str
    thinker_id: Optional[int] = None
    work_id: Optional[int] = None


class HypothesisCreate(BaseModel):
    code: str = ""
    title: str
    claim: str
    falsification_criterion: str
    assumptions: List[str] = Field(default_factory=list)
    competing_explanations: str = ""
    linked_draft_section: str = ""


class HypothesisUpdate(BaseModel):
    title: Optional[str] = None
    claim: Optional[str] = None
    falsification_criterion: Optional[str] = None
    assumptions: Optional[List[str]] = None
    competing_explanations: Optional[str] = None
    status: Optional[str] = None
    kill_reason: Optional[str] = None
    confidence: Optional[float] = None
    linked_draft_section: Optional[str] = None


class BundleCreate(BaseModel):
    name: str
    color: str = "#6366f1"
    description: str = ""
    work_ids: List[int] = Field(default_factory=list)


class BundleItemAdd(BaseModel):
    work_id: int
    section_group: str = "1. Core Papers"
    note: str = ""


class CohortCreate(BaseModel):
    source_thinker_id: int
    school_id: Optional[int] = None
    title: str
    phrase: str
    member_thinker_ids: List[int] = Field(default_factory=list)


class CohortMemberPatch(BaseModel):
    struck: Optional[bool] = None
    lens_accuracy: Optional[bool] = None
    lens_reception: Optional[bool] = None
    lens_baselines: Optional[bool] = None
    executor: Optional[str] = None


class MemoCreate(BaseModel):
    kind: str = "citation_memo"
    source_thinker_id: int
    target_thinker_id: Optional[int] = None
    title: str = ""
    focus_prompt: str = ""


class CrossAnalysisRequest(BaseModel):
    entity_ids: List[int] = Field(default_factory=list)
    school_ids: List[int] = Field(default_factory=list)
    school_cone_ids: List[int] = Field(default_factory=list)  # Schools included with full `+N sub` descendant cone
    venues: List[str] = Field(default_factory=list)
    topic_tags: List[str] = Field(default_factory=list)
    min_entities: int = 2
    mode: str = "all"  # all | strict
    db_filter: str = "all"  # all | in_db | external
    query: str = ""
    sort_by: str = "balance"  # balance | relevance | min_works | thinkers_hit | total_works | citations | year


class SchoolCreate(BaseModel):
    name: str
    description: str = ""
    discipline: str = "Interdisciplinary"
    tradition: str = ""
    color: str = "#6366f1"
    parent_id: Optional[int] = None
    thinker_ids: List[int] = Field(default_factory=list)


class SchoolUpdate(BaseModel):
    name: Optional[str] = None
    description: Optional[str] = None
    discipline: Optional[str] = None
    tradition: Optional[str] = None
    color: Optional[str] = None
    parent_id: Optional[int] = None


class SchoolMemberPatch(BaseModel):
    thinker_id: int
    action: str = "add"  # add | remove
    circle: str = "member"


class LiveSchoolCrossRequest(BaseModel):
    school_ids: List[int] = Field(default_factory=list)
    school_cone_ids: List[int] = Field(default_factory=list)
    entity_ids: List[int] = Field(default_factory=list)


class TriageRequest(BaseModel):
    research_question: str
    work_ids: List[int] = Field(default_factory=list)
    bundle_id: Optional[int] = None


class ArxivIngestRequest(BaseModel):
    arxiv_id_or_url: str
    download_pdf: bool = True
    tags: List[str] = Field(default_factory=list)


class OpenAlexHarvestRequest(BaseModel):
    query: str
    entity_type: str = "author"  # author | topic
    thinker_id: Optional[int] = None
    max_works: int = 20
    harvest_citations: bool = True


class BibtexIngestRequest(BaseModel):
    bibtex: str
    tags: List[str] = Field(default_factory=list)


class DraftUpdate(BaseModel):
    title: Optional[str] = None
    target_venue: Optional[str] = None
    track: Optional[str] = None
    abstract: Optional[str] = None
    sections: Optional[List[Dict[str, Any]]] = None
    target_thinker_ids: Optional[List[int]] = None
    reproducibility: Optional[List[Dict[str, Any]]] = None


class ClaimCreate(BaseModel):
    section: str
    claim_text: str
    claim_type: str = "empirical"
    evidence_status: str = "unverified"
    linked_work_ids: List[int] = Field(default_factory=list)
    proof_or_exp_ref: str = ""
    verification_note: str = ""


class ClaimPatch(BaseModel):
    claim_text: Optional[str] = None
    evidence_status: Optional[str] = None
    linked_work_ids: Optional[List[int]] = None
    proof_or_exp_ref: Optional[str] = None
    verification_note: Optional[str] = None


class ReviewPatch(BaseModel):
    defense_text: Optional[str] = None
    resolved: Optional[bool] = None


class CitationMapSignoff(BaseModel):
    person_key: str
    signed_off: bool = True
    note: str = ""


class SettingsUpdate(BaseModel):
    llm_provider: Optional[str] = None  # none | gemini | openai | anthropic | ollama
    llm_model: Optional[str] = None
    llm_api_key: Optional[str] = None
    ollama_base_url: Optional[str] = None
    openalex_email: Optional[str] = None
    semantic_scholar_api_key: Optional[str] = None
