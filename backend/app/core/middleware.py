"""ASGI middleware: request limits, origin checks, security headers and correlation IDs."""
from __future__ import annotations

import json
import logging
import re
import time
import uuid
from urllib.parse import urlsplit

from ..config import get_settings
from .logging import correlation_id

log = logging.getLogger("victorflow.http")

CSP = (
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self' data:; "
    "img-src 'self' data: blob: https://*.cdninstagram.com https://*.fbcdn.net; connect-src 'self'; "
    "object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"
)
CROSS_SITE_OK = ("/api/webhooks/", "/api/meta/")


class TooLarge(Exception):
    pass


class SecurityMiddleware:
    def __init__(self, app):
        self.app = app
        s = get_settings()
        self.origins = {s.public_base_url} | ({s.dev_cors_origin} if s.dev_cors_origin and not s.is_production else set())
        self.production = s.is_production
        self.upload_limit = (s.max_upload_mb + 1) * 1024 * 1024

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path, method = scope["path"], scope["method"]
        headers = {k.decode("latin1").lower(): v.decode("latin1") for k, v in scope["headers"]}
        incoming = headers.get("x-request-id", "")
        cid = incoming if re.fullmatch(r"[A-Za-z0-9-]{8,64}", incoming) else uuid.uuid4().hex[:16]
        token = correlation_id.set(cid)
        started, status = time.perf_counter(), 500

        async def send_wrapped(message):
            nonlocal status
            if message["type"] == "http.response.start":
                status = message["status"]
                extra = {
                    "x-request-id": cid, "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer",
                    "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=()", "cross-origin-opener-policy": "same-origin",
                    "cross-origin-resource-policy": "same-origin", "content-security-policy": CSP,
                }
                if self.production:
                    extra["strict-transport-security"] = "max-age=31536000; includeSubDomains"
                if not path.startswith("/assets/"):
                    extra["cache-control"] = "public, max-age=86400" if path.startswith("/brand/") and status == 200 else "no-store"
                present = {k.lower() for k, _ in message["headers"]}
                message = {**message, "headers": [*message["headers"], *((k.encode(), v.encode()) for k, v in extra.items() if k.encode() not in present)]}
            await send(message)

        async def refuse(code: int, name: str, text: str):
            body = json.dumps({"error": {"code": name, "message": text}}).encode()
            await send_wrapped({"type": "http.response.start", "status": code, "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())]})
            await send_wrapped({"type": "http.response.body", "body": body})

        limit = self.upload_limit if path.startswith("/api/resources/files") else 2 * 1024 * 1024
        seen = 0

        async def receive_limited():
            nonlocal seen
            message = await receive()
            seen += len(message.get("body", b""))
            if seen > limit:
                raise TooLarge
            return message

        try:
            length = headers.get("content-length", "0")
            if not length.isdigit() or int(length) > limit:
                return await refuse(413, "too_large", "The request is too large.")
            if method not in ("GET", "HEAD", "OPTIONS") and not path.startswith(CROSS_SITE_OK):
                origin = headers.get("origin") or self._referer_origin(headers.get("referer"))
                local_dev = not self.production and origin and urlsplit(origin).netloc == headers.get("host")
                if origin and origin not in self.origins and not local_dev:
                    return await refuse(403, "bad_origin", "This request came from another website.")
            await self.app(scope, receive_limited, send_wrapped)
        except TooLarge:
            await refuse(413, "too_large", "The request is too large.")
        finally:
            if not path.startswith("/assets/"):
                # Paths of public links contain tokens, so only the prefix is logged.
                safe = "/r/…" if path.startswith("/r/") else "/d/…" if path.startswith("/d/") else path
                log.info("request", extra={"ctx": {"method": method, "path": safe, "status": status, "ms": round((time.perf_counter() - started) * 1000)}})
            correlation_id.reset(token)

    @staticmethod
    def _referer_origin(value: str | None) -> str | None:
        if not value:
            return None
        parts = urlsplit(value)
        return f"{parts.scheme}://{parts.netloc}"
