"""Webhook signature checks and payload normalisation."""
from __future__ import annotations

import base64
import binascii
import hashlib
import hmac
import json
from dataclasses import dataclass
from typing import Any


def verify_signature(raw_body: bytes, header: str | None, app_secret: str) -> bool:
    if not header or not app_secret or not header.startswith("sha256="):
        return False
    expected = hmac.new(app_secret.encode(), raw_body, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected.encode(), header[7:].strip().encode())


def parse_signed_request(value: str, app_secret: str) -> dict[str, Any] | None:
    """Meta's signed_request: base64url(signature).base64url(json), HMAC-SHA256 over the encoded payload."""
    try:
        sig, payload = value.split(".", 1)
        pad = lambda s: base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))  # noqa: E731
        expected = hmac.new(app_secret.encode(), payload.encode(), hashlib.sha256).digest()
        if not app_secret or not hmac.compare_digest(expected, pad(sig)):
            return None
        data = json.loads(pad(payload))
        return data if isinstance(data, dict) else None
    except (ValueError, binascii.Error):
        return None


@dataclass
class Event:
    account_ig_id: str
    kind: str  # comment|message|postback|echo|seen|other
    dedupe_key: str
    data: dict[str, Any]


def _digest(*parts: Any) -> str:
    return hashlib.sha256("|".join(str(p) for p in parts).encode()).hexdigest()[:40]


def _comment(account: str, value: dict[str, Any], when: Any) -> Event | None:
    cid = value.get("comment_id") or value.get("id")
    media = value.get("media") or {}
    if not cid or not media.get("id"):
        return None
    sender = value.get("from") or {}
    return Event(account, "comment", f"comment:{cid}", {
        "comment_id": str(cid), "media_id": str(media["id"]), "text": str(value.get("text") or ""),
        "from_id": str(sender["id"]) if sender.get("id") else None, "username": sender.get("username"),
        "parent_id": value.get("parent_id"), "time": when,
    })


def normalize(payload: dict[str, Any]) -> list[Event]:
    """Handles both documented comment shapes (flat entry and `changes`) and the messaging events."""
    events: list[Event] = []
    if payload.get("object") != "instagram":
        return events
    for entry in payload.get("entry") or []:
        if not isinstance(entry, dict):
            continue
        account = str(entry.get("id") or "")
        when = entry.get("time")
        changes = list(entry.get("changes") or [])
        if entry.get("field"):
            changes.append({"field": entry["field"], "value": entry.get("value")})
        for change in changes:
            if change.get("field") == "comments" and isinstance(change.get("value"), dict):
                event = _comment(account, change["value"], when)
                if event:
                    events.append(event)
        for m in entry.get("messaging") or []:
            sender = str((m.get("sender") or {}).get("id") or "")
            recipient = str((m.get("recipient") or {}).get("id") or "")
            ts = m.get("timestamp")
            if isinstance(m.get("message"), dict):
                msg = m["message"]
                mid = str(msg.get("mid") or _digest(sender, ts, msg.get("text")))
                if msg.get("is_deleted") or msg.get("is_unsupported"):
                    continue
                echo = bool(msg.get("is_echo"))
                events.append(Event(account, "echo" if echo else "message", f"mid:{_digest(mid)}", {
                    "igsid": recipient if echo else sender, "mid": mid, "text": msg.get("text"), "time": ts,
                    "payload": (msg.get("quick_reply") or {}).get("payload"),
                    "story": bool(((msg.get("reply_to") or {}).get("story"))),
                    "attachments": [a.get("type") for a in msg.get("attachments") or [] if isinstance(a, dict)],
                }))
            elif isinstance(m.get("postback"), dict):
                pb = m["postback"]
                events.append(Event(account, "postback", f"pb:{_digest(sender, ts, pb.get('mid'), pb.get('payload'))}", {
                    "igsid": sender, "mid": pb.get("mid"), "payload": str(pb.get("payload") or ""), "title": pb.get("title"), "time": ts,
                }))
            elif isinstance(m.get("read"), dict):
                mid = m["read"].get("mid")
                events.append(Event(account, "seen", f"seen:{_digest(sender, mid)}", {"igsid": sender, "mid": mid, "time": ts}))
    return events
