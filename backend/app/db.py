"""Database engine and the two isolated workspaces (`live`, `sim`)."""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from functools import lru_cache
from typing import Iterator, Literal

from sqlalchemy import Engine, create_engine, select
from sqlalchemy.orm import Session, sessionmaker

from .config import get_settings

EnvName = Literal["live", "sim"]


@lru_cache
def get_engine() -> Engine:
    s = get_settings()
    return create_engine(
        s.sqlalchemy_url,
        pool_size=s.db_pool_size,
        max_overflow=s.db_max_overflow,
        pool_pre_ping=True,
        pool_recycle=300,
        # Works with Supabase's transaction pooler, which cannot keep prepared statements.
        connect_args={"prepare_threshold": None, "connect_timeout": 10},
    )


def reset_engine() -> None:
    get_engine().dispose()
    get_engine.cache_clear()


@contextmanager
def core_session() -> Iterator[Session]:
    with Session(get_engine(), expire_on_commit=False) as db, db.begin():
        yield db


class Workspace:
    """One environment: its database schema, clock and (through `provider`) its Instagram connection."""

    def __init__(self, env: EnvName):
        if env not in ("live", "sim"):
            raise ValueError("Unknown environment")
        self.env = env
        self._maker = sessionmaker(
            get_engine().execution_options(schema_translate_map={None: env}), expire_on_commit=False
        )

    @property
    def is_sim(self) -> bool:
        return self.env == "sim"

    @contextmanager
    def session(self) -> Iterator[Session]:
        """One transaction: commits on success, rolls back on any error."""
        with self._maker() as db, db.begin():
            db.info["env"] = self.env
            yield db


def now(db: Session) -> datetime:
    """Current UTC time. The simulator may shift its own clock; live time is never shifted."""
    current = datetime.now(timezone.utc)
    if db.info.get("env") == "sim":
        if "clock_offset" not in db.info:
            from .models import SystemSetting

            value = db.scalar(select(SystemSetting.value).where(SystemSetting.key == "sim_clock_offset"))
            db.info["clock_offset"] = int(value or 0)
        current += timedelta(seconds=db.info["clock_offset"])
    return current
