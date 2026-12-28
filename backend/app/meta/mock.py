"""Mock Instagram used by simulation and tests.

It keeps its state in the `sim` schema and enforces the same rules the documentation describes:
one private reply per comment, a user interaction before other messages, a 24-hour window and
user consent before profile reads. It never opens a network connection.
"""
from __future__ import annotations

import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy import select

from ..db import Workspace, now
from ..models import Comment, Contact, InstagramAccount, InstagramMedia, SimCall, SimProfile, SystemSetting
from .errors import ProviderError
from .provider import CommentItem, MediaItem, OutMessage, SendResult, UserProfile
from .client import render_message

FAULTS = {
    "none", "api_timeout", "rate_limit", "expired_token", "follow_unavailable", "resource_send_failure",
    "ambiguous_send", "buttons_rejected", "crash",
}


class SimulatedCrash(BaseException):
    """Stops a worker mid-job the way a killed process would. BaseException so no handler swallows it."""


class MockProvider:
    def __init__(self, ws: Workspace, account_id: uuid.UUID):
        if not ws.is_sim:
            raise RuntimeError("The mock provider only runs in the simulation workspace")
        self.ws, self.account_id = ws, account_id

    def _fault(self, op: str) -> None:
        with self.ws.session() as db:
            row = db.get(SystemSetting, "sim_fault", with_for_update=True)
            fault = (row.value if row else None) or {"name": "none"}
            name, remaining = fault.get("name", "none"), fault.get("remaining")
            applies = {
                "api_timeout": True,
                "rate_limit": op != "profile",
                "expired_token": True,
                "follow_unavailable": op == "profile",
                "resource_send_failure": op == "resource",
                "ambiguous_send": op in ("message", "resource", "private_reply"),
                "buttons_rejected": op == "private_reply_buttons",
                "crash": op in ("message", "resource", "profile"),
            }.get(name, False)
            if not applies:
                return
            if remaining is not None:
                left = remaining - 1
                row.value = {"name": "none"} if left <= 0 else {"name": name, "remaining": left}
        if name in ("api_timeout", "resource_send_failure"):
            raise ProviderError("transient", "simulated: request never reached Instagram")
        if name == "rate_limit":
            raise ProviderError("rate_limited", "simulated", "4", retry_after=5)
        if name == "expired_token":
            raise ProviderError("auth", "simulated: token expired", "190")
        if name == "follow_unavailable":
            raise ProviderError("transient", "simulated: profile API unavailable")
        if name == "ambiguous_send":
            raise ProviderError("ambiguous", "simulated: connection dropped after sending")
        if name == "buttons_rejected":
            raise ProviderError("unsupported", "simulated: templates are not allowed in private replies", "100")
        if name == "crash":
            raise SimulatedCrash()

    def _record(self, op: str, target: str, body: dict[str, Any], accepted: bool, error: str | None = None) -> str:
        mid = f"sim_{uuid.uuid4().hex}"
        with self.ws.session() as db:
            db.add(SimCall(op=op, target=target, body=body, accepted=accepted, error=error, message_id=mid if accepted else None, created_at=now(db)))
        return mid

    def _refuse(self, kind: Any, op: str, target: str, body: dict, detail: str) -> ProviderError:
        self._record(op, target, body, False, detail)
        return ProviderError(kind, detail)

    def get_account(self) -> dict[str, Any]:
        with self.ws.session() as db:
            a = db.get_one(InstagramAccount, self.account_id)
            return {"user_id": a.ig_user_id, "username": a.username, "name": a.name, "account_type": a.account_type,
                    "followers_count": a.followers_count, "profile_picture_url": a.profile_picture_url}

    def list_media(self, limit: int = 100) -> list[MediaItem]:
        with self.ws.session() as db:
            rows = db.scalars(select(InstagramMedia).where(InstagramMedia.account_id == self.account_id).limit(limit)).all()
            return [self._item(m) for m in rows]

    @staticmethod
    def _item(m: InstagramMedia) -> MediaItem:
        return MediaItem(m.ig_media_id, m.media_type, m.is_reel, m.caption, m.permalink, m.thumbnail_url, m.like_count, m.comments_count, m.published_at)

    def get_media(self, media_id: str) -> MediaItem:
        with self.ws.session() as db:
            m = db.scalar(select(InstagramMedia).where(InstagramMedia.ig_media_id == media_id))
            if not m:
                raise ProviderError("not_found", "simulated")
            return self._item(m)

    def get_insights(self, media_id: str) -> dict[str, int]:
        return {}

    def list_comments(self, media_id: str) -> list[CommentItem]:
        return []

    def reply_to_comment(self, comment_id: str, text: str) -> SendResult:
        self._fault("public_reply")
        return SendResult(self._record("public_reply", comment_id, {"text": text}, True))

    def private_reply(self, comment_id: str, message: OutMessage) -> SendResult:
        if message.buttons:
            self._fault("private_reply_buttons")
        body = {"rendered": render_message(message)}
        with self.ws.session() as db:
            comment = db.scalar(select(Comment).where(Comment.ig_comment_id == comment_id))
            used = db.scalar(select(SimCall.id).where(SimCall.op == "private_reply", SimCall.target == comment_id, SimCall.accepted))
            expired = comment is not None and now(db) - comment.commented_at > timedelta(days=7)
            igsid = comment.from_id if comment else None
        if used:
            raise self._refuse("unsupported", "private_reply", comment_id, body, "a private reply was already sent for this comment")
        if expired:
            raise self._refuse("window", "private_reply", comment_id, body, "comment is older than 7 days")
        self._fault("private_reply")
        return SendResult(self._record("private_reply", comment_id, body, True), igsid, bool(message.buttons))

    def send_message(self, igsid: str, message: OutMessage) -> SendResult:
        rendered = render_message(message)
        body = {"rendered": rendered}
        with self.ws.session() as db:
            contact = db.scalar(select(Contact).where(Contact.igsid == igsid, Contact.account_id == self.account_id))
            last = contact.last_user_message_at if contact else None
            open_window = last is not None and now(db) - last <= timedelta(hours=24)
        if not open_window:
            raise self._refuse("window", "message", igsid, body, "outside of allowed window")
        is_resource = any(b["type"] == "web_url" and "instagram.com" not in b["url"] for b in message.buttons)
        self._fault("resource" if is_resource else "message")
        return SendResult(self._record("message", igsid, body, True), igsid, bool(message.buttons))

    def get_user_profile(self, igsid: str) -> UserProfile:
        self._fault("profile")
        with self.ws.session() as db:
            p = db.get(SimProfile, igsid)
            if not p:
                raise ProviderError("not_found", "simulated")
            if not p.consented:
                raise ProviderError("consent", "User consent is required to access user profile.")
            return UserProfile(p.username, p.name, None, p.follows)

    def subscribe_webhooks(self, fields: list[str]) -> bool:
        return True

    def get_subscriptions(self) -> list[str]:
        return ["comments", "messages", "messaging_postbacks", "messaging_seen"]
