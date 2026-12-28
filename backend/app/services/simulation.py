"""The simulated Instagram: people, comments and taps, delivered as real webhook payloads to the real engine."""
from __future__ import annotations

import json
import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from ..core import settings_store
from ..core.crypto import decrypt
from ..core.errors import AppError, not_found
from ..db import Workspace, now
from ..jobs import queue
from ..jobs.worker import drain, run_one
from ..meta.mock import FAULTS, SimulatedCrash
from ..models import (
    AutomationExecution, Base, Comment, Contact, Conversation, InstagramAccount, InstagramMedia, Job, Message, SimCall, SimProfile, SystemSetting,
)
from .ingest import ingest_payload

SIM_ACCOUNT_IG_ID = "17840000000000001"
PEOPLE = [("910001", "maya.creates", "Maya Rao", True), ("910002", "arjun_reels", "Arjun Mehta", False), ("910003", "lakshmi.telugu", "లక్ష్మి", False)]
REELS = [("17900000000000001", "5 AI prompts I use every day ✨ Comment PROMPT"), ("17900000000000002", "How I edit reels in 10 minutes 🎬 Comment AI"),
         ("17900000000000003", "My free creator starter pack. Comment LINK")]


def _thumb(i: int) -> str:
    from urllib.parse import quote

    a, b = [("#D4AF37", "#3b2a12"), ("#B87333", "#1c1917"), ("#8a6d2f", "#0f0d0b")][i % 3]
    svg = (f"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 90 160'><defs><linearGradient id='g' x2='1' y2='1'><stop stop-color='{a}'/><stop offset='1' stop-color='{b}'/></linearGradient></defs>"
           f"<rect width='90' height='160' fill='url(#g)'/><path d='M36 62l24 18-24 18z' fill='#F5F0E8' opacity='.9'/></svg>")
    return "data:image/svg+xml," + quote(svg)


def ensure_sim_account(db: Session) -> InstagramAccount:
    account = db.scalar(select(InstagramAccount).where(InstagramAccount.ig_user_id == SIM_ACCOUNT_IG_ID))
    if account:
        return account
    at = now(db)
    account = InstagramAccount(id=uuid.uuid4(), ig_user_id=SIM_ACCOUNT_IG_ID, username="victorflow_demo", name="VictorFlow Demo", account_type="Media_Creator", followers_count=1200,
                               status="connected", capabilities={}, subscribed_fields=["comments", "messages"], last_api_ok_at=at)
    db.add(account)
    db.flush()
    for i, (mid, caption) in enumerate(REELS):
        db.add(InstagramMedia(account_id=account.id, ig_media_id=mid, media_type="VIDEO", is_reel=True, caption=caption, permalink=f"https://www.instagram.com/reel/demo{i + 1}/",
                              thumbnail_url=_thumb(i), like_count=0, comments_count=0, published_at=at - timedelta(days=i + 1)))
    for igsid, username, name, follows in PEOPLE:
        db.execute(insert(SimProfile).values(igsid=igsid, username=username, name=name, follows=follows, consented=False).on_conflict_do_nothing())
    db.flush()
    return account


def reset(ws: Workspace) -> None:
    """Empties the simulation workspace. Refuses to touch anything else."""
    if not ws.is_sim:
        raise RuntimeError("Only the simulation workspace can be reset")
    with ws.session() as db:
        # Row deletes are much faster than TRUNCATE here: the tables are small and there are many of them.
        for table in reversed(Base.metadata.sorted_tables):
            db.execute(table.delete())
    with ws.session() as db:
        ensure_sim_account(db)


def set_fault(ws: Workspace, name: str, remaining: int | None = 1) -> None:
    if name not in FAULTS:
        raise AppError("Unknown fault.")
    with ws.session() as db:
        settings_store.set_value(db, "sim_fault", {"name": name, "remaining": remaining} if name != "none" else {"name": "none"})


def advance_clock(ws: Workspace, seconds: int) -> None:
    with ws.session() as db:
        row = db.get(SystemSetting, "sim_clock_offset")
        settings_store.set_value(db, "sim_clock_offset", int(row.value if row else 0) + seconds)


def comment(ws: Workspace, igsid: str, media_id: str, body: str, comment_id: str | None = None) -> str:
    comment_id = comment_id or f"1800{uuid.uuid4().int % 10**14:014d}"
    with ws.session() as db:
        person = _person(db, igsid)
        payload = {"object": "instagram", "entry": [{"id": SIM_ACCOUNT_IG_ID, "time": int(now(db).timestamp()), "changes": [
            {"field": "comments", "value": {"id": comment_id, "from": {"id": igsid, "username": person.username}, "text": body, "media": {"id": media_id, "media_product_type": "REELS"}}}]}]}
    ingest_payload(ws, payload)
    return comment_id


def _person(db: Session, igsid: str) -> SimProfile:
    row = db.get(SimProfile, igsid)
    if not row:
        raise not_found("Simulated person")
    return row


def _messaging(ws: Workspace, igsid: str, event: dict[str, Any]) -> dict[str, int]:
    with ws.session() as db:
        _person(db, igsid).consented = True
        ts = int(now(db).timestamp() * 1000)
    return ingest_payload(ws, {"object": "instagram", "entry": [{"id": SIM_ACCOUNT_IG_ID, "time": ts, "messaging": [
        {"sender": {"id": igsid}, "recipient": {"id": SIM_ACCOUNT_IG_ID}, "timestamp": ts, **event}]}]})


def message(ws: Workspace, igsid: str, body: str, story: bool = False, mid: str | None = None) -> dict[str, int]:
    msg: dict[str, Any] = {"mid": mid or f"simin_{uuid.uuid4().hex}", "text": body}
    if story:
        msg["reply_to"] = {"story": {"id": "sim_story", "url": "https://example.com/story"}}
    return _messaging(ws, igsid, {"message": msg})


def tap(ws: Workspace, igsid: str, title: str, payload: str, mid: str | None = None) -> dict[str, int]:
    return _messaging(ws, igsid, {"postback": {"mid": mid or f"simpb_{uuid.uuid4().hex}", "title": title, "payload": payload}})


def manual_start(ws: Workspace, igsid: str, automation_id: str) -> None:
    """Runs an automation that starts with the 'Manual simulation' trigger, as if the person had just written."""
    from ..engine.runtime import Engine
    from .ingest import active_triggers, upsert_contact

    with ws.session() as db:
        account = ensure_sim_account(db)
        found = next(((a, t) for a, t in active_triggers(db, account.id, "trigger.manual", now(db)) if str(a.id) == automation_id), None)
        if not found:
            raise AppError("Publish this automation in simulation first.")
        _person(db, igsid).consented = True
        contact = upsert_contact(db, account.id, igsid)
        contact.last_user_message_at = now(db)
        db.flush()
        Engine.start(db, automation=found[0], trigger=found[1], contact=contact, trigger_key=f"manual:{uuid.uuid4().hex}")


def replay_last_webhook(ws: Workspace, times: int = 3) -> dict[str, int]:
    """Delivers the newest stored event again, the way Meta does when it retries."""
    from ..meta.webhooks import Event
    from ..models import WebhookEvent
    from .ingest import record_events

    with ws.session() as db:
        last = db.scalar(select(WebhookEvent).order_by(WebhookEvent.received_at.desc()).limit(1))
        if not last:
            raise AppError("Nothing has been delivered yet.")
        event = Event(last.account_ig_id, last.kind, last.dedupe_key.split(":", 1)[1], json.loads(decrypt(last.payload_enc, "webhook")))
        total = {"new": 0, "duplicates": 0}
        for _ in range(times):
            for k, v in record_events(db, [event]).items():
                total[k] += v
        return total


def settle(ws: Workspace) -> int:
    """Run the jobs that are due now, exactly as the background worker would."""
    count = 0
    while count < 300:
        try:
            if not run_one(ws, "simulator"):
                break
        except SimulatedCrash:
            break  # the job stays leased, as if the process had been killed
        count += 1
    return count


def restart_server(ws: Workspace) -> int:
    """What a new process does after a crash: expired leases are recovered and work continues from the database."""
    with ws.session() as db:
        db.execute(update(Job).where(Job.status == "running").values(locked_until=now(db) - timedelta(seconds=1)))
        db.flush()
        recovered = queue.recover_expired(db)
    drain(ws, "after-restart")
    return recovered


def state(ws: Workspace, igsid: str | None) -> dict[str, Any]:
    """Everything the visual simulator shows for one person."""
    with ws.session() as db:
        account = ensure_sim_account(db)
        people = db.scalars(select(SimProfile).order_by(SimProfile.created_at, SimProfile.igsid)).all()
        current = igsid or (people[0].igsid if people else None)
        contact = db.scalar(select(Contact).where(Contact.account_id == account.id, Contact.igsid == current))
        messages, executions, comments = [], [], []
        if contact:
            conv = db.scalar(select(Conversation).where(Conversation.contact_id == contact.id))
            sent = {c.message_id: c.body for c in db.scalars(select(SimCall).where(SimCall.accepted, SimCall.op.in_(("message", "private_reply"))).order_by(SimCall.id.desc()).limit(300))}
            for m in (db.scalars(select(Message).where(Message.conversation_id == conv.id).order_by(Message.created_at, Message.id)).all() if conv else []):
                body = json.loads(decrypt(m.body_enc, "message"))
                attachment = (sent.get(m.ig_message_id) or {}).get("rendered", {}).get("attachment")
                buttons = attachment["payload"]["buttons"] if attachment else []
                messages.append({"id": m.id, "direction": m.direction, "kind": m.kind, "text": body["text"], "buttons": buttons, "status": m.status, "created_at": m.created_at})
            executions = [{"id": e.id, "status": e.status, "status_reason": e.status_reason, "follow_status": e.follow_status, "current_node": e.current_node,
                           "resource_sent_at": e.resource_sent_at, "automation_id": e.automation_id, "created_at": e.created_at}
                          for e in db.scalars(select(AutomationExecution).where(AutomationExecution.contact_id == contact.id).order_by(AutomationExecution.created_at.desc()).limit(5))]
        replies = {c.target: c.body["text"] for c in db.scalars(select(SimCall).where(SimCall.op == "public_reply", SimCall.accepted))}
        for c in db.scalars(select(Comment).where(Comment.from_id == current).order_by(Comment.commented_at.desc()).limit(20)):
            comments.append({"id": c.id, "ig_comment_id": c.ig_comment_id, "media_id": c.ig_media_id, "text": decrypt(c.text_enc, "comment"), "outcome": c.outcome, "detail": c.outcome_detail,
                             "public_reply": replies.get(c.ig_comment_id), "created_at": c.commented_at})
        fault = db.get(SystemSetting, "sim_fault")
        offset = db.get(SystemSetting, "sim_clock_offset")
        waiting = db.scalars(select(Job).where(Job.status.in_(("queued", "running")), Job.kind.in_(("send_outbox", "verify_follower", "process_event", "resume_delay"))).order_by(Job.run_at)).all()
        from .ingest import active_triggers

        return {
            "manual": [{"id": a.id, "name": a.name} for a, _ in active_triggers(db, account.id, "trigger.manual", now(db))],
            "account": {"id": account.id, "username": account.username, "status": account.status},
            "people": [{"igsid": p.igsid, "username": p.username, "name": p.name, "follows": p.follows} for p in people], "current": current,
            "media": [{"id": m.ig_media_id, "caption": m.caption, "thumbnail_url": m.thumbnail_url} for m in db.scalars(select(InstagramMedia).where(InstagramMedia.account_id == account.id).order_by(InstagramMedia.published_at.desc()))],
            "messages": messages, "comments": comments, "executions": executions, "fault": fault.value if fault else {"name": "none"},
            "clock_offset": int(offset.value) if offset else 0, "now": now(db),
            "contact": {"id": contact.id, "follow_status": contact.follow_status, "last_user_message_at": contact.last_user_message_at} if contact else None,
            "pending_jobs": [{"id": j.id, "kind": j.kind, "status": j.status, "run_at": j.run_at, "last_error": j.last_error} for j in waiting],
        }


def add_person(ws: Workspace, username: str, follows: bool) -> str:
    igsid = f"92{uuid.uuid4().int % 10**10:010d}"
    with ws.session() as db:
        db.add(SimProfile(igsid=igsid, username=username, name=username.replace("_", " ").replace(".", " ").title(), follows=follows))
    return igsid


def clear_person(ws: Workspace, igsid: str) -> None:
    with ws.session() as db:
        db.execute(delete(Contact).where(Contact.igsid == igsid))
        db.execute(delete(Comment).where(Comment.from_id == igsid))
        db.execute(update(SimProfile).where(SimProfile.igsid == igsid).values(consented=False))
