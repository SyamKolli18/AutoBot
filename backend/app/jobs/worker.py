"""Worker loop. Runs inside the web service or as a separate process: `python -m app.jobs.worker`."""
from __future__ import annotations

import logging
import os
import signal
import socket
import threading
import uuid

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert

from ..config import get_settings
from ..core import settings_store
from ..core.logging import configure_logging, correlation_id
from ..db import Workspace, core_session, now
from ..models import Job, WorkerHeartbeat
from . import queue
from .handlers import HANDLERS

log = logging.getLogger("victorflow.worker")


def run_one(ws: Workspace, worker_id: str) -> bool:
    """Claim and run one due job. Returns False when nothing is due."""
    with ws.session() as db:
        job = queue.claim(db, worker_id)
        if not job:
            return False
        db.flush()  # save the claim before detaching the row
        db.expunge(job)
    token = correlation_id.set(job.correlation_id or "-")
    try:
        HANDLERS[job.kind](ws, job)
    except queue.RetryLater as exc:
        with ws.session() as db:
            outcome = queue.reschedule(db, job.id, worker_id, exc)
        log.info("job rescheduled", extra={"ctx": {"kind": job.kind, "job": str(job.id), "outcome": outcome, "reason": exc.reason}})
    except queue.Fatal as exc:
        with ws.session() as db:
            row = db.scalar(select(Job).where(Job.id == job.id, Job.locked_by == worker_id).with_for_update())
            if row:
                queue.bury(db, row, str(exc))
        log.warning("job failed", extra={"ctx": {"kind": job.kind, "job": str(job.id)}})
    except Exception as exc:
        log.exception("job crashed", extra={"ctx": {"kind": job.kind, "job": str(job.id)}})
        with ws.session() as db:
            queue.reschedule(db, job.id, worker_id, queue.RetryLater(f"{type(exc).__name__}: unexpected error"))
    else:
        with ws.session() as db:
            queue.complete(db, job.id, worker_id)
    finally:
        correlation_id.reset(token)
    return True


def drain(ws: Workspace, worker_id: str = "drain", limit: int = 500) -> int:
    """Run every job that is due right now."""
    count = 0
    while count < limit and run_one(ws, worker_id):
        count += 1
    return count


def schedule_periodic(ws: Workspace) -> None:
    """Persisted schedule: the dedupe key holds the time slot, so any number of workers creates each job once."""
    with ws.session() as db:
        at = now(db)
        plan = {"cleanup": 86400}
        if not ws.is_sim:
            plan |= {"refresh_tokens": 43200, "check_accounts": 3600, "sync_media": 21600, "poll_comments": settings_store.load(db).comment_poll_seconds}
        for kind, every in plan.items():
            queue.enqueue(db, kind, {}, dedupe_key=f"periodic:{kind}:{int(at.timestamp()) // every}", priority=200, max_attempts=2)
        queue.recover_expired(db)


class Worker:
    def __init__(self, kind: str = "embedded", threads: int = 2):
        self.kind, self.threads_per_env = kind, threads
        self.id = f"{socket.gethostname()[:40]}:{os.getpid()}:{uuid.uuid4().hex[:6]}"
        self.stop_event, self.threads = threading.Event(), []

    def start(self) -> None:
        plans = [("live", self.threads_per_env), ("sim", 1)]
        self.threads = [
            threading.Thread(target=self._loop, args=(Workspace(env), f"{self.id}:{env}:{i}"), daemon=True, name=f"worker-{env}-{i}")
            for env, n in plans for i in range(n)
        ] + [threading.Thread(target=self._beat, daemon=True, name="worker-schedule")]
        for t in self.threads:
            t.start()
        log.info("worker started", extra={"ctx": {"worker": self.id, "kind": self.kind}})

    def stop(self, timeout: float = 20) -> None:
        self.stop_event.set()
        for t in self.threads:
            t.join(timeout)

    def _loop(self, ws: Workspace, worker_id: str) -> None:
        wait, failures = get_settings().worker_poll_seconds, 0
        while not self.stop_event.is_set():
            try:
                busy = run_one(ws, worker_id)
                failures = 0
            except Exception:
                failures += 1
                log.exception("worker loop error; reconnecting")
                self.stop_event.wait(min(60, 2 ** failures))
                continue
            if not busy:
                self.stop_event.wait(wait)

    def _beat(self) -> None:
        first = True
        while not self.stop_event.is_set():
            try:
                with core_session() as db:
                    at = now(db)
                    db.execute(
                        insert(WorkerHeartbeat).values(worker_id=self.id, kind=self.kind, started_at=at, last_seen_at=at)
                        .on_conflict_do_update(index_elements=["worker_id"], set_={"last_seen_at": at})
                    )
                    if first:
                        from datetime import timedelta

                        from sqlalchemy import delete

                        db.execute(delete(WorkerHeartbeat).where(WorkerHeartbeat.last_seen_at < at - timedelta(days=1)))
                for env in ("live", "sim"):
                    schedule_periodic(Workspace(env))
                first = False
            except Exception:
                log.exception("scheduler error; retrying")
            self.stop_event.wait(15)


def main() -> None:
    configure_logging(get_settings().log_level)
    worker = Worker("dedicated", threads=4)
    for sig in (signal.SIGINT, signal.SIGTERM):
        signal.signal(sig, lambda *_: worker.stop_event.set())
    worker.start()
    while not worker.stop_event.wait(1):
        pass
    worker.stop()


if __name__ == "__main__":
    main()
