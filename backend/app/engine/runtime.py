"""The workflow engine.

Nothing here talks to Instagram. A step that needs the network records its intent (an outbox row or a
verification job) in the same transaction that moves the conversation, then suspends. Handlers in
`jobs/handlers.py` perform the call and resume the conversation. Every suspension bumps `epoch`, so a
job left over from an earlier step can recognise that it is stale and do nothing.
"""
from __future__ import annotations

import json
import random
import re
import uuid
from datetime import timedelta
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from ..config import get_settings
from ..core.crypto import encrypt, decrypt, hash_token, new_token
from ..db import now
from ..jobs.queue import enqueue, notify
from ..models import (
    AnalyticsEvent, Automation, AutomationExecution, Contact, ContactTag, Conversation, ConversationState,
    ExecutionStep, InstagramAccount, Message, OutboxMessage, Resource, ResourceDelivery, WorkflowEdge, WorkflowNode,
)
from . import nodes as N
from .matching import match_keywords
from .policy import check_size, window_open

MAX_STEPS = 300
MAX_MESSAGES = 40
OPEN = ("running", "waiting")


def track(db: Session, kind: str, key: str, *, execution: AutomationExecution | None = None, **kw: Any) -> None:
    """Record an analytics event once, whatever happens to the job that reports it."""
    values = dict(kind=kind, dedupe_key=f"{kind}:{key}", occurred_at=now(db), **kw)
    if execution:
        values |= dict(account_id=execution.account_id, automation_id=execution.automation_id, execution_id=execution.id,
                       ig_media_id=execution.ig_media_id, keyword=execution.keyword)
    db.execute(insert(AnalyticsEvent).values(**values).on_conflict_do_nothing(index_elements=["dedupe_key"]))


def get_conversation(db: Session, contact: Contact) -> Conversation:
    db.execute(
        insert(Conversation).values(id=uuid.uuid4(), account_id=contact.account_id, contact_id=contact.id, unread_count=0)
        .on_conflict_do_nothing(index_elements=["contact_id"])
    )
    return db.scalars(select(Conversation).where(Conversation.contact_id == contact.id)).one()


def record_message(db: Session, contact: Contact, direction: str, kind: str, body: dict[str, Any], *, mid: str | None = None,
                   source: str = "user", execution_id: uuid.UUID | None = None, outbox_id: uuid.UUID | None = None, status: str = "received") -> bool:
    conv = get_conversation(db, contact)
    at = now(db)
    created = db.scalar(
        insert(Message).values(
            id=uuid.uuid4(), conversation_id=conv.id, direction=direction, kind=kind, body_enc=encrypt(json.dumps(body, ensure_ascii=False), "message"),
            ig_message_id=mid or None, source=source, execution_id=execution_id, outbox_id=outbox_id, status=status, created_at=at,
        ).on_conflict_do_nothing().returning(Message.id)
    )
    if created:
        conv.last_message_at, conv.last_direction = at, direction
        conv.unread_count = conv.unread_count + 1 if direction == "in" else 0
    return created is not None


class Engine:
    def __init__(self, db: Session, execution: AutomationExecution):
        """`execution` must already be locked (or newly created) by the caller."""
        self.db, self.ex = db, execution
        self.state = db.get_one(ConversationState, execution.id)
        self.contact = db.get_one(Contact, execution.contact_id)
        self.nodes = {n.node_key: n for n in db.scalars(select(WorkflowNode).where(WorkflowNode.version_id == execution.version_id))}
        self.edges = {(e.source, e.source_handle): e.target for e in db.scalars(select(WorkflowEdge).where(WorkflowEdge.version_id == execution.version_id))}

    # -------------------------------------------------------------- lifecycle

    @classmethod
    def lock(cls, db: Session, execution_id: uuid.UUID | str) -> "Engine | None":
        # Contact first, then execution. Every code path uses this order, which rules out deadlocks between them.
        contact_id = db.scalar(select(AutomationExecution.contact_id).where(AutomationExecution.id == execution_id))
        db.scalar(select(Contact.id).where(Contact.id == contact_id).with_for_update())
        ex = db.scalar(select(AutomationExecution).where(AutomationExecution.id == execution_id).with_for_update().execution_options(populate_existing=True))
        return cls(db, ex) if ex else None

    @classmethod
    def start(cls, db: Session, *, automation: Automation, trigger: WorkflowNode, contact: Contact, trigger_key: str,
              keyword: str | None = None, comment_id: uuid.UUID | None = None, ig_media_id: str | None = None, text: str = "") -> "Engine | None":
        at = now(db)
        ex_id = db.scalar(
            insert(AutomationExecution).values(
                id=uuid.uuid4(), automation_id=automation.id, version_id=trigger.version_id, account_id=automation.account_id, contact_id=contact.id,
                comment_id=comment_id, trigger_key=trigger_key, ig_media_id=ig_media_id, keyword=keyword, status="running", current_node=trigger.node_key,
                steps=0, messages_sent=0, created_at=at,
                context={"trigger_text": encrypt(text[:1000], "context").hex(), "had_interaction": contact.last_user_message_at is not None},
            ).on_conflict_do_nothing(index_elements=["trigger_key"]).returning(AutomationExecution.id)
        )
        if not ex_id:
            return None
        # A newer run of the same automation replaces an unfinished one, so a person never gets two parallel copies.
        older = db.scalars(
            select(AutomationExecution).where(
                AutomationExecution.automation_id == automation.id, AutomationExecution.contact_id == contact.id,
                AutomationExecution.id != ex_id, AutomationExecution.status == "waiting",
            ).with_for_update()
        ).all()
        for old in older:
            old_state = db.get_one(ConversationState, old.id)
            if old_state.waiting_kind == "interaction":
                old.status, old.status_reason, old.finished_at = "stopped", "Replaced by a newer run", at
                old_state.epoch += 1
        db.add(ConversationState(execution_id=ex_id, updated_at=at))
        db.flush()
        engine = cls(db, db.get_one(AutomationExecution, ex_id))
        engine.step(trigger, "started", f"keyword: {keyword}" if keyword else None)
        engine.follow(trigger.node_key, "out")
        return engine

    def step(self, node: WorkflowNode, result: str, detail: str | None = None) -> None:
        self.db.add(ExecutionStep(execution_id=self.ex.id, node_key=node.node_key, node_type=node.type, result=result, detail=detail, created_at=now(self.db)))

    def finish(self, status: str, reason: str | None = None) -> None:
        self.ex.status, self.ex.status_reason, self.ex.finished_at = status, reason, now(self.db)
        self.state.epoch += 1
        self.state.waiting_kind = self.state.waiting_node = self.state.expires_at = None
        self.state.updated_at = now(self.db)
        if status == "completed":
            track(self.db, "execution_completed", str(self.ex.id), execution=self.ex)

    def suspend(self, node: WorkflowNode, kind: str, expires_at=None) -> int:
        self.ex.status, self.ex.current_node = "waiting", node.node_key
        self.state.waiting_kind, self.state.waiting_node, self.state.expires_at = kind, node.node_key, expires_at
        self.state.epoch += 1
        self.state.updated_at = now(self.db)
        return self.state.epoch

    # -------------------------------------------------------------- moving through the graph

    def follow(self, node_key: str, handle: str) -> None:
        """Leave `node_key` through `handle` and run until the workflow suspends or ends."""
        self.ex.status = "running"
        target = self.edges.get((node_key, handle))
        while target is not None:
            self.ex.steps += 1
            if self.ex.steps > MAX_STEPS or self.ex.messages_sent > MAX_MESSAGES:
                self.finish("failed", "Safety limit reached: too many steps in one conversation.")
                return
            node = self.nodes[target]
            self.ex.current_node = target
            next_handle = self._execute(node)
            if next_handle is None:
                return
            target = self.edges.get((target, next_handle))
        self.finish("completed")

    def _execute(self, node: WorkflowNode) -> str | None:
        """Run one node. Returns the output handle, or None when suspended or finished."""
        db, ex, c = self.db, self.ex, N.parse_config(node.type, node.config)
        match node.type:
            case t if t.startswith("condition."):
                result = "true" if self._condition(t, c) else "false"
                self.step(node, result)
                return result

            case "action.private_reply":
                comment = self._comment_ig_id()
                if not comment:
                    self.step(node, "skipped", "This conversation did not start from a comment.")
                    return "out"
                buttons = [self._postback(node, "start", c.button_label)]
                self._send(node, "private_reply", "opening", self.render(c.text), buttons, comment_id=comment, fallback=self.render(c.fallback_text))
                return None

            case "action.public_reply":
                comment = self._comment_ig_id()
                options = [v for v in c.variations if v.strip()]
                if not c.enabled or not comment or not options:
                    self.step(node, "skipped", "Public replies are off." if not c.enabled else "No comment to reply to.")
                    return "out"
                self._send(node, "public_reply", "public", self.render(random.choice(options)), [], comment_id=comment)
                return None

            case "action.send_message":
                self._send(node, "message", "message", self.render(c.text), [])
                return None

            case "action.show_buttons":
                buttons = [
                    {"type": "web_url", "title": b.title, "url": b.url} if b.type == "web_url" else self._postback(node, b.id, b.title)
                    for b in c.buttons
                ]
                self._send(node, "message", "message", self.render(c.text), buttons)
                return None

            case "action.request_follow":
                account = db.get_one(InstagramAccount, ex.account_id)
                buttons = [
                    {"type": "web_url", "title": c.follow_label, "url": f"https://www.instagram.com/{account.username}/"},
                    self._postback(node, "verify", c.verify_label),
                ]
                self._send(node, "message", "follow_request", self.render(c.text), buttons)
                return None

            case "action.send_resource":
                return self._send_resource(node, c)

            case "action.verify_follower":
                return self._begin_verify(node, c)

            case "action.wait_interaction":
                return self._await(node, c.timeout_hours)

            case "action.delay":
                until = now(db) + timedelta(seconds=c.seconds)
                epoch = self.suspend(node, "delay", until)
                enqueue(db, "resume_delay", {"execution_id": str(ex.id), "epoch": epoch}, dedupe_key=f"delay:{ex.id}:{epoch}", run_at=until)
                self.step(node, "waiting", f"{c.seconds}s")
                return None

            case "action.add_tag":
                db.execute(insert(ContactTag).values(id=uuid.uuid4(), contact_id=self.contact.id, tag=c.tag.strip()).on_conflict_do_nothing())
                self.step(node, "done", c.tag)
                return "out"

            case "action.remove_tag":
                tag = db.scalar(select(ContactTag).where(ContactTag.contact_id == self.contact.id, ContactTag.tag == c.tag.strip()))
                if tag:
                    db.delete(tag)
                self.step(node, "done", c.tag)
                return "out"

            case "action.update_contact":
                self.contact.fields = {**self.contact.fields, c.field: self.render(c.value)[:500]}
                self.step(node, "done", c.field)
                return "out"

            case "action.end":
                self.step(node, "done")
                self.finish("completed")
                return None
        raise RuntimeError(f"No executor for {node.type}")

    # -------------------------------------------------------------- conditions

    def _condition(self, kind: str, c: Any) -> bool:
        db = self.db
        status = self.ex.follow_status or self.contact.follow_status
        match kind:
            case "condition.following":
                return status == "FOLLOWING"
            case "condition.not_following":
                return status == "NOT_FOLLOWING"
            case "condition.follow_unknown":
                return status == "UNKNOWN"
            case "condition.keyword":
                text = self._ctx("last_text") if c.source == "last_reply" else self._ctx("trigger_text")
                return match_keywords(text, c.keywords, c.match, c.excluded) is not None
            case "condition.has_tag":
                return db.scalar(select(ContactTag.id).where(ContactTag.contact_id == self.contact.id, ContactTag.tag == c.tag.strip())) is not None
            case "condition.resource_sent":
                q = select(func.count()).select_from(ResourceDelivery).where(ResourceDelivery.contact_id == self.contact.id, ResourceDelivery.status == "sent")
                if c.resource_id:
                    q = q.where(ResourceDelivery.resource_id == uuid.UUID(c.resource_id))
                return db.scalar(q) > 0
            case "condition.window_open":
                return window_open(db, self.contact)
            case "condition.media":
                return self.ex.ig_media_id in c.media_ids
            case "condition.previous_interaction":
                return bool(self.ex.context.get("had_interaction"))
        raise RuntimeError(f"No condition for {kind}")

    # -------------------------------------------------------------- sending

    def _postback(self, node: WorkflowNode, button_id: str, title: str) -> dict[str, str]:
        return {"type": "postback", "title": title, "payload": f"VF1|{self.ex.id}|{node.node_key}|{button_id}"}

    def _comment_ig_id(self) -> str | None:
        from ..models import Comment

        return self.db.scalar(select(Comment.ig_comment_id).where(Comment.id == self.ex.comment_id)) if self.ex.comment_id else None

    def _send(self, node: WorkflowNode, op: str, purpose: str, text: str, buttons: list[dict], *, comment_id: str | None = None,
              fallback: str | None = None, extra: dict | None = None) -> None:
        problem = check_size(text, buttons)
        if problem:
            self.step(node, "failed", problem)
            self.finish("failed", problem)
            return
        at = now(self.db)
        # The visit number keeps a loop's second message distinct from its first, while a re-run of this step is not.
        key = f"{self.ex.id}:{node.node_key}:{self.ex.steps}"
        epoch = self.suspend(node, "send")
        payload = {"text": text, "buttons": buttons, "fallback": fallback, "epoch": epoch, **(extra or {})}
        item = OutboxMessage(
            id=uuid.uuid4(), idempotency_key=key, account_id=self.ex.account_id, contact_id=self.contact.id, execution_id=self.ex.id, node_key=node.node_key,
            op=op, purpose=purpose, ig_comment_id=comment_id, payload_enc=encrypt(json.dumps(payload, ensure_ascii=False), "outbox"), status="pending", created_at=at,
        )
        if op == "private_reply" and self.db.scalar(
            select(OutboxMessage.id).where(OutboxMessage.account_id == self.ex.account_id, OutboxMessage.op == op, OutboxMessage.ig_comment_id == comment_id)
        ):
            self.step(node, "blocked", "This comment already received its one private reply.")
            self.finish("stopped", "Instagram allows one private reply per comment.")
            return
        self.db.add(item)
        self.db.flush()
        self.ex.messages_sent += 1
        enqueue(self.db, "send_outbox", {"outbox_id": str(item.id)}, dedupe_key=f"send:{item.id}", priority=50, max_attempts=8)

    def _send_resource(self, node: WorkflowNode, c: Any) -> str | None:
        db, ex = self.db, self.ex
        # Hard gate. It holds even if a workflow is wired incorrectly.
        if c.require_follow and not (ex.follow_status == "FOLLOWING" and ex.follow_verified_at):
            self.step(node, "blocked", "Following was not confirmed by Instagram.")
            self.finish("stopped", "Resource withheld: following was not confirmed by Instagram.")
            return None
        resource = db.get(Resource, uuid.UUID(c.resource_id)) if c.resource_id else None
        at = now(db)
        problem = None
        if not resource or not resource.enabled:
            problem = "The resource is missing or turned off."
        elif resource.expires_at and resource.expires_at <= at:
            problem = "The resource has expired."
        if problem:
            self.step(node, "failed", problem)
            self.finish("failed", problem)
            notify(db, f"resource:{c.resource_id}", "error", "A resource could not be sent", problem, "/resources")
            return None

        tracked = resource.kind == "file" or resource.track_clicks or bool(resource.link_ttl_hours)
        token = new_token(24) if tracked else None
        delivery_id = db.scalar(
            insert(ResourceDelivery).values(
                id=uuid.uuid4(), resource_id=resource.id, automation_id=ex.automation_id, execution_id=ex.id, contact_id=self.contact.id,
                ig_media_id=ex.ig_media_id, node_key=node.node_key, status="pending", created_at=at,
                token_hash=hash_token(token, "delivery") if token else None,
                token_expires_at=at + timedelta(hours=resource.link_ttl_hours) if resource.link_ttl_hours else None,
                follow_status=ex.follow_status, follow_verified_at=ex.follow_verified_at,
            ).on_conflict_do_nothing(index_elements=["execution_id", "resource_id"]).returning(ResourceDelivery.id)
        )
        if not delivery_id:
            self.step(node, "skipped", "This resource was already sent in this conversation.")
            return "out"
        url = f"{get_settings().public_base_url}/r/{token}" if tracked else decrypt(resource.url_enc, "resource_url")
        self._send(node, "message", "resource", self.render(c.text), [{"type": "web_url", "title": c.button_label, "url": url}], extra={"delivery_id": str(delivery_id)})
        return None

    # -------------------------------------------------------------- waiting for the person

    def _await(self, node: WorkflowNode, timeout_hours: float) -> str | None:
        early = self.ex.context.get("early")
        if early:
            # The person tapped the button while an earlier step was still being sent.
            self.ex.context = {k: v for k, v in self.ex.context.items() if k != "early"}
            handle = self._route(node, early.get("button_node"), early.get("button"), None if early.get("button") else self._ctx("last_text"))
            if handle:
                self.step(node, "interaction", "answered early")
                self._on_interaction()
                return handle
        until = now(self.db) + timedelta(hours=timeout_hours)
        epoch = self.suspend(node, "interaction", until)
        enqueue(self.db, "wait_timeout", {"execution_id": str(self.ex.id), "epoch": epoch}, dedupe_key=f"timeout:{self.ex.id}:{epoch}", run_at=until)
        self.step(node, "waiting", "for the person to respond")
        return None

    def _route(self, node: WorkflowNode, button_node: str | None, button: str | None, text: str | None) -> str | None:
        """Which output a reply selects at the waiting node, or None if the reply does not belong here."""
        c = N.parse_config(node.type, node.config)
        if node.type == "action.wait_interaction":
            if button is not None:
                return "interaction"
            if text is not None and (c.accept_any_text or match_keywords(text, c.accept_keywords, "whole_word")):
                return "interaction"
        elif node.type == "action.request_follow":
            # Any of this conversation's own buttons counts as a request to check again.
            if button is not None:
                return "verify"
            if text is not None and match_keywords(text, [*c.accept_keywords, c.verify_label], "whole_word"):
                return "verify"
        elif node.type == "action.show_buttons":
            postbacks = [b for b in c.buttons if b.type == "postback"]
            if button is not None:
                return f"btn:{button}" if button_node == node.node_key and any(b.id == button for b in postbacks) else None
            if text is not None:
                hit = next((b for b in postbacks if match_keywords(text, [b.title], "whole_word")), None)
                return f"btn:{hit.id}" if hit else None
        return None

    def _on_interaction(self) -> None:
        self.ex.context = {**self.ex.context, "had_interaction": True}
        track(self.db, "interaction", str(self.ex.id), execution=self.ex)

    def interact(self, *, button_node: str | None = None, button: str | None = None, text: str | None = None) -> str:
        """Deliver a person's reply. Returns handled | early | unmatched | closed.

        A reply that arrives while a message is still being confirmed is remembered and used by the next wait step."""
        if self.ex.status not in OPEN:
            return "closed"
        if text is not None:
            self.ex.context = {**self.ex.context, "last_text": encrypt(text[:1000], "context").hex()}
        if self.state.waiting_kind == "send":
            self.ex.context = {**self.ex.context, "early": {"button_node": button_node, "button": button}}
            return "early" if button is not None else "unmatched"
        if self.state.waiting_kind != "interaction":
            return "unmatched"
        node = self.nodes[self.state.waiting_node]
        handle = self._route(node, button_node, button, text)
        if not handle:
            return "unmatched"
        self.step(node, "interaction", "button" if button else "text reply")
        self._on_interaction()
        self.follow(node.node_key, handle)
        return "handled"

    # -------------------------------------------------------------- follower verification

    def _begin_verify(self, node: WorkflowNode, c: Any) -> str | None:
        """Ask for a fresh check. Taps inside the cooldown are not lost: the check runs when it ends."""
        if self.state.verify_attempts >= c.max_attempts:
            self.step(node, "limit", f"{c.max_attempts} checks used")
            if (node.node_key, "limit") in self.edges:
                return "limit"
            self.finish("stopped", "The maximum number of follow checks was reached.")
            return None
        at = now(self.db)
        run_at = at
        if self.state.last_verify_at:
            run_at = max(at, self.state.last_verify_at + timedelta(seconds=c.cooldown_seconds))
        self.state.verify_attempts += 1
        self.state.propagation_checks = 0
        epoch = self.suspend(node, "verify")
        enqueue(self.db, "verify_follower", {"execution_id": str(self.ex.id), "epoch": epoch}, dedupe_key=f"verify:{self.ex.id}:{epoch}:0", run_at=run_at, priority=40, max_attempts=3)
        return None

    def verified(self, result: str, detail: str | None = None) -> None:
        """Apply a fresh answer from Instagram. UNKNOWN never counts as following."""
        node = self.nodes[self.state.waiting_node]
        at = now(self.db)
        c = N.parse_config(node.type, node.config)
        self.state.last_verify_at = at
        if result == "NOT_FOLLOWING" and self.ex.follow_status == "NOT_FOLLOWING" and self.state.propagation_checks < c.propagation_checks:
            # They say they just followed. Instagram can take a few seconds to reflect it, so look again quietly.
            self.state.propagation_checks += 1
            n = self.state.propagation_checks
            epoch = self.suspend(node, "verify")
            enqueue(self.db, "verify_follower", {"execution_id": str(self.ex.id), "epoch": epoch}, dedupe_key=f"verify:{self.ex.id}:{epoch}:{n}",
                    run_at=at + timedelta(seconds=2 * n), priority=40, max_attempts=3)
            self.step(node, "rechecking", "Instagram may not show a new follow yet")
            return
        if result == "FOLLOWING":
            track(self.db, "follower_verified", str(self.ex.id), execution=self.ex)
            if self.ex.follow_status == "NOT_FOLLOWING" or self.ex.context.get("was_not_following"):
                track(self.db, "follower_converted", str(self.ex.id), execution=self.ex)
        if result == "NOT_FOLLOWING":
            self.ex.context = {**self.ex.context, "was_not_following": True}
        self.ex.follow_status = result
        self.ex.follow_verified_at = at if result == "FOLLOWING" else None
        self.step(node, result.lower(), detail)
        self.follow(node.node_key, result.lower())

    # -------------------------------------------------------------- resuming

    def resumed_after_send(self, node_key: str) -> None:
        node = self.nodes[node_key]
        self.step(node, "sent")
        config = N.parse_config(node.type, node.config)
        spec = {"type": node.type, "config": node.config}
        if N.waits_for_user(spec):
            # A tap that arrived while this very message was being confirmed is honoured by _await.
            handle = self._await(node, config.timeout_hours)
            if handle:
                self.follow(node_key, handle)
            return
        self.follow(node_key, "out")

    # -------------------------------------------------------------- text variables

    def _ctx(self, key: str) -> str:
        value = self.ex.context.get(key)
        return decrypt(bytes.fromhex(value), "context") if value else ""

    def render(self, text: str) -> str:
        account = self.db.get_one(InstagramAccount, self.ex.account_id)
        name = (self.contact.name or "").strip()
        values = {
            "username": self.contact.username or "there", "first_name": name.split()[0] if name else (self.contact.username or "there"),
            "name": name or self.contact.username or "there", "keyword": self.ex.keyword or "", "last_reply": self._ctx("last_text"),
            "account_username": account.username, **{f"contact.{k}": str(v) for k, v in self.contact.fields.items()},
        }
        return re.sub(r"\{\{\s*([a-z0-9_.]+)\s*\}\}", lambda m: values.get(m.group(1), ""), text)
