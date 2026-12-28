"""Back up or restore the VictorFlow database (schemas core, live and sim).

python scripts/backup.py                          writes backups/victorflow-<time>.dump
python scripts/backup.py --restore FILE --yes     replaces the data in DATABASE_URL with the backup

The backup holds encrypted tokens and messages. It is useless without ENCRYPTION_KEYS from .env, so keep both, in different places.
"""
from __future__ import annotations

import subprocess
import sys
import time
from pathlib import Path

import local_db

ROOT = Path(__file__).resolve().parents[1]
SCHEMAS = ["core", "live", "sim"]


def main() -> None:
    args = sys.argv[1:]
    url = local_db.database_url()
    if "--restore" not in args:
        folder = ROOT / "backups"
        folder.mkdir(exist_ok=True)
        target = folder / f"victorflow-{time.strftime('%Y%m%d-%H%M%S')}.dump"
        result = local_db.run("pg_dump", "-Fc", "--no-owner", "--no-privileges", *[f"--schema={s}" for s in SCHEMAS], f"--file={target}", f"--dbname={url}", check=False)
        if result.returncode or not target.stat().st_size:
            target.unlink(missing_ok=True)
            sys.exit("The backup failed. The message above says why.")
        print(f"Backup written: {target} ({target.stat().st_size // 1024} KB)")
        return
    source = Path(args[args.index("--restore") + 1]) if len(args) > args.index("--restore") + 1 else Path()
    if not source.is_file():
        sys.exit("Backup file not found.")
    if "--yes" not in args:
        sys.exit("This replaces everything in the database. Stop VictorFlow first, then add --yes to continue.")
    # One transaction: if anything fails, the database stays as it was.
    result: subprocess.CompletedProcess = local_db.run("pg_restore", "--clean", "--if-exists", "--no-owner", "--no-privileges", "--single-transaction", f"--dbname={url}", str(source), check=False)
    sys.exit("The restore failed and nothing was changed." if result.returncode else print("Restored."))


if __name__ == "__main__":
    main()
