"""Durable PostgreSQL job queue: claimed with SKIP LOCKED, protected by leases, retried with backoff."""
from __future__ import annotations

import random
import uuid
from datetime import datetime, timedelta
from typing import Any

from sqlalchemy import or_, select, update
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from ..core.logging import correlation_id
from ..db import now
from ..models import DeadLetterJob, Job, JobRetry, Notification

LEASE = timedelta(seconds=120)


class RetryLater(Exception):
    """Try again. `consume` False means waiting was expected and does not use up an attempt."""

    def __init__(self, reason: str, delay: int | None = None, consume: bool = True):
        super().__init__(reason)
        self.reason, self.delay, self.consume = reason, delay, consume


class Fatal(Exception):
    """Retrying cannot help. The job goes to the dead-letter queue."""


def enqueue(
    db: Session, kind: str, payload: dict[str, Any], *, dedupe_key: str | None = None,
    run_at: datetime | None = None, priority: int = 100, max_attempts: int = 6,
) -> uuid.UUID | None:
    """Returns None when a job with the same dedupe key already exists."""
    at = now(db)
    cid = correlation_id.get()
    return db.scalar(
        insert(Job).values(
            id=uuid.uuid4(), kind=kind, payload=payload, dedupe_key=dedupe_key, status="queued", priority=priority,
            run_at=run_at or at, attempts=0, max_attempts=max_attempts, created_at=at,
            correlation_id=cid if cid != "-" else uuid.uuid4().hex[:16],
        ).on_conflict_do_nothing(index_elements=["dedupe_key"]).returning(Job.id)
    )


def claim(db: Session, worker_id: str, kinds: list[str] | None = None) -> Job | None:
    at = now(db)
    stmt = select(Job).where(Job.status == "queued", Job.run_at <= at)
    if kinds:
        stmt = stmt.where(Job.kind.in_(kinds))
    job = db.scalar(stmt.order_by(Job.priority, Job.run_at).limit(1).with_for_update(skip_locked=True))
    if job:
        job.status, job.locked_by, job.locked_until = "running", worker_id, at + LEASE
        job.attempts += 1
    return job


def recover_expired(db: Session) -> int:
    """Requeue jobs whose worker died. Handlers are written to be safe to run again."""
    at = now(db)
    result = db.execute(
        update(Job).where(Job.status == "running", or_(Job.locked_until.is_(None), Job.locked_until < at))
        .values(status="queued", locked_by=None, locked_until=None, run_at=at, last_error="Recovered after the worker stopped")
    )
    return result.rowcount


def complete(db: Session, job_id: uuid.UUID, worker_id: str) -> None:
    db.execute(update(Job).where(Job.id == job_id, Job.locked_by == worker_id).values(status="done", finished_at=now(db), locked_until=None, last_error=None))


def backoff(attempt: int) -> int:
    """Exponential with full jitter: about 2s, 4s, 8s ... capped at 15 minutes."""
    ceiling = min(900, 2 ** (attempt + 1))
    return max(1, int(random.uniform(ceiling / 2, ceiling)))


def reschedule(db: Session, job_id: uuid.UUID, worker_id: str, exc: RetryLater) -> str:
    job = db.scalar(select(Job).where(Job.id == job_id, Job.locked_by == worker_id).with_for_update())
    if not job:
        return "lost"
    if exc.consume and job.attempts >= job.max_attempts:
        bury(db, job, exc.reason)
        return "dead"
    delay = exc.delay if exc.delay is not None else backoff(job.attempts)
    if exc.consume:
        db.add(JobRetry(job_id=job.id, attempt=job.attempts, error=exc.reason, delay_seconds=delay, created_at=now(db)))
    else:
        job.attempts -= 1
    job.status, job.locked_by, job.locked_until = "queued", None, None
    job.run_at, job.last_error = now(db) + timedelta(seconds=delay), exc.reason
    return "retry"


def bury(db: Session, job: Job, error: str) -> None:
    at = now(db)
    job.status, job.finished_at, job.last_error, job.locked_until = "dead", at, error, None
    db.execute(
        insert(DeadLetterJob).values(id=uuid.uuid4(), job_id=job.id, kind=job.kind, error=error, created_at=at)
        .on_conflict_do_update(index_elements=["job_id"], set_={"error": error, "created_at": at, "resolution": None, "resolved_at": None})
    )
    notify(db, f"dead:{job.kind}", "error", "A background job failed", f"{job.kind}: {error}", "/health")


def notify(db: Session, key: str, level: str, title: str, body: str, link: str | None = None) -> None:
    at = now(db)
    db.execute(
        insert(Notification).values(id=uuid.uuid4(), dedupe_key=key, level=level, title=title, body=body[:1000], link=link, created_at=at, count=1)
        .on_conflict_do_update(
            index_elements=["dedupe_key"],
            set_={"count": Notification.count + 1, "body": body[:1000], "title": title, "level": level, "read_at": None, "created_at": at},
        )
    )
