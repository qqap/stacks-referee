from typing import Any, Dict

from fastapi import APIRouter, File, Form, HTTPException, UploadFile

from app.db import db_session
from app.models import ArxivIngestRequest, BibtexIngestRequest, OpenAlexHarvestRequest, SettingsUpdate
from app.security import MAX_PDF_BYTES
from app.services.ingestor import (
    harvest_from_openalex,
    ingest_arxiv_paper,
    ingest_bibtex_entries,
    ingest_uploaded_pdf,
)
from app.services.llm_provider import get_settings
from app.services.research_agent import get_agy_sdk_status

router = APIRouter(prefix="/api", tags=["ingest"])


@router.post("/ingest/arxiv")
async def api_ingest_arxiv(req: ArxivIngestRequest) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return await ingest_arxiv_paper(conn, req.arxiv_id_or_url, req.download_pdf, req.tags)
        except Exception as e:
            raise HTTPException(status_code=400, detail=str(e))


@router.post("/ingest/pdf")
async def api_ingest_pdf(
    file: UploadFile = File(...),
    title: str = Form(""),
    authors: str = Form(""),
    year: int = Form(0),
    venue: str = Form(""),
) -> Dict[str, Any]:
    raw = await file.read(MAX_PDF_BYTES + 1)
    if len(raw) > MAX_PDF_BYTES:
        raise HTTPException(status_code=413, detail="Uploaded PDF exceeds 25 MiB limit.")
    if not raw or raw[:5] != b"%PDF-":
        raise HTTPException(status_code=400, detail="Uploaded file is not a valid PDF.")
    with db_session() as conn:
        return ingest_uploaded_pdf(conn, file.filename or "upload.pdf", raw, title, authors, year, venue)


@router.post("/ingest/bibtex")
def api_ingest_bibtex(req: BibtexIngestRequest) -> Dict[str, Any]:
    with db_session() as conn:
        return ingest_bibtex_entries(conn, req.bibtex, req.tags)


@router.post("/ingest/openalex")
async def api_harvest_openalex(req: OpenAlexHarvestRequest) -> Dict[str, Any]:
    with db_session() as conn:
        try:
            return await harvest_from_openalex(
                conn,
                query=req.query,
                entity_type=req.entity_type,
                thinker_id=req.thinker_id,
                max_works=req.max_works,
                harvest_citations=req.harvest_citations,
            )
        except Exception as e:
            raise HTTPException(status_code=400, detail=str(e))


@router.get("/settings")
def api_get_settings() -> Dict[str, Any]:
    with db_session() as conn:
        cfg = get_settings(conn)
        masked = dict(cfg)
        if masked.get("llm_api_key"):
            k = masked["llm_api_key"]
            masked["llm_api_key_set"] = True
            masked["llm_api_key"] = f"{k[:4]}••••{k[-4:]}" if len(k) > 8 else "••••"
        else:
            masked["llm_api_key_set"] = False
        if masked.get("semantic_scholar_api_key"):
            masked["semantic_scholar_api_key"] = "••••"
        masked["agy_status"] = get_agy_sdk_status(conn)
        return masked


@router.post("/settings")
def api_save_settings(req: SettingsUpdate) -> Dict[str, Any]:
    with db_session() as conn:
        updates = {
            "llm_provider": req.llm_provider,
            "llm_model": req.llm_model,
            "llm_api_key": req.llm_api_key,
            "ollama_base_url": req.ollama_base_url,
            "openalex_email": req.openalex_email,
            "semantic_scholar_api_key": req.semantic_scholar_api_key,
        }
        for k, v in updates.items():
            if v is not None and not (k in {"llm_api_key", "semantic_scholar_api_key"} and "••••" in v):
                conn.execute("INSERT OR REPLACE INTO app_settings (key, value) VALUES (?, ?)", (k, v))
        return api_get_settings()
