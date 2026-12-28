"""Build AutoBot-Premium-GitHub-Ready.zip next to the project folder. Private and generated files are left out."""
from __future__ import annotations

import re
import sys
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SKIP_DIRS = {".git", ".venv", "node_modules", "dist", ".data", "backups", ".auth", "test-results", "playwright-report", "__pycache__", ".pytest_cache", ".ruff_cache", ".vscode", ".idea"}
SKIP_FILES = re.compile(r"(^\.env($|\.(?!example$)))|\.(dump|log|zip|pyc|pem|key|tsbuildinfo)$|^(Thumbs\.db|\.DS_Store)$", re.I)


def private_values() -> list[bytes]:
    """The real secrets of this installation, to prove that none of them is in the archive."""
    env = ROOT / ".env"
    lines = env.read_text(encoding="utf-8").splitlines() if env.exists() else []
    pairs = [line.split("=", 1) for line in lines if "=" in line and not line.startswith("#")]
    secret = [v.strip() for k, v in pairs if re.search(r"SECRET|KEYS|TOKEN|PASSWORD|DATABASE_URL", k)]
    return [v.encode() for v in secret if len(v) >= 12]


def main() -> None:
    target = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT.parent / "AutoBot-Premium-GitHub-Ready.zip"
    files = sorted(p for p in ROOT.rglob("*") if p.is_file() and not SKIP_DIRS & set(p.relative_to(ROOT).parts[:-1]) and not SKIP_FILES.search(p.name))
    secrets = private_values()
    leaks = [str(p.relative_to(ROOT)) for p in files if any(s in p.read_bytes() for s in secrets)]
    if leaks:
        sys.exit(f"Stopped. These files contain a real secret from .env: {', '.join(leaks)}")
    with zipfile.ZipFile(target, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for p in files:
            info = zipfile.ZipInfo.from_file(p, p.relative_to(ROOT).as_posix())
            info.external_attr = (0o755 if p.suffix == ".sh" else 0o644) << 16
            z.writestr(info, p.read_bytes(), zipfile.ZIP_DEFLATED)
    print(f"{target}: {len(files)} files, {target.stat().st_size // 1024} KB, no secret from .env inside")


if __name__ == "__main__":
    main()
