"""Comprehensive API and voice-parser integration tests for HISARO."""

from __future__ import annotations

import os
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.database import init_db
from app.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_hisaro.db"
    monkeypatch.setenv("HISARO_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


def test_empty_database_dashboard_and_reports(client: TestClient) -> None:
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["status"] == "ok"

    dash = client.get("/api/dashboard").json()
    assert dash["today_sales"] == 0.0
    assert dash["total_outstanding_udhaar"] == 0.0
    assert dash["payments_collected"] == 0.0
    assert dash["total_customers"] == 0
    assert dash["recent_transactions"] == []
    assert len(dash["monthly_sales_chart"]) == 6

    reports = client.get("/api/reports").json()
    assert reports["summary"]["total_outstanding_credit"] == 0.0
    assert reports["customer_balances"] == []
    assert len(reports["daily_sales"]) == 14
    assert len(reports["weekly_sales"]) == 8
    assert len(reports["monthly_sales"]) == 6


def test_full_hackathon_demonstration_scenario(client: TestClient, tmp_path: Path) -> None:
    # 1. Add customer Ramesh
    res = client.post(
        "/api/customers",
        json={"name": "Ramesh", "phone": "9876543210", "notes": "Regular customer"},
    )
    assert res.status_code == 201
    ramesh = res.json()
    assert ramesh["name"] == "Ramesh"
    assert ramesh["outstanding_balance"] == 0.0

    # 2. Parse voice credit command
    parse_res = client.post(
        "/api/voice/parse",
        json={"transcript": "Ramesh ko 200 rupaye ka udhaar likh do.", "language": "hi-IN"},
    )
    assert parse_res.status_code == 200
    parsed = parse_res.json()
    assert parsed["status"] == "preview"
    assert parsed["intent"] == "CREATE_TRANSACTION"
    preview = parsed["preview"]
    assert preview["transaction_type"] == "CREDIT"
    assert preview["amount"] == 200.0
    assert preview["customer_id"] == ramesh["id"]

    # Nothing saved before explicit confirmation
    assert client.get("/api/transactions").json() == []

    # 3. Confirm transaction
    save_res = client.post(
        "/api/transactions?language=hi-IN",
        json={
            "transaction_type": preview["transaction_type"],
            "amount": preview["amount"],
            "customer_id": preview["customer_id"],
            "description": preview["description"],
            "idempotency_key": preview["idempotency_key"],
            "source": "VOICE",
        },
    )
    assert save_res.status_code == 201
    saved = save_res.json()
    assert saved["amount"] == 200.0
    assert saved["spoken_message"] == "Ramesh ka ₹200 udhaar successfully add ho gaya."
    assert saved["customer_balance"] == 200.0

    # 4. Ask voice query for Ramesh's udhaar
    query_res = client.post(
        "/api/voice/parse",
        json={"transcript": "Ramesh ka total udhaar kitna hai?", "language": "hi-IN"},
    )
    assert query_res.status_code == 200
    q = query_res.json()
    assert q["status"] == "query_result"
    assert q["query_result"]["query_type"] == "CUSTOMER_BALANCE"
    assert "₹200" in q["query_result"]["answer_text"]

    # 5. Record ₹50 payment from Ramesh via voice
    pay_parse = client.post(
        "/api/voice/parse",
        json={"transcript": "Ramesh ne 50 rupaye de diye.", "language": "hi-IN"},
    ).json()
    assert pay_parse["status"] == "preview"
    assert pay_parse["preview"]["transaction_type"] == "PAYMENT"
    assert pay_parse["preview"]["amount"] == 50.0

    pay_save = client.post(
        "/api/transactions?language=hi-IN",
        json={
            "transaction_type": "PAYMENT",
            "amount": 50,
            "customer_id": ramesh["id"],
            "description": pay_parse["preview"]["description"],
            "idempotency_key": pay_parse["preview"]["idempotency_key"],
            "source": "VOICE",
        },
    )
    assert pay_save.status_code == 201
    assert pay_save.json()["customer_balance"] == 150.0

    # 6. Verify ledger & dashboard persistence
    ledger_res = client.get(f"/api/customers/{ramesh['id']}").json()
    assert ledger_res["customer"]["total_credit"] == 200.0
    assert ledger_res["customer"]["total_payments"] == 50.0
    assert ledger_res["customer"]["outstanding_balance"] == 150.0
    assert len(ledger_res["transactions"]) == 2

    dash = client.get("/api/dashboard").json()
    assert dash["total_outstanding_udhaar"] == 150.0
    assert dash["payments_collected"] == 50.0
    assert dash["total_customers"] == 1


def test_multilingual_commands_and_queries(client: TestClient) -> None:
    suresh = client.post("/api/customers", json={"name": "Suresh"}).json()
    ramesh = client.post("/api/customers", json={"name": "Ramesh"}).json()

    # Devanagari credit
    hindi_parse = client.post(
        "/api/voice/parse",
        json={"transcript": "रमेश को 100 रुपये का उधार लिख दो", "language": "hi-IN"},
    ).json()
    assert hindi_parse["status"] == "preview"
    assert hindi_parse["preview"]["transaction_type"] == "CREDIT"
    assert hindi_parse["preview"]["amount"] == 100.0
    assert hindi_parse["preview"]["customer_id"] == ramesh["id"]

    # Telugu transliterated credit
    telugu_parse = client.post(
        "/api/voice/parse",
        json={"transcript": "Suresh ki 300 appu rayandi", "language": "te-IN"},
    ).json()
    assert telugu_parse["status"] == "preview"
    assert telugu_parse["preview"]["transaction_type"] == "CREDIT"
    assert telugu_parse["preview"]["amount"] == 300.0
    assert telugu_parse["preview"]["customer_id"] == suresh["id"]

    # Record Suresh credit and payment
    client.post(
        "/api/transactions",
        json={
            "transaction_type": "CREDIT",
            "amount": 800,
            "customer_id": suresh["id"],
            "source": "VOICE",
        },
    )
    pay_parse = client.post(
        "/api/voice/parse",
        json={"transcript": "Suresh ne 500 rupaye de diye.", "language": "hi-IN"},
    ).json()
    assert pay_parse["status"] == "preview"
    assert pay_parse["preview"]["transaction_type"] == "PAYMENT"
    assert pay_parse["preview"]["amount"] == 500.0

    # Sale parse and save
    sale_parse = client.post(
        "/api/voice/parse",
        json={"transcript": "Aaj 1200 rupaye ki sale hui.", "language": "hi-IN"},
    ).json()
    assert sale_parse["status"] == "preview"
    assert sale_parse["preview"]["transaction_type"] == "SALE"
    assert sale_parse["preview"]["amount"] == 1200.0
    assert sale_parse["preview"]["customer_id"] is None

    sale_save = client.post(
        "/api/transactions",
        json={
            "transaction_type": "SALE",
            "amount": 1200,
            "description": "Today's sale",
            "source": "VOICE",
        },
    )
    assert sale_save.status_code == 201

    # Query today's sales
    sale_q = client.post(
        "/api/voice/parse",
        json={"transcript": "Aaj kitni sale hui?", "language": "hi-IN"},
    ).json()
    assert sale_q["status"] == "query_result"
    assert sale_q["query_result"]["query_type"] == "TODAY_SALES"
    assert sale_q["query_result"]["data"]["today_sales"] == 1200.0

    # Query customers who owe money
    debtors_q = client.post(
        "/api/voice/parse",
        json={"transcript": "Show customers who owe me money.", "language": "en-IN"},
    ).json()
    assert debtors_q["status"] == "query_result"
    assert debtors_q["query_result"]["query_type"] == "OUTSTANDING_CUSTOMERS"
    assert len(debtors_q["query_result"]["data"]["customers"]) == 1
    assert debtors_q["query_result"]["data"]["customers"][0]["name"] == "Suresh"


def test_validation_duplicates_and_safeguards(client: TestClient) -> None:
    ramesh = client.post("/api/customers", json={"name": "Ramesh"}).json()

    # Duplicate customer name rejected
    dup_cust = client.post("/api/customers", json={"name": "ramesh"})
    assert dup_cust.status_code == 409

    # Unknown customer in voice command
    unknown = client.post(
        "/api/voice/parse",
        json={"transcript": "Mahesh ko 200 rupaye ka udhaar likh do.", "language": "hi-IN"},
    ).json()
    assert unknown["status"] == "needs_clarification"
    assert "customer" in unknown["missing_fields"]

    # Missing amount in voice command
    no_amt = client.post(
        "/api/voice/parse",
        json={"transcript": "Ramesh ko udhaar likh do.", "language": "hi-IN"},
    ).json()
    assert no_amt["status"] == "needs_clarification"
    assert "amount" in no_amt["missing_fields"]

    # Negative amount rejected in voice parser and REST API
    neg_voice = client.post(
        "/api/voice/parse",
        json={"transcript": "Ramesh ko -200 rupaye ka udhaar likh do.", "language": "hi-IN"},
    ).json()
    assert neg_voice["status"] == "needs_clarification"
    assert "amount" in neg_voice["missing_fields"]

    neg_api = client.post(
        "/api/transactions",
        json={"transaction_type": "CREDIT", "amount": -50, "customer_id": ramesh["id"]},
    )
    assert neg_api.status_code == 422

    # Idempotency key prevents double submission
    payload = {
        "transaction_type": "CREDIT",
        "amount": 250,
        "customer_id": ramesh["id"],
        "idempotency_key": "idem-unique-1",
    }
    first = client.post("/api/transactions", json=payload)
    assert first.status_code == 201
    second = client.post("/api/transactions", json=payload)
    assert second.status_code == 409

    # Rapid identical transaction without idempotency key is also flagged
    rapid = client.post(
        "/api/transactions",
        json={"transaction_type": "CREDIT", "amount": 250, "customer_id": ramesh["id"]},
    )
    assert rapid.status_code == 409

    # Customer edit
    edited = client.put(
        f"/api/customers/{ramesh['id']}",
        json={"name": "Ramesh Kumar", "phone": "9998887776"},
    )
    assert edited.status_code == 200
    assert edited.json()["name"] == "Ramesh Kumar"

    # Delete safeguard: blocked when transactions exist unless force=true
    blocked_del = client.delete(f"/api/customers/{ramesh['id']}")
    assert blocked_del.status_code == 409

    forced_del = client.delete(f"/api/customers/{ramesh['id']}?force=true")
    assert forced_del.status_code == 200
    assert forced_del.json()["deleted"] is True
    assert client.get(f"/api/customers/{ramesh['id']}").status_code == 404


def test_telugu_script_word_numbers_queries_and_settings(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    db_file = tmp_path / "persist.db"
    monkeypatch.setenv("HISARO_DB_PATH", str(db_file))
    init_db(db_file)

    with TestClient(app) as c1:
        ramesh = c1.post("/api/customers", json={"name": "Ramesh"}).json()

        # Telugu script command
        te_parse = c1.post(
            "/api/voice/parse",
            json={"transcript": "రమేష్ కి 200 రూపాయలు అప్పు రాయండి", "language": "te-IN"},
        ).json()
        assert te_parse["status"] == "preview"
        assert te_parse["preview"]["transaction_type"] == "CREDIT"
        assert te_parse["preview"]["amount"] == 200.0
        assert te_parse["preview"]["customer_id"] == ramesh["id"]

        # Word-based amount ("do sau" = 200)
        word_parse = c1.post(
            "/api/voice/parse",
            json={"transcript": "Ramesh ko do sau rupaye ka udhaar likh do.", "language": "hi-IN"},
        ).json()
        assert word_parse["status"] == "preview"
        assert word_parse["preview"]["amount"] == 200.0

        # Save credit and payment
        c1.post(
            "/api/transactions",
            json={"transaction_type": "CREDIT", "amount": 200, "customer_id": ramesh["id"]},
        )
        c1.post(
            "/api/transactions",
            json={"transaction_type": "PAYMENT", "amount": 50, "customer_id": ramesh["id"]},
        )

        # Shop-wide total udhaar, payments collected, and recent transactions voice queries
        q_total = c1.post(
            "/api/voice/parse",
            json={"transcript": "Total udhaar kitna hai?", "language": "hi-IN"},
        ).json()
        assert q_total["query_result"]["query_type"] == "TOTAL_UDHAAR"
        assert q_total["query_result"]["data"]["total_outstanding_udhaar"] == 150.0

        q_pay = c1.post(
            "/api/voice/parse",
            json={"transcript": "Payments collected", "language": "en-IN"},
        ).json()
        assert q_pay["query_result"]["query_type"] == "PAYMENTS_COLLECTED"
        assert q_pay["query_result"]["data"]["payments_collected"] == 50.0

        q_recent = c1.post(
            "/api/voice/parse",
            json={"transcript": "Show recent transactions", "language": "en-IN"},
        ).json()
        assert q_recent["query_result"]["query_type"] == "RECENT_TRANSACTIONS"
        assert len(q_recent["query_result"]["data"]["transactions"]) == 2

        # Settings persistence
        updated_settings = c1.put(
            "/api/settings",
            json={"shop_name": "Lakshmi Kirana", "speech_language": "hi-IN", "auto_speak": False},
        ).json()
        assert updated_settings["shop_name"] == "Lakshmi Kirana"
        assert updated_settings["speech_language"] == "hi-IN"
        assert updated_settings["auto_speak"] is False

    # Re-open fresh TestClient against same SQLite DB to verify persistence across restarts
    with TestClient(app) as c2:
        persisted_ledger = c2.get(f"/api/customers/{ramesh['id']}").json()
        assert persisted_ledger["customer"]["outstanding_balance"] == 150.0
        persisted_settings = c2.get("/api/settings").json()
        assert persisted_settings["shop_name"] == "Lakshmi Kirana"


def test_auth_onboarding_inventory_expenses_suppliers_and_voice_extensions(client: TestClient) -> None:
    # 1. Signup a brand-new shopkeeper (isolated user_id)
    signup_res = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Anita Sharma",
            "phone": "9812345678",
            "email": "anita@sharmakirana.in",
            "password": "password123",
            "shop_name": "Sharma Kirana",
            "shop_address": "MG Road, Jaipur",
            "preferred_language": "hi-IN",
            "business_category": "Kirana & General Store",
        },
    )
    assert signup_res.status_code == 201
    token = signup_res.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    assert signup_res.json()["user"]["onboarding_completed"] is False

    # 2. Complete onboarding with opening cash & first customer
    onb = client.post(
        "/api/auth/onboarding",
        headers=headers,
        json={
            "opening_cash_balance": 10000,
            "first_customer_name": "Ramesh",
            "first_customer_phone": "9876543210",
            "completed": True,
        },
    )
    assert onb.status_code == 200
    assert onb.json()["onboarding_completed"] is True
    assert onb.json()["opening_cash_balance"] == 10000.0

    # 3. Add inventory product Chawal and update via voice ("10 kilo chawal stock mein add karo.")
    rice = client.post(
        "/api/inventory",
        headers=headers,
        json={
            "name": "Chawal (Basmati Rice)",
            "category": "Rice",
            "unit": "kg",
            "purchase_price": 60,
            "selling_price": 75,
            "quantity": 5,
            "low_stock_threshold": 10,
        },
    ).json()
    assert rice["stock_status"] == "LOW_STOCK"

    stock_parse = client.post(
        "/api/voice/parse",
        headers=headers,
        json={"transcript": "10 kilo chawal stock mein add karo.", "language": "hi-IN"},
    ).json()
    assert stock_parse["status"] == "preview"
    assert stock_parse["intent"] == "ADD_STOCK"
    assert stock_parse["preview"]["product_id"] == rice["id"]
    assert stock_parse["preview"]["quantity"] == 10.0

    adjusted = client.post(
        f"/api/inventory/{rice['id']}/stock",
        headers=headers,
        json={"delta_quantity": 10, "reason": "Voice stock add", "source": "VOICE"},
    ).json()
    assert adjusted["quantity"] == 15.0
    assert adjusted["stock_status"] == "IN_STOCK"

    # 4. Record Sale & Expense and query profit ("Aaj ka total profit batao.")
    client.post(
        "/api/transactions",
        headers=headers,
        json={"transaction_type": "SALE", "payment_mode": "UPI", "amount": 5000, "source": "VOICE"},
    )
    client.post(
        "/api/expenses",
        headers=headers,
        json={"category": "Electricity & Utilities", "amount": 800, "description": "Bill"},
    )
    profit_q = client.post(
        "/api/voice/parse",
        headers=headers,
        json={"transcript": "Aaj ka total profit batao.", "language": "hi-IN"},
    ).json()
    assert profit_q["status"] == "query_result"
    assert profit_q["query_result"]["query_type"] == "TODAY_PROFIT"
    assert profit_q["query_result"]["data"]["estimated_daily_profit"] == 4200.0

    # 5. Supplier purchase and payment
    sup = client.post(
        "/api/suppliers",
        headers=headers,
        json={"name": "Balaji Wholesalers", "phone": "9988776655", "category": "Grains"},
    ).json()
    client.post(
        f"/api/suppliers/{sup['id']}/transactions",
        headers=headers,
        json={"txn_type": "PURCHASE", "amount": 3000, "description": "Dal sacks"},
    )
    client.post(
        f"/api/suppliers/{sup['id']}/transactions",
        headers=headers,
        json={"txn_type": "PAYMENT", "amount": 1200, "description": "Paid UPI"},
    )
    sup_ledger = client.get(f"/api/suppliers/{sup['id']}", headers=headers).json()
    assert sup_ledger["supplier"]["pending_balance"] == 1800.0

    # 6. Notifications & Demo Login
    notifs = client.get("/api/notifications", headers=headers).json()
    assert notifs["count"] >= 1

    demo = client.post("/api/auth/demo-login")
    assert demo.status_code == 200
    assert demo.json()["is_demo"] is True
    demo_headers = {"Authorization": f"Bearer {demo.json()['token']}"}
    demo_dash = client.get("/api/dashboard", headers=demo_headers).json()
    assert demo_dash["today_sales"] > 0
    assert demo_dash["total_customers"] >= 4


def test_backend_stt_status_and_audio_transcription(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    status_res = client.get("/api/voice/status")
    assert status_res.status_code == 200
    assert status_res.json()["available"] is True

    # Empty/too-short audio rejected cleanly
    short_res = client.post(
        "/api/voice/transcribe",
        files={"audio": ("short.webm", b"tiny", "audio/webm")},
        data={"language": "en-IN"},
    )
    assert short_res.status_code == 422

    # Test OpenAI backend STT integration path via environment variable (key never exposed)
    ramesh = client.post("/api/customers", json={"name": "Ramesh"}).json()

    class _FakeResp:
        status_code = 200

        def json(self):
            return {"text": "Ramesh ko 200 rupaye ka udhaar likh do."}

    class _FakeHttpxClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, url, headers=None, data=None, files=None):
            assert headers["Authorization"] == "Bearer sk-test-secret"
            assert "openai.com" in url
            return _FakeResp()

    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-secret")
    monkeypatch.setattr("app.services.speech_stt.httpx.Client", _FakeHttpxClient)

    st = client.get("/api/voice/status").json()
    assert st["provider"] == "openai"
    assert "sk-test-secret" not in str(st)

    transcribe_res = client.post(
        "/api/voice/transcribe",
        files={"audio": ("voice.webm", b"\x1a\x45\xdf\xa3" + b"\x00" * 1024, "audio/webm")},
        data={"language": "hi-IN"},
    )
    assert transcribe_res.status_code == 200
    body = transcribe_res.json()
    assert body["provider"] == "openai"
    assert body["transcript"] == "Ramesh ko 200 rupaye ka udhaar likh do."
    assert body["parsed"]["status"] == "preview"
    assert body["parsed"]["preview"]["transaction_type"] == "CREDIT"
    assert body["parsed"]["preview"]["amount"] == 200.0
    assert body["parsed"]["preview"]["customer_id"] == ramesh["id"]


def test_all_23_languages_and_multilingual_voice_examples(client: TestClient) -> None:
    langs = client.get("/api/voice/languages").json()
    assert len(langs) == 23
    codes = {item["code"] for item in langs}
    assert {
        "as", "bn", "brx", "doi", "gu", "hi", "kn", "ks", "kok", "mai",
        "ml", "mni", "mr", "ne", "or", "pa", "sa", "sat", "sd", "ta", "te", "ur", "en"
    } == codes

    # Verify RTL metadata for Urdu, Kashmiri, Sindhi
    rtl_codes = {item["code"] for item in langs if item["dir"] == "rtl"}
    assert rtl_codes == {"ur", "ks", "sd"}

    # Verify unsupported STT language (Santali) fails honestly instead of faking recognition
    unsup_stt = client.post(
        "/api/voice/transcribe",
        files={"audio": ("voice.webm", b"\x1a\x45\xdf\xa3" + b"\x00" * 1024, "audio/webm")},
        data={"language": "sat-IN"},
    )
    assert unsup_stt.status_code == 422
    assert unsup_stt.json()["detail"]["code"] == "LANGUAGE_NOT_SUPPORTED"

    ramesh = client.post("/api/customers", json={"name": "Ramesh"}).json()

    # Test ALL 6 prompt voice examples + Urdu
    examples = [
        ("hi-IN", "Ramesh ko 200 rupaye ka udhaar likh do."),
        ("te-IN", "రమేష్కు 200 రూపాయల అప్పు రాయండి."),
        ("ta-IN", "ரமேஷுக்கு 200 ரூபாய் கடனாக பதிவு செய்யுங்கள்."),
        ("bn-IN", "রamesh-এর নামে ২০০ টাকা বাকি লিখে রাখুন।"),
        ("gu-IN", "રમેશના નામે ૨૦૦ રૂપિયાનું ઉધાર નોંધો."),
        ("kn-IN", "ರಮೇಶ್ ಹೆಸರಿನಲ್ಲಿ 200 ರೂಪಾಯಿ ಬಾಕಿ ದಾಖಲಿಸಿ."),
        ("ur-IN", "رمیش کے نام 200 روپے ادھار لکھ دیں۔"),
    ]
    for lang_code, transcript in examples:
        res = client.post(
            "/api/voice/parse",
            json={"transcript": transcript, "language": lang_code},
        )
        assert res.status_code == 200, f"Failed for {lang_code}"
        data = res.json()
        assert data["status"] == "preview", f"{lang_code} returned {data}"
        assert data["preview"]["transaction_type"] == "CREDIT"
        assert data["preview"]["amount"] == 200.0
        assert data["preview"]["customer_id"] == ramesh["id"]

    # Confirm settings accept any of the 23 languages
    saved_settings = client.put(
        "/api/settings",
        json={"speech_language": "ur-IN", "voice_language": "hi-IN"},
    ).json()
    assert saved_settings["speech_language"] == "ur-IN"
    assert saved_settings["voice_language"] == "hi-IN"


def test_section_7_and_19_complete_workflows(client: TestClient) -> None:
    # Demo login & reset-demo endpoint
    demo = client.post("/api/auth/demo-login").json()
    demo_headers = {"Authorization": f"Bearer {demo['token']}"}

    # Add ₹200 udhaar to Ramesh through voice + confirm + check balance + ₹100 repayment
    p_credit = client.post(
        "/api/voice/parse",
        headers=demo_headers,
        json={"transcript": "Ramesh ko 200 rupaye ka udhaar likh do.", "language": "hi-IN"},
    ).json()
    assert p_credit["status"] == "preview"
    assert p_credit["structured_intent"] == {
        "intent": "add_credit",
        "customer_name": "Ramesh",
        "amount": 200.0,
        "currency": "INR",
    }

    # Cancelled check: before confirming, Ramesh balance is still 0
    ramesh_id = p_credit["preview"]["customer_id"]
    assert client.get(f"/api/customers/{ramesh_id}", headers=demo_headers).json()["customer"]["outstanding_balance"] == 0.0

    # Confirm transaction
    save_credit = client.post(
        "/api/transactions?language=hi-IN",
        headers=demo_headers,
        json={
            "transaction_type": "CREDIT",
            "amount": 200,
            "customer_id": ramesh_id,
            "idempotency_key": p_credit["preview"]["idempotency_key"],
            "source": "VOICE",
        },
    )
    assert save_credit.status_code == 201
    assert save_credit.json()["customer_balance"] == 200.0

    # Duplicate confirmation blocked
    dup_credit = client.post(
        "/api/transactions?language=hi-IN",
        headers=demo_headers,
        json={
            "transaction_type": "CREDIT",
            "amount": 200,
            "customer_id": ramesh_id,
            "idempotency_key": p_credit["preview"]["idempotency_key"],
            "source": "VOICE",
        },
    )
    assert dup_credit.status_code == 409

    # Ask balance
    q_bal = client.post(
        "/api/voice/parse",
        headers=demo_headers,
        json={"transcript": "Ramesh ka total udhaar kitna hai?", "language": "hi-IN"},
    ).json()
    assert q_bal["status"] == "query_result"
    assert "₹200" in q_bal["query_result"]["answer_text"]

    # Record ₹100 repayment
    p_repay = client.post(
        "/api/voice/parse",
        headers=demo_headers,
        json={"transcript": "Ramesh ne 100 rupaye de diye.", "language": "hi-IN"},
    ).json()
    assert p_repay["structured_intent"]["intent"] == "record_repayment"
    save_repay = client.post(
        "/api/transactions?language=hi-IN",
        headers=demo_headers,
        json={
            "transaction_type": "PAYMENT",
            "amount": 100,
            "customer_id": ramesh_id,
            "idempotency_key": p_repay["preview"]["idempotency_key"],
            "source": "VOICE",
        },
    )
    assert save_repay.status_code == 201
    assert save_repay.json()["customer_balance"] == 100.0

    # Ambiguous amount clarification
    amb = client.post(
        "/api/voice/parse",
        headers=demo_headers,
        json={"transcript": "Ramesh ko 200 ya 2000 rupaye ka udhaar likh do.", "language": "hi-IN"},
    ).json()
    assert amb["status"] == "needs_clarification"
    assert "amount" in amb["missing_fields"]
    assert amb["structured_intent"]["ambiguous_amounts"] == [200.0, 2000.0]

    # Supplier payment generic & named
    sup_gen = client.post(
        "/api/voice/parse",
        headers=demo_headers,
        json={"transcript": "Supplier ko 5000 rupaye payment kiya.", "language": "hi-IN"},
    ).json()
    assert sup_gen["status"] == "needs_clarification"
    assert "supplier" in sup_gen["missing_fields"]
    assert len(sup_gen["suggested_suppliers"]) >= 2

    sup_named = client.post(
        "/api/voice/parse",
        headers=demo_headers,
        json={"transcript": "Balaji supplier ko 2000 rupaye payment kiya.", "language": "hi-IN"},
    ).json()
    assert sup_named["status"] == "preview"
    assert sup_named["preview"]["action_type"] == "SUPPLIER_PAYMENT"
    assert sup_named["structured_intent"]["intent"] == "record_supplier_payment"
    sup_id = sup_named["preview"]["supplier_id"]
    sup_save = client.post(
        f"/api/suppliers/{sup_id}/transactions",
        headers=demo_headers,
        json={
            "txn_type": "PAYMENT",
            "amount": 2000,
            "idempotency_key": sup_named["preview"]["idempotency_key"],
        },
    )
    assert sup_save.status_code == 201
    sup_dup = client.post(
        f"/api/suppliers/{sup_id}/transactions",
        headers=demo_headers,
        json={
            "txn_type": "PAYMENT",
            "amount": 2000,
            "idempotency_key": sup_named["preview"]["idempotency_key"],
        },
    )
    assert sup_dup.status_code == 409

    # Expense via voice ("Aaj 300 rupaye ka transport expense hua.")
    exp_parse = client.post(
        "/api/voice/parse",
        headers=demo_headers,
        json={"transcript": "Aaj 300 rupaye ka transport expense hua.", "language": "hi-IN"},
    ).json()
    assert exp_parse["status"] == "preview"
    assert exp_parse["structured_intent"]["category"] == "transport"
    assert exp_parse["structured_intent"]["amount"] == 300.0
    exp_save = client.post(
        "/api/expenses",
        headers=demo_headers,
        json={
            "category": exp_parse["preview"]["expense_category"],
            "amount": 300,
            "idempotency_key": exp_parse["preview"]["idempotency_key"],
            "source": "VOICE",
        },
    )
    assert exp_save.status_code == 201

    # Reports include inventory_valuation, supplier_liabilities, recent_transactions
    rep = client.get("/api/reports", headers=demo_headers).json()
    assert rep["summary"]["inventory_valuation"] > 0
    assert rep["summary"]["supplier_liabilities"] > 0
    assert len(rep["recent_transactions"]) > 0

    # Inventory add & delete
    prod = client.post(
        "/api/inventory",
        headers=demo_headers,
        json={"name": "Temp Biscuit", "quantity": 5, "unit": "pack", "purchase_price": 10, "selling_price": 15},
    ).json()
    del_prod = client.delete(f"/api/inventory/{prod['id']}", headers=demo_headers)
    assert del_prod.status_code == 200
    assert del_prod.json()["deleted"] is True

    # Reset demo data restores Ramesh back to ₹0
    reset_res = client.post("/api/auth/reset-demo", headers=demo_headers)
    assert reset_res.status_code == 200
    assert reset_res.json()["reset"] is True
    customers_after = client.get("/api/customers", headers=demo_headers).json()
    ramesh_after = [c for c in customers_after if c["name"] == "Ramesh"][0]
    assert ramesh_after["outstanding_balance"] == 0.0


def test_step2_branding_auth_status_and_shop_registration(client: TestClient) -> None:
    # 1. Auth status never pretends Supabase is configured when env vars are unset
    st = client.get("/api/auth/status").json()
    assert st["supabase_configured"] is False
    assert st["google_oauth_configured"] is False
    assert st["mode"] == "local_sqlite"

    # 2. Signup new user and verify private fields (password_hash) are never exposed
    s_res = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Kiran Rao",
            "phone": "9849012345",
            "email": "kiran@raokirana.in",
            "password": "securepass123",
            "shop_name": "Rao Kirana",
            "preferred_language": "te-IN",
        },
    )
    assert s_res.status_code == 201
    body = s_res.json()
    assert "password_hash" not in str(body)
    token = body["token"]
    headers = {"Authorization": f"Bearer {token}"}

    # Duplicate phone signup rejected
    dup_phone = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Another User",
            "phone": "9849012345",
            "email": "other@raokirana.in",
            "password": "securepass123",
            "shop_name": "Other Kirana",
        },
    )
    assert dup_phone.status_code == 409

    # 3. Invalid GSTIN rejected (422)
    bad_gstin = client.post(
        "/api/auth/onboarding",
        headers=headers,
        json={
            "shop_name": "Rao Kirana Mart",
            "owner_name": "Kiran Rao",
            "phone": "9849012345",
            "shop_address": "Ameerpet, Hyderabad",
            "business_category": "Kirana & General Store",
            "gstin": "INVALID123",
            "preferred_language": "te-IN",
            "hinglish_enabled": True,
            "completed": True,
        },
    )
    assert bad_gstin.status_code == 422

    # 4. Valid 4-step shop registration persists profile & language
    ok_onb = client.post(
        "/api/auth/onboarding",
        headers=headers,
        json={
            "shop_name": "Rao Kirana Mart",
            "owner_name": "Kiran Rao",
            "phone": "9849012345",
            "shop_address": "Ameerpet, Hyderabad",
            "business_category": "Kirana & General Store",
            "gstin": "36AAPFU0939F1ZV",
            "preferred_language": "te-IN",
            "hinglish_enabled": True,
            "completed": True,
        },
    )
    assert ok_onb.status_code == 200
    prof = ok_onb.json()
    assert prof["shop_name"] == "Rao Kirana Mart"
    assert prof["gstin"] == "36AAPFU0939F1ZV"
    assert prof["preferred_language"] == "te-IN"
    assert prof["hinglish_enabled"] is True
    assert prof["onboarding_completed"] is True

    # 5. Session & profile persist on /api/auth/me
    me = client.get("/api/auth/me", headers=headers)
    assert me.status_code == 200
    assert me.json()["shop_name"] == "Rao Kirana Mart"
    assert me.json()["gstin"] == "36AAPFU0939F1ZV"


def test_step4_exact_six_commands(client: TestClient) -> None:
    demo = client.post("/api/auth/demo-login").json()
    headers = {"Authorization": f"Bearer {demo['token']}"}

    # 1. Customer credit (Udhaar)
    c1 = client.post(
        "/api/voice/parse",
        headers=headers,
        json={"transcript": "Ramesh ko 200 rupaye ka udhaar likh do.", "language": "hi-IN"},
    ).json()
    assert c1["status"] == "preview"
    assert c1["preview"]["transaction_type"] == "CREDIT"
    assert c1["preview"]["amount"] == 200.0
    assert c1["preview"]["customer_name"] == "Ramesh"

    # 2. Customer payment
    c2 = client.post(
        "/api/voice/parse",
        headers=headers,
        json={"transcript": "Ramesh ne 500 rupaye de diye.", "language": "hi-IN"},
    ).json()
    assert c2["status"] == "preview"
    assert c2["preview"]["transaction_type"] == "PAYMENT"
    assert c2["preview"]["amount"] == 500.0
    assert c2["preview"]["customer_name"] == "Ramesh"

    # 3. Cash sale
    c3 = client.post(
        "/api/voice/parse",
        headers=headers,
        json={"transcript": "Aaj 1200 rupaye ki sales hui.", "language": "hi-IN"},
    ).json()
    assert c3["status"] == "preview"
    assert c3["preview"]["transaction_type"] == "SALE"
    assert c3["preview"]["amount"] == 1200.0

    # 4. Expense
    c4 = client.post(
        "/api/voice/parse",
        headers=headers,
        json={"transcript": "Aaj 300 rupaye transport par kharch hue.", "language": "hi-IN"},
    ).json()
    assert c4["status"] == "preview"
    assert c4["intent"] == "ADD_EXPENSE"
    assert c4["preview"]["action_type"] == "EXPENSE"
    assert c4["preview"]["expense_category"] == "Transport"
    assert c4["preview"]["amount"] == 300.0

    # 5. Inventory
    c5 = client.post(
        "/api/voice/parse",
        headers=headers,
        json={"transcript": "Rice ke 20 packets stock mein add karo.", "language": "hi-IN"},
    ).json()
    assert c5["status"] == "preview"
    assert c5["intent"] == "ADD_STOCK"
    assert c5["preview"]["action_type"] == "STOCK_ADD"
    assert "Rice" in c5["preview"]["product_name"]
    assert c5["preview"]["quantity"] == 20.0

    # 6. Customer balance query
    c6 = client.post(
        "/api/voice/parse",
        headers=headers,
        json={"transcript": "Ramesh ka total udhaar kitna hai?", "language": "hi-IN"},
    ).json()
    assert c6["status"] == "query_result"
    assert c6["query_result"]["query_type"] == "CUSTOMER_BALANCE"
    assert "Ramesh" in c6["query_result"]["answer_text"]


def test_siri_like_conversational_context_and_voice_confirmation(client: TestClient) -> None:
    demo = client.post("/api/auth/demo-login").json()
    headers = {"Authorization": f"Bearer {demo['token']}"}
    conv_id = "test-siri-conv-1"

    # 0. Saying "Okay" when nothing is pending must NEVER confirm or save
    idle_ok = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Okay", "language": "en-IN", "conversation_id": conv_id},
    ).json()
    assert idle_ok["stage"] == "RESPONSE"
    assert idle_ok["saved_result"] is None

    # 1. Hindi conversation + voice confirmation ("Haan.")
    step1 = client.post(
        "/api/voice/converse",
        headers=headers,
        json={
            "transcript": "Ramesh ko 200 rupaye udhaar likho.",
            "language": "hi-IN",
            "conversation_id": conv_id,
        },
    ).json()
    assert step1["stage"] == "CONFIRMATION"
    assert "Confirm karun?" in step1["assistant_message"]

    step1_confirm = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Haan.", "language": "hi-IN", "conversation_id": conv_id},
    ).json()
    assert step1_confirm["stage"] == "SUCCESS"
    assert step1_confirm["saved_result"]["customer_balance"] == 200.0

    # 2. Context-aware follow-up: "Ramesh ka udhaar kitna hai?" -> "Usne abhi 500 diye." -> "Haan."
    q1 = client.post(
        "/api/voice/converse",
        headers=headers,
        json={
            "transcript": "Ramesh ka udhaar kitna hai?",
            "language": "hi-IN",
            "conversation_id": conv_id,
        },
    ).json()
    assert q1["stage"] == "RESPONSE"
    assert "₹200" in q1["assistant_message"]

    followup = client.post(
        "/api/voice/converse",
        headers=headers,
        json={
            "transcript": "Usne abhi 500 diye.",
            "language": "hi-IN",
            "conversation_id": conv_id,
        },
    ).json()
    assert followup["stage"] == "CONFIRMATION"
    assert followup["resolved_customer_name"] == "Ramesh"
    assert followup["parsed"]["preview"]["transaction_type"] == "PAYMENT"
    assert followup["parsed"]["preview"]["amount"] == 500.0

    followup_confirm = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Haan.", "language": "hi-IN", "conversation_id": conv_id},
    ).json()
    assert followup_confirm["stage"] == "SUCCESS"
    assert followup_confirm["saved_result"]["customer_balance"] == -300.0

    # 3. Voice cancellation ("Nahi.") never saves anything
    pre_suresh = client.get("/api/customers", headers=headers).json()
    suresh_before = [c for c in pre_suresh if c["name"] == "Suresh"][0]["outstanding_balance"]

    cancel_start = client.post(
        "/api/voice/converse",
        headers=headers,
        json={
            "transcript": "Suresh ko 300 rupaye udhaar likho.",
            "language": "hi-IN",
            "conversation_id": conv_id,
        },
    ).json()
    assert cancel_start["stage"] == "CONFIRMATION"

    cancel_voice = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Nahi", "language": "hi-IN", "conversation_id": conv_id},
    ).json()
    assert cancel_voice["stage"] == "CANCELLED"
    post_suresh = client.get("/api/customers", headers=headers).json()
    suresh_after = [c for c in post_suresh if c["name"] == "Suresh"][0]["outstanding_balance"]
    assert suresh_after == suresh_before

    # 4. Ambiguous pronoun after multi-customer query asks clarification
    client.post(
        "/api/voice/converse",
        headers=headers,
        json={
            "transcript": "Show customers who owe me money.",
            "language": "en-IN",
            "conversation_id": conv_id,
        },
    )
    ambig_pronoun = client.post(
        "/api/voice/converse",
        headers=headers,
        json={
            "transcript": "Usne 500 diye.",
            "language": "hi-IN",
            "conversation_id": conv_id,
        },
    ).json()
    assert ambig_pronoun["stage"] == "RESPONSE"
    assert "customer" in ambig_pronoun["parsed"]["missing_fields"]

    # 5. Additional natural phrases: sale, inventory packets, profit, Telugu, English
    sale_res = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Aaj 1500 ki sale hui.", "language": "hi-IN", "conversation_id": conv_id},
    ).json()
    assert sale_res["stage"] == "CONFIRMATION"
    assert sale_res["parsed"]["preview"]["amount"] == 1500.0

    inv_res = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Rice ke 10 packets add karo.", "language": "hi-IN", "conversation_id": conv_id},
    ).json()
    assert inv_res["stage"] == "CONFIRMATION"
    assert inv_res["parsed"]["preview"]["action_type"] == "STOCK_ADD"
    assert inv_res["parsed"]["preview"]["quantity"] == 10.0

    prof_res = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Aaj kitna profit hua?", "language": "hi-IN", "conversation_id": conv_id},
    ).json()
    assert prof_res["stage"] == "RESPONSE"
    assert prof_res["parsed"]["query_result"]["query_type"] == "TODAY_PROFIT"

    te_res = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "రమేష్కు 200 రూపాయల అప్పు రాయండి.", "language": "te-IN", "conversation_id": conv_id},
    ).json()
    assert te_res["stage"] == "CONFIRMATION"
    assert te_res["parsed"]["preview"]["amount"] == 200.0

    en_res = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Add 200 rupees credit to Ramesh.", "language": "en-IN", "conversation_id": conv_id},
    ).json()
    assert en_res["stage"] == "CONFIRMATION"
    assert en_res["parsed"]["preview"]["customer_name"] == "Ramesh"

    # 6. Voice edit ("Change amount to 250.") + Cancel ("Nahi") + Repeat + Confirm ("Haan, confirm karo.")
    edit_res = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Change amount to 250.", "language": "en-IN", "conversation_id": conv_id},
    ).json()
    assert edit_res["stage"] == "CONFIRMATION"
    assert edit_res["parsed"]["preview"]["amount"] == 250.0
    assert "₹250" in edit_res["assistant_message"]

    # Cancel with "Nahi" -> nothing saved
    txns_before = len(client.get("/api/transactions", headers=headers).json())
    client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Nahi", "language": "hi-IN", "conversation_id": conv_id},
    )
    assert len(client.get("/api/transactions", headers=headers).json()) == txns_before

    # Repeat with ₹250 and confirm with "Haan, confirm karo." -> exactly 1 transaction saved
    client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Ramesh ko 250 rupaye udhaar likho.", "language": "hi-IN", "conversation_id": conv_id},
    )
    multi_confirm = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Haan, confirm karo.", "language": "hi-IN", "conversation_id": conv_id},
    ).json()
    assert multi_confirm["stage"] == "SUCCESS"
    assert len(client.get("/api/transactions", headers=headers).json()) == txns_before + 1

    # Duplicate prevention: repeating identical ₹250 credit within 30s is blocked
    client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Ramesh ko 250 rupaye udhaar likho.", "language": "hi-IN", "conversation_id": conv_id},
    )
    dup_block = client.post(
        "/api/voice/converse",
        headers=headers,
        json={"transcript": "Haan, confirm karo.", "language": "hi-IN", "conversation_id": conv_id},
    ).json()
    assert dup_block["stage"] == "ERROR"
    assert len(client.get("/api/transactions", headers=headers).json()) == txns_before + 1


def test_stt_network_failure_and_database_error_handling(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    import httpx
    import sqlite3

    # 1. Upstream STT network failure returns clean 422 STT_NETWORK_ERROR
    class _FailingHttpxClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, *args, **kwargs):
            raise httpx.ConnectError("Simulated network failure")

    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-net-fail")
    monkeypatch.setattr("app.services.speech_stt.httpx.Client", _FailingHttpxClient)

    net_fail = client.post(
        "/api/voice/transcribe",
        files={"audio": ("voice.webm", b"\x1a\x45\xdf\xa3" + b"\x00" * 1024, "audio/webm")},
        data={"language": "hi-IN"},
    )
    assert net_fail.status_code == 422
    assert net_fail.json()["detail"]["code"] == "STT_NETWORK_ERROR"

    # 2. Database error during save returns structured 500 DATABASE_ERROR without modifying records
    def _raise_db_err(*args, **kwargs):
        raise sqlite3.OperationalError("Simulated disk I/O failure")

    monkeypatch.setattr("app.services.ledger.create_transaction", _raise_db_err)
    with TestClient(app, raise_server_exceptions=False) as err_client:
        db_fail = err_client.post(
            "/api/transactions",
            json={"transaction_type": "SALE", "amount": 100, "source": "VOICE"},
        )
    assert db_fail.status_code == 500
    assert db_fail.json()["detail"]["code"] == "DATABASE_ERROR"


def test_transcribe_only_and_voice_convert_confirmation_flow(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    ramesh = client.post("/api/customers", json={"name": "Ramesh"}).json()

    class _FakeResp:
        status_code = 200

        @staticmethod
        def json():
            return {"text": "Ramesh ko 325 rupaye ka udhaar likh do."}

    class _FakeHttpxClient:
        def __init__(self, *args, **kwargs):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def post(self, *args, **kwargs):
            return _FakeResp()

    monkeypatch.setenv("OPENAI_API_KEY", "sk-test-convert")
    monkeypatch.setattr("app.services.speech_stt.httpx.Client", _FakeHttpxClient)

    # 1. Transcribe-only returns transcript before conversion/execution
    tr_res = client.post(
        "/api/voice/transcribe",
        files={"audio": ("voice.webm", b"\x1a\x45\xdf\xa3" + b"\x00" * 1024, "audio/webm")},
        data={"language": "hi-IN", "conversation_id": "conv-41", "transcribe_only": "true"},
    )
    assert tr_res.status_code == 200
    tr_data = tr_res.json()
    assert tr_data["transcript"] == "Ramesh ko 325 rupaye ka udhaar likh do."
    assert "converse" not in tr_data

    # 2. Send transcript to POST /api/voice/convert -> requires explicit confirmation (nothing saved yet)
    txns_before = len(client.get("/api/transactions").json())
    conv_res = client.post(
        "/api/voice/convert",
        json={
            "transcript": tr_data["transcript"],
            "language": "hi-IN",
            "conversation_id": "conv-41",
        },
    )
    assert conv_res.status_code == 200
    conv_data = conv_res.json()
    assert conv_data["stage"] == "CONFIRMATION"
    assert conv_data["saved_result"] is None
    assert conv_data["parsed"]["preview"]["customer_id"] == ramesh["id"]
    assert conv_data["parsed"]["preview"]["amount"] == 325.0
    assert len(client.get("/api/transactions").json()) == txns_before

    # 3. Spoken confirmation via /api/voice/convert saves exactly one transaction
    confirm_res = client.post(
        "/api/voice/convert",
        json={
            "transcript": "Haan",
            "language": "hi-IN",
            "conversation_id": "conv-41",
            "pending_preview": conv_data["parsed"]["preview"],
        },
    )
    assert confirm_res.status_code == 200
    confirm_data = confirm_res.json()
    assert confirm_data["stage"] == "SUCCESS"
    assert confirm_data["saved_result"] is not None
    assert len(client.get("/api/transactions").json()) == txns_before + 1


def test_wake_status_and_local_wake_check(
    client: TestClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    # Verify wake-status reports local capabilities without exposing secrets
    monkeypatch.setenv("PICOVOICE_ACCESS_KEY", "pv-secret-do-not-leak")
    st_res = client.get("/api/voice/wake-status")
    assert st_res.status_code == 200
    st_data = st_res.json()
    assert "pv-secret-do-not-leak" not in str(st_data)
    assert st_data["cloud_wake_audio"] is False
    assert st_data["porcupine_configured"] is True

    # Verify match_wake_phrase handles punctuation, variations, and rejects unrelated speech
    from app.services.speech_stt import match_wake_phrase

    assert match_wake_phrase("Hello, how are you?")["matched"] is False
    assert match_wake_phrase("Hey, Hisaro!")["matched"] is True
    assert match_wake_phrase("Hi Hisaro")["matched"] is True
    trailing = match_wake_phrase("Hey Hisaro, Ramesh ko 200 rupaye udhaar likho.")
    assert trailing["matched"] is True
    assert trailing["trailing_command"] == "ramesh ko 200 rupaye udhaar likho"


def test_continuous_queries_customer_edit_and_unclear_confirmation(client: TestClient) -> None:
    ramesh = client.post("/api/customers", json={"name": "Ramesh"}).json()
    suresh = client.post("/api/customers", json={"name": "Suresh"}).json()
    client.post("/api/products", json={"name": "Tata Salt", "quantity": 2, "min_stock_threshold": 5, "unit": "kg"})
    client.post("/api/transactions", json={"transaction_type": "SALE", "payment_mode": "CASH", "amount": 1200})
    client.post("/api/expenses", json={"category": "Transport", "amount": 150})

    conv_id = "conv-continuous-queries"
    # 1. Start udhaar preview for Ramesh -> change customer name to Suresh -> ask confirmation again
    p1 = client.post(
        "/api/voice/convert",
        json={"transcript": "Add ₹200 udhaar to Ramesh's account.", "language": "en-IN", "conversation_id": conv_id},
    ).json()
    assert p1["stage"] == "CONFIRMATION"
    assert p1["parsed"]["preview"]["customer_id"] == ramesh["id"]

    # Unclear answer -> stays in CONFIRMATION and asks user to repeat
    unclear = client.post(
        "/api/voice/convert",
        json={"transcript": "Hmm maybe later", "language": "en-IN", "conversation_id": conv_id, "pending_preview": p1["parsed"]["preview"]},
    ).json()
    assert unclear["stage"] == "CONFIRMATION"
    assert unclear["parsed"]["preview"]["customer_id"] == ramesh["id"]

    # Change customer name -> updates preview and asks confirmation again
    edited = client.post(
        "/api/voice/convert",
        json={"transcript": "Change customer to Suresh", "language": "en-IN", "conversation_id": conv_id, "pending_preview": p1["parsed"]["preview"]},
    ).json()
    assert edited["stage"] == "CONFIRMATION"
    assert edited["parsed"]["preview"]["customer_id"] == suresh["id"]

    # Confirm via "Hanji" -> saves once
    confirmed = client.post(
        "/api/voice/convert",
        json={"transcript": "Hanji", "language": "en-IN", "conversation_id": conv_id, "pending_preview": edited["parsed"]["preview"]},
    ).json()
    assert confirmed["stage"] == "SUCCESS"
    assert confirmed["saved_result"]["customer_balance"] == 200.0

    # 2. All 6 continuous normal queries
    q_sales = client.post("/api/voice/convert", json={"transcript": "Show today's sales.", "language": "en-IN", "conversation_id": conv_id}).json()
    assert q_sales["parsed"]["query_result"]["query_type"] == "TODAY_SALES"

    q_cash = client.post("/api/voice/convert", json={"transcript": "How much cash do I have?", "language": "en-IN", "conversation_id": conv_id}).json()
    assert q_cash["parsed"]["query_result"]["query_type"] == "CASH_SUMMARY"
    assert q_cash["parsed"]["query_result"]["data"]["net_cash"] == 1050.0

    q_bal = client.post("/api/voice/convert", json={"transcript": "Show Suresh's balance.", "language": "en-IN", "conversation_id": conv_id}).json()
    assert q_bal["parsed"]["query_result"]["query_type"] == "CUSTOMER_BALANCE"

    q_low = client.post("/api/voice/convert", json={"transcript": "Which products are low in stock?", "language": "en-IN", "conversation_id": conv_id}).json()
    assert q_low["parsed"]["query_result"]["query_type"] == "LOW_STOCK"

    q_exp = client.post("/api/voice/convert", json={"transcript": "How much did I spend today?", "language": "en-IN", "conversation_id": conv_id}).json()
    assert q_exp["parsed"]["query_result"]["query_type"] == "TODAY_EXPENSES"
    assert q_exp["parsed"]["query_result"]["data"]["today_expenses"] == 150.0

    q_pend = client.post("/api/voice/convert", json={"transcript": "Show pending customer payments.", "language": "en-IN", "conversation_id": conv_id}).json()
    assert q_pend["parsed"]["query_result"]["query_type"] == "OUTSTANDING_CUSTOMERS"


def test_step5_customer_ledger_udhaar_and_voice_integration(client: TestClient) -> None:
    """Comprehensive test suite for Step 5: Customer Ledger & Udhaar Management."""
    # 0. Auth Setup for a fresh shop to ensure independent testing
    signup_a = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Rameshwar Sharma",
            "phone": "9812345678",
            "email": "sharma.kirana@test.in",
            "password": "Password123",
            "shop_name": "Sharma Kirana Store",
        },
    ).json()
    headers_a = {"Authorization": f"Bearer {signup_a['token']}"}

    # 1. Add new customer with name, phone, address, and notes
    cust_res = client.post(
        "/api/customers",
        headers=headers_a,
        json={
            "name": "Ramesh Kumar",
            "phone": "9876500001",
            "address": "Shop 4, Main Market, Sector 12",
            "notes": "Kirana regular buyer",
        },
    )
    assert cust_res.status_code == 201
    ramesh = cust_res.json()
    assert ramesh["name"] == "Ramesh Kumar"
    assert ramesh["address"] == "Shop 4, Main Market, Sector 12"
    assert ramesh["outstanding_balance"] == 0.0

    # Accidental duplicate & similar customer protection
    dup_res = client.post(
        "/api/customers",
        headers=headers_a,
        json={"name": "Ramesh Kumar"},
    )
    assert dup_res.status_code == 409
    assert dup_res.json()["detail"]["code"] == "DUPLICATE_CUSTOMER"

    similar_res = client.post(
        "/api/customers",
        headers=headers_a,
        json={"name": "Ramesh", "phone": "9876500001"},
    )
    assert similar_res.status_code == 409
    assert similar_res.json()["detail"]["code"] == "SIMILAR_CUSTOMER_EXISTS"

    # Similar check API
    sim_list = client.get(
        "/api/customers/similar?name=Ramesh",
        headers=headers_a,
    ).json()
    assert any(c["id"] == ramesh["id"] for c in sim_list)

    # Allow similar with explicit flag
    cust2 = client.post(
        "/api/customers",
        headers=headers_a,
        json={"name": "Ramesh Patel", "allow_similar": True},
    ).json()
    assert cust2["name"] == "Ramesh Patel"

    # 2. Search for existing customer
    search_res = client.get(
        "/api/customers?search=Ramesh",
        headers=headers_a,
    ).json()
    assert len(search_res) >= 2
    assert any(c["name"] == "Ramesh Kumar" for c in search_res)

    # 3. Add ₹200 credit (Udhaar)
    credit_res = client.post(
        "/api/transactions",
        headers=headers_a,
        json={
            "transaction_type": "CREDIT",
            "amount": 200.0,
            "customer_id": ramesh["id"],
            "description": "200 rupaye udhaar",
        },
    )
    assert credit_res.status_code == 201
    assert credit_res.json()["customer_balance"] == 200.0

    # 4. Record ₹100 repayment
    pay_res = client.post(
        "/api/transactions",
        headers=headers_a,
        json={
            "transaction_type": "PAYMENT",
            "amount": 100.0,
            "customer_id": ramesh["id"],
            "payment_mode": "CASH",
            "description": "Cash repayment received",
        },
    )
    assert pay_res.status_code == 201

    # 5. Verify remaining balance is ₹100
    ledger_after = client.get(
        f"/api/customers/{ramesh['id']}/ledger",
        headers=headers_a,
    ).json()
    assert ledger_after["customer"]["outstanding_balance"] == 100.0
    assert ledger_after["customer"]["total_credit"] == 200.0
    assert ledger_after["customer"]["total_payments"] == 100.0

    # 6. View transaction history & verify running balance on each row
    txns = ledger_after["transactions"]
    assert len(txns) == 2
    # Newest transaction first
    assert txns[0]["transaction_type"] == "PAYMENT"
    assert txns[0]["running_balance"] == 100.0
    assert txns[0]["payment_amount"] == 100.0
    assert txns[1]["transaction_type"] == "CREDIT"
    assert txns[1]["running_balance"] == 200.0
    assert txns[1]["credit_amount"] == 200.0

    # Balance adjustment with mandatory reason
    adj_res = client.post(
        f"/api/customers/{ramesh['id']}/adjustments",
        headers=headers_a,
        json={
            "amount": 20.0,
            "adjustment_type": "DEBIT",
            "reason": "Cash rounding waiver",
        },
    )
    assert adj_res.status_code == 201
    adj_ledger = client.get(
        f"/api/customers/{ramesh['id']}/ledger",
        headers=headers_a,
    ).json()
    assert adj_ledger["customer"]["outstanding_balance"] == 80.0
    assert adj_ledger["transactions"][0]["transaction_type"] == "ADJUSTMENT"
    assert adj_ledger["transactions"][0]["running_balance"] == 80.0
    assert adj_ledger["transactions"][0]["adjustment_reason"] == "Cash rounding waiver"

    # 7. Ask for customer's balance using voice
    q_bal = client.post(
        "/api/voice/converse",
        headers=headers_a,
        json={
            "transcript": "Ramesh Kumar ka total udhaar kitna hai?",
            "language": "hi-IN",
            "conversation_id": "step5-conv",
        },
    ).json()
    assert q_bal["stage"] == "RESPONSE"
    assert q_bal["parsed"]["query_result"]["query_type"] == "CUSTOMER_BALANCE"
    assert "80" in q_bal["assistant_message"]

    # 8. Confirm a credit transaction using voice ("Haan")
    voice_cred_preview = client.post(
        "/api/voice/converse",
        headers=headers_a,
        json={
            "transcript": "Ramesh Patel ko 150 rupaye ka udhaar likh do.",
            "language": "hi-IN",
            "conversation_id": "step5-conv",
        },
    ).json()
    assert voice_cred_preview["stage"] == "CONFIRMATION"
    assert voice_cred_preview["parsed"]["preview"]["amount"] == 150.0

    voice_cred_confirm = client.post(
        "/api/voice/converse",
        headers=headers_a,
        json={
            "transcript": "Haan.",
            "language": "hi-IN",
            "conversation_id": "step5-conv",
        },
    ).json()
    assert voice_cred_confirm["stage"] == "SUCCESS"
    assert voice_cred_confirm["saved_result"]["customer_balance"] == 150.0

    # 9. Cancel a transaction using voice ("Nahi")
    cancel_preview = client.post(
        "/api/voice/converse",
        headers=headers_a,
        json={
            "transcript": "Ramesh Patel ko 500 rupaye ka udhaar likh do.",
            "language": "hi-IN",
            "conversation_id": "step5-conv-cancel",
        },
    ).json()
    assert cancel_preview["stage"] == "CONFIRMATION"

    cancel_action = client.post(
        "/api/voice/converse",
        headers=headers_a,
        json={
            "transcript": "Nahi",
            "language": "hi-IN",
            "conversation_id": "step5-conv-cancel",
        },
    ).json()
    assert cancel_action["stage"] == "CANCELLED"
    # Verify balance did NOT change
    patel_summary = client.get(f"/api/customers/{cust2['id']}", headers=headers_a).json()
    assert patel_summary["customer"]["outstanding_balance"] == 150.0

    # Voice command: "Add Suresh as a new customer"
    add_voice = client.post(
        "/api/voice/converse",
        headers=headers_a,
        json={
            "transcript": "Add Suresh as a new customer.",
            "language": "en-IN",
            "conversation_id": "step5-voice-add",
        },
    ).json()
    assert add_voice["stage"] == "CONFIRMATION"
    assert add_voice["parsed"]["intent"] == "CREATE_CUSTOMER"

    confirm_cust_add = client.post(
        "/api/voice/converse",
        headers=headers_a,
        json={
            "transcript": "Yes",
            "language": "en-IN",
            "conversation_id": "step5-voice-add",
        },
    ).json()
    assert confirm_cust_add["stage"] == "SUCCESS"
    assert "Suresh" in confirm_cust_add["assistant_message"]

    # Voice command: "Show Ramesh Kumar's transaction history."
    hist_voice = client.post(
        "/api/voice/converse",
        headers=headers_a,
        json={
            "transcript": "Show Ramesh Kumar's transaction history.",
            "language": "en-IN",
            "conversation_id": "step5-voice-hist",
        },
    ).json()
    assert hist_voice["stage"] == "RESPONSE"
    assert hist_voice["parsed"]["query_result"]["query_type"] == "CUSTOMER_TRANSACTION_HISTORY"
    assert len(hist_voice["parsed"]["query_result"]["data"]["transactions"]) >= 2

    # Voice command: "Which customers have pending payments?"
    pending_voice = client.post(
        "/api/voice/converse",
        headers=headers_a,
        json={
            "transcript": "Which customers have pending payments?",
            "language": "en-IN",
            "conversation_id": "step5-voice-pending",
        },
    ).json()
    assert pending_voice["stage"] == "RESPONSE"
    assert pending_voice["parsed"]["query_result"]["query_type"] == "OUTSTANDING_CUSTOMERS"

    # Voice command: "Show my top five customers by outstanding balance."
    top_voice = client.post(
        "/api/voice/converse",
        headers=headers_a,
        json={
            "transcript": "Show my top five customers by outstanding balance.",
            "language": "en-IN",
            "conversation_id": "step5-voice-top",
        },
    ).json()
    assert top_voice["stage"] == "RESPONSE"
    assert top_voice["parsed"]["query_result"]["query_type"] == "TOP_DEBTORS"
    assert len(top_voice["parsed"]["query_result"]["data"]["customers"]) >= 2

    # 10. Refresh & verify persistence in SQLite
    fresh_ledger = client.get(f"/api/customers/{ramesh['id']}/ledger", headers=headers_a).json()
    assert fresh_ledger["customer"]["outstanding_balance"] == 80.0
    assert len(fresh_ledger["transactions"]) == 3

    # Dashboard metrics verification
    dash = client.get("/api/dashboard/summary", headers=headers_a).json()
    assert dash["total_outstanding_udhaar"] >= 230.0  # 80 (Ramesh Kumar) + 150 (Ramesh Patel)
    assert dash["customers_with_pending_payments"] >= 2
    assert "customers_list" in dash

    # 11. Duplicate confirmation / idempotency verification
    dup_txn = client.post(
        "/api/transactions",
        headers=headers_a,
        json={
            "transaction_type": "CREDIT",
            "amount": 55.0,
            "customer_id": ramesh["id"],
            "idempotency_key": "step5-unique-idemp-1",
        },
    )
    assert dup_txn.status_code == 201

    dup_repeat = client.post(
        "/api/transactions",
        headers=headers_a,
        json={
            "transaction_type": "CREDIT",
            "amount": 55.0,
            "customer_id": ramesh["id"],
            "idempotency_key": "step5-unique-idemp-1",
        },
    )
    assert dup_repeat.status_code == 409
    assert dup_repeat.json()["detail"]["code"] == "DUPLICATE_IDEMPOTENCY_KEY"

    # 12. Multi-shop isolation: User B cannot access User A's customers or transactions
    signup_b = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Shopkeeper B",
            "phone": "9998887771",
            "email": "shopb@kirana.test",
            "password": "Password123",
            "shop_name": "Shop B Kirana",
        },
    ).json()
    headers_b = {"Authorization": f"Bearer {signup_b['token']}"}

    # Shop B customer list must be empty
    shop_b_customers = client.get("/api/customers", headers=headers_b).json()
    assert len(shop_b_customers) == 0

    # Shop B cannot access Shop A's customer
    access_attempt = client.get(f"/api/customers/{ramesh['id']}", headers=headers_b)
    assert access_attempt.status_code == 404

    # Shop B cannot create transaction for Shop A's customer
    post_attempt = client.post(
        "/api/transactions",
        headers=headers_b,
        json={
            "transaction_type": "CREDIT",
            "amount": 100.0,
            "customer_id": ramesh["id"],
        },
    )
    assert post_attempt.status_code == 404














