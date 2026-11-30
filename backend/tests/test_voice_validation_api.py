import pytest
from pathlib import Path
from fastapi.testclient import TestClient
from app.main import app
from app.database import connect

client = TestClient(app)

def test_voice_validation_flow():
    # 1. Login
    l = client.post("/api/auth/login", json={"email": "demo@hisaro.in", "password": "demo1234"}).json()
    token = l["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # 2. Protocol status
    res = client.get("/api/voice/validation/protocol", headers=headers)
    assert res.status_code == 200
    proto = res.json()
    assert len(proto["participants"]) == 5
    assert len(proto["tests"]) == 20
    assert proto["summary"]["pending_count"] >= 0

    # 3. Consent check: Missing or false consent returns 400
    dummy_audio = b"\x00\x00" * 800
    res_no_consent = client.post(
        "/api/voice/validation/record",
        data={"consent_obtained": "false", "expected_transcript": "test"},
        files={"audio": ("test.webm", dummy_audio, "audio/webm")},
        headers=headers
    )
    assert res_no_consent.status_code == 400
    assert "consent" in res_no_consent.json()["detail"]["message"].lower()

    # 4. Check database row count before validation
    conn = connect()
    tx_count_before = conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0]

    # 5. Evaluate real audio with consent
    audio_file = Path("backend/tests/test_audio/hi_sample_1.wav")
    if audio_file.exists():
        audio_bytes = audio_file.read_bytes()
        res_eval = client.post(
            "/api/voice/validation/record",
            data={
                "test_id": "TEST-H1",
                "participant_name": "Rajesh Sharma",
                "shop_name": "Sharma Daily Kirana",
                "language": "hi-IN",
                "expected_transcript": "Ramesh ko 200 rupaye ka udhaar likh do",
                "expected_customer": "Ramesh",
                "expected_amount": "200.0",
                "expected_intent": "CREDIT",
                "consent_obtained": "true",
            },
            files={"audio": ("hi_human_sample.wav", audio_bytes, "audio/wav")},
            headers=headers
        )
        assert res_eval.status_code == 200
        data = res_eval.json()
        assert data["audio_source"] == "human"
        assert data["consent_obtained"] is True
        assert data["latency_ms"] is not None
        assert data["actual_transcript"] is not None
        assert "audio_filename" in data

        # 6. Verify zero financial transactions saved
        tx_count_after = conn.execute("SELECT COUNT(*) FROM transactions").fetchone()[0]
        assert tx_count_before == tx_count_after, "Validation test must NOT write to real transactions!"

        # 7. Check audio streaming endpoint
        stream_res = client.get(f"/api/voice/validation/audio/{data['audio_filename']}")
        assert stream_res.status_code == 200
        assert len(stream_res.content) > 0

    # 8. Check report endpoint
    rep_res = client.get("/api/voice/validation/report", headers=headers)
    assert rep_res.status_code == 200
    assert "Consenting Kirana Shopkeeper Participants" in rep_res.text

    print("HUMAN VOICE VALIDATION API TESTS PASSED SUCCESSFULLY")

if __name__ == "__main__":
    test_voice_validation_flow()
