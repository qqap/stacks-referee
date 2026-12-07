import json
from datetime import datetime
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import StreamingResponse

from app.db import db_session
from app.models import CohortCreate, CohortMemberPatch, MemoCreate
from app.services.citation_engine import (
    explain_citation_event,
    generate_memo_or_essay,
    get_citation_ledger,
    get_citation_universe,
    get_shared_universe,
    stream_explain_citation_event,
    stream_generate_memo_or_essay,
)
from app.services.hypothesis_engine import list_cohorts_for_thinker

router = APIRouter(prefix="/api", tags=["universe"])


def _sse_headers() -> Dict[str, str]:
    return {
        "Cache-Control": "no-cache, no-transform",
        "Connection": "keep-alive",
        "X-Accel-Buffering": "no",
    }


@router.get("/universe/{thinker_id}")
def api_citation_universe(
    thinker_id: int,
    min_events: int = 1,
    include_self: bool = False,
    top_n: int = 60,
    rank_by: str = "engagement_importance",
    year_from: Optional[int] = None,
    year_to: Optional[int] = None,
    work_types: str = "",
    where_locs: str = "",
    how_cited: str = "",
    search_q: str = "",
) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            wt = [x.strip() for x in work_types.split(",") if x.strip()] or None
            wl = [x.strip() for x in where_locs.split(",") if x.strip()] or None
            hc = [x.strip() for x in how_cited.split(",") if x.strip()] or None
            data = get_citation_universe(
                conn,
                thinker_id,
                min_events=min_events,
                include_self=include_self,
                top_n=top_n,
                rank_by=rank_by,
                year_from=year_from,
                year_to=year_to,
                work_types=wt,
                where_locs=wl,
                how_cited=hc,
                search_q=search_q,
            )
            data["cohorts"] = list_cohorts_for_thinker(conn, thinker_id)
            return data
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.get("/universe/{thinker_a_id}/shared/{thinker_b_id}")
def api_shared_universe(
    thinker_a_id: int,
    thinker_b_id: int,
    min_events: int = 1,
    include_self: bool = False,
    top_n: int = 60,
    search_q: str = "",
) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return get_shared_universe(
                conn,
                thinker_a_id,
                thinker_b_id,
                min_events=min_events,
                include_self=include_self,
                top_n=top_n,
                search_q=search_q,
            )
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.get("/ledger/{source_thinker_id}")
def api_citation_ledger(
    source_thinker_id: int,
    target_thinker_id: Optional[int] = None,
    target_author_name: Optional[str] = None,
) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return get_citation_ledger(conn, source_thinker_id, target_thinker_id, target_author_name)
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.post("/events/{event_id}/explain")
async def api_explain_event(event_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return await explain_citation_event(conn, event_id)
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.post("/events/{event_id}/explain/stream")
async def api_explain_event_stream(event_id: int) -> StreamingResponse:
    async def event_gen():
        async for ev in stream_explain_citation_event(event_id):
            yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream", headers=_sse_headers())


@router.post("/memos")
async def api_generate_memo(req: MemoCreate) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return await generate_memo_or_essay(
                conn,
                kind=req.kind,
                source_thinker_id=req.source_thinker_id,
                target_thinker_id=req.target_thinker_id,
                title=req.title,
                focus_prompt=req.focus_prompt,
            )
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.post("/memos/stream")
async def api_generate_memo_stream(req: MemoCreate) -> StreamingResponse:
    async def event_gen():
        async for ev in stream_generate_memo_or_essay(
            kind=req.kind,
            source_thinker_id=req.source_thinker_id,
            target_thinker_id=req.target_thinker_id,
            title=req.title,
            focus_prompt=req.focus_prompt,
        ):
            yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream", headers=_sse_headers())


@router.get("/cohorts/{source_thinker_id}")
def api_get_cohorts(source_thinker_id: int) -> List[Dict[str, Any]]:
    with db_session() as conn:
        return list_cohorts_for_thinker(conn, source_thinker_id)


@router.post("/cohorts")
def api_create_cohort(req: CohortCreate) -> Dict[str, Any]:
    with db_session() as conn:
        member_ids = list(req.member_thinker_ids)
        if not member_ids and req.school_id:
            member_ids = [
                int(r["thinker_id"])
                for r in conn.execute("SELECT thinker_id FROM school_members WHERE school_id = ?", (req.school_id,)).fetchall()
                if int(r["thinker_id"]) != req.source_thinker_id
            ]
        cur = conn.execute(
            """INSERT INTO cohorts (source_thinker_id, school_id, title, phrase, plan_markdown, cohort_memo_markdown, status, created_at)
               VALUES (?, ?, ?, ?, ?, '', 'active', ?)""",
            (
                req.source_thinker_id,
                req.school_id,
                req.title,
                req.phrase,
                f"### Cohort Plan\nTest every member of **{req.phrase}** against the held corpus ledger: verify engagement depth, baseline fairness, and unacknowledged theoretical overlaps.",
                datetime.now().strftime("%Y-%m-%d"),
            ),
        )
        cid = int(cur.lastrowid)
        for tid in member_ids:
            conn.execute(
                """INSERT INTO cohort_members (cohort_id, member_thinker_id, circle, referee_status, lens_accuracy, lens_reception, lens_baselines, executor, struck, dossier_status)
                   VALUES (?, ?, 'member', 'in cohort school · core', 1, 0, 1, 'memo lane', 0, 'waiting')""",
                (cid, tid),
            )
        cohorts = list_cohorts_for_thinker(conn, req.source_thinker_id)
        return next(c for c in cohorts if c["id"] == cid)


@router.patch("/cohorts/{cohort_id}/members/{member_id}")
def api_patch_cohort_member(cohort_id: int, member_id: int, patch: CohortMemberPatch) -> Dict[str, Any]:
    with db_session() as conn:
        row = conn.execute("SELECT cohort_id FROM cohort_members WHERE id = ? AND cohort_id = ?", (member_id, cohort_id)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Cohort member not found")
        updates = []
        vals: List[Any] = []
        if patch.struck is not None:
            updates.append("struck = ?")
            vals.append(1 if patch.struck else 0)
        if patch.lens_accuracy is not None:
            updates.append("lens_accuracy = ?")
            vals.append(1 if patch.lens_accuracy else 0)
        if patch.lens_reception is not None:
            updates.append("lens_reception = ?")
            vals.append(1 if patch.lens_reception else 0)
        if patch.lens_baselines is not None:
            updates.append("lens_baselines = ?")
            vals.append(1 if patch.lens_baselines else 0)
        if patch.executor is not None:
            updates.append("executor = ?")
            vals.append(patch.executor)
        if updates:
            vals.append(member_id)
            conn.execute(f"UPDATE cohort_members SET {', '.join(updates)} WHERE id = ?", vals)
        src_tid = conn.execute("SELECT source_thinker_id FROM cohorts WHERE id = ?", (cohort_id,)).fetchone()["source_thinker_id"]
        return next(c for c in list_cohorts_for_thinker(conn, int(src_tid)) if c["id"] == cohort_id)


@router.post("/cohorts/{cohort_id}/members/{member_id}/dossier")
async def api_run_cohort_dossier(cohort_id: int, member_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        row = conn.execute(
            """SELECT cm.*, c.source_thinker_id, c.phrase
               FROM cohort_members cm JOIN cohorts c ON c.id = cm.cohort_id
               WHERE cm.id = ? AND cm.cohort_id = ?""",
            (member_id, cohort_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Cohort member not found")
        memo = await generate_memo_or_essay(
            conn,
            kind="citation_memo",
            source_thinker_id=int(row["source_thinker_id"]),
            target_thinker_id=int(row["member_thinker_id"]),
            focus_prompt=f"Cohort test dossier for '{row['phrase']}'. Lenses active: accuracy={bool(row['lens_accuracy'])}, reception={bool(row['lens_reception'])}, baselines={bool(row['lens_baselines'])}.",
        )
        conn.execute(
            "UPDATE cohort_members SET dossier_status = 'done', dossier_markdown = ? WHERE id = ?",
            (memo["content_markdown"], member_id),
        )
        return {"member_id": member_id, "dossier_status": "done", "dossier_markdown": memo["content_markdown"], "model_used": memo["model_used"]}


@router.post("/cohorts/{cohort_id}/members/{member_id}/dossier/stream")
async def api_run_cohort_dossier_stream(cohort_id: int, member_id: int) -> StreamingResponse:
    with db_session() as conn:
        row = conn.execute(
            """SELECT cm.*, c.source_thinker_id, c.phrase
               FROM cohort_members cm JOIN cohorts c ON c.id = cm.cohort_id
               WHERE cm.id = ? AND cm.cohort_id = ?""",
            (member_id, cohort_id),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="Cohort member not found")
        src_tid = int(row["source_thinker_id"])
        tgt_tid = int(row["member_thinker_id"])
        focus = (
            f"Cohort test dossier for '{row['phrase']}'. Lenses active: "
            f"accuracy={bool(row['lens_accuracy'])}, reception={bool(row['lens_reception'])}, baselines={bool(row['lens_baselines'])}."
        )

    async def event_gen():
        async for ev in stream_generate_memo_or_essay(
            kind="citation_memo",
            source_thinker_id=src_tid,
            target_thinker_id=tgt_tid,
            focus_prompt=focus,
            cohort_member_id=member_id,
        ):
            yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"

    return StreamingResponse(event_gen(), media_type="text/event-stream", headers=_sse_headers())
