"""Endpoints that work without a dashboard session: webhooks, Meta callbacks, resource links, health and policy pages."""
from __future__ import annotations

import json
import logging
import re
import uuid
from datetime import timezone
from urllib.parse import quote

from fastapi import APIRouter, Form, Request
from fastapi.responses import HTMLResponse, JSONResponse, PlainTextResponse, RedirectResponse, Response
from sqlalchemy import select, text

from ..config import get_settings
from ..core import settings_store
from ..core.crypto import constant_equals, decrypt, decrypt_bytes, hash_token, new_token, sign_download, verify_download
from ..db import Workspace, get_engine, now
from ..engine.runtime import track
from ..meta.webhooks import parse_signed_request, verify_signature
from ..models import (
    AutomationExecution, ClickEvent, Contact, DataDeletionRequest, EncryptedCredential, InstagramAccount, Resource, ResourceDelivery, ResourceFile,
)
from ..services.ingest import ingest_payload
from ..services.urls import url_problem

log = logging.getLogger("victorflow.public")
router = APIRouter()


@router.get("/healthz")
def healthz() -> dict:
    return {"status": "ok"}


@router.get("/readyz")
def readyz() -> JSONResponse:
    try:
        with get_engine().connect() as c:
            c.execute(text("select version_num from core.alembic_version"))
        return JSONResponse({"status": "ready"})
    except Exception:
        return JSONResponse({"status": "database unavailable"}, 503)


# ------------------------------------------------------------------ webhooks


@router.get("/api/webhooks/instagram")
def verify_webhook(request: Request) -> Response:
    q, expected = request.query_params, get_settings().meta_webhook_verify_token
    if q.get("hub.mode") == "subscribe" and expected and constant_equals(q.get("hub.verify_token", ""), expected):
        with Workspace("live").session() as db:
            settings_store.set_value(db, "webhook_verified_at", now(db).astimezone(timezone.utc).isoformat())
        return PlainTextResponse(q.get("hub.challenge", "")[:200])
    return PlainTextResponse("Forbidden", 403)


@router.post("/api/webhooks/instagram")
async def receive_webhook(request: Request) -> Response:
    """Signature first, then a durable write, then 200. All processing happens in jobs."""
    raw = await request.body()
    if not verify_signature(raw, request.headers.get("x-hub-signature-256"), get_settings().meta_app_secret):
        log.warning("webhook signature rejected")
        return PlainTextResponse("Invalid signature", 403)
    try:
        payload = json.loads(raw)
    except ValueError:
        return PlainTextResponse("Invalid JSON", 400)
    from starlette.concurrency import run_in_threadpool

    # If this raises, Meta gets a 500 and delivers the event again.
    await run_in_threadpool(ingest_payload, Workspace("live"), payload if isinstance(payload, dict) else {})
    return PlainTextResponse("EVENT_RECEIVED")


# ------------------------------------------------------------------ Meta account callbacks


def _signed_user(signed_request: str) -> str | None:
    data = parse_signed_request(signed_request, get_settings().meta_app_secret)
    return str(data["user_id"]) if data and data.get("user_id") else None


def _find_account(db, user_id: str) -> InstagramAccount | None:
    return db.scalar(select(InstagramAccount).where((InstagramAccount.app_scoped_id == user_id) | (InstagramAccount.ig_user_id == user_id)))


@router.post("/api/meta/deauthorize")
def deauthorize(signed_request: str = Form(max_length=5000)) -> Response:
    user_id = _signed_user(signed_request)
    if not user_id:
        return PlainTextResponse("Invalid signature", 403)
    with Workspace("live").session() as db:
        account = _find_account(db, user_id)
        if account:
            account.status, account.status_reason = "needs_reconnect", "Access was removed in Instagram's settings."
            for cred in db.scalars(select(EncryptedCredential).where(EncryptedCredential.account_id == account.id)):
                db.delete(cred)
    return PlainTextResponse("OK")


@router.post("/api/meta/data-deletion")
def data_deletion(signed_request: str = Form(max_length=5000)) -> Response:
    user_id = _signed_user(signed_request)
    if not user_id:
        return PlainTextResponse("Invalid signature", 403)
    code = new_token(12)
    with Workspace("live").session() as db:
        at = now(db)
        account = _find_account(db, user_id)
        if account:
            db.delete(account)  # cascades to every contact, message, comment and token of this account
        for contact in db.scalars(select(Contact).where((Contact.igsid == user_id) | (Contact.alt_id == user_id))):
            db.delete(contact)
        db.add(DataDeletionRequest(confirmation_code=code, kind="meta_callback", status="completed", created_at=at, completed_at=at))
    return JSONResponse({"url": f"{get_settings().public_base_url}/data-deletion?code={code}", "confirmation_code": code})


# ------------------------------------------------------------------ resource links

_BOT = re.compile(r"(?i)bot|crawl|spider|preview|facebookexternalhit|facebookcatalog|meta-external|whatsapp|slurp|curl|python-|headless")


def _page(title: str, body: str, status: int = 200) -> HTMLResponse:
    return HTMLResponse(
        f"<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content='width=device-width,initial-scale=1'><meta name=robots content=noindex><title>{title} · VictorFlow</title>"
        "<style>body{font:16px/1.65 system-ui,sans-serif;background:#0a0a0a;color:#f5f0e8;margin:0;padding:48px 20px}main{max-width:680px;margin:auto}h1{color:#d4af37;font-size:28px;line-height:1.25}h2{font-size:18px;margin-top:32px}a{color:#d4af37}</style>"
        f"<main><h1>{title}</h1>{body}</main></html>", status)


def _gone() -> HTMLResponse:
    return _page("This link is no longer available", "<p>It may have expired. Send a new message on Instagram to ask for it again.</p>", 404)


@router.get("/r/{token}")
def open_resource(token: str, request: Request) -> Response:
    """Redirects only to the link stored for this delivery. Nothing in the request can change the destination."""
    if not re.fullmatch(r"[A-Za-z0-9_-]{20,64}", token):
        return _gone()
    digest = hash_token(token, "delivery")
    for env in ("live", "sim"):
        ws = Workspace(env)
        with ws.session() as db:
            delivery = db.scalar(select(ResourceDelivery).where(ResourceDelivery.token_hash == digest))
            if not delivery:
                continue
            resource = db.get(Resource, delivery.resource_id) if delivery.resource_id else None
            at = now(db)
            # 'pending' is accepted because the person can tap before Instagram's confirmation is saved.
            if (not resource or not resource.enabled or delivery.status == "failed" or (delivery.token_expires_at and delivery.token_expires_at <= at)
                    or (resource.expires_at and resource.expires_at <= at)):
                return _gone()
            bot = bool(_BOT.search(request.headers.get("user-agent", "bot")))
            click = ClickEvent(id=uuid.uuid4(), delivery_id=delivery.id, likely_bot=bot, created_at=at)
            db.add(click)
            if not bot:
                track(db, "link_click", str(click.id), execution=db.get(AutomationExecution, delivery.execution_id))
            if resource.kind == "file":
                exp, sig = sign_download(f"{env}:{delivery.id}")
                return RedirectResponse(f"/d/{env}/{delivery.id}?exp={exp}&sig={sig}", 302)
            url = decrypt(resource.url_enc, "resource_url")
            return RedirectResponse(url, 302) if not url_problem(url) else _gone()
    return _gone()


@router.get("/d/{env}/{delivery_id}")
def download(env: str, delivery_id: uuid.UUID, exp: int = 0, sig: str = "") -> Response:
    if env not in ("live", "sim") or not verify_download(f"{env}:{delivery_id}", exp, sig):
        return _gone()
    with Workspace(env).session() as db:
        delivery = db.get(ResourceDelivery, delivery_id)
        file = db.get(ResourceFile, delivery.resource_id) if delivery and delivery.resource_id else None
        if not file:
            return _gone()
        data = decrypt_bytes(file.data_enc, "resource_file")
        return Response(data, media_type=file.content_type, headers={"content-disposition": f"attachment; filename*=UTF-8''{quote(file.filename)}"})


# ------------------------------------------------------------------ policy pages


@router.get("/privacy")
def privacy() -> HTMLResponse:
    return _page("Privacy policy", """
<p>This private tool automates replies for the Instagram account you contacted. It is operated by the owner of that account.</p>
<h2>What is stored</h2><p>Your Instagram-scoped ID, username, name, comments on this account's posts, messages you exchange with it, whether you follow it (checked only after you interact), and which resource you received.</p>
<h2>Why</h2><p>To answer your comment or message, deliver what you asked for, prevent duplicate messages and respect opt-outs.</p>
<h2>How it is protected</h2><p>Messages, comments, tokens and private links are encrypted at rest. Data is not sold. Messages pass through Meta and this server, so they are not end-to-end encrypted.</p>
<h2>How long</h2><p>Messages and comments are deleted automatically after the owner's retention period, 180 days by default.</p>
<h2>Your choices</h2><p>Reply <b>STOP</b> to end automated messages. To have your data deleted, send a message to the Instagram account and ask for deletion, or see the <a href=/data-deletion>data deletion page</a>.</p>""")


@router.get("/data-deletion")
def deletion_status(code: str = "") -> HTMLResponse:
    if code:
        with Workspace("live").session() as db:
            row = db.scalar(select(DataDeletionRequest).where(DataDeletionRequest.confirmation_code == code[:64]))
            if row:
                return _page("Data deletion", f"<p>Status: <b>{row.status}</b></p><p>Requested {row.created_at:%d %B %Y}.</p>")
        return _page("Data deletion", "<p>No request was found for this code.</p>", 404)
    return _page("Data deletion", "<p>Send a message to the Instagram account you contacted and ask for your data to be deleted. The owner can remove your profile, messages, comments and delivery history from the dashboard.</p><p>If you connected your own Instagram account to this app, remove the app in Instagram under Settings › Website permissions › Apps and websites and choose to delete your data.</p>")
