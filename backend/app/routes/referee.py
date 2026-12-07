from typing import Any, Dict

from fastapi import APIRouter, HTTPException

from app.db import db_session
from app.models import CrossAnalysisRequest, TriageRequest
from app.services.referee_engine import (
    get_referee_entity_hub,
    run_cross_entity_analysis,
    run_research_triage,
    run_verification_audit,
)

router = APIRouter(prefix="/api/referee", tags=["referee"])


@router.get("/thinkers/{thinker_id}")
def api_referee_hub(thinker_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return get_referee_entity_hub(conn, thinker_id)
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.post("/cross-analysis")
def api_cross_analysis(req: CrossAnalysisRequest) -> Dict[str, Any]:
    with db_session() as conn:
        return run_cross_entity_analysis(
            conn,
            entity_ids=req.entity_ids,
            school_ids=req.school_ids,
            min_entities=req.min_entities,
            mode=req.mode,
            db_filter=req.db_filter,
            query=req.query,
            sort_by=req.sort_by,
        )


@router.post("/triage")
def api_research_triage(req: TriageRequest) -> Dict[str, Any]:
    with db_session() as conn:
        return run_research_triage(conn, req.research_question, req.work_ids, req.bundle_id)


@router.get("/verification")
def api_verification_audit() -> Dict[str, Any]:
    with db_session() as conn:
        return run_verification_audit(conn)


@router.post("/thinkers/{thinker_id}/watch")
def api_toggle_watch(thinker_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT watching FROM thinkers WHERE id = ?", (thinker_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Thinker not found")
        nv = 0 if row["watching"] else 1
        conn.execute("UPDATE thinkers SET watching = ? WHERE id = ?", (nv, thinker_id))
        return {"thinker_id": thinker_id, "watching": bool(nv)}
