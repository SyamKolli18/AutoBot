# Backup and restore

You need two things, kept in different places:

1. the **database backup**
2. the **`.env` file**, above all `ENCRYPTION_KEYS`

A backup without its key cannot show tokens, messages, links or files.

## Back up

VictorFlow can keep running. With Windows, first start it or its database.

```powershell
backend\.venv\Scripts\python.exe scripts\backup.py
```

The file appears in `backups`. It contains the schemas `core`, `live` and `sim` of the database in `DATABASE_URL`.

Do this weekly, before each update, and before you change keys. Copy the file somewhere else.

## Restore

This **replaces** the current data. It is done in one step: if it fails, nothing changes.

1. Back up the current state.
2. Stop VictorFlow with `stop.bat`.
3. Start only the database:
   ```powershell
   backend\.venv\Scripts\python.exe scripts\local_db.py start
   ```
4. Restore, with your own file name:
   ```powershell
   backend\.venv\Scripts\python.exe scripts\backup.py --restore backups\victorflow-20261226-120000.dump --yes
   ```
5. Start with `start.bat`.

After restoring an old backup, automations can meet comments they had already answered. Use **Emergency stop** right after signing in if you are unsure, and look at **Activity Logs** first.

## Supabase

Set `DATABASE_URL` for one window to the Supabase string (Session pooler, or Direct if you have IPv6):

```powershell
$env:DATABASE_URL="postgresql://..."; backend\.venv\Scripts\python.exe scripts\backup.py
```

`pg_dump` must be at least as new as the server. If it reports a version mismatch, install newer PostgreSQL tools and set `PG_BIN` to their `bin` folder. The free Supabase plan has no automatic backups.

## Move to another computer or host

Back up, install VictorFlow there, use the **same `ENCRYPTION_KEYS` and `SECRET_KEY`**, restore, start. Change the Meta addresses if the web address changed.

## Docker

```sh
docker compose exec db pg_dump -U victorflow -Fc -n core -n live -n sim victorflow > victorflow.dump
```
