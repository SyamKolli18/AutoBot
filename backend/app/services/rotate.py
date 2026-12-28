"""Re-encrypt stored values with the active key: `python -m app.services.rotate`.

Add the new key to ENCRYPTION_KEYS, switch ENCRYPTION_ACTIVE_VERSION, deploy, run this, then remove the old key.
"""
from __future__ import annotations

from sqlalchemy import select, update

from ..config import get_settings
from ..core.crypto import decrypt_bytes, encrypt, key_version
from ..db import get_engine
from ..models import Base, TwoFactor

PURPOSE = {
    "encrypted_credentials.secret_enc": "access_token", "contact_notes.body_enc": "note", "messages.body_enc": "message", "comments.text_enc": "comment", "outbox.payload_enc": "outbox",
    "resources.url_enc": "resource_url", "resource_files.data_enc": "resource_file", "webhook_events.payload_enc": "webhook",
}


def _table(connection, table, column, purpose: str) -> int:
    active, done = get_settings().encryption_active_version, 0
    keys = list(table.primary_key.columns)
    ids = connection.execute(select(*keys).where(column.is_not(None))).all()
    for pk in ids:
        where = [k == v for k, v in zip(keys, pk, strict=True)]
        with connection.begin_nested():
            blob = connection.execute(select(column).where(*where).with_for_update()).scalar()
            if blob is None or key_version(blob) == active:
                continue
            connection.execute(update(table).where(*where).values({column.name: encrypt(decrypt_bytes(blob, purpose), purpose)}))
            done += 1
    return done


def _contexts(connection, table) -> int:
    active, done = get_settings().encryption_active_version, 0
    for ex_id, context in connection.execute(select(table.c.id, table.c.context)).all():
        changed = dict(context)
        for name in ("trigger_text", "last_text"):
            if context.get(name) and key_version(bytes.fromhex(context[name])) != active:
                changed[name] = encrypt(decrypt_bytes(bytes.fromhex(context[name]), "context"), "context").hex()
        if changed != context:
            connection.execute(update(table).where(table.c.id == ex_id, table.c.context == context).values(context=changed))
            done += 1
    return done


def rotate() -> dict[str, int]:
    counts: dict[str, int] = {}
    with get_engine().begin() as c:
        counts["core.two_factor.secret_enc"] = _table(c, TwoFactor.__table__, TwoFactor.__table__.c.secret_enc, "totp")
    for env in ("live", "sim"):
        for name, purpose in PURPOSE.items():
            table_name, column = name.split(".")
            table = Base.metadata.tables[table_name]
            with get_engine().execution_options(schema_translate_map={None: env}).begin() as c:
                counts[f"{env}.{name}"] = _table(c, table, table.c[column], purpose)
        with get_engine().execution_options(schema_translate_map={None: env}).begin() as c:
            counts[f"{env}.automation_executions.context"] = _contexts(c, Base.metadata.tables["automation_executions"])
    return counts


if __name__ == "__main__":
    for key, value in rotate().items():
        print(f"{key}: {value} re-encrypted")
