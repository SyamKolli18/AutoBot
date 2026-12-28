from __future__ import annotations

import uuid
from datetime import timedelta
from urllib.parse import quote

from fastapi import APIRouter, Request
from fastapi.responses import RedirectResponse
from pydantic import BaseModel, Field
from sqlalchemy import delete, select, update
from sqlalchemy.dialects.postgresql import insert

from ..config import get_settings
from ..core import settings_store
from ..core.auth import audit
from ..core.crypto import encrypt, hash_token, new_token
from ..core.errors import AppError, not_found
from ..db import Workspace, core_session, now
from ..jobs.queue import enqueue
from ..meta import client as meta
from ..meta.errors import ProviderError
from ..meta.factory import provider_for
from ..models import AccountPermission, Automation, EncryptedCredential, InstagramAccount, OAuthState
from ..services import maintenance
from .deps import WS, Owner, session_of

router = APIRouter(prefix="/api", tags=["accounts"])


def _get(db, account_id: uuid.UUID) -> InstagramAccount:
    row = db.get(InstagramAccount, account_id)
    if not row:
        raise not_found("Instagram account")
    return row


def checklist(ws: Workspace, db, a: InstagramAccount) -> list[dict]:
    """Readiness items. state: ok | warn | fail | unknown"""
    s, at = get_settings(), now(db)
    cred = db.scalar(select(EncryptedCredential).where(EncryptedCredential.account_id == a.id, EncryptedCredential.kind == "access_token"))
    perms = {p.permission: p.granted for p in db.scalars(select(AccountPermission).where(AccountPermission.account_id == a.id))}
    prefs = settings_store.load(db)
    items: list[dict] = []

    def add(key: str, label: str, state: str, detail: str) -> None:
        items.append({"key": key, "label": label, "state": state, "detail": detail})

    def perm(key: str, label: str, name: str, extra: str = "") -> None:
        g = perms.get(name)
        add(key, label, "ok" if g else "fail" if g is False else "unknown", f"{name} {'granted' if g else 'was not granted. Reconnect and allow it' if g is False else 'was not reported by Instagram'}.{extra}")

    if ws.is_sim:
        add("simulation", "Simulated account", "ok", "This account is a simulation. Nothing here contacts Instagram.")
        return items
    add("connected", "Instagram account connected", "ok" if a.status == "connected" else "fail", a.status_reason or f"@{a.username}")
    professional = (a.account_type or "").upper().replace("_", "") in ("BUSINESS", "MEDIACREATOR", "CREATOR")
    add("professional", "Professional account", "ok" if professional else "unknown", f"Account type: {a.account_type or 'not reported'}")
    left = (cred.expires_at - at).days if cred and cred.expires_at else None
    token_state = "fail" if a.status == "needs_reconnect" or not cred or (left is not None and left < 0) else "warn" if left is not None and left < 7 else "ok"
    add("token", "Access token valid", token_state, f"Expires {cred.expires_at:%d %b %Y} ({left} days). Refreshed automatically." if cred and cred.expires_at else "No token expiry recorded")
    granted = [p for p in meta.REQUIRED_SCOPES if perms.get(p)]
    add("permissions", "Required permissions", "ok" if len(granted) == len(meta.REQUIRED_SCOPES) else "fail" if any(perms.get(p) is False for p in meta.REQUIRED_SCOPES) else "unknown", f"{len(granted)} of {len(meta.REQUIRED_SCOPES)} confirmed")
    hook = db.get(settings_store.SystemSetting, "webhook_verified_at")
    add("webhook_verified", "Webhook verified by Meta", "ok" if hook else "warn", f"Verified {hook.value[:10]}" if hook else "Add the callback URL and verify token in the Meta App Dashboard.")
    need = {"comments", "messages", "messaging_postbacks"}
    add("webhook_subscribed", "Webhook subscriptions", "ok" if need <= set(a.subscribed_fields) else "fail", ", ".join(a.subscribed_fields) or "No fields subscribed. Use 'Subscribe webhooks'.")
    polling = prefs.comment_polling != "off"
    if a.last_comment_webhook_at:
        add("comments", "Comment access", "ok", "Comment webhooks are arriving.")
    else:
        g = perms.get("instagram_business_manage_comments")
        add("comments", "Comment access", "fail" if g is False else "warn",
            "No comment webhook yet. Meta requires Advanced Access for comment webhooks. " + (f"Until then VictorFlow checks for comments every {prefs.comment_poll_seconds} seconds." if polling else "Comment polling is off, so comments will be missed."))
    perm("messaging", "Messaging access", "instagram_business_manage_messages")
    perm("follower", "Follower verification", "instagram_business_manage_messages", " Works after the person messages you or taps a button.")
    add("last_api", "Last successful API request", "ok" if a.last_api_ok_at and at - a.last_api_ok_at < timedelta(hours=3) else "warn", a.last_api_ok_at.isoformat() if a.last_api_ok_at else "None yet")
    add("last_webhook", "Last received webhook", "ok" if a.last_webhook_at else "warn", a.last_webhook_at.isoformat() if a.last_webhook_at else "None yet")
    add("access_level", "Access level", "unknown", "The API does not report this. Standard Access covers accounts you own that are added to your Meta app. Advanced Access needs App Review and Business Verification.")
    if not s.public_base_url.startswith("https://"):
        add("https", "Public HTTPS address", "fail", "Meta can only deliver webhooks to a public https:// address. Deploy the app or use an HTTPS tunnel.")
    return items


def view(ws: Workspace, db, a: InstagramAccount) -> dict:
    cred = db.scalar(select(EncryptedCredential.expires_at).where(EncryptedCredential.account_id == a.id, EncryptedCredential.kind == "access_token"))
    return {
        "id": a.id, "ig_user_id": a.ig_user_id, "username": a.username, "name": a.name, "profile_picture_url": a.profile_picture_url,
        "account_type": a.account_type, "followers_count": a.followers_count, "status": a.status, "status_reason": a.status_reason, "paused": a.paused,
        "capabilities": a.capabilities, "subscribed_fields": a.subscribed_fields, "token_expires_at": cred, "last_api_ok_at": a.last_api_ok_at,
        "last_webhook_at": a.last_webhook_at, "media_synced_at": a.media_synced_at, "checklist": checklist(ws, db, a),
    }


@router.get("/accounts")
def list_accounts(ws: WS) -> dict:
    s = get_settings()
    with ws.session() as db:
        rows = db.scalars(select(InstagramAccount).order_by(InstagramAccount.created_at)).all()
        return {
            "items": [view(ws, db, a) for a in rows],
            "app": {
                "configured": s.meta_configured, "graph_version": s.meta_graph_version, "redirect_uri": s.oauth_redirect_uri,
                "webhook_url": f"{s.public_base_url}/api/webhooks/instagram", "deauthorize_url": f"{s.public_base_url}/api/meta/deauthorize",
                "data_deletion_url": f"{s.public_base_url}/api/meta/data-deletion", "privacy_url": f"{s.public_base_url}/privacy",
                "verify_token_set": bool(s.meta_webhook_verify_token), "https": s.public_base_url.startswith("https://"),
            },
        }


def _live_only(ws: Workspace) -> None:
    if ws.is_sim:
        raise AppError("Switch to live mode to connect a real Instagram account.", 409, "simulation")


@router.post("/oauth/instagram/start")
def oauth_start(ws: WS, owner: Owner) -> dict:
    _live_only(ws)
    if not get_settings().meta_configured:
        raise AppError("Add META_APP_ID and META_APP_SECRET first. See docs/META_SETUP_GUIDE.md.", 409, "meta_not_configured")
    state = new_token()
    with ws.session() as db:
        db.add(OAuthState(state_hash=hash_token(state, "oauth"), session_id=owner.session.id, expires_at=now(db) + timedelta(minutes=10)))
    return {"url": meta.authorize_url(state)}


@router.get("/oauth/instagram/callback")
def oauth_callback(request: Request, state: str = "", code: str = "", error: str = "", error_description: str = ""):
    def back(message: str, ok: bool = False) -> RedirectResponse:
        return RedirectResponse(f"/accounts?{'connected' if ok else 'connect_error'}={quote(message[:200])}", 303)

    try:
        owner = session_of(request)
    except AppError:
        return RedirectResponse("/login", 303)
    ws = Workspace("live")
    with ws.session() as db:
        row = db.scalar(select(OAuthState).where(OAuthState.state_hash == hash_token(state, "oauth")).with_for_update()) if state else None
        valid = bool(row and not row.used_at and row.expires_at > now(db) and row.session_id == owner.session.id)
        if row and valid:
            row.used_at = now(db)
    if not valid:
        return back("The sign-in link expired or was already used. Please try again.")
    if error or not code:
        return back(error_description or "Instagram sign-in was cancelled.")
    try:
        grant = meta.exchange_code(code)
        account_id = save_account(ws, grant["access_token"], grant["expires_at"], grant["app_scoped_id"], grant["permissions"])
    except ProviderError as exc:
        return back(str(exc))
    except AppError as exc:
        return back(exc.message)
    finish_connect(ws, account_id)
    with core_session() as db:
        audit(db, "account.connected", str(account_id), owner.ip, "live")
    return back("ok", True)


def save_account(ws: Workspace, token: str, expires_at, app_scoped_id: str, permissions: list[str]) -> uuid.UUID:
    info = meta.InstagramClient(token).get_account()
    ig_id = str(info.get("user_id") or "")
    if not ig_id or not info.get("username"):
        raise AppError("Instagram did not return a professional account. Switch the account to Creator or Business first.")
    with ws.session() as db:
        at = now(db)
        values = dict(username=info["username"], name=info.get("name"), account_type=info.get("account_type"), followers_count=info.get("followers_count"),
                      profile_picture_url=info.get("profile_picture_url"), app_scoped_id=str(info.get("id") or app_scoped_id or "") or None,
                      status="connected", status_reason=None, last_api_ok_at=at)
        account_id = db.scalar(
            insert(InstagramAccount).values(id=uuid.uuid4(), ig_user_id=ig_id, paused=False, capabilities={}, subscribed_fields=[], **values)
            .on_conflict_do_update(index_elements=["ig_user_id"], set_=values).returning(InstagramAccount.id))
        cred = dict(secret_enc=encrypt(token, "access_token"), expires_at=expires_at, issued_at=at)
        db.execute(insert(EncryptedCredential).values(id=uuid.uuid4(), account_id=account_id, kind="access_token", **cred)
                   .on_conflict_do_update(index_elements=["account_id", "kind"], set_=cred))
        db.execute(delete(AccountPermission).where(AccountPermission.account_id == account_id))
        if permissions:
            for name in meta.REQUIRED_SCOPES + meta.OPTIONAL_SCOPES:
                db.add(AccountPermission(account_id=account_id, permission=name, granted=name in permissions, checked_at=at))
    return account_id


def finish_connect(ws: Workspace, account_id: uuid.UUID) -> str | None:
    problem = None
    try:
        provider_for(ws, account_id).subscribe_webhooks(meta.WEBHOOK_FIELDS)
        with ws.session() as db:
            a = _get(db, account_id)
            a.subscribed_fields, a.webhook_subscribed_at = meta.WEBHOOK_FIELDS, now(db)
    except ProviderError as exc:
        problem = str(exc)
    with ws.session() as db:
        enqueue(db, "sync_media", {"account_id": str(account_id)}, max_attempts=3)
    return problem


class TokenBody(BaseModel):
    token: str = Field(min_length=20, max_length=2000)


@router.post("/accounts/connect-token")
def connect_token(body: TokenBody, ws: WS, owner: Owner) -> dict:
    """For tokens generated in the Meta App Dashboard. Useful before a public HTTPS address exists."""
    _live_only(ws)
    try:
        with ws.session() as db:
            expires = now(db) + timedelta(days=60)
        account_id = save_account(ws, body.token.strip(), expires, "", [])
    except ProviderError as exc:
        raise AppError(str(exc), 422, exc.kind) from exc
    warning = finish_connect(ws, account_id)
    with core_session() as db:
        audit(db, "account.connected_with_token", str(account_id), owner.ip, "live")
    return {"id": account_id, "warning": warning}


class AccountPatch(BaseModel):
    paused: bool


@router.patch("/accounts/{account_id}")
def patch_account(account_id: uuid.UUID, body: AccountPatch, ws: WS, owner: Owner) -> dict:
    with ws.session() as db:
        a = _get(db, account_id)
        a.paused = body.paused
        out = view(ws, db, a)
    with core_session() as db:
        audit(db, "account.paused" if body.paused else "account.resumed", str(account_id), owner.ip, ws.env)
    return out


@router.post("/accounts/{account_id}/{action}")
def account_action(account_id: uuid.UUID, action: str, ws: WS, owner: Owner) -> dict:
    with ws.session() as db:
        _get(db, account_id)
    payload = {"account_id": str(account_id)}
    if action == "check":
        maintenance.check_accounts(ws, payload)
    elif action == "refresh-token":
        maintenance.refresh_tokens(ws, {**payload, "force": True})
    elif action == "subscribe":
        problem = finish_connect(ws, account_id)
        if problem:
            raise AppError(problem, 502, "subscribe_failed")
    else:
        raise not_found("Action")
    with core_session() as db:
        audit(db, f"account.{action}", str(account_id), owner.ip, ws.env)
    with ws.session() as db:
        return view(ws, db, _get(db, account_id))


@router.delete("/accounts/{account_id}")
def disconnect(account_id: uuid.UUID, ws: WS, owner: Owner, erase: bool = False) -> dict:
    """Deletes the stored token. With erase=true every contact, message and automation of this account goes too."""
    with ws.session() as db:
        a = _get(db, account_id)
        if erase:
            db.delete(a)
        else:
            db.execute(delete(EncryptedCredential).where(EncryptedCredential.account_id == account_id))
            db.execute(update(Automation).where(Automation.account_id == account_id, Automation.status == "active").values(status="paused", pause_reason="The Instagram account was disconnected"))
            a.status, a.status_reason, a.subscribed_fields = "disconnected", "Disconnected by you", []
    with core_session() as db:
        audit(db, "account.erased" if erase else "account.disconnected", str(account_id), owner.ip, ws.env)
    return {"ok": True}
