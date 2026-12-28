from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Request

from ..config import get_settings
from ..core.auth import find_session
from ..core.crypto import constant_equals
from ..core.errors import AppError
from ..db import Workspace, core_session
from ..models import OwnerSession


def cookie_name() -> str:
    # The __Host- prefix makes browsers refuse the cookie unless it is Secure, host-only and path=/.
    return "__Host-vf_session" if get_settings().is_production else "vf_session"


def client_ip(request: Request) -> str:
    hops = get_settings().trusted_proxy_hops
    if hops > 0:
        chain = [p.strip() for p in request.headers.get("x-forwarded-for", "").split(",") if p.strip()]
        if len(chain) >= hops:
            return chain[-hops][:64]
    return (request.client.host if request.client else "unknown")[:64]


@dataclass
class Auth:
    session: OwnerSession
    ip: str


def session_of(request: Request, allow_mfa_pending: bool = False) -> Auth:
    with core_session() as db:
        row = find_session(db, request.cookies.get(cookie_name()))
    if not row or (row.mfa_pending and not allow_mfa_pending):
        raise AppError("Please sign in.", 401, "unauthenticated")
    if request.method not in ("GET", "HEAD", "OPTIONS"):
        if not constant_equals(request.headers.get("x-csrf-token", ""), row.csrf_token):
            raise AppError("Your session could not be verified. Reload the page and try again.", 403, "csrf")
    return Auth(row, client_ip(request))


def require_owner(request: Request) -> Auth:
    return session_of(request)


def workspace(request: Request, _: Annotated[Auth, Depends(require_owner)]) -> Workspace:
    env = request.headers.get("x-vf-env") or request.query_params.get("env") or "live"
    if env not in ("live", "sim"):
        raise AppError("Unknown environment.")
    return Workspace(env)


Owner = Annotated[Auth, Depends(require_owner)]
WS = Annotated[Workspace, Depends(workspace)]


def page_params(page: int = 1, page_size: int = 25) -> tuple[int, int]:
    return max(1, page), min(100, max(1, page_size))


Page = Annotated[tuple[int, int], Depends(page_params)]


def paginate(db, stmt, page: tuple[int, int]) -> dict:
    from sqlalchemy import func, select

    number, size = page
    total = db.scalar(select(func.count()).select_from(stmt.order_by(None).subquery()))
    return {"total": total, "page": number, "page_size": size, "rows": db.execute(stmt.limit(size).offset((number - 1) * size)).all()}
