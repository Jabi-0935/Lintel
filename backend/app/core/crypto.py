# pyright: strict
"""AES-256-GCM field-level encryption and masking helpers for sensitive PII."""

from __future__ import annotations

import base64
import os

from cryptography.hazmat.primitives.ciphers.aead import AESGCM

from app.core.config import get_settings

_CIPHER_PREFIX = "enc:v1:"
_NONCE_SIZE = 12


def encrypt_field(plaintext: str, *, key: bytes | None = None) -> str:
    """Encrypt a UTF-8 string using AES-256-GCM and return an encoded envelope."""
    if plaintext.startswith(_CIPHER_PREFIX):
        return plaintext
    aes_key = key if key is not None else get_settings().id_encryption_key_bytes
    nonce = os.urandom(_NONCE_SIZE)
    ciphertext = AESGCM(aes_key).encrypt(nonce, plaintext.encode("utf-8"), None)
    token = base64.urlsafe_b64encode(nonce + ciphertext).decode("ascii")
    return f"{_CIPHER_PREFIX}{token}"


def decrypt_field(value: str, *, key: bytes | None = None) -> str:
    """Decrypt an AES-256-GCM envelope produced by `encrypt_field`.

    If `value` does not carry the encryption prefix (e.g. legacy plaintext),
    it is returned as-is.
    """
    if not value.startswith(_CIPHER_PREFIX):
        return value
    aes_key = key if key is not None else get_settings().id_encryption_key_bytes
    raw = base64.urlsafe_b64decode(value[len(_CIPHER_PREFIX) :].encode("ascii"))
    if len(raw) <= _NONCE_SIZE:
        raise ValueError("Encrypted payload is malformed")
    nonce, ciphertext = raw[:_NONCE_SIZE], raw[_NONCE_SIZE:]
    plaintext_bytes = AESGCM(aes_key).decrypt(nonce, ciphertext, None)
    return plaintext_bytes.decode("utf-8")


def mask_id_number(value: str | None) -> str | None:
    """Mask sensitive ID numbers (e.g. Aadhaar/PAN) keeping only the last 4 chars."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    if cleaned.startswith(_CIPHER_PREFIX):
        cleaned = decrypt_field(cleaned).strip()
    if len(cleaned) <= 4:
        return "•" * len(cleaned)
    return f"{'•' * (len(cleaned) - 4)}{cleaned[-4:]}"
