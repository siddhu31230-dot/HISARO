"""Multilingual deterministic voice command and query parser for HISARO.

Supports English, Hinglish, Hindi (Devanagari + transliterated), and Telugu
(Telugu script + transliterated) without requiring external paid LLM API keys.
"""

from __future__ import annotations

import difflib
import json
import logging
import os
import re
import uuid
from pathlib import Path
from typing import Any

import httpx

from app.schemas import (
    CustomerSummary,
    PaymentMode,
    ProductOut,
    SupplierSummary,
    TransactionType,
    VoiceParseResponse,
    VoiceQueryResult,
    VoiceTransactionPreview,
)
from app.services import ledger

logger = logging.getLogger("hisaro.nlu")

# ---------------------------------------------------------------------------
# BCP-47 script-to-language mapping (Step 9A)
# ---------------------------------------------------------------------------
# Unicode block → canonical BCP-47 tag. Ordered by specificity; first match wins.
SCRIPT_LANGUAGE_MAP: list[tuple[str, str]] = [
    # (unicode-regex-pattern, bcp47-tag)
    (r"[\u0A80-\u0AFF]", "gu-IN"),   # Gujarati
    (r"[\u0A00-\u0A7F]", "pa-IN"),   # Gurmukhi (Punjabi)
    (r"[\u0B00-\u0B7F]", "or-IN"),   # Odia
    (r"[\u0B80-\u0BFF]", "ta-IN"),   # Tamil
    (r"[\u0C00-\u0C7F]", "te-IN"),   # Telugu
    (r"[\u0C80-\u0CFF]", "kn-IN"),   # Kannada
    (r"[\u0D00-\u0D7F]", "ml-IN"),   # Malayalam
    (r"[\u0980-\u09FF]", "bn-IN"),   # Bengali / Assamese (resolved below)
    (r"[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]", "ur-IN"),  # Arabic-Perso (Urdu)
    (r"[\u0900-\u097F]", "hi-IN"),   # Devanagari (Hindi default; Marathi distinguished below)
]

# Marathi-specific Devanagari cue words (distinguish from Hindi)
_MARATHI_CUES = {"उधारी", "पैसे", "रुपये", "लिहा", "द्यायचे", "घेतले"}

# Assamese-specific Bengali-script cue words
_ASSAMESE_CUES = {"টকা", "লিখক", "দিয়ক", "বাকী", "ৰমেশ", "সোধোক"}


def detect_language(transcript: str, override: str | None = None) -> str:
    """Return the most likely BCP-47 language tag for *transcript*.

    If *override* is provided and is a valid BCP-47 tag, it is returned directly
    so users can pin a language from the UI.

    Priority: override → Unicode-script detection → Hinglish/Latin heuristic → en-IN
    """
    from app.services.languages import normalize_bcp47, VALID_BCP47_CODES

    # Explicit override wins
    if override and override.strip().lower().replace("_", "-") in {c.lower() for c in VALID_BCP47_CODES}:
        return normalize_bcp47(override)

    # Script-based detection (most reliable for Indic scripts)
    for pattern, lang in SCRIPT_LANGUAGE_MAP:
        if re.search(pattern, transcript):
            # Disambiguate Bengali vs Assamese
            if lang == "bn-IN" and any(cue in transcript for cue in _ASSAMESE_CUES):
                return "as-IN"
            # Disambiguate Hindi vs Marathi (both Devanagari)
            if lang == "hi-IN" and any(cue in transcript for cue in _MARATHI_CUES):
                return "mr-IN"
            return lang

    # Latin-script heuristic: Hinglish/Telugu-Roman vs plain English
    hinglish_cues = {"ko", "ka", "ki", "ne", "se", "rupaye", "udhaar", "udhar",
                     "kitna", "kitni", "aaj", "hui", "diye", "likh", "baki", "dikhao",
                     "cheyandi", "ichadu", "ichindi", "enta", "enti", "appu", "rupayalu"}
    tokens = set(re.findall(r"[a-z]+", transcript.lower()))
    if tokens & hinglish_cues:
        return "hi-IN"   # treat Hinglish as hi-IN for response purposes

    return "en-IN"

# Map all major Indian script & Perso-Arabic numerals to ASCII digits
_UNICODE_DIGITS = str.maketrans(
    "०१२३४५६७८९"
    "০১২৩৪৫৬৭৮৯"
    "੦੧੨੩੪੫੬੭੮੯"
    "૦૧૨૩૪૫૬૭૮૯"
    "୦୧୨୩୪୫୬୭୮୯"
    "௦௧௨௩௪௫௬௭௮௯"
    "౦౧౨౩౪౫౬౭౮౯"
    "೦೧೨೩೪೫೬೭೮೯"
    "൦൧൨൩൪൫൬൭൮൯"
    "۰۱۲۳۴۵۶۷۸۹"
    "٠١٢٣٤٥٦٧٨٩",
    "0123456789" * 11,
)

_WORD_UNITS: dict[str, int] = {
    # English
    "zero": 0,
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
    "fifteen": 15,
    "twenty": 20,
    "twenty five": 25,
    "thirty": 30,
    "forty": 40,
    "fifty": 50,
    "sixty": 60,
    "seventy": 70,
    "eighty": 80,
    "ninety": 90,
    # Hindi / Hinglish
    "ek": 1,
    "do": 2,
    "teen": 3,
    "char": 4,
    "chaar": 4,
    "paanch": 5,
    "panch": 5,
    "chhe": 6,
    "saat": 7,
    "aath": 8,
    "nau": 9,
    "das": 10,
    "bees": 20,
    "pachis": 25,
    "pachees": 25,
    "tees": 30,
    "chalis": 40,
    "pachas": 50,
    "pachaas": 50,
    "saath": 60,
    "sattar": 70,
    "assi": 80,
    "nabbe": 90,
    "dedh": 150,
    "dhai": 250,
    # Telugu phonetic & colloquial variants
    "oka": 1,
    "okati": 1,
    "rendu": 2,
    "reendu": 2,
    "rendo": 2,
    "moodu": 3,
    "mudu": 3,
    "nalugu": 4,
    "naalugu": 4,
    "aidu": 5,
    "aido": 5,
    "ayidu": 5,
    "ayido": 5,
    "aaru": 6,
    "edu": 7,
    "yedu": 7,
    "enimidi": 8,
    "tommidi": 9,
    "tomidi": 9,
    "padi": 10,
    "padhi": 10,
    "iravai": 20,
    "muppai": 30,
    "nalabai": 40,
    "nalabhai": 40,
    "yabhai": 50,
    "yaabhai": 50,
    "aravai": 60,
    "debbai": 70,
    "enabhai": 80,
    "tombhai": 90,
    # Hindi Devanagari words
    "एक": 1,
    "दो": 2,
    "तीन": 3,
    "चार": 4,
    "पांच": 5,
    "पाँच": 5,
    "छह": 6,
    "सात": 7,
    "आठ": 8,
    "नौ": 9,
    "दस": 10,
    "बीस": 20,
    "पच्चीस": 25,
    "तीस": 30,
    "चालीस": 40,
    "पचास": 50,
    "साठ": 60,
    "सत्तर": 70,
    "अस्सी": 80,
    "नब्बे": 90,
    # Telugu script numbers
    "ఒకటి": 1,
    "రెండు": 2,
    "మూడు": 3,
    "నాలుగు": 4,
    "ఐదు": 5,
    "ఆరు": 6,
    "ఏడు": 7,
    "ఎనిమిది": 8,
    "తొమ్మిది": 9,
    "పది": 10,
    "ఇరవై": 20,
    "ఇరవై ఐదు": 25,
    "ముప్పై": 30,
    "నలభై": 40,
    "యాభై": 50,
    "అరవై": 60,
    "డెబ్బై": 70,
    "ఎనభై": 80,
    "తొంభై": 90,
}

_HUNDRED_WORDS = {"hundred", "sau", "so", "vandha", "vandalu", "vanda", "vandal", "vandhalu", "सौ", "वंद", "వంద", "వందలు", "शंभर"}
_THOUSAND_WORDS = {"thousand", "hazaar", "hazar", "hajaar", "khazad", "khazar", "veyi", "velu", "వేయి", "వేలు", "हज़ार", "हजार", "हजारो"}

_STOP_WORDS = {
    "ko",
    "ka",
    "ki",
    "ke",
    "ne",
    "se",
    "me",
    "mein",
    "par",
    "pe",
    "rupaye",
    "rupees",
    "rupee",
    "rs",
    "inr",
    "rupaiye",
    "udhaar",
    "udhar",
    "credit",
    "likh",
    "likho",
    "do",
    "de",
    "diya",
    "diye",
    "di",
    "hai",
    "hain",
    "tha",
    "thi",
    "hua",
    "hui",
    "aaj",
    "abhi",
    "usne",
    "uska",
    "usko",
    "unhone",
    "isne",
    "inhone",
    "kisi",
    "kisne",
    "paise",
    "paisa",
    "paeesa",
    "पैसे",
    "पैसा",
    "dabbulu",
    "డబ్బులు",
    "kal",
    "parson",
    "yesterday",
    "ninna",
    "कल",
    "काल",
    "jod",
    "jodo",
    "jodna",
    "bhi",
    "today",
    "sale",
    "sales",
    "bikri",
    "payment",
    "paid",
    "pay",
    "jama",
    "mila",
    "mile",
    "received",
    "add",
    "record",
    "show",
    "tell",
    "kitna",
    "kitni",
    "kitne",
    "total",
    "baki",
    "baaki",
    "balance",
    "owe",
    "owes",
    "money",
    "customers",
    "customer",
    "appu",
    "entha",
    "undi",
    "rayandi",
    "ichadu",
    "icchadu",
    "chesadu",
    "ee",
    "roju",
    "karta",
    "karo",
    "kare",
    "karna",
    "nam",
    "naam",
    "khata",
    "ledger",
    "recent",
    "transactions",
    "transaction",
    "hisab",
    "hisaab",
    "for",
    "to",
    "from",
    "of",
    "the",
    "my",
    "me",
    "who",
    "how",
    "much",
    "does",
    "what",
    "is",
    "are",
    "please",
    "give",
    "took",
    "gave",
    "उधार",
    "रुपये",
    "रुपए",
    "को",
    "का",
    "की",
    "ने",
    "से",
    "लिख",
    "दो",
    "आज",
    "कितना",
    "कितनी",
    "हुई",
    "दे",
    "दिए",
    "है",
    "अप्पु",
    "కి",
    "కు",
    "కో",
    "గారికి",
    "gariki",
    "dabbulu",
    "డబ్బులు",
    "రూపాయలు",
    "అప్పు",
    "రాయండి",
    "ఇచ్చాడు",
    "ఇచ్చారు",
    "వచ్చింది",
    "ivvandi",
    "icharu",
    "ఎంత",
    "ఉంది",
    "ఈ",
    "రోజు",
    "సేల్",
}

_GENERIC_RECORD_MARKERS = [
    "likh",
    "likho",
    "likh do",
    "likhlo",
    "लिख",
    "लिखो",
    "लिख दो",
    "लिहा",
    "రాయండి",
    "రాయు",
    "লিখে",
    "লিখক",
    "નોંધો",
    "ದಾಖಲಿಸಿ",
    "note",
    "record",
    "entry",
    "jod",
    "jodo",
    "jod do",
    "jodna",
]

_EXPLICIT_CREDIT_MARKERS = [
    "udhaar",
    "udhar",
    "udaar",
    "udar",
    "hoodhaar",
    "hoodhar",
    "credit",
    "khata",
    "khate",
    "appu",
    "appur",
    "baaki",
    "baki",
    "owed",
    "उधार",
    "उधारो",
    "उदार",
    "उदारो",
    "उदहार",
    "हूदार",
    "बाकी",
    "ऋण",
    "बरय",
    "दाहार",
    "అప్పు",
    "బాకీ",
    "கடனாக",
    "கடன்",
    "கடனுக்கு",
    "பற்று",
    "বাকি",
    "বাকী",
    "ধার",
    "উধার",
    "ઉધાર",
    "બાકી",
    "ಬಾಕಿ",
    "ಸಾಲ",
    "കടം",
    "ബാക്കി",
    "ਉਧਾਰ",
    "ਬਾਕੀ",
    "ବାକି",
    "ଉଧାର",
    "ادھار",
    "قرض",
    "باقی",
]

_CREDIT_MARKERS = _EXPLICIT_CREDIT_MARKERS + _GENERIC_RECORD_MARKERS

_PAYMENT_MARKERS = [
    "payment",
    "payments",
    "collected",
    "paid",
    "pay",
    "jama",
    "ajama",
    "de diya",
    "de diye",
    "de di",
    "diya",
    "diye",
    "received",
    "mila",
    "mile",
    "wapas",
    "vaapas",
    "vasool",
    "settled",
    "gave",
    "ichadu",
    "icchadu",
    "icharu",
    "chesadu",
    "दिए",
    "दिया",
    "जमा",
    "मिला",
    "ఇచ్చాడు",
    "ఇచ్చారు",
    "చెల్లించారు",
    "கொடுத்தார்",
    "செலுத்தினார்",
    "দিয়েছে",
    "দিলেন",
    "জমা",
    "આપ્યા",
    "જમા",
    "ચૂકવ્યા",
    "ಕೊಟ್ಟರು",
    "ನೀಡಿದರು",
    "ಜಮಾ",
    "തന്നു",
    "നൽകി",
    "ਦਿੱਤੇ",
    "ਜਮ੍ਹਾਂ",
    "دیے",
    "جمع",
    "ادائیگی",
]

_SALE_MARKERS = [
    "sale",
    "sales",
    "bikri",
    "becha",
    "bechi",
    "galla",
    "cash sale",
    "counter sale",
    "सेल",
    "बिक्री",
    "विक्री",
    "సేల్",
    "అమ్మకం",
    "விற்பனை",
    "சேல்",
    "বিক্রি",
    "সেল",
    "વેચાણ",
    "સેલ",
    "ಮಾರಾಟ",
    "ಸೇಲ್",
    "വിൽപ്പന",
    "സെയിൽ",
    "ਵਿਕਰੀ",
    "ਸੇਲ",
    "فروخت",
    "سیل",
]

_QUERY_MARKERS = [
    "kitna",
    "kitni",
    "kitne",
    "how much",
    "what is",
    "show",
    "list",
    "tell",
    "bataye",
    "batao",
    "dikhao",
    "check",
    "who owes",
    "owe me",
    "payments collected",
    "total payments",
    "today's sales",
    "todays sales",
    "total sales",
    "recent transactions",
    "total udhaar",
    "total udhar",
    "total credit",
    "entha",
    "undi",
    "evaru",
    "cheppu",
    "chupinchu",
    "balance",
    "कितना",
    "कितनी",
    "दिखाओ",
    "बताओ",
    "ఎంత",
    "ఉంది",
    "చూపించు",
    "எவ்வளவு",
    "எத்தனை",
    "காட்டு",
    "কত",
    "দেখাও",
    "કેટલા",
    "કેટલું",
    "બતાવો",
    "ಎಷ್ಟು",
    "ತೋರಿಸಿ",
    "എത്ര",
    "കാണിക്കുക",
    "ਕਿੰਨਾ",
    "ਕਿੰਨੇ",
    "ਦੱਸੋ",
    "کتنا",
    "کتنی",
    "دکھائیں",
    "?",
]


def _detect_style(transcript: str, language: str) -> str:
    """Choose response language style based on transcript cues or selected language.

    Extended for Step 9A: delegates to detect_language() for BCP-47 resolution,
    then maps to a style string for backward compatibility.
    """
    bcp47 = detect_language(transcript, override=language if language else None)
    # Map BCP-47 to parser style strings used by the rest of voice_parser
    _STYLE_MAP = {
        "te-IN": "telugu_roman",
        "ta-IN": "tamil_roman",
        "kn-IN": "kannada_roman",
        "ml-IN": "malayalam_roman",
        "mr-IN": "hinglish",   # Marathi uses Devanagari, same parser style as Hindi
        "bn-IN": "bengali_roman",
        "gu-IN": "gujarati_roman",
        "pa-IN": "punjabi_roman",
        "or-IN": "odia_roman",
        "ur-IN": "hinglish",   # Urdu Nastaliq – fallback to hinglish style
        "as-IN": "bengali_roman",  # Assamese uses Bengali script
        "hi-IN": "hinglish",
        "en-IN": "english",
    }
    return _STYLE_MAP.get(bcp47, "english")


_INDIC_BLOCK_BASES = (
    0x0900,  # Devanagari
    0x0980,  # Bengali / Assamese
    0x0A00,  # Gurmukhi
    0x0A80,  # Gujarati
    0x0B00,  # Odia
    0x0B80,  # Tamil
    0x0C00,  # Telugu
    0x0C80,  # Kannada
    0x0D00,  # Malayalam
)

_INDIC_OFFSET_VOWELS = {
    0x05: "a", 0x06: "aa", 0x07: "i", 0x08: "ee", 0x09: "u", 0x0A: "oo",
    0x0B: "ri", 0x0E: "e", 0x0F: "e", 0x10: "ai", 0x12: "o", 0x13: "o", 0x14: "au",
}

_INDIC_OFFSET_MATRAS = {
    0x3E: "a", 0x3F: "i", 0x40: "ee", 0x41: "u", 0x42: "oo", 0x43: "ri",
    0x46: "e", 0x47: "e", 0x48: "ai", 0x4A: "o", 0x4B: "o", 0x4C: "au",
    0x02: "n", 0x01: "n", 0x03: "h",
}

_INDIC_OFFSET_CONS = {
    0x15: "k", 0x16: "kh", 0x17: "g", 0x18: "gh", 0x19: "ng",
    0x1A: "ch", 0x1B: "chh", 0x1C: "j", 0x1D: "jh", 0x1E: "ny",
    0x1F: "t", 0x20: "th", 0x21: "d", 0x22: "dh", 0x23: "n",
    0x24: "t", 0x25: "th", 0x26: "d", 0x27: "dh", 0x28: "n", 0x29: "n",
    0x2A: "p", 0x2B: "ph", 0x2C: "b", 0x2D: "bh", 0x2E: "m",
    0x2F: "y", 0x30: "r", 0x31: "r", 0x32: "l", 0x33: "l", 0x34: "l",
    0x35: "v", 0x36: "sh", 0x37: "sh", 0x38: "s", 0x39: "h",
}

_ARABIC_PHONETIC = {
    "ا": "a", "آ": "aa", "ب": "b", "پ": "p", "ت": "t", "ٹ": "t", "ث": "s",
    "ج": "j", "چ": "ch", "ح": "h", "خ": "kh", "د": "d", "ڈ": "d", "ذ": "z",
    "ر": "r", "ڑ": "r", "ز": "z", "ژ": "zh", "س": "s", "ش": "sh", "ص": "s",
    "ض": "z", "ط": "t", "ظ": "z", "ع": "a", "غ": "gh", "ف": "f", "ق": "q",
    "ک": "k", "ك": "k", "گ": "g", "ل": "l", "م": "m", "ن": "n", "ں": "n",
    "و": "o", "ہ": "h", "ھ": "h", "ی": "i", "ے": "e", "ئ": "i", "ي": "i",
}


def _indic_block_and_offset(ch: str) -> tuple[int, int] | None:
    cp = ord(ch)
    for base in _INDIC_BLOCK_BASES:
        if base <= cp < base + 0x80:
            return base, cp - base
    return None


def _transliterate_indic_to_latin(text: str) -> str:
    """Transliterate all 9 Brahmic Indic scripts + Perso-Arabic to phonetic Latin."""
    out: list[str] = []
    n = len(text)
    i = 0
    while i < n:
        ch = text[i]
        info = _indic_block_and_offset(ch)
        if info is not None:
            _base, off = info
            nxt = text[i + 1] if i + 1 < n else ""
            nxt_info = _indic_block_and_offset(nxt) if nxt else None
            nxt_off = nxt_info[1] if nxt_info else -1

            if off in _INDIC_OFFSET_CONS:
                out.append(_INDIC_OFFSET_CONS[off])
                if nxt_off == 0x4D:  # Halant / Virama
                    i += 2
                    continue
                if nxt_off in _INDIC_OFFSET_MATRAS:
                    out.append(_INDIC_OFFSET_MATRAS[nxt_off])
                    i += 2
                    continue
                # Skip implicit 'a' if at word end or immediately followed by ASCII vowel (e.g. "রamesh")
                nxt_is_ascii_vowel = nxt.lower() in {"a", "e", "i", "o", "u"}
                nxt_is_cons = nxt_off in _INDIC_OFFSET_CONS
                if nxt_is_cons and not nxt_is_ascii_vowel:
                    out.append("a")
                i += 1
                continue

            if off in _INDIC_OFFSET_VOWELS:
                out.append(_INDIC_OFFSET_VOWELS[off])
            elif off in _INDIC_OFFSET_MATRAS:
                out.append(_INDIC_OFFSET_MATRAS[off])
            elif off != 0x4D:
                # Special Bengali/Assamese 'য়'/'ড়'/'ৰ'
                if ord(ch) in (0x09F0, 0x09F1):
                    out.append("r" if ord(ch) == 0x09F0 else "w")
                    if nxt_info and nxt_info[1] in _INDIC_OFFSET_CONS:
                        out.append("a")
            i += 1
            continue

        if ch in _ARABIC_PHONETIC:
            out.append(_ARABIC_PHONETIC[ch])
        else:
            out.append(ch)
        i += 1
    return "".join(out)


def _extract_amount(transcript: str) -> tuple[float | None, str | None]:
    """Extract numeric or word-based currency amount and flag invalid values."""
    normalized = transcript.translate(_UNICODE_DIGITS)

    # Check explicit negative numbers first (e.g., "-200" or "minus 200")
    neg_match = re.search(r"(?:^|\s)-\s*(\d+(?:,\d+)*(?:\.\d+)?)|\bminus\s+(\d+(?:,\d+)*(?:\.\d+)?)", normalized, re.IGNORECASE)
    if neg_match:
        return None, "Amount cannot be negative. Please specify a positive rupee amount."

    # Match numbers with optional commas and decimals
    num_matches = re.findall(r"(?<![A-Za-z0-9])(\d+(?:,\d{2,3})*(?:\.\d{1,2})?|\d+(?:\.\d{1,2})?)", normalized)
    if num_matches:
        raw = num_matches[0].replace(",", "")
        try:
            value = round(float(raw), 2)
        except ValueError:
            return None, "Could not understand the amount."
        if value <= 0:
            return None, "Amount must be greater than ₹0."
        if value > 10_000_000:
            return None, "Amount exceeds the maximum allowed limit of ₹1,00,00,000."
        return value, None

    # Match colloquial compound numbers (e.g. "dedh sau" -> 150, "dhai hazaar" -> 2500)
    colloquial_patterns: list[tuple[str, float]] = [
        (r"\b(?:dedh|derh|डेढ़)\s+(?:hazaar|hazar|हज़ार|हजार)\b", 1500.0),
        (r"\b(?:dhai|dhaai|ढाई)\s+(?:hazaar|hazar|हज़ार|हजार)\b", 2500.0),
        (r"\b(?:dedh|derh|डेढ़)\s+(?:sau|so|सौ)\b", 150.0),
        (r"\b(?:dhai|dhaai|ढाई)\s+(?:sau|so|सौ)\b", 250.0),
        (r"\b(?:paune|पौने)\s+(?:do|दो)\s+(?:sau|so|सौ)\b", 175.0),
        (r"\b(?:sawa|sawwa|सवा)\s+(?:do|दो)\s+(?:sau|so|सौ)\b", 225.0),
        (r"\b(?:paune|पौने)\s+(?:sau|so|सौ)\b", 75.0),
        (r"\b(?:sawa|sawwa|सवा)\s+(?:sau|so|सौ)\b", 125.0),
        (r"\b(?:paune|पौने)\s+(?:do|दो)\s+(?:hazaar|hazar|हज़ार|हजार)\b", 1750.0),
        (r"\b(?:sawa|sawwa|सवा)\s+(?:do|दो)\s+(?:hazaar|hazar|हज़ार|हजार)\b", 2250.0),
    ]
    for pat, val in colloquial_patterns:
        if re.search(pat, normalized, re.IGNORECASE):
            return val, None

    # Fallback: parse simple number words ("two hundred", "do sau", "paanch sau", "ek hazaar", "రెండు వందలు")
    words = re.findall(r"[a-zA-Z\u0600-\u0D7F]+", normalized.lower())
    total = 0
    current = 0
    found_number_word = False
    currency_words = {
        "rupaye",
        "rupees",
        "rupee",
        "rs",
        "inr",
        "rupaiye",
        "रुपये",
        "रुपए",
        "रुपया",
        "రూపాయలు",
        "రూపాయల",
        "రూపాయ",
    }

    i = 0
    while i < len(words):
        w = words[i]
        nxt = words[i + 1] if i + 1 < len(words) else ""
        if w == "do":
            # Avoid mistaking Hindi verb "likh do" / "de do" for number 2
            if nxt in (_HUNDRED_WORDS | _THOUSAND_WORDS | currency_words):
                current += 2
                found_number_word = True
            elif found_number_word and (total + current) > 0:
                break
        elif w in ("to", "too") and nxt in (_HUNDRED_WORDS | _THOUSAND_WORDS):
            current += 2
            found_number_word = True
        elif w == "for" and nxt in (_HUNDRED_WORDS | _THOUSAND_WORDS):
            current += 4
            found_number_word = True
        elif w in _WORD_UNITS:
            current += _WORD_UNITS[w]
            found_number_word = True
        elif w in _HUNDRED_WORDS:
            found_number_word = True
            base = current if current > 0 else 1
            if base < 100:
                current = base * 100
        elif w in _THOUSAND_WORDS:
            found_number_word = True
            base = current if current > 0 else 1
            total += base * 1000
            current = 0
        else:
            if found_number_word and (total + current) > 0:
                break
        i += 1

    combined = total + current
    if found_number_word:
        if combined <= 0:
            return None, "Amount must be greater than ₹0."
        return float(combined), None

    return None, None


def _match_customers(
    transcript: str,
    customers: list[CustomerSummary],
) -> tuple[list[CustomerSummary], str | None]:
    """Match database customers in transcript; also extract potential unknown customer name."""
    latin_transcript = _transliterate_indic_to_latin(transcript)
    combined_search = f"{transcript} {latin_transcript}"
    lowered = re.sub(r"[^\w\s\u0600-\u0D7F]", " ", combined_search.lower())
    lowered_clean = " ".join(lowered.split())

    # 1. Exact full-name substring / boundary match (longest first)
    exact_matches: list[CustomerSummary] = []
    sorted_customers = sorted(customers, key=lambda c: len(c.name), reverse=True)
    for c in sorted_customers:
        c_norm = " ".join(c.name.lower().split())
        if re.search(rf"(?<!\w){re.escape(c_norm)}(?!\w)", lowered_clean):
            exact_matches.append(c)

    if len(exact_matches) == 1:
        return [exact_matches[0]], None
    if len(exact_matches) > 1:
        # Prefer longest exact match if shorter is a prefix/substring of longer
        top_len = len(exact_matches[0].name)
        top = [c for c in exact_matches if len(c.name) == top_len]
        if len(top) == 1:
            return top, None
        return top, None

    # 2. First-name / token match across customers
    tokens = [t for t in lowered_clean.split() if t not in _STOP_WORDS and not t.isdigit()]
    token_matches: list[CustomerSummary] = []
    for c in customers:
        c_tokens = c.name.lower().split()
        if any(ct in tokens for ct in c_tokens if len(ct) >= 2):
            token_matches.append(c)

    if len(token_matches) == 1:
        return token_matches, None
    if len(token_matches) > 1:
        return token_matches, None

    # 2.5. Prefix match for Indic attached case suffixes (e.g. "rameshku", "rameshukku", "rameshna", "ramesher")
    suffix_matches: list[CustomerSummary] = []
    for c in sorted_customers:
        c_tokens = [ct for ct in c.name.lower().split() if len(ct) >= 3]
        if any(tok.startswith(ct) for tok in tokens for ct in c_tokens):
            suffix_matches.append(c)
    if len(suffix_matches) == 1:
        return suffix_matches, None
    if len(suffix_matches) > 1:
        return suffix_matches, None

    # 3. Fuzzy match against customer names for minor STT spelling mistakes
    fuzzy_matches: list[tuple[float, CustomerSummary]] = []
    for tok in tokens:
        if len(tok) < 3:
            continue
        for c in customers:
            for ct in c.name.lower().split():
                ratio = difflib.SequenceMatcher(None, tok, ct).ratio()
                if ratio >= 0.80:
                    fuzzy_matches.append((ratio, c))
                    break

    if fuzzy_matches:
        fuzzy_matches.sort(key=lambda pair: pair[0], reverse=True)
        best_score = fuzzy_matches[0][0]
        best = []
        seen_ids: set[int] = set()
        for score, cust in fuzzy_matches:
            if score >= best_score - 0.05 and cust.id not in seen_ids:
                best.append(cust)
                seen_ids.add(cust.id)
        return best, None

    # 3.5. Consonant-skeleton match for abjad scripts (Urdu/Kashmiri/Sindhi omit short vowels: رمیش -> rmish -> rmsh)
    skeleton_matches: list[CustomerSummary] = []
    for c in customers:
        for ct in c.name.lower().split():
            ct_skel = re.sub(r"[aeiou]", "", ct)
            if len(ct_skel) < 3:
                continue
            for tok in tokens:
                if not tok.isascii():
                    continue
                tok_skel = re.sub(r"[aeiou]", "", tok)
                if len(tok_skel) >= 3 and tok_skel == ct_skel and tok[0] == ct[0]:
                    skeleton_matches.append(c)
                    break
    if skeleton_matches:
        dedup = list({c.id: c for c in skeleton_matches}.values())
        return dedup, None

    # 4. Extract candidate unknown customer name from postposition/preposition patterns
    _NON_NAME_WORDS = _STOP_WORDS | {
        "usne", "unhone", "isne", "inhone", "kisi", "kisne", "customer", "grahak", "someone", "he", "she",
        "paise", "paisa", "paeesa", "amount", "rupaye", "rupees", "rupee", "rs", "inr",
        "udhaar", "udhar", "credit", "payment", "paid", "jama", "sale", "bikri", "stock", "maal",
        "kal", "aaj", "parson", "yesterday", "today", "tomorrow", "bhi", "jod", "jodo", "jodna",
        "dabbulu", "డబ్బులు", "पैसे", "पैसा"
    }
    patterns = [
        r"\b([A-Za-z\u0600-\u0D7F][A-Za-z\u0600-\u0D7F\s]{1,25}?)\s+(?:ko|ka|ki|ke|ne|se|paid|gave|took|owes|కి|కు|గారికి|నే|కో|का|की|के|ने|से)\b",
        r"(?:to|from|for)\s+([A-Za-z\u0600-\u0D7F][A-Za-z\u0600-\u0D7F\s]{1,25}?)(?:\s|$)",
    ]
    for pat in patterns:
        m = re.search(pat, transcript, re.IGNORECASE)
        if m:
            candidate_words = [
                w
                for w in m.group(1).strip().split()
                if w.lower() not in _NON_NAME_WORDS and not w.isdigit()
            ]
            if candidate_words:
                return [], " ".join(candidate_words).title()

    clean_tokens = [t for t in tokens if t.lower() not in _NON_NAME_WORDS]
    if clean_tokens:
        return [], " ".join(clean_tokens[:2]).title()

    return [], None


def _contains_any(text: str, markers: list[str]) -> bool:
    lowered = text.lower()
    for m in markers:
        if not m.isascii() or m == "?":
            if m in lowered:
                return True
        else:
            if re.search(rf"(?<!\w){re.escape(m)}(?!\w)", lowered):
                return True
    return False


def _format_inr(amount: float) -> str:
    if amount == int(amount):
        return f"₹{int(amount):,}"
    return f"₹{amount:,.2f}"


_STOCK_MARKERS = [
    "stock",
    "inventory",
    "kilo",
    "kg",
    "litre",
    "liter",
    "gram",
    "pack",
    "packet",
    "packets",
    "स्टॉक",
    "किलो",
    "స్టాక్",
    "కిలో",
]

_EXPENSE_MARKERS = [
    "expense",
    "kharch",
    "kharcha",
    "bill",
    "rent",
    "bijli",
    "bejali",
    "electricity",
    "salary",
    "transport",
    "खर्च",
    "బిజలీ",
]

_PROFIT_MARKERS = [
    "profit",
    "munafa",
    "faayda",
    "fayda",
    "kamai",
    "लाभ",
    "मुनाफा",
    "లాభం",
]

_SUPPLIER_MARKERS = [
    "supplier",
    "suppliers",
    "wholesale",
    "wholesaler",
    "wholesalers",
    "distributor",
    "dealer",
    "vyapari",
    "mandi",
    "सप्लायर",
    "व्यापारी",
    "సప్లయర్",
]


def _detect_ambiguous_amounts(transcript: str) -> list[float] | None:
    """Detect unclear spoken amounts like '200 ya 2000' or '200 or 2000'."""
    normalized = transcript.translate(_UNICODE_DIGITS)
    m = re.search(
        r"(?<![A-Za-z0-9])(\d+(?:,\d+)*(?:\.\d+)?)\s+(?:ya|or|athva|ki)\s+(\d+(?:,\d+)*(?:\.\d+)?)(?![A-Za-z0-9])",
        normalized,
        re.IGNORECASE,
    )
    if not m:
        return None
    try:
        a1 = round(float(m.group(1).replace(",", "")), 2)
        a2 = round(float(m.group(2).replace(",", "")), 2)
    except ValueError:
        return None
    if a1 > 0 and a2 > 0 and a1 != a2:
        return [a1, a2]
    return None


def _match_supplier(
    transcript: str,
    suppliers: list[SupplierSummary],
) -> tuple[list[SupplierSummary], str | None]:
    """Match suppliers in transcript or extract candidate unknown supplier name."""
    latin = _transliterate_indic_to_latin(transcript)
    combined = f"{transcript} {latin}".lower()
    clean = re.sub(r"[^\w\s]", " ", combined)
    clean_spaces = " ".join(clean.split())

    exact: list[SupplierSummary] = []
    for s in sorted(suppliers, key=lambda x: len(x.name), reverse=True):
        s_norm = " ".join(s.name.lower().split())
        if re.search(rf"(?<!\w){re.escape(s_norm)}(?!\w)", clean_spaces):
            exact.append(s)
    if exact:
        return exact, None

    ignore = _STOP_WORDS | set(_SUPPLIER_MARKERS) | set(_PAYMENT_MARKERS)
    tokens = [t for t in clean_spaces.split() if t not in ignore and not t.isdigit() and len(t) >= 3]
    token_matches: list[SupplierSummary] = []
    for s in suppliers:
        s_tokens = [st for st in s.name.lower().split() if len(st) >= 3]
        if any(st in tokens for st in s_tokens):
            token_matches.append(s)
    if token_matches:
        return token_matches, None

    # Extract named supplier before "supplier" e.g. "Sharma supplier ko 2000..."
    m = re.search(r"\b([A-Za-z][A-Za-z\s]{1,25}?)\s+(?:supplier|wholesaler|distributor|dealer)\b", transcript, re.IGNORECASE)
    if m:
        cand = [w for w in m.group(1).strip().split() if w.lower() not in ignore and not w.isdigit()]
        if cand:
            return [], " ".join(cand).title()

    return [], None

def _match_product(transcript: str, products: list[ProductOut]) -> tuple[ProductOut | None, str | None]:
    """Match an inventory product by full name, token, or common kirana alias."""
    latin = _transliterate_indic_to_latin(transcript)
    combined = f"{transcript} {latin}".lower()
    clean = re.sub(r"[^\w\s]", " ", combined)
    tokens = set(clean.split())

    aliases = {
        "chawal": "rice",
        "chaaval": "rice",
        "rice": "chawal",
        "atta": "wheat",
        "aata": "wheat",
        "gehu": "wheat",
        "wheat": "atta",
        "cheeni": "sugar",
        "chini": "sugar",
        "shakkar": "sugar",
        "sugar": "cheeni",
        "dal": "dal",
        "daal": "dal",
        "doodh": "milk",
        "dudh": "milk",
        "tel": "oil",
        "biscuit": "parle",
        "surf": "surf",
        "sabun": "surf",
        "biyyam": "rice",
        "biyyemu": "rice",
        "బియ్యం": "rice",
        "pappu": "dal",
        "పప్పు": "dal",
        "panchadara": "sugar",
        "పంచదార": "sugar",
        "godhumalu": "wheat",
        "గోధుమలు": "wheat",
        "noone": "oil",
        "నూనె": "oil",
        "paalu": "milk",
        "పాలు": "milk",
    }

    best: ProductOut | None = None
    best_score = 0
    for p in products:
        p_clean = re.sub(r"[^\w\s]", " ", p.name.lower())
        p_tokens = [t for t in p_clean.split() if len(t) >= 2]
        score = 0
        if p.name.lower() in combined:
            score += 10
        for pt in p_tokens:
            if pt in tokens:
                score += 4
            for tok in tokens:
                if aliases.get(tok) == pt or aliases.get(pt) == tok:
                    score += 3
        if score > best_score:
            best_score = score
            best = p

    if best is not None and best_score >= 3:
        return best, None

    # Fallback extract candidate product phrase
    ignore = _STOP_WORDS | set(_STOCK_MARKERS) | {"mein", "me", "add", "karo", "to", "in"}
    cand = [w for w in clean.split() if w not in ignore and not w.isdigit() and len(w) >= 3]
    return None, (" ".join(cand[:2]).title() if cand else None)


def _extract_unit(transcript: str) -> str:
    lowered = transcript.lower()
    if any(w in lowered for w in ["kilo", "kg", "kilogram", "किलो", "కిలో", "కేజీ", "కేజి"]):
        return "kg"
    if any(w in lowered for w in ["litre", "liter", "ltr", "लीटर", "లీటర్ల", "లీటర్"]):
        return "L"
    if any(w in lowered for w in ["pack", "packet", "packets", "पैकेट", "पैक", "ప్యాకెట్", "ప్యాకెట్లు"]):
        return "pack"
    if any(w in lowered for w in ["piece", "pieces", "pcs", "bottle", "bottles", "బాటిల్"]):
        return "pcs"
    return "kg"


def _detect_expense_category(transcript: str) -> str:
    lowered = transcript.lower()
    if any(w in lowered for w in ["bijli", "bejali", "electricity", "light", "power", "water", "bill"]):
        return "Electricity & Utilities"
    if any(w in lowered for w in ["rent", "kiraya"]):
        return "Rent"
    if any(w in lowered for w in ["salary", "staff", "helper", "labour", "majdoor"]):
        return "Staff Salary"
    if any(w in lowered for w in ["transport", "auto", "tempo", "delivery", "petrol"]):
        return "Transport"
    if any(w in lowered for w in ["bag", "bags", "pack", "packaging"]):
        return "Packaging"
    return "Other"


def _build_query_response(
    transcript: str,
    style: str,
    language: str,
    customers: list[CustomerSummary],
    user_id: int = 1,
    db_path: Path | None = None,
) -> VoiceParseResponse:
    """Resolve voice query intents against live SQLite database records."""
    lowered = transcript.lower()
    matched, unknown_name = _match_customers(transcript, customers)

    # 00A. Top debtors / customers with highest balance ("Show my top five customers by outstanding balance", "Top 5 udhaar wale")
    if (
        ("top 5" in lowered or "top five" in lowered or "top customers" in lowered or "highest udhaar" in lowered or "highest balance" in lowered or "sabse jyada udhaar" in lowered)
        and ("customer" in lowered or "udhaar" in lowered or "balance" in lowered or "debtor" in lowered or "debtors" in lowered or "baki" in lowered)
    ):
        debtors = [c for c in customers if c.outstanding_balance > 0]
        debtors.sort(key=lambda c: -c.outstanding_balance)
        top_debtors = debtors[:5]
        if not top_debtors:
            msg = (
                "Abhi kisi bhi customer par udhaar baki nahi hai."
                if style == "hinglish"
                else "No customers currently have an outstanding balance."
            )
        else:
            top_names = ", ".join(
                f"{c.name} ({_format_inr(c.outstanding_balance)})" for c in top_debtors
            )
            msg = (
                f"Top {len(top_debtors)} udhaar wale customers: {top_names}."
                if style == "hinglish"
                else f"Top {len(top_debtors)} customers by outstanding balance: {top_names}."
            )
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="TOP_DEBTORS",
                answer_text=msg,
                spoken_text=msg,
                data={"customers": [c.model_dump() for c in top_debtors]},
            ),
        )

    # 00B. Customer transaction history ("Show Ramesh's transaction history", "Ramesh ka history dikhao", "Ramesh ka transaction history")
    if (
        ("history" in lowered or "transaction history" in lowered or "transactions" in lowered or "khata" in lowered or "hisab" in lowered or "passbook" in lowered)
        and len(matched) == 1
    ):
        cust = matched[0]
        ledger_resp = ledger.get_customer_ledger(cust.id, user_id=user_id, db_path=db_path)
        tx_count = len(ledger_resp.transactions)
        latest_desc = ""
        if tx_count > 0:
            last_tx = ledger_resp.transactions[0]
            latest_desc = f" Latest: {last_tx.transaction_type.value} {_format_inr(last_tx.amount)} on {last_tx.business_date}."
        if style == "hinglish":
            msg = f"{cust.name} ke khate me total {tx_count} transactions hain. Current balance {_format_inr(cust.outstanding_balance)} hai.{latest_desc}"
        elif style == "telugu_roman":
            msg = f"{cust.name} ఖాతాలో {tx_count} లావాదేవీలు ఉన్నాయి. ప్రస్తుత బ్యాలెన్స్ {_format_inr(cust.outstanding_balance)}."
        else:
            msg = f"{cust.name} has {tx_count} transactions with an outstanding balance of {_format_inr(cust.outstanding_balance)}.{latest_desc}"
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="CUSTOMER_TRANSACTION_HISTORY",
                answer_text=msg,
                spoken_text=msg,
                data={
                    "customer": cust.model_dump(),
                    "transactions": [t.model_dump() for t in ledger_resp.transactions[:10]],
                },
            ),
        )

    # 00C. Supplier balance or history query ("How much do I owe Sharma Traders?", "Sharma Wholesale ka balance kitna hai?")
    suppliers = ledger.list_suppliers(user_id=user_id, db_path=db_path)
    matched_sups, _unk_sup = _match_supplier(transcript, suppliers)
    if len(matched_sups) == 1 and (_contains_any(lowered, _SUPPLIER_MARKERS) or "balance" in lowered or "owe" in lowered or "baki" in lowered or "hisab" in lowered or "history" in lowered):
        sup = matched_sups[0]
        sup_ledger = ledger.get_supplier_ledger(sup.id, user_id=user_id, db_path=db_path)
        tx_count = len(sup_ledger.transactions)
        bal_str = _format_inr(sup.pending_balance)
        if style == "hinglish":
            msg = f"{sup.name} ka pending balance {bal_str} hai. (Purchases: {_format_inr(sup.total_purchases)}, Paid: {_format_inr(sup.total_paid)})."
        elif style == "telugu_roman":
            msg = f"{sup.name} బకాయి {bal_str}. (కొనుగోళ్లు: {_format_inr(sup.total_purchases)}, చెల్లించినవి: {_format_inr(sup.total_paid)})."
        else:
            msg = f"Outstanding balance for supplier {sup.name} is {bal_str} (Total purchases: {_format_inr(sup.total_purchases)}, Paid: {_format_inr(sup.total_paid)})."
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="SUPPLIER_BALANCE",
                answer_text=msg,
                spoken_text=msg,
                data={
                    "supplier": sup.model_dump(),
                    "transactions": [t.model_dump() for t in sup_ledger.transactions[:10]],
                },
            ),
            suggested_suppliers=suppliers[:5],
        )
    elif (_contains_any(lowered, _SUPPLIER_MARKERS) or "supplier" in lowered or "wholesaler" in lowered) and len(matched_sups) == 0 and ("total" in lowered or "kitna" in lowered or "owe" in lowered or "pending" in lowered or "all" in lowered or "sab" in lowered):
        total_pending = round(sum(max(0.0, s.pending_balance) for s in suppliers), 2)
        sup_count = len(suppliers)
        if style == "hinglish":
            msg = f"Suppliers ka total pending balance {_format_inr(total_pending)} hai ({sup_count} suppliers)."
        elif style == "telugu_roman":
            msg = f"సప్లయర్లకు మొత్తం బకాయి {_format_inr(total_pending)} ({sup_count} సప్లయర్లు)."
        else:
            msg = f"Total pending balance payable to suppliers is {_format_inr(total_pending)} across {sup_count} supplier(s)."
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="SUPPLIER_OUTSTANDING",
                answer_text=msg,
                spoken_text=msg,
                data={
                    "total_pending_balance": total_pending,
                    "supplier_count": sup_count,
                    "suppliers": [s.model_dump() for s in suppliers[:10]],
                },
            ),
            suggested_suppliers=suppliers[:5],
        )

    # 0A. Profit query ("Aaj ka total profit batao.")
    if _contains_any(lowered, _PROFIT_MARKERS):
        dash = ledger.get_dashboard_summary(user_id=user_id, db_path=db_path)
        profit = float(dash["estimated_daily_profit"])
        sales = float(dash["today_sales"])
        exp = float(dash["today_expenses"])
        msg = (
            f"Aaj ka estimated profit {_format_inr(profit)} hai (Sales {_format_inr(sales)} minus Kharch {_format_inr(exp)})."
            if style == "hinglish"
            else f"Today's estimated profit is {_format_inr(profit)} (Revenue {_format_inr(sales)} minus Expenses {_format_inr(exp)})."
        )
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="TODAY_PROFIT",
                answer_text=msg,
                spoken_text=msg,
                data={
                    "estimated_daily_profit": profit,
                    "today_sales": sales,
                    "today_expenses": exp,
                },
            ),
        )

    # 0B. Low stock query
    if "low stock" in lowered or "out of stock" in lowered or "khatam" in lowered or ("stock" in lowered and _contains_any(lowered, _QUERY_MARKERS)):
        products = ledger.list_products(stock_filter="LOW_STOCK", user_id=user_id, db_path=db_path)
        if not products:
            msg = (
                "Sabhi products ka stock paryapt hai. Koi bhi low-stock item nahi hai."
                if style == "hinglish"
                else "All products are well stocked. No low-stock items right now."
            )
        else:
            names = ", ".join(f"{p.name} ({p.quantity} {p.unit})" for p in products[:5])
            msg = (
                f"{len(products)} products low ya out of stock hain: {names}."
                if style == "hinglish"
                else f"{len(products)} product(s) are low or out of stock: {names}."
            )
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="LOW_STOCK",
                answer_text=msg,
                spoken_text=msg,
                data={"products": [p.model_dump() for p in products]},
            ),
        )

    # 0C. Cash summary ("How much cash do I have?", "Cash kitna hai?")
    if "cash" in lowered and (
        "how much" in lowered
        or "have" in lowered
        or "in hand" in lowered
        or "kitna" in lowered
        or "kitni" in lowered
        or "balance" in lowered
        or "available" in lowered
        or "total" in lowered
    ):
        txns = ledger.list_transactions(limit=200, user_id=user_id, db_path=db_path)
        exps = ledger.list_expenses(user_id=user_id, db_path=db_path)
        cash_in = sum(
            float(t.amount)
            for t in txns
            if t.transaction_type in (TransactionType.SALE, TransactionType.PAYMENT)
            and (t.payment_mode or PaymentMode.CASH) == PaymentMode.CASH
        )
        cash_out = sum(
            float(e.amount)
            for e in exps
            if (e.payment_mode or PaymentMode.CASH) == PaymentMode.CASH
        )
        net_cash = cash_in - cash_out
        msg = (
            f"Aapke paas net cash {_format_inr(net_cash)} hai (Cash in {_format_inr(cash_in)}, Cash kharch {_format_inr(cash_out)})."
            if style == "hinglish"
            else f"Estimated net cash in hand is {_format_inr(net_cash)} (Cash inflows {_format_inr(cash_in)} minus cash expenses {_format_inr(cash_out)})."
        )
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="CASH_SUMMARY",
                answer_text=msg,
                spoken_text=msg,
                data={"cash_in": cash_in, "cash_out": cash_out, "net_cash": net_cash},
            ),
        )

    # 0D. Today's expenses / spending ("How much did I spend today?")
    if (
        "spend" in lowered
        or "spent" in lowered
        or "kharch" in lowered
        or "kharcha" in lowered
        or "expense" in lowered
        or "expenses" in lowered
    ):
        dash = ledger.get_dashboard_summary(user_id=user_id, db_path=db_path)
        today_exp = float(dash["today_expenses"])
        msg = (
            f"Aaj aapka total kharch {_format_inr(today_exp)} hua hai."
            if style == "hinglish"
            else f"Today's total expenses are {_format_inr(today_exp)}."
        )
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="TODAY_EXPENSES",
                answer_text=msg,
                spoken_text=msg,
                data={"today_expenses": today_exp, "today_date": dash["today_date"]},
            ),
        )

    # 1. Customers who owe money / pending customer payments
    if (
        ("customer" in lowered and ("owe" in lowered or "udhaar" in lowered or "udhar" in lowered or "baki" in lowered or "baaki" in lowered or "pending" in lowered))
        or ("pending" in lowered and ("payment" in lowered or "payments" in lowered))
        or "who owes" in lowered
        or "kis kis" in lowered
        or "kisko" in lowered
        or "udhaar wale" in lowered
        or "evaru" in lowered
    ):
        debtors = [c for c in customers if c.outstanding_balance > 0]
        debtors.sort(key=lambda c: -c.outstanding_balance)
        if not debtors:
            msg = (
                "Abhi kisi bhi customer par udhaar baki nahi hai."
                if style == "hinglish"
                else "No customers currently have an outstanding balance."
            )
        else:
            top_names = ", ".join(
                f"{c.name} ({_format_inr(c.outstanding_balance)})" for c in debtors[:5]
            )
            total = sum(c.outstanding_balance for c in debtors)
            if style == "hinglish":
                msg = f"{len(debtors)} customers par total {_format_inr(total)} udhaar baki hai: {top_names}."
            else:
                msg = f"{len(debtors)} customer(s) owe a total of {_format_inr(total)}: {top_names}."
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="OUTSTANDING_CUSTOMERS",
                answer_text=msg,
                spoken_text=msg,
                data={"customers": [c.model_dump() for c in debtors]},
            ),
        )

    # 2. Recent transactions
    if "recent" in lowered or "last transaction" in lowered or "aakhri" in lowered or "len den" in lowered:
        txns = ledger.list_transactions(limit=5, user_id=user_id, db_path=db_path)
        if not txns:
            msg = (
                "Abhi tak koi transaction record nahi hui hai."
                if style == "hinglish"
                else "No transactions have been recorded yet."
            )
        else:
            summary_items = [
                f"{t.transaction_type.value} {_format_inr(t.amount)}"
                + (f" ({t.customer_name})" if t.customer_name else "")
                for t in txns[:3]
            ]
            msg = (
                f"Aakhri {len(txns)} transactions: {'; '.join(summary_items)}."
                if style == "hinglish"
                else f"Latest {len(txns)} transactions: {'; '.join(summary_items)}."
            )
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="RECENT_TRANSACTIONS",
                answer_text=msg,
                spoken_text=msg,
                data={"transactions": [t.model_dump() for t in txns]},
            ),
        )

    # 3. Today's sales
    if _contains_any(lowered, _SALE_MARKERS):
        dash = ledger.get_dashboard_summary(user_id=user_id, db_path=db_path)
        today_sales = float(dash["today_sales"])
        msg = (
            f"Aaj ki total sale {_format_inr(today_sales)} hai."
            if style == "hinglish"
            else f"Today's total sales are {_format_inr(today_sales)}."
        )
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="TODAY_SALES",
                answer_text=msg,
                spoken_text=msg,
                data={"today_sales": today_sales, "today_date": dash["today_date"]},
            ),
        )

    # 4. Payments collected
    if _contains_any(lowered, _PAYMENT_MARKERS) or "paise aaye" in lowered or "collection" in lowered:
        dash = ledger.get_dashboard_summary(user_id=user_id, db_path=db_path)
        payments = float(dash["payments_collected"])
        today_payments = float(dash["today_payments"])
        if "aaj" in lowered or "today" in lowered or "ee roju" in lowered:
            msg = (
                f"Aaj {_format_inr(today_payments)} payment collect hua hai."
                if style == "hinglish"
                else f"Payments collected today: {_format_inr(today_payments)}."
            )
        else:
            msg = (
                f"Total {_format_inr(payments)} payment collect hua hai (Aaj: {_format_inr(today_payments)})."
                if style == "hinglish"
                else f"Total payments collected: {_format_inr(payments)} (Today: {_format_inr(today_payments)})."
            )
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="PAYMENTS_COLLECTED",
                answer_text=msg,
                spoken_text=msg,
                data={
                    "payments_collected": payments,
                    "today_payments": today_payments,
                },
            ),
        )

    # 5. Individual customer balance (if a customer is referenced or matched)
    if len(matched) == 1:
        cust = matched[0]
        if style == "hinglish":
            msg = (
                f"{cust.name} ka total udhaar {_format_inr(cust.outstanding_balance)} hai. "
                f"(Total credit {_format_inr(cust.total_credit)}, payment {_format_inr(cust.total_payments)})."
            )
        elif style == "telugu_roman":
            msg = (
                f"{cust.name} మొత్తం అప్పు {_format_inr(cust.outstanding_balance)} ఉంది. "
                f"(మొత్తం అప్పు {_format_inr(cust.total_credit)}, చెల్లింపు {_format_inr(cust.total_payments)})."
            )
        else:
            msg = (
                f"{cust.name}'s outstanding balance is {_format_inr(cust.outstanding_balance)} "
                f"(Credit {_format_inr(cust.total_credit)}, Paid {_format_inr(cust.total_payments)})."
            )
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="CUSTOMER_BALANCE",
                answer_text=msg,
                spoken_text=msg,
                data={"customer": cust.model_dump()},
            ),
            structured_intent={
                "intent": "check_customer_balance",
                "customer_name": cust.name,
                "outstanding_balance": cust.outstanding_balance,
                "currency": "INR",
            },
        )

    if len(matched) > 1:
        names = ", ".join(c.name for c in matched)
        msg = f"Multiple customers matched ({names}). Please specify the full customer name."
        return VoiceParseResponse(
            status="needs_clarification",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            missing_fields=["customer"],
            suggested_customers=matched,
        )

    # 6. Total shop udhaar (only when no specific unknown customer was asked about)
    if (
        "total" in lowered
        or "shop" in lowered
        or "dukaan" in lowered
        or "dukan" in lowered
        or not unknown_name
    ) and (
        _contains_any(lowered, _CREDIT_MARKERS)
        or "balance" in lowered
        or "owe" in lowered
        or "baki" in lowered
        or "baaki" in lowered
    ):
        dash = ledger.get_dashboard_summary(user_id=user_id, db_path=db_path)
        total_udhaar = float(dash["total_outstanding_udhaar"])
        count = int(dash["customers_with_udhaar"])
        msg = (
            f"Dukaan ka total baki udhaar {_format_inr(total_udhaar)} hai ({count} customers)."
            if style == "hinglish"
            else f"Total outstanding shop udhaar is {_format_inr(total_udhaar)} across {count} customer(s)."
        )
        return VoiceParseResponse(
            status="query_result",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            query_result=VoiceQueryResult(
                query_type="TOTAL_UDHAAR",
                answer_text=msg,
                spoken_text=msg,
                data={
                    "total_outstanding_udhaar": total_udhaar,
                    "customers_with_udhaar": count,
                },
            ),
        )

    if unknown_name:
        msg = (
            f"Customer '{unknown_name}' aapki list me nahi mila. Pehle customer add karein ya sahi naam bolen."
            if style == "hinglish"
            else f"Customer '{unknown_name}' was not found in your customer list."
        )
        return VoiceParseResponse(
            status="needs_clarification",
            intent="QUERY",
            transcript=transcript,
            language=language,
            message=msg,
            spoken_text=msg,
            missing_fields=["customer"],
            suggested_customers=customers[:5],
        )

    fallback = (
        "Samajh nahi aaya. Kripya transaction ya sawal dobara bolen, jaise: 'Ramesh ko 200 rupaye ka udhaar likh do'."
        if style == "hinglish"
        else "Could not understand the query. Try asking about a customer's udhaar, today's sales, or payments collected."
    )
    return VoiceParseResponse(
        status="error",
        intent="UNKNOWN",
        transcript=transcript,
        language=language,
        message=fallback,
        spoken_text=fallback,
    )


def _llm_extract_intent_if_configured(transcript: str, language: str) -> dict[str, Any] | None:
    """Optional LLM structured intent extraction when OPENAI_API_KEY, GROQ_API_KEY, or GEMINI_API_KEY is set.
    
    Provides intelligent fallback for ambiguous, colloquial, or dialectical sentences.
    Always validated by deterministic business rules; NEVER saves transactions directly.
    """
    openai_key = os.environ.get("OPENAI_API_KEY", "").strip()
    groq_key = os.environ.get("GROQ_API_KEY", "").strip()
    gemini_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not (openai_key or groq_key or gemini_key):
        return None

    system_prompt = (
        "You are an expert NLU assistant for HISARO, an Indian kirana store voice bookkeeping app. "
        "Analyze the user's spoken command in Hindi, Telugu, English, or Hinglish. "
        "Return a strictly valid JSON object with the following fields: "
        "- intent: one of 'add_credit', 'record_repayment', 'check_customer_balance', 'record_sale', "
        "'add_inventory', 'record_supplier_payment', 'record_expense', 'clarify_ambiguous', 'unknown' "
        "- customer_name: string or null (ONLY if an actual customer name is explicitly mentioned; return null for pronouns like 'usne') "
        "- supplier_name: string or null "
        "- product_name: string or null "
        "- amount: number or null (positive numeric value in rupees; null if missing or unclear) "
        "- quantity: number or null "
        "- unit: string or null "
        "- category: string or null "
        "- clarification_question: string or null (if intent is ambiguous or critical information is missing) "
        "- intended_date: string or null ('today', 'yesterday', or specific date mentioned) "
        "Rules: Never invent missing amounts or customer names. If the command could be either credit or payment, "
        "set intent to 'clarify_ambiguous' and ask for clarification. Return ONLY the raw JSON object."
    )
    user_prompt = f"Language: {language}\nSpoken Transcript: {transcript}"

    try:
        raw_content = None
        if openai_key or groq_key:
            url = (
                "https://api.openai.com/v1/chat/completions"
                if openai_key
                else "https://api.groq.com/openai/v1/chat/completions"
            )
            key = openai_key or groq_key
            model = (
                os.environ.get("HISARO_LLM_MODEL", "gpt-4o-mini")
                if openai_key
                else os.environ.get("HISARO_GROQ_LLM_MODEL", "llama-3.1-8b-instant")
            )
            with httpx.Client(timeout=10.0) as client:
                resp = client.post(
                    url,
                    headers={"Authorization": f"Bearer {key}"},
                    json={
                        "model": model,
                        "temperature": 0,
                        "response_format": {"type": "json_object"},
                        "messages": [
                            {"role": "system", "content": system_prompt},
                            {"role": "user", "content": user_prompt},
                        ],
                    },
                )
            if resp.status_code == 200:
                raw_content = resp.json()["choices"][0]["message"]["content"]

        elif gemini_key:
            model = os.environ.get("HISARO_GEMINI_MODEL", "gemini-2.0-flash")
            url = f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={gemini_key}"
            with httpx.Client(timeout=10.0) as client:
                resp = client.post(
                    url,
                    json={
                        "contents": [{"parts": [{"text": f"{system_prompt}\n\n{user_prompt}"}]}],
                        "generationConfig": {"responseMimeType": "application/json", "temperature": 0},
                    },
                )
            if resp.status_code == 200:
                raw_content = resp.json()["candidates"][0]["content"]["parts"][0]["text"]

        if raw_content:
            parsed = json.loads(raw_content)
            # Validate numeric bounds
            if "amount" in parsed and parsed["amount"] is not None:
                try:
                    amt = float(parsed["amount"])
                    if amt <= 0 or amt > 10_000_000:
                        parsed["amount"] = None
                    else:
                        parsed["amount"] = round(amt, 2)
                except (ValueError, TypeError):
                    parsed["amount"] = None
            return parsed
    except Exception as exc:
        logger.warning("Optional LLM NLU fallback failed cleanly: %s", exc)
    return None


def parse_voice_command(
    transcript: str,
    language: str = "en-IN",
    user_id: int = 1,
    db_path: Path | None = None,
) -> VoiceParseResponse:
    """Parse spoken or typed command into either a previewed action or live DB query."""
    cleaned = " ".join(transcript.split()).strip()
    cleaned = re.sub(r"(?i)\b(rupays|rupees|rupaye|rupis)(payment|udhaar|jama|kharch)\b", r"\1 \2", cleaned)
    style = _detect_style(cleaned, language)
    customers = ledger.list_customers(user_id=user_id, db_path=db_path)

    # 0. Add New Customer Command ("Add Ramesh as a new customer", "Ramesh ko naya customer add karo")
    cust_add_patterns = [
        r"add\s+([A-Za-z\u0900-\u097F]+(?:\s+[A-Za-z\u0900-\u097F]+)?)\s+as\s+(?:a\s+)?(?:new\s+)?customer",
        r"add\s+(?:a\s+)?new\s+customer\s+([A-Za-z\u0900-\u097F]+(?:\s+[A-Za-z\u0900-\u097F]+)?)",
        r"create\s+customer\s+([A-Za-z\u0900-\u097F]+(?:\s+[A-Za-z\u0900-\u097F]+)?)",
        r"([A-Za-z\u0900-\u097F]+(?:\s+[A-Za-z\u0900-\u097F]+)?)\s+ko\s+(?:naya\s+)?customer\s+(?:add|banayo|banao|likho)",
        r"(?:naya\s+)?customer\s+add\s+karo\s+([A-Za-z\u0900-\u097F]+(?:\s+[A-Za-z\u0900-\u097F]+)?)",
        r"([A-Za-z\u0900-\u097F]+(?:\s+[A-Za-z\u0900-\u097F]+)?)\s+ni\s+(?:kotha\s+)?customer\s+ga\s+add\s+cheyandi",
    ]
    candidate_name = None
    for pattern in cust_add_patterns:
        m = re.search(pattern, cleaned, re.IGNORECASE)
        if m:
            candidate_name = m.group(1).strip()
            break

    if candidate_name and candidate_name.lower() not in {"new", "a", "as", "the", "ko", "karo", "please"}:
        name_clean = " ".join(word.capitalize() for word in candidate_name.split())
        existing = next((c for c in customers if c.name.lower() == name_clean.lower()), None)
        if existing:
            msg = (
                f"Customer '{existing.name}' pehle se list me hai. Unka current udhaar {_format_inr(existing.outstanding_balance)} hai."
                if style == "hinglish"
                else f"Customer '{existing.name}' already exists with an outstanding balance of {_format_inr(existing.outstanding_balance)}."
            )
            return VoiceParseResponse(
                status="query_result",
                intent="QUERY",
                transcript=cleaned,
                language=language,
                message=msg,
                spoken_text=msg,
                query_result=VoiceQueryResult(
                    query_type="CUSTOMER_BALANCE",
                    answer_text=msg,
                    spoken_text=msg,
                    data={"customer": existing.model_dump()},
                ),
            )
        msg = (
            f"{name_clean} ko naye customer ke roop me add karna hai. Confirm karein?"
            if style == "hinglish"
            else f"You want to add {name_clean} as a new customer. Should I confirm?"
        )
        return VoiceParseResponse(
            status="preview",
            intent="CREATE_CUSTOMER",
            transcript=cleaned,
            language=language,
            message=msg,
            spoken_text=msg,
            preview=VoiceTransactionPreview(
                action_type="CREATE_CUSTOMER",
                customer_name=name_clean,
                description=cleaned,
                idempotency_key=f"voice-cust-{uuid.uuid4().hex}",
            ),
            structured_intent={
                "intent": "create_customer",
                "customer_name": name_clean,
            },
        )

    ambiguous = _detect_ambiguous_amounts(cleaned)
    if ambiguous:
        a1, a2 = ambiguous
        msg = (
            f"Aapne {_format_inr(a1)} bola ya {_format_inr(a2)}?"
            if style == "hinglish"
            else f"Did you say {_format_inr(a1)} or {_format_inr(a2)}?"
        )
        return VoiceParseResponse(
            status="needs_clarification",
            intent="CREATE_TRANSACTION",
            transcript=cleaned,
            language=language,
            message=msg,
            spoken_text=msg,
            missing_fields=["amount"],
            structured_intent={
                "intent": "clarify_amount",
                "ambiguous_amounts": ambiguous,
                "currency": "INR",
            },
        )

    amount, amount_error = _extract_amount(cleaned)
    has_query_cue = _contains_any(cleaned, _QUERY_MARKERS)
    has_profit_cue = _contains_any(cleaned, _PROFIT_MARKERS)
    has_stock_cue = _contains_any(cleaned, _STOCK_MARKERS)
    has_expense_cue = _contains_any(cleaned, _EXPENSE_MARKERS)
    has_supplier_cue = _contains_any(cleaned, _SUPPLIER_MARKERS)
    has_explicit_credit = _contains_any(cleaned, _EXPLICIT_CREDIT_MARKERS)
    has_generic_record = _contains_any(cleaned, _GENERIC_RECORD_MARKERS)
    has_credit_cue = _contains_any(cleaned, _CREDIT_MARKERS)
    has_payment_cue = _contains_any(cleaned, _PAYMENT_MARKERS)
    has_sale_cue = _contains_any(cleaned, _SALE_MARKERS)

    # Profit query ("Aaj ka total profit batao.")
    if has_profit_cue and amount is None:
        return _build_query_response(cleaned, style, language, customers, user_id=user_id, db_path=db_path)

    # If query cues exist and there is NO explicit monetary/quantity amount, treat as QUERY
    if has_query_cue and (amount is None and amount_error is None):
        return _build_query_response(cleaned, style, language, customers, user_id=user_id, db_path=db_path)

    if "?" in cleaned and amount is None:
        return _build_query_response(cleaned, style, language, customers, user_id=user_id, db_path=db_path)

    # Supplier Purchase or Payment ("Supplier se 5000 ka maal khareeda", "Sharma supplier se 3000 ka purchase kiya")
    if has_supplier_cue and not has_credit_cue and not has_sale_cue:
        suppliers = ledger.list_suppliers(user_id=user_id, db_path=db_path)
        lowered_clean = cleaned.lower()
        is_purchase_cue = (
            "purchase" in lowered_clean
            or "khareeda" in lowered_clean
            or "kharida" in lowered_clean
            or "buy" in lowered_clean
            or "bought" in lowered_clean
            or "se liya" in lowered_clean
            or "maal aaya" in lowered_clean
            or "delivery aayi" in lowered_clean
            or "bill" in lowered_clean
        )

        if amount_error or amount is None:
            field_name = "amount"
            msg = amount_error or (
                ("Supplier purchase ke liye sahi rashi (rupaye) batayein." if is_purchase_cue else "Supplier payment ke liye sahi rashi (rupaye) batayein.")
                if style == "hinglish"
                else (f"Please mention the {'purchase' if is_purchase_cue else 'payment'} amount in rupees.")
            )
            return VoiceParseResponse(
                status="needs_clarification",
                intent="ADD_SUPPLIER_PURCHASE" if is_purchase_cue else "ADD_SUPPLIER_PAYMENT",
                transcript=cleaned,
                language=language,
                message=msg,
                spoken_text=msg,
                missing_fields=[field_name],
                suggested_suppliers=suppliers[:6],
                structured_intent={"intent": "record_supplier_purchase" if is_purchase_cue else "record_supplier_payment", "currency": "INR"},
            )
        matched_sups, unknown_sup = _match_supplier(cleaned, suppliers)
        if len(matched_sups) == 1:
            sup = matched_sups[0]
            if is_purchase_cue:
                # Check if a product was also specified for inventory update
                products = ledger.list_products(user_id=user_id, db_path=db_path)
                matched_prod, _unk_prod = _match_product(cleaned, products)
                msg = (
                    f"{sup.name} se {_format_inr(amount)} ka purchase record karna hai. Confirm karein?"
                    if style == "hinglish"
                    else f"Preview: Record {_format_inr(amount)} purchase from {sup.name}. Please confirm."
                )
                return VoiceParseResponse(
                    status="preview",
                    intent="ADD_SUPPLIER_PURCHASE",
                    transcript=cleaned,
                    language=language,
                    message=msg,
                    spoken_text=msg,
                    preview=VoiceTransactionPreview(
                        action_type="SUPPLIER_PURCHASE",
                        amount=amount,
                        supplier_id=sup.id,
                        supplier_name=sup.name,
                        product_id=matched_prod.id if matched_prod else None,
                        product_name=matched_prod.name if matched_prod else None,
                        description=f"Supplier purchase via voice: {cleaned}",
                        idempotency_key=f"voice-sup-pur-{uuid.uuid4().hex}",
                    ),
                    structured_intent={
                        "intent": "record_supplier_purchase",
                        "supplier_name": sup.name,
                        "amount": amount,
                        "currency": "INR",
                    },
                )
            else:
                msg = (
                    f"{sup.name} ko {_format_inr(amount)} supplier payment record karna hai. Confirm karein?"
                    if style == "hinglish"
                    else f"Preview: Record {_format_inr(amount)} supplier payment to {sup.name}. Please confirm."
                )
                return VoiceParseResponse(
                    status="preview",
                    intent="ADD_SUPPLIER_PAYMENT",
                    transcript=cleaned,
                    language=language,
                    message=msg,
                    spoken_text=msg,
                    preview=VoiceTransactionPreview(
                        action_type="SUPPLIER_PAYMENT",
                        amount=amount,
                        supplier_id=sup.id,
                        supplier_name=sup.name,
                        description=f"Supplier payment via voice: {cleaned}",
                        idempotency_key=f"voice-sup-{uuid.uuid4().hex}",
                    ),
                    structured_intent={
                        "intent": "record_supplier_payment",
                        "supplier_name": sup.name,
                        "amount": amount,
                        "currency": "INR",
                    },
                )
        if len(matched_sups) > 1:
            names = ", ".join(s.name for s in matched_sups)
            msg = f"Multiple suppliers matched ({names}). Please select one."
        elif unknown_sup:
            msg = f"Supplier '{unknown_sup}' was not found. Pick an existing supplier or add them in Suppliers."
        else:
            action_verb = "purchase from" if is_purchase_cue else "payment to"
            msg = (
                f"{_format_inr(amount)} kis supplier {'se liya' if is_purchase_cue else 'ko payment kiya'}? Niche se supplier chunein."
                if style == "hinglish"
                else f"Which supplier did you {action_verb} for {_format_inr(amount)}? Please select a supplier."
            )
        return VoiceParseResponse(
            status="needs_clarification",
            intent="ADD_SUPPLIER_PURCHASE" if is_purchase_cue else "ADD_SUPPLIER_PAYMENT",
            transcript=cleaned,
            language=language,
            message=msg,
            spoken_text=msg,
            missing_fields=["supplier"],
            preview=VoiceTransactionPreview(
                action_type="SUPPLIER_PURCHASE" if is_purchase_cue else "SUPPLIER_PAYMENT",
                amount=amount,
                supplier_name=unknown_sup,
                matched_supplier_text=unknown_sup,
                description=f"Supplier {'purchase' if is_purchase_cue else 'payment'} via voice: {cleaned}",
                idempotency_key=f"voice-sup-{uuid.uuid4().hex}",
            ),
            suggested_suppliers=matched_sups if matched_sups else suppliers[:6],
            structured_intent={
                "intent": "record_supplier_purchase" if is_purchase_cue else "record_supplier_payment",
                "supplier_name": unknown_sup,
                "amount": amount,
                "currency": "INR",
            },
        )

    # Inventory Stock Addition ("10 kilo chawal stock mein add karo.")
    if has_stock_cue and not has_explicit_credit and not has_payment_cue and not has_sale_cue:
        products = ledger.list_products(user_id=user_id, db_path=db_path)
        if amount_error:
            return VoiceParseResponse(
                status="needs_clarification",
                intent="ADD_STOCK",
                transcript=cleaned,
                language=language,
                message=amount_error,
                spoken_text=amount_error,
                missing_fields=["quantity"],
                suggested_products=products[:6],
            )
        matched_prod, unknown_prod = _match_product(cleaned, products)
        unit = matched_prod.unit if matched_prod else _extract_unit(cleaned)
        missing_stock: list[str] = []
        if amount is None:
            missing_stock.append("quantity")
        if matched_prod is None:
            missing_stock.append("product")

        if missing_stock:
            parts: list[str] = []
            if "product" in missing_stock:
                parts.append(
                    f"Product '{unknown_prod}' was not found in inventory. Pick an existing product or add it."
                    if unknown_prod
                    else "Please specify which inventory product to update."
                )
            if "quantity" in missing_stock:
                parts.append("Please specify the stock quantity to add.")
            msg = " ".join(parts)
            return VoiceParseResponse(
                status="needs_clarification",
                intent="ADD_STOCK",
                transcript=cleaned,
                language=language,
                message=msg,
                spoken_text=msg,
                missing_fields=missing_stock,
                preview=VoiceTransactionPreview(
                    action_type="STOCK_ADD",
                    product_id=matched_prod.id if matched_prod else None,
                    product_name=matched_prod.name if matched_prod else unknown_prod,
                    quantity=amount,
                    unit=unit,
                    description=f"Voice stock update: {cleaned}",
                    idempotency_key=f"voice-stk-{uuid.uuid4().hex}",
                ),
                suggested_products=products[:6],
                structured_intent={
                    "intent": "add_inventory",
                    "product_name": matched_prod.name if matched_prod else unknown_prod,
                    "quantity": amount,
                    "unit": unit,
                },
            )

        assert matched_prod is not None and amount is not None
        qty_display = int(amount) if amount == int(amount) else amount
        msg = (
            f"{matched_prod.name} ke stock mein +{qty_display} {unit} add karna hai. Confirm karein?"
            if style == "hinglish"
            else f"Preview: Add +{qty_display} {unit} to {matched_prod.name} inventory. Please confirm."
        )
        return VoiceParseResponse(
            status="preview",
            intent="ADD_STOCK",
            transcript=cleaned,
            language=language,
            message=msg,
            spoken_text=msg,
            preview=VoiceTransactionPreview(
                action_type="STOCK_ADD",
                product_id=matched_prod.id,
                product_name=matched_prod.name,
                quantity=amount,
                unit=unit,
                description=f"Stock added via voice: {cleaned}",
                idempotency_key=f"voice-stk-{uuid.uuid4().hex}",
            ),
            structured_intent={
                "intent": "add_inventory",
                "product_name": matched_prod.name,
                "quantity": amount,
                "unit": unit,
            },
        )

    # Expense Entry ("Bijli ka 500 rupaye kharch likho" / "Aaj 300 rupaye ka transport expense hua.")
    if has_expense_cue and not has_explicit_credit and not has_sale_cue:
        if amount_error or amount is None:
            msg = amount_error or "Please mention the expense amount in rupees."
            return VoiceParseResponse(
                status="needs_clarification",
                intent="ADD_EXPENSE",
                transcript=cleaned,
                language=language,
                message=msg,
                spoken_text=msg,
                missing_fields=["amount"],
            )
        cat = _detect_expense_category(cleaned)
        msg = (
            f"{cat} ke liye {_format_inr(amount)} ka kharch record karna hai. Confirm karein?"
            if style == "hinglish"
            else f"Preview: Record {_format_inr(amount)} expense under {cat}. Please confirm."
        )
        return VoiceParseResponse(
            status="preview",
            intent="ADD_EXPENSE",
            transcript=cleaned,
            language=language,
            message=msg,
            spoken_text=msg,
            preview=VoiceTransactionPreview(
                action_type="EXPENSE",
                amount=amount,
                expense_category=cat,
                description=cleaned,
                idempotency_key=f"voice-exp-{uuid.uuid4().hex}",
            ),
            structured_intent={
                "intent": "record_expense",
                "category": cat.lower(),
                "amount": amount,
                "currency": "INR",
            },
        )

    has_explicit_credit = _contains_any(cleaned, _EXPLICIT_CREDIT_MARKERS)
    has_generic_record = _contains_any(cleaned, _GENERIC_RECORD_MARKERS)
    has_date_cue = any(w in cleaned.lower() for w in ["kal", "yesterday", "parson", "ninna", "कल", "काल", "beete kal"])

    # Ambiguity check 1: Date-referenced addition / adjustment e.g. "Kal ke 300 bhi Ramesh ke account mein jod do"
    if has_date_cue and any(w in cleaned.lower() for w in ["jod", "jodo", "jod do", "jodna", "adjust", "add"]) and not has_stock_cue:
        matched_for_adj, _ = _match_customers(cleaned, customers)
        if amount is not None and matched_for_adj:
            target_name = matched_for_adj[0].name
            msg = (
                f"Kya kal ke {_format_inr(amount)} {target_name} ke account mein naya udhaar jodna hai ya purani entry adjust karni hai?"
                if style == "hinglish"
                else f"Do you want to add {_format_inr(amount)} as new credit for yesterday, or adjust an existing transaction for {target_name}?"
            )
            if style == "telugu_roman" or language.startswith("te"):
                msg = f"నిన్నటి {_format_inr(amount)} {target_name} ఖాతాలో కొత్త అప్పుగా జోడించాలా లేదా పాత రికార్డును సరిచేయాలా?"
            return VoiceParseResponse(
                status="needs_clarification",
                intent="CREATE_TRANSACTION",
                transcript=cleaned,
                language=language,
                message=msg,
                spoken_text=msg,
                missing_fields=["adjustment_or_credit"],
                structured_intent={
                    "intent": "clarify_adjustment_or_credit",
                    "customer_name": target_name,
                    "amount": amount,
                    "intended_date": "yesterday",
                    "currency": "INR",
                },
                suggested_customers=matched_for_adj,
            )
        elif amount is None:
            # "Kal ke paise bhi jod do"
            msg = (
                "Kitne rupaye jodna hai?"
                if style == "hinglish"
                else "Which amount should I add?"
            )
            if style == "telugu_roman" or language.startswith("te"):
                msg = "ఎంత మొత్తం జోడించాలి?"
            return VoiceParseResponse(
                status="needs_clarification",
                intent="CREATE_TRANSACTION",
                transcript=cleaned,
                language=language,
                message=msg,
                spoken_text=msg,
                missing_fields=["amount"],
                structured_intent={
                    "intent": "clarify_amount",
                    "intended_date": "yesterday",
                },
            )

    # Ambiguity check 2: Generic "Ramesh ko 200 likh do" without explicit credit (udhaar) or payment (jama)
    if has_generic_record and not has_explicit_credit and not has_payment_cue and not has_sale_cue and not has_stock_cue:
        matched_for_rec, _ = _match_customers(cleaned, customers)
        if amount is not None:
            msg = (
                f"Kya yeh {_format_inr(amount)} udhaar hai ya {_format_inr(amount)} payment?"
                if style == "hinglish"
                else f"Is this {_format_inr(amount)} udhaar or a {_format_inr(amount)} payment?"
            )
            if style == "telugu_roman" or language.startswith("te"):
                msg = f"ఇది {_format_inr(amount)} అప్పా లేక {_format_inr(amount)} చెల్లింపా?"
            return VoiceParseResponse(
                status="needs_clarification",
                intent="CREATE_TRANSACTION",
                transcript=cleaned,
                language=language,
                message=msg,
                spoken_text=msg,
                missing_fields=["transaction_type"],
                structured_intent={
                    "intent": "clarify_transaction_type",
                    "customer_name": matched_for_rec[0].name if matched_for_rec else None,
                    "amount": amount,
                    "currency": "INR",
                },
                suggested_customers=matched_for_rec if matched_for_rec else customers[:6],
            )

    # Determine transaction type strictly from explicit markers
    txn_type: TransactionType | None = None
    if has_payment_cue and not has_credit_cue:
        txn_type = TransactionType.PAYMENT
    elif has_credit_cue and not has_payment_cue:
        txn_type = TransactionType.CREDIT
    elif has_sale_cue and not has_credit_cue and not has_payment_cue:
        txn_type = TransactionType.SALE
    elif has_credit_cue and has_payment_cue:
        if any(w in cleaned.lower() for w in ["de diya", "de diye", "paid", "jama", "received", "mila", "ichadu"]):
            txn_type = TransactionType.PAYMENT
        else:
            txn_type = TransactionType.CREDIT

    # If no clear transaction intent -> try optional LLM fallback if configured, then query/clarification
    if txn_type is None:
        if has_query_cue:
            return _build_query_response(cleaned, style, language, customers, user_id=user_id, db_path=db_path)

        llm_res = _llm_extract_intent_if_configured(cleaned, language)
        if llm_res and llm_res.get("intent") and llm_res.get("intent") != "unknown":
            # Re-route structured LLM output through deterministic validation
            llm_intent = str(llm_res.get("intent"))
            if llm_intent == "add_credit":
                txn_type = TransactionType.CREDIT
                if amount is None and isinstance(llm_res.get("amount"), (int, float)) and llm_res["amount"] > 0:
                    amount = round(float(llm_res["amount"]), 2)
            elif llm_intent == "record_repayment":
                txn_type = TransactionType.PAYMENT
                if amount is None and isinstance(llm_res.get("amount"), (int, float)) and llm_res["amount"] > 0:
                    amount = round(float(llm_res["amount"]), 2)
            elif llm_intent == "record_sale":
                txn_type = TransactionType.SALE
                if amount is None and isinstance(llm_res.get("amount"), (int, float)) and llm_res["amount"] > 0:
                    amount = round(float(llm_res["amount"]), 2)

        if txn_type is None:
            msg = (
                "Transaction type clear nahi hai (udhaar, payment, sale, stock, supplier ya kharch). Kripya spasht bolen."
                if style == "hinglish"
                else "Could not determine whether this is Credit, Payment, Sale, Stock, Supplier Payment, or Expense. Please clarify."
            )
            return VoiceParseResponse(
                status="needs_clarification",
                intent="UNKNOWN",
                transcript=cleaned,
                language=language,
                message=msg,
                spoken_text=msg,
                missing_fields=["transaction_type"],
            )

    # Reject invalid amounts explicitly
    if amount_error:
        return VoiceParseResponse(
            status="needs_clarification",
            intent="CREATE_TRANSACTION",
            transcript=cleaned,
            language=language,
            message=amount_error,
            spoken_text=amount_error,
            missing_fields=["amount"],
        )

    matched_customers, unknown_name = _match_customers(cleaned, customers)
    missing_fields: list[str] = []

    if amount is None:
        missing_fields.append("amount")

    selected_customer: CustomerSummary | None = None
    if txn_type in (TransactionType.CREDIT, TransactionType.PAYMENT):
        if len(matched_customers) == 1:
            selected_customer = matched_customers[0]
        else:
            missing_fields.append("customer")
    elif txn_type == TransactionType.SALE and len(matched_customers) == 1:
        selected_customer = matched_customers[0]

    # Never approve preview with missing customer or amount
    if missing_fields:
        reasons: list[str] = []
        if "customer" in missing_fields:
            if len(matched_customers) > 1:
                names = ", ".join(c.name for c in matched_customers)
                reasons.append(f"Multiple customers matched ({names}). Please choose one.")
            elif unknown_name:
                if style == "hinglish":
                    reasons.append(
                        f"{unknown_name} naam ka customer nahi mila. Kya aap naya customer add karna chahte hain?"
                    )
                else:
                    reasons.append(
                        f"Customer '{unknown_name}' was not found. Would you like to add a new customer or pick an existing one?"
                    )
            else:
                if txn_type == TransactionType.PAYMENT:
                    if style == "hinglish":
                        reasons.append("Kis customer ne paise diye?")
                    elif style == "telugu_roman" or language.startswith("te"):
                        reasons.append("ఏ కస్టమర్ డబ్బులు ఇచ్చారు?")
                    else:
                        reasons.append("Which customer made the payment?")
                else:
                    if style == "hinglish":
                        reasons.append("Kis customer ke account mein udhaar likhna hai?")
                    elif style == "telugu_roman" or language.startswith("te"):
                        reasons.append("ఏ కస్టమర్‌కు అప్పు రాయాలి?")
                    else:
                        reasons.append("Which customer should I add credit for?")
        elif "amount" in missing_fields:
            if txn_type == TransactionType.CREDIT:
                cust_prefix = f"{selected_customer.name} ke liye " if selected_customer else ""
                if style == "hinglish":
                    reasons.append(f"{cust_prefix}Kitne rupaye ka udhaar likhna hai?")
                elif style == "telugu_roman" or language.startswith("te"):
                    reasons.append(f"{selected_customer.name if selected_customer else 'కస్టమర్'}కు ఎంత మొత్తం అప్పు రాయాలి?")
                else:
                    reasons.append(f"How much credit should I add{f' for {selected_customer.name}' if selected_customer else ''}?")
            elif txn_type == TransactionType.PAYMENT:
                cust_prefix = f"{selected_customer.name} ne " if selected_customer else ""
                if style == "hinglish":
                    reasons.append(f"{cust_prefix}Kitne rupaye diye?")
                elif style == "telugu_roman" or language.startswith("te"):
                    reasons.append(f"{selected_customer.name if selected_customer else 'కస్టమర్'} ఎంత మొత్తం చెల్లించారు?")
                else:
                    reasons.append(f"How much did {selected_customer.name if selected_customer else 'the customer'} pay?")
            else:
                reasons.append("Amount is missing or unclear. Please mention a valid rupee amount.")

        msg = " ".join(reasons)
        return VoiceParseResponse(
            status="needs_clarification",
            intent="CREATE_TRANSACTION",
            transcript=cleaned,
            language=language,
            message=msg,
            spoken_text=msg,
            missing_fields=missing_fields,
            preview=VoiceTransactionPreview(
                action_type="TRANSACTION",
                transaction_type=txn_type,
                amount=amount,
                customer_id=selected_customer.id if selected_customer else None,
                customer_name=selected_customer.name if selected_customer else unknown_name,
                matched_customer_text=unknown_name,
                description=cleaned,
                idempotency_key=f"voice-{uuid.uuid4().hex}",
            ),
            suggested_customers=matched_customers if matched_customers else customers[:6],
        )

    assert amount is not None
    payment_mode = PaymentMode.CREDIT if txn_type == TransactionType.CREDIT else (
        PaymentMode.UPI if "upi" in cleaned.lower() or "gpay" in cleaned.lower() or "phonepe" in cleaned.lower() else PaymentMode.CASH
    )

    if txn_type == TransactionType.CREDIT:
        assert selected_customer is not None
        desc = f"Udhaar via voice: {cleaned}"
        structured = {
            "intent": "add_credit",
            "customer_name": selected_customer.name,
            "amount": amount,
            "currency": "INR",
        }
        if style == "hinglish":
            msg = f"{selected_customer.name} ke account mein {_format_inr(amount)} udhaar add karna hai. Confirm karun?"
        elif style == "telugu_roman":
            msg = f"{selected_customer.name} ఖాతాలో {_format_inr(amount)} అప్పు జోడించాలి. Confirm చేయాలా?"
        else:
            msg = f"Add {_format_inr(amount)} credit (udhaar) to {selected_customer.name}'s account. Shall I confirm?"
    elif txn_type == TransactionType.PAYMENT:
        assert selected_customer is not None
        desc = f"Payment via voice: {cleaned}"
        structured = {
            "intent": "record_repayment",
            "customer_name": selected_customer.name,
            "amount": amount,
            "currency": "INR",
        }
        if style == "hinglish":
            msg = f"{selected_customer.name} se {_format_inr(amount)} payment record karna hai. Confirm karun?"
        elif style == "telugu_roman":
            msg = f"{selected_customer.name} నుండి {_format_inr(amount)} చెల్లింపు నమోదు చేయాలా?"
        else:
            msg = f"Record {_format_inr(amount)} payment from {selected_customer.name}. Shall I confirm?"
    else:
        desc = f"Sale via voice ({payment_mode.value}): {cleaned}"
        structured = {
            "intent": "record_sale",
            "amount": amount,
            "payment_mode": payment_mode.value,
            "currency": "INR",
        }
        if style == "hinglish":
            msg = f"Aaj ki {_format_inr(amount)} ki {payment_mode.value} sale record karni hai. Confirm karun?"
        elif style == "telugu_roman":
            msg = f"ఈ రోజు {_format_inr(amount)} {payment_mode.value} సేల్ నమోదు చేయాలా?"
        else:
            msg = f"Record a {payment_mode.value} sale of {_format_inr(amount)}. Shall I confirm?"

    return VoiceParseResponse(
        status="preview",
        intent="CREATE_TRANSACTION",
        transcript=cleaned,
        language=language,
        message=msg,
        spoken_text=msg,
        preview=VoiceTransactionPreview(
            action_type="TRANSACTION",
            transaction_type=txn_type,
            amount=amount,
            customer_id=selected_customer.id if selected_customer else None,
            customer_name=selected_customer.name if selected_customer else None,
            payment_mode=payment_mode,
            description=desc,
            idempotency_key=f"voice-{uuid.uuid4().hex}",
        ),
        structured_intent=structured,
    )


def build_confirmation_spoken_message(
    transaction_type: TransactionType,
    amount: float,
    customer_name: str | None,
    language: str = "en-IN",
    transcript: str = "",
) -> str:
    """Generate spoken confirmation text AFTER backend save succeeds."""
    style = _detect_style(transcript, language)
    amt = _format_inr(amount)
    name = customer_name or "Customer"
    lang_prefix = (language or "en-IN").split("-")[0].lower()

    if style == "hinglish":
        if transaction_type == TransactionType.CREDIT:
            return f"{name} ka {amt} udhaar successfully add ho gaya."
        if transaction_type == TransactionType.PAYMENT:
            return f"{name} ka {amt} payment successfully record ho gaya."
        return f"{amt} ki sale successfully add ho gayi."

    localized_templates = {
        "te": {
            TransactionType.CREDIT: f"{name} ఖాతాలో {amt} అప్పు విజయవంతంగా నమోదు చేయబడింది.",
            TransactionType.PAYMENT: f"{name} నుండి {amt} చెల్లింపు నమోదు చేయబడింది.",
            TransactionType.SALE: f"{amt} సేల్ విజయవంతంగా నమోదు చేయబడింది.",
        },
        "ta": {
            TransactionType.CREDIT: f"{name} கணக்கில் {amt} கடன் வெற்றிகரமாக பதிவு செய்யப்பட்டது.",
            TransactionType.PAYMENT: f"{name} செலுத்திய {amt} பதிவு செய்யப்பட்டது.",
            TransactionType.SALE: f"{amt} விற்பனை வெற்றிகரமாக பதிவு செய்யப்பட்டது.",
        },
        "bn": {
            TransactionType.CREDIT: f"{name}-এর নামে {amt} বাকি সফলভাবে যোগ হয়েছে।",
            TransactionType.PAYMENT: f"{name}-এর {amt} পেমেন্ট সফলভাবে সেভ হয়েছে।",
            TransactionType.SALE: f"{amt} বিক্রি সফলভাবে যোগ হয়েছে।",
        },
        "gu": {
            TransactionType.CREDIT: f"{name} ના ખાતામાં {amt} ઉધાર સફળતાપૂર્વક ઉમેરાયું.",
            TransactionType.PAYMENT: f"{name} તરફથી {amt} ચુકવણી નોંધાઈ ગઈ છે.",
            TransactionType.SALE: f"{amt} નું વેચાણ સફળતાપૂર્વક નોંધાયું.",
        },
        "kn": {
            TransactionType.CREDIT: f"{name} ಹೆಸರಿನಲ್ಲಿ {amt} ಬಾಕಿ ಯಶಸ್ವಿಯಾಗಿ ದಾಖಲಾಗಿದೆ.",
            TransactionType.PAYMENT: f"{name} ಅವರಿಂದ {amt} ಪಾವತಿ ದಾಖಲಾಗಿದೆ.",
            TransactionType.SALE: f"{amt} ಮಾರಾಟ ಯಶಸ್ವಿಯಾಗಿ ದಾಖಲಾಗಿದೆ.",
        },
        "ml": {
            TransactionType.CREDIT: f"{name}-ന്റെ പേരിൽ {amt} കടം വിജയകരമായി രേഖപ്പെടുത്തി.",
            TransactionType.PAYMENT: f"{name} നൽകിയ {amt} പേയ്മെന്റ് രേഖപ്പെടുത്തി.",
            TransactionType.SALE: f"{amt} വിൽപ്പന വിജയകരമായി രേഖപ്പെടുത്തി.",
        },
        "mr": {
            TransactionType.CREDIT: f"{name} यांच्या खात्यावर {amt} उधार यशस्वीरित्या नोंदवले गेले.",
            TransactionType.PAYMENT: f"{name} कडून {amt} पेमेंट नोंदवले गेले.",
            TransactionType.SALE: f"{amt} ची विक्री यशस्वीरित्या नोंदवली गेली.",
        },
        "pa": {
            TransactionType.CREDIT: f"{name} ਦੇ ਖਾਤੇ ਵਿੱਚ {amt} ਉਧਾਰ ਸਫਲਤਾਪੂਰਵਕ ਦਰਜ ਹੋ ਗਿਆ ਹੈ।",
            TransactionType.PAYMENT: f"{name} ਤੋਂ {amt} ਭੁਗਤਾਨ ਦਰਜ ਹੋ ਗਿਆ ਹੈ।",
            TransactionType.SALE: f"{amt} ਦੀ ਵਿਕਰੀ ਦਰਜ ਹੋ ਗਈ ਹੈ।",
        },
        "ur": {
            TransactionType.CREDIT: f"{name} کے نام {amt} ادھار کامیابی سے محفوظ ہو گیا۔",
            TransactionType.PAYMENT: f"{name} کی {amt} ادائیگی محفوظ ہو گئی۔",
            TransactionType.SALE: f"{amt} کی فروخت کامیابی سے محفوظ ہو گئی۔",
        },
    }

    if lang_prefix in localized_templates:
        return localized_templates[lang_prefix][transaction_type]

    if transaction_type == TransactionType.CREDIT:
        return f"Credit of {amt} for {name} has been saved successfully."
    if transaction_type == TransactionType.PAYMENT:
        return f"Payment of {amt} from {name} has been saved successfully."
    return f"Sale of {amt} has been recorded successfully."
