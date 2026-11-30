"""Server-side Speech-to-Text service supporting OpenAI, Groq, and local Faster-Whisper."""

from __future__ import annotations

import logging
import os
import re
import shutil
import subprocess
import tempfile
import threading
import unicodedata
import wave
from pathlib import Path
from typing import Any

import httpx
import numpy as np

from app.services.languages import resolve_language

logger = logging.getLogger("hisaro.stt")

_WHISPER_LOCK = threading.Lock()
_WHISPER_MODEL: Any = None
_WHISPER_MODEL_NAME: str | None = None

_KIRANA_PROMPT = (
    "HISARO Indian kirana store bookkeeping commands in Hinglish, Hindi, Telugu, and English. "
    "Examples: Ramesh ko 200 rupaye udhaar likh do. Suresh ne 500 rupaye diye. "
    "Suresh 500 rupayalu ichadu. Ramesh ki 200 rupayalu appu rayandi. "
    "Priya ka balance kitna hai, aaj ki total sale batao, 10 kilo chawal stock mein add karo, UPI, cash."
)


def _get_prompt_for_language(language: str) -> str:
    return _KIRANA_PROMPT


class SpeechTranscriptionError(Exception):
    """Raised when audio cannot be decoded or transcribed."""

    def __init__(self, message: str, code: str = "STT_ERROR") -> None:
        super().__init__(message)
        self.message = message
        self.code = code


def _language_to_iso(language: str) -> str | None:
    meta = resolve_language(language)
    if not meta["whisper_supported"]:
        return None
    return meta["whisper_code"]


def get_stt_status() -> dict[str, Any]:
    """Return active backend STT provider info without exposing secrets."""
    if os.environ.get("OPENAI_API_KEY"):
        return {
            "available": True,
            "provider": "openai",
            "label": "OpenAI Audio Transcription (Backend)",
        }
    if os.environ.get("GROQ_API_KEY"):
        return {
            "available": True,
            "provider": "groq",
            "label": "Groq Whisper Transcription (Backend)",
        }
    try:
        import faster_whisper  # noqa: F401

        model_name = os.environ.get("HISARO_WHISPER_MODEL", "base")
        return {
            "available": True,
            "provider": "local_whisper",
            "label": f"HISARO Local Whisper ({model_name})",
        }
    except ImportError:
        return {
            "available": False,
            "provider": "none",
            "label": "No backend STT provider installed",
        }


def _get_local_whisper_model():
    global _WHISPER_MODEL, _WHISPER_MODEL_NAME
    model_name = os.environ.get("HISARO_WHISPER_MODEL", "base")
    with _WHISPER_LOCK:
        if _WHISPER_MODEL is None or _WHISPER_MODEL_NAME != model_name:
            from faster_whisper import WhisperModel

            logger.info("Loading local faster-whisper model '%s'...", model_name)
            _WHISPER_MODEL = WhisperModel(
                model_name,
                device="cpu",
                compute_type="int8",
            )
            _WHISPER_MODEL_NAME = model_name
        return _WHISPER_MODEL


def _convert_to_wav_16k(input_path: Path, wav_path: Path) -> None:
    """Decode browser WebM/MP4/OGG/WAV audio to 16kHz mono PCM WAV using ffmpeg."""
    ffmpeg_bin = shutil.which("ffmpeg")
    if not ffmpeg_bin:
        raise SpeechTranscriptionError(
            "Audio decoder (ffmpeg) is not installed on the server.",
            code="FFMPEG_MISSING",
        )
    proc = subprocess.run(
        [
            ffmpeg_bin,
            "-y",
            "-i",
            str(input_path),
            "-ar",
            "16000",
            "-ac",
            "1",
            "-c:a",
            "pcm_s16le",
            str(wav_path),
        ],
        capture_output=True,
        text=True,
        timeout=30,
    )
    if proc.returncode != 0 or not wav_path.exists() or wav_path.stat().st_size < 1000:
        raise SpeechTranscriptionError(
            "Recorded audio was empty or could not be decoded. Please speak closer to the microphone and try again.",
            code="INVALID_AUDIO",
        )


def _transcribe_openai_compatible(
    *,
    api_url: str,
    api_key: str,
    model: str,
    audio_bytes: bytes,
    filename: str,
    content_type: str,
    language: str,
) -> str:
    iso_lang = _language_to_iso(language)
    prompt = _get_prompt_for_language(language)
    data: dict[str, Any] = {
        "model": model,
        "prompt": prompt,
    }
    # For en-IN (Hinglish), let Whisper auto-detect mixed Hindi/English unless hi/te explicitly chosen
    if iso_lang in ("hi", "te"):
        data["language"] = iso_lang

    try:
        with httpx.Client(timeout=30.0) as client:
            resp = client.post(
                api_url,
                headers={"Authorization": f"Bearer {api_key}"},
                data=data,
                files={"file": (filename or "recording.webm", audio_bytes, content_type or "audio/webm")},
            )
    except httpx.HTTPError as exc:
        logger.warning("Upstream STT network failure: %s", exc)
        raise SpeechTranscriptionError(
            "Speech transcription provider is unreachable right now.",
            code="STT_NETWORK_ERROR",
        ) from exc

    if resp.status_code >= 400:
        logger.warning("Upstream STT returned status %s", resp.status_code)
        raise SpeechTranscriptionError(
            "Speech transcription service returned an error. Please check your API key configuration.",
            code="STT_PROVIDER_ERROR",
        )

    payload = resp.json()
    text = str(payload.get("text") or "").strip()
    if not text:
        raise SpeechTranscriptionError(
            "No clear speech was detected in the recording. Please try speaking again.",
            code="NO_SPEECH",
        )
    return text


def transcribe_audio_bytes(
    audio_bytes: bytes,
    *,
    filename: str = "recording.webm",
    content_type: str = "audio/webm",
    language: str = "en-IN",
) -> dict[str, Any]:
    """Transcribe real recorded audio via configured cloud provider or local Whisper."""
    lang_meta = resolve_language(language)
    if not lang_meta["whisper_supported"]:
        raise SpeechTranscriptionError(
            (
                f"Speech-to-text is not supported for {lang_meta['name']} ({lang_meta['native_name']}) "
                "by the active speech provider. Please choose a supported voice input language (such as Hindi or English) or type your command below."
            ),
            code="LANGUAGE_NOT_SUPPORTED",
        )

    if not audio_bytes or len(audio_bytes) < 500:
        raise SpeechTranscriptionError(
            "Audio recording was too short. Please hold or speak for at least 1 second.",
            code="AUDIO_TOO_SHORT",
        )

    openai_key = os.environ.get("OPENAI_API_KEY", "").strip()
    if openai_key:
        model = os.environ.get("HISARO_OPENAI_STT_MODEL", "whisper-1")
        text = _transcribe_openai_compatible(
            api_url="https://api.openai.com/v1/audio/transcriptions",
            api_key=openai_key,
            model=model,
            audio_bytes=audio_bytes,
            filename=filename,
            content_type=content_type,
            language=language,
        )
        return {
            "transcript": text,
            "raw_transcript": text,
            "provider": "openai",
            "language": language,
            "duration_seconds": None,
        }

    groq_key = os.environ.get("GROQ_API_KEY", "").strip()
    if groq_key:
        model = os.environ.get("HISARO_GROQ_STT_MODEL", "whisper-large-v3-turbo")
        text = _transcribe_openai_compatible(
            api_url="https://api.groq.com/openai/v1/audio/transcriptions",
            api_key=groq_key,
            model=model,
            audio_bytes=audio_bytes,
            filename=filename,
            content_type=content_type,
            language=language,
        )
        return {
            "transcript": text,
            "raw_transcript": text,
            "provider": "groq",
            "language": language,
            "duration_seconds": None,
        }

    # Local Faster-Whisper fallback (zero API key required)
    try:
        model = _get_local_whisper_model()
    except ImportError as exc:
        raise SpeechTranscriptionError(
            "No backend speech-to-text provider is configured. Set OPENAI_API_KEY or install faster-whisper.",
            code="STT_UNCONFIGURED",
        ) from exc

    suffix = Path(filename or "recording.webm").suffix or ".webm"
    with tempfile.TemporaryDirectory(prefix="hisaro_stt_") as tmp_dir:
        raw_path = Path(tmp_dir) / f"input{suffix}"
        wav_path = Path(tmp_dir) / "audio.wav"
        raw_path.write_bytes(audio_bytes)
        _convert_to_wav_16k(raw_path, wav_path)

        with wave.open(str(wav_path), "rb") as wf:
            pcm_bytes = wf.readframes(wf.getnframes())
        audio_array = np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0

        # Silence / RMS energy gate: prevent Whisper hallucination on quiet/empty audio
        rms = float(np.sqrt(np.mean(np.square(audio_array)))) if len(audio_array) else 0.0
        if rms < 0.003:
            raise SpeechTranscriptionError(
                "No audible speech detected. Please speak closer to the microphone and try again.",
                code="NO_SPEECH_AUDIBLE",
            )

        # Peak normalization to 0.85
        max_peak = float(np.max(np.abs(audio_array))) if len(audio_array) else 0.0
        if 0.0 < max_peak < 0.85:
            audio_array = audio_array * (0.85 / max_peak)

        iso_lang = _language_to_iso(language)
        # Allow multilingual auto-detect for 'en' (Hinglish) so mixed Hindi/English words transcribe cleanly;
        # pass explicit Whisper code for regional Indian languages (hi, te, ta, bn, gu, kn, ml, mr, pa, ur, etc.)
        whisper_lang = iso_lang if iso_lang and iso_lang != "en" else None
        prompt = _get_prompt_for_language(language)
        segments, info = model.transcribe(
            audio_array,
            language=whisper_lang,
            initial_prompt=prompt,
            vad_filter=True,
            vad_parameters=dict(min_silence_duration_ms=400, speech_pad_ms=200, threshold=0.35),
            beam_size=5,
            temperature=0.0,
            repetition_penalty=1.1,
            no_repeat_ngram_size=3,
            condition_on_previous_text=False,
        )
        text = " ".join(seg.text.strip() for seg in segments if seg.text.strip()).strip()
        duration_s = getattr(info, "duration", round(len(audio_array) / 16000.0, 2))
        detected_lang = getattr(info, "language", language)

    if not text:
        raise SpeechTranscriptionError(
            "No speech was detected in the recording. Please speak clearly and try again.",
            code="NO_SPEECH",
        )

    return {
        "transcript": text,
        "raw_transcript": text,
        "provider": "local_whisper",
        "language": language,
        "detected_language": detected_lang,
        "duration_seconds": duration_s,
    }


def _normalize_wake_text(text: str) -> str:
    cleaned = []
    for ch in (text or "").lower():
        if ch.isspace():
            cleaned.append(" ")
        elif unicodedata.category(ch).startswith("P") or unicodedata.category(ch).startswith("S"):
            cleaned.append(" ")
        else:
            cleaned.append(ch)
    return re.sub(r"\s+", " ", "".join(cleaned)).strip()


def match_wake_phrase(raw_text: str, wake_phrase: str = "Hey Hisaro") -> dict[str, Any]:
    """Match normalized 'Hey Hisaro' wake variants and extract optional trailing command."""
    normalized = _normalize_wake_text(raw_text)
    if not normalized:
        return {"matched": False, "matched_phrase": "", "trailing_command": "", "normalized_text": ""}

    custom = _normalize_wake_text(wake_phrase)
    variants = [
        v
        for v in {
            custom,
            "hey hisaro",
            "hi hisaro",
            "namaste hisaro",
            "hello hisaro",
            "hey hisar",
            "hi hisar",
            "hey hissaro",
            "hey hisaaro",
            "hey hisarro",
            "hey hisarow",
            "hey isaro",
            "hey issaro",
            "hi isaro",
            "hey saro",
            "heysaro",
            "hisaro",
            "hissaro",
            "hisaaro",
            "hisarro",
            "hisarow",
            "isaro",
            "issaro",
        }
        if v
    ]
    variants.sort(key=len, reverse=True)

    for variant in variants:
        pattern = re.compile(rf"(?:^|\s)({re.escape(variant)})(?:\s+(.*))?$", re.IGNORECASE)
        m = pattern.search(normalized)
        if m:
            return {
                "matched": True,
                "matched_phrase": variant,
                "trailing_command": (m.group(2) or "").strip(),
                "normalized_text": normalized,
            }

    return {"matched": False, "matched_phrase": "", "trailing_command": "", "normalized_text": normalized}


def get_wake_status() -> dict[str, Any]:
    """Report dedicated local wake-word engine capability and optional Picovoice setup status."""
    ffmpeg_ok = bool(shutil.which("ffmpeg"))
    whisper_ok = False
    try:
        import faster_whisper  # noqa: F401

        whisper_ok = True
    except ImportError:
        whisper_ok = False

    porcupine_configured = bool(os.environ.get("PICOVOICE_ACCESS_KEY", "").strip())
    return {
        "local_wake_available": whisper_ok and ffmpeg_ok,
        "engine": "local_whisper_vad" if (whisper_ok and ffmpeg_ok) else "unavailable",
        "label": (
            f"Local Acoustic VAD + HISARO Whisper ({os.environ.get('HISARO_WHISPER_MODEL', 'base')})"
            if (whisper_ok and ffmpeg_ok)
            else "Local Whisper wake detector unavailable"
        ),
        "ffmpeg_available": ffmpeg_ok,
        "faster_whisper_available": whisper_ok,
        "porcupine_configured": porcupine_configured,
        "cloud_wake_audio": False,
    }


def check_wake_phrase_audio(
    audio_bytes: bytes,
    *,
    filename: str = "wake.webm",
    wake_phrase: str = "Hey Hisaro",
    language: str = "en-IN",
) -> dict[str, Any]:
    """Check a short VAD-gated audio burst locally with faster-whisper for the wake phrase.

    Never sends wake audio to external cloud STT services (OpenAI/Groq).
    """
    if not audio_bytes or len(audio_bytes) < 500:
        return {
            "wake_detected": False,
            "matched_phrase": "",
            "transcript": "",
            "trailing_command": "",
            "engine": "local_whisper_vad",
            "reason": "audio_too_short",
        }

    try:
        model = _get_local_whisper_model()
    except ImportError as exc:
        raise SpeechTranscriptionError(
            "Local faster-whisper engine is not installed for wake-phrase detection.",
            code="WAKE_ENGINE_UNAVAILABLE",
        ) from exc

    suffix = Path(filename or "wake.webm").suffix or ".webm"
    with tempfile.TemporaryDirectory(prefix="hisaro_wake_") as tmp_dir:
        raw_path = Path(tmp_dir) / f"wake{suffix}"
        wav_path = Path(tmp_dir) / "wake.wav"
        raw_path.write_bytes(audio_bytes)
        _convert_to_wav_16k(raw_path, wav_path)

        with wave.open(str(wav_path), "rb") as wf:
            pcm_bytes = wf.readframes(wf.getnframes())
        audio_array = np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0

        # Fast local RMS & zero-crossing gate before invoking Whisper
        rms = float(np.sqrt(np.mean(np.square(audio_array)))) if len(audio_array) else 0.0
        if rms < 0.01:
            return {
                "wake_detected": False,
                "matched_phrase": "",
                "transcript": "",
                "trailing_command": "",
                "engine": "local_whisper_vad",
                "reason": "silence",
            }

        # Do NOT prime initial_prompt with "Namaste Hisaro" etc. to avoid hallucination on noise.
        segments, _info = model.transcribe(
            audio_array,
            language="en" if language == "en-IN" else None,
            initial_prompt="Hisaro.",
            vad_filter=True,
            beam_size=1,
            no_speech_threshold=0.55,
            log_prob_threshold=-1.0,
        )
        valid_segments = [
            seg.text.strip()
            for seg in segments
            if seg.text.strip()
            and getattr(seg, "no_speech_prob", 0.0) < 0.6
            and getattr(seg, "avg_logprob", 0.0) > -1.1
        ]
        text = " ".join(valid_segments).strip()

    match_res = match_wake_phrase(text, wake_phrase=wake_phrase)
    return {
        "wake_detected": match_res["matched"],
        "matched_phrase": match_res["matched_phrase"],
        "transcript": text,
        "trailing_command": match_res["trailing_command"],
        "engine": "local_whisper_vad",
        "reason": "matched" if match_res["matched"] else ("no_match" if text else "no_speech"),
    }
