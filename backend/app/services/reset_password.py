"""Set a new owner password from the server: `python -m app.services.reset_password [--disable-2fa]`.

For a lost password. Needs access to the server and its .env. Signs out every device.
"""
from __future__ import annotations

import getpass
import sys

from sqlalchemy import delete

from ..core.auth import audit, hash_password
from ..db import core_session
from ..models import Owner, OwnerSession, RecoveryCode, TwoFactor


def reset(password: str, disable_2fa: bool = False) -> str:
    if len(password) < 12:
        raise ValueError("The password needs at least 12 characters.")
    with core_session() as db:
        owner = db.get(Owner, 1, with_for_update=True)
        if not owner:
            raise ValueError("There is no owner account yet. Open the dashboard and create it with the setup token.")
        owner.password_hash = hash_password(password)
        db.execute(delete(OwnerSession))
        if disable_2fa:
            db.execute(delete(TwoFactor))
            db.execute(delete(RecoveryCode))
        audit(db, "owner.password_reset", ip="server", two_factor_disabled=disable_2fa)
        return owner.email


def main() -> None:
    first = getpass.getpass("New password (12 characters or more, not shown): ")
    if first != getpass.getpass("Repeat it: "):
        sys.exit("The passwords are different. Nothing was changed.")
    try:
        email = reset(first, "--disable-2fa" in sys.argv)
    except ValueError as exc:
        sys.exit(str(exc))
    print(f"Password changed for {email}. Every device was signed out.")


if __name__ == "__main__":
    main()
