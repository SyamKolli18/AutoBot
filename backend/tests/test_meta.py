"""The live client against recorded shapes from Meta's documentation. A mock transport stands in for the network."""
import hashlib
import hmac
import json
from datetime import timedelta
from urllib.parse import parse_qs

import httpx
import pytest

from app.config import get_settings
from app.core.crypto import encrypt
from app.db import Workspace, now
from app.meta import client as meta
from app.meta.errors import ProviderError
from app.meta.factory import provider_for
from app.meta.provider import OutMessage, UserProfile
from app.meta.webhooks import normalize, verify_signature
from app.models import AccountPermission, Automation, Comment, EncryptedCredential, InstagramAccount, OutboxMessage
from app.services import maintenance


@pytest.fixture
def api(monkeypatch):
    """Collects requests and answers from a queue of (status, body[, headers]) or exceptions."""
    calls, answers = [], []

    def handle(request):
        calls.append(request)
        a = answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return httpx.Response(a[0], json=a[1], headers=a[2] if len(a) > 2 else {})

    monkeypatch.setattr(meta, "_client", httpx.Client(transport=httpx.MockTransport(handle)))
    return calls, answers


def ig():
    return meta.InstagramClient("TOKEN", "178")


def test_private_reply_request_shape(api):
    calls, answers = api
    answers.append((200, {"recipient_id": "526", "message_id": "mid1"}))
    r = ig().private_reply("c1", OutMessage("Hi", [{"type": "postback", "title": "GET", "payload": "P"}]))
    assert (r.message_id, r.recipient_id, r.used_buttons) == ("mid1", "526", True)
    q = calls[0]
    assert str(q.url) == "https://graph.instagram.com/v27.0/178/messages" and q.headers["authorization"] == "Bearer TOKEN"
    assert json.loads(q.content) == {"recipient": {"comment_id": "c1"}, "message": {"attachment": {"type": "template", "payload": {
        "template_type": "button", "text": "Hi", "buttons": [{"type": "postback", "title": "GET", "payload": "P"}]}}}}


def test_send_text_and_comment_reply(api):
    calls, answers = api
    answers += [(200, {"recipient_id": "1", "message_id": "m"}), (200, {"id": "c2"})]
    ig().send_message("1", OutMessage("hello"))
    assert json.loads(calls[0].content) == {"recipient": {"id": "1"}, "message": {"text": "hello"}}
    assert ig().reply_to_comment("c1", "Check your DM!").message_id == "c2"
    assert calls[1].url.path == "/v27.0/c1/replies" and json.loads(calls[1].content) == {"message": "Check your DM!"}


def test_follower_field_is_the_right_one(api):
    calls, answers = api
    answers += [(200, {"username": "a", "is_user_follow_business": False, "is_business_follow_user": True}), (200, {"username": "a", "is_business_follow_user": True}),
                (200, {"username": "a", "is_user_follow_business": True}), (200, {"username": "a", "is_user_follow_business": "true"})]
    assert [ig().get_user_profile("9").follow_status for _ in range(4)] == ["NOT_FOLLOWING", "UNKNOWN", "FOLLOWING", "UNKNOWN"]
    fields = calls[0].url.params["fields"]
    assert "is_user_follow_business" in fields and "is_business_follow_user" not in fields
    assert UserProfile().follow_status == "UNKNOWN"


@pytest.mark.parametrize("answer,kind", [
    ((400, {"error": {"code": 190, "message": "expired"}}), "auth"), ((403, {"error": {"code": 10, "message": "no permission"}}), "permission"),
    ((400, {"error": {"code": 10, "error_subcode": 2534022, "message": "x"}}), "window"), ((400, {"error": {"code": 613, "message": "limit"}}), "rate_limited"),
    ((429, {}), "rate_limited"), ((400, {"error": {"code": 368, "message": "blocked"}}), "restricted"), ((400, {"error": {"code": 100, "message": "bad template"}}), "unsupported"),
    ((400, {"error": {"code": 100, "message": "User consent is required to access user profile."}}), "consent"), ((500, {"error": {"code": 2, "message": "down"}}), "transient"),
    ((502, {}), "ambiguous"), ((200, {"recipient_id": "1"}), "ambiguous"), (httpx.ConnectError("x"), "transient"), (httpx.ReadTimeout("x"), "ambiguous"), (httpx.RemoteProtocolError("x"), "ambiguous"),
])
def test_write_errors_are_classified(api, answer, kind):
    api[1].append(answer)
    with pytest.raises(ProviderError) as e:
        ig().send_message("1", OutMessage("x"))
    assert e.value.kind == kind


def test_read_timeouts_are_safe_to_retry_and_retry_after_is_read(api):
    api[1].extend([httpx.ReadTimeout("x"), (429, {}, {"retry-after": "77"})])
    with pytest.raises(ProviderError) as e:
        ig().get_user_profile("1")
    assert e.value.kind == "transient"
    with pytest.raises(ProviderError) as e:
        ig().get_user_profile("1")
    assert e.value.retry_after == 77


def test_media_falls_back_when_extra_fields_are_refused(api):
    calls, answers = api
    answers += [(400, {"error": {"code": 100, "message": "nonexisting field (media_product_type)"}}),
                (200, {"data": [{"id": "1", "media_type": "VIDEO", "permalink": "https://www.instagram.com/reel/x/", "timestamp": "2026-12-01T10:00:00+0000"}]})]
    m = ig().list_media()[0]
    assert m.is_reel and m.caption is None and m.published_at.year == 2026
    assert "caption" not in calls[1].url.params["fields"]


def test_oauth_exchange(api):
    calls, answers = api
    answers += [(200, {"data": [{"access_token": "short", "user_id": "u", "permissions": "instagram_business_basic,instagram_business_manage_comments"}]}),
                (200, {"access_token": "long", "token_type": "bearer", "expires_in": 5183944})]
    g = meta.exchange_code("abc#_")
    form = parse_qs(calls[0].content.decode())
    assert form["code"] == ["abc"] and form["redirect_uri"] == [get_settings().oauth_redirect_uri]
    assert g["access_token"] == "long" and "instagram_business_manage_comments" in g["permissions"]


def test_signature_verification():
    body = b'{"a":1}'
    good = "sha256=" + hmac.new(b"s", body, hashlib.sha256).hexdigest()
    assert verify_signature(body, good, "s")
    assert not any([verify_signature(body + b" ", good, "s"), verify_signature(body, None, "s"), verify_signature(body, "sha256=", "s"),
                    verify_signature(body, good, ""), verify_signature(body, good[7:], "s"), verify_signature(body, "sha256=é", "s")])


def test_both_comment_payload_shapes_and_messaging():
    value = {"id": "c", "from": {"id": "9", "username": "u"}, "text": "hi", "media": {"id": "m"}}
    flat = normalize({"object": "instagram", "entry": [{"id": "1", "time": 5, "field": "comments", "value": value}]})
    wrapped = normalize({"object": "instagram", "entry": [{"id": "1", "time": 5, "changes": [{"field": "comments", "value": {**value, "comment_id": "c"}}]}]})
    assert flat[0].dedupe_key == wrapped[0].dedupe_key == "comment:c" and flat[0].data["media_id"] == "m"
    base = {"sender": {"id": "9"}, "recipient": {"id": "1"}, "timestamp": 5}
    kinds = [normalize({"object": "instagram", "entry": [{"id": "1", "messaging": [{**base, **e}]}]}) for e in (
        {"message": {"mid": "a", "text": "x", "quick_reply": {"payload": "P"}}}, {"message": {"mid": "b", "text": "x", "reply_to": {"story": {"id": "s"}}}},
        {"postback": {"mid": "c", "title": "T", "payload": "P"}}, {"read": {"mid": "a"}}, {"message": {"mid": "d", "is_echo": True}}, {"message": {"mid": "e", "is_deleted": True}})]
    assert [k[0].kind if k else None for k in kinds] == ["message", "message", "postback", "seen", "echo", None]
    assert kinds[0][0].data["payload"] == "P" and kinds[1][0].data["story"]
    assert normalize({"object": "page", "entry": [{}]}) == [] and normalize({}) == []


@pytest.fixture
def live():
    ws = Workspace("live")
    with ws.session() as db:
        a = InstagramAccount(ig_user_id="178", username="victor", status="connected")
        db.add(a)
        db.flush()
        at = now(db)
        db.add(EncryptedCredential(account_id=a.id, kind="access_token", secret_enc=encrypt("OLD", "access_token"), issued_at=at - timedelta(days=40), expires_at=at + timedelta(days=20)))
    return ws, a.id


def test_live_workspace_never_gets_the_mock(live):
    ws, account_id = live
    assert isinstance(provider_for(ws, account_id), meta.InstagramClient)
    from app.meta.mock import MockProvider

    with pytest.raises(RuntimeError):
        MockProvider(ws, account_id)


def test_token_refresh_and_expiry(api, live):
    ws, account_id = live
    api[1].append((200, {"access_token": "NEW", "expires_in": 5184000}))
    maintenance.refresh_tokens(ws, {})
    assert provider_for(ws, account_id)._headers["Authorization"] == "Bearer NEW"
    with ws.session() as db:
        for c in db.query(EncryptedCredential):
            c.issued_at, c.expires_at = now(db) - timedelta(days=59), now(db) + timedelta(days=1)
    api[1].append((400, {"error": {"code": 190, "message": "expired"}}))
    maintenance.refresh_tokens(ws, {})
    with ws.session() as db:
        assert db.get(InstagramAccount, account_id).status == "needs_reconnect"


def test_comment_polling_covers_missing_webhooks(api, live):
    """Standard Access has no comment webhooks, so the official comments endpoint feeds the same pipeline."""
    from app.api.automations import publish_automation
    from app.engine.nodes import normalize_graph
    from app.engine.templates import Wizard, build_graph
    from app.jobs.worker import drain

    ws, account_id = live
    with ws.session() as db:
        a = Automation(account_id=account_id, name="Live", settings={"cooldown_minutes": 0}, draft_graph=normalize_graph(build_graph(Wizard(media_ids=["m1"], resource_id="x"))))
        db.add(a)
        db.flush()
        db.refresh(a)
        publish_automation(db, a)
        at = now(db)
    page = {"data": [{"id": "c9", "text": "PROMPT", "timestamp": at.strftime("%Y-%m-%dT%H:%M:%S+0000"), "username": "fan", "from": {"id": "9", "username": "fan"}},
                     {"id": "c1", "text": "PROMPT", "timestamp": (at - timedelta(days=1)).strftime("%Y-%m-%dT%H:%M:%S+0000"), "username": "old", "from": {"id": "8"}}]}
    api[1].extend([(200, page), (200, page), (200, {"recipient_id": "9000", "message_id": "pm"}), (200, {"id": "reply"})])
    maintenance.poll_comments(ws, {})
    maintenance.poll_comments(ws, {})
    drain(ws)
    sends = [c for c in api[0] if c.method == "POST"]
    assert [c.url.path for c in sends] == ["/v27.0/178/messages", "/v27.0/c9/replies"]
    # A comment from just before the end of the schedule is still looked for, and an hour later nothing is asked anymore.
    count = len(api[0])
    for minutes, asked in ((5, 1), (90, 0)):
        with ws.session() as db:
            db.query(Automation).one().ends_at = now(db) - timedelta(minutes=minutes)
        api[1].append((200, page))
        maintenance.poll_comments(ws, {})
        assert len(api[0]) - count == asked
        count = len(api[0])
    with ws.session() as db:
        assert [c.ig_comment_id for c in db.query(Comment)] == ["c9"], "comments older than the automation are left alone"
        from app.models import Contact

        c = db.query(Contact).one()
        assert (c.igsid, c.alt_id) == ("9000", "9"), "the messaging ID replaces the commenter ID"
        assert {o.status for o in db.query(OutboxMessage)} == {"accepted"}


def test_missing_permission_blocks_before_the_request(api, live):
    from app.engine import policy

    ws, account_id = live
    with ws.session() as db:
        db.add(AccountPermission(account_id=account_id, permission="instagram_business_manage_messages", granted=False, checked_at=now(db)))
        item = OutboxMessage(idempotency_key="k", account_id=account_id, op="message", payload_enc=b"", created_at=now(db))
        db.add(item)
        db.flush()
        d = policy.check(db, item)
    assert d.action == "block" and "instagram_business_manage_messages" in d.reason and api[0] == []
