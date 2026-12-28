"""Owner-editable settings stored per environment in the database."""
from __future__ import annotations

from typing import Any

from pydantic import BaseModel, Field
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from ..models import SystemSetting


class WorkspaceSettings(BaseModel):
    emergency_stop: bool = False
    # Private replies: Meta's docs only show text. "auto" tries a button template and falls back to text if Meta rejects it.
    opening_dm_mode: str = Field("auto", pattern="^(auto|buttons|text)$")
    # Comment webhooks need Advanced Access. Polling the official comments endpoint covers Standard Access.
    comment_polling: str = Field("auto", pattern="^(auto|on|off)$")
    comment_poll_seconds: int = Field(60, ge=30, le=3600)
    private_replies_per_hour: int = Field(600, ge=1, le=750)
    contact_comment_cooldown_minutes: int = Field(5, ge=0, le=10080)
    max_starts_per_contact_per_day: int = Field(10, ge=1, le=200)
    stop_keywords: list[str] = Field(default_factory=lambda: ["STOP", "UNSUBSCRIBE", "OPT OUT", "STOPALL"])
    start_keywords: list[str] = Field(default_factory=lambda: ["START", "SUBSCRIBE"])
    retention_messages_days: int = Field(180, ge=7, le=3650)
    retention_events_days: int = Field(30, ge=3, le=365)
    retention_analytics_days: int = Field(730, ge=30, le=3650)
    follow_gate_acknowledged_at: str | None = None


def load(db: Session) -> WorkspaceSettings:
    row = db.get(SystemSetting, "workspace")
    return WorkspaceSettings.model_validate(row.value if row else {})


def set_value(db: Session, key: str, value: Any) -> None:
    db.execute(
        insert(SystemSetting).values(key=key, value=value).on_conflict_do_update(index_elements=["key"], set_={"value": value})
    )


def save(db: Session, changes: dict[str, Any]) -> WorkspaceSettings:
    current = db.get(SystemSetting, "workspace", with_for_update=True, populate_existing=True)
    merged = WorkspaceSettings.model_validate({**(current.value if current else {}), **changes})
    set_value(db, "workspace", merged.model_dump())
    db.flush()
    if current:
        db.refresh(current)
    return merged
