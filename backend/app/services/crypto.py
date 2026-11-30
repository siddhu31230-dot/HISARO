"""AES-256-GCM authenticated encryption, key ring management, rotation, and secure backups."""

from __future__ import annotations

import base64
import os
import secrets
import sqlite3
import threading
from pathlib import Path
from typing import Mapping

from cryptography.exceptions import InvalidTag
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

# Constants
KEY_LENGTH_BYTES = 32  # 256 bits
NONCE_LENGTH_BYTES = 12  # 96 bits
TAG_LENGTH_BYTES = 16  # 128 bits
ENVELOPE_PREFIX = "enc:"


class CryptoError(Exception):
    """Base exception for cryptographic operations."""


class DecryptionError(CryptoError):
    """Raised when ciphertext authentication or decryption fails."""


class KeyManagementError(CryptoError):
    """Raised when an encryption key is missing, invalid, or misconfigured."""


class KeyRing:
    """Manages versioned 256-bit AES keys with safe rotation."""

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._keys: dict[int, bytes] = {}
        self._active_version: int = 1
        self._load_keys_from_env()

    def _load_keys_from_env(self) -> None:
        """Load versioned keys from environment (e.g. HISARO_KEY_V1, HISARO_ENCRYPTION_KEY)."""
        # Look for explicit versioned keys: HISARO_KEY_V1, HISARO_KEY_V2, ...
        for env_k, env_v in os.environ.items():
            if env_k.startswith("HISARO_KEY_V") and env_v.strip():
                try:
                    ver_str = env_k.replace("HISARO_KEY_V", "").strip()
                    ver = int(ver_str)
                    raw = self._decode_key_string(env_v.strip())
                    self._keys[ver] = raw
                except Exception:
                    continue

        # Look for default master key
        master = os.environ.get("HISARO_ENCRYPTION_KEY", "").strip()
        if master and 1 not in self._keys:
            self._keys[1] = self._decode_key_string(master)

        # Configured active version
        active_ver_str = os.environ.get("HISARO_ACTIVE_KEY_VERSION", "").strip()
        if active_ver_str.isdigit():
            self._active_version = int(active_ver_str)
        elif self._keys:
            self._active_version = max(self._keys.keys())
        else:
            # Fallback for local development/testing: persistent local key or deterministic test key
            # In production, require explicit key configuration
            is_prod = os.environ.get("HISARO_ENV", "").lower() == "production"
            if is_prod:
                raise KeyManagementError(
                    "Production environment detected: HISARO_ENCRYPTION_KEY or HISARO_KEY_V1 must be set."
                )
            # Ephemeral / development key (256-bit)
            dev_key = os.environ.get("HISARO_DEV_KEY", "").strip()
            if dev_key:
                self._keys[1] = self._decode_key_string(dev_key)
            else:
                # Stable development key seed so restarts in dev mode can decrypt
                seed = b"HISARO_LOCAL_DEV_MASTER_KEY_32B!"  # Exactly 32 bytes
                self._keys[1] = seed
            self._active_version = 1

    @staticmethod
    def _decode_key_string(val: str) -> bytes:
        """Decode hex, base64, or raw 32-byte string into 32-byte key."""
        # Try hex (64 chars)
        if len(val) == 64:
            try:
                raw = bytes.fromhex(val)
                if len(raw) == KEY_LENGTH_BYTES:
                    return raw
            except ValueError:
                pass
        # Try base64
        try:
            raw = base64.b64decode(val)
            if len(raw) == KEY_LENGTH_BYTES:
                return raw
        except Exception:
            pass
        # Raw bytes
        raw_bytes = val.encode("utf-8")
        if len(raw_bytes) == KEY_LENGTH_BYTES:
            return raw_bytes
        raise KeyManagementError(
            f"Encryption key must be exactly 256 bits (32 bytes). Provided length: {len(raw_bytes)} bytes."
        )

    def add_key(self, version: int, key_bytes: bytes, set_active: bool = False) -> None:
        """Add a key version to the key ring."""
        if len(key_bytes) != KEY_LENGTH_BYTES:
            raise KeyManagementError(f"Key length must be {KEY_LENGTH_BYTES} bytes (256 bits).")
        with self._lock:
            self._keys[version] = key_bytes
            if set_active or version > self._active_version:
                self._active_version = version

    def get_key(self, version: int) -> bytes:
        """Retrieve key bytes for a specific version."""
        with self._lock:
            if version not in self._keys:
                raise KeyManagementError(f"Encryption key version {version} not found in key ring.")
            return self._keys[version]

    def get_active_version(self) -> int:
        with self._lock:
            return self._active_version

    def get_active_key(self) -> tuple[int, bytes]:
        with self._lock:
            return self._active_version, self.get_key(self._active_version)


# Global process key ring
_DEFAULT_KEYRING = KeyRing()


def get_keyring() -> KeyRing:
    return _DEFAULT_KEYRING


def generate_key_256() -> bytes:
    """Generate a cryptographically secure 256-bit (32-byte) key."""
    return secrets.token_bytes(KEY_LENGTH_BYTES)


def encrypt_bytes(
    plaintext: bytes,
    key_version: int | None = None,
    keyring: KeyRing | None = None,
    associated_data: bytes | None = None,
) -> str:
    """
    Encrypt plaintext bytes using AES-256-GCM.
    Returns serialized envelope: 'enc:v<version>:<b64_nonce>:<b64_ciphertext>:<b64_tag>'
    """
    kr = keyring or get_keyring()
    if key_version is None:
        version, key_bytes = kr.get_active_key()
    else:
        version = key_version
        key_bytes = kr.get_key(version)

    # 96-bit unique nonce for every operation
    nonce = os.urandom(NONCE_LENGTH_BYTES)
    aesgcm = AESGCM(key_bytes)

    # AESGCM.encrypt produces ciphertext + 16-byte tag concatenated at end
    combined = aesgcm.encrypt(nonce, plaintext, associated_data)
    ciphertext = combined[:-TAG_LENGTH_BYTES]
    tag = combined[-TAG_LENGTH_BYTES:]

    b64_nonce = base64.b64encode(nonce).decode("ascii")
    b64_ct = base64.b64encode(ciphertext).decode("ascii")
    b64_tag = base64.b64encode(tag).decode("ascii")

    return f"{ENVELOPE_PREFIX}v{version}:{b64_nonce}:{b64_ct}:{b64_tag}"


def decrypt_bytes(
    envelope: str,
    keyring: KeyRing | None = None,
    associated_data: bytes | None = None,
) -> bytes:
    """
    Decrypt an AES-256-GCM envelope string.
    Verifies authentication tag and key version before returning plaintext.
    Rejects modified or corrupted ciphertext.
    """
    if not is_encrypted(envelope):
        raise DecryptionError("Payload is not a valid encrypted envelope.")

    parts = envelope[len(ENVELOPE_PREFIX):].split(":")
    if len(parts) != 4:
        raise DecryptionError("Malformed encryption envelope structure.")

    ver_str, b64_nonce, b64_ct, b64_tag = parts
    if not ver_str.startswith("v") or not ver_str[1:].isdigit():
        raise DecryptionError(f"Invalid key version identifier: {ver_str}")

    version = int(ver_str[1:])
    kr = keyring or get_keyring()
    try:
        key_bytes = kr.get_key(version)
    except KeyManagementError as exc:
        raise DecryptionError(f"Missing key for version {version}: {exc}") from exc

    try:
        nonce = base64.b64decode(b64_nonce)
        ciphertext = base64.b64decode(b64_ct)
        tag = base64.b64decode(b64_tag)
    except Exception as exc:
        raise DecryptionError("Base64 decoding failed for envelope fields.") from exc

    if len(nonce) != NONCE_LENGTH_BYTES:
        raise DecryptionError(f"Invalid nonce length: expected {NONCE_LENGTH_BYTES}, got {len(nonce)}")
    if len(tag) != TAG_LENGTH_BYTES:
        raise DecryptionError(f"Invalid tag length: expected {TAG_LENGTH_BYTES}, got {len(tag)}")

    aesgcm = AESGCM(key_bytes)
    combined = ciphertext + tag

    try:
        plaintext = aesgcm.decrypt(nonce, combined, associated_data)
        return plaintext
    except InvalidTag as exc:
        raise DecryptionError("Decryption failed: authentication tag mismatch or corrupted ciphertext.") from exc


def encrypt_string(
    plaintext: str,
    key_version: int | None = None,
    keyring: KeyRing | None = None,
    associated_data: bytes | None = None,
) -> str:
    """Encrypt a unicode string using AES-256-GCM."""
    if not plaintext:
        return ""
    return encrypt_bytes(
        plaintext.encode("utf-8"),
        key_version=key_version,
        keyring=keyring,
        associated_data=associated_data,
    )


def decrypt_string(
    envelope: str,
    keyring: KeyRing | None = None,
    associated_data: bytes | None = None,
) -> str:
    """Decrypt an encrypted envelope string back to unicode string."""
    if not envelope:
        return ""
    if not is_encrypted(envelope):
        # Plaintext fallback (for backward-compatible reading of pre-migration rows)
        return envelope
    raw = decrypt_bytes(envelope, keyring=keyring, associated_data=associated_data)
    return raw.decode("utf-8")


def is_encrypted(val: str | None) -> bool:
    """Check if a string matches the HISARO AES-256-GCM envelope format."""
    if not val or not isinstance(val, str):
        return False
    return val.startswith(ENVELOPE_PREFIX) and val.count(":") == 4


def rotate_record(
    envelope: str,
    target_version: int | None = None,
    keyring: KeyRing | None = None,
) -> str:
    """Re-encrypt an envelope under the active or target key version."""
    if not is_encrypted(envelope):
        return envelope
    kr = keyring or get_keyring()
    target = target_version or kr.get_active_version()
    # Decrypt with original version key
    plaintext_bytes = decrypt_bytes(envelope, keyring=kr)
    # Encrypt with new version key
    return encrypt_bytes(plaintext_bytes, key_version=target, keyring=kr)


def backup_database_encrypted(
    source_db_path: Path,
    backup_path: Path,
    key_version: int | None = None,
    keyring: KeyRing | None = None,
) -> Path:
    """
    Perform an atomic SQLite backup, encrypt the dump file using AES-256-GCM,
    and write to destination.
    """
    kr = keyring or get_keyring()
    backup_path.parent.mkdir(parents=True, exist_ok=True)

    # 1. Vacuum/Copy to temp clean db
    temp_raw = backup_path.with_suffix(".tmp.raw")
    if temp_raw.exists():
        temp_raw.unlink()

    src_conn = sqlite3.connect(str(source_db_path))
    dst_conn = sqlite3.connect(str(temp_raw))
    with dst_conn:
        src_conn.backup(dst_conn)
    dst_conn.close()
    src_conn.close()

    try:
        raw_bytes = temp_raw.read_bytes()
        encrypted_envelope = encrypt_bytes(raw_bytes, key_version=key_version, keyring=kr)
        backup_path.write_text(encrypted_envelope, encoding="ascii")
        # Restrict permissions
        os.chmod(backup_path, 0o600)
    finally:
        if temp_raw.exists():
            temp_raw.unlink()

    return backup_path


def restore_database_encrypted(
    encrypted_backup_path: Path,
    target_db_path: Path,
    keyring: KeyRing | None = None,
) -> Path:
    """Decrypt an encrypted database backup and restore to target SQLite path."""
    kr = keyring or get_keyring()
    if not encrypted_backup_path.exists():
        raise FileNotFoundError(f"Backup file not found: {encrypted_backup_path}")

    envelope = encrypted_backup_path.read_text(encoding="ascii").strip()
    raw_db_bytes = decrypt_bytes(envelope, keyring=kr)

    target_db_path.parent.mkdir(parents=True, exist_ok=True)
    temp_target = target_db_path.with_suffix(".restore.tmp")
    temp_target.write_bytes(raw_db_bytes)

    # Verify SQLite integrity pragma before replacing
    verify_conn = sqlite3.connect(str(temp_target))
    try:
        check = verify_conn.execute("PRAGMA integrity_check").fetchone()
        if not check or check[0] != "ok":
            raise DecryptionError(f"Corrupted database image restored: {check}")
    finally:
        verify_conn.close()

    if target_db_path.exists():
        # Keep rollback copy
        rollback_copy = target_db_path.with_suffix(".pre_restore.bak")
        target_db_path.replace(rollback_copy)

    temp_target.replace(target_db_path)
    return target_db_path
