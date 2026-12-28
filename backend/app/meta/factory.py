from __future__ import annotations

import uuid

from sqlalchemy import select

from ..core.crypto import decrypt
from ..db import Workspace
from ..models import EncryptedCredential, InstagramAccount
from .client import InstagramClient
from .errors import ProviderError
from .mock import MockProvider
from .provider import Provider


def provider_for(ws: Workspace, account_id: uuid.UUID) -> Provider:
    """The only place a provider is created. A simulation workspace can only ever get the mock."""
    if ws.is_sim:
        return MockProvider(ws, account_id)
    with ws.session() as db:
        account = db.get(InstagramAccount, account_id)
        cred = db.scalar(select(EncryptedCredential).where(EncryptedCredential.account_id == account_id, EncryptedCredential.kind == "access_token"))
        if not account or not cred:
            raise ProviderError("auth", "no stored access token")
        return InstagramClient(decrypt(cred.secret_enc, "access_token"), account.ig_user_id)
