"""The ten mandatory acceptance tests."""
import pytest
from sqlalchemy import func, select

from app.meta.mock import SimulatedCrash
from app.jobs.worker import run_one
from app.models import FollowerVerification, Job, OutboxMessage, ResourceDelivery, WebhookEvent
from app.services import simulation as S
from helpers import FOLLOWER, REEL_1, REEL_2, STRANGER, THIRD

LINK = "https://drive.google.com/file/d/abc/view"


def test_01_existing_follower_gets_the_link(sim):
    sim.automation()
    sim.comment(FOLLOWER, "PROMPT please")
    assert [m["op"] for m in sim.received(FOLLOWER)] == ["private_reply"]
    assert sim.public_replies() == 1
    sim.tap(FOLLOWER, "GET PROMPT")
    assert sim.links(FOLLOWER) == [LINK]
    assert not any("one step away" in m["text"] for m in sim.received(FOLLOWER)), "followers must not be asked to follow"
    run = sim.run(FOLLOWER)
    assert run.status == "completed" and run.follow_status == "FOLLOWING" and run.resource_sent_at
    with sim.ws.session() as db:
        d = db.scalars(select(ResourceDelivery)).one()
        assert d.status == "sent" and d.ig_message_id and d.sent_at and d.automation_id and d.ig_media_id == REEL_1
        assert d.follow_status == "FOLLOWING" and d.follow_verified_at


def test_02_non_follower_gets_a_follow_request(sim):
    sim.automation()
    sim.comment(STRANGER)
    sim.tap(STRANGER, "GET PROMPT")
    last = sim.received(STRANGER)[-1]
    assert "one step away" in last["text"]
    assert [b["title"] for b in last["buttons"]] == ["FOLLOW NOW", "I HAVE FOLLOWED ✅"]
    assert last["buttons"][0]["url"] == "https://www.instagram.com/victorflow_demo/"
    assert sim.links(STRANGER) == []


def test_03_false_claim_does_not_release_the_link(sim):
    sim.automation()
    sim.comment(STRANGER)
    sim.tap(STRANGER, "GET PROMPT")
    sim.tap(STRANGER, "I HAVE FOLLOWED ✅")
    for _ in range(4):
        sim.wait(10)
    last = sim.received(STRANGER)[-1]
    assert "not following yet" in last["text"] and [b["title"] for b in last["buttons"]] == ["FOLLOW NOW", "VERIFY AGAIN"]
    sim.say(STRANGER, "DONE")
    for _ in range(4):
        sim.wait(10)
    assert sim.links(STRANGER) == []


def test_04_real_follow_then_verify_again_sends_once(sim):
    sim.automation()
    sim.comment(STRANGER)
    sim.tap(STRANGER, "GET PROMPT")
    sim.tap(STRANGER, "I HAVE FOLLOWED ✅")
    for _ in range(4):
        sim.wait(10)
    sim.follow(STRANGER)
    sim.tap(STRANGER, "VERIFY AGAIN")
    sim.wait(10)
    assert sim.links(STRANGER) == [LINK]
    sim.tap(STRANGER, "VERIFY AGAIN")
    sim.tap(STRANGER, "GET PROMPT")
    sim.wait(60)
    assert sim.links(STRANGER) == [LINK], "later taps must not send the resource again"
    with sim.ws.session() as db:
        results = db.scalars(select(FollowerVerification.result).order_by(FollowerVerification.checked_at)).all()
    assert results[0] == "NOT_FOLLOWING" and results[-1] == "FOLLOWING"


def test_05_verification_failure_never_sends_the_resource(sim):
    sim.automation()
    sim.comment(FOLLOWER)  # really a follower, but Instagram cannot confirm it
    sim.fault("follow_unavailable", None)
    sim.tap(FOLLOWER, "GET PROMPT")
    for _ in range(5):
        sim.wait(10)
    assert sim.links(FOLLOWER) == []
    last = sim.received(FOLLOWER)[-1]
    assert "unable to verify" in last["text"] and last["buttons"][0]["title"] == "TRY AGAIN"
    assert sim.run(FOLLOWER).follow_status == "UNKNOWN"
    sim.fault("none")
    sim.tap(FOLLOWER, "TRY AGAIN")
    sim.wait(10)
    assert sim.links(FOLLOWER) == [LINK]


def test_06_repeated_webhooks_send_nothing_twice(sim):
    sim.automation()
    for _ in range(4):
        sim.comment(FOLLOWER, comment_id="180000000000001")
    assert len(sim.received(FOLLOWER)) == 1 and sim.public_replies() == 1
    for _ in range(4):
        sim.tap(FOLLOWER, "GET PROMPT", mid="same-delivery")
    S.replay_last_webhook(sim.ws, 5)
    S.settle(sim.ws)
    assert sim.links(FOLLOWER) == [LINK]
    with sim.ws.session() as db:
        assert db.scalar(select(func.sum(WebhookEvent.duplicates))) >= 5
        assert db.scalar(select(func.count()).select_from(OutboxMessage)) == 3


def test_07_restart_during_verification_resumes(sim):
    sim.automation()
    sim.comment(FOLLOWER)
    sim.fault("crash")
    sim.tap(FOLLOWER, "GET PROMPT", settle=False)
    with pytest.raises(SimulatedCrash):
        while run_one(sim.ws, "worker-that-dies"):
            pass
    with sim.ws.session() as db:
        stuck = db.scalars(select(Job).where(Job.status == "running")).one()
        assert stuck.kind == "verify_follower"
    assert sim.links(FOLLOWER) == []
    from app.db import reset_engine

    reset_engine()  # a new process has new connections and no memory of the old one
    sim.__init__()
    assert S.restart_server(sim.ws) == 1
    assert sim.links(FOLLOWER) == [LINK]
    assert sim.run(FOLLOWER).status == "completed"


def test_08_no_follow_up_without_interaction(sim):
    sim.automation()
    sim.comment(STRANGER)
    for _ in range(10):
        sim.wait(86400)
    assert len(sim.received(STRANGER)) == 1
    assert sim.run(STRANGER).status == "stopped"


def test_09_closed_window_blocks_the_message(sim):
    from app.engine.templates import Wizard, build_graph

    graph = build_graph(Wizard(media_ids=[REEL_1], resource_id=str(sim.resource()), require_follow=False))
    graph["nodes"].append({"id": "slow", "type": "action.delay", "position": {"x": 0, "y": 0}, "config": {"seconds": 82800}})
    graph["nodes"].append({"id": "slow2", "type": "action.delay", "position": {"x": 0, "y": 0}, "config": {"seconds": 7200}})
    edge = next(e for e in graph["edges"] if e["target"] == "resource")
    edge["target"] = "slow"
    graph["edges"] += [{"source": "slow", "sourceHandle": "out", "target": "slow2"}, {"source": "slow2", "sourceHandle": "out", "target": "resource"}]
    sim.automation(graph=graph)
    sim.comment(FOLLOWER)
    sim.tap(FOLLOWER, "GET PROMPT")
    sim.wait(82801)
    sim.wait(7201)
    assert sim.links(FOLLOWER) == []
    run = sim.run(FOLLOWER)
    assert run.status == "stopped" and "24-hour" in run.status_reason
    with sim.ws.session() as db:
        item = db.scalars(select(OutboxMessage).where(OutboxMessage.purpose == "resource")).one()
        assert item.status == "blocked" and item.error_code == "window_closed" and item.attempts == 0


def test_10_simultaneous_campaigns_deliver_their_own_resource(sim):
    a = sim.automation("Prompts", "https://example.com/prompts", keywords=["PROMPT"])
    b = sim.automation("Editing", "https://example.com/editing", keywords=["AI"], media_ids=[REEL_2])
    sim.follow(STRANGER)
    sim.follow(THIRD)
    sim.comment(FOLLOWER, "PROMPT", REEL_1, settle=False)
    sim.comment(STRANGER, "ai", REEL_2, settle=False)
    sim.comment(THIRD, "PROMPT", REEL_1, settle=False)
    sim.comment(THIRD, "AI", REEL_2, settle=False)
    S.settle(sim.ws)
    sim.tap(STRANGER, "GET PROMPT")
    sim.tap(FOLLOWER, "GET PROMPT")
    assert sim.links(FOLLOWER) == ["https://example.com/prompts"]
    assert sim.links(STRANGER) == ["https://example.com/editing"]
    # One person inside both campaigns: each button continues its own conversation.
    first, second = [m["buttons"][0]["payload"] for m in sim.received(THIRD)]
    S.tap(sim.ws, THIRD, "GET PROMPT", second)
    S.settle(sim.ws)
    assert sim.links(THIRD) == ["https://example.com/editing"]
    S.tap(sim.ws, THIRD, "GET PROMPT", first)
    S.settle(sim.ws)
    assert sorted(sim.links(THIRD)) == ["https://example.com/editing", "https://example.com/prompts"]
    assert a != b
