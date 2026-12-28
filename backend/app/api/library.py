"""Resources and Instagram media."""
from __future__ import annotations

import hashlib
import re
import uuid
from datetime import datetime
from typing import Literal

from fastapi import APIRouter, File, Form, UploadFile
from pydantic import BaseModel, Field
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from ..config import get_settings
from ..core.auth import audit
from ..core.crypto import decrypt, encrypt
from ..core.errors import AppError, not_found
from ..db import core_session, now
from ..meta.errors import ProviderError
from ..models import AnalyticsEvent, Automation, ClickEvent, InstagramAccount, InstagramMedia, Resource, ResourceDelivery, ResourceFile
from ..services import maintenance
from ..services.urls import url_problem
from .automations import _trigger_summary
from .deps import WS, Owner, Page, paginate

router = APIRouter(prefix="/api", tags=["library"])


class ResourceBody(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    description: str | None = Field(None, max_length=1000)
    category: Literal["google_drive", "google_docs", "pdf", "zip", "website", "notion", "github", "video", "link"] = "link"
    url: str | None = Field(None, max_length=2000)
    button_label: str = Field("DOWNLOAD NOW", min_length=1, max_length=20)
    enabled: bool = True
    expires_at: datetime | None = None
    track_clicks: bool = False
    link_ttl_hours: int | None = Field(None, ge=1, le=8760)


def _usage(db: Session) -> dict[str, list[dict]]:
    used: dict[str, list[dict]] = {}
    for a in db.scalars(select(Automation).where(Automation.status != "archived")):
        for rid in {n["config"].get("resource_id") for n in a.draft_graph.get("nodes", [])} - {None, ""}:
            used.setdefault(rid, []).append({"id": a.id, "name": a.name, "status": a.status})
    return used


def _view(db: Session, r: Resource, used: dict, stats: dict) -> dict:
    file = db.execute(select(ResourceFile.filename, ResourceFile.size).where(ResourceFile.resource_id == r.id)).first() if r.kind == "file" else None
    sent, clicks = stats.get(r.id, (0, 0))
    return {
        "id": r.id, "name": r.name, "description": r.description, "category": r.category, "kind": r.kind, "url_host": r.url_host, "button_label": r.button_label, "enabled": r.enabled,
        "expires_at": r.expires_at, "track_clicks": r.track_clicks, "link_ttl_hours": r.link_ttl_hours, "file": {"name": file[0], "size": file[1]} if file else None,
        "automations": used.get(str(r.id), []), "deliveries": sent, "clicks": clicks, "created_at": r.created_at, "updated_at": r.updated_at,
    }


def _stats(db: Session) -> dict:
    sent = dict(db.execute(select(ResourceDelivery.resource_id, func.count()).where(ResourceDelivery.status == "sent").group_by(ResourceDelivery.resource_id)).all())
    clicks = dict(db.execute(select(ResourceDelivery.resource_id, func.count()).join(ClickEvent, ClickEvent.delivery_id == ResourceDelivery.id)
                             .where(ClickEvent.likely_bot.is_(False)).group_by(ResourceDelivery.resource_id)).all())
    return {k: (sent.get(k, 0), clicks.get(k, 0)) for k in {*sent, *clicks}}


def _get(db: Session, rid: uuid.UUID) -> Resource:
    row = db.get(Resource, rid)
    if not row:
        raise not_found("Resource")
    return row


def _set_url(r: Resource, url: str) -> None:
    from urllib.parse import urlsplit

    problem = url_problem(url.strip())
    if problem:
        raise AppError(problem, 422, "invalid_url")
    r.url_enc, r.url_host = encrypt(url.strip(), "resource_url"), urlsplit(url.strip()).hostname


@router.get("/resources")
def list_resources(ws: WS, q: str = "", category: str = "") -> dict:
    with ws.session() as db:
        stmt = select(Resource).order_by(Resource.created_at.desc())
        if q:
            stmt = stmt.where(or_(Resource.name.icontains(q[:100], autoescape=True), Resource.description.icontains(q[:100], autoescape=True)))
        if category:
            stmt = stmt.where(Resource.category == category)
        used, stats = _usage(db), _stats(db)
        return {"items": [_view(db, r, used, stats) for r in db.scalars(stmt)]}


@router.post("/resources")
def create_resource(body: ResourceBody, ws: WS, owner: Owner) -> dict:
    with ws.session() as db:
        r = Resource(id=uuid.uuid4(), kind="link", updated_at=now(db), **body.model_dump(exclude={"url"}))
        _set_url(r, body.url or "")
        db.add(r)
        db.flush()
        db.refresh(r)
        out = _view(db, r, {}, {})
    with core_session() as db:
        audit(db, "resource.created", str(out["id"]), owner.ip, ws.env, name=out["name"])
    return out


MAGIC = {"pdf": ("application/pdf", b"%PDF-"), "zip": ("application/zip", b"PK\x03\x04"), "png": ("image/png", b"\x89PNG\r\n\x1a\n"), "jpg": ("image/jpeg", b"\xff\xd8\xff")}


@router.post("/resources/files")
def upload(ws: WS, owner: Owner, file: UploadFile = File(), name: str = Form("", max_length=160), button_label: str = Form("DOWNLOAD NOW", min_length=1, max_length=20)) -> dict:
    """Stores a PDF, ZIP, PNG or JPG encrypted in the database. The content must match the extension."""
    s = get_settings()
    data = file.file.read(s.max_upload_mb * 1024 * 1024 + 1)
    if len(data) > s.max_upload_mb * 1024 * 1024:
        raise AppError(f"Files can be up to {s.max_upload_mb} MB.", 413, "too_large")
    filename = re.sub(r"[^\w .()\-]", "_", (file.filename or "file").replace("\\", "/").rsplit("/", 1)[-1])[-150:].strip(". ") or "file"
    ext = filename.rsplit(".", 1)[-1].lower().replace("jpeg", "jpg")
    if ext not in MAGIC or not data.startswith(MAGIC[ext][1]):
        raise AppError("Upload a valid PDF, ZIP, PNG or JPG file.", 422, "invalid_file")
    with ws.session() as db:
        r = Resource(id=uuid.uuid4(), kind="file", name=(name.strip() or filename)[:160], category=ext if ext in ("pdf", "zip") else "link", button_label=button_label,
                     track_clicks=True, link_ttl_hours=72, updated_at=now(db))
        db.add(r)
        db.flush()
        db.add(ResourceFile(resource_id=r.id, filename=filename, content_type=MAGIC[ext][0], size=len(data), sha256=hashlib.sha256(data).hexdigest(), data_enc=encrypt(data, "resource_file")))
        db.flush()
        db.refresh(r)
        out = _view(db, r, {}, {})
    with core_session() as db:
        audit(db, "resource.uploaded", str(out["id"]), owner.ip, ws.env, name=out["name"])
    return out


@router.get("/resources/{resource_id}/url")
def reveal_url(resource_id: uuid.UUID, ws: WS, owner: Owner) -> dict:
    """The link is left out of every list. Showing it is a separate, audited action."""
    with ws.session() as db:
        url = decrypt(_get(db, resource_id).url_enc, "resource_url")
    with core_session() as db:
        audit(db, "resource.url_viewed", str(resource_id), owner.ip, ws.env)
    return {"url": url}


@router.put("/resources/{resource_id}")
def update_resource(resource_id: uuid.UUID, body: ResourceBody, ws: WS, owner: Owner) -> dict:
    with ws.session() as db:
        r = _get(db, resource_id)
        for k, v in body.model_dump(exclude={"url"}).items():
            setattr(r, k, v)
        if body.url and r.kind == "link":
            _set_url(r, body.url)
        r.updated_at = now(db)
        db.flush()
        out = _view(db, r, _usage(db), _stats(db))
    with core_session() as db:
        audit(db, "resource.updated", str(resource_id), owner.ip, ws.env)
    return out


@router.post("/resources/{resource_id}/duplicate")
def duplicate_resource(resource_id: uuid.UUID, ws: WS) -> dict:
    with ws.session() as db:
        r = _get(db, resource_id)
        copy = Resource(id=uuid.uuid4(), name=f"{r.name[:150]} (copy)", description=r.description, category=r.category, kind=r.kind, url_enc=r.url_enc, url_host=r.url_host,
                        button_label=r.button_label, enabled=r.enabled, expires_at=r.expires_at, track_clicks=r.track_clicks, link_ttl_hours=r.link_ttl_hours, updated_at=now(db))
        db.add(copy)
        db.flush()
        file = db.get(ResourceFile, r.id)
        if file:
            db.add(ResourceFile(resource_id=copy.id, filename=file.filename, content_type=file.content_type, size=file.size, sha256=file.sha256, data_enc=file.data_enc))
            db.flush()
        db.refresh(copy)
        return _view(db, copy, {}, {})


@router.delete("/resources/{resource_id}")
def delete_resource(resource_id: uuid.UUID, ws: WS, owner: Owner) -> dict:
    with ws.session() as db:
        r = _get(db, resource_id)
        active = [a["name"] for a in _usage(db).get(str(resource_id), []) if a["status"] == "active"]
        if active:
            raise AppError(f"This resource is used by an active automation: {', '.join(active[:3])}. Pause it or choose another resource first.", 409, "in_use")
        db.delete(r)
    with core_session() as db:
        audit(db, "resource.deleted", str(resource_id), owner.ip, ws.env)
    return {"ok": True}


# ------------------------------------------------------------------ media


@router.get("/media")
def list_media(ws: WS, page: Page, q: str = "", kind: str = "", account_id: uuid.UUID | None = None, sort: str = "newest", linked: str = "") -> dict:
    order = {"newest": InstagramMedia.published_at.desc().nulls_last(), "oldest": InstagramMedia.published_at.asc().nulls_last(),
             "likes": InstagramMedia.like_count.desc().nulls_last(), "comments": InstagramMedia.comments_count.desc().nulls_last()}
    with ws.session() as db:
        by_media: dict[str, list[dict]] = {}
        broad: list[dict] = []
        for a in db.scalars(select(Automation).where(Automation.status != "archived")):
            t = _trigger_summary(a.draft_graph)
            item = {"id": a.id, "name": a.name, "status": a.status, "account_id": a.account_id, "scope": t["media_scope"]}
            if t["type"] == "trigger.comment" and t["media_scope"] == "selected":
                for m in t["media_ids"]:
                    by_media.setdefault(m, []).append(item)
            elif t["type"] == "trigger.comment":
                broad.append(item)
        stmt = select(InstagramMedia).order_by(order.get(sort, order["newest"]), InstagramMedia.id)
        if q:
            stmt = stmt.where(InstagramMedia.caption.icontains(q[:100], autoescape=True))
        if kind == "reels":
            stmt = stmt.where(InstagramMedia.is_reel)
        elif kind == "posts":
            stmt = stmt.where(InstagramMedia.is_reel.is_(False))
        if account_id:
            stmt = stmt.where(InstagramMedia.account_id == account_id)
        if linked == "yes":
            stmt = stmt.where(InstagramMedia.ig_media_id.in_(list(by_media)))
        elif linked == "no":
            stmt = stmt.where(InstagramMedia.ig_media_id.not_in(list(by_media)))
        data = paginate(db, stmt, page)
        items = [_media_view(m, by_media.get(m.ig_media_id, []) + [b for b in broad if b["account_id"] == m.account_id and b["scope"] == "all"]) for (m,) in data["rows"]]
        return {"total": data["total"], "page": data["page"], "page_size": data["page_size"], "items": items}


def _media_view(m: InstagramMedia, automations: list[dict]) -> dict:
    return {"id": m.id, "account_id": m.account_id, "ig_media_id": m.ig_media_id, "media_type": m.media_type, "is_reel": m.is_reel, "caption": m.caption, "permalink": m.permalink,
            "thumbnail_url": m.thumbnail_url, "like_count": m.like_count, "comments_count": m.comments_count, "insights": m.insights, "insights_at": m.insights_at,
            "published_at": m.published_at, "missing_since": m.missing_since, "automations": automations}


@router.post("/media/refresh")
def refresh_media(ws: WS) -> dict:
    if ws.is_sim:
        return {"ok": True}
    with ws.session() as db:
        ids = db.scalars(select(InstagramAccount.id).where(InstagramAccount.status == "connected")).all()
    if not ids:
        raise AppError("Connect an Instagram account first.", 409, "no_account")
    for account_id in ids:
        try:
            maintenance.sync_media(ws, {"account_id": str(account_id)})
        except ProviderError as exc:
            raise AppError(str(exc), 502, exc.kind) from exc
    return {"ok": True}


@router.get("/media/{media_id}/analytics")
def media_analytics(media_id: uuid.UUID, ws: WS) -> dict:
    with ws.session() as db:
        m = db.get(InstagramMedia, media_id)
        if not m:
            raise not_found("Post")
        counts = dict(db.execute(select(AnalyticsEvent.kind, func.count()).where(AnalyticsEvent.ig_media_id == m.ig_media_id).group_by(AnalyticsEvent.kind)).all())
        keywords = db.execute(select(AnalyticsEvent.keyword, func.count()).where(AnalyticsEvent.ig_media_id == m.ig_media_id, AnalyticsEvent.kind == "keyword_match")
                              .group_by(AnalyticsEvent.keyword).order_by(func.count().desc()).limit(10)).all()
        used = [{"id": a.id, "name": a.name, "status": a.status, "account_id": a.account_id, "scope": "selected"} for a in db.scalars(select(Automation).where(Automation.status != "archived"))
                if m.ig_media_id in _trigger_summary(a.draft_graph)["media_ids"]]
        return {**_media_view(m, used), "counts": counts, "keywords": [{"keyword": k, "count": c} for k, c in keywords]}
