"""Private PostgreSQL for local use without Docker.

Usage: python scripts/local_db.py start|stop|status
Data lives in .data/postgres. It listens on 127.0.0.1 only and needs a password.
"""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
DATA = Path(os.environ.get("VF_PGDATA") or ROOT / ".data" / "postgres")
EXE = ".exe" if os.name == "nt" else ""


def database_url() -> str:
    if os.environ.get("DATABASE_URL"):
        return os.environ["DATABASE_URL"]
    env = ROOT / ".env"
    for line in env.read_text(encoding="utf-8").splitlines() if env.exists() else []:
        if line.startswith("DATABASE_URL="):
            return line.split("=", 1)[1].strip().strip('"')
    sys.exit("DATABASE_URL is not set. Run setup first.")


def bin_dir() -> Path:
    if os.environ.get("PG_BIN"):
        return Path(os.environ["PG_BIN"])
    try:
        import pixeltable_pgserver

        return Path(pixeltable_pgserver.__file__).parent / "pginstall" / "bin"
    except ImportError:
        found = shutil.which("pg_ctl")
        if found:
            return Path(found).parent
        sys.exit("PostgreSQL was not found. Run setup.ps1, or set PG_BIN to a PostgreSQL bin folder.")


def run(name: str, *args: str, check: bool = True, **kw) -> subprocess.CompletedProcess:
    return subprocess.run([str(bin_dir() / f"{name}{EXE}"), *args], check=check, **kw)


def is_running() -> bool:
    return DATA.exists() and run("pg_ctl", "-D", str(DATA), "status", check=False, stdout=subprocess.DEVNULL).returncode == 0


def start() -> None:
    u = urlsplit(database_url())
    if u.hostname not in ("127.0.0.1", "localhost") or not u.password:
        print("DATABASE_URL points to another server, so the local database is not needed.")
        return
    user, password, port, name = unquote(u.username or ""), unquote(u.password), str(u.port or 5432), u.path.lstrip("/")
    if not (DATA / "PG_VERSION").exists():
        DATA.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.NamedTemporaryFile("w", delete=False, encoding="utf-8") as f:
            f.write(password)
        try:
            run("initdb", "-D", str(DATA), "-U", user, "-A", "scram-sha-256", f"--pwfile={f.name}", "-E", "UTF8", "--locale=C", stdout=subprocess.DEVNULL)
        finally:
            os.unlink(f.name)
    if not is_running():
        # Output goes to the log file. An inherited pipe would keep the calling terminal open.
        run("pg_ctl", "-D", str(DATA), "-l", str(DATA.parent / "postgres.log"), "-w", "-o", f"-p {port} -c listen_addresses=127.0.0.1", "start",
            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    env = {**os.environ, "PGPASSWORD": password}
    exists = run("psql", "-h", "127.0.0.1", "-p", port, "-U", user, "-d", "postgres", "-tAc", f"select 1 from pg_database where datname='{name}'",
                 env=env, capture_output=True, text=True).stdout.strip()
    if exists != "1":
        run("createdb", "-h", "127.0.0.1", "-p", port, "-U", user, name, env=env)
    print(f"PostgreSQL is running on 127.0.0.1:{port}")


def stop() -> None:
    if is_running():
        run("pg_ctl", "-D", str(DATA), "-m", "fast", "-w", "stop", stdout=subprocess.DEVNULL)
    print("PostgreSQL is stopped")


if __name__ == "__main__":
    action = sys.argv[1] if len(sys.argv) > 1 else "status"
    if action == "start":
        start()
    elif action == "stop":
        stop()
    else:
        print("running" if is_running() else "stopped")
