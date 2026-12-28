"""Create .env from .env.example with fresh random secrets. Never overwrites an existing .env."""
from __future__ import annotations

import base64
import re
import secrets
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def values() -> dict[str, str]:
    return {
        "SECRET_KEY": secrets.token_urlsafe(48),
        "ENCRYPTION_KEYS": f"1:{base64.b64encode(secrets.token_bytes(32)).decode()}",
        "SETUP_TOKEN": secrets.token_urlsafe(18),
        "META_WEBHOOK_VERIFY_TOKEN": secrets.token_urlsafe(24),
    }


def main() -> None:
    if "--print" in sys.argv:
        print("\n".join(f"{k}={v}" for k, v in values().items()))
        return
    target = ROOT / ".env"
    if target.exists():
        print(".env already exists and was left unchanged.")
        return
    text = (ROOT / ".env.example").read_text(encoding="utf-8")
    password = secrets.token_urlsafe(18)
    text = re.sub(r"^DATABASE_URL=.*$", f"DATABASE_URL=postgresql://victorflow:{password}@127.0.0.1:54329/victorflow", text, flags=re.M)
    for key, value in {**values(), "POSTGRES_PASSWORD": password}.items():
        text = re.sub(rf"^{key}=.*$", f"{key}={value}", text, flags=re.M)
    target.write_text(text, encoding="utf-8", newline="\n")
    print("Created .env with new random secrets. Keep a private backup of ENCRYPTION_KEYS.")


if __name__ == "__main__":
    main()
