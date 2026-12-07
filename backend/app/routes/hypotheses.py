import json
from datetime import datetime
from typing import Any, Dict, List

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse

from app.db import db_session, json_loads
from app.models import ClaimVerifyRequest, HypothesisCreate, HypothesisUpdate
from app.services.hypothesis_engine import (
    stream_stress_test_hypothesis,
    stream_verify_claim_passage,
    stress_test_hypothesis,
    verify_claim_passage,
)

router = APIRouter(prefix="/api", tags=["hypotheses"])


def _enrich_hypothesis(conn, row) -> Dict[str, Any]:
    def enrich_ev(ev_list):
        out = []
        for item in ev_list:
            wid = item.get("work_id")
            if wid and not item.get("title"):
                w = conn.execute("SELECT bib_key, title, year, venue FROM works WHERE id = ?", (wid,)).fetchone()
                if w:
                    item = {**item, "bib_key": w["bib_key"], "title": w["title"], "year": w["year"], "venue": w["venue"]}
            out.append(item)
        return out

    return {
        "id": row["id"],
        "code": row["code"],
        "title": row["title"],
        "claim": row["claim"],
        "falsification_criterion": row["falsification_criterion"],
        "assumptions": json_loads(row["assumptions_json"], []),
        "competing_explanations": row["competing_explanations"],
        "status": row["status"],
        "kill_reason": row["kill_reason"],
        "confidence": row["confidence"],
        "supporting_evidence": enrich_ev(json_loads(row["supporting_evidence_json"], [])),
        "contradicting_evidence": enrich_ev(json_loads(row["contradicting_evidence_json"], [])),
        "scoop_risk": enrich_ev(json_loads(row["scoop_risk_json"], [])),
        "linked_draft_section": row["linked_draft_section"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


@router.get("/hypotheses")
def list_hypotheses() -> List[Dict[str, Any]]:
    with db_session() as conn:
        rows = conn.execute("SELECT * FROM hypotheses ORDER BY id ASC").fetchall()
        return [_enrich_hypothesis(conn, r) for r in rows]


@router.post("/hypotheses")
def create_hypothesis(req: HypothesisCreate) -> Dict[str, Any]:
    with db_session() as conn:
        cnt = conn.execute("SELECT COUNT(*) AS c FROM hypotheses").fetchone()["c"]
        code = req.code.strip() or f"H{cnt + 1}"
        if conn.execute("SELECT 1 FROM hypotheses WHERE code = ?", (code,)).fetchone():
            code = f"H{cnt + 1}-{datetime.now().strftime('%H%M')}"
        now = datetime.now().strftime("%Y-%m-%d")
        cur = conn.execute(
            """INSERT INTO hypotheses (
                 code, title, claim, falsification_criterion, assumptions_json, competing_explanations,
                 status, kill_reason, confidence, supporting_evidence_json, contradicting_evidence_json,
                 scoop_risk_json, linked_draft_section, created_at, updated_at
               ) VALUES (?, ?, ?, ?, ?, ?, 'active', '', 0.5, '[]', '[]', '[]', ?, ?, ?)""",
            (
                code,
                req.title,
                req.claim,
                req.falsification_criterion,
                json.dumps(req.assumptions),
                req.competing_explanations,
                req.linked_draft_section,
                now,
                now,
            ),
        )
        row = conn.execute("SELECT * FROM hypotheses WHERE id = ?", (cur.lastrowid,)).fetchone()
        return _enrich_hypothesis(conn, row)


@router.patch("/hypotheses/{hypothesis_id}")
def update_hypothesis(hypothesis_id: int, req: HypothesisUpdate) -> Dict[str, Any]:
    with db_session() as conn:
        if not conn.execute("SELECT 1 FROM hypotheses WHERE id = ?", (hypothesis_id,)).fetchone():
            raise HTTPException(status_code=404, detail="Hypothesis not found")
        fields = []
        vals: List[Any] = []
        mapping = {
            "title": req.title,
            "claim": req.claim,
            "falsification_criterion": req.falsification_criterion,
            "competing_explanations": req.competing_explanations,
            "status": req.status,
            "kill_reason": req.kill_reason,
            "confidence": req.confidence,
            "linked_draft_section": req.linked_draft_section,
        }
        for col, val in mapping.items():
            if val is not None:
                fields.append(f"{col} = ?")
                vals.append(val)
        if req.assumptions is not None:
            fields.append("assumptions_json = ?")
            vals.append(json.dumps(req.assumptions))
        fields.append("updated_at = ?")
        vals.append(datetime.now().strftime("%Y-%m-%d"))
        vals.append(hypothesis_id)
        conn.execute(f"UPDATE hypotheses SET {', '.join(fields)} WHERE id = ?", vals)
        row = conn.execute("SELECT * FROM hypotheses WHERE id = ?", (hypothesis_id,)).fetchone()
        return _enrich_hypothesis(conn, row)


@router.delete("/hypotheses/{hypothesis_id}")
def delete_hypothesis(hypothesis_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        conn.execute("DELETE FROM hypotheses WHERE id = ?", (hypothesis_id,))
        return {"deleted": hypothesis_id}


@router.post("/hypotheses/{hypothesis_id}/stress-test")
async def api_stress_test(hypothesis_id: int) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return await stress_test_hypothesis(conn, hypothesis_id)
        except ValueError as e:
            raise HTTPException(status_code=404, detail=str(e))


@router.post("/hypotheses/{hypothesis_id}/stress-test/stream")
async def api_stress_test_stream(hypothesis_id: int) -> StreamingResponse:
    async def event_gen():
        async for ev in stream_stress_test_hypothesis(hypothesis_id):
            yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )


@router.post("/claims/verify")
async def api_verify_claim(req: ClaimVerifyRequest) -> Dict[str, Any]:
    with db_session() as conn:
        return await verify_claim_passage(conn, req.passage, req.thinker_id, req.work_id)


@router.post("/claims/verify/stream")
async def api_verify_claim_stream(req: ClaimVerifyRequest) -> StreamingResponse:
    async def event_gen():
        async for ev in stream_verify_claim_passage(req.passage, req.thinker_id, req.work_id):
            yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache, no-transform", "Connection": "keep-alive", "X-Accel-Buffering": "no"},
    )
