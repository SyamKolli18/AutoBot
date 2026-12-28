"""Authentication, sessions, encryption, webhook authenticity and access control."""
import base64
import hashlib
import hmac
import json
import os
import subprocess
import sys
import time
from pathlib import Path

import pyotp
import pytest
from sqlalchemy import func, select, text

from app.config import Settings, get_settings
from app.core import crypto
from app.core.logging import redact
from app.db import Workspace, core_session, get_engine
from app.models import InstagramAccount, OAuthState, Owner, OwnerSession, Resource, ResourceDelivery, TwoFactor, WebhookEvent
from app.services.urls import url_problem
from conftest import APP_SECRET, PASSWORD, SETUP_TOKEN
from helpers import FOLLOWER, REEL_1, Sim

SETUP = {"setup_token": SETUP_TOKEN, "email": "owner@example.com", "display_name": "O", "password": PASSWORD}


# ------------------------------------------------------------------ encryption


def test_encryption_round_trip_unique_nonce_and_binding():
    a, b = crypto.encrypt("సీక్రెట్ 🔑", "x"), crypto.encrypt("సీక్రెట్ 🔑", "x")
    assert a != b and crypto.decrypt(a, "x") == "సీక్రెట్ 🔑"
    for blob, purpose in ((a, "y"), (a[:-1] + bytes([a[-1] ^ 1]), "x"), (b"junk", "x")):
        with pytest.raises(crypto.DecryptionError):
            crypto.decrypt(blob, purpose)


def test_key_rotation(monkeypatch, sim):
    from app.services.rotate import rotate

    rid = sim.resource("https://example.com/secret")
    s = get_settings()
    import base64

    monkeypatch.setattr(s, "encryption_keys", s.encryption_keys + ",2:" + base64.b64encode(os.urandom(32)).decode())
    monkeypatch.setattr(s, "encryption_active_version", 2)
    counts = rotate()
    assert counts["sim.resources.url_enc"] == 1 and rotate()["sim.resources.url_enc"] == 0
    with sim.ws.session() as db:
        blob = db.get_one(Resource, rid).url_enc
    assert crypto.key_version(blob) == 2 and crypto.decrypt(blob, "resource_url") == "https://example.com/secret"


def test_production_refuses_weak_configuration():
    good = dict(app_env="production", public_base_url="https://x.example.com", secret_key="s" * 40, encryption_keys=get_settings().encryption_keys, setup_token="t" * 20)
    assert Settings(_env_file=None, **good).sqlalchemy_url
    for bad in ({"public_base_url": "http://x"}, {"secret_key": "short"}, {"setup_token": ""}, {"encryption_keys": ""}, {"encryption_keys": "1:YWJj"}):
        with pytest.raises(ValueError):
            Settings(_env_file=None, **{**good, **bad})


def test_nothing_sensitive_is_stored_in_plain_text(sim):
    sim.automation(url="https://example.com/very-secret-link")
    sim.comment(FOLLOWER, "PROMPT my-private-comment")
    sim.tap(FOLLOWER, "GET PROMPT")
    sim.say(FOLLOWER, "my-private-message")
    with get_engine().connect() as c:
        for table in ("resources", "comments", "messages", "outbox", "webhook_events", "automation_executions", "jobs", "analytics_events", "execution_steps"):
            dump = str(c.execute(text(f"select t::text from sim.{table} t")).all())
            for secret in ("very-secret-link", "my-private-comment", "my-private-message"):
                assert secret not in dump, f"{secret} is readable in {table}"
                assert secret.encode().hex() not in dump


def test_log_redaction():
    line = redact('GET /x?access_token=IGQVabc&code=ZZZ {"client_secret": "S3", "password":"pw"} Bearer IGAAabcdefghijklmnopqrstuvwxyz0123456789')
    assert not any(s in line for s in ("IGQVabc", "ZZZ", "S3", "pw\"", "abcdefghijklmnop"))


# ------------------------------------------------------------------ setup and sessions


def test_setup_needs_the_token_and_happens_once(anon):
    assert anon.get("/api/auth/status").json() == {"setup_required": True}
    assert anon.post("/api/auth/setup", json={**SETUP, "setup_token": "wrong"}).status_code == 403
    assert anon.post("/api/auth/setup", json={**SETUP, "password": "short"}).status_code == 422
    r = anon.post("/api/auth/setup", json=SETUP)
    assert r.status_code == 200 and "httponly" in r.headers["set-cookie"].lower() and "samesite=lax" in r.headers["set-cookie"].lower()
    assert anon.post("/api/auth/setup", json=SETUP).status_code == 409
    with core_session() as db:
        assert db.scalars(select(Owner)).one().password_hash.startswith("$argon2id$")
        token = db.scalars(select(OwnerSession)).one().token_hash
    assert anon.cookies["vf_session"] not in token


def test_every_dashboard_route_needs_a_session(anon):
    public = {"/healthz", "/readyz", "/privacy", "/data-deletion", "/api/webhooks/instagram", "/api/meta/deauthorize", "/api/meta/data-deletion", "/r/{token}", "/d/{env}/{delivery_id}",
              "/api/auth/status", "/api/auth/setup", "/api/auth/login", "/api/oauth/instagram/callback", "/{path:path}"}
    from app.api import accounts, auth, automations, insights, library, people, public as pub, simulator, system

    checked = 0
    for module in (pub, auth, accounts, automations, library, people, insights, system, simulator):
        for route in module.router.routes:
            if route.path in public:
                continue
            path = route.path
            for name in ("account_id", "automation_id", "version_id", "resource_id", "media_id", "contact_id", "conversation_id", "execution_id", "dead_id", "outbox_id", "session_id"):
                path = path.replace("{" + name + "}", "00000000-0000-0000-0000-000000000000")
            path = path.replace("{action}", "check" if "accounts" in path else "dismiss")
            for method in route.methods - {"HEAD"}:
                assert anon.request(method, path, json={"code": "x"}).status_code == 401, f"{method} {route.path}"
                checked += 1
    assert checked > 60


def test_csrf_and_origin_checks(client):
    token = client.headers.pop("x-csrf-token")
    assert client.post("/api/notifications/read").status_code == 403
    assert client.post("/api/notifications/read", headers={"x-csrf-token": "wrong"}).status_code == 403
    assert client.post("/api/notifications/read", headers={"x-csrf-token": token, "origin": "https://evil.example"}).status_code == 403
    assert client.post("/api/notifications/read", headers={"x-csrf-token": token, "origin": "http://testserver"}).status_code == 200


def test_login_logout_and_revocation(client):
    assert client.post("/api/auth/logout").status_code == 200
    assert client.get("/api/auth/me").status_code == 401
    assert client.post("/api/auth/login", json={"email": "OWNER@example.com", "password": PASSWORD}).json() == {"mfa_required": False}
    client.headers["x-csrf-token"] = client.get("/api/auth/me").json()["csrf_token"]
    cookie = client.cookies["vf_session"]
    assert client.post("/api/auth/logout-all").json()["revoked"] == 1
    client.cookies.set("vf_session", cookie)
    assert client.get("/api/auth/me").status_code == 401


def test_brute_force_is_throttled(client):
    codes = [client.post("/api/auth/login", json={"email": "owner@example.com", "password": f"wrong-{i}"}).status_code for i in range(7)]
    assert codes == [401] * 5 + [429] * 2
    assert client.post("/api/auth/login", json={"email": "owner@example.com", "password": PASSWORD}).status_code == 429


def test_two_factor_replay_and_recovery(client):
    secret = client.post("/api/auth/2fa/begin", json={"password": PASSWORD}).json()["secret"]
    totp = pyotp.TOTP(secret)
    codes = client.post("/api/auth/2fa/enable", json={"code": totp.now()}).json()["recovery_codes"]
    assert len(set(codes)) == 10
    client.post("/api/auth/logout")
    assert client.post("/api/auth/login", json={"email": "owner@example.com", "password": PASSWORD}).json() == {"mfa_required": True}
    client.headers["x-csrf-token"] = client.get("/api/auth/me").json()["csrf_token"]
    assert client.get("/api/accounts").status_code == 401, "a password alone opens nothing"
    assert client.post("/api/auth/mfa", json={"code": totp.now()}).status_code == 401, "a used code cannot be replayed"
    before = client.cookies["vf_session"]
    assert client.post("/api/auth/mfa", json={"code": codes[0].lower()}).status_code == 200
    assert client.cookies["vf_session"] != before and client.get("/api/accounts").status_code == 200
    me = client.get("/api/auth/me").json()
    assert me["two_factor_enabled"] and me["recovery_codes_left"] == 9
    with core_session() as db:
        db.scalars(select(TwoFactor)).one().last_counter = 0
    assert secret.encode() not in bytes(_raw("select secret_enc from core.two_factor"))


def _raw(sql):
    with get_engine().connect() as c:
        return c.execute(text(sql)).scalar()


def test_security_headers_and_errors(client):
    h = client.get("/healthz").headers
    assert "script-src 'self'" in h["content-security-policy"] and h["x-frame-options"] == "DENY" and h["x-content-type-options"] == "nosniff"
    r = client.get("/api/automations/not-a-uuid")
    assert r.status_code == 422 and "Traceback" not in r.text
    assert client.get("/api/nope").status_code == 404
    assert client.post("/api/auth/login", content=b"x" * (3 * 1024 * 1024)).status_code == 413
    assert client.get("/../../backend/app/config.py").status_code in (404, 503, 200) and "encryption_keys" not in client.get("/..%2f..%2fbackend/app/config.py").text


# ------------------------------------------------------------------ webhooks and OAuth


def _signed(payload):
    raw = json.dumps(payload).encode()
    return raw, {"x-hub-signature-256": "sha256=" + hmac.new(APP_SECRET.encode(), raw, hashlib.sha256).hexdigest(), "content-type": "application/json"}


def test_webhook_verification_and_signature(anon):
    q = {"hub.mode": "subscribe", "hub.challenge": "12345", "hub.verify_token": "verify-me"}
    assert anon.get("/api/webhooks/instagram", params=q).text == "12345"
    assert anon.get("/api/webhooks/instagram", params={**q, "hub.verify_token": "no"}).status_code == 403
    raw, headers = _signed({"object": "instagram", "entry": [{"id": "1", "time": 1, "field": "comments", "value": {"id": "c", "text": "hi", "from": {"id": "2"}, "media": {"id": "m"}}}]})
    assert anon.post("/api/webhooks/instagram", content=raw + b" ", headers=headers).status_code == 403
    assert anon.post("/api/webhooks/instagram", content=raw).status_code == 403
    for _ in range(3):
        assert anon.post("/api/webhooks/instagram", content=raw, headers=headers).status_code == 200
    with Workspace("live").session() as db:
        assert db.scalars(select(WebhookEvent)).one().duplicates == 2
    with Workspace("sim").session() as db:
        assert db.scalar(select(func.count()).select_from(WebhookEvent)) == 0


def test_oauth_state_is_single_use_and_bound(client, monkeypatch):
    from app.api import accounts

    url = client.post("/api/oauth/instagram/start").json()["url"]
    state = url.split("state=")[1].split("&")[0]
    assert "instagram_business_manage_messages" in url and state not in str(_raw("select state_hash from live.oauth_states"))
    calls = []
    monkeypatch.setattr(accounts.meta, "exchange_code", lambda code: calls.append(code) or (_ for _ in ()).throw(accounts.ProviderError("auth", "x")))
    go = lambda s: client.get("/api/oauth/instagram/callback", params={"state": s, "code": "c"}, follow_redirects=False).headers["location"]  # noqa: E731
    assert "connect_error" in go("forged") and calls == []
    go(state)
    go(state)
    assert calls == ["c"], "a state works once"
    client.post("/api/oauth/instagram/start")
    with Workspace("live").session() as db:
        for s in db.scalars(select(OAuthState)):
            assert s.session_id


def test_data_deletion_callback(anon):
    import base64

    def signed(user, secret=APP_SECRET):
        b64 = lambda b: base64.urlsafe_b64encode(b).decode().rstrip("=")  # noqa: E731
        p = b64(json.dumps({"algorithm": "HMAC-SHA256", "user_id": user}).encode())
        return b64(hmac.new(secret.encode(), p.encode(), hashlib.sha256).digest()) + "." + p

    with Workspace("live").session() as db:
        db.add(InstagramAccount(ig_user_id="1", app_scoped_id="77", username="v"))
    assert anon.post("/api/meta/data-deletion", data={"signed_request": signed("77", "wrong")}).status_code == 403
    r = anon.post("/api/meta/data-deletion", data={"signed_request": signed("77")}).json()
    assert r["confirmation_code"] in r["url"] and "completed" in anon.get("/data-deletion", params={"code": r["confirmation_code"]}).text
    with Workspace("live").session() as db:
        assert db.scalar(select(func.count()).select_from(InstagramAccount)) == 0


# ------------------------------------------------------------------ links and resource access


@pytest.mark.parametrize("url,ok", [
    ("https://drive.google.com/file/d/1/view?usp=sharing", True), ("https://github.com/a/b", True), ("http://example.com", False), ("javascript:alert(1)", False), ("https://127.0.0.1/x", False),
    ("https://localhost/x", False), ("https://user:pw@example.com", False), ("https://[::1]/", False), ("//example.com", False), ("https://exa mple.com", False), ("https://a.internal/x", False), ("https://e.com\\@evil.com", False), ("", False),
])
def test_link_validation(url, ok):
    assert (url_problem(url) is None) is ok


def test_tracked_link_redirects_only_to_the_stored_target(sim, anon):
    rid = sim.resource("https://example.com/target", track_clicks=True, link_ttl_hours=1)
    sim.automation(resource_id=rid)
    sim.comment(FOLLOWER)
    sim.tap(FOLLOWER, "GET PROMPT")
    link = sim.links(FOLLOWER)[0]
    assert link.startswith("http://testserver/r/") and "example.com" not in link
    path = link.removeprefix("http://testserver")
    ua = {"user-agent": "Mozilla/5.0"}
    r = anon.get(path + "?url=https://evil.example&next=//evil.example", headers=ua, follow_redirects=False)
    assert r.status_code == 302 and r.headers["location"] == "https://example.com/target"
    anon.get(path, headers={"user-agent": "facebookexternalhit/1.1"}, follow_redirects=False)
    assert anon.get("/r/" + "A" * 32, follow_redirects=False).status_code == 404
    with sim.ws.session() as db:
        from app.models import AnalyticsEvent

        assert db.scalar(select(func.count()).select_from(AnalyticsEvent).where(AnalyticsEvent.kind == "link_click")) == 1, "preview bots are not counted"
        assert path.split("/")[-1] not in db.scalars(select(ResourceDelivery)).one().token_hash
    sim.wait(3700)
    assert anon.get(path, headers=ua, follow_redirects=False).status_code == 404


def test_private_file_needs_a_short_lived_signature(client):
    pdf = b"%PDF-1.7 hello"
    h = {"x-vf-env": "sim"}
    s = Sim()
    assert client.post("/api/resources/files", files={"file": ("x.pdf", b"MZ evil")}, headers=h).status_code == 422
    assert client.post("/api/resources/files", files={"file": ("x.html", b"<script>")}, headers=h).status_code == 422
    r = client.post("/api/resources/files", files={"file": ("../../My guide.pdf", pdf)}, headers=h).json()
    assert r["file"]["name"] == "My guide.pdf"
    s.automation(resource_id=r["id"])
    s.comment(FOLLOWER)
    s.tap(FOLLOWER, "GET PROMPT")
    first = client.get(s.links(FOLLOWER)[0], follow_redirects=False)
    signed = first.headers["location"]
    got = client.get(signed)
    assert got.content == pdf and got.headers["content-disposition"].startswith("attachment")
    assert client.get(signed.split("?")[0]).status_code == 404
    assert client.get(signed[:-2] + "00").status_code == 404
    exp = int(signed.split("exp=")[1].split("&")[0])
    assert exp - time.time() <= 301
    assert client.get(signed.replace(f"exp={exp}", f"exp={exp + 9999}")).status_code == 404


def test_lists_never_contain_resource_links(client):
    h = {"x-vf-env": "sim"}
    s = Sim()
    s.automation(url="https://example.com/hidden-link")
    s.comment(FOLLOWER)
    s.tap(FOLLOWER, "GET PROMPT")
    conv = client.get("/api/conversations", headers=h).json()["items"][0]["id"]
    for path in ("/api/resources", "/api/automations", "/api/conversations", f"/api/conversations/{conv}/messages", "/api/contacts", "/api/activity/executions", "/api/system/health", "/api/analytics/top"):
        r = client.get(path, headers=h)
        assert r.status_code == 200 and "hidden-link" not in r.text, path


# ------------------------------------------------------------------ database


def test_migrations_match_models_in_both_workspaces():
    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext
    from sqlalchemy import MetaData

    from app.models import NAMING, Base, CoreBase

    for schema in ("core", "live", "sim"):
        if schema == "core":
            md = CoreBase.metadata
        else:
            md = MetaData(naming_convention=NAMING)
            for t in Base.metadata.tables.values():
                t.to_metadata(md, schema=schema)
        with get_engine().connect() as c:
            ctx = MigrationContext.configure(c, opts={"include_schemas": True, "include_name": lambda n, t, p, s=schema: n == s if t == "schema" else n != "alembic_version"})
            assert compare_metadata(ctx, md) == [], schema


def test_migrations_downgrade_and_upgrade_again():
    from alembic import command
    from alembic.config import Config

    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    command.downgrade(cfg, "base")
    command.upgrade(cfg, "head")
    assert Sim().account_id


def test_simulation_and_live_data_are_separate(sim):
    sim.automation()
    sim.comment(FOLLOWER)
    with Workspace("live").session() as db:
        for model in (InstagramAccount, WebhookEvent, Resource):
            assert db.scalar(select(func.count()).select_from(model)) == 0
    from app.services import simulation

    with pytest.raises(RuntimeError):
        simulation.reset(Workspace("live"))
    assert REEL_1


def test_secrets_are_not_in_the_environment_example():
    root = Path(__file__).resolve().parents[2]
    lines = dict(x.split("=", 1) for x in (root / ".env.example").read_text(encoding="utf-8").splitlines() if "=" in x and not x.startswith("#"))
    assert all(lines[k] == "" for k in ("SECRET_KEY", "ENCRYPTION_KEYS", "SETUP_TOKEN", "META_APP_ID", "META_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN"))
    out = subprocess.run([sys.executable, str(root / "scripts" / "generate_secrets.py"), "--print"], capture_output=True, text=True, check=True).stdout
    assert len(dict(x.split("=", 1) for x in out.splitlines())) == 4


def test_configuration_on_render(monkeypatch):
    from app.config import Settings

    key = base64.b64encode(b"k" * 32).decode()
    monkeypatch.delenv("PUBLIC_BASE_URL", raising=False)
    monkeypatch.setenv("RENDER_EXTERNAL_URL", "https://my-app.onrender.com")
    s = Settings(_env_file=None, app_env="production", encryption_keys=key, secret_key="s" * 40, setup_token="t" * 20, database_url="postgresql://u:p@h/db")
    assert s.public_base_url == "https://my-app.onrender.com" and s.key_ring == {1: b"k" * 32} and s.sqlalchemy_url.endswith("sslmode=require")
    monkeypatch.delenv("RENDER_EXTERNAL_URL")
    with pytest.raises(ValueError, match="https"):
        Settings(_env_file=None, app_env="production", encryption_keys=key, secret_key="s" * 40, setup_token="t" * 20)


def test_password_reset_from_the_server(client):
    from app.services.reset_password import reset

    assert client.get("/api/accounts").status_code == 200
    with pytest.raises(ValueError):
        reset("short")
    email = reset("a-brand-new-password", disable_2fa=True)
    assert client.get("/api/accounts").status_code == 401  # every device is signed out
    assert client.post("/api/auth/login", json={"email": email, "password": "a-brand-new-password"}).status_code == 200
