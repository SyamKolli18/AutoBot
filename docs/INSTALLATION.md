# Installation

## Windows

You need Windows 10 or 11, [Node.js LTS](https://nodejs.org) and [Python 3.12](https://www.python.org/downloads/). If you have [uv](https://docs.astral.sh/uv/), it can supply Python itself. PostgreSQL is included, nothing else has to be installed.

1. Put the VictorFlow folder somewhere permanent, such as `D:\VictorFlow`. Avoid OneDrive folders, because the database files live inside.
2. Double-click `start.bat`. The first time it runs `setup.ps1`, which installs packages, builds the dashboard, creates `.env` with random secrets and prepares the database.
3. The browser opens http://localhost:8000.
4. Open `.env` in Notepad, copy the value after `SETUP_TOKEN=` and create your owner account. The setup page then closes for good.

Keep the black window open while you use VictorFlow. Close it with `stop.bat` or Ctrl+C.

To run only the setup:

```powershell
powershell -ExecutionPolicy Bypass -File setup.ps1
```

Setup is safe to repeat. It never replaces `.env` or your data. After you copy a newer version of VictorFlow over the folder, run it once.

**Save a private copy of `.env`.** Without `ENCRYPTION_KEYS`, stored tokens, messages and links cannot be read again.

## macOS and Linux

Needs Python 3.12 and Node.js LTS.

```sh
sh setup.sh
backend/.venv/bin/python scripts/serve.py --open
```

Stop with Ctrl+C or `backend/.venv/bin/python scripts/serve.py --stop`.

## Docker

```sh
python scripts/generate_secrets.py
docker compose up -d --build
```

This starts PostgreSQL and VictorFlow on http://localhost:8000. Data is kept in the `victorflow_db` volume. `docker compose down` keeps it. `docker compose down -v` **deletes it**.

To run the worker as its own container, set `RUN_EMBEDDED_WORKER=false` and add `--profile worker`:

```sh
RUN_EMBEDDED_WORKER=false docker compose --profile worker up -d --build
```

## Settings in `.env`

| Name | Needed | Meaning |
| --- | --- | --- |
| `APP_ENV` | yes | `development` on your computer, `production` online |
| `PUBLIC_BASE_URL` | yes | The address of the dashboard. Must be `https://` in production. On Render it is filled in for you |
| `DATABASE_URL` | yes | PostgreSQL connection string |
| `SECRET_KEY` | yes | Protects sessions and signed links |
| `ENCRYPTION_KEYS` | yes | `1:<key>`, encrypts tokens, messages and links |
| `ENCRYPTION_ACTIVE_VERSION` | no | Which key encrypts new data, default 1 |
| `SETUP_TOKEN` | yes | Needed once to create the owner |
| `META_APP_ID`, `META_APP_SECRET` | live only | The **Instagram** app ID and secret, see [Meta setup](META_SETUP_GUIDE.md) |
| `META_WEBHOOK_VERIFY_TOKEN` | live only | A word you also type into Meta's webhook form. Generated for you |
| `META_GRAPH_VERSION` | no | Default `v27.0` |
| `RUN_EMBEDDED_WORKER` | no | `true`: jobs run inside the web service. `false`: run a separate worker |
| `WORKER_POLL_SECONDS` | no | How often the queue is checked, default 1 |
| `TRUSTED_PROXY_HOPS` | no | `0` on your computer, `1` on Render |
| `SESSION_IDLE_HOURS`, `SESSION_ABSOLUTE_DAYS` | no | Sign-in lifetime, default 24 hours and 14 days |
| `MAX_UPLOAD_MB` | no | Largest file, default 20 |
| `DB_POOL_SIZE`, `DB_MAX_OVERFLOW`, `LOG_LEVEL` | no | Defaults 5, 5 and `INFO` |
| `POSTGRES_PASSWORD` | Docker only | Password of the bundled database |

Print a fresh set of secrets without changing anything:

```powershell
backend\.venv\Scripts\python.exe scripts\generate_secrets.py --print
```

## Another port

```powershell
$env:PORT="8010"; $env:PUBLIC_BASE_URL="http://localhost:8010"; .\start.bat
```

## Development

```powershell
backend\.venv\Scripts\python.exe scripts\dev.py
```

The API reloads on port 8000 and the dashboard on http://localhost:5173.

| Check | Command |
| --- | --- |
| Backend tests | `cd backend`, then `.venv\Scripts\python -m pytest -n 4` |
| Python style | `cd backend`, then `.venv\Scripts\python -m ruff check .` |
| Dashboard tests | `cd frontend`, then `npm test` |
| Browser tests | `cd frontend`, `npm run build`, then `npm run e2e`. Uses Microsoft Edge on Windows |

Tests create their own temporary databases and never touch yours.
