"""Tests run against a real PostgreSQL server in their own database. Nothing here can reach the network."""
from __future__ import annotations

import base64
import os
import secrets
import sys
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import psycopg
import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))


def _test_url() -> str:
    if os.environ.get("TEST_DATABASE_URL"):
        return os.environ["TEST_DATABASE_URL"]
    import local_db

    return urlunsplit(urlsplit(local_db.database_url())._replace(path="/victorflow_test"))


# Each pytest process gets its own database, so suites can run side by side.
_base = urlsplit(_test_url())
URL = urlunsplit(_base._replace(path=f"{_base.path}_{os.getpid()}"))
NAME = urlsplit(URL).path.lstrip("/")
SETUP_TOKEN = secrets.token_urlsafe(18)
APP_SECRET = "test-app-secret"
os.environ.update(
    APP_ENV="test", DATABASE_URL=URL, SECRET_KEY=secrets.token_urlsafe(48), ENCRYPTION_KEYS=f"1:{base64.b64encode(os.urandom(32)).decode()}",
    ENCRYPTION_ACTIVE_VERSION="1", SETUP_TOKEN=SETUP_TOKEN, RUN_EMBEDDED_WORKER="false", PUBLIC_BASE_URL="http://testserver", META_APP_ID="123",
    META_APP_SECRET=APP_SECRET, META_WEBHOOK_VERIFY_TOKEN="verify-me", LOG_LEVEL="ERROR", TRUSTED_PROXY_HOPS="0", DEV_CORS_ORIGIN="",
)


def _admin(sql: str) -> None:
    with psycopg.connect(urlunsplit(urlsplit(URL)._replace(path="/postgres")), autocommit=True) as c:
        c.execute(sql)


@pytest.fixture(scope="session", autouse=True)
def database():
    from alembic import command
    from alembic.config import Config

    _admin(f'CREATE DATABASE "{NAME}"')
    # Throwaway data: skip waiting for the disk. This only affects the test database.
    _admin(f'ALTER DATABASE "{NAME}" SET synchronous_commit = off')
    command.upgrade(Config(str(ROOT / "backend" / "alembic.ini")), "head")
    yield
    from app.db import reset_engine

    reset_engine()
    _admin(f'DROP DATABASE "{NAME}" WITH (FORCE)')


@pytest.fixture(autouse=True)
def clean(database, monkeypatch):
    import httpx
    from app.db import get_engine
    from app.meta import client
    from app.models import Base, CoreBase

    def no_network(request):
        raise AssertionError(f"A test tried to reach the network: {request.url.host}")

    monkeypatch.setattr(client, "_client", httpx.Client(transport=httpx.MockTransport(no_network)))
    with get_engine().begin() as c:
        for env in ("live", "sim"):
            scoped = c.execution_options(schema_translate_map={None: env})
            for table in reversed(Base.metadata.sorted_tables):
                scoped.execute(table.delete())
        for table in reversed(CoreBase.metadata.sorted_tables):
            c.execute(table.delete())
    yield


@pytest.fixture
def sim():
    from helpers import Sim

    return Sim()


@pytest.fixture
def anon():
    from fastapi.testclient import TestClient

    from app.main import app

    with TestClient(app, raise_server_exceptions=False) as c:
        yield c


PASSWORD = "correct horse battery staple"


@pytest.fixture
def client(anon):
    r = anon.post("/api/auth/setup", json={"setup_token": SETUP_TOKEN, "email": "owner@example.com", "display_name": "Owner", "password": PASSWORD})
    assert r.status_code == 200, r.text
    anon.headers["x-csrf-token"] = anon.get("/api/auth/me").json()["csrf_token"]
    return anon
