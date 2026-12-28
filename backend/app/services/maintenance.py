"""Periodic work: token refresh, health checks, media sync, comment polling and data retention."""
from __future__ import annotations

import logging
import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert

from ..core import settings_store
from ..core.crypto import decrypt, encrypt
from ..db import Workspace, core_session, now
from ..meta import client as meta
from ..meta.errors import ProviderError
from ..meta.factory import provider_for
from ..meta.provider import MediaItem
from ..meta.webhooks import Event
from ..models import (
    AccountPermission, AnalyticsEvent, AuditLog, EncryptedCredential, InstagramAccount, InstagramMedia, Job, LoginAttempt, Message, Comment,
    OAuthState, OutboxMessage, OwnerSession, WebhookEvent,
)

log = logging.getLogger("victorflow.maintenance")


def _accounts(ws: Workspace, payload: dict[str, Any]) -> list[InstagramAccount]:
    with ws.session() as db:
        q = select(InstagramAccount).where(InstagramAccount.status.in_(("connected", "restricted")))
        if payload.get("account_id"):
            q = select(InstagramAccount).where(InstagramAccount.id == payload["account_id"])
        return list(db.scalars(q))


def _problem(ws: Workspace, account_id: uuid.UUID, exc: ProviderError) -> None:
    from ..jobs.handlers import mark_account_problem

    with ws.session() as db:
        mark_account_problem(db, db.get_one(InstagramAccount, account_id), exc)


def refresh_tokens(ws: Workspace, payload: dict[str, Any]) -> None:
    """Long-lived tokens last 60 days and can be refreshed once they are 24 hours old."""
    if ws.is_sim:
        return
    for account in _accounts(ws, payload):
        with ws.session() as db:
            cred = db.scalar(select(EncryptedCredential).where(EncryptedCredential.account_id == account.id, EncryptedCredential.kind == "access_token"))
            at = now(db)
            if not cred or at - cred.issued_at < timedelta(hours=24):
                continue
            if not payload.get("force") and cred.expires_at and cred.expires_at - at > timedelta(days=30):
                continue
            token, cred_id = decrypt(cred.secret_enc, "access_token"), cred.id
        try:
            fresh, expires = meta.refresh_token(token)
        except ProviderError as exc:
            if exc.kind == "auth":
                _problem(ws, account.id, exc)
            else:
                log.warning("token refresh failed", extra={"ctx": {"account": str(account.id), "kind": exc.kind}})
            continue
        with ws.session() as db:
            row = db.get_one(EncryptedCredential, cred_id)
            row.secret_enc, row.expires_at, row.issued_at = encrypt(fresh, "access_token"), expires, now(db)


def check_accounts(ws: Workspace, payload: dict[str, Any]) -> None:
    for account in _accounts(ws, payload):
        provider = provider_for(ws, account.id)
        try:
            info = provider.get_account()
            subscribed = provider.get_subscriptions()
        except ProviderError as exc:
            _problem(ws, account.id, exc)
            continue
        with ws.session() as db:
            a = db.get_one(InstagramAccount, account.id)
            a.last_api_ok_at = now(db)
            a.username = info.get("username") or a.username
            a.name = info.get("name") or a.name
            a.account_type = info.get("account_type") or a.account_type
            a.followers_count = info.get("followers_count", a.followers_count)
            a.profile_picture_url = info.get("profile_picture_url") or a.profile_picture_url
            a.subscribed_fields = subscribed
            if a.status == "restricted":
                a.status, a.status_reason = "connected", None


def upsert_media(ws: Workspace, account_id: uuid.UUID, items: list[MediaItem]) -> None:
    with ws.session() as db:
        for m in items:
            values = dict(media_type=m.media_type, is_reel=m.is_reel, caption=m.caption, permalink=m.permalink, thumbnail_url=m.thumbnail_url,
                          like_count=m.like_count, comments_count=m.comments_count, published_at=m.published_at, missing_since=None)
            db.execute(insert(InstagramMedia).values(id=uuid.uuid4(), account_id=account_id, ig_media_id=m.ig_media_id, **values)
                       .on_conflict_do_update(index_elements=["account_id", "ig_media_id"], set_=values))


def sync_media(ws: Workspace, payload: dict[str, Any]) -> None:
    if ws.is_sim:
        return
    for account in _accounts(ws, payload):
        provider = provider_for(ws, account.id)
        try:
            items = provider.list_media(200)
        except ProviderError as exc:
            _problem(ws, account.id, exc)
            if payload.get("account_id"):
                raise
            continue
        upsert_media(ws, account.id, items)
        found = {m.ig_media_id for m in items}
        oldest = min((m.published_at for m in items if m.published_at), default=None)
        with ws.session() as db:
            a = db.get_one(InstagramAccount, account.id)
            a.media_synced_at = a.last_api_ok_at = now(db)
            # Only posts inside the range just listed can be called missing.
            for row in db.scalars(select(InstagramMedia).where(InstagramMedia.account_id == account.id, InstagramMedia.missing_since.is_(None))):
                if row.ig_media_id not in found and oldest and row.published_at and row.published_at >= oldest:
                    row.missing_since = now(db)
            granted = db.scalar(select(AccountPermission.granted).where(
                AccountPermission.account_id == account.id, AccountPermission.permission == "instagram_business_manage_insights"))
        if granted:
            _sync_insights(ws, account.id, provider, items[:25])


def _sync_insights(ws: Workspace, account_id: uuid.UUID, provider: Any, items: list[MediaItem]) -> None:
    for m in items:
        if m.media_type == "CAROUSEL_ALBUM" and m.is_reel:
            continue
        try:
            insights = provider.get_insights(m.ig_media_id)
        except ProviderError as exc:
            if exc.kind in ("auth", "permission", "rate_limited", "restricted"):
                return
            continue
        with ws.session() as db:
            db.execute(update(InstagramMedia).where(InstagramMedia.account_id == account_id, InstagramMedia.ig_media_id == m.ig_media_id)
                       .values(insights=insights, insights_at=now(db)))


def poll_comments(ws: Workspace, payload: dict[str, Any]) -> None:
    """Read new comments through the official endpoint when comment webhooks are not arriving."""
    from .ingest import active_triggers, record_events

    if ws.is_sim:
        return
    for account in _accounts(ws, {}):
        with ws.session() as db:
            settings = settings_store.load(db)
            fresh_webhook = account.last_comment_webhook_at and now(db) - account.last_comment_webhook_at < timedelta(days=7)
            if settings.emergency_stop or account.paused or settings.comment_polling == "off" or (settings.comment_polling == "auto" and fresh_webhook):
                continue
            # An hour of grace, so a comment written just before the end is still found. Matching uses the time of the comment.
            triggers = active_triggers(db, account.id, "trigger.comment", now(db), timedelta(hours=1))
            if not triggers:
                continue
            since = min(max(a.published_at, a.starts_at or a.published_at) for a, _ in triggers).replace(microsecond=0)
            wanted = list(dict.fromkeys(m for _, t in triggers if t.config["media_scope"] == "selected" for m in t.config["media_ids"]))
            if any(t.config["media_scope"] != "selected" for _, t in triggers):
                wanted += db.scalars(select(InstagramMedia.ig_media_id).where(InstagramMedia.account_id == account.id, InstagramMedia.missing_since.is_(None))
                                     .order_by(InstagramMedia.published_at.desc()).limit(10)).all()
        provider = provider_for(ws, account.id)
        for media_id in list(dict.fromkeys(wanted))[:25]:
            try:
                comments = provider.list_comments(media_id)
            except ProviderError as exc:
                if exc.kind == "not_found":
                    with ws.session() as db:
                        db.execute(update(InstagramMedia).where(InstagramMedia.account_id == account.id, InstagramMedia.ig_media_id == media_id,
                                                                InstagramMedia.missing_since.is_(None)).values(missing_since=now(db)))
                    continue
                _problem(ws, account.id, exc)
                break
            events = [
                Event(account.ig_user_id, "comment", f"comment:{c.ig_comment_id}", {
                    "comment_id": c.ig_comment_id, "media_id": media_id, "text": c.text, "from_id": c.from_id, "username": c.username,
                    "parent_id": c.parent_id, "time": c.commented_at.timestamp(),
                }) for c in comments if c.commented_at >= since
            ]
            with ws.session() as db:
                record_events(db, events, "poll")
                db.get_one(InstagramAccount, account.id).last_api_ok_at = now(db)
                db.execute(update(InstagramMedia).where(InstagramMedia.account_id == account.id, InstagramMedia.ig_media_id == media_id).values(last_polled_at=now(db)))


def cleanup(ws: Workspace, payload: dict[str, Any]) -> None:
    with ws.session() as db:
        s, at = settings_store.load(db), now(db)
        db.execute(delete(WebhookEvent).where(WebhookEvent.received_at < at - timedelta(days=s.retention_events_days)))
        db.execute(delete(Job).where(Job.status == "done", Job.finished_at < at - timedelta(days=s.retention_events_days)))
        db.execute(delete(OAuthState).where(OAuthState.expires_at < at - timedelta(days=1)))
        db.execute(delete(Message).where(Message.created_at < at - timedelta(days=s.retention_messages_days)))
        db.execute(delete(Comment).where(Comment.created_at < at - timedelta(days=s.retention_messages_days)))
        db.execute(delete(AnalyticsEvent).where(AnalyticsEvent.occurred_at < at - timedelta(days=s.retention_analytics_days)))
        # Sent payloads can contain resource links. Finished ones are only kept as long as messages are.
        db.execute(delete(OutboxMessage).where(OutboxMessage.created_at < at - timedelta(days=s.retention_messages_days), OutboxMessage.status.in_(("accepted", "blocked"))))
    if not ws.is_sim:
        with core_session() as db:
            at = now(db)
            db.execute(delete(OwnerSession).where(OwnerSession.expires_at < at - timedelta(days=7)))
            db.execute(delete(LoginAttempt).where(LoginAttempt.created_at < at - timedelta(days=30)))
            db.execute(delete(AuditLog).where(AuditLog.created_at < at - timedelta(days=730)))
