"""Activity, health, jobs, notifications and settings."""
from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel
from sqlalchemy import func, select, text, update

from ..config import get_settings
from ..core import settings_store
from ..core.auth import audit
from ..core.crypto import decrypt
from ..core.errors import AppError, not_found
from ..db import core_session, now
from ..engine import policy
from ..jobs.handlers import _lock_item, accept_outbox
from ..jobs.queue import enqueue
from ..models import (
    Automation, AutomationExecution, Comment, Contact, DeadLetterJob, ExecutionStep, Job, JobRetry, Notification, OutboxMessage, WebhookEvent, WorkerHeartbeat, WorkflowNode,
)
from .deps import WS, Owner, Page, paginate

router = APIRouter(prefix="/api", tags=["system"])


def _paged(data: dict, items: list) -> dict:
    return {"total": data["total"], "page": data["page"], "page_size": data["page_size"], "items": items}


@router.get("/activity/executions")
def executions(ws: WS, page: Page, status: str = "", automation_id: uuid.UUID | None = None) -> dict:
    with ws.session() as db:
        stmt = select(AutomationExecution, Automation.name, Contact.username).join(Automation, Automation.id == AutomationExecution.automation_id).join(Contact, Contact.id == AutomationExecution.contact_id).order_by(AutomationExecution.created_at.desc())
        if status:
            stmt = stmt.where(AutomationExecution.status == status)
        if automation_id:
            stmt = stmt.where(AutomationExecution.automation_id == automation_id)
        data = paginate(db, stmt, page)
        return _paged(data, [{"id": e.id, "automation": name, "automation_id": e.automation_id, "contact": username, "contact_id": e.contact_id, "keyword": e.keyword, "status": e.status, "status_reason": e.status_reason,
                              "follow_status": e.follow_status, "resource_sent_at": e.resource_sent_at, "created_at": e.created_at, "finished_at": e.finished_at} for e, name, username in data["rows"]])


@router.get("/activity/executions/{execution_id}")
def execution_detail(execution_id: uuid.UUID, ws: WS) -> dict:
    with ws.session() as db:
        e = db.get(AutomationExecution, execution_id)
        if not e:
            raise not_found("Conversation run")
        nodes = {n.node_key: n for n in db.scalars(select(WorkflowNode).where(WorkflowNode.version_id == e.version_id))}
        steps = db.scalars(select(ExecutionStep).where(ExecutionStep.execution_id == e.id).order_by(ExecutionStep.id)).all()
        return {"id": e.id, "status": e.status, "status_reason": e.status_reason, "automation_id": e.automation_id, "current_node": e.current_node, "current_type": nodes[e.current_node].type if e.current_node in nodes else None,
                "steps": [{"id": s.id, "node_key": s.node_key, "node_type": s.node_type, "result": s.result, "detail": s.detail, "created_at": s.created_at} for s in steps]}


@router.get("/activity/comments")
def comments(ws: WS, page: Page, outcome: str = "") -> dict:
    with ws.session() as db:
        stmt = select(Comment).order_by(Comment.created_at.desc())
        if outcome:
            stmt = stmt.where(Comment.outcome == outcome)
        data = paginate(db, stmt, page)
        return _paged(data, [{"id": c.id, "username": c.username, "text": decrypt(c.text_enc, "comment"), "outcome": c.outcome, "detail": c.outcome_detail, "keyword": c.matched_keyword, "source": c.source,
                              "ig_media_id": c.ig_media_id, "created_at": c.commented_at} for (c,) in data["rows"]])


@router.get("/activity/webhooks")
def webhooks(ws: WS, page: Page) -> dict:
    with ws.session() as db:
        data = paginate(db, select(WebhookEvent).order_by(WebhookEvent.received_at.desc()), page)
        return _paged(data, [{"id": w.id, "kind": w.kind, "status": w.status, "detail": w.detail, "duplicates": w.duplicates, "created_at": w.received_at, "processed_at": w.processed_at} for (w,) in data["rows"]])


# ------------------------------------------------------------------ health


@router.get("/system/health")
def health(ws: WS) -> dict:
    s = get_settings()
    with core_session() as db:
        at = now(db)
        workers = db.scalars(select(WorkerHeartbeat).where(WorkerHeartbeat.last_seen_at > at - timedelta(minutes=10)).order_by(WorkerHeartbeat.last_seen_at.desc())).all()
        migration = db.scalar(text("select version_num from core.alembic_version"))
        size = db.scalar(text("select pg_database_size(current_database())"))
        alive = any(at - w.last_seen_at < timedelta(seconds=60) for w in workers)
    with ws.session() as db:
        at = now(db)
        counts = dict(db.execute(select(Job.status, func.count()).group_by(Job.status)).all())
        oldest = db.scalar(select(func.min(Job.run_at)).where(Job.status == "queued", Job.run_at <= at))
        dead = db.scalars(select(DeadLetterJob).where(DeadLetterJob.resolution.is_(None)).order_by(DeadLetterJob.created_at.desc()).limit(50)).all()
        unclear = db.execute(select(OutboxMessage, Contact.username).outerjoin(Contact, Contact.id == OutboxMessage.contact_id).where(OutboxMessage.status == "ambiguous").order_by(OutboxMessage.created_at.desc()).limit(50)).all()
        retries = db.execute(select(JobRetry, Job.kind).join(Job, Job.id == JobRetry.job_id).order_by(JobRetry.created_at.desc()).limit(20)).all()
        return {
            "database": {"ok": True, "migration": migration, "size_bytes": size}, "worker": {"ok": alive, "items": [{"id": w.worker_id, "kind": w.kind, "last_seen_at": w.last_seen_at, "started_at": w.started_at} for w in workers]},
            "queue": {**{k: counts.get(k, 0) for k in ("queued", "running", "done", "dead")}, "lag_seconds": int((at - oldest).total_seconds()) if oldest else 0},
            "config": {"environment": s.app_env, "public_base_url": s.public_base_url, "meta_configured": s.meta_configured, "graph_version": s.meta_graph_version, "encryption_key_version": s.encryption_active_version, "embedded_worker": s.run_embedded_worker},
            "emergency_stop": settings_store.load(db).emergency_stop,
            "dead_letters": [{"id": d.id, "kind": d.kind, "error": d.error, "created_at": d.created_at} for d in dead],
            "unclear_messages": [{"id": o.id, "contact": username, "purpose": o.purpose, "op": o.op, "error": o.error, "created_at": o.created_at} for o, username in unclear],
            "retries": [{"id": r.id, "kind": kind, "attempt": r.attempt, "error": r.error, "delay_seconds": r.delay_seconds, "created_at": r.created_at} for r, kind in retries],
        }


@router.post("/system/dead-letters/{dead_id}/{action}")
def resolve_dead_letter(dead_id: uuid.UUID, action: Literal["retry", "dismiss"], ws: WS, owner: Owner) -> dict:
    with ws.session() as db:
        d = db.scalar(select(DeadLetterJob).where(DeadLetterJob.id == dead_id).with_for_update())
        if not d or d.resolution:
            raise not_found("Failed job")
        job = db.get_one(Job, d.job_id)
        if action == "retry":
            if job.kind == "send_outbox":
                item, engine = _lock_item(db, job.payload["outbox_id"])
                if not item:
                    raise not_found("Message")
                if item.status == "failed":
                    item.status = "pending"
                    decision = policy.check(db, item)
                    if decision.action == "block":
                        raise AppError(f"This message can no longer be sent. {decision.reason}", 409, decision.code)
                    if engine and engine.ex.status == "failed" and engine.state.waiting_kind == "send":
                        engine.ex.status, engine.ex.status_reason = "waiting", None
            job.status, job.attempts, job.run_at, job.finished_at, job.locked_by = "queued", 0, now(db), None, None
        d.resolution, d.resolved_at = ("retried" if action == "retry" else "dismissed"), now(db)
    with core_session() as db:
        audit(db, f"job.{action}", str(dead_id), owner.ip, ws.env)
    return {"ok": True}


@router.post("/system/unclear-messages/{outbox_id}/{action}")
def resolve_unclear(outbox_id: uuid.UUID, action: Literal["sent", "resend", "dismiss"], ws: WS, owner: Owner) -> dict:
    """The owner decides what happened to a message Instagram never confirmed."""
    with ws.session() as db:
        item, engine = _lock_item(db, str(outbox_id))
        if not item or item.status != "ambiguous":
            raise not_found("Message")
        if action == "sent":
            accept_outbox(db, item, f"confirmed:{item.id}", None, used_buttons=item.op == "message")
        elif action == "dismiss":
            item.status, item.error = "failed", "Dismissed by you"
            if engine and engine.ex.status == "review":
                engine.finish("stopped", "Dismissed after an unconfirmed message")
        else:
            item.status = "pending"
            decision = policy.check(db, item)
            if decision.action == "block":
                raise AppError(f"This message can no longer be sent. {decision.reason}", 409, decision.code)
            if engine and engine.ex.status == "review":
                engine.ex.status, engine.ex.status_reason = "waiting", None
            enqueue(db, "send_outbox", {"outbox_id": str(item.id)}, dedupe_key=f"resend:{item.id}:{item.attempts}", priority=50)
    with core_session() as db:
        audit(db, f"message.unclear_{action}", str(outbox_id), owner.ip, ws.env)
    return {"ok": True}


class Stop(BaseModel):
    enabled: bool


@router.post("/system/emergency-stop")
def emergency_stop(body: Stop, ws: WS, owner: Owner) -> dict:
    with ws.session() as db:
        settings_store.save(db, {"emergency_stop": body.enabled})
    with core_session() as db:
        audit(db, "emergency_stop.on" if body.enabled else "emergency_stop.off", None, owner.ip, ws.env)
    return {"emergency_stop": body.enabled}


@router.get("/notifications")
def notifications(ws: WS) -> dict:
    with ws.session() as db:
        rows = db.scalars(select(Notification).order_by(Notification.created_at.desc()).limit(50)).all()
        return {"unread": sum(1 for n in rows if not n.read_at), "emergency_stop": settings_store.load(db).emergency_stop,
                "items": [{"id": n.id, "level": n.level, "title": n.title, "body": n.body, "link": n.link, "count": n.count, "read": n.read_at is not None, "created_at": n.created_at} for n in rows]}


@router.post("/notifications/read")
def read_notifications(ws: WS) -> dict:
    with ws.session() as db:
        db.execute(update(Notification).where(Notification.read_at.is_(None)).values(read_at=now(db)))
    return {"ok": True}


@router.get("/settings")
def get_workspace_settings(ws: WS) -> dict:
    with ws.session() as db:
        return settings_store.load(db).model_dump()


@router.put("/settings")
def put_settings(body: dict, ws: WS, owner: Owner) -> dict:
    allowed = set(settings_store.WorkspaceSettings.model_fields) - {"emergency_stop", "follow_gate_acknowledged_at"}
    changes = {k: v for k, v in body.items() if k in allowed}
    with ws.session() as db:
        saved = settings_store.save(db, changes)
    with core_session() as db:
        audit(db, "settings.updated", None, owner.ip, ws.env, fields=sorted(changes))
    return saved.model_dump()
