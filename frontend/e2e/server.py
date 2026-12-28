"""Starts VictorFlow for browser tests: fresh database, random secrets, nothing shared with your own data.

Needs a running PostgreSQL (scripts/local_db.py start, or TEST_DATABASE_URL). The database is dropped when the server stops or on the next start.
"""
from __future__ import annotations

import base64
import os
import secrets
import sys
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit

import psycopg

ROOT = Path(__file__).resolve().parents[2]
sys.path[:0] = [str(ROOT / "backend"), str(ROOT / "scripts")]
os.chdir(ROOT / "backend")
PORT = int(os.environ.get("E2E_PORT", "8787"))

if os.environ.get("TEST_DATABASE_URL"):
    base = urlsplit(os.environ["TEST_DATABASE_URL"])
else:
    import local_db

    base = urlsplit(local_db.database_url())
name = f"victorflow_e2e_{PORT}"
url = urlunsplit(base._replace(path=f"/{name}"))


def admin(*statements: str) -> None:
    with psycopg.connect(urlunsplit(base._replace(path="/postgres")), autocommit=True) as c:
        for s in statements:
            c.execute(s)


admin(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)', f'CREATE DATABASE "{name}"', f'ALTER DATABASE "{name}" SET synchronous_commit = off')
os.environ.update(
    APP_ENV="test", DATABASE_URL=url, SECRET_KEY=secrets.token_urlsafe(48), ENCRYPTION_KEYS=f"1:{base64.b64encode(os.urandom(32)).decode()}", ENCRYPTION_ACTIVE_VERSION="1",
    SETUP_TOKEN=os.environ.get("E2E_SETUP_TOKEN") or secrets.token_urlsafe(18), RUN_EMBEDDED_WORKER="true", WORKER_POLL_SECONDS="0.5", PUBLIC_BASE_URL=f"http://127.0.0.1:{PORT}",
    META_APP_ID="", META_APP_SECRET="", META_WEBHOOK_VERIFY_TOKEN="", LOG_LEVEL="WARNING",
)

import uvicorn  # noqa: E402
from alembic import command  # noqa: E402
from alembic.config import Config  # noqa: E402

command.upgrade(Config("alembic.ini"), "head")
try:
    uvicorn.run("app.main:app", host="127.0.0.1", port=PORT, log_level="warning")
finally:
    admin(f'DROP DATABASE IF EXISTS "{name}" WITH (FORCE)')
