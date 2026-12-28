#!/bin/sh
# Production start for Docker, Render and Linux servers.
#   sh scripts/start.sh          web service (applies migrations first)
#   sh scripts/start.sh worker   dedicated worker
set -e
cd "$(dirname "$0")/../backend"
if [ "$1" = "worker" ]; then
  exec python -m app.jobs.worker
fi
python -m alembic upgrade head
# One process: Render sets WEB_CONCURRENCY, and each extra process would start its own embedded worker.
exec python -m uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --workers 1 --no-server-header
