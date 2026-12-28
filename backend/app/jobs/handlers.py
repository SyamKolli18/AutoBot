"""Job handlers. Each one can safely run again after a crash at any point."""
from __future__ import annotations

import json
import logging
import uuid
from typing import Any, Callable

from sqlalchemy import select, update
from sqlalchemy.orm import Session

from ..core import settings_store
from ..core.crypto import decrypt
from ..db import Workspace, now
from ..engine import policy
from ..engine.runtime import Engine, record_message, track
from ..meta.errors import ProviderError
from ..meta.factory import provider_for
from ..meta.provider import OutMessage
from ..models import (
    Automation, Contact, ConversationState, FollowerVerification, InstagramAccount, OutboxMessage, ResourceDelivery,
)
from ..services import ingest, maintenance
from .queue import Fatal, Job, RetryLater, notify

log = logging.getLogger("victorflow.jobs")


# ------------------------------------------------------------------ outbound messages


def _payload(item: OutboxMessage) -> dict[str, Any]:
    return json.loads(decrypt(item.payload_enc, "outbox"))


def _lock_item(db: Session, outbox_id: str) -> tuple[OutboxMessage | None, Engine | None]:
    ex_id = db.scalar(select(OutboxMessage.execution_id).where(OutboxMessage.id == outbox_id))
    engine = Engine.lock(db, ex_id) if ex_id else None
    item = db.scalar(select(OutboxMessage).where(OutboxMessage.id == outbox_id).with_for_update().execution_options(populate_existing=True))
    return item, engine


def send_outbox(ws: Workspace, job: Job) -> None:
    outbox_id = job.payload["outbox_id"]
    with ws.session() as db:
        item, engine = _lock_item(db, outbox_id)
        if not item or item.status not in ("pending", "sending"):
            return
        if item.status == "sending":
            # A worker stopped between calling Instagram and saving the answer. The message may be out already.
            _mark_ambiguous(db, item, engine, "The server stopped while this message was being sent.")
            return
        if engine and engine.ex.status not in ("waiting", "running"):
            item.status, item.error_code, item.error = "blocked", "conversation_closed", "The conversation ended before this message was sent."
            return
        decision = policy.check(db, item)
        if decision.action == "block":
            _mark_blocked(db, item, engine, decision.code, decision.reason)
            return
        body = _payload(item)
        account_id, op, comment_id = item.account_id, item.op, item.ig_comment_id
        igsid = db.get_one(Contact, item.contact_id).igsid if item.contact_id else None
        if decision.action == "allow":
            item.status, item.sending_at, item.attempts = "sending", now(db), item.attempts + 1
        settings = settings_store.load(db)
        capability = db.get_one(InstagramAccount, account_id).capabilities.get("private_reply_buttons")
    if decision.action == "defer":
        raise RetryLater(decision.reason, decision.delay_seconds, consume=False)

    message = OutMessage(body["text"], body["buttons"])
    as_text = OutMessage(f"{body['text']}\n\n{body['fallback']}" if body.get("fallback") else body["text"])
    try:
        provider = provider_for(ws, account_id)
        if op == "public_reply":
            result = provider.reply_to_comment(comment_id, body["text"])
        elif op == "message":
            result = provider.send_message(igsid, message)
        else:
            mode = settings.opening_dm_mode
            try_buttons = bool(message.buttons) and (mode == "buttons" or (mode == "auto" and capability is not False))
            try:
                result = provider.private_reply(comment_id, message if try_buttons else as_text)
            except ProviderError as exc:
                if not (try_buttons and mode == "auto" and exc.kind == "unsupported"):
                    raise
                # Meta refused the template outright, so nothing was sent and a plain text reply is safe.
                result = provider.private_reply(comment_id, as_text)
                _set_capability(ws, account_id, "private_reply_buttons", False)
    except ProviderError as exc:
        _send_failed(ws, outbox_id, exc, last_try=job.attempts >= job.max_attempts)
        return

    with ws.session() as db:
        item, _ = _lock_item(db, outbox_id)
        accept_outbox(db, item, result.message_id, result.recipient_id, result.used_buttons)


def _set_capability(ws: Workspace, account_id: uuid.UUID, name: str, value: Any) -> None:
    with ws.session() as db:
        account = db.scalars(select(InstagramAccount).where(InstagramAccount.id == account_id).with_for_update()).one()
        account.capabilities = {**account.capabilities, name: value}


def accept_outbox(db: Session, item: OutboxMessage, message_id: str, recipient_id: str | None, used_buttons: bool) -> None:
    """Instagram accepted the message: record it, count it and move the conversation, all in one transaction."""
    if item.status == "accepted":
        return
    at = now(db)
    body = _payload(item)
    item.status, item.ig_message_id, item.accepted_at, item.error, item.error_code = "accepted", message_id, at, None, None
    account = db.get_one(InstagramAccount, item.account_id)
    account.last_api_ok_at = at
    contact = db.get(Contact, item.contact_id) if item.contact_id else None

    if item.op == "private_reply":
        if used_buttons and account.capabilities.get("private_reply_buttons") is not True:
            account.capabilities = {**account.capabilities, "private_reply_buttons": True}
        if contact and recipient_id and recipient_id != contact.igsid:
            contact = _link_recipient(db, item, contact, recipient_id)
    if contact and item.op != "public_reply":
        shown = body["text"] if used_buttons or not body.get("fallback") else f"{body['text']}\n\n{body['fallback']}"
        buttons = [{"type": b["type"], "title": b["title"], "url": b.get("url") if item.purpose != "resource" else None} for b in body["buttons"]] if used_buttons else []
        record_message(db, contact, "out", "private_reply" if item.op == "private_reply" else "buttons" if buttons else "text", {"text": shown, "buttons": buttons},
                       mid=message_id, source="manual" if item.purpose == "manual" else "automation", execution_id=item.execution_id, outbox_id=item.id, status="accepted")

    engine = Engine.lock(db, item.execution_id) if item.execution_id else None
    if not engine:
        return
    kind = {"opening": "opening_dm", "follow_request": "follow_request", "resource": "resource_sent", "public": "public_reply"}.get(item.purpose)
    if kind:
        track(db, kind, str(item.id), execution=engine.ex)
    if item.purpose == "resource":
        delivery = db.get(ResourceDelivery, uuid.UUID(body["delivery_id"]))
        if delivery:
            delivery.status, delivery.sent_at, delivery.ig_message_id = "sent", at, message_id
        engine.ex.resource_sent_at = at
    _resume(engine, item, body)


def _resume(engine: Engine, item: OutboxMessage, body: dict[str, Any]) -> None:
    s = engine.state
    if s.waiting_kind == "send" and s.waiting_node == item.node_key and s.epoch == body["epoch"] and engine.ex.status in ("waiting", "running", "review"):
        engine.resumed_after_send(item.node_key)


def _link_recipient(db: Session, item: OutboxMessage, contact: Contact, recipient_id: str) -> Contact:
    """The private reply response tells us the messaging ID of the commenter. Keep both IDs on one contact."""
    existing = db.scalar(select(Contact).where(Contact.account_id == contact.account_id, Contact.igsid == recipient_id).with_for_update())
    if not existing:
        contact.alt_id, contact.igsid = contact.igsid, recipient_id
        return contact
    if item.execution_id:
        from ..models import AutomationExecution

        db.execute(update(AutomationExecution).where(AutomationExecution.id == item.execution_id).values(contact_id=existing.id))
        db.flush()
    item.contact_id = existing.id
    existing.alt_id = existing.alt_id or contact.igsid
    existing.username = existing.username or contact.username
    return existing


def _mark_blocked(db: Session, item: OutboxMessage, engine: Engine | None, code: str, reason: str) -> None:
    item.status, item.error_code, item.error = "blocked", code, reason
    if engine:
        track(db, "message_blocked", str(item.id), execution=engine.ex)
        node = engine.nodes[item.node_key]
        engine.step(node, "blocked", reason)
        if item.op == "public_reply":
            _resume(engine, item, _payload(item))
        else:
            engine.finish("stopped", reason)
    if code in ("missing_permission", "account_disconnected", "account_restricted"):
        notify(db, f"blocked:{code}:{item.account_id}", "error", "Messages are blocked", reason, "/accounts")


def _mark_ambiguous(db: Session, item: OutboxMessage, engine: Engine | None, reason: str) -> None:
    item.status, item.error_code, item.error = "ambiguous", "ambiguous", reason
    if engine:
        engine.step(engine.nodes[item.node_key], "uncertain", reason)
        if item.op == "public_reply":
            _resume(engine, item, _payload(item))
        else:
            engine.ex.status, engine.ex.status_reason = "review", f"{reason} It was not sent again automatically."
    notify(db, f"ambiguous:{item.id}", "warning", "A message needs your review",
           "Instagram never confirmed one message. Check the conversation, then choose 'It was sent' or 'Send again' in System Health.", "/health")


def _send_failed(ws: Workspace, outbox_id: str, exc: ProviderError, last_try: bool) -> None:
    with ws.session() as db:
        item, engine = _lock_item(db, outbox_id)
        account = db.get_one(InstagramAccount, item.account_id)
        item.error_code, item.error = exc.code, str(exc)
        if exc.kind in ("transient", "rate_limited") and not last_try:
            item.status = "pending"
        elif exc.kind == "ambiguous":
            _mark_ambiguous(db, item, engine, str(exc))
            return
        elif exc.kind in ("window", "consent"):
            _mark_blocked(db, item, engine, exc.kind, str(exc))
            return
        else:
            item.status = "failed"
            mark_account_problem(db, account, exc)
            if engine:
                track(db, "message_failed", str(item.id), execution=engine.ex)
                engine.step(engine.nodes[item.node_key], "failed", str(exc))
                if item.op == "public_reply":
                    _resume(engine, item, _payload(item))
                    return
                # The waiting position is kept so a manual retry can continue from here.
                engine.ex.status, engine.ex.status_reason = "failed", str(exc)
                if exc.kind == "restricted":
                    automation = db.get_one(Automation, engine.ex.automation_id)
                    automation.status, automation.pause_reason = "paused", str(exc)
    if item.status == "pending":
        raise RetryLater(str(exc), exc.retry_after)
    raise Fatal(str(exc))


def mark_account_problem(db: Session, account: InstagramAccount, exc: ProviderError) -> None:
    if exc.kind == "auth":
        account.status, account.status_reason = "needs_reconnect", str(exc)
        notify(db, f"auth:{account.id}", "error", f"Reconnect @{account.username}", str(exc), "/accounts")
    elif exc.kind == "restricted":
        account.status, account.status_reason = "restricted", str(exc)
        notify(db, f"restricted:{account.id}", "error", f"@{account.username} is restricted", str(exc), "/accounts")
    elif exc.kind == "permission":
        notify(db, f"permission:{account.id}", "error", f"Permission problem on @{account.username}", str(exc), "/accounts")


# ------------------------------------------------------------------ follower verification


def verify_follower(ws: Workspace, job: Job) -> None:
    ex_id, epoch = job.payload["execution_id"], job.payload["epoch"]
    with ws.session() as db:
        state = db.get(ConversationState, uuid.UUID(ex_id))
        if not state or state.epoch != epoch or state.waiting_kind != "verify":
            return
        engine = Engine.lock(db, ex_id)
        account_id, contact_id, igsid = engine.ex.account_id, engine.contact.id, engine.contact.igsid

    profile, error = None, None
    try:
        profile = provider_for(ws, account_id).get_user_profile(igsid)
        result = profile.follow_status
    except ProviderError as exc:
        if exc.kind in ("transient", "rate_limited") and job.attempts < job.max_attempts:
            raise RetryLater(str(exc), min(exc.retry_after or 2, 5)) from exc
        result, error = "UNKNOWN", exc

    with ws.session() as db:
        engine = Engine.lock(db, ex_id)
        if not engine or engine.state.epoch != epoch or engine.state.waiting_kind != "verify":
            return
        at = now(db)
        contact = engine.contact
        contact.follow_status, contact.follow_checked_at = result, at
        if profile:
            contact.username, contact.name = profile.username or contact.username, profile.name or contact.name
            contact.profile_pic = profile.profile_pic or contact.profile_pic
            db.get_one(InstagramAccount, account_id).last_api_ok_at = at
        db.add(FollowerVerification(account_id=account_id, contact_id=contact_id, execution_id=engine.ex.id, result=result, error_code=error.code if error else None, checked_at=at))
        if error:
            track(db, "verification_unknown", f"{ex_id}:{epoch}", execution=engine.ex)
            mark_account_problem(db, db.get_one(InstagramAccount, account_id), error)
        engine.verified(result, str(error) if error else None)


# ------------------------------------------------------------------ timers


def resume_delay(ws: Workspace, job: Job) -> None:
    with ws.session() as db:
        engine = Engine.lock(db, job.payload["execution_id"])
        if engine and engine.state.epoch == job.payload["epoch"] and engine.state.waiting_kind == "delay" and engine.ex.status == "waiting":
            engine.follow(engine.state.waiting_node, "out")


def wait_timeout(ws: Workspace, job: Job) -> None:
    with ws.session() as db:
        engine = Engine.lock(db, job.payload["execution_id"])
        if not engine or engine.state.epoch != job.payload["epoch"] or engine.state.waiting_kind != "interaction" or engine.ex.status != "waiting":
            return
        key = engine.state.waiting_node
        engine.step(engine.nodes[key], "timeout")
        if (key, "timeout") in engine.edges:
            engine.follow(key, "timeout")
        else:
            engine.finish("stopped", "The person did not respond in time.")


def _maintenance(fn: Callable[[Workspace, dict], None]) -> Callable[[Workspace, Job], None]:
    return lambda ws, job: fn(ws, job.payload)


HANDLERS: dict[str, Callable[[Workspace, Job], None]] = {
    "process_event": ingest.process_event,
    "send_outbox": send_outbox,
    "verify_follower": verify_follower,
    "resume_delay": resume_delay,
    "wait_timeout": wait_timeout,
    "refresh_tokens": _maintenance(maintenance.refresh_tokens),
    "check_accounts": _maintenance(maintenance.check_accounts),
    "sync_media": _maintenance(maintenance.sync_media),
    "poll_comments": _maintenance(maintenance.poll_comments),
    "cleanup": _maintenance(maintenance.cleanup),
}
