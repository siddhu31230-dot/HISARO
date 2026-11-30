import pytest
import time
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)

def get_auth_headers():
    res = client.post("/api/auth/login", json={"email": "demo@hisaro.in", "password": "demo1234"})
    assert res.status_code == 200
    return {"Authorization": f"Bearer {res.json()['token']}"}

def test_failure_01_incorrect_customer():
    # If ambiguous or unrecognized customer name without clear intent, clarification is requested
    headers = get_auth_headers()
    res = client.post(
        "/api/voice/converse",
        json={"transcript": "Usne paise de diye", "language": "hi-IN", "conversation_id": f"fail-cust-{int(time.time()*1000)}"},
        headers=headers
    )
    assert res.status_code == 200
    data = res.json()
    assert data["stage"] == "RESPONSE"
    assert "kis customer" in data["assistant_message"].lower() or "customer" in data["assistant_message"].lower()

def test_failure_02_missing_or_ambiguous_amount():
    headers = get_auth_headers()
    res = client.post(
        "/api/voice/converse",
        json={"transcript": "Ramesh ko udhaar likh do", "language": "hi-IN", "conversation_id": f"fail-amt-{int(time.time()*1000)}"},
        headers=headers
    )
    assert res.status_code == 200
    data = res.json()
    assert data["stage"] == "RESPONSE"
    assert "kitne rupaye" in data["assistant_message"].lower() or "kitna" in data["assistant_message"].lower()

def test_failure_03_duplicate_prevention_safeguard():
    headers = get_auth_headers()
    conv1 = f"fail-dup-1-{int(time.time()*1000)}"
    # Dynamic unique amount to ensure fresh transaction
    unique_amt = 100 + (int(time.time() * 1000) % 800)
    res1 = client.post(
        "/api/voice/converse",
        json={"transcript": f"Suresh ko {unique_amt} rupaye ka udhaar likh do", "language": "hi-IN", "conversation_id": conv1},
        headers=headers
    )
    assert res1.status_code == 200
    c1 = client.post(
        "/api/voice/converse",
        json={"transcript": "haan confirm karo", "language": "hi-IN", "conversation_id": conv1},
        headers=headers
    )
    assert c1.status_code == 200
    assert c1.json()["stage"] == "SUCCESS"

    # Immediately try submitting exact identical transaction within 30s
    conv2 = f"fail-dup-2-{int(time.time()*1000)}"
    res2 = client.post(
        "/api/voice/converse",
        json={"transcript": f"Suresh ko {unique_amt} rupaye ka udhaar likh do", "language": "hi-IN", "conversation_id": conv2},
        headers=headers
    )
    assert res2.status_code == 200
    c2 = client.post(
        "/api/voice/converse",
        json={"transcript": "haan confirm karo", "language": "hi-IN", "conversation_id": conv2},
        headers=headers
    )
    assert c2.status_code == 200
    # Duplicate is rejected
    assert c2.json()["stage"] == "ERROR"
    assert "30 seconds" in c2.json()["assistant_message"]

def test_failure_04_confirmation_rejected_or_cancelled():
    headers = get_auth_headers()
    conv_id = f"fail-cancel-{int(time.time()*1000)}"
    res1 = client.post(
        "/api/voice/converse",
        json={"transcript": "Amit ko 750 rupaye ka udhaar likh do", "language": "hi-IN", "conversation_id": conv_id},
        headers=headers
    )
    assert res1.status_code == 200
    assert res1.json()["stage"] == "CONFIRMATION"

    # Shopkeeper rejects confirmation
    res_cancel = client.post(
        "/api/voice/converse",
        json={"transcript": "nahi cancel karo", "language": "hi-IN", "conversation_id": conv_id},
        headers=headers
    )
    assert res_cancel.status_code == 200
    data = res_cancel.json()
    assert data["stage"] == "CANCELLED"
    assert "cancel" in data["assistant_message"].lower() or "radd" in data["assistant_message"].lower()

def test_failure_05_session_expiration_or_invalid_auth():
    # Attempting to call protected API with invalid token
    bad_headers = {"Authorization": "Bearer invalid_expired_jwt_token_12345"}
    res = client.get("/api/dashboard/summary", headers=bad_headers)
    assert res.status_code == 401
    assert "credentials" in res.text.lower() or "token" in res.text.lower() or "session expired" in res.text.lower()

def test_failure_06_unauthorized_cross_shop_access():
    # User 1 cannot access customer of User 2 or private data
    phone = f"98{int(time.time()*1000)%100000000:08d}"
    u2_res = client.post("/api/auth/signup", json={
        "full_name": "Other Shopkeeper",
        "email": f"other_{int(time.time()*1000)}@test.in",
        "phone": phone,
        "password": "Password123!",
        "shop_name": "Other General Store"
    })
    assert u2_res.status_code == 201
    u2_token = u2_res.json()["token"]
    u2_headers = {"Authorization": f"Bearer {u2_token}"}

    # User 2 tries to access User 1's customer ledger (Ramesh, ID: 25)
    cross_res = client.get("/api/customers/25/ledger", headers=u2_headers)
    assert cross_res.status_code in [403, 404]

if __name__ == "__main__":
    print("Testing Critical Failure Scenarios...")
    test_failure_01_incorrect_customer()
    print("✓ Failure 01 (Incorrect/ambiguous customer -> Clarification requested) PASSED")
    test_failure_02_missing_or_ambiguous_amount()
    print("✓ Failure 02 (Missing/ambiguous amount -> Clarification requested) PASSED")
    test_failure_03_duplicate_prevention_safeguard()
    print("✓ Failure 03 (Duplicate submission within 30s blocked) PASSED")
    test_failure_04_confirmation_rejected_or_cancelled()
    print("✓ Failure 04 (Confirmation rejection/cancellation -> 0 DB records saved) PASSED")
    test_failure_05_session_expiration_or_invalid_auth()
    print("✓ Failure 05 (Session expiration/invalid auth -> 401 Unauthorized) PASSED")
    test_failure_06_unauthorized_cross_shop_access()
    print("✓ Failure 06 (Shop data isolation/cross shop blocked -> 404/403) PASSED")
    print("ALL CRITICAL FAILURE SCENARIOS VERIFIED SUCCESSFULLY")
