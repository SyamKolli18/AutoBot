"""Live client for the official Instagram API with Instagram Login.

Endpoints were checked against Meta's documentation for Graph API v27.0 on 2026-12-25.
See docs/INSTAGRAM_API_SETUP.md for the source page of each call.
"""
from __future__ import annotations

import logging
import re
from datetime import datetime, timedelta, timezone
from typing import Any
from urllib.parse import urlencode

import httpx

from ..config import get_settings
from .errors import ProviderError, classify
from .provider import CommentItem, MediaItem, OutMessage, SendResult, UserProfile

log = logging.getLogger("victorflow.meta")

GRAPH = "https://graph.instagram.com"
TOKEN_URL = "https://api.instagram.com/oauth/access_token"
AUTHORIZE_URL = "https://www.instagram.com/oauth/authorize"

REQUIRED_SCOPES = [
    "instagram_business_basic",
    "instagram_business_manage_messages",
    "instagram_business_manage_comments",
]
OPTIONAL_SCOPES = ["instagram_business_manage_insights"]
WEBHOOK_FIELDS = [
    "comments", "messages", "message_echoes", "messaging_postbacks", "messaging_seen",
]

_client: httpx.Client | None = None


def http() -> httpx.Client:
    global _client
    if _client is None:
        _client = httpx.Client(timeout=httpx.Timeout(15, connect=5), follow_redirects=False)
    return _client


def _request(method: str, url: str, **kw: Any) -> dict[str, Any]:
    is_write = method != "GET"
    try:
        r = http().request(method, url, **kw)
    except (httpx.ConnectError, httpx.ConnectTimeout, httpx.PoolTimeout) as exc:
        raise ProviderError("transient", "could not connect") from exc
    except httpx.HTTPError as exc:
        raise ProviderError("ambiguous" if is_write else "transient", type(exc).__name__) from exc
    try:
        body = r.json()
    except ValueError:
        body = {}
    if not isinstance(body, dict):
        body = {"data": body}
    if r.is_success and "error" not in body and "error_message" not in body:
        if not body and is_write:
            raise ProviderError("ambiguous", "empty response")
        return body
    raw = r.headers.get("retry-after", "")
    error = classify(r.status_code, body, int(raw) if raw.isdigit() else None, is_write)
    log.warning("instagram api error", extra={"ctx": {"status": r.status_code, "kind": error.kind, "code": error.code}})
    raise error


def _ts(value: str | None) -> datetime | None:
    if not value:
        return None
    return datetime.fromisoformat(re.sub(r"([+-]\d{2})(\d{2})$", r"\1:\2", value))


# ------------------------------------------------------------------ OAuth


def authorize_url(state: str, with_insights: bool = True) -> str:
    s = get_settings()
    scopes = REQUIRED_SCOPES + (OPTIONAL_SCOPES if with_insights else [])
    return f"{AUTHORIZE_URL}?" + urlencode(
        {
            "client_id": s.meta_app_id,
            "redirect_uri": s.oauth_redirect_uri,
            "response_type": "code",
            "scope": ",".join(scopes),
            "state": state,
            "force_reauth": "true",
        }
    )


def exchange_code(code: str) -> dict[str, Any]:
    """Authorization code -> short-lived token -> 60-day token."""
    s = get_settings()
    body = _request(
        "POST", TOKEN_URL,
        data={
            "client_id": s.meta_app_id, "client_secret": s.meta_app_secret, "grant_type": "authorization_code",
            "redirect_uri": s.oauth_redirect_uri, "code": code.removesuffix("#_"),
        },
    )
    short = body["data"][0] if isinstance(body.get("data"), list) and body["data"] else body
    permissions = short.get("permissions") or []
    if isinstance(permissions, str):
        permissions = [p.strip() for p in permissions.split(",") if p.strip()]
    long = _request(
        "GET", f"{GRAPH}/access_token",
        params={"grant_type": "ig_exchange_token", "client_secret": s.meta_app_secret, "access_token": short["access_token"]},
    )
    return {
        "access_token": long["access_token"],
        "expires_at": datetime.now(timezone.utc) + timedelta(seconds=int(long.get("expires_in", 5184000))),
        "app_scoped_id": str(short.get("user_id") or ""),
        "permissions": permissions,
    }


def refresh_token(token: str) -> tuple[str, datetime]:
    body = _request("GET", f"{GRAPH}/refresh_access_token", params={"grant_type": "ig_refresh_token", "access_token": token})
    return body["access_token"], datetime.now(timezone.utc) + timedelta(seconds=int(body.get("expires_in", 5184000)))


# ------------------------------------------------------------------ message rendering


def render_message(message: OutMessage) -> dict[str, Any]:
    """Button template when there are buttons (text up to 640 characters), otherwise plain text (up to 1000 bytes)."""
    if not message.buttons:
        return {"text": message.text}
    buttons = []
    for b in message.buttons:
        if b["type"] == "web_url":
            buttons.append({"type": "web_url", "url": b["url"], "title": b["title"]})
        else:
            buttons.append({"type": "postback", "title": b["title"], "payload": b["payload"]})
    return {"attachment": {"type": "template", "payload": {"template_type": "button", "text": message.text, "buttons": buttons}}}


class InstagramClient:
    MEDIA_FIELDS = "id,media_type,media_url,permalink,thumbnail_url,timestamp,like_count,comments_count"
    # Meta's reference marks these as Facebook Login only, so they are requested separately and may be missing.
    MEDIA_EXTRA = ",caption,media_product_type"

    def __init__(self, token: str, ig_user_id: str = "me"):
        self._headers = {"Authorization": f"Bearer {token}"}
        self.ig_user_id = ig_user_id
        self.base = f"{GRAPH}/{get_settings().meta_graph_version}"

    def _get(self, path: str, **params: Any) -> dict[str, Any]:
        return _request("GET", f"{self.base}/{path}", params=params, headers=self._headers)

    def _post(self, path: str, json: dict | None = None, params: dict | None = None) -> dict[str, Any]:
        return _request("POST", f"{self.base}/{path}", json=json, params=params, headers=self._headers)

    def get_account(self) -> dict[str, Any]:
        body = self._get("me", fields="id,user_id,username,name,account_type,profile_picture_url,followers_count,media_count")
        return body["data"][0] if isinstance(body.get("data"), list) and body["data"] else body

    def _media(self, m: dict[str, Any]) -> MediaItem:
        permalink = m.get("permalink")
        return MediaItem(
            ig_media_id=str(m["id"]), media_type=m.get("media_type", "UNKNOWN"),
            is_reel=m.get("media_product_type") == "REELS" or "/reel/" in (permalink or ""),
            caption=m.get("caption"), permalink=permalink,
            thumbnail_url=m.get("thumbnail_url") or (m.get("media_url") if m.get("media_type") != "VIDEO" else None),
            like_count=m.get("like_count"), comments_count=m.get("comments_count"), published_at=_ts(m.get("timestamp")),
        )

    def _media_get(self, path: str, **params: Any) -> dict[str, Any]:
        try:
            return self._get(path, fields=self.MEDIA_FIELDS + self.MEDIA_EXTRA, **params)
        except ProviderError as exc:
            if exc.kind not in ("unsupported", "permission"):
                raise
            return self._get(path, fields=self.MEDIA_FIELDS, **params)

    def list_media(self, limit: int = 100) -> list[MediaItem]:
        items: list[MediaItem] = []
        params: dict[str, Any] = {}
        while len(items) < limit:
            body = self._media_get(f"{self.ig_user_id}/media", **params)
            batch = body.get("data") or []
            items += [self._media(m) for m in batch]
            paging = body.get("paging") or {}
            after = (paging.get("cursors") or {}).get("after")
            if not batch or not after or not paging.get("next"):
                break
            params = {"after": after}
        return items[:limit]

    def get_media(self, media_id: str) -> MediaItem:
        return self._media(self._media_get(media_id))

    def get_insights(self, media_id: str) -> dict[str, int]:
        body = self._get(f"{media_id}/insights", metric="reach,likes,comments,saved,shares,views")
        out: dict[str, int] = {}
        for item in body.get("data", []):
            values = item.get("values") or [{}]
            value = (item.get("total_value") or {}).get("value", values[0].get("value"))
            if isinstance(value, int):
                out[item["name"]] = value
        return out

    def list_comments(self, media_id: str) -> list[CommentItem]:
        # Newest first, at most 50 per query.
        body = self._get(f"{media_id}/comments", fields="id,text,timestamp,username,from,parent_id")
        return [
            CommentItem(
                ig_comment_id=str(c["id"]), text=c.get("text", ""),
                username=c.get("username") or (c.get("from") or {}).get("username"),
                from_id=(c.get("from") or {}).get("id"), parent_id=c.get("parent_id"),
                commented_at=_ts(c.get("timestamp")) or datetime.now(timezone.utc),
            )
            for c in body.get("data", [])
        ]

    def reply_to_comment(self, comment_id: str, text: str) -> SendResult:
        return SendResult(str(self._post(f"{comment_id}/replies", {"message": text}).get("id", "")))

    def _send(self, recipient: dict[str, str], message: OutMessage) -> SendResult:
        body = self._post(f"{self.ig_user_id}/messages", {"recipient": recipient, "message": render_message(message)})
        if not body.get("message_id"):
            raise ProviderError("ambiguous", "no message ID in the response")
        return SendResult(str(body["message_id"]), str(body["recipient_id"]) if body.get("recipient_id") else None, bool(message.buttons))

    def private_reply(self, comment_id: str, message: OutMessage) -> SendResult:
        return self._send({"comment_id": comment_id}, message)

    def send_message(self, igsid: str, message: OutMessage) -> SendResult:
        return self._send({"id": igsid}, message)

    def get_user_profile(self, igsid: str) -> UserProfile:
        body = self._get(igsid, fields="name,username,profile_pic,is_user_follow_business")
        follows = body.get("is_user_follow_business")
        return UserProfile(body.get("username"), body.get("name"), body.get("profile_pic"), follows if isinstance(follows, bool) else None)

    def subscribe_webhooks(self, fields: list[str]) -> bool:
        return bool(self._post(f"{self.ig_user_id}/subscribed_apps", params={"subscribed_fields": ",".join(fields)}).get("success"))

    def get_subscriptions(self) -> list[str]:
        data = self._get(f"{self.ig_user_id}/subscribed_apps").get("data") or []
        return sorted({f for app in data for f in app.get("subscribed_fields", [])})
