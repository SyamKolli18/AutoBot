"""AES-256-GCM field encryption with key versioning, plus token hashing helpers.

Envelope layout: 1 byte format | 4 byte key version | 12 byte random nonce | ciphertext+tag.
The purpose string is bound as associated data, so a value copied into another column will not decrypt.
"""
from __future__ import annotations

import hashlib
import hmac
import os
import secrets
import struct
import time

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from ..config import get_settings

FORMAT = 1
_HEADER = struct.Struct(">BI")


class DecryptionError(RuntimeError):
    pass


def encrypt(plaintext: str | bytes | None, purpose: str) -> bytes | None:
    if plaintext is None:
        return None
    s = get_settings()
    data = plaintext.encode() if isinstance(plaintext, str) else plaintext
    version = s.encryption_active_version
    header = _HEADER.pack(FORMAT, version)
    nonce = os.urandom(12)
    return header + nonce + AESGCM(s.key_ring[version]).encrypt(nonce, data, header + purpose.encode())


def decrypt_bytes(blob: bytes | None, purpose: str) -> bytes | None:
    if blob is None:
        return None
    blob = bytes(blob)
    try:
        header, nonce, body = blob[:5], blob[5:17], blob[17:]
        fmt, version = _HEADER.unpack(header)
        if fmt != FORMAT:
            raise ValueError("unknown format")
        key = get_settings().key_ring[version]
        return AESGCM(key).decrypt(nonce, body, header + purpose.encode())
    except Exception as exc:  # never leak key or data details
        raise DecryptionError(f"Could not decrypt a stored {purpose} value. Check ENCRYPTION_KEYS.") from exc


def decrypt(blob: bytes | None, purpose: str) -> str | None:
    raw = decrypt_bytes(blob, purpose)
    return None if raw is None else raw.decode()


def key_version(blob: bytes) -> int:
    return _HEADER.unpack(bytes(blob)[:5])[1]


def new_token(nbytes: int = 32) -> str:
    return secrets.token_urlsafe(nbytes)


def hash_token(token: str, purpose: str = "token") -> str:
    """Keyed hash for high-entropy tokens. The raw token is never stored."""
    return hmac.new(get_settings().secret_key.encode(), f"{purpose}:{token}".encode(), hashlib.sha256).hexdigest()


def constant_equals(a: str, b: str) -> bool:
    return hmac.compare_digest(a.encode(), b.encode())


def sign_download(resource_ref: str, ttl: int = 300) -> tuple[int, str]:
    exp = int(time.time()) + ttl
    return exp, hash_token(f"{resource_ref}:{exp}", "download")


def verify_download(resource_ref: str, exp: int, sig: str) -> bool:
    return exp >= time.time() and constant_equals(sig, hash_token(f"{resource_ref}:{exp}", "download"))
