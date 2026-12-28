"""Development mode: API with reload on :8000 and the Vite dev server on :5173. Ctrl+C stops both."""
from __future__ import annotations

import os
import subprocess
import sys
from pathlib import Path

import local_db

ROOT = Path(__file__).resolve().parents[1]
local_db.start()
subprocess.run([sys.executable, "-m", "alembic", "upgrade", "head"], cwd=ROOT / "backend", check=True)
env = {**os.environ, "DEV_CORS_ORIGIN": "http://localhost:5173"}
api = subprocess.Popen([sys.executable, "-m", "uvicorn", "app.main:app", "--port", "8000", "--reload", "--reload-dir", "app"], cwd=ROOT / "backend", env=env)
try:
    subprocess.run("npm run dev", cwd=ROOT / "frontend", shell=True, check=False)
except KeyboardInterrupt:
    pass
finally:
    api.terminate()
    api.wait(15)
