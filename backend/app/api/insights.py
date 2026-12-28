"""Dashboard numbers. Every figure is counted from recorded events."""
from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Annotated
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends
from sqlalchemy import func, select

from ..core.errors import AppError
from ..db import core_session, now
from ..models import AnalyticsEvent, Automation, InstagramMedia, Job, OutboxMessage, Owner as OwnerRow
from .deps import WS, Owner

router = APIRouter(prefix="/api/analytics", tags=["analytics"])
SERIES = ("comment", "keyword_match", "opening_dm", "interaction", "follower_verified", "resource_sent", "link_click")


class Range:
    def __init__(self, _: Owner, range: str = "7d", start: date | None = None, end: date | None = None):
        with core_session() as db:
            self.tz = ZoneInfo(db.scalar(select(OwnerRow.timezone)) or "Asia/Kolkata")
        self.name, self.start, self.end = range, start, end

    def bounds(self, at: datetime) -> tuple[datetime, datetime]:
        today = at.astimezone(self.tz).date()
        if self.name == "custom":
            if not self.start or not self.end or self.start > self.end or (self.end - self.start).days > 366:
                raise AppError("Choose a start and end date up to one year apart.", 422, "bad_range")
            first, last = self.start, self.end
        elif self.name == "today":
            first = last = today
        elif self.name == "yesterday":
            first = last = today - timedelta(days=1)
        else:
            days = {"7d": 7, "30d": 30, "90d": 90}.get(self.name)
            if not days:
                raise AppError("Unknown date range.", 422, "bad_range")
            first, last = today - timedelta(days=days - 1), today
        return datetime.combine(first, time.min, self.tz), datetime.combine(last + timedelta(days=1), time.min, self.tz)


R = Annotated[Range, Depends(Range)]


def _rate(part: int, whole: int) -> float | None:
    return round(100 * part / whole, 1) if whole else None


@router.get("/summary")
def summary(ws: WS, r: R) -> dict:
    with ws.session() as db:
        start, end = r.bounds(now(db))
        rows = dict(db.execute(select(AnalyticsEvent.kind, func.count()).where(AnalyticsEvent.occurred_at >= start, AnalyticsEvent.occurred_at < end).group_by(AnalyticsEvent.kind)).all())
        c = {k: rows.get(k, 0) for k in (*SERIES, "follower_converted", "message_failed", "message_blocked", "verification_unknown", "public_reply", "execution_completed")}
        status = dict(db.execute(select(Automation.status, func.count()).group_by(Automation.status)).all())
        return {
            "start": start, "end": end, "counts": c,
            "automations": {"total": sum(v for k, v in status.items() if k != "archived"), "active": status.get("active", 0)},
            "pending_jobs": db.scalar(select(func.count()).select_from(Job).where(Job.status.in_(("queued", "running")), Job.kind.in_(("send_outbox", "process_event", "verify_follower", "resume_delay")))),
            "needs_review": db.scalar(select(func.count()).select_from(OutboxMessage).where(OutboxMessage.status == "ambiguous")),
            # Counts events inside the range, so a run that crosses midnight can add to two different days.
            "rates": {"comment_to_dm": _rate(c["opening_dm"], c["comment"]), "dm_to_verified": _rate(c["follower_verified"], c["opening_dm"]),
                      "verified_to_resource": _rate(c["resource_sent"], c["follower_verified"]), "resource_to_click": _rate(c["link_click"], c["resource_sent"]),
                      "conversion": _rate(c["resource_sent"], c["keyword_match"])},
        }


@router.get("/series")
def series(ws: WS, r: R, bucket: str = "day") -> dict:
    if bucket not in ("day", "week", "month"):
        raise AppError("Unknown grouping.", 422)
    with ws.session() as db:
        start, end = r.bounds(now(db))
        slot = func.date_trunc(bucket, func.timezone(str(r.tz), AnalyticsEvent.occurred_at)).label("slot")
        rows = db.execute(select(slot, AnalyticsEvent.kind, func.count()).where(AnalyticsEvent.occurred_at >= start, AnalyticsEvent.occurred_at < end, AnalyticsEvent.kind.in_(SERIES)).group_by(slot, AnalyticsEvent.kind)).all()
        points: dict[str, dict] = {}
        day, last = start.date(), (end - timedelta(days=1)).date()
        while day <= last:
            key = day if bucket == "day" else day - timedelta(days=day.weekday()) if bucket == "week" else day.replace(day=1)
            points.setdefault(key.isoformat(), {"date": key.isoformat(), **dict.fromkeys(SERIES, 0)})
            day += timedelta(days=1)
        for s, kind, count in rows:
            points[s.date().isoformat()][kind] = count
        return {"points": list(points.values())}


@router.get("/top")
def top(ws: WS, r: R) -> dict:
    with ws.session() as db:
        start, end = r.bounds(now(db))
        inside = (AnalyticsEvent.occurred_at >= start, AnalyticsEvent.occurred_at < end)

        def split(column, limit: int) -> list:
            matched = func.count().filter(AnalyticsEvent.kind == "keyword_match")
            sent = func.count().filter(AnalyticsEvent.kind == "resource_sent")
            return db.execute(select(column, matched, sent).where(*inside, column.is_not(None)).group_by(column).having(matched > 0).order_by(matched.desc(), sent.desc()).limit(limit)).all()

        media = {m.ig_media_id: m for m in db.scalars(select(InstagramMedia))}
        names = dict(db.execute(select(Automation.id, Automation.name)).all())
        return {
            "media": [{"ig_media_id": k, "id": media[k].id if k in media else None, "caption": media[k].caption if k in media else None, "thumbnail_url": media[k].thumbnail_url if k in media else None,
                       "matches": a, "resources": b} for k, a, b in split(AnalyticsEvent.ig_media_id, 8)],
            "keywords": [{"keyword": "Any comment" if k == "*" else k, "matches": a, "resources": b} for k, a, b in split(AnalyticsEvent.keyword, 8)],
            "automations": [{"id": k, "name": names.get(k, "Deleted automation"), "matches": a, "resources": b} for k, a, b in split(AnalyticsEvent.automation_id, 8)],
        }
