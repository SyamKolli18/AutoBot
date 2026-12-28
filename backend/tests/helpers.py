"""Drives the simulator the way a person on Instagram would. Uses the production engine end to end."""
from __future__ import annotations

import uuid

from sqlalchemy import func, select

from app.api.automations import publish_automation
from app.core.crypto import encrypt
from app.db import Workspace, now
from app.engine import nodes as N
from app.engine.templates import Wizard, build_graph
from app.models import Automation, AutomationExecution, Contact, ConversationState, Resource, SimCall, SimProfile
from app.services import simulation as S

REEL_1, REEL_2 = S.REELS[0][0], S.REELS[1][0]
FOLLOWER, STRANGER, THIRD = "910001", "910002", "910003"


class Sim:
    def __init__(self):
        self.ws = Workspace("sim")
        with self.ws.session() as db:
            self.account_id = S.ensure_sim_account(db).id

    def resource(self, url="https://drive.google.com/file/d/abc/view", **kw) -> uuid.UUID:
        rid = uuid.uuid4()
        with self.ws.session() as db:
            db.add(Resource(id=rid, name="Prompt pack", url_enc=encrypt(url, "resource_url"), url_host="drive.google.com", **kw))
        return rid

    def automation(self, name="Free AI Prompt", url="https://drive.google.com/file/d/abc/view", graph=None, priority=100, settings=None, resource_id=None, **wizard):
        rid = resource_id or self.resource(url)
        graph = graph or build_graph(Wizard(**{"media_ids": [REEL_1], "resource_id": str(rid), **wizard}))
        graph = N.normalize_graph(graph)
        with self.ws.session() as db:
            errors = [i for i in N.validate_graph(graph, {str(r.id): r for r in db.scalars(select(Resource))}) if i["level"] == "error"]
            assert not errors, errors
            a = Automation(id=uuid.uuid4(), account_id=self.account_id, name=name, draft_graph=graph, settings=settings or {"cooldown_minutes": 0}, priority=priority)
            db.add(a)
            db.flush()
            db.refresh(a)
            publish_automation(db, a)
            return a.id

    def comment(self, person, text="PROMPT", reel=REEL_1, comment_id=None, settle=True):
        cid = S.comment(self.ws, person, reel, text, comment_id)
        if settle:
            S.settle(self.ws)
        return cid

    def say(self, person, text, **kw):
        S.message(self.ws, person, text, **kw)
        S.settle(self.ws)

    def tap(self, person, title, mid=None, settle=True):
        """Presses the newest button with this label."""
        button = next(b for m in reversed(self.received(person)) for b in m["buttons"] if b["title"] == title)
        S.tap(self.ws, person, title, button["payload"], mid)
        if settle:
            S.settle(self.ws)

    def follow(self, person, value=True):
        with self.ws.session() as db:
            db.get_one(SimProfile, person).follows = value

    def fault(self, name, remaining=1):
        S.set_fault(self.ws, name, remaining)

    def wait(self, seconds):
        """Moves the simulated clock and runs whatever became due."""
        S.advance_clock(self.ws, seconds)
        S.settle(self.ws)

    def received(self, person) -> list[dict]:
        """Messages the mock Instagram accepted for this person, oldest first."""
        out = []
        with self.ws.session() as db:
            from app.models import Comment

            mine = set(db.scalars(select(Comment.ig_comment_id).where(Comment.from_id == person)))
            for c in db.scalars(select(SimCall).where(SimCall.accepted, SimCall.op.in_(("message", "private_reply"))).order_by(SimCall.id)):
                if c.target == person or c.target in mine:
                    r = c.body["rendered"]
                    p = r["attachment"]["payload"] if "attachment" in r else {"text": r["text"], "buttons": []}
                    out.append({"op": c.op, "text": p["text"], "buttons": p["buttons"]})
        return out

    def links(self, person) -> list[str]:
        """Resource links this person received."""
        return [b["url"] for m in self.received(person) for b in m["buttons"] if b["type"] == "web_url" and "instagram.com" not in b["url"]]

    def public_replies(self) -> int:
        with self.ws.session() as db:
            return db.scalar(select(func.count()).select_from(SimCall).where(SimCall.op == "public_reply", SimCall.accepted))

    def run(self, person) -> AutomationExecution:
        with self.ws.session() as db:
            return db.scalars(select(AutomationExecution).join(Contact).where(Contact.igsid == person).order_by(AutomationExecution.created_at.desc(), AutomationExecution.id)).first()

    def state(self, person) -> ConversationState:
        with self.ws.session() as db:
            return db.get_one(ConversationState, self.run(person).id)

    def now(self):
        with self.ws.session() as db:
            return now(db)
