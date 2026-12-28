from __future__ import annotations

from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field

from ..core.errors import AppError
from ..db import Workspace
from ..models import InstagramAccount, SimProfile
from ..services import simulation as S
from .deps import Owner

router = APIRouter(prefix="/api/sim", tags=["simulation"])


class Action(BaseModel):
    type: Literal["comment", "message", "story", "tap", "follow", "fault", "clock", "duplicate", "restart", "crowd", "reset", "add_person", "clear_person", "reconnect", "tick", "manual"]
    igsid: str | None = Field(None, max_length=64)
    text: str = Field("", max_length=1000)
    media_id: str | None = Field(None, max_length=64)
    payload: str = Field("", max_length=300)
    follows: bool = False
    fault: str = Field("none", max_length=40)
    seconds: int = Field(0, ge=0, le=60 * 60 * 24 * 10)


@router.get("/state")
def get_state(_: Owner, igsid: str | None = None) -> dict:
    return S.state(Workspace("sim"), igsid)


@router.post("/action")
def act(body: Action, _: Owner) -> dict:
    ws = Workspace("sim")
    note = None
    with ws.session() as db:
        S.ensure_sim_account(db)

    def person() -> str:
        if not body.igsid:
            raise AppError("Choose a person first.")
        return body.igsid

    if body.type in ("comment", "crowd") and not body.media_id:
        raise AppError("Choose a Reel first.")
    match body.type:
        case "comment":
            S.comment(ws, person(), body.media_id, body.text)
        case "message":
            S.message(ws, person(), body.text)
        case "story":
            S.message(ws, person(), body.text, story=True)
        case "tap":
            S.tap(ws, person(), body.text, body.payload)
        case "follow":
            with ws.session() as db:
                row = db.get(SimProfile, person())
                if row:
                    row.follows = body.follows
        case "fault":
            S.set_fault(ws, body.fault, None if body.fault in ("expired_token",) else 3 if body.fault in ("api_timeout", "follow_unavailable") else 1)
        case "clock":
            S.advance_clock(ws, body.seconds)
        case "duplicate":
            note = f"Delivered the last webhook again 3 times: {S.replay_last_webhook(ws)['duplicates']} duplicates ignored."
        case "restart":
            note = f"Restarted. {S.restart_server(ws)} interrupted job(s) recovered."
        case "crowd":
            for i in range(5):
                S.comment(ws, S.add_person(ws, f"viewer_{i + 1}_{S.uuid.uuid4().hex[:4]}", i % 2 == 0), body.media_id, body.text or "PROMPT")
            note = "Five people commented at the same time."
        case "reset":
            S.reset(ws)
        case "add_person":
            body.igsid = S.add_person(ws, (body.text.strip() or "new_person")[:60], body.follows)
        case "clear_person":
            S.clear_person(ws, person())
        case "reconnect":
            S.set_fault(ws, "none")
            with ws.session() as db:
                account = S.ensure_sim_account(db)
                row = db.get_one(InstagramAccount, account.id)
                row.status, row.status_reason = "connected", None
        case "manual":
            S.manual_start(ws, person(), body.payload)
        case "tick":
            pass
    if body.type != "fault":
        S.settle(ws)
    return {"note": note, "state": S.state(ws, body.igsid)}
