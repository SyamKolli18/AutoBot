"""Owner authentication: Argon2id passwords, server-side sessions, TOTP and recovery codes."""
from __future__ import annotations

import secrets
import time
import uuid
from datetime import timedelta

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError
from sqlalchemy import delete, func, select, update
from sqlalchemy.orm import Session

from ..config import get_settings
from ..db import now
from ..models import AuditLog, LoginAttempt, Owner, OwnerSession, RecoveryCode, TwoFactor
from .crypto import constant_equals, decrypt, hash_token, new_token
from .errors import AppError

_hasher = PasswordHasher()  # library defaults: Argon2id, 64 MiB, 3 passes
_DUMMY = _hasher.hash(secrets.token_urlsafe(16))
WINDOW = timedelta(minutes=15)
MAX_FAILURES_PER_IP = 5
MAX_FAILURES_TOTAL = 100


def hash_password(password: str) -> str:
    if len(password) < 12:
        raise AppError("Use a password with at least 12 characters.", 422, "weak_password")
    if len(password) > 256 or len(set(password)) < 5:
        raise AppError("Choose a less repetitive password of up to 256 characters.", 422, "weak_password")
    return _hasher.hash(password)


def verify_password(owner: Owner | None, password: str) -> bool:
    """Takes the same time whether or not the owner exists."""
    try:
        _hasher.verify(owner.password_hash if owner else _DUMMY, password[:256])
    except (VerificationError, InvalidHashError):
        return False
    return owner is not None


def needs_rehash(owner: Owner) -> bool:
    return _hasher.check_needs_rehash(owner.password_hash)


def audit(db: Session, action: str, target: str | None = None, ip: str | None = None, env: str = "core", **details) -> None:
    db.add(AuditLog(action=action, target=target, ip=ip, environment=env, details=details))


def assert_not_throttled(db: Session, ip: str) -> None:
    since = now(db) - WINDOW
    q = select(func.count()).select_from(LoginAttempt).where(LoginAttempt.success.is_(False), LoginAttempt.created_at > since)
    if db.scalar(q.where(LoginAttempt.ip == ip)) >= MAX_FAILURES_PER_IP or db.scalar(q) >= MAX_FAILURES_TOTAL:
        raise AppError("Too many failed attempts. Try again in 15 minutes.", 429, "throttled")


def record_attempt(db: Session, ip: str, kind: str, success: bool) -> None:
    db.add(LoginAttempt(ip=ip, kind=kind, success=success, created_at=now(db)))


def create_session(db: Session, owner: Owner, ip: str, user_agent: str | None, mfa_pending: bool) -> tuple[OwnerSession, str]:
    s = get_settings()
    token, at = new_token(), now(db)
    life = timedelta(minutes=10) if mfa_pending else timedelta(days=s.session_absolute_days)
    row = OwnerSession(owner_id=owner.id, token_hash=hash_token(token, "session"), csrf_token=new_token(24), mfa_pending=mfa_pending,
                       ip=ip, user_agent=(user_agent or "")[:300], last_seen_at=at, expires_at=at + life)
    db.add(row)
    db.flush()
    return row, token


def find_session(db: Session, token: str | None) -> OwnerSession | None:
    if not token:
        return None
    row = db.scalar(select(OwnerSession).where(OwnerSession.token_hash == hash_token(token, "session")))
    at = now(db)
    if not row or row.revoked_at or row.expires_at <= at or at - row.last_seen_at > timedelta(hours=get_settings().session_idle_hours):
        return None
    if at - row.last_seen_at > timedelta(minutes=1):
        row.last_seen_at = at
    return row


def revoke_sessions(db: Session, except_id: uuid.UUID | None = None) -> int:
    q = update(OwnerSession).where(OwnerSession.revoked_at.is_(None)).values(revoked_at=now(db))
    if except_id:
        q = q.where(OwnerSession.id != except_id)
    return db.execute(q).rowcount


# ------------------------------------------------------------------ two-factor


def two_factor(db: Session) -> TwoFactor | None:
    return db.scalar(select(TwoFactor).with_for_update())


def check_totp(row: TwoFactor, code: str) -> bool:
    """Accepts one step of clock drift. A code can only be used once."""
    code = code.strip().replace(" ", "")
    totp = pyotp.TOTP(decrypt(row.secret_enc, "totp"))
    current = int(time.time()) // 30
    for counter in (current - 1, current, current + 1):
        if counter > row.last_counter and constant_equals(totp.generate_otp(counter), code):
            row.last_counter = counter
            return True
    return False


def use_recovery_code(db: Session, code: str) -> bool:
    digest = hash_token(code.strip().upper().replace("-", ""), "recovery")
    row = db.scalar(select(RecoveryCode).where(RecoveryCode.code_hash == digest, RecoveryCode.used_at.is_(None)).with_for_update())
    if not row:
        return False
    row.used_at = now(db)
    return True


def new_recovery_codes(db: Session, owner_id: int) -> list[str]:
    db.execute(delete(RecoveryCode).where(RecoveryCode.owner_id == owner_id))
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    codes = ["".join(secrets.choice(alphabet) for _ in range(12)) for _ in range(10)]
    db.add_all(RecoveryCode(owner_id=owner_id, code_hash=hash_token(c, "recovery")) for c in codes)
    return ["-".join((c[:4], c[4:8], c[8:])) for c in codes]
