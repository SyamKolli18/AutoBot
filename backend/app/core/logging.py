"""Structured JSON logs with correlation IDs and secret redaction."""
from __future__ import annotations

import json
import logging
import re
import sys
from contextvars import ContextVar
from datetime import datetime, timezone

correlation_id: ContextVar[str] = ContextVar("correlation_id", default="-")

_REDACT = re.compile(
    r"(?i)((?:access_token|client_secret|refresh_token|password|signed_request|authorization|hub\.verify_token)[\"']?\s*[=:]\s*[\"']?(?:Bearer\s+)?)[^\s\"'&,}]+"
)
_CODE = re.compile(r"([?&]code=)[^&\s\"]+")
_BEARER = re.compile(r"(?i)bearer\s+[A-Za-z0-9._\-]+")
_IGTOKEN = re.compile(r"\b(?:IG|EA)[A-Za-z0-9]{30,}\b")


def redact(text: str) -> str:
    text = _REDACT.sub(r"\1[redacted]", text)
    text = _CODE.sub(r"\1[redacted]", text)
    text = _BEARER.sub("Bearer [redacted]", text)
    return _IGTOKEN.sub("[redacted-token]", text)


class JsonFormatter(logging.Formatter):
    def format(self, record: logging.LogRecord) -> str:
        entry = {
            "ts": datetime.now(timezone.utc).isoformat(timespec="milliseconds"),
            "level": record.levelname,
            "logger": record.name,
            "msg": redact(record.getMessage()),
            "correlation_id": correlation_id.get(),
        }
        for key, value in getattr(record, "ctx", {}).items():
            entry[key] = redact(value) if isinstance(value, str) else value
        if record.exc_info:
            entry["exc"] = redact(self.formatException(record.exc_info))
        return json.dumps(entry, default=str, ensure_ascii=False)


def configure_logging(level: str) -> None:
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonFormatter())
    root = logging.getLogger()
    root.handlers[:] = [handler]
    root.setLevel(level)
    # These loggers print full URLs, which can contain tokens or OAuth codes.
    for name in ("httpx", "httpcore", "uvicorn.access"):
        logging.getLogger(name).setLevel(logging.CRITICAL)
    for name in ("uvicorn", "uvicorn.error"):
        logging.getLogger(name).handlers[:] = []
        logging.getLogger(name).propagate = True
