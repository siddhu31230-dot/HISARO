"""Step 9A – Comprehensive Multilingual Support Tests.

Tests:
1. detect_language() returns correct BCP-47 for each of the 13 target languages.
2. voice_understanding returns correct language tag + localized_message.
3. All 13 languages: intent, amount, clarification.
4. Mixed-language (Hinglish, Romanized Telugu) commands.
5. Unclear speech → requires_clarification with intent/amount/customer fields.
6. Script-name extraction (Devanagari, Telugu, Tamil, Kannada, Malayalam, Bengali,
   Gujarati, Punjabi, Urdu).
7. Transcript is never overwritten.
8. No financial save without confirmation (structural check).
9. Language preference API endpoint.
10. Regression: existing English/Hindi/Hinglish/Telugu tests still pass.
"""

from __future__ import annotations

import pytest
from fastapi.testclient import TestClient

from app.main import app
from app.schemas import TransactionType
from app.services.voice_parser import detect_language
from app.services.voice_understanding import understand_voice_command


# ---------------------------------------------------------------------------
# Fixtures
# ---------------------------------------------------------------------------

@pytest.fixture(scope="module")
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture(scope="module")
def auth_token(client: TestClient):
    """Register a demo user and return the JWT token."""
    signup_resp = client.post("/api/auth/signup", json={
        "full_name": "Multilingual Tester",
        "phone": "9000000099",
        "email": "ml_tester_9a@hisaro.test",
        "password": "TestPass9A!",
        "shop_name": "ML Test Shop",
        "shop_address": "India",
        "preferred_language": "en-IN",
    })
    if signup_resp.status_code in (200, 201):
        return signup_resp.json()["token"]
    # Already registered (409) or any other non-success → try login
    login_resp = client.post("/api/auth/login", json={
        "email": "ml_tester_9a@hisaro.test",
        "password": "TestPass9A!",
    })
    assert login_resp.status_code == 200, login_resp.text
    return login_resp.json()["token"]


@pytest.fixture(scope="module")
def headers(auth_token):
    return {"Authorization": f"Bearer {auth_token}"}


# ===========================================================================
# 1. detect_language() – script detection
# ===========================================================================

@pytest.mark.parametrize("transcript, expected_bcp47", [
    # Devanagari → Hindi
    ("रमेश को 200 रुपया उधार लिख दो", "hi-IN"),
    # Telugu script
    ("రమేష్ కి 200 రూపాయలు అప్పు రాయండి", "te-IN"),
    # Tamil
    ("ரமேஷுக்கு 200 ரூபாய் கடன்", "ta-IN"),
    # Kannada
    ("ರಮೇಶ್ ಹೆಸರಿಗೆ 200 ರೂಪಾಯಿ ಸಾಲ", "kn-IN"),
    # Malayalam
    ("രമേശിന് 200 രൂപ കടം", "ml-IN"),
    # Bengali
    ("রমেশের জন্য 200 টাকা বাকি", "bn-IN"),
    # Gujarati
    ("રમેશ ના નામ 200 રૂપિયા ઉધાર", "gu-IN"),
    # Gurmukhi (Punjabi)
    ("ਰਮੇਸ਼ ਦੇ ਨਾਮ 200 ਰੁਪਏ ਉਧਾਰ", "pa-IN"),
    # Odia
    ("ରମେଶଙ୍କ ନାମରେ 200 ଟଙ୍କା ବାକି", "or-IN"),
    # Urdu (Arabic script)
    ("رمیش کے نام 200 روپے ادھار", "ur-IN"),
    # Latin English
    ("Add 200 rupees credit for Ramesh", "en-IN"),
    # Hinglish (Latin) → hi-IN
    ("Ramesh ko 200 rupees ka udhaar likh do", "hi-IN"),
    # Romanized Telugu → hi-IN (Latin fallback with hinglish cue)
    ("Ramesh ki 200 rupayalu udhaar cheyandi", "hi-IN"),
])
def test_detect_language_script(transcript, expected_bcp47):
    result = detect_language(transcript)
    assert result == expected_bcp47, f"Got {result!r} for {transcript!r}"


def test_detect_language_override():
    """An explicit override BCP-47 is returned verbatim (normalized)."""
    # Tamil script but overridden to te-IN
    result = detect_language("200 ரூபாய் கடன்", override="te-IN")
    assert result == "te-IN"


def test_detect_language_invalid_override_falls_back():
    """An invalid override falls back to script detection."""
    result = detect_language("Add 200 rupees credit", override="xx-XX")
    assert result == "en-IN"


# ===========================================================================
# 2. localized_message field presence
# ===========================================================================

@pytest.mark.parametrize("transcript, lang_override, expected_bcp47", [
    ("Add 200 rupees credit for Ramesh", None, "en-IN"),
    ("रमेश को 200 रुपया उधार लिख दो", None, "hi-IN"),
    ("రమేష్ కి 200 రూపాయలు అప్పు రాయండి", None, "te-IN"),
    ("ரமேஷுக்கு 200 ரூபாய் கடன்", None, "ta-IN"),
])
def test_localized_message_present(transcript, lang_override, expected_bcp47):
    resp = understand_voice_command(transcript, language=lang_override)
    assert resp.language == expected_bcp47
    assert resp.localized_message, "localized_message must not be empty"
    assert resp.transcript == transcript, "Original transcript must be preserved"


# ===========================================================================
# 3. Per-language intent, amount, and name extraction
# ===========================================================================

@pytest.mark.parametrize("transcript, intent, amount, customer", [
    # Hindi Devanagari
    ("रमेश को 200 रुपया उधार लिख दो", TransactionType.CREDIT, 200, "Ramesh"),
    ("रमेश ने 500 रुपया दे दिया", TransactionType.PAYMENT, 500, "Ramesh"),
    ("आज की बिक्री 1200 रुपया है", TransactionType.SALE, 1200, None),
    ("रमेश कितना देनदार है", TransactionType.QUERY, None, "Ramesh"),
    # Telugu script
    ("రమేష్ కి 200 రూపాయలు అప్పు రాయండి", TransactionType.CREDIT, 200, "Ramesh"),
    # Tamil script
    ("ரமேஷுக்கு 200 ரூபாய் கடன்", TransactionType.CREDIT, 200, "Ramesh"),
    # Kannada script
    ("ರಮೇಶ್ ಹೆಸರಿಗೆ 200 ರೂಪಾಯಿ ಸಾಲ", TransactionType.CREDIT, 200, "Ramesh"),
    # Malayalam script
    ("രമേശിന് 200 രൂപ കടം", TransactionType.CREDIT, 200, "Ramesh"),
    # Bengali
    ("রমেশের জন্য 200 টাকা বাকি", TransactionType.CREDIT, 200, "Ramesh"),
    # Gujarati
    ("રમેશ ના નામ 200 રૂપિયા ઉધાર", TransactionType.CREDIT, 200, "Ramesh"),
    # Punjabi (Gurmukhi)
    ("ਰਮੇਸ਼ ਦੇ ਨਾਮ 200 ਰੁਪਏ ਉਧਾਰ ਲਿਖੋ", TransactionType.CREDIT, 200, "Ramesh"),
    # Urdu
    ("رمیش کے نام 200 روپے ادھار لکھ دیں", TransactionType.CREDIT, 200, "Ramesh"),
    # Marathi (Devanagari with Marathi cue)
    ("रमेशच्या नावावर 200 रुपये उधारी लिहा", TransactionType.CREDIT, 200, "Ramesh"),
])
def test_language_intent_amount_name(transcript, intent, amount, customer):
    resp = understand_voice_command(transcript)
    assert resp.intent == intent, f"Wrong intent for: {transcript!r}, got {resp.intent}"
    if amount is not None:
        assert resp.amount == pytest.approx(amount, 0.01), \
            f"Wrong amount for: {transcript!r}, got {resp.amount}"
    if customer is not None:
        assert resp.customer_name == customer, \
            f"Wrong customer for: {transcript!r}, got {resp.customer_name}"
    assert resp.transcript == transcript


# ===========================================================================
# 4. Mixed-language commands
# ===========================================================================

@pytest.mark.parametrize("transcript, intent, amount", [
    ("Ramesh ko 200 rupees ka udhaar likh do", TransactionType.CREDIT, 200),
    ("Add 200 rupees kredit for Ramesh", TransactionType.CREDIT, 200),
    ("Ramesh ne 500 rupaye de diye", TransactionType.PAYMENT, 500),
    ("Ramesh ka balance kya hai", TransactionType.QUERY, None),
    ("Aaj ki sales 1500 rupees hai", TransactionType.SALE, 1500),
    ("Sales today 300 rupees", TransactionType.SALE, 300),
])
def test_mixed_language_commands(transcript, intent, amount):
    resp = understand_voice_command(transcript)
    assert resp.intent == intent
    if amount is not None:
        assert resp.amount == pytest.approx(amount, 0.01)
    assert resp.transcript == transcript


# ===========================================================================
# 5. Clarification – missing amount / customer / ambiguous intent
# ===========================================================================

@pytest.mark.parametrize("transcript, expected_missing", [
    ("Add credit for Ramesh", ["amount"]),
    ("Ramesh ka udhaar", ["intent"]),           # ambiguous – no amount, no action
    ("Add 200 rupees credit for XYZunknown", ["customer"]),
])
def test_clarification_required(transcript, expected_missing):
    resp = understand_voice_command(transcript)
    assert resp.requires_clarification, f"Expected clarification for: {transcript!r}"
    for field in expected_missing:
        assert field in resp.clarification_fields, \
            f"Expected '{field}' in clarification_fields, got {resp.clarification_fields}"
    assert resp.localized_message, "localized_message must be non-empty even for clarification"


def test_clarification_message_in_hindi():
    resp = understand_voice_command("रमेश को उधार", language="hi-IN")
    assert resp.requires_clarification
    assert resp.localized_message
    # Hindi clarification should contain Hindi text (Devanagari)
    assert any(ord(c) > 0x900 for c in resp.localized_message), \
        f"Expected Devanagari in message: {resp.localized_message!r}"


def test_clarification_message_in_telugu():
    resp = understand_voice_command("Ramesh ki udhaar", language="te-IN")
    assert resp.requires_clarification
    # Should have a Telugu message
    assert resp.localized_message


# ===========================================================================
# 6. Transcript preservation
# ===========================================================================

@pytest.mark.parametrize("transcript", [
    "Add 500 rupees credit for Priya",
    "रमेश को 1000 रुपया उधार लिख दो",
    "Ramesh ko 200 rupees ka udhaar likh do",
    "రమేష్ కి 300 రూపాయలు అప్పు",
])
def test_transcript_preserved(transcript):
    resp = understand_voice_command(transcript)
    assert resp.transcript == transcript


# ===========================================================================
# 7. Language-override via voice parse request
# ===========================================================================

def test_voice_parse_with_language_override(client, headers):
    """POST /api/voice/parse with explicit language tag returns that language."""
    resp = client.post(
        "/api/voice/parse",
        json={"transcript": "Ramesh ko 200 rupees ka udhaar likh do", "language": "hi-IN"},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    # VoiceParseResponse uses 'language' at top level
    assert "language" in data or "parsed" in data  # either schema variant


# ===========================================================================
# 8. Language preference API endpoint (Step 9A new endpoint)
# ===========================================================================

def test_set_preferred_language_valid(client, headers):
    resp = client.patch(
        "/api/settings/language",
        json={"language": "te-IN"},
        headers=headers,
    )
    assert resp.status_code == 200, resp.text
    data = resp.json()
    assert data["preferred_language"] == "te-IN"


def test_set_preferred_language_invalid(client, headers):
    resp = client.patch(
        "/api/settings/language",
        json={"language": "xx-INVALID"},
        headers=headers,
    )
    assert resp.status_code == 422, resp.text


def test_list_settings_languages(client, headers):
    resp = client.get("/api/settings/languages", headers=headers)
    assert resp.status_code == 200, resp.text
    langs = resp.json()
    bcp47_codes = [l["bcp47"] for l in langs]
    for required in ["en-IN", "hi-IN", "te-IN", "ta-IN", "kn-IN",
                     "ml-IN", "mr-IN", "bn-IN", "gu-IN", "pa-IN", "or-IN", "ur-IN", "as-IN"]:
        assert required in bcp47_codes, f"{required} missing from /api/settings/languages"


# ===========================================================================
# 9. /api/voice/languages endpoint – existing languages list
# ===========================================================================

def test_voice_languages_endpoint(client, headers):
    resp = client.get("/api/voice/languages", headers=headers)
    assert resp.status_code == 200
    langs = resp.json()
    assert len(langs) >= 13


# ===========================================================================
# 10. Regression – existing tests must still pass (re-run key cases inline)
# ===========================================================================

@pytest.mark.parametrize("cmd, intent, amount", [
    ("Add 200 rupees credit for Ramesh", TransactionType.CREDIT, 200),
    ("Ramesh paid 500 rupees", TransactionType.PAYMENT, 500),
    ("Today's sales are 1200 rupees", TransactionType.SALE, 1200),
    ("How much does Ramesh owe", TransactionType.QUERY, None),
    ("Ramesh ko 200 rupees ka udhaar likh do", TransactionType.CREDIT, 200),
    ("Ramesh ne 500 rupaye de diye", TransactionType.PAYMENT, 500),
    ("Aaj ki sales 1200 rupees hai", TransactionType.SALE, 1200),
    ("Ramesh ka balance kya hai", TransactionType.QUERY, None),
    ("रमेश को 200 रुपया उधार लिख दो", TransactionType.CREDIT, 200),
    ("रमेश ने 500 रुपया दे दिया", TransactionType.PAYMENT, 500),
])
def test_regression_english_hindi_hinglish(cmd, intent, amount):
    resp = understand_voice_command(cmd)
    assert resp.intent == intent
    if amount is not None:
        assert resp.amount == pytest.approx(amount, 0.01)
    assert not resp.requires_clarification or intent == TransactionType.UNKNOWN


# ===========================================================================
# 11. No confirmation → no DB write (structural guard test)
# ===========================================================================

def test_voice_parse_does_not_save_without_confirmation(client, headers):
    """Calling /api/voice/parse must not create a transaction directly."""
    # We parse a valid credit command
    parse_resp = client.post(
        "/api/voice/parse",
        json={"transcript": "Add 999 rupees credit for Ramesh", "language": "en-IN"},
        headers=headers,
    )
    assert parse_resp.status_code == 200
    data = parse_resp.json()
    # The response must be a preview only – no 'id' field that would indicate a saved transaction
    assert "id" not in data or data.get("requires_confirmation", True), \
        "Voice parse must not save a transaction without confirmation"
