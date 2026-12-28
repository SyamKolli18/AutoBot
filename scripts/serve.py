"""Runs AutoBot on this computer: database, migrations, dashboard and worker in one process.

python scripts/serve.py [--open]   start (used by start.bat and start.sh)
python scripts/serve.py --stop     stop the server and the local database (used by stop.bat)
"""
from __future__ import annotations

import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
STOP = ROOT / ".data" / "stop"
sys.path[:0] = [str(ROOT / "scripts"), str(ROOT / "backend")]
PORT = int(os.environ.get("PORT", "8000"))


def listening() -> bool:
    with socket.socket() as s:
        s.settimeout(0.5)
        return s.connect_ex(("127.0.0.1", PORT)) == 0


def is_victorflow() -> bool:
    try:
        with urllib.request.urlopen(f"http://127.0.0.1:{PORT}/", timeout=3) as r:
            page = r.read(5000)
            return b"<title>AutoBot" in page or b"<title>VictorFlow" in page  # the second one is version 1.0
    except OSError:
        return False


def stop() -> None:
    import local_db

    lock = ROOT / ".data" / "running"
    if lock.exists():
        STOP.touch()
        deadline = time.time() + 25
        while lock.exists() and time.time() < deadline:
            time.sleep(0.3)
        if lock.exists():
            lock.unlink()  # left behind by a crash or a closed window
            STOP.unlink(missing_ok=True)
    print("AutoBot is stopped")
    local_db.stop()


def main() -> None:
    import local_db

    if is_victorflow():
        print(f"AutoBot is already running: http://localhost:{PORT}")
        if "--open" in sys.argv:
            webbrowser.open(f"http://localhost:{PORT}")
        return
    if listening():
        sys.exit(f"Port {PORT} is already in use. Close the program that uses it, or set PORT and PUBLIC_BASE_URL to use another port.")
    local_db.start()
    os.chdir(ROOT / "backend")

    import uvicorn
    from alembic import command
    from alembic.config import Config

    command.upgrade(Config("alembic.ini"), "head")
    STOP.unlink(missing_ok=True)
    lock = ROOT / ".data" / "running"
    lock.parent.mkdir(exist_ok=True)
    lock.write_text(str(os.getpid()))
    server = uvicorn.Server(uvicorn.Config("app.main:app", host="127.0.0.1", port=PORT, workers=1, log_level="warning", server_header=False))

    def watch() -> None:
        while not server.started and not server.should_exit:
            time.sleep(0.2)
        if server.started:
            print(f"\n  AutoBot is running: http://localhost:{PORT}\n  Keep this window open. Use stop.bat or Ctrl+C to stop.\n", flush=True)
            if "--open" in sys.argv:
                webbrowser.open(f"http://localhost:{PORT}")
        while not STOP.exists():
            time.sleep(0.5)
        server.should_exit = True

    threading.Thread(target=watch, daemon=True).start()
    try:
        server.run()
    finally:
        lock.unlink(missing_ok=True)
        STOP.unlink(missing_ok=True)


if __name__ == "__main__":
    stop() if "--stop" in sys.argv else main()
