"""Matching, graph validation, policy, retries and edge cases of the workflow engine."""
import threading
from datetime import timedelta

import pytest
from sqlalchemy import func, select

from app.core import settings_store
from app.engine import nodes as N
from app.engine.matching import match_keywords
from app.engine.templates import TEMPLATES, Wizard, build_graph
from app.jobs import queue
from app.jobs.worker import Worker, run_one
from app.meta.mock import SimulatedCrash
from app.models import (
    AnalyticsEvent, AutomationExecution, Automation, Comment, Contact, ContactTag, DeadLetterJob, InstagramAccount, Job, JobRetry, OptOut, OutboxMessage, SimCall,
)
from app.services import simulation as S
from helpers import FOLLOWER, REEL_1, STRANGER, THIRD

LINK = "https://drive.google.com/file/d/abc/view"


@pytest.mark.parametrize("text,keywords,mode,expected", [
    ("Prompt", ["PROMPT"], "exact", "PROMPT"), ("prompt please", ["PROMPT"], "exact", None), ("send PROMPT!", ["prompt"], "whole_word", "prompt"),
    ("prompts", ["prompt"], "whole_word", None), ("prompts", ["prompt"], "contains", "prompt"), ("Link pls", ["link"], "starts_with", "link"),
    ("the link", ["link"], "starts_with", None), ("anything", [], "any", "*"), ("I want 🔥 now", ["🔥"], "whole_word", "🔥"), ("❤", ["❤️"], "exact", "❤️"),
    ("నాకు లింక్ పంపండి", ["లింక్"], "whole_word", "లింక్"), ("లింకులు", ["లింకు"], "whole_word", None), ("ＰＲＯＭＰＴ", ["prompt"], "exact", "prompt"),
    ("said nothing", ["ai"], "whole_word", None), ("AI", ["PROMPT", "AI"], "whole_word", "AI"), ("  send   it ", ["send it"], "exact", "send it"),
])
def test_keyword_matching(text, keywords, mode, expected):
    assert match_keywords(text, keywords, mode) == expected


def test_excluded_keywords_win():
    assert match_keywords("no prompt spam", ["prompt"], "whole_word", ["spam"]) is None
    assert match_keywords("spam", [], "any", ["spam"]) is None


# ------------------------------------------------------------------ graph validation


def errors(graph, resources=None):
    return [i["message"] for i in N.validate_graph(N.normalize_graph(graph), resources) if i["level"] == "error"]


@pytest.mark.parametrize("template", TEMPLATES, ids=lambda t: t["id"])
def test_every_template_is_publishable(template):
    assert errors(build_graph(Wizard(**{**template["wizard"], "media_ids": ["1"], "resource_id": "x"}))) == []


def _g(nodes, edges):
    return {"nodes": [{"id": i, "type": t, "config": c} for i, t, c in nodes], "edges": [{"source": s, "sourceHandle": h, "target": t} for s, h, t in edges]}


COMMENT = ("t", "trigger.comment", {"match": "any", "media_scope": "all"})
PRIVATE = ("p", "action.private_reply", {"text": "hi"})


def test_validation_blocks_dm_before_interaction():
    assert any("before the person has replied" in e for e in errors(_g([COMMENT, ("m", "action.send_message", {"text": "hi"})], [("t", "out", "m")])))


def test_validation_blocks_uncontrolled_loop():
    g = _g([("t", "trigger.dm_keyword", {"keywords": ["a"]}), ("m", "action.send_message", {"text": "hi"}), ("a", "action.add_tag", {"tag": "x"})],
           [("t", "out", "m"), ("m", "out", "a"), ("a", "out", "m")])
    assert any("never waits" in e for e in errors(g))


def test_validation_blocks_gated_resource_on_unverified_path():
    g = _g([("t", "trigger.dm_keyword", {"keywords": ["a"]}), ("v", "action.verify_follower", {}), ("r", "action.send_resource", {"resource_id": "x", "text": "hi"})],
           [("t", "out", "v"), ("v", "following", "r"), ("v", "unknown", "r")])
    assert any("without the 'following' result" in e for e in errors(g))


@pytest.mark.parametrize("bad", [
    {"nodes": [{"id": "a", "type": "evil"}], "edges": []}, {"nodes": [{"id": "a b", "type": "action.end"}], "edges": []},
    {"nodes": [{"id": "a", "type": "action.end", "config": {"x": 1}}], "edges": []}, {"nodes": [], "edges": [{"source": "x", "target": "y"}]}, {"nodes": "no", "edges": []},
])
def test_malformed_graphs_are_rejected(bad):
    with pytest.raises((ValueError, TypeError)):
        N.normalize_graph(bad)


def test_every_catalogue_node_has_an_executor():
    import inspect

    from app.engine import runtime

    source = inspect.getsource(runtime)
    missing = [t for t in N.SPEC if not t.startswith("trigger.") and f'"{t}"' not in source]
    assert missing == []


# ------------------------------------------------------------------ engine behaviour


def test_gate_holds_even_when_the_graph_is_wired_wrong(sim):
    rid = str(sim.resource())
    aid = sim.automation(resource_id=rid)
    from app.models import WorkflowEdge

    with sim.ws.session() as db:  # tamper with a published version: 'not following' now leads to the resource
        for e in db.scalars(select(WorkflowEdge).where(WorkflowEdge.source == "verify", WorkflowEdge.source_handle == "not_following")):
            e.target = "resource"
    sim.comment(STRANGER)
    sim.tap(STRANGER, "GET PROMPT")
    assert sim.links(STRANGER) == [] and "withheld" in sim.run(STRANGER).status_reason
    assert aid


def test_typed_fallbacks_work(sim):
    sim.automation()
    sim.comment(STRANGER)
    sim.say(STRANGER, "get")
    assert "one step away" in sim.received(STRANGER)[-1]["text"]
    sim.follow(STRANGER)
    sim.say(STRANGER, "Done!")
    sim.wait(10)
    assert sim.links(STRANGER) == [LINK]


def test_unrelated_text_does_not_advance(sim):
    sim.automation()
    sim.comment(FOLLOWER)
    sim.say(FOLLOWER, "what is this?")
    assert len(sim.received(FOLLOWER)) == 1


def test_private_reply_falls_back_to_text_when_buttons_are_refused(sim):
    sim.automation()
    sim.fault("buttons_rejected")
    sim.comment(FOLLOWER)
    sent = sim.received(FOLLOWER)
    assert len(sent) == 1 and sent[0]["buttons"] == [] and 'Reply "GET"' in sent[0]["text"]
    sim.comment(STRANGER)
    assert sim.received(STRANGER)[0]["buttons"] == [], "the refusal is remembered"
    sim.say(FOLLOWER, "GET")
    assert sim.links(FOLLOWER) == [LINK]


def test_tap_before_public_reply_finishes_is_not_lost(sim):
    sim.automation()
    sim.comment(FOLLOWER, settle=False)
    run_one(sim.ws, "w")  # event
    run_one(sim.ws, "w")  # private reply accepted, public reply still queued
    sim.tap(FOLLOWER, "GET PROMPT", settle=False)
    S.settle(sim.ws)
    assert sim.links(FOLLOWER) == [LINK] and sim.public_replies() == 1


def test_public_reply_waits_for_the_private_reply(sim):
    sim.automation()
    sim.fault("api_timeout")
    sim.comment(FOLLOWER)
    assert sim.public_replies() == 0 and sim.received(FOLLOWER) == []
    sim.wait(60)
    assert sim.public_replies() == 1 and len(sim.received(FOLLOWER)) == 1


def test_priority_resolves_overlap(sim):
    sim.automation("Second", "https://example.com/second", priority=50)
    first = sim.automation("First", "https://example.com/first", priority=10)
    sim.comment(FOLLOWER)
    assert sim.run(FOLLOWER).automation_id == first
    with sim.ws.session() as db:
        assert db.scalar(select(func.count()).select_from(AutomationExecution)) == 1


def test_own_and_irrelevant_comments_are_ignored(sim):
    sim.automation()
    with sim.ws.session() as db:
        from app.models import SimProfile

        db.add(SimProfile(igsid=S.SIM_ACCOUNT_IG_ID, username="victorflow_demo", name="me"))
    sim.comment(S.SIM_ACCOUNT_IG_ID)
    sim.comment(FOLLOWER, "nice video")
    with sim.ws.session() as db:
        assert db.scalar(select(func.count()).select_from(AutomationExecution)) == 0
        assert db.scalars(select(Comment.outcome)).all() == ["no_match"]


def test_cooldown_limits_repeat_comments(sim):
    sim.automation(settings={"cooldown_minutes": 5})
    sim.comment(FOLLOWER)
    sim.comment(FOLLOWER)
    assert len(sim.received(FOLLOWER)) == 1
    sim.wait(301)
    sim.comment(FOLLOWER)
    assert len(sim.received(FOLLOWER)) == 2
    with sim.ws.session() as db:
        assert sorted(db.scalars(select(AutomationExecution.status))) == ["stopped", "waiting"]


def test_stop_opts_out_and_start_opts_in(sim):
    sim.automation()
    sim.comment(FOLLOWER)
    sim.say(FOLLOWER, "stop")
    assert sim.run(FOLLOWER).status == "stopped"
    before = len(sim.received(FOLLOWER))
    sim.comment(FOLLOWER)
    assert len(sim.received(FOLLOWER)) == before
    with sim.ws.session() as db:
        assert db.scalar(select(func.count()).select_from(OptOut)) == 1
    sim.say(FOLLOWER, "START")
    sim.comment(FOLLOWER)
    assert len(sim.received(FOLLOWER)) == before + 1


def test_emergency_stop_holds_messages_and_releases_them(sim):
    sim.automation()
    sim.comment(FOLLOWER)
    with sim.ws.session() as db:
        settings_store.save(db, {"emergency_stop": True})
    sim.tap(FOLLOWER, "GET PROMPT")
    assert sim.links(FOLLOWER) == []
    sim.comment(STRANGER)
    assert sim.received(STRANGER) == []
    with sim.ws.session() as db:
        settings_store.save(db, {"emergency_stop": False})
    sim.wait(61)
    assert sim.links(FOLLOWER) == [LINK]


@pytest.mark.parametrize("level", ["account", "automation", "contact"])
def test_pausing_holds_messages(sim, level):
    aid = sim.automation()
    sim.comment(FOLLOWER)
    sim.tap(FOLLOWER, "GET PROMPT", settle=False)
    run_one(sim.ws, "w")
    with sim.ws.session() as db:
        if level == "account":
            db.scalars(select(InstagramAccount)).one().paused = True
        elif level == "automation":
            db.get_one(Automation, aid).status = "paused"
        else:
            db.scalars(select(Contact)).one().automation_paused = True
    S.settle(sim.ws)
    assert sim.links(FOLLOWER) == []


def test_rate_limit_respects_retry_after(sim):
    sim.automation()
    sim.fault("rate_limit")
    sim.comment(FOLLOWER)
    assert sim.received(FOLLOWER) == []
    with sim.ws.session() as db:
        assert db.scalars(select(JobRetry.delay_seconds)).all() == [5]
    sim.wait(6)
    assert len(sim.received(FOLLOWER)) == 1


def test_uncertain_send_is_never_repeated_automatically(sim):
    sim.automation()
    sim.comment(FOLLOWER)
    sim.fault("ambiguous_send")
    sim.tap(FOLLOWER, "GET PROMPT")
    for _ in range(5):
        sim.wait(600)
    run = sim.run(FOLLOWER)
    assert sim.links(FOLLOWER) == [] and run.status == "review"
    with sim.ws.session() as db:
        item = db.scalars(select(OutboxMessage).where(OutboxMessage.purpose == "resource")).one()
        assert item.status == "ambiguous" and item.attempts == 1


def test_echo_settles_an_uncertain_send(sim):
    from app.services.ingest import ingest_payload

    sim.automation()
    sim.comment(FOLLOWER)
    sim.fault("ambiguous_send")
    sim.tap(FOLLOWER, "GET PROMPT")
    ts = int(sim.now().timestamp() * 1000)
    ingest_payload(sim.ws, {"object": "instagram", "entry": [{"id": S.SIM_ACCOUNT_IG_ID, "time": ts, "messaging": [
        {"sender": {"id": S.SIM_ACCOUNT_IG_ID}, "recipient": {"id": FOLLOWER}, "timestamp": ts, "message": {"mid": "real-mid", "is_echo": True}}]}]})
    S.settle(sim.ws)
    run = sim.run(FOLLOWER)
    assert run.status == "completed" and run.resource_sent_at


def test_crash_during_send_is_reviewed_not_repeated(sim):
    sim.automation()
    sim.comment(FOLLOWER)
    sim.tap(FOLLOWER, "GET PROMPT", settle=False)
    run_one(sim.ws, "w")
    run_one(sim.ws, "w")
    sim.fault("crash")
    with pytest.raises(SimulatedCrash):
        run_one(sim.ws, "dies")
    S.restart_server(sim.ws)
    assert sim.run(FOLLOWER).status == "review" and sim.links(FOLLOWER) == []


def test_expired_token_marks_account_and_dead_letters(sim):
    sim.automation()
    sim.fault("expired_token", None)
    sim.comment(FOLLOWER)
    with sim.ws.session() as db:
        assert db.scalars(select(InstagramAccount)).one().status == "needs_reconnect"
        assert db.scalars(select(DeadLetterJob)).one().kind == "send_outbox"


def test_failed_resource_delivery_retries_then_succeeds(sim):
    sim.automation()
    sim.comment(FOLLOWER)
    sim.fault("resource_send_failure")
    sim.tap(FOLLOWER, "GET PROMPT")
    assert sim.links(FOLLOWER) == []
    sim.wait(30)
    assert sim.links(FOLLOWER) == [LINK]


def test_repeated_failures_reach_the_dead_letter_queue(sim):
    sim.automation()
    sim.fault("api_timeout", None)
    sim.comment(FOLLOWER)
    for _ in range(10):
        sim.wait(1000)
    with sim.ws.session() as db:
        assert db.scalars(select(DeadLetterJob)).one().kind == "send_outbox"
        assert db.scalar(select(func.count()).select_from(JobRetry)) == 7


def test_verify_attempt_limit(sim):
    sim.automation(max_verify_attempts=2)
    sim.comment(STRANGER)
    sim.tap(STRANGER, "GET PROMPT")
    sim.tap(STRANGER, "I HAVE FOLLOWED ✅")
    for _ in range(4):
        sim.wait(10)
    sim.tap(STRANGER, "VERIFY AGAIN")
    sim.wait(10)
    assert sim.run(STRANGER).status == "stopped" and "maximum" in sim.run(STRANGER).status_reason


def test_running_conversation_keeps_its_version(sim):
    from app.api.automations import publish_automation

    aid = sim.automation()
    sim.comment(FOLLOWER)
    other = sim.resource("https://example.com/new")
    with sim.ws.session() as db:
        a = db.get_one(Automation, aid)
        a.draft_graph = N.normalize_graph(build_graph(Wizard(media_ids=[REEL_1], resource_id=str(other))))
        publish_automation(db, a)
    sim.tap(FOLLOWER, "GET PROMPT")
    assert sim.links(FOLLOWER) == [LINK]
    sim.follow(STRANGER)
    sim.comment(STRANGER)
    sim.tap(STRANGER, "GET PROMPT")
    assert sim.links(STRANGER) == ["https://example.com/new"]


def test_lead_collection_with_consent(sim):
    t = next(t for t in TEMPLATES if t["id"] == "lead_collection")
    sim.automation(**{**t["wizard"], "keywords": ["JOIN"]})
    sim.comment(FOLLOWER, "join")
    sim.tap(FOLLOWER, "GET GUIDE")
    sim.tap(FOLLOWER, "YES, I AGREE")
    sim.say(FOLLOWER, "maya@example.com")
    with sim.ws.session() as db:
        c = db.scalars(select(Contact)).one()
        assert c.fields == {"email": "maya@example.com"} and db.scalars(select(ContactTag.tag)).all() == ["lead-consented"]
    assert sim.links(FOLLOWER) == [LINK]


def test_dm_keyword_and_story_reply(sim):
    sim.automation("DM", "https://example.com/dm", trigger="dm", keywords=["PRICE"], require_follow=False)
    sim.automation("Story", "https://example.com/story", trigger="story", match="any", keywords=[], require_follow=False)
    sim.say(FOLLOWER, "price?")
    assert sim.links(FOLLOWER) == ["https://example.com/dm"]
    sim.say(STRANGER, "love this", story=True)
    assert sim.links(STRANGER) == ["https://example.com/story"]
    sim.say(THIRD, "hello")
    assert sim.received(THIRD) == []


def test_conditions_tags_and_variables(sim):
    g = _g([("t", "trigger.dm_keyword", {"keywords": ["hi"]}), ("c", "condition.has_tag", {"tag": "vip"}), ("a", "action.add_tag", {"tag": "vip"}),
            ("m1", "action.send_message", {"text": "Welcome {{username}} ({{keyword}})"}), ("m2", "action.send_message", {"text": "Welcome back"}), ("x", "action.remove_tag", {"tag": "vip"})],
           [("t", "out", "c"), ("c", "false", "a"), ("a", "out", "m1"), ("c", "true", "m2"), ("m2", "out", "x")])
    with sim.ws.session() as db:
        from app.services.ingest import upsert_contact

        upsert_contact(db, sim.account_id, FOLLOWER, "maya.creates")
    sim.automation(graph=g)
    for _ in range(3):
        sim.say(FOLLOWER, "hi")
    assert [m["text"] for m in sim.received(FOLLOWER)] == ["Welcome maya.creates (hi)", "Welcome back", "Welcome maya.creates (hi)"]


def test_concurrent_workers_never_duplicate(sim):
    sim.automation()
    people = [S.add_person(sim.ws, f"p{i}", True) for i in range(6)]
    for p in people:
        sim.comment(p, settle=False)

    def work(name):
        for _ in range(60):
            if not run_one(sim.ws, name):
                break

    def everyone():
        threads = [threading.Thread(target=work, args=(f"w{i}",)) for i in range(4)]
        [t.start() for t in threads]
        [t.join() for t in threads]
        S.settle(sim.ws)

    everyone()
    for p in people:
        assert len(sim.received(p)) == 1
        sim.tap(p, "GET PROMPT", settle=False)
        sim.tap(p, "GET PROMPT", settle=False)
    everyone()
    assert all(sim.links(p) == [LINK] for p in people)
    with sim.ws.session() as db:
        assert db.scalar(select(func.count()).select_from(SimCall).where(SimCall.op == "private_reply")) == 6
        assert db.scalar(select(func.count()).select_from(AnalyticsEvent).where(AnalyticsEvent.kind == "resource_sent")) == 6


def test_queue_leases_are_exclusive_and_recoverable(sim):
    with sim.ws.session() as db:
        assert queue.enqueue(db, "cleanup", {}, dedupe_key="k")
        assert queue.enqueue(db, "cleanup", {}, dedupe_key="k") is None
    with sim.ws.session() as one, sim.ws.session() as two:
        assert queue.claim(one, "a") and queue.claim(two, "b") is None
    with sim.ws.session() as db:
        job = db.scalars(select(Job)).one()
        assert job.status == "running" and queue.recover_expired(db) == 0
        job.locked_until -= timedelta(minutes=5)
        db.flush()
        assert queue.recover_expired(db) == 1


def test_backoff_grows_and_is_capped():
    assert all(1 <= queue.backoff(1) <= 4 for _ in range(50))
    assert all(450 <= queue.backoff(20) <= 900 for _ in range(50))


def test_worker_threads_process_and_stop(sim):
    import time

    sim.automation()
    sim.comment(FOLLOWER, settle=False)
    worker = Worker("test", threads=1)
    worker.start()
    for _ in range(80):
        if sim.received(FOLLOWER):
            break
        time.sleep(0.1)
    worker.stop()
    assert len(sim.received(FOLLOWER)) == 1
    assert not any(t.is_alive() for t in worker.threads)


def test_schedule_limits_new_conversations_only(sim):
    from datetime import timedelta

    from app.models import Automation

    aid, start = sim.automation(), sim.now() + timedelta(hours=1)
    with sim.ws.session() as db:
        a = db.get_one(Automation, aid)
        a.starts_at, a.ends_at = start, start + timedelta(hours=1)
    sim.comment(FOLLOWER)
    assert sim.received(FOLLOWER) == [], "not started yet"
    sim.wait(3700)
    sim.comment(FOLLOWER)
    assert len(sim.received(FOLLOWER)) == 1
    sim.wait(3600)
    sim.comment(STRANGER)
    assert sim.received(STRANGER) == [], "ended"
    sim.tap(FOLLOWER, "GET PROMPT")
    assert len(sim.links(FOLLOWER)) == 1, "an open conversation can finish"
