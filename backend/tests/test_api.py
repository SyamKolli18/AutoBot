"""Dashboard API behaviour."""
import pytest

from app.engine.templates import TEMPLATES
from app.services import simulation as S
from helpers import FOLLOWER, REEL_1, STRANGER, Sim

H = {"x-vf-env": "sim"}


@pytest.fixture
def api(client):
    sim = Sim()
    client.headers["x-vf-env"] = "sim"
    client.sim = sim
    return client


def make(api, **wizard):
    r = api.post("/api/resources", json={"name": "Pack", "url": "https://example.com/pack"}).json()
    account = api.get("/api/accounts").json()["items"][0]["id"]
    body = {"account_id": account, "name": "Mine", "wizard": {"media_ids": [REEL_1], "resource_id": r["id"], **wizard}}
    return api.post("/api/automations", json=body).json(), r


def test_wizard_to_published_and_delivered(api):
    a, r = make(api)
    assert a["status"] == "draft" and a["trigger"]["keywords"] == ["PROMPT", "AI", "SEND", "LINK"]
    p = api.post(f"/api/automations/{a['id']}/publish", json={}).json()
    assert p["status"] == "active" and p["version_number"] == 1
    api.sim.comment(FOLLOWER)
    api.sim.tap(FOLLOWER, "GET PROMPT")
    s = api.get("/api/analytics/summary?range=today").json()
    assert {k: s["counts"][k] for k in ("comment", "keyword_match", "opening_dm", "interaction", "follower_verified", "resource_sent", "follower_converted")} == {
        "comment": 1, "keyword_match": 1, "opening_dm": 1, "interaction": 1, "follower_verified": 1, "resource_sent": 1, "follower_converted": 0}
    assert s["rates"]["conversion"] == 100 and s["automations"] == {"total": 1, "active": 1}
    for bucket in ("day", "week", "month"):
        points = api.get(f"/api/analytics/series?range=30d&bucket={bucket}").json()["points"]
        assert sum(x["resource_sent"] for x in points) == 1
    top = api.get("/api/analytics/top?range=7d").json()
    assert top["keywords"][0] == {"keyword": "PROMPT", "matches": 1, "resources": 1} and top["media"][0]["ig_media_id"] == REEL_1
    assert api.get("/api/resources").json()["items"][0]["deliveries"] == 1
    assert api.delete(f"/api/resources/{r['id']}").status_code == 409
    api.headers["x-vf-env"] = "live"
    assert api.get("/api/analytics/summary?range=today").json()["counts"]["comment"] == 0, "live numbers never include simulation"


def test_versions_revision_conflicts_and_restore(api):
    a, _ = make(api)
    api.post(f"/api/automations/{a['id']}/publish", json={"note": "first"})
    cur = api.get(f"/api/automations/{a['id']}").json()
    assert cur["has_unpublished_changes"] is False
    g = cur["graph"]
    g["nodes"][1]["config"]["text"] = "Changed"
    r = api.patch(f"/api/automations/{a['id']}", json={"revision": cur["revision"], "graph": g}).json()
    assert r["has_wizard"] is False
    assert api.patch(f"/api/automations/{a['id']}", json={"revision": cur["revision"], "name": "stale"}).status_code == 409
    assert api.get(f"/api/automations/{a['id']}").json()["has_unpublished_changes"] is True
    api.post(f"/api/automations/{a['id']}/publish", json={})
    v = api.get(f"/api/automations/{a['id']}/versions").json()["items"]
    assert [x["number"] for x in v] == [2, 1] and v[0]["live"]
    back = api.post(f"/api/automations/{a['id']}/versions/{v[1]['id']}/restore").json()
    assert back["graph"]["nodes"][1]["config"]["text"] != "Changed" and back["issues"] == []


def test_invalid_automation_cannot_be_published(api):
    a, _ = make(api, media_ids=[], resource_id="")
    r = api.post(f"/api/automations/{a['id']}/publish", json={})
    assert r.status_code == 422 and {i["message"] for i in r.json()["error"]["details"] if i["level"] == "error"} == {"Select at least one Reel or post.", "Choose the resource to send."}


def test_export_import_duplicate_pause_delete(api):
    a, _ = make(api)
    data = api.get(f"/api/automations/{a['id']}/export").json()
    b = api.post("/api/automations/import", json={"account_id": a["account_id"], "data": data}).json()
    assert b["graph"] == a["graph"] and b["status"] == "draft"
    assert api.post("/api/automations/import", json={"account_id": a["account_id"], "data": {"format": "x"}}).status_code == 422
    assert api.post(f"/api/automations/{a['id']}/duplicate").json()["name"] == "Mine (copy)"
    api.post(f"/api/automations/{a['id']}/publish", json={})
    api.sim.comment(FOLLOWER)
    assert api.post(f"/api/automations/{a['id']}/pause").json()["status"] == "paused"
    assert api.post(f"/api/automations/{a['id']}/resume").json()["status"] == "active"
    assert api.delete(f"/api/automations/{a['id']}").json()["stopped_conversations"] == 1
    assert api.get(f"/api/automations/{a['id']}").status_code == 404


def test_catalog_lists_ten_templates(api):
    c = api.get("/api/automation-catalog").json()
    assert len(c["templates"]) == len(TEMPLATES) == 10 and len(c["nodes"]) == 28


def test_live_draft_is_tested_in_simulation_only(client):
    from app.db import Workspace
    from app.models import InstagramAccount

    with Workspace("live").session() as db:
        db.add(InstagramAccount(ig_user_id="55", username="real", status="connected"))
    a, _ = make(client, media_scope="all", media_ids=[])
    out = client.post(f"/api/automations/{a['id']}/simulate").json()
    assert out["automation_id"] == a["id"] and out["media_id"] == REEL_1
    st = client.post("/api/sim/action", json={"type": "comment", "igsid": FOLLOWER, "media_id": out["media_id"], "text": "PROMPT"}).json()["state"]
    button = st["messages"][-1]["buttons"][0]
    st = client.post("/api/sim/action", json={"type": "tap", "igsid": FOLLOWER, "text": button["title"], "payload": button["payload"]}).json()["state"]
    assert st["messages"][-1]["buttons"][0]["url"] == "https://example.com/pack"
    assert client.get("/api/automations").json()["items"][0]["status"] == "draft"
    r = client.post(f"/api/automations/{a['id']}/publish", json={})
    assert r.status_code == 409 and r.json()["error"]["code"] == "follow_gate_acknowledgement"
    assert client.post(f"/api/automations/{a['id']}/publish", json={"acknowledge_follow_gate": True}).json()["status"] == "active"


def test_inbox_reply_respects_the_window(api):
    api.sim.say(FOLLOWER, "hello there")
    c = api.get("/api/conversations").json()["items"][0]
    assert c["unread_count"] == 1 and c["contact"]["window_open"]
    body = {"text": "Hi Maya!", "client_id": "client-0001"}
    url = f"/api/conversations/{c['id']}"
    assert api.post(f"{url}/reply", json=body).status_code == 200 and api.post(f"{url}/reply", json=body).status_code == 200
    S.settle(api.sim.ws)
    assert [m["text"] for m in api.sim.received(FOLLOWER)] == ["Hi Maya!"]
    api.post(f"{url}/read")
    api.sim.wait(90000)
    r = api.post(f"{url}/reply", json={"text": "late", "client_id": "client-0002"})
    assert r.status_code == 409 and r.json()["error"]["code"] == "window_closed"
    assert [m["direction"] for m in api.get(f"{url}/messages").json()["items"]] == ["in", "out"]


def test_contact_actions_and_erasure(api):
    a, _ = make(api)
    api.post(f"/api/automations/{a['id']}/publish", json={})
    api.sim.comment(STRANGER, comment_id="18000000000000077")
    api.sim.tap(STRANGER, "GET PROMPT")
    c = api.get("/api/contacts").json()["items"][0]
    act = lambda action, value="": api.post(f"/api/contacts/{c['id']}/action", json={"action": action, "value": value})  # noqa: E731
    assert act("add_tag", "vip").json()["tags"] == ["vip"]
    assert act("add_note", "met at event").json()["notes"][0]["body"] == "met at event"
    assert act("block").json()["blocked"] and api.sim.run(STRANGER).status == "stopped"
    assert not act("unblock").json()["blocked"]
    assert api.get("/api/contacts?tag=vip").json()["total"] == 1 and api.get("/api/contacts?status=NOT_FOLLOWING").json()["total"] == 1
    assert len(api.get(f"/api/contacts/{c['id']}/export").json()["messages"]) == 3
    api.sim.say(STRANGER, "STOP")
    assert act("opt_in").status_code == 409, "only the person can undo their own opt-out"
    assert api.delete(f"/api/contacts/{c['id']}").status_code == 200
    assert api.get("/api/contacts").json()["total"] == 0
    api.sim.comment(STRANGER, comment_id="18000000000000077")
    assert api.get("/api/activity/comments").json()["total"] == 0


def test_failed_and_unclear_messages_can_be_resolved(api):
    a, _ = make(api)
    api.post(f"/api/automations/{a['id']}/publish", json={})
    api.sim.fault("expired_token")
    api.sim.comment(FOLLOWER)
    health = api.get("/api/system/health").json()
    dead = health["dead_letters"][0]["id"]
    assert api.post(f"/api/system/dead-letters/{dead}/retry").status_code == 409, "the account still needs reconnecting"
    assert api.post("/api/sim/action", json={"type": "reconnect"}).status_code == 200
    assert api.post(f"/api/system/dead-letters/{dead}/retry").status_code == 200
    S.settle(api.sim.ws)
    assert len(api.sim.received(FOLLOWER)) == 1
    api.sim.fault("ambiguous_send")
    api.sim.tap(FOLLOWER, "GET PROMPT")
    unclear = api.get("/api/system/health").json()["unclear_messages"][0]["id"]
    assert api.get("/api/notifications").json()["unread"] >= 1
    assert api.post(f"/api/system/unclear-messages/{unclear}/resend").status_code == 200
    S.settle(api.sim.ws)
    assert api.sim.links(FOLLOWER) == ["https://example.com/pack"] and api.sim.run(FOLLOWER).status == "completed"


def test_resources_crud_and_validation(api):
    bad = api.post("/api/resources", json={"name": "x", "url": "http://example.com"})
    assert bad.status_code == 422 and "https" in bad.json()["error"]["message"]
    r = api.post("/api/resources", json={"name": "x", "url": "https://example.com/a"}).json()
    assert "url" not in r and r["url_host"] == "example.com"
    api.put(f"/api/resources/{r['id']}", json={"name": "y", "enabled": False})
    assert api.get(f"/api/resources/{r['id']}/url").json()["url"] == "https://example.com/a"
    d = api.post(f"/api/resources/{r['id']}/duplicate").json()
    assert d["name"] == "y (copy)" and api.delete(f"/api/resources/{r['id']}").status_code == 200


def test_media_filters(api):
    make(api)
    get = lambda q: api.get(f"/api/media?{q}").json()  # noqa: E731
    assert get("")["total"] == 3 and get("q=starter")["total"] == 1 and get("linked=yes")["total"] == 1 and get("linked=no")["total"] == 2 and get("kind=posts")["total"] == 0
    m = get("linked=yes")["items"][0]
    assert api.get(f"/api/media/{m['id']}/analytics").json()["automations"][0]["name"] == "Mine"


def test_settings_validation_and_emergency_stop(api):
    assert api.put("/api/settings", json={"comment_poll_seconds": 5}).status_code == 422
    assert api.put("/api/settings", json={"comment_poll_seconds": 90, "emergency_stop": True}).json()["emergency_stop"] is False
    assert api.post("/api/system/emergency-stop", json={"enabled": True}).json()["emergency_stop"]
    assert api.get("/api/notifications").json()["emergency_stop"] is True


def test_live_accounts_checklist_and_disconnect(client):
    from app.db import Workspace
    from app.models import InstagramAccount

    with Workspace("live").session() as db:
        db.add(InstagramAccount(ig_user_id="55", username="real", status="connected"))
    a = client.get("/api/accounts").json()["items"][0]
    keys = {c["key"] for c in a["checklist"]}
    assert {"connected", "professional", "token", "permissions", "webhook_verified", "webhook_subscribed", "comments", "messaging", "follower", "last_api", "last_webhook", "access_level"} <= keys
    assert client.delete(f"/api/accounts/{a['id']}").status_code == 200
    assert client.get("/api/accounts").json()["items"][0]["status"] == "disconnected"


@pytest.mark.parametrize("action", ["duplicate", "restart", "crowd", "reset"])
def test_simulator_actions(api, action):
    a, _ = make(api)
    api.post(f"/api/automations/{a['id']}/publish", json={})
    api.sim.comment(FOLLOWER)
    r = api.post("/api/sim/action", json={"type": action, "igsid": FOLLOWER, "media_id": REEL_1, "text": "PROMPT"})
    assert r.status_code == 200, r.text
    assert len(r.json()["state"]["messages"]) == (0 if action == "reset" else 1)


def test_manual_trigger_runs_in_the_simulator(api):
    graph = {"nodes": [{"id": "t", "type": "trigger.manual", "config": {}}, {"id": "m", "type": "action.send_message", "config": {"text": "Manual hello"}}, {"id": "e", "type": "action.end", "config": {}}],
             "edges": [{"source": "t", "sourceHandle": "out", "target": "m"}, {"source": "m", "sourceHandle": "out", "target": "e"}]}
    account = api.get("/api/accounts").json()["items"][0]["id"]
    a = api.post("/api/automations", json={"account_id": account, "name": "Manual", "graph": graph}).json()
    body = {"type": "manual", "igsid": FOLLOWER, "payload": a["id"]}
    assert api.post("/api/sim/action", json=body).status_code == 400
    assert api.post(f"/api/automations/{a['id']}/publish", json={}).status_code == 200
    state = api.post("/api/sim/action", json=body).json()["state"]
    assert state["manual"] == [{"id": a["id"], "name": "Manual"}]
    assert [m["text"] for m in state["messages"]] == ["Manual hello"] and state["executions"][0]["status"] == "completed"


def test_schedule_uses_the_owners_time_zone(api):
    a, _ = make(api)
    url = f"/api/automations/{a['id']}/schedule"
    out = api.put(url, json={"starts_at": "2031-01-01T09:00", "ends_at": "2031-01-02T09:00"}).json()
    assert out["starts_at"].startswith("2031-01-01T03:30:00") and out["schedule"] == "waiting"  # Asia/Kolkata is UTC+5:30
    assert api.put(url, json={"starts_at": "2031-01-02T09:00", "ends_at": "2031-01-01T09:00"}).json()["error"]["code"] == "schedule_order"
    assert api.put(url, json={"ends_at": "2020-01-01T09:00"}).json()["error"]["code"] == "schedule_past"
    assert api.get(f"/api/automations/{a['id']}").json()["ends_at"], "a refused change keeps the old schedule"
    assert api.put(url, json={}).json()["schedule"] is None
