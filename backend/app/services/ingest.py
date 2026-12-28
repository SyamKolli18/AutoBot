"""Webhook events: durable recording first, then processing in a job."""
from __future__ import annotations

import json
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from ..core import settings_store
from ..core.crypto import decrypt, encrypt
from ..db import Workspace, now
from ..engine.matching import match_keywords, match_one, normalize
from ..engine.policy import is_blocked, is_opted_out
from ..engine.runtime import Engine, record_message, track
from ..jobs.queue import RetryLater, enqueue
from ..meta.webhooks import Event, normalize as normalize_payload
from ..models import (
    Automation, AutomationExecution, Comment, Contact, InstagramAccount, InstagramMedia, Message, OptOut, OutboxMessage, WebhookEvent, WorkflowNode,
)


def record_events(db: Session, events: list[Event], source: str = "webhook") -> dict[str, int]:
    """Store each event once. Repeated deliveries only increase a counter."""
    at = now(db)
    new = duplicates = 0
    for e in events:
        data = {**e.data, "source": source}
        event_id = db.scalar(
            insert(WebhookEvent).values(
                id=uuid.uuid4(), dedupe_key=f"{e.account_ig_id}:{e.dedupe_key}", account_ig_id=e.account_ig_id, kind=e.kind,
                payload_enc=encrypt(json.dumps(data, ensure_ascii=False), "webhook"), status="pending", received_at=at, duplicates=0,
            ).on_conflict_do_nothing(index_elements=["dedupe_key"]).returning(WebhookEvent.id)
        )
        if event_id:
            new += 1
            enqueue(db, "process_event", {"event_id": str(event_id)}, dedupe_key=f"event:{event_id}", priority=10)
        else:
            duplicates += 1
            if source == "webhook":
                row = db.scalar(select(WebhookEvent).where(WebhookEvent.dedupe_key == f"{e.account_ig_id}:{e.dedupe_key}").with_for_update())
                if row:
                    row.duplicates += 1
    return {"new": new, "duplicates": duplicates}


def ingest_payload(ws: Workspace, payload: dict[str, Any], source: str = "webhook") -> dict[str, int]:
    events = normalize_payload(payload)
    with ws.session() as db:
        for ig_id in {e.account_ig_id for e in events}:
            account = db.scalar(select(InstagramAccount).where(InstagramAccount.ig_user_id == ig_id))
            if account:
                account.last_webhook_at = now(db)
                if any(e.kind == "comment" for e in events):
                    account.last_comment_webhook_at = now(db)
        return record_events(db, events, source)


def _event_time(db: Session, value: Any) -> datetime:
    """Meta sends seconds or milliseconds. Late deliveries must use the original time, never a future one."""
    at = now(db)
    try:
        number = float(value)
        parsed = datetime.fromtimestamp(number / 1000 if number > 1e11 else number, timezone.utc)
    except (TypeError, ValueError, OverflowError, OSError):
        try:
            parsed = datetime.fromisoformat(str(value))
        except ValueError:
            return at
        if parsed.tzinfo is None:
            return at
    return min(parsed, at)


def upsert_contact(db: Session, account_id: uuid.UUID, igsid: str, username: str | None = None) -> Contact:
    contact = db.scalar(
        select(Contact).where(Contact.account_id == account_id, (Contact.igsid == igsid) | (Contact.alt_id == igsid))
        .order_by((Contact.igsid == igsid).desc()).limit(1).with_for_update()
    )
    if not contact:
        db.execute(
            insert(Contact).values(id=uuid.uuid4(), account_id=account_id, igsid=igsid, username=username, fields={}, follow_status="UNKNOWN", automation_paused=False)
            .on_conflict_do_nothing(index_elements=["account_id", "igsid"])
        )
        contact = db.scalars(select(Contact).where(Contact.account_id == account_id, Contact.igsid == igsid).with_for_update()).one()
    if username and contact.username != username:
        contact.username = username
    return contact


def active_triggers(db: Session, account_id: uuid.UUID, node_type: str, at: datetime, grace: timedelta = timedelta()) -> list[tuple[Automation, WorkflowNode]]:
    """Published triggers whose schedule includes `at`, in the fixed order used to resolve overlaps: priority, then how specific the trigger is, then age."""
    rows = db.execute(
        select(Automation, WorkflowNode).join(WorkflowNode, WorkflowNode.version_id == Automation.published_version_id)
        .where(Automation.account_id == account_id, Automation.status == "active", WorkflowNode.type == node_type,
               or_(Automation.starts_at.is_(None), Automation.starts_at <= at), or_(Automation.ends_at.is_(None), Automation.ends_at > at - grace))
    ).all()
    scope = {"selected": 0, "future": 1, "all": 2}

    def order(row: Any) -> tuple:
        a, n = row
        return (a.priority, scope.get(n.config.get("media_scope", "all"), 2), 1 if n.config.get("match") == "any" else 0, a.published_at, str(a.id))

    return [(a, n) for a, n in sorted(rows, key=order)]


def process_event(ws: Workspace, job: Any) -> None:
    with ws.session() as db:
        event = db.scalar(select(WebhookEvent).where(WebhookEvent.id == job.payload["event_id"]).with_for_update())
        if not event or event.status != "pending":
            return
        data = json.loads(decrypt(event.payload_enc, "webhook"))
        account = db.scalar(select(InstagramAccount).where(InstagramAccount.ig_user_id == event.account_ig_id))
        if not account:
            status, detail = "ignored", "No connected account has this ID"
        elif account.status == "disconnected":
            status, detail = "ignored", "The account is disconnected"
        else:
            handler = {"comment": _on_comment, "message": _on_message, "postback": _on_message, "echo": _on_echo, "seen": _on_seen}.get(event.kind)
            status, detail = handler(db, account, data) if handler else ("ignored", "Not used")
        event.status, event.detail, event.processed_at = status, (detail or "")[:300], now(db)


# ------------------------------------------------------------------ comments


def _media_matches(db: Session, automation: Automation, config: dict[str, Any], media_id: str) -> bool:
    scope = config.get("media_scope")
    if scope == "all":
        return True
    if scope == "selected":
        return media_id in config.get("media_ids", [])
    media = db.scalar(select(InstagramMedia).where(InstagramMedia.account_id == automation.account_id, InstagramMedia.ig_media_id == media_id))
    # Media that has not been synced yet is newer than the last sync, so it counts as a future post.
    return media is None or (media.published_at is not None and media.published_at >= automation.published_at.replace(microsecond=0))


def _on_comment(db: Session, account: InstagramAccount, d: dict[str, Any]) -> tuple[str, str]:
    from_id, username = d.get("from_id"), d.get("username")
    own = from_id in {account.ig_user_id, account.app_scoped_id} if from_id else False
    if own or (username and username.casefold() == account.username.casefold()):
        return "ignored", "Comment by the connected account"
    when = _event_time(db, d.get("time"))
    comment_id = db.scalar(
        insert(Comment).values(
            id=uuid.uuid4(), account_id=account.id, ig_comment_id=d["comment_id"], ig_media_id=d["media_id"], parent_id=d.get("parent_id"),
            from_id=from_id, username=username, text_enc=encrypt(d.get("text") or "", "comment"), source=d.get("source", "webhook"),
            outcome="received", commented_at=when,
        ).on_conflict_do_nothing(index_elements=["account_id", "ig_comment_id"]).returning(Comment.id)
    )
    if not comment_id:
        return "ignored", "Duplicate comment"
    comment = db.get_one(Comment, comment_id)
    track(db, "comment", d["comment_id"], account_id=account.id, ig_media_id=d["media_id"])

    def done(outcome: str, detail: str) -> tuple[str, str]:
        comment.outcome, comment.outcome_detail = outcome, detail
        return ("processed" if outcome == "started" else "ignored"), detail

    settings = settings_store.load(db)
    if settings.emergency_stop:
        return done("stopped", "The emergency stop is on")
    if account.paused or account.status != "connected":
        return done("stopped", "The account is paused or needs attention")
    text = d.get("text") or ""
    hit = None
    for automation, trigger in active_triggers(db, account.id, "trigger.comment", when):
        cfg = trigger.config
        if (d.get("parent_id") and not cfg.get("include_replies")) or when < automation.published_at.replace(microsecond=0):  # Meta sends whole seconds
            continue
        if not _media_matches(db, automation, cfg, d["media_id"]):
            continue
        keyword = match_keywords(text, cfg["keywords"], cfg["match"], cfg["excluded"])
        if keyword:
            hit = (automation, trigger, keyword)
            break
    if not hit:
        return done("no_match", "No active automation matched")
    automation, trigger, keyword = hit
    comment.automation_id, comment.matched_keyword = automation.id, keyword
    contact = upsert_contact(db, account.id, from_id or f"comment:{d['comment_id']}", username)
    track(db, "keyword_match", d["comment_id"], account_id=account.id, automation_id=automation.id, ig_media_id=d["media_id"], keyword=keyword)
    refusal = _start_refusal(db, contact, automation, settings)
    if refusal:
        return done(*refusal)
    Engine.start(db, automation=automation, trigger=trigger, contact=contact, trigger_key=f"comment:{account.id}:{d['comment_id']}",
                 keyword=keyword, comment_id=comment.id, ig_media_id=d["media_id"], text=text)
    return done("started", f"Started '{automation.name}'"[:290])


def _start_refusal(db: Session, contact: Contact, automation: Automation, settings: settings_store.WorkspaceSettings) -> tuple[str, str] | None:
    """Blocklist, opt-out, cooldown and daily cap."""
    if is_blocked(db, contact.account_id, contact.igsid):
        return "blocked", "This person is on the blocklist"
    if is_opted_out(db, contact):
        return "opted_out", "This person opted out"
    if contact.automation_paused:
        return "paused", "Automation is paused for this contact"
    at = now(db)
    cooldown = int(automation.settings.get("cooldown_minutes", settings.contact_comment_cooldown_minutes))
    recent = db.scalar(select(func.max(AutomationExecution.created_at)).where(
        AutomationExecution.contact_id == contact.id, AutomationExecution.automation_id == automation.id))
    if cooldown and recent and at - recent < timedelta(minutes=cooldown):
        return "cooldown", f"Same person within {cooldown} minutes"
    today = db.scalar(select(func.count()).select_from(AutomationExecution).where(
        AutomationExecution.contact_id == contact.id, AutomationExecution.created_at > at - timedelta(days=1)))
    if today >= settings.max_starts_per_contact_per_day:
        return "cooldown", "Daily limit for this person reached"
    return None


# ------------------------------------------------------------------ messages, postbacks, quick replies, story replies


def _is_command(text: str, words: list[str]) -> bool:
    return any(match_one(normalize(text), w, "exact") for w in words)


def stop_conversations(db: Session, contact: Contact, reason: str) -> int:
    ids = db.scalars(select(AutomationExecution.id).where(AutomationExecution.contact_id == contact.id, AutomationExecution.status.in_(("running", "waiting", "review")))).all()
    for ex_id in ids:
        engine = Engine.lock(db, ex_id)
        if engine and engine.ex.status in ("running", "waiting", "review"):
            engine.finish("stopped", reason)
    return len(ids)


def opt_out(db: Session, contact: Contact, source: str) -> None:
    db.execute(insert(OptOut).values(id=uuid.uuid4(), account_id=contact.account_id, igsid=contact.igsid, source=source).on_conflict_do_nothing())
    stop_conversations(db, contact, "The person opted out")


def opt_in(db: Session, contact: Contact) -> None:
    row = db.scalar(select(OptOut).where(OptOut.account_id == contact.account_id, OptOut.igsid == contact.igsid))
    if row:
        db.delete(row)


def _on_message(db: Session, account: InstagramAccount, d: dict[str, Any]) -> tuple[str, str]:
    igsid = d.get("igsid")
    if not igsid or igsid in {account.ig_user_id, account.app_scoped_id}:
        return "ignored", "Not from a person"
    contact = upsert_contact(db, account.id, igsid)
    when = _event_time(db, d.get("time"))
    if not contact.last_user_message_at or when > contact.last_user_message_at:
        contact.last_user_message_at = when
    is_postback = "title" in d
    payload = d.get("payload") or None
    text = None if payload else (d.get("text") or None)
    kind = "postback" if is_postback else "quick_reply" if payload else "story_reply" if d.get("story") else "text" if text else "attachment"
    shown = d.get("title") or d.get("text") or f"[{', '.join(filter(None, d.get('attachments') or [])) or 'attachment'}]"
    record_message(db, contact, "in", kind, {"text": shown}, mid=d.get("mid"))

    settings = settings_store.load(db)
    if text and _is_command(text, settings.stop_keywords):
        opt_out(db, contact, "keyword")
        return "processed", "Opted out"
    if text and _is_command(text, settings.start_keywords) and is_opted_out(db, contact):
        opt_in(db, contact)
        return "processed", "Opted in again"
    if is_opted_out(db, contact) or is_blocked(db, account.id, contact.igsid):
        return "ignored", "The person opted out or is blocked"
    if contact.automation_paused:
        return "ignored", "Automation is paused for this contact"

    if payload and payload.startswith("VF1|"):
        return _on_own_button(db, contact, payload)
    if text:
        waiting = db.scalars(
            select(AutomationExecution.id).where(AutomationExecution.contact_id == contact.id, AutomationExecution.status == "waiting")
            .order_by(AutomationExecution.created_at.desc())
        ).all()
        for ex_id in waiting:
            engine = Engine.lock(db, ex_id)
            if engine and engine.interact(text=text) == "handled":
                return "processed", "Continued a conversation"

    if settings.emergency_stop or account.paused or account.status != "connected":
        return "ignored", "Automation is stopped"
    if payload:
        for ntype in ("trigger.postback", "trigger.quick_reply"):
            for automation, trigger in active_triggers(db, account.id, ntype, when):
                if trigger.config["payload"] == payload:
                    return _start_from_message(db, account, contact, automation, trigger, payload, d, settings)
        return "ignored", "No automation listens for this button"
    order = ["trigger.story_reply", "trigger.dm_keyword"] if d.get("story") else ["trigger.dm_keyword"]
    for ntype in order:
        for automation, trigger in active_triggers(db, account.id, ntype, when):
            keyword = match_keywords(text or "", trigger.config["keywords"], trigger.config["match"], trigger.config["excluded"]) if text or d.get("story") else None
            if keyword:
                return _start_from_message(db, account, contact, automation, trigger, keyword, d, settings)
    return "processed", "Saved to the inbox"


def _start_from_message(db: Session, account: InstagramAccount, contact: Contact, automation: Automation, trigger: WorkflowNode, keyword: str,
                        d: dict[str, Any], settings: settings_store.WorkspaceSettings) -> tuple[str, str]:
    refusal = _start_refusal(db, contact, automation, settings)
    if refusal:
        return "ignored", refusal[1]
    track(db, "keyword_match", str(d.get("mid") or f"{contact.id}:{d.get('time')}"), account_id=account.id, automation_id=automation.id, keyword=keyword[:120])
    Engine.start(db, automation=automation, trigger=trigger, contact=contact, keyword=keyword[:120], text=d.get("text") or "",
                 trigger_key=f"msg:{account.id}:{d.get('mid') or contact.igsid + str(d.get('time'))}"[:200])
    return "processed", f"Started '{automation.name}'"[:290]


def _on_own_button(db: Session, contact: Contact, payload: str) -> tuple[str, str]:
    try:
        _, ex_id, node_key, button = payload.split("|", 3)
        ex_uuid = uuid.UUID(ex_id)
    except ValueError:
        return "ignored", "Unreadable button"
    engine = Engine.lock(db, ex_uuid)
    # The button must belong to a conversation with this exact person.
    if not engine or engine.ex.contact_id != contact.id or node_key not in engine.nodes:
        return "ignored", "The button belongs to another conversation"
    result = engine.interact(button_node=node_key, button=button)
    return {
        "handled": ("processed", "Continued a conversation"), "early": ("processed", "Saved until the current message is confirmed"),
        "closed": ("ignored", "This conversation has already finished"),
    }.get(result, ("ignored", "The conversation is already working on this"))


# ------------------------------------------------------------------ echoes and read receipts


def _on_echo(db: Session, account: InstagramAccount, d: dict[str, Any]) -> tuple[str, str]:
    """An echo proves a message was sent. It settles sends whose confirmation was lost."""
    from ..jobs.handlers import accept_outbox

    if d.get("mid") and db.scalar(select(Message.id).where(Message.ig_message_id == d["mid"])):
        return "processed", "Already recorded"
    igsid = d.get("igsid")
    if not igsid:
        return "ignored", "No recipient"
    contact = upsert_contact(db, account.id, igsid)
    at = now(db)
    recent = db.scalars(
        select(OutboxMessage).where(
            OutboxMessage.contact_id == contact.id, OutboxMessage.op != "public_reply", OutboxMessage.status.in_(("sending", "ambiguous")),
            OutboxMessage.sending_at > at - timedelta(minutes=30),
        ).order_by(OutboxMessage.sending_at)
    ).all()
    if any(o.status == "sending" for o in recent):
        raise RetryLater("waiting for a send in progress", delay=10)
    for item in recent:
        body = json.loads(decrypt(item.payload_enc, "outbox"))
        if (d.get("text") or "") in ("", body["text"]) or body["text"] in (d.get("text") or ""):
            accept_outbox(db, item, d["mid"], contact.igsid, used_buttons=bool(body["buttons"]))
            return "processed", "Confirmed a send that was uncertain"
    record_message(db, contact, "out", "text", {"text": d.get("text") or "[attachment]"}, mid=d.get("mid"), source="instagram", status="accepted")
    return "processed", "Sent from the Instagram app"


def _on_seen(db: Session, account: InstagramAccount, d: dict[str, Any]) -> tuple[str, str]:
    message = db.scalar(select(Message).where(Message.ig_message_id == d.get("mid"))) if d.get("mid") else None
    if not message:
        return "ignored", "Unknown message"
    for m in db.scalars(select(Message).where(
        Message.conversation_id == message.conversation_id, Message.direction == "out", Message.status == "accepted", Message.created_at <= message.created_at)):
        m.status, m.seen_at = "seen", _event_time(db, d.get("time"))
    return "processed", "Seen"
