"""The interface the workflow engine talks to. Implemented by the live client and by the mock."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Literal, Protocol

FollowStatus = Literal["FOLLOWING", "NOT_FOLLOWING", "UNKNOWN"]


@dataclass
class SendResult:
    message_id: str
    recipient_id: str | None = None
    used_buttons: bool = False


@dataclass
class UserProfile:
    username: str | None = None
    name: str | None = None
    profile_pic: str | None = None
    # None means the API did not answer the question. It must never be read as "follows".
    is_user_follow_business: bool | None = None

    @property
    def follow_status(self) -> FollowStatus:
        if self.is_user_follow_business is True:
            return "FOLLOWING"
        if self.is_user_follow_business is False:
            return "NOT_FOLLOWING"
        return "UNKNOWN"


@dataclass
class MediaItem:
    ig_media_id: str
    media_type: str
    is_reel: bool
    caption: str | None
    permalink: str | None
    thumbnail_url: str | None
    like_count: int | None
    comments_count: int | None
    published_at: datetime | None


@dataclass
class CommentItem:
    ig_comment_id: str
    text: str
    username: str | None
    from_id: str | None
    parent_id: str | None
    commented_at: datetime


@dataclass
class OutMessage:
    """text plus up to three buttons: {"type": "web_url", "title", "url"} or {"type": "postback", "title", "payload"}"""

    text: str
    buttons: list[dict[str, str]] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return {"text": self.text, "buttons": self.buttons}

    @classmethod
    def from_dict(cls, d: dict[str, Any]) -> "OutMessage":
        return cls(d["text"], d.get("buttons") or [])


class Provider(Protocol):
    def get_account(self) -> dict[str, Any]: ...
    def list_media(self, limit: int = 100) -> list[MediaItem]: ...
    def get_media(self, media_id: str) -> MediaItem: ...
    def get_insights(self, media_id: str) -> dict[str, int]: ...
    def list_comments(self, media_id: str) -> list[CommentItem]: ...
    def reply_to_comment(self, comment_id: str, text: str) -> SendResult: ...
    def private_reply(self, comment_id: str, message: OutMessage) -> SendResult: ...
    def send_message(self, igsid: str, message: OutMessage) -> SendResult: ...
    def get_user_profile(self, igsid: str) -> UserProfile: ...
    def subscribe_webhooks(self, fields: list[str]) -> bool: ...
    def get_subscriptions(self) -> list[str]: ...
