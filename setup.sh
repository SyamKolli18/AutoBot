#!/bin/sh
# Installs VictorFlow on macOS or Linux. Safe to run again. Then: backend/.venv/bin/python scripts/serve.py --open
set -e
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Install Node.js LTS first: https://nodejs.org"; exit 1; }
[ -x backend/.venv/bin/python ] || python3.12 -m venv backend/.venv
backend/.venv/bin/python -m pip install --disable-pip-version-check -r backend/requirements-dev.txt
(cd frontend && npm ci --no-audit --no-fund && npm run build)
backend/.venv/bin/python scripts/generate_secrets.py
backend/.venv/bin/python scripts/local_db.py start
(cd backend && .venv/bin/python -m alembic upgrade head)
echo "Installed. Start with: backend/.venv/bin/python scripts/serve.py --open"
