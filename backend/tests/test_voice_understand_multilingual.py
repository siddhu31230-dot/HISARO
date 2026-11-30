import pytest
from app.services.voice_understanding import understand_voice_command
from app.schemas import TransactionType

# Helper to simplify assertions
def assert_parsed(transcript, expected_intent=None, expected_amount=None, expect_clarification=False, missing_fields=None):
    resp = understand_voice_command(transcript)
    if expected_intent is not None:
        assert resp.intent == expected_intent
    if expected_amount is not None:
        assert pytest.approx(resp.amount, 0.01) == expected_amount
    assert resp.requires_clarification == expect_clarification
    if expect_clarification and missing_fields:
        for f in missing_fields:
            assert f in resp.clarification_fields
    return resp

# English commands
@pytest.mark.parametrize("cmd, intent, amount", [
    ("Add 200 rupees credit for Ramesh", TransactionType.CREDIT, 200),
    ("Ramesh paid 500 rupees", TransactionType.PAYMENT, 500),
    ("Today's sales are 1200 rupees", TransactionType.SALE, 1200),
    ("How much does Ramesh owe", TransactionType.QUERY, None),
    ("Add fifty rupees credit for Priya", TransactionType.CREDIT, 50),
    ("Priya paid twenty rupees", TransactionType.PAYMENT, 20),
    ("Sales today 300 rupees", TransactionType.SALE, 300),
    ("Balance of Amit", TransactionType.QUERY, None),
    ("Add 1000 rupees credit for Anil", TransactionType.CREDIT, 1000),
    ("Anil paid 250 rupees", TransactionType.PAYMENT, 250),
])
def test_english_commands(cmd, intent, amount):
    resp = assert_parsed(cmd, expected_intent=intent, expected_amount=amount)
    assert resp.transcript == cmd

# Hindi commands (Devanagari)
@pytest.mark.parametrize("cmd, intent, amount", [
    ("रमेश को 200 रुपया उधार लिख दो", TransactionType.CREDIT, 200),
    ("रमेश ने 500 रुपया दे दिया", TransactionType.PAYMENT, 500),
    ("आज की बिक्री 1200 रुपया है", TransactionType.SALE, 1200),
    ("रमेश कितना देनदार है", TransactionType.QUERY, None),
    ("प्रिया को पच्चीस रुपया उधार लिख दो", TransactionType.CREDIT, 25),
    ("प्रिया ने बीस रुपया दे दिया", TransactionType.PAYMENT, 20),
    ("बिक्री आज 300 रुपया", TransactionType.SALE, 300),
    ("अमित का बैलेंस क्या है", TransactionType.QUERY, None),
    ("अनिल को 1000 रुपया उधार लिख दो", TransactionType.CREDIT, 1000),
    ("अनिल ने 250 रुपया दे दिया", TransactionType.PAYMENT, 250),
])
def test_hindi_commands(cmd, intent, amount):
    resp = assert_parsed(cmd, expected_intent=intent, expected_amount=amount)
    assert resp.transcript == cmd

# Telugu commands (transliterated for simplicity)
@pytest.mark.parametrize("cmd, intent, amount", [
    ("Ramesh ki 200 rupayalanu udhaar cheyandi", TransactionType.CREDIT, 200),
    ("Ramesh 500 rupayalu ichadu", TransactionType.PAYMENT, 500),
    ("I roju sales 1200 rupayalu", TransactionType.SALE, 1200),
    ("Ramesh ki balance enta", TransactionType.QUERY, None),
    ("Priya ki 25 rupayalu udhaar cheyandi", TransactionType.CREDIT, 25),
    ("Priya 20 rupayalu ichindi", TransactionType.PAYMENT, 20),
    ("I roju sales 300 rupayalu", TransactionType.SALE, 300),
    ("Amit ki balance enti", TransactionType.QUERY, None),
    ("Anil ki 1000 rupayalu udhaar cheyandi", TransactionType.CREDIT, 1000),
    ("Anil 250 rupayalu ichadu", TransactionType.PAYMENT, 250),
])
def test_telugu_commands(cmd, intent, amount):
    resp = assert_parsed(cmd, expected_intent=intent, expected_amount=amount)
    assert resp.transcript == cmd

# Hinglish commands (mixed English/Hindi words)
@pytest.mark.parametrize("cmd, intent, amount", [
    ("Ramesh ko 200 rupees ka udhaar likh do", TransactionType.CREDIT, 200),
    ("Ramesh ne 500 rupaye de diye", TransactionType.PAYMENT, 500),
    ("Aaj ki sales 1200 rupees hai", TransactionType.SALE, 1200),
    ("Ramesh ka balance kya hai", TransactionType.QUERY, None),
    ("Priya ko 25 rupees udhaar do", TransactionType.CREDIT, 25),
    ("Priya ne 20 rupees diye", TransactionType.PAYMENT, 20),
    ("Sales today 300 rupees", TransactionType.SALE, 300),
    ("Amit ka balance?", TransactionType.QUERY, None),
    ("Anil ko 1000 rupees udhaar likh do", TransactionType.CREDIT, 1000),
    ("Anil ne 250 rupees diye", TransactionType.PAYMENT, 250),
])
def test_hinglish_commands(cmd, intent, amount):
    resp = assert_parsed(cmd, expected_intent=intent, expected_amount=amount)
    assert resp.transcript == cmd

# Edge cases: missing amount, unknown customer, ambiguous command
@pytest.mark.parametrize("cmd, missing", [
    ("Add credit for Ramesh", ["amount"]),
    ("Ramesh ka udhaar", []),  # ambiguous intent
    ("Add 200 rupees credit for XYZunknown", ["customer"]),
    ("Ramesh ko 200 rupees ka udhaar likh do", []),  # valid full command
])
def test_edge_cases(cmd, missing):
    resp = understand_voice_command(cmd)
    if missing:
        assert resp.requires_clarification
        for field in missing:
            assert field in resp.clarification_fields
    else:
        # When intent is ambiguous, parser should set intent to UNKNOWN and ask clarification
        if "udhaar" in cmd.lower() and not any(num in cmd for num in ["200", "200 rupees"]):
            assert resp.requires_clarification
            assert "intent" in resp.clarification_fields
        else:
            # Should parse correctly
            assert not resp.requires_clarification
