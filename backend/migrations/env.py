from alembic import context
from sqlalchemy import create_engine, pool, text

from app.config import get_settings

LOCK_ID = 727_274_001


def run() -> None:
    if context.is_offline_mode():
        context.configure(url=get_settings().sqlalchemy_url, literal_binds=True, version_table_schema="core")
        with context.begin_transaction():
            context.run_migrations()
        return
    engine = create_engine(get_settings().sqlalchemy_url, poolclass=pool.NullPool, connect_args={"prepare_threshold": None})
    with engine.begin() as connection:
        # Transaction-scoped, so it also works through Supabase's transaction pooler and serialises parallel deploys.
        connection.execute(text("SELECT pg_advisory_xact_lock(:id)"), {"id": LOCK_ID})
        connection.execute(text("CREATE SCHEMA IF NOT EXISTS core"))
        context.configure(connection=connection, version_table_schema="core")
        context.run_migrations()


run()
