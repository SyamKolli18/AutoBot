"""Database models.

CoreBase tables live in the fixed `core` schema (owner, sessions, audit).
Base tables have no fixed schema: they are created identically in `live` and `sim`,
and SQLAlchemy's schema_translate_map picks one per connection. Simulation rows can
therefore never appear in a live query, and the other way round.
"""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    BigInteger, Boolean, CheckConstraint, DateTime, ForeignKey, Index, Integer, LargeBinary, MetaData, String, Text,
    UniqueConstraint, func, text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column, relationship

NAMING = {
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "fk": "fk_%(table_name)s_%(column_0_N_name)s",
    "pk": "pk_%(table_name)s",
}
TS = DateTime(timezone=True)


class CoreBase(DeclarativeBase):
    metadata = MetaData(schema="core", naming_convention=NAMING)


class Base(DeclarativeBase):
    metadata = MetaData(naming_convention=NAMING)


def _id() -> Mapped[uuid.UUID]:
    return mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)


def _fk(target: str, ondelete: str = "CASCADE", nullable: bool = False, index: bool = True) -> Mapped[Any]:
    return mapped_column(UUID(as_uuid=True), ForeignKey(target, ondelete=ondelete), nullable=nullable, index=index)


def _created() -> Mapped[datetime]:
    return mapped_column(TS, server_default=func.now(), nullable=False)


def _json(default: Any = dict) -> Mapped[Any]:
    return mapped_column(JSONB, default=default, nullable=False)


# --------------------------------------------------------------------------- core


class Owner(CoreBase):
    __tablename__ = "owners"
    # A constant primary key makes a second owner impossible, even under concurrent setup requests.
    id: Mapped[int] = mapped_column(Integer, primary_key=True, default=1)
    email: Mapped[str] = mapped_column(String(320), unique=True)
    display_name: Mapped[str] = mapped_column(String(120))
    password_hash: Mapped[str] = mapped_column(Text)
    timezone: Mapped[str] = mapped_column(String(64), default="Asia/Kolkata")
    created_at: Mapped[datetime] = _created()
    __table_args__ = (CheckConstraint("id = 1", name="single_owner"),)


class OwnerSession(CoreBase):
    __tablename__ = "sessions"
    id: Mapped[uuid.UUID] = _id()
    owner_id: Mapped[int] = mapped_column(ForeignKey("core.owners.id", ondelete="CASCADE"))
    token_hash: Mapped[str] = mapped_column(String(64), unique=True)
    csrf_token: Mapped[str] = mapped_column(String(64))
    mfa_pending: Mapped[bool] = mapped_column(Boolean, default=False)
    user_agent: Mapped[str | None] = mapped_column(String(300))
    ip: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = _created()
    last_seen_at: Mapped[datetime] = mapped_column(TS)
    expires_at: Mapped[datetime] = mapped_column(TS)
    revoked_at: Mapped[datetime | None] = mapped_column(TS)


class TwoFactor(CoreBase):
    __tablename__ = "two_factor"
    owner_id: Mapped[int] = mapped_column(ForeignKey("core.owners.id", ondelete="CASCADE"), primary_key=True)
    secret_enc: Mapped[bytes] = mapped_column(LargeBinary)
    enabled_at: Mapped[datetime | None] = mapped_column(TS)
    last_counter: Mapped[int] = mapped_column(BigInteger, default=0)


class RecoveryCode(CoreBase):
    __tablename__ = "recovery_codes"
    id: Mapped[uuid.UUID] = _id()
    owner_id: Mapped[int] = mapped_column(ForeignKey("core.owners.id", ondelete="CASCADE"))
    code_hash: Mapped[str] = mapped_column(String(64), unique=True)
    used_at: Mapped[datetime | None] = mapped_column(TS)


class LoginAttempt(CoreBase):
    __tablename__ = "login_attempts"
    id: Mapped[uuid.UUID] = _id()
    ip: Mapped[str] = mapped_column(String(64), index=True)
    kind: Mapped[str] = mapped_column(String(20))
    success: Mapped[bool] = mapped_column(Boolean)
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now(), index=True)


class AuditLog(CoreBase):
    __tablename__ = "audit_logs"
    id: Mapped[uuid.UUID] = _id()
    environment: Mapped[str] = mapped_column(String(8), default="core")
    action: Mapped[str] = mapped_column(String(80), index=True)
    target: Mapped[str | None] = mapped_column(String(200))
    details: Mapped[dict] = _json()
    ip: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(TS, server_default=func.now(), index=True)


class WorkerHeartbeat(CoreBase):
    __tablename__ = "worker_heartbeats"
    worker_id: Mapped[str] = mapped_column(String(120), primary_key=True)
    kind: Mapped[str] = mapped_column(String(20))
    started_at: Mapped[datetime] = mapped_column(TS)
    last_seen_at: Mapped[datetime] = mapped_column(TS)


# ---------------------------------------------------------------- workspace: accounts


class InstagramAccount(Base):
    __tablename__ = "instagram_accounts"
    id: Mapped[uuid.UUID] = _id()
    ig_user_id: Mapped[str] = mapped_column(String(64), unique=True)  # professional account ID, equals webhook entry.id
    app_scoped_id: Mapped[str | None] = mapped_column(String(64), index=True)
    username: Mapped[str] = mapped_column(String(80))
    name: Mapped[str | None] = mapped_column(String(200))
    profile_picture_url: Mapped[str | None] = mapped_column(Text)
    account_type: Mapped[str | None] = mapped_column(String(40))
    followers_count: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(24), default="connected")  # connected|needs_reconnect|restricted|disconnected
    status_reason: Mapped[str | None] = mapped_column(Text)
    paused: Mapped[bool] = mapped_column(Boolean, default=False)
    capabilities: Mapped[dict] = _json()
    subscribed_fields: Mapped[list] = _json(list)
    webhook_subscribed_at: Mapped[datetime | None] = mapped_column(TS)
    last_api_ok_at: Mapped[datetime | None] = mapped_column(TS)
    last_webhook_at: Mapped[datetime | None] = mapped_column(TS)
    last_comment_webhook_at: Mapped[datetime | None] = mapped_column(TS)
    media_synced_at: Mapped[datetime | None] = mapped_column(TS)
    created_at: Mapped[datetime] = _created()


class AccountPermission(Base):
    __tablename__ = "account_permissions"
    id: Mapped[uuid.UUID] = _id()
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    permission: Mapped[str] = mapped_column(String(80))
    granted: Mapped[bool] = mapped_column(Boolean)
    checked_at: Mapped[datetime] = mapped_column(TS)
    __table_args__ = (UniqueConstraint("account_id", "permission"),)


class OAuthState(Base):
    __tablename__ = "oauth_states"
    id: Mapped[uuid.UUID] = _id()
    state_hash: Mapped[str] = mapped_column(String(64), unique=True)
    session_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True))
    expires_at: Mapped[datetime] = mapped_column(TS)
    used_at: Mapped[datetime | None] = mapped_column(TS)


class EncryptedCredential(Base):
    __tablename__ = "encrypted_credentials"
    id: Mapped[uuid.UUID] = _id()
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    kind: Mapped[str] = mapped_column(String(40))
    secret_enc: Mapped[bytes] = mapped_column(LargeBinary)
    expires_at: Mapped[datetime | None] = mapped_column(TS)
    issued_at: Mapped[datetime] = mapped_column(TS)
    __table_args__ = (UniqueConstraint("account_id", "kind"),)


class InstagramMedia(Base):
    __tablename__ = "instagram_media"
    id: Mapped[uuid.UUID] = _id()
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    ig_media_id: Mapped[str] = mapped_column(String(64))
    media_type: Mapped[str] = mapped_column(String(24))
    is_reel: Mapped[bool] = mapped_column(Boolean, default=False)
    caption: Mapped[str | None] = mapped_column(Text)
    permalink: Mapped[str | None] = mapped_column(Text)
    thumbnail_url: Mapped[str | None] = mapped_column(Text)
    like_count: Mapped[int | None] = mapped_column(Integer)
    comments_count: Mapped[int | None] = mapped_column(Integer)
    insights: Mapped[dict | None] = mapped_column(JSONB)
    insights_at: Mapped[datetime | None] = mapped_column(TS)
    published_at: Mapped[datetime | None] = mapped_column(TS)
    missing_since: Mapped[datetime | None] = mapped_column(TS)
    last_polled_at: Mapped[datetime | None] = mapped_column(TS)
    created_at: Mapped[datetime] = _created()
    __table_args__ = (UniqueConstraint("account_id", "ig_media_id"), Index("ix_media_published", "account_id", "published_at"))


# ---------------------------------------------------------------- workspace: automations


class Automation(Base):
    __tablename__ = "automations"
    id: Mapped[uuid.UUID] = _id()
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str | None] = mapped_column(Text)
    template: Mapped[str | None] = mapped_column(String(60))
    status: Mapped[str] = mapped_column(String(16), default="draft", index=True)  # draft|active|paused|archived
    pause_reason: Mapped[str | None] = mapped_column(Text)
    priority: Mapped[int] = mapped_column(Integer, default=100)  # lower number wins
    draft_graph: Mapped[dict] = _json()
    wizard: Mapped[dict | None] = mapped_column(JSONB)
    settings: Mapped[dict] = _json()
    published_version_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    published_at: Mapped[datetime | None] = mapped_column(TS)
    # New conversations start only inside this period. Conversations that are already open continue.
    starts_at: Mapped[datetime | None] = mapped_column(TS)
    ends_at: Mapped[datetime | None] = mapped_column(TS)
    revision: Mapped[int] = mapped_column(Integer, default=1)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())
    __table_args__ = (CheckConstraint("ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at", name="schedule_order"),)


class AutomationVersion(Base):
    """Immutable once written. Running conversations keep the version they started on."""

    __tablename__ = "automation_versions"
    id: Mapped[uuid.UUID] = _id()
    automation_id: Mapped[uuid.UUID] = _fk("automations.id")
    number: Mapped[int] = mapped_column(Integer)
    settings: Mapped[dict] = _json()
    note: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = _created()
    nodes: Mapped[list["WorkflowNode"]] = relationship(cascade="all, delete-orphan", passive_deletes=True)
    edges: Mapped[list["WorkflowEdge"]] = relationship(cascade="all, delete-orphan", passive_deletes=True)
    __table_args__ = (UniqueConstraint("automation_id", "number"),)


class WorkflowNode(Base):
    __tablename__ = "workflow_nodes"
    id: Mapped[uuid.UUID] = _id()
    version_id: Mapped[uuid.UUID] = _fk("automation_versions.id")
    node_key: Mapped[str] = mapped_column(String(64))
    type: Mapped[str] = mapped_column(String(48))
    config: Mapped[dict] = _json()
    position: Mapped[dict] = _json()
    __table_args__ = (UniqueConstraint("version_id", "node_key"),)


class WorkflowEdge(Base):
    __tablename__ = "workflow_edges"
    id: Mapped[uuid.UUID] = _id()
    version_id: Mapped[uuid.UUID] = _fk("automation_versions.id")
    source: Mapped[str] = mapped_column(String(64))
    source_handle: Mapped[str] = mapped_column(String(64), default="out")
    target: Mapped[str] = mapped_column(String(64))
    __table_args__ = (UniqueConstraint("version_id", "source", "source_handle"),)


# ---------------------------------------------------------------- workspace: people and conversations


class Contact(Base):
    __tablename__ = "contacts"
    id: Mapped[uuid.UUID] = _id()
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    igsid: Mapped[str] = mapped_column(String(64))
    alt_id: Mapped[str | None] = mapped_column(String(64), index=True)
    username: Mapped[str | None] = mapped_column(String(80), index=True)
    name: Mapped[str | None] = mapped_column(String(200))
    profile_pic: Mapped[str | None] = mapped_column(Text)
    fields: Mapped[dict] = _json()
    follow_status: Mapped[str] = mapped_column(String(16), default="UNKNOWN")
    follow_checked_at: Mapped[datetime | None] = mapped_column(TS)
    last_user_message_at: Mapped[datetime | None] = mapped_column(TS)
    automation_paused: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = _created()
    __table_args__ = (
        UniqueConstraint("account_id", "igsid"),
        CheckConstraint("follow_status in ('FOLLOWING','NOT_FOLLOWING','UNKNOWN')", name="follow_status"),
    )


class ContactTag(Base):
    __tablename__ = "contact_tags"
    id: Mapped[uuid.UUID] = _id()
    contact_id: Mapped[uuid.UUID] = _fk("contacts.id")
    tag: Mapped[str] = mapped_column(String(60), index=True)
    created_at: Mapped[datetime] = _created()
    __table_args__ = (UniqueConstraint("contact_id", "tag"),)


class ContactNote(Base):
    __tablename__ = "contact_notes"
    id: Mapped[uuid.UUID] = _id()
    contact_id: Mapped[uuid.UUID] = _fk("contacts.id")
    body_enc: Mapped[bytes] = mapped_column(LargeBinary)
    created_at: Mapped[datetime] = _created()


class OptOut(Base):
    __tablename__ = "opt_outs"
    id: Mapped[uuid.UUID] = _id()
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    igsid: Mapped[str] = mapped_column(String(64))
    source: Mapped[str] = mapped_column(String(40))
    created_at: Mapped[datetime] = _created()
    __table_args__ = (UniqueConstraint("account_id", "igsid"),)


class BlocklistEntry(Base):
    __tablename__ = "blocklist"
    id: Mapped[uuid.UUID] = _id()
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    igsid: Mapped[str] = mapped_column(String(64))
    reason: Mapped[str | None] = mapped_column(String(300))
    created_at: Mapped[datetime] = _created()
    __table_args__ = (UniqueConstraint("account_id", "igsid"),)


class Conversation(Base):
    __tablename__ = "conversations"
    id: Mapped[uuid.UUID] = _id()
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    contact_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("contacts.id", ondelete="CASCADE"), unique=True)
    unread_count: Mapped[int] = mapped_column(Integer, default=0)
    last_message_at: Mapped[datetime | None] = mapped_column(TS, index=True)
    last_direction: Mapped[str | None] = mapped_column(String(3))
    created_at: Mapped[datetime] = _created()


class Message(Base):
    __tablename__ = "messages"
    id: Mapped[uuid.UUID] = _id()
    conversation_id: Mapped[uuid.UUID] = _fk("conversations.id", index=False)
    direction: Mapped[str] = mapped_column(String(3))  # in|out
    kind: Mapped[str] = mapped_column(String(24))  # text|buttons|postback|quick_reply|story_reply|attachment|private_reply
    body_enc: Mapped[bytes] = mapped_column(LargeBinary)  # JSON {text, buttons}
    ig_message_id: Mapped[str | None] = mapped_column(String(400), unique=True)
    source: Mapped[str] = mapped_column(String(16), default="user")  # user|automation|manual|instagram
    execution_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    outbox_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), unique=True)
    status: Mapped[str] = mapped_column(String(16), default="received")  # received|accepted|seen
    seen_at: Mapped[datetime | None] = mapped_column(TS)
    created_at: Mapped[datetime] = mapped_column(TS)
    __table_args__ = (Index("ix_messages_conv_time", "conversation_id", "created_at"),)


class Comment(Base):
    __tablename__ = "comments"
    id: Mapped[uuid.UUID] = _id()
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    ig_comment_id: Mapped[str] = mapped_column(String(64))
    ig_media_id: Mapped[str] = mapped_column(String(64), index=True)
    parent_id: Mapped[str | None] = mapped_column(String(64))
    from_id: Mapped[str | None] = mapped_column(String(64), index=True)
    username: Mapped[str | None] = mapped_column(String(80))
    text_enc: Mapped[bytes] = mapped_column(LargeBinary)
    source: Mapped[str] = mapped_column(String(10), default="webhook")  # webhook|poll|sim
    outcome: Mapped[str] = mapped_column(String(24), default="received")
    outcome_detail: Mapped[str | None] = mapped_column(String(300))
    matched_keyword: Mapped[str | None] = mapped_column(String(120))
    automation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    commented_at: Mapped[datetime] = mapped_column(TS)
    created_at: Mapped[datetime] = _created()
    __table_args__ = (UniqueConstraint("account_id", "ig_comment_id"),)


# ---------------------------------------------------------------- workspace: execution


class AutomationExecution(Base):
    __tablename__ = "automation_executions"
    id: Mapped[uuid.UUID] = _id()
    automation_id: Mapped[uuid.UUID] = _fk("automations.id")
    version_id: Mapped[uuid.UUID] = _fk("automation_versions.id")
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    contact_id: Mapped[uuid.UUID] = _fk("contacts.id")
    comment_id: Mapped[uuid.UUID | None] = _fk("comments.id", "SET NULL", True)
    trigger_key: Mapped[str] = mapped_column(String(200), unique=True)
    ig_media_id: Mapped[str | None] = mapped_column(String(64))
    keyword: Mapped[str | None] = mapped_column(String(120))
    status: Mapped[str] = mapped_column(String(16), default="running", index=True)  # running|waiting|completed|stopped|failed|review
    status_reason: Mapped[str | None] = mapped_column(Text)
    current_node: Mapped[str | None] = mapped_column(String(64))
    steps: Mapped[int] = mapped_column(Integer, default=0)
    messages_sent: Mapped[int] = mapped_column(Integer, default=0)
    context: Mapped[dict] = _json()
    follow_status: Mapped[str | None] = mapped_column(String(16))
    follow_verified_at: Mapped[datetime | None] = mapped_column(TS)
    resource_sent_at: Mapped[datetime | None] = mapped_column(TS)
    created_at: Mapped[datetime] = mapped_column(TS)
    finished_at: Mapped[datetime | None] = mapped_column(TS)
    __table_args__ = (Index("ix_exec_contact_status", "contact_id", "status"), Index("ix_exec_auto_created", "automation_id", "created_at"))


class ConversationState(Base):
    """Where a paused conversation is. Survives restarts and deployments."""

    __tablename__ = "conversation_states"
    execution_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("automation_executions.id", ondelete="CASCADE"), primary_key=True)
    waiting_node: Mapped[str | None] = mapped_column(String(64))
    waiting_kind: Mapped[str | None] = mapped_column(String(20))  # interaction|send|delay|recheck
    epoch: Mapped[int] = mapped_column(Integer, default=0)  # bumped on every transition; stale jobs compare it
    expires_at: Mapped[datetime | None] = mapped_column(TS)
    verify_attempts: Mapped[int] = mapped_column(Integer, default=0)
    propagation_checks: Mapped[int] = mapped_column(Integer, default=0)
    last_verify_at: Mapped[datetime | None] = mapped_column(TS)
    updated_at: Mapped[datetime] = mapped_column(TS)


class ExecutionStep(Base):
    __tablename__ = "execution_steps"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    execution_id: Mapped[uuid.UUID] = _fk("automation_executions.id")
    node_key: Mapped[str] = mapped_column(String(64))
    node_type: Mapped[str] = mapped_column(String(48))
    result: Mapped[str] = mapped_column(String(40))
    detail: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(TS)


class FollowerVerification(Base):
    __tablename__ = "follower_verifications"
    id: Mapped[uuid.UUID] = _id()
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    contact_id: Mapped[uuid.UUID] = _fk("contacts.id")
    execution_id: Mapped[uuid.UUID | None] = _fk("automation_executions.id", "SET NULL", True)
    result: Mapped[str] = mapped_column(String(16))
    error_code: Mapped[str | None] = mapped_column(String(60))
    checked_at: Mapped[datetime] = mapped_column(TS)


class OutboxMessage(Base):
    """Every outbound API write is recorded here before it is attempted."""

    __tablename__ = "outbox"
    id: Mapped[uuid.UUID] = _id()
    idempotency_key: Mapped[str] = mapped_column(String(200), unique=True)
    account_id: Mapped[uuid.UUID] = _fk("instagram_accounts.id")
    contact_id: Mapped[uuid.UUID | None] = _fk("contacts.id", "CASCADE", True)
    execution_id: Mapped[uuid.UUID | None] = _fk("automation_executions.id", "CASCADE", True)
    node_key: Mapped[str | None] = mapped_column(String(64))
    op: Mapped[str] = mapped_column(String(20))  # private_reply|public_reply|message
    purpose: Mapped[str] = mapped_column(String(20), default="message")  # opening|follow_request|resource|message|manual|public
    ig_comment_id: Mapped[str | None] = mapped_column(String(64))
    payload_enc: Mapped[bytes] = mapped_column(LargeBinary)
    status: Mapped[str] = mapped_column(String(12), default="pending", index=True)  # pending|sending|accepted|failed|blocked|ambiguous
    ig_message_id: Mapped[str | None] = mapped_column(String(400), index=True)
    error_code: Mapped[str | None] = mapped_column(String(80))
    error: Mapped[str | None] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    sending_at: Mapped[datetime | None] = mapped_column(TS)
    accepted_at: Mapped[datetime | None] = mapped_column(TS)
    created_at: Mapped[datetime] = mapped_column(TS)
    __table_args__ = (
        # Meta allows one private reply per comment. The database enforces it too.
        Index("uq_outbox_private_reply", "account_id", "ig_comment_id", unique=True, postgresql_where=text("op = 'private_reply'")),
    )


# ---------------------------------------------------------------- workspace: resources


class Resource(Base):
    __tablename__ = "resources"
    id: Mapped[uuid.UUID] = _id()
    name: Mapped[str] = mapped_column(String(160))
    description: Mapped[str | None] = mapped_column(Text)
    category: Mapped[str] = mapped_column(String(40), default="link")
    kind: Mapped[str] = mapped_column(String(8), default="link")  # link|file
    url_enc: Mapped[bytes | None] = mapped_column(LargeBinary)
    url_host: Mapped[str | None] = mapped_column(String(255))
    button_label: Mapped[str] = mapped_column(String(20), default="DOWNLOAD NOW")
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)
    expires_at: Mapped[datetime | None] = mapped_column(TS)
    track_clicks: Mapped[bool] = mapped_column(Boolean, default=False)
    link_ttl_hours: Mapped[int | None] = mapped_column(Integer)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = mapped_column(TS, server_default=func.now())


class ResourceFile(Base):
    __tablename__ = "resource_files"
    resource_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("resources.id", ondelete="CASCADE"), primary_key=True)
    filename: Mapped[str] = mapped_column(String(200))
    content_type: Mapped[str] = mapped_column(String(100))
    size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    data_enc: Mapped[bytes] = mapped_column(LargeBinary)


class ResourceDelivery(Base):
    __tablename__ = "resource_deliveries"
    id: Mapped[uuid.UUID] = _id()
    resource_id: Mapped[uuid.UUID | None] = _fk("resources.id", "SET NULL", True)
    automation_id: Mapped[uuid.UUID | None] = _fk("automations.id", "SET NULL", True)
    execution_id: Mapped[uuid.UUID] = _fk("automation_executions.id", index=False)
    contact_id: Mapped[uuid.UUID] = _fk("contacts.id")
    ig_media_id: Mapped[str | None] = mapped_column(String(64))
    node_key: Mapped[str] = mapped_column(String(64))
    token_hash: Mapped[str | None] = mapped_column(String(64), unique=True)
    token_expires_at: Mapped[datetime | None] = mapped_column(TS)
    status: Mapped[str] = mapped_column(String(12), default="pending")  # pending|sent|failed
    ig_message_id: Mapped[str | None] = mapped_column(String(400))
    follow_status: Mapped[str | None] = mapped_column(String(16))
    follow_verified_at: Mapped[datetime | None] = mapped_column(TS)
    sent_at: Mapped[datetime | None] = mapped_column(TS)
    created_at: Mapped[datetime] = mapped_column(TS)
    __table_args__ = (UniqueConstraint("execution_id", "resource_id"),)


class ClickEvent(Base):
    __tablename__ = "click_events"
    id: Mapped[uuid.UUID] = _id()
    delivery_id: Mapped[uuid.UUID] = _fk("resource_deliveries.id")
    likely_bot: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(TS)


# ---------------------------------------------------------------- workspace: infrastructure


class WebhookEvent(Base):
    __tablename__ = "webhook_events"
    id: Mapped[uuid.UUID] = _id()
    dedupe_key: Mapped[str] = mapped_column(String(200), unique=True)
    account_ig_id: Mapped[str] = mapped_column(String(64), index=True)
    kind: Mapped[str] = mapped_column(String(32))
    payload_enc: Mapped[bytes] = mapped_column(LargeBinary)
    status: Mapped[str] = mapped_column(String(16), default="pending")  # pending|processed|ignored|failed
    detail: Mapped[str | None] = mapped_column(String(300))
    duplicates: Mapped[int] = mapped_column(Integer, default=0)
    received_at: Mapped[datetime] = mapped_column(TS, index=True)
    processed_at: Mapped[datetime | None] = mapped_column(TS)


class Job(Base):
    __tablename__ = "jobs"
    id: Mapped[uuid.UUID] = _id()
    kind: Mapped[str] = mapped_column(String(40))
    payload: Mapped[dict] = _json()
    dedupe_key: Mapped[str | None] = mapped_column(String(200), unique=True)
    status: Mapped[str] = mapped_column(String(10), default="queued")  # queued|running|done|dead
    priority: Mapped[int] = mapped_column(Integer, default=100)
    run_at: Mapped[datetime] = mapped_column(TS)
    attempts: Mapped[int] = mapped_column(Integer, default=0)
    max_attempts: Mapped[int] = mapped_column(Integer, default=6)
    locked_by: Mapped[str | None] = mapped_column(String(120))
    locked_until: Mapped[datetime | None] = mapped_column(TS)
    last_error: Mapped[str | None] = mapped_column(Text)
    correlation_id: Mapped[str | None] = mapped_column(String(64))
    created_at: Mapped[datetime] = mapped_column(TS)
    finished_at: Mapped[datetime | None] = mapped_column(TS)
    __table_args__ = (Index("ix_jobs_claim", "status", "run_at", "priority"),)


class JobRetry(Base):
    """History of every retry decision, including the reason and the delay that was chosen."""

    __tablename__ = "job_retries"
    id: Mapped[uuid.UUID] = _id()
    job_id: Mapped[uuid.UUID] = _fk("jobs.id")
    attempt: Mapped[int] = mapped_column(Integer)
    error: Mapped[str] = mapped_column(Text)
    delay_seconds: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(TS)


class DeadLetterJob(Base):
    __tablename__ = "dead_letter_jobs"
    id: Mapped[uuid.UUID] = _id()
    job_id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), ForeignKey("jobs.id", ondelete="CASCADE"), unique=True)
    kind: Mapped[str] = mapped_column(String(40))
    error: Mapped[str] = mapped_column(Text)
    resolution: Mapped[str | None] = mapped_column(String(20))  # retried|dismissed
    created_at: Mapped[datetime] = mapped_column(TS)
    resolved_at: Mapped[datetime | None] = mapped_column(TS)


class AnalyticsEvent(Base):
    __tablename__ = "analytics_events"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    dedupe_key: Mapped[str] = mapped_column(String(200), unique=True)
    kind: Mapped[str] = mapped_column(String(40))
    account_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    automation_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), index=True)
    execution_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True))
    ig_media_id: Mapped[str | None] = mapped_column(String(64), index=True)
    keyword: Mapped[str | None] = mapped_column(String(120))
    occurred_at: Mapped[datetime] = mapped_column(TS)
    __table_args__ = (Index("ix_analytics_kind_time", "kind", "occurred_at"),)


class SystemSetting(Base):
    __tablename__ = "system_settings"
    key: Mapped[str] = mapped_column(String(80), primary_key=True)
    value: Mapped[Any] = mapped_column(JSONB)
    updated_at: Mapped[datetime] = mapped_column(TS, server_default=func.now(), onupdate=func.now())


class Notification(Base):
    """Problems the owner should see on the dashboard."""

    __tablename__ = "notifications"
    id: Mapped[uuid.UUID] = _id()
    dedupe_key: Mapped[str] = mapped_column(String(200), unique=True)
    level: Mapped[str] = mapped_column(String(10))  # info|warning|error
    title: Mapped[str] = mapped_column(String(200))
    body: Mapped[str] = mapped_column(Text)
    link: Mapped[str | None] = mapped_column(String(300))
    count: Mapped[int] = mapped_column(Integer, default=1)
    read_at: Mapped[datetime | None] = mapped_column(TS)
    created_at: Mapped[datetime] = mapped_column(TS)


class DataDeletionRequest(Base):
    __tablename__ = "data_deletion_requests"
    id: Mapped[uuid.UUID] = _id()
    confirmation_code: Mapped[str] = mapped_column(String(64), unique=True)
    kind: Mapped[str] = mapped_column(String(20))
    status: Mapped[str] = mapped_column(String(16), default="pending")
    created_at: Mapped[datetime] = mapped_column(TS)
    completed_at: Mapped[datetime | None] = mapped_column(TS)


class SimProfile(Base):
    """Behaviour of the mock provider. Only ever populated in the `sim` schema."""

    __tablename__ = "sim_profiles"
    igsid: Mapped[str] = mapped_column(String(64), primary_key=True)
    username: Mapped[str] = mapped_column(String(80))
    name: Mapped[str] = mapped_column(String(120))
    follows: Mapped[bool] = mapped_column(Boolean, default=False)
    consented: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = _created()


class SimCall(Base):
    """What the mock Instagram accepted. Tests and the simulator read this."""

    __tablename__ = "sim_calls"
    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    op: Mapped[str] = mapped_column(String(40))
    target: Mapped[str] = mapped_column(String(64), index=True)
    body: Mapped[dict] = _json()
    accepted: Mapped[bool] = mapped_column(Boolean)
    error: Mapped[str | None] = mapped_column(String(200))
    message_id: Mapped[str | None] = mapped_column(String(80))
    created_at: Mapped[datetime] = mapped_column(TS)
