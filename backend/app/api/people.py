"""Inbox and contacts."""
from __future__ import annotations

import json
import uuid
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field
from sqlalchemy import delete, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from ..core.auth import audit
from ..core.crypto import decrypt, encrypt
from ..core.errors import AppError, not_found
from ..db import core_session, now
from ..engine import policy
from ..jobs.queue import enqueue
from ..models import (
    Automation, AutomationExecution, BlocklistEntry, Comment, Contact, ContactNote, ContactTag, Conversation, FollowerVerification, Message, OptOut, OutboxMessage,
    Resource, ResourceDelivery, WebhookEvent,
)
from ..services.ingest import opt_in, opt_out, stop_conversations
from .deps import WS, Owner, Page, paginate

router = APIRouter(prefix="/api", tags=["people"])


def _flags(db: Session, contacts: list[Contact]) -> dict[uuid.UUID, dict]:
    ids = [c.id for c in contacts]
    igsids = [c.igsid for c in contacts]
    out = {c.id: {"tags": [], "opted_out": False, "blocked": False, "automation": None} for c in contacts}
    by_igsid = {(c.account_id, c.igsid): c.id for c in contacts}
    for t in db.scalars(select(ContactTag).where(ContactTag.contact_id.in_(ids)).order_by(ContactTag.tag)):
        out[t.contact_id]["tags"].append(t.tag)
    for model, key in ((OptOut, "opted_out"), (BlocklistEntry, "blocked")):
        for row in db.scalars(select(model).where(model.igsid.in_(igsids))):
            if (row.account_id, row.igsid) in by_igsid:
                out[by_igsid[(row.account_id, row.igsid)]][key] = True
    for ex, name in db.execute(select(AutomationExecution, Automation.name).join(Automation, Automation.id == AutomationExecution.automation_id)
                               .where(AutomationExecution.contact_id.in_(ids)).order_by(AutomationExecution.created_at)):
        out[ex.contact_id]["automation"] = {"name": name, "status": ex.status, "execution_id": ex.id}
    return out


def _contact(db: Session, c: Contact, flags: dict) -> dict:
    return {
        "id": c.id, "account_id": c.account_id, "username": c.username, "name": c.name, "profile_pic": c.profile_pic, "fields": c.fields, "follow_status": c.follow_status,
        "follow_checked_at": c.follow_checked_at, "last_user_message_at": c.last_user_message_at, "window_open": policy.window_open(db, c),
        "window_expires_at": policy.window_expires_at(c), "automation_paused": c.automation_paused, "created_at": c.created_at, **flags,
    }


def _get(db: Session, contact_id: uuid.UUID) -> Contact:
    c = db.get(Contact, contact_id)
    if not c:
        raise not_found("Contact")
    return c


def _filter(stmt, q: str, status: str):
    if q:
        term = q[:80]
        tagged = select(ContactTag.contact_id).where(ContactTag.tag.icontains(term, autoescape=True))
        stmt = stmt.where(or_(Contact.username.icontains(term, autoescape=True), Contact.name.icontains(term, autoescape=True), Contact.id.in_(tagged)))
    if status in ("FOLLOWING", "NOT_FOLLOWING", "UNKNOWN"):
        stmt = stmt.where(Contact.follow_status == status)
    elif status == "opted_out":
        stmt = stmt.where(Contact.igsid.in_(select(OptOut.igsid)))
    elif status == "blocked":
        stmt = stmt.where(Contact.igsid.in_(select(BlocklistEntry.igsid)))
    elif status == "paused":
        stmt = stmt.where(Contact.automation_paused)
    return stmt


@router.get("/contacts")
def contacts(ws: WS, page: Page, q: str = "", status: str = "", tag: str = "") -> dict:
    with ws.session() as db:
        stmt = _filter(select(Contact), q, status)
        if tag:
            stmt = stmt.where(Contact.id.in_(select(ContactTag.contact_id).where(ContactTag.tag == tag)))
        data = paginate(db, stmt.order_by(Contact.last_user_message_at.desc().nulls_last(), Contact.created_at.desc()), page)
        rows = [c for (c,) in data["rows"]]
        flags = _flags(db, rows)
        tags = db.scalars(select(ContactTag.tag).distinct().order_by(ContactTag.tag).limit(200)).all()
        return {"total": data["total"], "page": data["page"], "page_size": data["page_size"], "items": [_contact(db, c, flags[c.id]) for c in rows], "tags": tags}


@router.get("/contacts/{contact_id}")
def contact_detail(contact_id: uuid.UUID, ws: WS) -> dict:
    with ws.session() as db:
        c = _get(db, contact_id)
        deliveries = db.execute(select(ResourceDelivery, Resource.name).outerjoin(Resource, Resource.id == ResourceDelivery.resource_id)
                                .where(ResourceDelivery.contact_id == c.id).order_by(ResourceDelivery.created_at.desc()).limit(50)).all()
        checks = db.scalars(select(FollowerVerification).where(FollowerVerification.contact_id == c.id).order_by(FollowerVerification.checked_at.desc()).limit(20)).all()
        notes = db.scalars(select(ContactNote).where(ContactNote.contact_id == c.id).order_by(ContactNote.created_at.desc())).all()
        conv = db.scalar(select(Conversation.id).where(Conversation.contact_id == c.id))
        return {
            **_contact(db, c, _flags(db, [c])[c.id]), "conversation_id": conv,
            "deliveries": [{"id": d.id, "resource": name or "Deleted resource", "status": d.status, "sent_at": d.sent_at, "follow_status": d.follow_status} for d, name in deliveries],
            "verifications": [{"id": v.id, "result": v.result, "error_code": v.error_code, "checked_at": v.checked_at} for v in checks],
            "notes": [{"id": n.id, "body": decrypt(n.body_enc, "note"), "created_at": n.created_at} for n in notes],
        }


class ContactAction(BaseModel):
    action: Literal["pause", "resume", "opt_out", "opt_in", "block", "unblock", "add_tag", "remove_tag", "add_note", "delete_note"]
    value: str = Field("", max_length=2000)


@router.post("/contacts/{contact_id}/action")
def contact_action(contact_id: uuid.UUID, body: ContactAction, ws: WS, owner: Owner) -> dict:
    value = body.value.strip()
    with ws.session() as db:
        c = db.scalar(select(Contact).where(Contact.id == contact_id).with_for_update())
        if not c:
            raise not_found("Contact")
        match body.action:
            case "pause" | "resume":
                c.automation_paused = body.action == "pause"
            case "opt_out":
                opt_out(db, c, "owner")
            case "opt_in":
                source = db.scalar(select(OptOut.source).where(OptOut.account_id == c.account_id, OptOut.igsid == c.igsid))
                if source == "keyword":
                    raise AppError("This person opted out themselves. Only they can opt in again, by sending START.", 409, "self_opt_out")
                opt_in(db, c)
            case "block":
                db.execute(insert(BlocklistEntry).values(id=uuid.uuid4(), account_id=c.account_id, igsid=c.igsid, reason=value[:300] or None).on_conflict_do_nothing())
                stop_conversations(db, c, "Added to the blocklist")
            case "unblock":
                db.execute(delete(BlocklistEntry).where(BlocklistEntry.account_id == c.account_id, BlocklistEntry.igsid == c.igsid))
            case "add_tag":
                if not value or len(value) > 60:
                    raise AppError("Enter a tag of up to 60 characters.", 422)
                db.execute(insert(ContactTag).values(id=uuid.uuid4(), contact_id=c.id, tag=value).on_conflict_do_nothing())
            case "remove_tag":
                db.execute(delete(ContactTag).where(ContactTag.contact_id == c.id, ContactTag.tag == value))
            case "add_note":
                if not value:
                    raise AppError("Write a note first.", 422)
                db.add(ContactNote(contact_id=c.id, body_enc=encrypt(value, "note")))
            case "delete_note":
                try:
                    db.execute(delete(ContactNote).where(ContactNote.contact_id == c.id, ContactNote.id == uuid.UUID(value)))
                except ValueError:
                    raise not_found("Note") from None
    if body.action in ("opt_out", "opt_in", "block", "unblock"):
        with core_session() as db:
            audit(db, f"contact.{body.action}", str(contact_id), owner.ip, ws.env)
    return contact_detail(contact_id, ws)


@router.get("/contacts/{contact_id}/export")
def export_contact(contact_id: uuid.UUID, ws: WS, owner: Owner) -> dict:
    data = contact_detail(contact_id, ws)
    with ws.session() as db:
        c = _get(db, contact_id)
        ids = [i for i in (c.igsid, c.alt_id) if i]
        data["comments"] = [{"text": decrypt(x.text_enc, "comment"), "media_id": x.ig_media_id, "at": x.commented_at} for x in db.scalars(select(Comment).where(Comment.from_id.in_(ids)))]
        data["messages"] = [_message(m) for m in db.scalars(select(Message).join(Conversation).where(Conversation.contact_id == c.id).order_by(Message.created_at))]
    with core_session() as db:
        audit(db, "contact.exported", str(contact_id), owner.ip, ws.env)
    return data


@router.delete("/contacts/{contact_id}")
def delete_contact(contact_id: uuid.UUID, ws: WS, owner: Owner) -> dict:
    """Erases the person's profile, conversation, comments, notes and history. An opt-out is kept so they are not messaged again."""
    with ws.session() as db:
        c = _get(db, contact_id)
        ids = [i for i in (c.igsid, c.alt_id) if i]
        comment_ids = db.scalars(select(Comment.ig_comment_id).where(Comment.account_id == c.account_id, Comment.from_id.in_(ids))).all()
        db.execute(delete(Comment).where(Comment.account_id == c.account_id, Comment.from_id.in_(ids)))
        for e in db.scalars(select(WebhookEvent).where(WebhookEvent.status != "pending")):
            data = json.loads(decrypt(e.payload_enc, "webhook"))
            if data.get("igsid") in ids or data.get("from_id") in ids:
                # The ID is kept so a late duplicate cannot restart the conversation. The content is removed.
                e.payload_enc = encrypt("{}", "webhook")
        db.delete(c)
    with core_session() as db:
        audit(db, "contact.deleted", str(contact_id), owner.ip, ws.env, comments=len(comment_ids))
    return {"ok": True}


# ------------------------------------------------------------------ inbox


def _message(m: Message) -> dict:
    body = json.loads(decrypt(m.body_enc, "message"))
    return {"id": m.id, "direction": m.direction, "kind": m.kind, "text": body.get("text"), "buttons": body.get("buttons") or [], "source": m.source, "status": m.status, "seen_at": m.seen_at, "created_at": m.created_at}


@router.get("/conversations")
def conversations(ws: WS, page: Page, q: str = "", status: str = "", unread: bool = False) -> dict:
    with ws.session() as db:
        stmt = _filter(select(Conversation, Contact).join(Contact, Contact.id == Conversation.contact_id).where(Conversation.last_message_at.is_not(None)), q, status)
        if unread:
            stmt = stmt.where(Conversation.unread_count > 0)
        data = paginate(db, stmt.order_by(Conversation.last_message_at.desc()), page)
        flags = _flags(db, [c for _, c in data["rows"]])
        items = []
        for conv, c in data["rows"]:
            last = db.scalar(select(Message).where(Message.conversation_id == conv.id).order_by(Message.created_at.desc(), Message.id.desc()).limit(1))
            items.append({"id": conv.id, "unread_count": conv.unread_count, "last_message_at": conv.last_message_at, "last_direction": conv.last_direction,
                          "preview": (_message(last)["text"] or "")[:120] if last else "", "contact": _contact(db, c, flags[c.id])})
        return {"total": data["total"], "page": data["page"], "page_size": data["page_size"], "items": items}


@router.get("/conversations/{conversation_id}/messages")
def messages(conversation_id: uuid.UUID, ws: WS, page: Page) -> dict:
    with ws.session() as db:
        conv = db.get(Conversation, conversation_id)
        if not conv:
            raise not_found("Conversation")
        data = paginate(db, select(Message).where(Message.conversation_id == conversation_id).order_by(Message.created_at.desc(), Message.id.desc()), page)
        pending = db.scalars(select(OutboxMessage).where(OutboxMessage.contact_id == conv.contact_id, OutboxMessage.op == "message", OutboxMessage.status.in_(("pending", "sending", "failed", "blocked", "ambiguous")))
                             .order_by(OutboxMessage.created_at.desc()).limit(10)).all()
        return {
            "contact_id": conv.contact_id, "total": data["total"], "page": data["page"], "page_size": data["page_size"], "items": [_message(m) for (m,) in reversed(data["rows"])],
            "outgoing": [{"id": o.id, "status": o.status, "error": o.error, "text": json.loads(decrypt(o.payload_enc, "outbox"))["text"], "created_at": o.created_at} for o in reversed(pending)],
        }


@router.post("/conversations/{conversation_id}/read")
def mark_read(conversation_id: uuid.UUID, ws: WS) -> dict:
    with ws.session() as db:
        conv = db.get(Conversation, conversation_id)
        if conv:
            conv.unread_count = 0
    return {"ok": True}


class Reply(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    client_id: str = Field(pattern=r"^[A-Za-z0-9-]{8,64}$")


@router.post("/conversations/{conversation_id}/reply")
def reply(conversation_id: uuid.UUID, body: Reply, ws: WS, owner: Owner) -> dict:
    problem = policy.check_size(body.text, [])
    if problem:
        raise AppError(problem, 422, "message_size")
    with ws.session() as db:
        conv = db.get(Conversation, conversation_id)
        if not conv:
            raise not_found("Conversation")
        key = f"manual:{conversation_id}:{body.client_id}"
        if db.scalar(select(OutboxMessage.id).where(OutboxMessage.idempotency_key == key)):
            return {"ok": True}
        item = OutboxMessage(id=uuid.uuid4(), idempotency_key=key, account_id=conv.account_id, contact_id=conv.contact_id, op="message", purpose="manual", created_at=now(db),
                             payload_enc=encrypt(json.dumps({"text": body.text, "buttons": [], "fallback": None, "epoch": 0}, ensure_ascii=False), "outbox"), status="pending")
        db.add(item)
        db.flush()
        decision = policy.check(db, item)
        if decision.action != "allow":
            raise AppError(decision.reason, 409, decision.code)
        enqueue(db, "send_outbox", {"outbox_id": str(item.id)}, dedupe_key=f"send:{item.id}", priority=20)
    with core_session() as db:
        audit(db, "message.manual_reply", str(conversation_id), owner.ip, ws.env)
    return {"ok": True}
