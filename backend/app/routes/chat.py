import json
from typing import Any, Dict

from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

from app.db import db_session
from app.services.research_agent import (
    clear_chat_history,
    get_agy_sdk_status,
    ingest_live_paper_to_sqlite,
    list_chat_history,
    run_graph_research_chat,
    stream_graph_research_chat,
)

router = APIRouter(prefix="/api", tags=["chat"])


class ChatRequest(BaseModel):
    message: str = Field(..., min_length=1, max_length=2000)
    mode: str = "auto"
    model: str = "gemini-4-neon"
    thinking_level: str = "high"
    session_id: str = "default"
    include_live_scholar: bool = True


class LivePaperSaveRequest(BaseModel):
    source: str = "openalex"
    external_id: str = ""
    title: str
    year: int = 2025
    authors: list[str] = Field(default_factory=list)
    venue: str = ""
    citation_count: int = 0
    url: str = ""
    doi: str = ""
    arxiv_id: str = ""
    abstract: str = ""


@router.get("/chat/history")
def api_chat_history(request: Request, session_id: str = "default") -> Dict[str, Any]:
    with db_session() as conn:
        return {
            "messages": list_chat_history(conn, session_id),
            "agy_status": get_agy_sdk_status(conn),
            "access_email": getattr(request.state, "access_email", ""),
        }


@router.post("/chat")
async def api_chat(req: ChatRequest) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return await run_graph_research_chat(
                conn,
                message=req.message,
                mode=req.mode,
                model_id=req.model,
                thinking_level=req.thinking_level,
                session_id=req.session_id,
                include_live_scholar=req.include_live_scholar,
            )
        except Exception as e:
            raise HTTPException(status_code=400, detail=str(e))


@router.post("/chat/stream")
async def api_chat_stream(req: ChatRequest):
    async def event_gen():
        try:
            async for ev in stream_graph_research_chat(
                message=req.message,
                mode=req.mode,
                model_id=req.model,
                thinking_level=req.thinking_level,
                session_id=req.session_id,
                include_live_scholar=req.include_live_scholar,
            ):
                yield f"data: {json.dumps(ev, ensure_ascii=False)}\n\n"
        except Exception as exc:
            yield f"data: {json.dumps({'type': 'error', 'detail': str(exc)})}\n\n"

    return StreamingResponse(
        event_gen(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "private, no-cache, no-store",
            "X-Accel-Buffering": "no",
            "Connection": "keep-alive",
        },
    )


@router.delete("/chat/history")
def api_clear_chat(session_id: str = "default") -> Dict[str, Any]:
    with db_session() as conn:
        clear_chat_history(conn, session_id)
        return {"cleared": True}


@router.post("/ingest/live-paper")
def api_save_live_paper(req: LivePaperSaveRequest) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return ingest_live_paper_to_sqlite(conn, req.model_dump())
        except Exception as e:
            raise HTTPException(status_code=400, detail=str(e))
