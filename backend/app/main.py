from contextlib import asynccontextmanager
import os
from pathlib import Path
from typing import Callable, Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.db import db_session, init_db
from app.routes import chat, hypotheses, iclr, ingest, library, referee, universe
from app.security import AccessPolicy, JwksFetcher, StacksSecurityMiddleware, default_fetch_jwks, load_access_policy
from app.seed_ml_corpus import seed_if_empty
from app.services.research_agent import get_agy_sdk_status


def create_app(
    policy_loader: Callable[[], AccessPolicy] = load_access_policy,
    jwks_fetcher: JwksFetcher = default_fetch_jwks,
    clock: Optional[Callable[[], float]] = None,
) -> FastAPI:
    @asynccontextmanager
    async def lifespan(application: FastAPI):
        init_db()
        with db_session() as conn:
            seed_if_empty(conn)
        yield

    # Disable Swagger/OpenAPI docs when exposed behind Cloudflare Access
    is_public = os.environ.get("STACKS_REQUIRE_CF_ACCESS", "1").strip() != "0"

    application = FastAPI(
        title="Stacks & The Referee — Citation-Graph Research Workbench",
        version="2.0.0",
        lifespan=lifespan,
        docs_url=None if is_public else "/docs",
        redoc_url=None if is_public else "/redoc",
        openapi_url=None if is_public else "/openapi.json",
    )

    mw_kwargs = {"policy_loader": policy_loader, "jwks_fetcher": jwks_fetcher}
    if clock is not None:
        mw_kwargs["clock"] = clock

    # Support optional /archive/research or /research prefix cleanly on direct origin access too
    class _MountPrefixMiddleware:
        def __init__(self, asgi_app):
            self.asgi_app = asgi_app

        async def __call__(self, scope, receive, send):
            if scope.get("type") in {"http", "websocket"}:
                p = scope.get("path") or "/"
                for pref in ("/archive/research", "/research"):
                    if p == pref or p.startswith(f"{pref}/"):
                        scope = dict(scope)
                        scope["path"] = p[len(pref):] or "/"
                        break
            await self.asgi_app(scope, receive, send)

    application.add_middleware(_MountPrefixMiddleware)
    application.add_middleware(StacksSecurityMiddleware, **mw_kwargs)

    application.include_router(chat.router)
    application.include_router(library.router)
    application.include_router(universe.router)
    application.include_router(referee.router)
    application.include_router(hypotheses.router)
    application.include_router(iclr.router)
    application.include_router(ingest.router)

    @application.get("/api/health")
    def health(request: Request):
        with db_session() as conn:
            agy = get_agy_sdk_status(conn)
        return {
            "status": "ok",
            "service": "stacks-referee",
            "access_email": getattr(request.state, "access_email", ""),
            "agy_sdk": agy,
        }

    # Serve built frontend bundle safely (strictly confined to FRONTEND_DIST)
    frontend_dist = (Path(__file__).resolve().parents[2] / "frontend" / "dist").resolve()
    assets_dir = frontend_dist / "assets"
    if frontend_dist.exists():
        if assets_dir.exists():
            application.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")
            application.mount("/research/assets", StaticFiles(directory=str(assets_dir)), name="research-assets")
            application.mount("/archive/research/assets", StaticFiles(directory=str(assets_dir)), name="archive-research-assets")

        @application.get("/{full_path:path}")
        def serve_spa(full_path: str):
            if full_path.startswith("api/"):
                raise HTTPException(status_code=404, detail="API route not found")
            if full_path:
                candidate = (frontend_dist / full_path).resolve()
                if candidate.is_relative_to(frontend_dist) and candidate.exists() and candidate.is_file():
                    return FileResponse(str(candidate))
            return FileResponse(str(frontend_dist / "index.html"))

    return application


app = create_app()
