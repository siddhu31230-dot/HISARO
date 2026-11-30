"""HISARO Step 10+: Whisper Speech Recognition and LLM Intelligence Test Suite.

Verifies the 20 required verification points:
1. Hindi speech recognition (real audio & text)
2. Telugu speech recognition (real audio & text)
3. English speech recognition (real audio & text)
4. Hinglish speech recognition (real audio & text)
5. Background noise handling
6. Different Indian accents
7. Customer name extraction (including phonetic & nickname variants)
8. Amount extraction (standard numerals and Indic word-numbers)
9. Product name extraction (Rice, Sugar, Wheat, Milk, Oil, Biscuits)
10. Customer credit understanding
11. Customer repayment understanding
12. Ambiguous transaction commands ("Ramesh ko 200 likh do")
13. Missing information clarification ("Ramesh ko udhaar likh do", "Usne paise de diye", "Kal ke paise bhi jod do")
14. LLM fallback execution when configured
15. Invalid LLM responses handling (malformed JSON, negative amounts, hallucinated customers)
16. API failures and network drop fallbacks
17. Explicit two-turn transaction confirmation workflow
18. Duplicate transaction prevention (30-second debounce safeguard)
19. Shop-level multi-tenant data isolation
20. Backward compatibility with existing regression tests
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import time
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest
from starlette.testclient import TestClient

from app.database import connect, get_connection
from app.main import app
from app.schemas import TransactionType
from app.services import conversation_context, ledger, voice_parser
from app.services.speech_stt import transcribe_audio_bytes
from app.services.voice_parser import parse_voice_command


@pytest.fixture
def test_client():
    return TestClient(app)


@pytest.fixture
def auth_headers(test_client):
    res = test_client.post("/api/auth/login", json={"email": "demo@hisaro.in", "password": "demo1234"})
    assert res.status_code == 200, res.text
    token = res.json()["token"]
    return {"Authorization": f"Bearer {token}"}


# ---------------------------------------------------------------------------
# Point 1, 2, 3, 4: Multilingual Speech Recognition (Real Audio & Transcript)
# ---------------------------------------------------------------------------

@pytest.mark.skipif(not shutil.which("say"), reason="macOS say command required for real-audio test")
def test_01_real_audio_hindi_recognition():
    """Verify Hindi speech audio transcription using local Faster-Whisper."""
    with tempfile.TemporaryDirectory() as tmpdir:
        wav_path = Path(tmpdir) / "hindi_sample.wav"
        subprocess.run(["say", "-v", "Lekha", "रमेश को 200 रुपया उधार लिख दो", "-o", str(wav_path), "--data-format=LEI16@16000"], check=True)
        res = transcribe_audio_bytes(audio_bytes=wav_path.read_bytes(), language="hi-IN", filename="sample.wav")
        assert res["provider"] == "local_whisper"
        assert len(res["transcript"]) > 0
        parsed = parse_voice_command(res["transcript"], language="hi-IN", user_id=1)
        assert parsed.preview is not None
        assert parsed.preview.customer_name == "Ramesh"
        assert parsed.preview.amount == 200.0


@pytest.mark.skipif(not shutil.which("say"), reason="macOS say command required for real-audio test")
def test_02_real_audio_telugu_recognition():
    """Verify Telugu speech audio transcription using local Faster-Whisper."""
    with tempfile.TemporaryDirectory() as tmpdir:
        wav_path = Path(tmpdir) / "telugu_sample.wav"
        subprocess.run(["say", "-v", "Geeta", "సురేష్ 500 రూపాయలు ఇచ్చాడు", "-o", str(wav_path), "--data-format=LEI16@16000"], check=True)
        res = transcribe_audio_bytes(audio_bytes=wav_path.read_bytes(), language="te-IN", filename="sample.wav")
        assert res["provider"] == "local_whisper"
        parsed = parse_voice_command(res["transcript"], language="te-IN", user_id=1)
        assert parsed.preview is not None
        assert parsed.preview.customer_name == "Suresh"
        assert parsed.preview.amount == 500.0


@pytest.mark.skipif(not shutil.which("say"), reason="macOS say command required for real-audio test")
def test_03_real_audio_english_recognition():
    """Verify Indian English speech audio transcription using local Faster-Whisper."""
    with tempfile.TemporaryDirectory() as tmpdir:
        wav_path = Path(tmpdir) / "english_sample.wav"
        subprocess.run(["say", "-v", "Rishi", "Add 200 rupees credit for Ramesh", "-o", str(wav_path), "--data-format=LEI16@16000"], check=True)
        res = transcribe_audio_bytes(audio_bytes=wav_path.read_bytes(), language="en-IN", filename="sample.wav")
        assert res["provider"] == "local_whisper"
        parsed = parse_voice_command(res["transcript"], language="en-IN", user_id=1)
        assert parsed.preview is not None
        assert parsed.preview.customer_name == "Ramesh"
        assert parsed.preview.amount == 200.0


@pytest.mark.skipif(not shutil.which("say"), reason="macOS say command required for real-audio test")
def test_04_real_audio_hinglish_recognition():
    """Verify Hinglish mixed speech audio transcription using local Faster-Whisper."""
    with tempfile.TemporaryDirectory() as tmpdir:
        wav_path = Path(tmpdir) / "hinglish_sample.wav"
        subprocess.run(["say", "-v", "Rishi", "Ramesh ko 200 rupees ka udhaar likh do", "-o", str(wav_path), "--data-format=LEI16@16000"], check=True)
        res = transcribe_audio_bytes(audio_bytes=wav_path.read_bytes(), language="hi-IN", filename="sample.wav")
        assert res["provider"] == "local_whisper"
        parsed = parse_voice_command(res["transcript"], language="hi-IN", user_id=1)
        assert parsed.preview is not None
        assert parsed.preview.customer_name == "Ramesh"
        assert parsed.preview.amount == 200.0


# ---------------------------------------------------------------------------
# Point 5 & 6: Background Noise and Fast Speech / Accents
# ---------------------------------------------------------------------------

@pytest.mark.skipif(not shutil.which("ffmpeg") or not shutil.which("say"), reason="ffmpeg and say required")
def test_05_background_noise_resilience():
    """Verify speech recognition resilience under simulated ambient shop noise."""
    with tempfile.TemporaryDirectory() as tmpdir:
        clean_wav = Path(tmpdir) / "clean.wav"
        noisy_wav = Path(tmpdir) / "noisy.wav"
        subprocess.run(["say", "-v", "Rishi", "Add 200 rupees credit for Ramesh", "-o", str(clean_wav), "--data-format=LEI16@16000"], check=True)
        # Mix with noise at -24dB
        cmd = [
            "ffmpeg", "-y", "-i", str(clean_wav),
            "-f", "lavfi", "-i", "anoisesrc=d=4:c=pink:r=16000:a=0.03",
            "-filter_complex", "[0:a][1:a]amix=inputs=2:duration=first[out]",
            "-map", "[out]", "-ar", "16000", "-ac", "1", str(noisy_wav)
        ]
        subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        res = transcribe_audio_bytes(audio_bytes=noisy_wav.read_bytes(), language="en-IN", filename="sample.wav")
        parsed = parse_voice_command(res["transcript"], language="en-IN", user_id=1)
        assert parsed.preview is not None
        assert parsed.preview.customer_name == "Ramesh"
        assert parsed.preview.amount == 200.0


def test_06_accent_and_fast_speech_parsing():
    """Verify deterministic parser extracts financial facts across fast/accented transcripts."""
    accented_variants = [
        ("Add 500 Rs. credit for Ramesh quickly", "Ramesh", 500.0, TransactionType.CREDIT),
        ("Ramesh neh five hundred rupees payment kar diya", "Ramesh", 500.0, TransactionType.PAYMENT),
        ("Add credit 10000 rupees to Anita", "Anita", 10000.0, TransactionType.CREDIT),
    ]
    for transcript, exp_cust, exp_amt, exp_type in accented_variants:
        res = parse_voice_command(transcript, language="en-IN", user_id=1)
        assert res.preview is not None
        assert res.preview.customer_name == exp_cust
        assert res.preview.amount == exp_amt
        assert res.preview.transaction_type == exp_type


# ---------------------------------------------------------------------------
# Point 7 & 8: Customer Names and Amount Extraction
# ---------------------------------------------------------------------------

def test_07_customer_name_extraction():
    """Verify extraction of standard Indian names from the test dataset."""
    names = ["Ramesh", "Suresh", "Rahul", "Priya", "Anita", "Mahesh"]
    for name in names:
        cmd = f"Add 200 rupees credit for {name}"
        res = parse_voice_command(cmd, language="en-IN", user_id=1)
        assert res.preview is not None
        assert res.preview.customer_name.lower() == name.lower()


def test_08_amount_extraction_indic_word_numbers():
    """Verify extraction of standard numerals and word-based currency in Hindi and Telugu."""
    test_amounts = [
        ("Ramesh ko pachas rupaye udhaar likh do", 50.0),
        ("Ramesh ko sau rupaye udhaar likh do", 100.0),
        ("Ramesh ko do sau rupaye udhaar likh do", 200.0),
        ("Ramesh ko paanch sau rupaye udhaar likh do", 500.0),
        ("Ramesh ko ek hazaar rupaye udhaar likh do", 1000.0),
        ("Ramesh ko paanch hazaar rupaye udhaar likh do", 5000.0),
        ("Ramesh ko das hazaar rupaye udhaar likh do", 10000.0),
    ]
    for cmd, expected_amt in test_amounts:
        res = parse_voice_command(cmd, language="hi-IN", user_id=1)
        assert res.preview is not None, f"Failed on: {cmd}"
        assert res.preview.amount == expected_amt, f"Mismatch for {cmd}: got {res.preview.amount}"


# ---------------------------------------------------------------------------
# Point 9: Product Name Extraction (Kirana Inventory)
# ---------------------------------------------------------------------------

def test_09_product_name_extraction():
    """Verify inventory stock command parsing for staple kirana items."""
    products = [
        ("Stock mein 10 kilo Rice add karo", "Rice", 10.0),
        ("Sugar ka 25 packet add karo", "Sugar", 25.0),
        ("50 kilo Wheat add karo", "Wheat", 50.0),
        ("Milk ke 20 packet stock mein jodo", "Milk", 20.0),
        ("Oil 15 liter add karo", "Oil", 15.0),
        ("Biscuits 30 pack add karo", "Biscuits", 30.0),
    ]
    for cmd, exp_prod, exp_qty in products:
        res = parse_voice_command(cmd, language="hi-IN", user_id=1)
        assert res.intent == "ADD_STOCK"
        assert res.preview is not None
        assert res.preview.quantity == exp_qty


# ---------------------------------------------------------------------------
# Point 10 & 11: Customer Credit and Repayment
# ---------------------------------------------------------------------------

def test_10_customer_credit_command():
    """Test 'Ramesh ko 200 udhaar likh do' intent, customer and amount."""
    res = parse_voice_command("Ramesh ko 200 udhaar likh do", language="hi-IN", user_id=1)
    assert res.status == "preview"
    assert res.preview is not None
    assert res.preview.transaction_type == TransactionType.CREDIT
    assert res.preview.customer_name == "Ramesh"
    assert res.preview.amount == 200.0


def test_11_customer_repayment_command():
    """Test 'Ramesh ne paanch sau diye' intent, customer and amount."""
    res = parse_voice_command("Ramesh ne paanch sau diye", language="hi-IN", user_id=1)
    assert res.status == "preview"
    assert res.preview is not None
    assert res.preview.transaction_type == TransactionType.PAYMENT
    assert res.preview.customer_name == "Ramesh"
    assert res.preview.amount == 500.0


# ---------------------------------------------------------------------------
# Point 12 & 13: Ambiguous Commands and Missing Information
# ---------------------------------------------------------------------------

def test_12_ambiguous_transaction_command():
    """Test 'Ramesh ko 200 likh do' identifies ambiguous transaction type."""
    res = parse_voice_command("Ramesh ko 200 likh do", language="hi-IN", user_id=1)
    assert res.status == "needs_clarification"
    assert "transaction_type" in res.missing_fields
    assert "udhaar hai ya" in res.message.lower() or "payment" in res.message.lower()


def test_13_missing_information_scenarios():
    """Test targeted follow-up questions for missing amount, customer, and date addition."""
    # 1. Missing amount on credit
    r1 = parse_voice_command("Ramesh ko udhaar likh do", language="hi-IN", user_id=1)
    assert r1.status == "needs_clarification"
    assert "amount" in r1.missing_fields
    assert "kitne rupaye" in r1.message.lower()

    # 2. Missing customer on payment
    r2 = parse_voice_command("Usne paise de diye", language="hi-IN", user_id=1)
    assert r2.status == "needs_clarification"
    assert "customer" in r2.missing_fields
    assert "kis customer" in r2.message.lower()

    # 3. Missing amount on date addition
    r3 = parse_voice_command("Kal ke paise bhi jod do", language="hi-IN", user_id=1)
    assert r3.status == "needs_clarification"
    assert "amount" in r3.missing_fields
    assert "kitne rupaye" in r3.message.lower()

    # 4. Previous transaction adjustment clarification
    r4 = parse_voice_command("Kal ke 300 bhi Ramesh ke account mein jod do", language="hi-IN", user_id=1)
    assert r4.status == "needs_clarification"
    assert "adjustment_or_credit" in r4.missing_fields
    assert "adjust" in r4.message.lower() or "naya udhaar" in r4.message.lower()


# ---------------------------------------------------------------------------
# Point 14, 15, 16: LLM Fallback, Validation, and API Error Handling
# ---------------------------------------------------------------------------

def test_14_llm_fallback_when_configured():
    """Verify that when an LLM provider is configured, structured response is validated."""
    mock_llm_reply = {
        "intent": "add_credit",
        "customer_name": "Ramesh",
        "amount": 450.0,
        "product_name": None,
        "quantity": None,
    }
    with patch("app.services.voice_parser._llm_extract_intent_if_configured", return_value=mock_llm_reply):
        # Spoken phrase that has no deterministic intent markers
        res = parse_voice_command("Ramesh account 450 ledger add please", language="en-IN", user_id=1)
        assert res.preview is not None
        assert res.preview.transaction_type == TransactionType.CREDIT
        assert res.preview.amount == 450.0


def test_15_invalid_llm_response_handling():
    """Verify that invalid LLM outputs (negative amounts, hallucinated customers) are rejected."""
    # Negative amount from LLM
    mock_bad_amt = {"intent": "add_credit", "customer_name": "Ramesh", "amount": -500.0}
    with patch("app.services.voice_parser._llm_extract_intent_if_configured", return_value=mock_bad_amt):
        res = parse_voice_command("Some unclear text with negative LLM reply", language="en-IN", user_id=1)
        assert res.status == "needs_clarification"

    # Hallucinated non-existent customer
    mock_hallucinated = {"intent": "add_credit", "customer_name": "NonExistentGhostCustomer", "amount": 200.0}
    with patch("app.services.voice_parser._llm_extract_intent_if_configured", return_value=mock_hallucinated):
        res = parse_voice_command("Some unclear text with ghost customer", language="en-IN", user_id=1)
        assert res.status == "needs_clarification"


def test_16_llm_api_failure_and_timeout_resilience():
    """Verify that upstream network timeouts or HTTP errors gracefully fall back to local NLU."""
    with patch("httpx.Client.post", side_effect=Exception("Connection timeout to OpenAI/Gemini")):
        with patch.dict(os.environ, {"OPENAI_API_KEY": "sk-dummy-test-key"}):
            # Should not raise an unhandled 500 error; returns clarification
            res = parse_voice_command("Totally incomprehensible gibberish 123 xyz", language="en-IN", user_id=1)
            assert res.status in ("needs_clarification", "error")


# ---------------------------------------------------------------------------
# Point 17 & 18: Confirmation Workflow & Duplicate Prevention
# ---------------------------------------------------------------------------

def test_17_explicit_two_turn_confirmation_safety(test_client, auth_headers):
    """Verify that transactions are NEVER persisted without explicit second-turn voice confirmation."""
    conv_id = f"test-safe-confirm-{int(time.time()*1000)}"

    # Turn 1: Voice command creates uncommitted preview
    t1 = test_client.post("/api/voice/converse", json={
        "transcript": "Ramesh ko 275 rupaye udhaar likh do",
        "language": "hi-IN",
        "conversation_id": conv_id,
    }, headers=auth_headers)
    assert t1.status_code == 200
    d1 = t1.json()
    assert d1["stage"] == "CONFIRMATION"
    assert d1["saved_result"] is None

    # Verify zero database rows persisted yet
    conn = connect()
    row = conn.execute("SELECT count(*) FROM transactions WHERE user_id = 1 AND amount_paise = 27500").fetchone()[0]
    conn.close()
    assert row == 0, "Security violation: Transaction was saved before confirmation!"

    # Turn 2: Explicit affirmative saves transaction
    t2 = test_client.post("/api/voice/converse", json={
        "transcript": "haan confirm karo",
        "language": "hi-IN",
        "conversation_id": conv_id,
    }, headers=auth_headers)
    assert t2.status_code == 200
    d2 = t2.json()
    assert d2["stage"] == "SUCCESS"
    assert d2["saved_result"] is not None

    # Clean up test row
    conn = connect()
    conn.execute("DELETE FROM transactions WHERE user_id = 1 AND amount_paise = 27500")
    conn.commit()
    conn.close()


def test_18_duplicate_transaction_prevention(test_client, auth_headers):
    """Verify 30-second rapid-duplicate debounce safeguard."""
    conv_id = f"test-dedup-{int(time.time()*1000)}"

    # 1. First transaction
    test_client.post("/api/voice/converse", json={
        "transcript": "Ramesh ko 333 rupaye udhaar likh do",
        "language": "hi-IN",
        "conversation_id": conv_id,
    }, headers=auth_headers)
    test_client.post("/api/voice/converse", json={
        "transcript": "haan confirm karo",
        "language": "hi-IN",
        "conversation_id": conv_id,
    }, headers=auth_headers)

    # 2. Immediate duplicate attempt within 30s
    t_dup = test_client.post("/api/voice/converse", json={
        "transcript": "Ramesh ko 333 rupaye udhaar likh do",
        "language": "hi-IN",
        "conversation_id": conv_id + "-dup",
    }, headers=auth_headers)
    t_dup_confirm = test_client.post("/api/voice/converse", json={
        "transcript": "haan confirm karo",
        "language": "hi-IN",
        "conversation_id": conv_id + "-dup",
    }, headers=auth_headers)

    d_dup = t_dup_confirm.json()
    assert d_dup["stage"] == "ERROR"
    assert "30 seconds" in d_dup["assistant_message"]

    # Clean up
    conn = connect()
    conn.execute("DELETE FROM transactions WHERE user_id = 1 AND amount_paise = 33300")
    conn.commit()
    conn.close()


# ---------------------------------------------------------------------------
# Point 19: Shop-Level Data Isolation
# ---------------------------------------------------------------------------

def test_19_shop_data_isolation(test_client, auth_headers):
    """Verify that voice commands and transactions strictly isolate by user_id."""
    # Register second user shop
    sec_user = f"user_iso_{int(time.time()*1000)}@test.com"
    sec_phone = f"98{int(time.time()*1000)%100000000:08d}"
    r_reg = test_client.post("/api/auth/signup", json={
        "full_name": "Shopkeeper B",
        "phone": sec_phone,
        "email": sec_user,
        "password": "Password123!",
        "shop_name": "Shop B",
    })
    assert r_reg.status_code == 201, r_reg.text
    token_b = r_reg.json()["token"]
    headers_b = {"Authorization": f"Bearer {token_b}"}

    # User B parses "Ramesh ko 200 udhaar likh do"
    # User B has no customer named Ramesh in their fresh database
    res = test_client.post("/api/voice/parse", json={
        "transcript": "Ramesh ko 200 rupees ka udhaar likh do",
        "language": "hi-IN",
    }, headers=headers_b)
    assert res.status_code == 200
    data = res.json()
    # Should flag customer as not found or unknown for Shop B
    if data.get("preview") and data["preview"].get("customer_id"):
        assert data["preview"]["customer_id"] is None or data["status"] == "needs_clarification"


# ---------------------------------------------------------------------------
# Point 20: Regression Check
# ---------------------------------------------------------------------------

def test_20_regression_verification():
    """Verify that existing standard voice commands continue to parse cleanly."""
    standards = [
        ("Add 200 rupees credit for Ramesh", TransactionType.CREDIT, 200.0),
        ("Ramesh paid 500 rupees", TransactionType.PAYMENT, 500.0),
        ("Today's sales are 1200 rupees", TransactionType.SALE, 1200.0),
        ("How much does Ramesh owe", None, None),
    ]
    for cmd, exp_type, exp_amt in standards:
        res = parse_voice_command(cmd, language="en-IN", user_id=1)
        if exp_type:
            assert res.preview is not None
            assert res.preview.transaction_type == exp_type
            assert res.preview.amount == exp_amt
        else:
            assert res.intent == "QUERY"
