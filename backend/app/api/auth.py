from __future__ import annotations

import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import pyotp
import segno
from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, EmailStr, Field, field_validator
from sqlalchemy import func, select

from ..config import get_settings
from ..core import auth as A
from ..core.crypto import constant_equals, encrypt
from ..core.errors import AppError, not_found
from ..db import core_session, now
from ..models import AuditLog, Owner as OwnerRow, OwnerSession, RecoveryCode, TwoFactor
from .deps import Owner, Page, client_ip, cookie_name, paginate, session_of

router = APIRouter(prefix="/api/auth", tags=["auth"])


def _set_cookie(response: Response, token: str) -> None:
    s = get_settings()
    response.set_cookie(cookie_name(), token, max_age=s.session_absolute_days * 86400, httponly=True, secure=s.is_production, samesite="lax", path="/")


def _clear_cookie(response: Response) -> None:
    response.delete_cookie(cookie_name(), path="/", secure=get_settings().is_production, httponly=True, samesite="lax")


class Setup(BaseModel):
    setup_token: str = Field(max_length=200)
    email: EmailStr
    display_name: str = Field(min_length=1, max_length=120)
    password: str = Field(max_length=256)


class Login(BaseModel):
    email: str = Field(max_length=320)
    password: str = Field(max_length=256)


class Code(BaseModel):
    code: str = Field(max_length=40)


class PasswordOnly(BaseModel):
    password: str = Field(max_length=256)


class ChangePassword(BaseModel):
    current_password: str = Field(max_length=256)
    new_password: str = Field(max_length=256)


class Profile(BaseModel):
    display_name: str = Field(min_length=1, max_length=120)
    timezone: str = Field(max_length=64)

    @field_validator("timezone")
    @classmethod
    def _tz(cls, v: str) -> str:
        try:
            ZoneInfo(v)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("Unknown timezone") from exc
        return v


@router.get("/status")
def status() -> dict:
    with core_session() as db:
        return {"setup_required": db.scalar(select(func.count()).select_from(OwnerRow)) == 0}


@router.post("/setup")
def setup(body: Setup, request: Request, response: Response) -> dict:
    ip = client_ip(request)
    with core_session() as db:
        A.assert_not_throttled(db, ip)
    expected = get_settings().setup_token
    ok = bool(expected) and constant_equals(body.setup_token.strip(), expected)
    with core_session() as db:
        A.record_attempt(db, ip, "setup", ok)
    if not ok:
        raise AppError("The setup token is not correct. Find SETUP_TOKEN in your .env file or hosting dashboard.", 403, "bad_setup_token")
    password_hash = A.hash_password(body.password)
    with core_session() as db:
        if db.scalar(select(OwnerRow.id).with_for_update()):
            raise AppError("The owner account already exists. Please sign in.", 409, "already_setup")
        owner = OwnerRow(id=1, email=body.email.lower(), display_name=body.display_name.strip(), password_hash=password_hash, timezone="Asia/Kolkata")
        db.add(owner)
        db.flush()
        _, token = A.create_session(db, owner, ip, request.headers.get("user-agent"), False)
        A.audit(db, "owner.created", ip=ip)
    _set_cookie(response, token)
    return {"ok": True}


@router.post("/login")
def login(body: Login, request: Request, response: Response) -> dict:
    ip = client_ip(request)
    with core_session() as db:
        A.assert_not_throttled(db, ip)
        owner = db.scalar(select(OwnerRow).where(OwnerRow.email == body.email.strip().lower()))
    ok = A.verify_password(owner, body.password)
    with core_session() as db:
        A.record_attempt(db, ip, "password", ok)
        if not ok:
            A.audit(db, "login.failed", ip=ip)
        else:
            row = db.get_one(OwnerRow, owner.id)
            if A.needs_rehash(row):
                row.password_hash = A.hash_password(body.password)
            tf = db.get(TwoFactor, owner.id)
            mfa = bool(tf and tf.enabled_at)
            _, token = A.create_session(db, row, ip, request.headers.get("user-agent"), mfa)
            A.audit(db, "login.password_ok" if mfa else "login.success", ip=ip)
    if not ok:
        raise AppError("The email or password is not correct.", 401, "bad_credentials")
    _set_cookie(response, token)
    return {"mfa_required": mfa}


@router.post("/mfa")
def mfa(body: Code, request: Request, response: Response) -> dict:
    current = session_of(request, allow_mfa_pending=True)
    if not current.session.mfa_pending:
        return {"ok": True}
    with core_session() as db:
        A.assert_not_throttled(db, current.ip)
    with core_session() as db:
        tf = A.two_factor(db)
        ok = bool(tf and tf.enabled_at) and (A.check_totp(tf, body.code) or A.use_recovery_code(db, body.code))
        A.record_attempt(db, current.ip, "mfa", ok)
        if ok:
            # A new token after the second factor prevents session fixation.
            db.get_one(OwnerSession, current.session.id).revoked_at = now(db)
            _, token = A.create_session(db, db.get_one(OwnerRow, 1), current.ip, request.headers.get("user-agent"), False)
            A.audit(db, "login.success", ip=current.ip, two_factor=True)
        else:
            A.audit(db, "login.mfa_failed", ip=current.ip)
    if not ok:
        raise AppError("That code is not correct.", 401, "bad_code")
    _set_cookie(response, token)
    return {"ok": True}


@router.get("/me")
def me(request: Request) -> dict:
    current = session_of(request, allow_mfa_pending=True)
    if current.session.mfa_pending:
        return {"mfa_pending": True, "csrf_token": current.session.csrf_token}
    with core_session() as db:
        owner = db.get_one(OwnerRow, current.session.owner_id)
        tf = db.get(TwoFactor, owner.id)
        left = db.scalar(select(func.count()).select_from(RecoveryCode).where(RecoveryCode.used_at.is_(None)))
        return {
            "mfa_pending": False, "csrf_token": current.session.csrf_token, "email": owner.email, "display_name": owner.display_name,
            "timezone": owner.timezone, "two_factor_enabled": bool(tf and tf.enabled_at), "recovery_codes_left": left,
        }


@router.post("/logout")
def logout(request: Request, response: Response) -> dict:
    current = session_of(request, allow_mfa_pending=True)
    with core_session() as db:
        db.get_one(OwnerSession, current.session.id).revoked_at = now(db)
        A.audit(db, "logout", ip=current.ip)
    _clear_cookie(response)
    return {"ok": True}


@router.post("/logout-all")
def logout_all(owner: Owner, response: Response) -> dict:
    with core_session() as db:
        count = A.revoke_sessions(db)
        A.audit(db, "logout.all", ip=owner.ip, sessions=count)
    _clear_cookie(response)
    return {"revoked": count}


@router.get("/sessions")
def sessions(owner: Owner) -> list[dict]:
    with core_session() as db:
        rows = db.scalars(select(OwnerSession).where(OwnerSession.revoked_at.is_(None), OwnerSession.expires_at > now(db), OwnerSession.mfa_pending.is_(False))
                          .order_by(OwnerSession.last_seen_at.desc()))
        return [{"id": s.id, "ip": s.ip, "user_agent": s.user_agent, "created_at": s.created_at, "last_seen_at": s.last_seen_at, "current": s.id == owner.session.id} for s in rows]


@router.delete("/sessions/{session_id}")
def revoke_session(session_id: uuid.UUID, owner: Owner) -> dict:
    with core_session() as db:
        row = db.get(OwnerSession, session_id)
        if not row:
            raise not_found("Session")
        row.revoked_at = row.revoked_at or now(db)
        A.audit(db, "session.revoked", ip=owner.ip)
    return {"ok": True}


def _confirm_password(db, owner, password: str) -> OwnerRow:
    A.assert_not_throttled(db, owner.ip)
    row = db.get_one(OwnerRow, 1)
    if not A.verify_password(row, password):
        with core_session() as other:
            A.record_attempt(other, owner.ip, "confirm", False)
        raise AppError("The password is not correct.", 403, "bad_password")
    return row


@router.post("/password")
def change_password(body: ChangePassword, owner: Owner) -> dict:
    with core_session() as db:
        row = _confirm_password(db, owner, body.current_password)
        row.password_hash = A.hash_password(body.new_password)
        A.revoke_sessions(db, except_id=owner.session.id)
        A.audit(db, "password.changed", ip=owner.ip)
    return {"ok": True}


@router.patch("/profile")
def update_profile(body: Profile, owner: Owner) -> dict:
    with core_session() as db:
        row = db.get_one(OwnerRow, 1)
        row.display_name, row.timezone = body.display_name.strip(), body.timezone
        A.audit(db, "profile.updated", ip=owner.ip)
    return {"ok": True}


@router.post("/2fa/begin")
def begin_2fa(body: PasswordOnly, owner: Owner) -> dict:
    with core_session() as db:
        row = _confirm_password(db, owner, body.password)
        tf = A.two_factor(db)
        if tf and tf.enabled_at:
            raise AppError("Two-factor authentication is already on.", 409)
        secret = pyotp.random_base32()
        if tf:
            tf.secret_enc, tf.last_counter = encrypt(secret, "totp"), 0
        else:
            db.add(TwoFactor(owner_id=row.id, secret_enc=encrypt(secret, "totp"), last_counter=0))
        uri = pyotp.TOTP(secret).provisioning_uri(row.email, issuer_name="VictorFlow")
    return {"secret": secret, "qr": segno.make(uri, error="m").svg_data_uri(scale=5, border=2, dark="#000", light="#fff")}


@router.post("/2fa/enable")
def enable_2fa(body: Code, owner: Owner) -> dict:
    with core_session() as db:
        tf = A.two_factor(db)
        if not tf or tf.enabled_at:
            raise AppError("Start the setup again.", 409)
        if not A.check_totp(tf, body.code):
            raise AppError("That code is not correct. Check the time on your phone.", 422, "bad_code")
        tf.enabled_at = now(db)
        codes = A.new_recovery_codes(db, tf.owner_id)
        A.revoke_sessions(db, except_id=owner.session.id)
        A.audit(db, "2fa.enabled", ip=owner.ip)
    return {"recovery_codes": codes}


@router.post("/2fa/disable")
def disable_2fa(body: PasswordOnly, owner: Owner) -> dict:
    with core_session() as db:
        _confirm_password(db, owner, body.password)
        tf = A.two_factor(db)
        if tf:
            db.delete(tf)
        for code in db.scalars(select(RecoveryCode)):
            db.delete(code)
        A.audit(db, "2fa.disabled", ip=owner.ip)
    return {"ok": True}


@router.post("/2fa/recovery-codes")
def regenerate_codes(body: PasswordOnly, owner: Owner) -> dict:
    with core_session() as db:
        _confirm_password(db, owner, body.password)
        tf = A.two_factor(db)
        if not tf or not tf.enabled_at:
            raise AppError("Turn on two-factor authentication first.", 409)
        codes = A.new_recovery_codes(db, 1)
        A.audit(db, "2fa.codes_regenerated", ip=owner.ip)
    return {"recovery_codes": codes}


@router.get("/audit")
def audit_log(_: Owner, page: Page) -> dict:
    with core_session() as db:
        data = paginate(db, select(AuditLog).order_by(AuditLog.created_at.desc()), page)
        return {**{k: data[k] for k in ("total", "page", "page_size")}, "items": [
            {"id": a.id, "action": a.action, "target": a.target, "environment": a.environment, "details": a.details, "ip": a.ip, "created_at": a.created_at}
            for (a,) in data["rows"]]}
