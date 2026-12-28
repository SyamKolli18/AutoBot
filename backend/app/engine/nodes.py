"""Node catalogue: configuration schemas, output handles and graph validation."""
from __future__ import annotations

import re
import uuid
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from .policy import MAX_BUTTON_TITLE, check_size


class Cfg(BaseModel):
    model_config = ConfigDict(extra="forbid")


MatchMode = Literal["any", "exact", "contains", "whole_word", "starts_with"]


class Keywords(Cfg):
    match: MatchMode = "whole_word"
    keywords: list[str] = Field(default_factory=list, max_length=100)
    excluded: list[str] = Field(default_factory=list, max_length=100)

    @field_validator("keywords", "excluded")
    @classmethod
    def _clean(cls, v: list[str]) -> list[str]:
        return list(dict.fromkeys(k.strip()[:100] for k in v if k.strip()))


class CommentTrigger(Keywords):
    media_scope: Literal["selected", "all", "future"] = "selected"
    media_ids: list[str] = Field(default_factory=list, max_length=500)
    include_replies: bool = False


class DmTrigger(Keywords):
    pass


class StoryTrigger(Keywords):
    match: MatchMode = "any"


class PayloadTrigger(Cfg):
    payload: str = Field("", max_length=200)


class Empty(Cfg):
    pass


class KeywordCondition(Keywords):
    source: Literal["trigger", "last_reply"] = "trigger"


class TagCfg(Cfg):
    tag: str = Field("", max_length=60)


class ResourceCondition(Cfg):
    resource_id: str = ""


class MediaCondition(Cfg):
    media_ids: list[str] = Field(default_factory=list)


class TextCfg(Cfg):
    text: str = Field("", max_length=2000)


class PublicReply(Cfg):
    enabled: bool = True
    variations: list[str] = Field(default_factory=lambda: ["Check your DM! ❤️"], max_length=20)


class PrivateReply(Cfg):
    text: str = Field("", max_length=2000)
    button_label: str = Field("GET PROMPT", max_length=MAX_BUTTON_TITLE)
    fallback_text: str = Field('Reply "GET" to receive it.', max_length=300)


class WaitCfg(Cfg):
    accept_keywords: list[str] = Field(default_factory=lambda: ["GET"], max_length=30)
    accept_any_text: bool = False
    timeout_hours: float = Field(23, gt=0, le=168)


class ButtonCfg(Cfg):
    id: str = Field(pattern=r"^[A-Za-z0-9_-]{1,24}$")
    type: Literal["postback", "web_url"] = "postback"
    title: str = Field(max_length=MAX_BUTTON_TITLE)
    url: str | None = Field(None, max_length=2000)


class ButtonsCfg(Cfg):
    text: str = Field("", max_length=2000)
    buttons: list[ButtonCfg] = Field(default_factory=list, max_length=3)
    timeout_hours: float = Field(23, gt=0, le=168)


class FollowCfg(Cfg):
    text: str = Field("", max_length=2000)
    follow_label: str = Field("FOLLOW NOW", max_length=MAX_BUTTON_TITLE)
    verify_label: str = Field("I HAVE FOLLOWED ✅", max_length=MAX_BUTTON_TITLE)
    accept_keywords: list[str] = Field(default_factory=lambda: ["DONE"], max_length=30)
    timeout_hours: float = Field(23, gt=0, le=168)


class VerifyCfg(Cfg):
    cooldown_seconds: int = Field(8, ge=0, le=3600)
    max_attempts: int = Field(10, ge=1, le=50)
    propagation_checks: int = Field(2, ge=0, le=5)


class SendResourceCfg(Cfg):
    resource_id: str = ""
    text: str = Field("", max_length=2000)
    button_label: str = Field("DOWNLOAD NOW", max_length=MAX_BUTTON_TITLE)
    require_follow: bool = True


class UpdateContactCfg(Cfg):
    field: str = Field("", pattern=r"^[a-z0-9_]{0,40}$")
    value: str = Field("", max_length=500)


class DelayCfg(Cfg):
    seconds: int = Field(60, ge=1, le=82800)


SPEC: dict[str, tuple[type[Cfg], str, tuple[str, ...]]] = {
    # type: (config model, label, output handles)
    "trigger.comment": (CommentTrigger, "Instagram comment", ("out",)),
    "trigger.dm_keyword": (DmTrigger, "DM keyword", ("out",)),
    "trigger.story_reply": (StoryTrigger, "Story reply", ("out",)),
    "trigger.manual": (Empty, "Manual simulation", ("out",)),
    "trigger.postback": (PayloadTrigger, "Button postback", ("out",)),
    "trigger.quick_reply": (PayloadTrigger, "Quick reply", ("out",)),
    "condition.following": (Empty, "Is following", ("true", "false")),
    "condition.not_following": (Empty, "Is not following", ("true", "false")),
    "condition.follow_unknown": (Empty, "Follow status unknown", ("true", "false")),
    "condition.keyword": (KeywordCondition, "Keyword match", ("true", "false")),
    "condition.has_tag": (TagCfg, "Contact has tag", ("true", "false")),
    "condition.resource_sent": (ResourceCondition, "Resource already sent", ("true", "false")),
    "condition.window_open": (Empty, "Messaging window open", ("true", "false")),
    "condition.media": (MediaCondition, "Selected media", ("true", "false")),
    "condition.previous_interaction": (Empty, "Previous interaction", ("true", "false")),
    "action.send_message": (TextCfg, "Send message", ("out",)),
    "action.public_reply": (PublicReply, "Public comment reply", ("out",)),
    "action.private_reply": (PrivateReply, "Private reply", ("out",)),
    "action.send_resource": (SendResourceCfg, "Send resource", ("out",)),
    "action.show_buttons": (ButtonsCfg, "Show buttons", ("out", "timeout")),
    "action.request_follow": (FollowCfg, "Request follow", ("verify", "timeout")),
    "action.verify_follower": (VerifyCfg, "Verify follower", ("following", "not_following", "unknown", "limit")),
    "action.add_tag": (TagCfg, "Add tag", ("out",)),
    "action.remove_tag": (TagCfg, "Remove tag", ("out",)),
    "action.update_contact": (UpdateContactCfg, "Update contact", ("out",)),
    "action.wait_interaction": (WaitCfg, "Wait for interaction", ("interaction", "timeout")),
    "action.delay": (DelayCfg, "Delay", ("out",)),
    "action.end": (Empty, "End automation", ()),
}
WAITS = {"action.wait_interaction", "action.request_follow"}
SENDS_DM = {"action.send_message", "action.send_resource", "action.show_buttons", "action.request_follow"}
SENDS = SENDS_DM | {"action.private_reply", "action.public_reply"}


def handles(node: dict[str, Any]) -> set[str]:
    base = set(SPEC[node["type"]][2])
    if node["type"] == "action.show_buttons":
        postbacks = [b for b in node.get("config", {}).get("buttons", []) if b.get("type", "postback") == "postback"]
        return {f"btn:{b['id']}" for b in postbacks} | {"timeout"} if postbacks else {"out"}
    return base


def waits_for_user(node: dict[str, Any]) -> bool:
    return node["type"] in WAITS or (node["type"] == "action.show_buttons" and "timeout" in handles(node))


def parse_config(node_type: str, config: dict[str, Any]) -> Any:
    return SPEC[node_type][0].model_validate(config or {})


def normalize_graph(graph: dict[str, Any]) -> dict[str, Any]:
    """Shape check used when a draft is saved or imported. Incomplete settings are fine here."""
    nodes, edges = graph.get("nodes"), graph.get("edges")
    if not isinstance(nodes, list) or not isinstance(edges, list) or len(nodes) > 200 or len(edges) > 400:
        raise ValueError("A workflow needs a list of nodes (up to 200) and a list of edges (up to 400).")
    seen: set[str] = set()
    out_nodes = []
    for n in nodes:
        nid = str(n.get("id", ""))
        if not re.fullmatch(r"[A-Za-z0-9_-]{1,64}", nid) or nid in seen:
            raise ValueError(f"Invalid or repeated node ID: {nid[:80]!r}")
        if n.get("type") not in SPEC:
            raise ValueError(f"Unknown node type: {str(n.get('type'))[:60]!r}")
        seen.add(nid)
        try:
            config = parse_config(n["type"], n.get("config") or {}).model_dump()
        except ValidationError as exc:
            first = exc.errors()[0]
            raise ValueError(f"{SPEC[n['type']][1]}: {'.'.join(map(str, first['loc']))} - {first['msg']}") from exc
        pos = n.get("position") or {}
        out_nodes.append({"id": nid, "type": n["type"], "config": config, "position": {"x": float(pos.get("x", 0)), "y": float(pos.get("y", 0))}})
    out_edges = []
    used: set[tuple[str, str]] = set()
    for e in edges:
        source, target, handle = str(e.get("source")), str(e.get("target")), str(e.get("sourceHandle") or "out")[:64]
        if source not in seen or target not in seen:
            raise ValueError("An edge points to a node that does not exist.")
        if (source, handle) in used:
            raise ValueError("Each output can only be connected once.")
        used.add((source, handle))
        out_edges.append({"source": source, "sourceHandle": handle, "target": target})
    return {"nodes": out_nodes, "edges": out_edges}


def validate_graph(graph: dict[str, Any], resources: dict[str, Any] | None = None) -> list[dict[str, Any]]:
    """Problems that matter before publishing. level 'error' blocks publishing, 'warning' does not.

    `resources` maps resource ID to an object with `enabled` and `button_label`; None skips those checks.
    """
    issues: list[dict[str, Any]] = []

    def add(level: str, message: str, node: str | None = None) -> None:
        issues.append({"level": level, "message": message, "node": node})

    nodes = {n["id"]: n for n in graph["nodes"]}
    out: dict[str, dict[str, str]] = {k: {} for k in nodes}
    for e in graph["edges"]:
        if e["sourceHandle"] not in handles(nodes[e["source"]]):
            add("error", f"A connection uses the output '{e['sourceHandle']}', which this node no longer has.", e["source"])
        if nodes[e["target"]]["type"].startswith("trigger."):
            add("error", "Triggers cannot receive connections.", e["target"])
        out[e["source"]][e["sourceHandle"]] = e["target"]

    triggers = [n for n in nodes.values() if n["type"].startswith("trigger.")]
    if not triggers:
        add("error", "Add at least one trigger.")
    for t in triggers:
        if not out[t["id"]]:
            add("error", "Connect this trigger to a next step.", t["id"])

    reachable: set[str] = set()
    stack = [t["id"] for t in triggers]
    while stack:
        k = stack.pop()
        if k not in reachable:
            reachable.add(k)
            stack.extend(out[k].values())

    for k, n in nodes.items():
        c, t = n["config"], n["type"]
        label = SPEC[t][1]
        if k not in reachable:
            add("warning", f"{label} is not connected to a trigger and will never run.", k)
            continue
        if t in ("trigger.comment", "trigger.dm_keyword") and c["match"] != "any" and not c["keywords"]:
            add("error", "Add at least one trigger keyword, or choose 'Any text'.", k)
        if t == "trigger.story_reply" and c["match"] != "any" and not c["keywords"]:
            add("error", "Add at least one keyword, or choose 'Any text'.", k)
        if t == "trigger.comment" and c["media_scope"] == "selected" and not c["media_ids"]:
            add("error", "Select at least one Reel or post.", k)
        if t in ("trigger.postback", "trigger.quick_reply") and not c["payload"]:
            add("error", "Enter the payload this trigger listens for.", k)
        if t in ("action.add_tag", "action.remove_tag", "condition.has_tag") and not c["tag"].strip():
            add("error", f"{label}: enter a tag.", k)
        if t == "action.update_contact" and not c["field"]:
            add("error", "Update contact: enter a field name.", k)
        if t == "condition.media" and not c["media_ids"]:
            add("error", "Selected media: choose at least one item.", k)
        if t == "condition.keyword" and c["match"] != "any" and not c["keywords"]:
            add("error", "Keyword match: add at least one keyword.", k)
        if t == "action.public_reply" and c["enabled"] and not [v for v in c["variations"] if v.strip()]:
            add("error", "Public reply: add at least one variation, or turn it off.", k)
        if t == "action.wait_interaction" and not c["accept_any_text"] and not c["accept_keywords"]:
            add("warning", "People who cannot see buttons have no keyword to type.", k)

        size_error = None
        if t == "action.send_message":
            size_error = check_size(c["text"], [])
        elif t == "action.private_reply":
            size_error = check_size(c["text"], [{}]) or check_size(f"{c['text']}\n\n{c['fallback_text']}", [])
            if not c["button_label"].strip():
                size_error = "The opening button needs a label."
        elif t == "action.request_follow":
            size_error = check_size(c["text"], [{}, {}])
            if not c["follow_label"].strip() or not c["verify_label"].strip():
                size_error = "Both follow buttons need a label."
        elif t == "action.show_buttons":
            size_error = check_size(c["text"], c["buttons"])
            if not c["buttons"]:
                size_error = "Add at least one button."
            if len({b["id"] for b in c["buttons"]}) != len(c["buttons"]):
                size_error = "Button IDs must be unique."
            for b in c["buttons"]:
                if not b["title"].strip():
                    size_error = "Every button needs a label."
                if b["type"] == "web_url":
                    from ..services.urls import url_problem

                    size_error = url_problem(b.get("url") or "") or size_error
        elif t == "action.send_resource":
            size_error = check_size(c["text"], [{}])
            if not c["button_label"].strip():
                size_error = "The resource button needs a label."
            if not c["resource_id"]:
                add("error", "Choose the resource to send.", k)
            elif resources is not None:
                r = resources.get(c["resource_id"])
                if r is None:
                    add("error", "The selected resource no longer exists.", k)
                elif not r.enabled:
                    add("error", "The selected resource is turned off.", k)
        if size_error:
            add("error", f"{label}: {size_error}", k)

        for h in sorted(handles(n)):
            if h not in out[k] and h not in ("timeout", "limit") and not t.startswith("trigger."):
                if h != "out":
                    add("warning", f"{label}: the '{h.removeprefix('btn:')}' path is not connected, so the conversation ends there.", k)

    # A cycle is only safe when it passes through a step that waits for the person.
    colour: dict[str, int] = {}

    def has_uncontrolled_cycle(k: str) -> bool:
        colour[k] = 1
        for nxt in out[k].values():
            if waits_for_user(nodes[nxt]):
                continue
            if colour.get(nxt) == 1 or (colour.get(nxt) is None and has_uncontrolled_cycle(nxt)):
                return True
        colour[k] = 2
        return False

    if any(colour.get(k) is None and has_uncontrolled_cycle(k) for k in nodes):
        add("error", "This workflow has a loop that never waits for the person. Add a wait step inside the loop.")

    # Follow the graph while tracking whether the person has interacted and whether following was confirmed.
    seen: set[tuple[str, bool, bool, bool]] = set()
    todo = [(t["id"], t["type"] != "trigger.comment", False, False) for t in triggers]
    flagged: set[tuple[str, str]] = set()
    while todo:
        k, interacted, verified, dm_done = state = todo.pop()
        if state in seen:
            continue
        seen.add(state)
        n = nodes[k]
        t, c = n["type"], n["config"]

        def once(level: str, code: str, message: str, k: str = k) -> None:
            if (k, code) not in flagged:
                flagged.add((k, code))
                add(level, message, k)

        if t in SENDS_DM and not interacted:
            once("error", "early", f"{SPEC[t][1]} runs before the person has replied. Instagram only allows the private reply until then. Add 'Wait for interaction' first.")
        if t == "action.verify_follower" and not interacted:
            once("error", "early", "Follower verification needs the person to interact first. Add 'Wait for interaction' before it.")
        if t == "action.send_resource" and c["require_follow"] and not verified:
            once("error", "gate", "This resource requires a confirmed follow, but one path reaches it without the 'following' result.")
        if t == "action.public_reply" and c["enabled"] and not dm_done:
            once("warning", "claim", "This public reply is posted before the private reply is accepted. Avoid saying that a DM was sent.")
        for h, nxt in out[k].items():
            i, v, d = interacted, verified, dm_done
            if waits_for_user(n) and h != "timeout":
                i = True
            if t == "action.private_reply":
                d = True
            if t == "action.verify_follower":
                v = h == "following"
            if t == "condition.following":
                v = v or h == "true"
            todo.append((nxt, i, v, d))
    return issues


def new_node_id() -> str:
    return uuid.uuid4().hex[:10]
