"""Wizard input -> executable workflow, plus the starter templates."""
from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, Field

from .nodes import MatchMode
from .policy import MAX_BUTTON_TITLE

PUBLIC_REPLIES = [
    "Check your DM! ❤️", "Sent the details to your inbox! 🚀", "Check your inbox and message requests!",
    "Your resource is waiting in your DM!", "I've sent you a message! 🔥",
]


class Wizard(BaseModel):
    trigger: Literal["comment", "dm", "story"] = "comment"
    media_scope: Literal["selected", "all", "future"] = "selected"
    media_ids: list[str] = Field(default_factory=list, max_length=500)
    match: MatchMode = "whole_word"
    keywords: list[str] = Field(default_factory=lambda: ["PROMPT", "AI", "SEND", "LINK"], max_length=100)
    excluded: list[str] = Field(default_factory=list, max_length=100)
    public_reply_enabled: bool = True
    public_replies: list[str] = Field(default_factory=lambda: list(PUBLIC_REPLIES), max_length=20)
    opening_text: str = Field(
        "Hey! 👋 Thanks for your interest.\n\nI've prepared an exclusive AI prompt for you.\n\nTap below to get it for free.", max_length=2000)
    opening_button: str = Field("GET PROMPT", max_length=MAX_BUTTON_TITLE)
    opening_fallback: str = Field('Reply "GET" to receive it.', max_length=300)
    opening_keywords: list[str] = Field(default_factory=lambda: ["GET"], max_length=30)
    require_follow: bool = True
    follow_text: str = Field(
        "You're just one step away! 🚀\n\nFollow my Instagram account to unlock your free AI resource.\n\nOnce you've followed, tap the button below.", max_length=2000)
    follow_button: str = Field("FOLLOW NOW", max_length=MAX_BUTTON_TITLE)
    verify_button: str = Field("I HAVE FOLLOWED ✅", max_length=MAX_BUTTON_TITLE)
    retry_text: str = Field("It looks like you're not following yet.\n\nPlease follow the account first and tap Verify Again.", max_length=2000)
    retry_button: str = Field("VERIFY AGAIN", max_length=MAX_BUTTON_TITLE)
    unknown_text: str = Field("I'm unable to verify your follow right now.\nPlease try again shortly.", max_length=2000)
    unknown_button: str = Field("TRY AGAIN", max_length=MAX_BUTTON_TITLE)
    max_verify_attempts: int = Field(10, ge=1, le=50)
    resource_id: str = ""
    resource_text: str = Field("Thank you for following! ❤️\n\nHere's your exclusive AI resource.\n\nHappy creating! 🚀", max_length=2000)
    resource_button: str = Field("DOWNLOAD NOW", max_length=MAX_BUTTON_TITLE)
    collect_lead: bool = False
    lead_consent_text: str = Field(
        "Before I send it, may I save your email so I can share future resources with you? You can say STOP at any time.", max_length=2000)
    lead_prompt_text: str = Field("Great! Please reply with your email address.", max_length=1000)


def build_graph(w: Wizard) -> dict[str, Any]:
    nodes: list[dict[str, Any]] = []
    edges: list[dict[str, str]] = []

    def node(nid: str, ntype: str, x: int, y: int, **config: Any) -> str:
        nodes.append({"id": nid, "type": ntype, "position": {"x": x, "y": y}, "config": config})
        return nid

    def edge(source: str, target: str, handle: str = "out") -> None:
        edges.append({"source": source, "sourceHandle": handle, "target": target})

    X, DX = 0, 320
    if w.trigger == "comment":
        node("trigger", "trigger.comment", X, 200, match=w.match, keywords=w.keywords, excluded=w.excluded, media_scope=w.media_scope, media_ids=w.media_ids)
        node("opening", "action.private_reply", X + DX, 200, text=w.opening_text, button_label=w.opening_button, fallback_text=w.opening_fallback)
        edge("trigger", "opening")
        last = "opening"
        if w.public_reply_enabled:
            node("public", "action.public_reply", X + 2 * DX, 200, enabled=True, variations=w.public_replies)
            edge(last, "public")
            last = "public"
        node("wait", "action.wait_interaction", X + 3 * DX, 200, accept_keywords=w.opening_keywords, accept_any_text=False, timeout_hours=167)
        edge(last, "wait")
        last, handle, col = "wait", "interaction", 4
    else:
        ntype = "trigger.dm_keyword" if w.trigger == "dm" else "trigger.story_reply"
        node("trigger", ntype, X, 200, match=w.match, keywords=w.keywords, excluded=w.excluded)
        last, handle, col = "trigger", "out", 1

    if w.collect_lead:
        node("consent", "action.show_buttons", X + col * DX, 200, text=w.lead_consent_text,
             buttons=[{"id": "yes", "type": "postback", "title": "YES, I AGREE", "url": None}, {"id": "no", "type": "postback", "title": "NO THANKS", "url": None}])
        edge(last, "consent", handle)
        node("ask_email", "action.send_message", X + (col + 1) * DX, 40, text=w.lead_prompt_text)
        node("wait_email", "action.wait_interaction", X + (col + 2) * DX, 40, accept_keywords=[], accept_any_text=True, timeout_hours=23)
        node("save_email", "action.update_contact", X + (col + 3) * DX, 40, field="email", value="{{last_reply}}")
        node("tag_lead", "action.add_tag", X + (col + 4) * DX, 40, tag="lead-consented")
        edge("consent", "ask_email", "btn:yes")
        edge("ask_email", "wait_email")
        edge("wait_email", "save_email", "interaction")
        edge("save_email", "tag_lead")
        entries = [("tag_lead", "out"), ("consent", "btn:no")]
        col += 5
    else:
        entries = [(last, handle)]

    deliver_col = col + 3 if w.require_follow else col
    node("resource", "action.send_resource", X + deliver_col * DX, 60 if w.require_follow else 200, resource_id=w.resource_id, text=w.resource_text,
         button_label=w.resource_button, require_follow=w.require_follow)
    node("end", "action.end", X + (deliver_col + 1) * DX, 60 if w.require_follow else 200)
    edge("resource", "end")

    if w.require_follow:
        node("verify", "action.verify_follower", X + col * DX, 200, max_attempts=w.max_verify_attempts)
        node("follow", "action.request_follow", X + (col + 1) * DX, 320, text=w.follow_text, follow_label=w.follow_button, verify_label=w.verify_button)
        node("reverify", "action.verify_follower", X + (col + 2) * DX, 320, max_attempts=w.max_verify_attempts)
        node("follow_again", "action.request_follow", X + (col + 3) * DX, 380, text=w.retry_text, follow_label=w.follow_button, verify_label=w.retry_button)
        node("unknown", "action.show_buttons", X + (col + 1) * DX, 640, text=w.unknown_text,
             buttons=[{"id": "retry", "type": "postback", "title": w.unknown_button, "url": None}])
        for source, h in entries:
            edge(source, "verify", h)
        for v, not_following in (("verify", "follow"), ("reverify", "follow_again")):
            edge(v, "resource", "following")
            edge(v, not_following, "not_following")
            edge(v, "unknown", "unknown")
        edge("follow", "reverify", "verify")
        edge("follow_again", "reverify", "verify")
        # A first check that failed has not shown a follow request yet, so retry the first check.
        edge("unknown", "verify", "btn:retry")
    else:
        for source, h in entries:
            edge(source, "resource", h)
    return {"nodes": nodes, "edges": edges}


_NO_FOLLOW = dict(require_follow=False, resource_text="Here you go! 🚀\n\nTap below to open it.")

TEMPLATES: list[dict[str, Any]] = [
    dict(id="comment_follow_link", name="Comment to Follow to Link", description="Reply to a comment, confirm the follow, then send the link.", wizard={}),
    dict(id="comment_to_dm", name="Comment to DM", description="Send a link by DM when someone comments a keyword. No follow check.",
         wizard=dict(_NO_FOLLOW, keywords=["INFO", "DETAILS"], opening_text="Hey! 👋 Thanks for your comment.\n\nTap below and I'll send you the details.", opening_button="SEND DETAILS", resource_button="OPEN LINK")),
    dict(id="free_ai_prompt", name="Free AI Prompt Delivery", description="Deliver an AI prompt after the follow is confirmed.", wizard={}),
    dict(id="free_pdf", name="Free PDF Delivery", description="Deliver a PDF after the follow is confirmed.",
         wizard=dict(keywords=["PDF", "GUIDE"], opening_text="Hey! 👋 Thanks for your interest.\n\nYour free PDF is ready.\n\nTap below to get it.", opening_button="GET PDF",
                     resource_text="Thank you for following! ❤️\n\nHere's your PDF.", resource_button="DOWNLOAD PDF")),
    dict(id="free_zip", name="Free ZIP Delivery", description="Deliver a ZIP download after the follow is confirmed.",
         wizard=dict(keywords=["ZIP", "FILES"], opening_text="Hey! 👋 Your files are packed and ready.\n\nTap below to get them.", opening_button="GET FILES",
                     resource_text="Thank you for following! ❤️\n\nHere are your files.", resource_button="DOWNLOAD ZIP")),
    dict(id="dm_keyword", name="Instagram DM Keyword Response", description="Answer a keyword sent by DM.",
         wizard=dict(_NO_FOLLOW, trigger="dm", keywords=["PRICE", "INFO"], resource_button="OPEN LINK")),
    dict(id="story_reply", name="Story Reply Automation", description="Answer replies to your stories.",
         wizard=dict(_NO_FOLLOW, trigger="story", match="any", keywords=[], resource_text="Thanks for replying to my story! ❤️\n\nHere's something for you.", resource_button="OPEN LINK")),
    dict(id="lead_collection", name="Lead Collection with consent", description="Ask permission, save an email address, then send the link.",
         wizard=dict(_NO_FOLLOW, collect_lead=True, keywords=["JOIN", "GUIDE"], opening_text="Hey! 👋 Thanks for your interest.\n\nTap below to get your free guide.", opening_button="GET GUIDE")),
    dict(id="youtube_link", name="YouTube Video Link Delivery", description="Send a YouTube link when someone comments.",
         wizard=dict(_NO_FOLLOW, keywords=["VIDEO", "YOUTUBE"], opening_text="Hey! 👋 The full video is ready.\n\nTap below for the link.", opening_button="GET VIDEO",
                     resource_text="Here's the full video. Enjoy! 🎬", resource_button="WATCH NOW")),
    dict(id="free_resource", name="Free Resource Distribution", description="Hand out any free resource after the follow is confirmed.",
         wizard=dict(keywords=["FREE", "RESOURCE"], opening_text="Hey! 👋 Your free resource is ready.\n\nTap below to get it.", opening_button="GET IT FREE",
                     resource_text="Thank you for following! ❤️\n\nHere's your free resource.", resource_button="OPEN RESOURCE")),
]


def template_wizard(template_id: str) -> Wizard | None:
    found = next((t for t in TEMPLATES if t["id"] == template_id), None)
    return Wizard(**found["wizard"]) if found else None
