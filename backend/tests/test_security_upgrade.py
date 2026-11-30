"""Comprehensive security test suite covering all 16 domains required by HISARO Security Upgrade."""

from __future__ import annotations

import base64
import os
import sqlite3
import time
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.database import connect, get_connection, hash_password, init_db, verify_password
from app.main import app
from app.services.crypto import (
    DecryptionError,
    KeyManagementError,
    KeyRing,
    backup_database_encrypted,
    decrypt_string,
    encrypt_string,
    generate_key_256,
    is_encrypted,
    restore_database_encrypted,
    rotate_record,
)
from app.services.rate_limiter import AUTH_RATE_LIMITER, RateLimiter


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_security.db"
    monkeypatch.setenv("HISARO_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


# ==============================================================================
# 1. Encryption and Decryption (AES-256-GCM)
# ==============================================================================
def test_01_aes_gcm_encryption_and_decryption() -> None:
    plaintext = "Sensitive Udhaar agreement: Ramesh owes ₹1,500 due on 5th Dec."
    envelope = encrypt_string(plaintext)
    assert is_encrypted(envelope)
    assert envelope.startswith("enc:v")
    parts = envelope.split(":")
    assert len(parts) == 5  # enc, version, nonce, ciphertext, tag

    # Decrypt and verify
    decrypted = decrypt_string(envelope)
    assert decrypted == plaintext


# ==============================================================================
# 2. Invalid Encryption Keys
# ==============================================================================
def test_02_invalid_encryption_keys() -> None:
    kr = KeyRing()
    # Try adding key with invalid length (< 32 bytes)
    with pytest.raises(KeyManagementError):
        kr.add_key(2, b"too_short_key_16b")

    # Try decrypting an envelope whose key version does not exist
    fake_envelope = "enc:v99:123456789012:abcdef==:1234567890123456"
    with pytest.raises(DecryptionError):
        decrypt_string(fake_envelope, keyring=kr)


# ==============================================================================
# 3. Modified Ciphertext and Authentication Tags (Tamper Resistance)
# ==============================================================================
def test_03_modified_ciphertext_and_auth_tags() -> None:
    original = "Confidential business invoice #9921"
    envelope = encrypt_string(original)
    parts = envelope.split(":")

    # 1. Corrupt ciphertext
    corrupt_ct = parts[3][:-4] + "AAAA"
    tampered_ct_envelope = f"{parts[0]}:{parts[1]}:{parts[2]}:{corrupt_ct}:{parts[4]}"
    with pytest.raises(DecryptionError):
        decrypt_string(tampered_ct_envelope)

    # 2. Corrupt authentication tag
    corrupt_tag = "BBBB" + parts[4][4:]
    tampered_tag_envelope = f"{parts[0]}:{parts[1]}:{parts[2]}:{parts[3]}:{corrupt_tag}"
    with pytest.raises(DecryptionError):
        decrypt_string(tampered_tag_envelope)


# ==============================================================================
# 4. Nonce Uniqueness (96 bits)
# ==============================================================================
def test_04_nonce_uniqueness() -> None:
    nonces = set()
    num_samples = 2000
    for _ in range(num_samples):
        env = encrypt_string("constant payload")
        parts = env.split(":")
        nonce_b64 = parts[2]
        nonce_bytes = base64.b64decode(nonce_b64)
        assert len(nonce_bytes) == 12  # Exactly 96 bits
        nonces.add(nonce_b64)

    assert len(nonces) == num_samples, "Every encryption operation must use a unique 96-bit nonce"


# ==============================================================================
# 5. Key Rotation and Record Migration
# ==============================================================================
def test_05_key_rotation_and_migration() -> None:
    kr = KeyRing()
    key_v1 = generate_key_256()
    kr.add_key(1, key_v1, set_active=True)

    text = "Secret customer loan notes under key v1"
    env_v1 = encrypt_string(text, keyring=kr)
    assert env_v1.startswith("enc:v1:")

    # Rotate to version 2
    key_v2 = generate_key_256()
    kr.add_key(2, key_v2, set_active=True)

    # Re-encrypt record under active version (v2)
    env_v2 = rotate_record(env_v1, target_version=2, keyring=kr)
    assert env_v2.startswith("enc:v2:")

    # Both keys in keyring can decrypt their respective envelopes
    assert decrypt_string(env_v1, keyring=kr) == text
    assert decrypt_string(env_v2, keyring=kr) == text


# ==============================================================================
# 6. Unauthenticated Access (Strict Mode)
# ==============================================================================
def test_06_unauthenticated_access_strict(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HISARO_STRICT_AUTH", "true")

    # Protected endpoints must reject unauthenticated requests with 401
    res1 = client.get("/api/dashboard")
    assert res1.status_code == 401
    assert res1.json()["detail"]["code"] == "UNAUTHORIZED"

    res2 = client.get("/api/customers")
    assert res2.status_code == 401

    res3 = client.get("/api/reports")
    assert res3.status_code == 401


# ==============================================================================
# 7. Unauthorized Access (Malformed / Forged Token)
# ==============================================================================
def test_07_unauthorized_access_invalid_token(client: TestClient) -> None:
    # Malformed headers
    res1 = client.get("/api/dashboard", headers={"Authorization": "InvalidScheme token123"})
    assert res1.status_code == 401

    res2 = client.get("/api/dashboard", headers={"Authorization": "Bearer non_existent_token_999"})
    assert res2.status_code == 401
    assert res2.json()["detail"]["code"] == "UNAUTHORIZED"


# ==============================================================================
# 8. Cross-Shop Data Access & IDOR Prevention
# ==============================================================================
def test_08_cross_shop_data_access_idor(client: TestClient) -> None:
    ts = int(time.time() * 1000) % 100000000
    # Signup Shopkeeper A
    u_a = client.post("/api/auth/signup", json={
        "full_name": "Shop A Owner",
        "phone": f"92{ts:08d}"[:10],
        "email": f"shop_a_{ts}@hisaro.test",
        "password": "Password123!",
        "shop_name": "Shop A",
    }).json()
    token_a = u_a["token"]
    h_a = {"Authorization": f"Bearer {token_a}"}

    # Signup Shopkeeper B
    u_b = client.post("/api/auth/signup", json={
        "full_name": "Shop B Owner",
        "phone": f"93{ts:08d}"[:10],
        "email": f"shop_b_{ts}@hisaro.test",
        "password": "Password123!",
        "shop_name": "Shop B",
    }).json()
    token_b = u_b["token"]
    h_b = {"Authorization": f"Bearer {token_b}"}

    # Shop A creates customer "Deepak"
    cust_a = client.post("/api/customers", json={"name": "Deepak", "phone": "9811002233"}, headers=h_a).json()
    assert cust_a["name"] == "Deepak"
    cust_a_id = cust_a["id"]

    # Shop B attempts to access Shop A's customer -> 404 NOT FOUND (IDOR blocked)
    res_idor = client.get(f"/api/customers/{cust_a_id}", headers=h_b)
    assert res_idor.status_code == 404
    assert res_idor.json()["detail"]["code"] == "CUSTOMER_NOT_FOUND"


# ==============================================================================
# 9. SQL Injection Prevention
# ==============================================================================
def test_09_sql_injection_prevention(client: TestClient) -> None:
    u = client.post("/api/auth/demo-login").json()
    h = {"Authorization": f"Bearer {u['token']}"}

    # Injection payload in search query
    sql_payload = "' OR '1'='1' --"
    res = client.get(f"/api/customers?search={sql_payload}", headers=h)
    assert res.status_code == 200
    # Should safely return empty list or normal match, NOT entire database dump
    assert isinstance(res.json(), list)

    # Injection payload in customer creation
    res2 = client.post("/api/customers", json={
        "name": "Injection Test'); DROP TABLE customers; --",
        "phone": "9812345678",
        "notes": "Testing SQL escaping",
    }, headers=h)
    assert res2.status_code == 201
    # Verify customers table still exists and functions normally
    res3 = client.get("/api/customers", headers=h)
    assert res3.status_code == 200


# ==============================================================================
# 10. XSS Prevention and Security Headers
# ==============================================================================
def test_10_xss_prevention_and_security_headers(client: TestClient) -> None:
    res = client.get("/api/health")
    assert res.status_code == 200

    # Verify HTTP security headers are injected
    headers = res.headers
    assert headers.get("x-content-type-options") == "nosniff"
    assert headers.get("x-frame-options") == "DENY"
    assert "default-src 'self'" in headers.get("content-security-policy", "")
    assert headers.get("referrer-policy") == "strict-origin-when-cross-origin"


# ==============================================================================
# 11. Session Expiration
# ==============================================================================
def test_11_session_expiration(client: TestClient, tmp_path: Path) -> None:
    # Login to get valid token
    demo = client.post("/api/auth/demo-login").json()
    token = demo["token"]

    # Manually expire session in database
    expired_time = (datetime.now() - timedelta(hours=1)).isoformat()
    with get_connection() as conn:
        conn.execute("UPDATE sessions SET expires_at = ? WHERE token = ?", (expired_time, token))

    # Request with expired token must be rejected with 401 SESSION_EXPIRED
    res = client.get("/api/dashboard", headers={"Authorization": f"Bearer {token}"})
    assert res.status_code == 401
    assert res.json()["detail"]["code"] == "SESSION_EXPIRED"


# ==============================================================================
# 12. Rate Limiting
# ==============================================================================
def test_12_rate_limiting(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("HISARO_TEST_RATE_LIMIT", "true")
    # Explicitly test RateLimiter logic
    limiter = RateLimiter(max_requests=3, window_seconds=60)
    client_ip = "192.168.1.100"

    assert limiter.is_allowed(client_ip) is True
    assert limiter.is_allowed(client_ip) is True
    assert limiter.is_allowed(client_ip) is True
    # 4th request must be rejected
    assert limiter.is_allowed(client_ip) is False


# ==============================================================================
# 13. Unauthorized Financial Modifications
# ==============================================================================
def test_13_unauthorized_financial_modifications(client: TestClient) -> None:
    ts = int(time.time() * 1000) % 100000000
    # Create Shop A
    u_a = client.post("/api/auth/signup", json={
        "full_name": "Fin Owner A",
        "phone": f"94{ts:08d}"[:10],
        "email": f"fin_a_{ts}@hisaro.test",
        "password": "Password123!",
        "shop_name": "Fin Shop A",
    }).json()
    h_a = {"Authorization": f"Bearer {u_a['token']}"}

    # Create Shop B
    u_b = client.post("/api/auth/signup", json={
        "full_name": "Fin Owner B",
        "phone": f"95{ts:08d}"[:10],
        "email": f"fin_b_{ts}@hisaro.test",
        "password": "Password123!",
        "shop_name": "Fin Shop B",
    }).json()
    h_b = {"Authorization": f"Bearer {u_b['token']}"}

    cust_a = client.post("/api/customers", json={"name": "Karan", "phone": "9988776655"}, headers=h_a).json()

    # Shop B attempts to adjust Shop A's customer balance -> blocked
    bad_adj = client.post(
        f"/api/customers/{cust_a['id']}/adjustments",
        json={"amount": 500.0, "adjustment_type": "CREDIT", "reason": "Hacked credit"},
        headers=h_b,
    )
    assert bad_adj.status_code == 404


# ==============================================================================
# 14. Voice Confirmation Bypass Attempts
# ==============================================================================
def test_14_voice_confirmation_bypass_attempts(client: TestClient) -> None:
    u = client.post("/api/auth/demo-login").json()
    h = {"Authorization": f"Bearer {u['token']}"}

    # Count transactions before voice parse
    txns_before = client.get("/api/transactions", headers=h).json()

    # Voice parse alone must NEVER persist a transaction
    parse_res = client.post("/api/voice/parse", json={
        "transcript": "Ramesh ko 500 rupaye ka udhaar likh do",
        "language": "hi-IN",
    }, headers=h).json()
    assert parse_res["status"] == "preview"

    txns_after = client.get("/api/transactions", headers=h).json()
    assert len(txns_after) == len(txns_before), "Parsing a voice command must never save without explicit confirmation"


# ==============================================================================
# 15. Sensitive Data Leakage
# ==============================================================================
def test_15_sensitive_data_leakage(client: TestClient) -> None:
    ts = int(time.time() * 1000) % 100000000
    u = client.post("/api/auth/signup", json={
        "full_name": "No Leak Owner",
        "phone": f"96{ts:08d}"[:10],
        "email": f"leak_{ts}@hisaro.test",
        "password": "SuperSecretPassword123!",
        "shop_name": "Safe Shop",
    }).json()
    token = u["token"]
    h = {"Authorization": f"Bearer {token}"}

    # 1. /api/auth/me must not leak password_hash
    me_resp = client.get("/api/auth/me", headers=h)
    assert me_resp.status_code == 200
    assert "password_hash" not in me_resp.text
    assert "SuperSecretPassword123!" not in me_resp.text

    # 2. Customers list must not expose raw master encryption keys
    client.post("/api/customers", json={"name": "Confidential Cust", "notes": "Highly secret info"}, headers=h)
    custs = client.get("/api/customers", headers=h).json()
    assert custs[0]["notes"] == "Highly secret info"  # Properly decrypted for the owner
    assert "enc:v" not in custs[0]["notes"]  # Raw envelope not leaked in notes field


# ==============================================================================
# 16. Database Backup Encryption and Restoration
# ==============================================================================
def test_16_database_backup_encryption_and_restoration(tmp_path: Path) -> None:
    source_db = tmp_path / "source.db"
    init_db(source_db)

    # Insert test record
    conn = connect(source_db)
    conn.execute("INSERT INTO customers (user_id, name, name_normalized, notes, created_at, updated_at) VALUES (1, 'BackupTest', 'backuptest', 'Backup Notes', '2026-11-30', '2026-11-30')")
    conn.commit()
    conn.close()

    # Create AES-256-GCM encrypted backup
    backup_file = tmp_path / "backup_hisaro.enc"
    backup_database_encrypted(source_db, backup_file)

    assert backup_file.exists()
    assert backup_file.read_text().startswith("enc:v")  # Encrypted at rest

    # Restore from encrypted backup to a clean location
    restored_db = tmp_path / "restored.db"
    restore_database_encrypted(backup_file, restored_db)

    # Verify integrity and data of restored database
    restored_conn = connect(restored_db)
    row = restored_conn.execute("SELECT name FROM customers WHERE name_normalized = 'backuptest'").fetchone()
    assert row is not None
    assert row["name"] == "BackupTest"
    restored_conn.close()
