from typing import Any, Dict, List

from fastapi import APIRouter, HTTPException, Query

from app.db import db_session
from app.models import (
    CrossAnalysisRequest,
    LiveSchoolCrossRequest,
    SchoolCreate,
    SchoolMemberPatch,
    SchoolUpdate,
    TriageRequest,
)
from app.services.referee_engine import (
    _resolve_school_thinkers,
    create_school_record,
    get_referee_entity_hub,
    get_school_detail_hub,
    list_schools_forest,
    patch_school_member,
    run_cross_entity_analysis,
    run_research_triage,
    run_verification_audit,
    update_school_record,
)
from app.services.research_agent import live_openalex_bridging

router = APIRouter(prefix="/api/referee", tags=["referee"])


@router.get("/thinkers/{thinker_id}")
def api_referee_hub(thinker_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return get_referee_entity_hub(conn, thinker_id)
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.get("/schools")
def api_list_schools_forest() -> Dict[str, Any]:
    with db_session() as conn:
        return list_schools_forest(conn)


@router.post("/schools")
def api_create_school(req: SchoolCreate) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return create_school_record(
                conn,
                name=req.name,
                description=req.description,
                discipline=req.discipline,
                tradition=req.tradition,
                color=req.color,
                parent_id=req.parent_id,
                thinker_ids=req.thinker_ids,
            )
        except ValueError as e:
            raise HTTPException(status_code=400, detail=str(e))


@router.get("/schools/{school_id}")
def api_get_school_detail(
    school_id: int,
    include_subschools: bool = Query(True),
) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return get_school_detail_hub(conn, school_id, include_subschools=include_subschools)
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.patch("/schools/{school_id}")
def api_update_school(school_id: int, req: SchoolUpdate) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return update_school_record(conn, school_id, req.model_dump(exclude_none=True))
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.post("/schools/{school_id}/members")
def api_patch_school_member(school_id: int, req: SchoolMemberPatch) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return patch_school_member(conn, school_id, req.thinker_id, req.action, req.circle)
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.post("/cross-analysis")
def api_cross_analysis(req: CrossAnalysisRequest) -> Dict[str, Any]:
    with db_session() as conn:
        return run_cross_entity_analysis(
            conn,
            entity_ids=req.entity_ids,
            school_ids=req.school_ids,
            school_cone_ids=req.school_cone_ids,
            venues=req.venues,
            topic_tags=req.topic_tags,
            min_entities=req.min_entities,
            mode=req.mode,
            db_filter=req.db_filter,
            query=req.query,
            sort_by=req.sort_by,
        )


@router.post("/cross-schools/live")
async def api_live_school_cross(req: LiveSchoolCrossRequest) -> Dict[str, Any]:
    """
    Live OpenAlex 250M+ external bridging paper discovery across selected Schools of Thought
    (resolves representative top thinkers from each school and finds papers citing both traditions).
    """
    rep_names: List[str] = []
    school_labels: List[str] = []
    with db_session() as conn:
        seen_s: set[int] = set()
        targets: List[tuple[int, bool]] = []
        for sid in req.school_cone_ids:
            if sid not in seen_s:
                seen_s.add(sid)
                targets.append((sid, True))
        for sid in req.school_ids:
            if sid not in seen_s:
                seen_s.add(sid)
                targets.append((sid, False))
        for sid, use_cone in targets[:3]:
            srow = conn.execute("SELECT name FROM schools WHERE id = ?", (sid,)).fetchone()
            if not srow:
                continue
            school_labels.append(srow["name"])
            tids, _ = _resolve_school_thinkers(conn, sid, include_subschools=use_cone)
            if not tids:
                tids, _ = _resolve_school_thinkers(conn, sid, include_subschools=True)
            if tids:
                ph = ",".join("?" for _ in tids)
                top_t = conn.execute(
                    f"SELECT name FROM thinkers WHERE id IN ({ph}) ORDER BY citations_harvested DESC LIMIT 1",
                    list(tids),
                ).fetchone()
                if top_t and top_t["name"] not in rep_names:
                    rep_names.append(top_t["name"])
        for tid in req.entity_ids[:2]:
            tr = conn.execute("SELECT name FROM thinkers WHERE id = ?", (tid,)).fetchone()
            if tr and tr["name"] not in rep_names:
                rep_names.append(tr["name"])

    if len(rep_names) < 2:
        return {"schools": school_labels, "resolved_authors": [], "bridging_papers": []}
    live = await live_openalex_bridging(rep_names[:4])
    return {"schools": school_labels, **live}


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
