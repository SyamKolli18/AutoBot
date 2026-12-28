"""FastAPI application: API, webhooks, public links and the built dashboard under one domain."""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from sqlalchemy.exc import SQLAlchemyError
from starlette.exceptions import HTTPException

from .api import accounts, auth, automations, insights, library, people, public, simulator, system
from .config import get_settings
from .core.errors import AppError
from .core.logging import configure_logging, correlation_id
from .core.middleware import SecurityMiddleware, TooLarge
from .db import Workspace
from .jobs.worker import Worker
from .services.simulation import ensure_sim_account

log = logging.getLogger("victorflow")


@asynccontextmanager
async def lifespan(app: FastAPI):
    worker = None
    try:
        with Workspace("sim").session() as db:
            ensure_sim_account(db)
    except SQLAlchemyError:
        log.exception("the simulated account could not be prepared")  # /readyz reports the database problem
    if get_settings().run_embedded_worker:
        worker = Worker("embedded")
        worker.start()
    yield
    if worker:
        worker.stop()


def _error(status: int, code: str, message: str, details: object = None) -> JSONResponse:
    from fastapi.encoders import jsonable_encoder

    return JSONResponse({"error": {"code": code, "message": message, "details": jsonable_encoder(details), "request_id": correlation_id.get()}}, status)


def _first_error(errors: list) -> str:
    e = errors[0]
    field = ".".join(str(p) for p in e["loc"] if p not in ("body", "query"))
    return f"{field.replace('_', ' ')}: {e['msg']}" if field else str(e["msg"])


def create_app() -> FastAPI:
    s = get_settings()
    configure_logging(s.log_level)
    app = FastAPI(title="VictorFlow", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    @app.exception_handler(AppError)
    async def _app_error(_: Request, exc: AppError):
        return _error(exc.status, exc.code, exc.message, exc.details)

    @app.exception_handler(RequestValidationError)
    async def _validation(_: Request, exc: RequestValidationError):
        return _error(422, "validation", _first_error(exc.errors()))

    @app.exception_handler(ValidationError)
    async def _model_validation(_: Request, exc: ValidationError):
        return _error(422, "validation", _first_error(exc.errors()))

    @app.exception_handler(HTTPException)
    async def _http(_: Request, exc: HTTPException):
        return _error(exc.status_code, "http", str(exc.detail))

    @app.exception_handler(TooLarge)
    async def _large(_: Request, exc: TooLarge):
        return _error(413, "too_large", "The request is too large.")

    @app.exception_handler(Exception)
    async def _unexpected(_: Request, exc: Exception):
        log.exception("unhandled error", exc_info=exc)
        return _error(500, "internal", "Something went wrong. The details are in the server log.")

    for module in (public, auth, accounts, automations, library, people, insights, system, simulator):
        app.include_router(module.router)

    dist = s.frontend_dist
    if (dist / "assets").is_dir():
        app.mount("/assets", StaticFiles(directory=dist / "assets"), name="assets")

    @app.get("/{path:path}", include_in_schema=False)
    def spa(path: str):
        if path.startswith("api/"):
            return _error(404, "not_found", "This endpoint does not exist.")
        root = dist.resolve()
        candidate = (root / path).resolve()
        if path and candidate.is_file() and candidate.is_relative_to(root):
            return FileResponse(candidate)
        index = root / "index.html"
        return FileResponse(index) if index.is_file() else _error(503, "no_frontend", "The dashboard has not been built yet. Run: npm run build")

    if s.dev_cors_origin and not s.is_production:
        app.add_middleware(CORSMiddleware, allow_origins=[s.dev_cors_origin], allow_credentials=True, allow_methods=["*"], allow_headers=["content-type", "x-csrf-token", "x-vf-env"])
    app.add_middleware(SecurityMiddleware)
    return app


app = create_app()
