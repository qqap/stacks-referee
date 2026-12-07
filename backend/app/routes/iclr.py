import json
from datetime import datetime
from typing import Any, Dict, List

from fastapi import APIRouter, HTTPException

from app.db import db_session
from app.models import CitationMapSignoff, ClaimCreate, ClaimPatch, DraftUpdate, ReviewPatch
from app.services.iclr_studio import (
    export_iclr_latex_and_bibtex,
    get_iclr_draft_workspace,
    run_adversarial_iclr_review,
)
from app.services.manuscript_citations import analyze_manuscript_citations, set_person_signoff

router = APIRouter(prefix="/api/iclr", tags=["iclr"])


@router.get("/drafts")
def list_drafts() -> List[Dict[str, Any]]:
    with db_session() as conn:
        return [dict(r) for r in conn.execute("SELECT id, title, target_venue, track, updated_at FROM iclr_drafts ORDER BY id ASC").fetchall()]


@router.get("/drafts/{draft_id}")
def get_draft(draft_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return get_iclr_draft_workspace(conn, draft_id)
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.patch("/drafts/{draft_id}")
def update_draft(draft_id: int, req: DraftUpdate) -> Dict[str, Any]:
    with db_session() as conn:
        if not conn.execute("SELECT 1 FROM iclr_drafts WHERE id = ?", (draft_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Draft not found")
        fields = []
        vals: List[Any] = []
        if req.title is not None:
            fields.append("title = ?")
            vals.append(req.title)
        if req.target_venue is not None:
            fields.append("target_venue = ?")
            vals.append(req.target_venue)
        if req.track is not None:
            fields.append("track = ?")
            vals.append(req.track)
        if req.abstract is not None:
            fields.append("abstract = ?")
            vals.append(req.abstract)
        if req.sections is not None:
            fields.append("sections_json = ?")
            vals.append(json.dumps(req.sections))
        if req.target_thinker_ids is not None:
            fields.append("target_thinker_ids_json = ?")
            vals.append(json.dumps(req.target_thinker_ids))
        if req.reproducibility is not None:
            fields.append("reproducibility_json = ?")
            vals.append(json.dumps(req.reproducibility))
        fields.append("updated_at = ?")
        vals.append(datetime.now().strftime("%Y-%m-%d"))
        vals.append(draft_id)
        conn.execute(f"UPDATE iclr_drafts SET {', '.join(fields)} WHERE id = ?", vals)
        return get_iclr_draft_workspace(conn, draft_id)


@router.post("/drafts/{draft_id}/claims")
def add_claim(draft_id: int, req: ClaimCreate) -> Dict[str, Any]:
    with db_session() as conn:
        conn.execute(
            """INSERT INTO iclr_claims (draft_id, section, claim_text, claim_type, evidence_status, linked_work_ids_json, proof_or_exp_ref, verification_note)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?)""",
            (
                draft_id,
                req.section,
                req.claim_text,
                req.claim_type,
                req.evidence_status,
                json.dumps(req.linked_work_ids),
                req.proof_or_exp_ref,
                req.verification_note,
            ),
        )
        return get_iclr_draft_workspace(conn, draft_id)


@router.patch("/claims/{claim_id}")
def patch_claim(claim_id: int, req: ClaimPatch) -> Dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT draft_id FROM iclr_claims WHERE id = ?", (claim_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Claim not found")
        fields = []
        vals: List[Any] = []
        if req.claim_text is not None:
            fields.append("claim_text = ?")
            vals.append(req.claim_text)
        if req.evidence_status is not None:
            fields.append("evidence_status = ?")
            vals.append(req.evidence_status)
        if req.linked_work_ids is not None:
            fields.append("linked_work_ids_json = ?")
            vals.append(json.dumps(req.linked_work_ids))
        if req.proof_or_exp_ref is not None:
            fields.append("proof_or_exp_ref = ?")
            vals.append(req.proof_or_exp_ref)
        if req.verification_note is not None:
            fields.append("verification_note = ?")
            vals.append(req.verification_note)
        if fields:
            vals.append(claim_id)
            conn.execute(f"UPDATE iclr_claims SET {', '.join(fields)} WHERE id = ?", vals)
        return get_iclr_draft_workspace(conn, int(row["draft_id"]))


@router.delete("/claims/{claim_id}")
def delete_claim(claim_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT draft_id FROM iclr_claims WHERE id = ?", (claim_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Claim not found")
        conn.execute("DELETE FROM iclr_claims WHERE id = ?", (claim_id,))
        return get_iclr_draft_workspace(conn, int(row["draft_id"]))


@router.post("/drafts/{draft_id}/adversarial-review")
async def api_adversarial_review(draft_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        res = await run_adversarial_iclr_review(conn, draft_id)
        ws = get_iclr_draft_workspace(conn, draft_id)
        return {**res, "workspace": ws}


@router.patch("/reviews/{review_id}")
def patch_review(review_id: int, req: ReviewPatch) -> Dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT draft_id FROM iclr_reviews WHERE id = ?", (review_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Review item not found")
        fields = []
        vals: List[Any] = []
        if req.defense_text is not None:
            fields.append("defense_text = ?")
            vals.append(req.defense_text)
        if req.resolved is not None:
            fields.append("resolved = ?")
            vals.append(1 if req.resolved else 0)
        if fields:
            vals.append(review_id)
            conn.execute(f"UPDATE iclr_reviews SET {', '.join(fields)} WHERE id = ?", vals)
        return get_iclr_draft_workspace(conn, int(row["draft_id"]))


@router.get("/drafts/{draft_id}/export")
def api_export_draft(draft_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return export_iclr_latex_and_bibtex(conn, draft_id)
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.get("/drafts/{draft_id}/citations-map")
def api_citations_map(draft_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return analyze_manuscript_citations(conn, draft_id)
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.post("/drafts/{draft_id}/citations-map/signoff")
def api_citations_map_signoff(draft_id: int, req: CitationMapSignoff) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return set_person_signoff(conn, draft_id, req.person_key, req.signed_off, req.note)
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))
