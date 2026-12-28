"""Central messaging policy. Every outbound write passes through `check` immediately before it is sent."""
from __future__ import annotations

from dataclasses import dataclass
from datetime import timedelta
from typing import Literal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..core import settings_store
from ..db import now
from ..models import (
    AccountPermission, Automation, AutomationExecution, BlocklistEntry, Comment, Contact, InstagramAccount, OptOut, OutboxMessage,
)

WINDOW = timedelta(hours=24)
PRIVATE_REPLY_DEADLINE = timedelta(days=7)
MAX_TEXT_BYTES = 1000
MAX_TEMPLATE_TEXT = 640
MAX_BUTTONS = 3
MAX_BUTTON_TITLE = 20


@dataclass
class Decision:
    action: Literal["allow", "defer", "block"]
    code: str = "ok"
    reason: str = ""
    delay_seconds: int = 0


ALLOW = Decision("allow")
PERMISSION_FOR = {
    "private_reply": ["instagram_business_manage_comments", "instagram_business_manage_messages"],
    "public_reply": ["instagram_business_manage_comments"],
    "message": ["instagram_business_manage_messages"],
}


def window_open(db: Session, contact: Contact) -> bool:
    return contact.last_user_message_at is not None and now(db) - contact.last_user_message_at <= WINDOW


def window_expires_at(contact: Contact):
    return contact.last_user_message_at + WINDOW if contact.last_user_message_at else None


def is_opted_out(db: Session, contact: Contact) -> bool:
    return db.scalar(select(OptOut.id).where(OptOut.account_id == contact.account_id, OptOut.igsid == contact.igsid)) is not None


def is_blocked(db: Session, account_id, igsid: str) -> bool:
    return db.scalar(select(BlocklistEntry.id).where(BlocklistEntry.account_id == account_id, BlocklistEntry.igsid == igsid)) is not None


def check_size(text: str, buttons: list[dict]) -> str | None:
    """Returns a readable problem, or None when the message fits Instagram's limits."""
    if not text.strip():
        return "The message is empty."
    if len(buttons) > MAX_BUTTONS:
        return f"Instagram allows at most {MAX_BUTTONS} buttons."
    if buttons and len(text) > MAX_TEMPLATE_TEXT:
        return f"Messages with buttons can have at most {MAX_TEMPLATE_TEXT} characters (this has {len(text)})."
    if not buttons and len(text.encode()) > MAX_TEXT_BYTES:
        return f"Text messages can have at most {MAX_TEXT_BYTES} bytes (this has {len(text.encode())})."
    return None


def check(db: Session, item: OutboxMessage) -> Decision:
    settings = settings_store.load(db)
    if settings.emergency_stop:
        return Decision("defer", "emergency_stop", "The emergency stop is on.", 60)

    account = db.get_one(InstagramAccount, item.account_id)
    if account.status == "needs_reconnect" or account.status == "disconnected":
        return Decision("block", "account_disconnected", "The Instagram account needs to be reconnected.")
    if account.status == "restricted":
        return Decision("block", "account_restricted", account.status_reason or "Meta has restricted this account.")
    if account.paused:
        return Decision("defer", "account_paused", "This Instagram account is paused.", 60)

    missing = db.scalars(
        select(AccountPermission.permission).where(
            AccountPermission.account_id == account.id, AccountPermission.granted.is_(False),
            AccountPermission.permission.in_(PERMISSION_FOR[item.op]),
        )
    ).first()
    if missing:
        return Decision("block", "missing_permission", f"The permission {missing} was not granted. Reconnect the account and allow it.")

    if item.execution_id:
        execution = db.get_one(AutomationExecution, item.execution_id)
        automation = db.get_one(Automation, execution.automation_id)
        if automation.status == "paused":
            return Decision("defer", "automation_paused", "This automation is paused.", 60)
        if automation.status == "archived":
            return Decision("block", "automation_archived", "This automation was removed.")

    contact = db.get(Contact, item.contact_id) if item.contact_id else None
    if contact:
        if is_blocked(db, account.id, contact.igsid):
            return Decision("block", "blocklisted", "This person is on the blocklist.")
        if is_opted_out(db, contact):
            return Decision("block", "opted_out", "This person opted out of messages.")
        if contact.automation_paused and item.execution_id:
            return Decision("defer", "contact_paused", "Automation is paused for this contact.", 60)

    if item.op == "private_reply":
        comment = db.scalar(select(Comment).where(Comment.account_id == account.id, Comment.ig_comment_id == item.ig_comment_id))
        if not comment:
            return Decision("block", "comment_missing", "The original comment is no longer available.")
        if now(db) - comment.commented_at > PRIVATE_REPLY_DEADLINE:
            return Decision("block", "private_reply_expired", "Instagram only allows a private reply within 7 days of the comment.")
        sent = db.scalar(
            select(func.count()).select_from(OutboxMessage).where(
                OutboxMessage.account_id == account.id, OutboxMessage.op == "private_reply",
                OutboxMessage.accepted_at > now(db) - timedelta(hours=1),
            )
        )
        if sent >= settings.private_replies_per_hour:
            return Decision("defer", "hourly_limit", "The hourly private reply limit was reached.", 300)
    elif item.op == "message":
        if not contact or not window_open(db, contact):
            return Decision("block", "window_closed", "The 24-hour messaging window is closed. The person must message you first.")
    return ALLOW
