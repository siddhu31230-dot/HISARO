"""Voice command parsing, backend audio transcription, and live database query endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile, status

from app.schemas import (
    VoiceConverseRequest,
    VoiceConverseResponse,
    VoiceParseRequest,
    VoiceParseResponse,
)
from app.services import conversation_context
from app.services.auth import get_current_user_id
from app.services.languages import SUPPORTED_LANGUAGES
from app.services.speech_stt import (
    SpeechTranscriptionError,
    check_wake_phrase_audio,
    get_stt_status,
    get_wake_status,
    transcribe_audio_bytes,
)
from app.services.voice_parser import parse_voice_command

router = APIRouter(prefix="/api/voice", tags=["Voice Assistant"])


@router.get("/languages")
def list_languages() -> list[dict]:
    """Return all 23 languages with verified STT and directionality metadata."""
    return SUPPORTED_LANGUAGES


@router.get("/status")
def voice_status() -> dict:
    """Return available backend speech-to-text capabilities without exposing keys."""
    return get_stt_status()


@router.get("/wake-status")
def wake_status() -> dict:
    """Return dedicated local wake-word detector availability without exposing keys."""
    return get_wake_status()


@router.post("/wake-check")
async def wake_check_voice(
    audio: UploadFile = File(...),
    wake_phrase: str = Form(default="Hey Hisaro"),
    language: str = Form(default="en-IN"),
    user_id: int = Depends(get_current_user_id),
) -> dict:
    """Analyze a short local VAD audio snippet for the wake phrase without cloud upload."""
    _ = user_id
    audio_bytes = await audio.read()
    if len(audio_bytes) > 5 * 1024 * 1024:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail={"message": "Wake audio snippet exceeded 5 MB limit.", "code": "AUDIO_TOO_LARGE"},
        )
    try:
        return check_wake_phrase_audio(
            audio_bytes,
            filename=audio.filename or "wake.webm",
            wake_phrase=wake_phrase,
            language=language,
        )
    except SpeechTranscriptionError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.post("/parse", response_model=VoiceParseResponse)
def parse_voice(
    payload: VoiceParseRequest,
    user_id: int = Depends(get_current_user_id),
) -> VoiceParseResponse:
    return parse_voice_command(
        transcript=payload.transcript,
        language=payload.language,
        user_id=user_id,
    )


@router.post("/converse", response_model=VoiceConverseResponse)
def converse_voice(
    payload: VoiceConverseRequest,
    user_id: int = Depends(get_current_user_id),
) -> VoiceConverseResponse:
    """Conversational voice endpoint with context resolution and voice confirmation."""
    return conversation_context.converse_with_hisaro(
        transcript=payload.transcript,
        language=payload.language,
        conversation_id=payload.conversation_id,
        pending_preview=payload.pending_preview,
        user_id=user_id,
    )


@router.post("/convert", response_model=VoiceConverseResponse)
def convert_voice(
    payload: VoiceConverseRequest,
    user_id: int = Depends(get_current_user_id),
) -> VoiceConverseResponse:
    """Alias for conversational voice conversion into structured bookkeeping actions."""
    return converse_voice(payload=payload, user_id=user_id)


@router.post("/clear-context")
def clear_voice_context(
    conversation_id: str = Form(default="default"),
    user_id: int = Depends(get_current_user_id),
) -> dict:
    conversation_context.clear_pending_preview(user_id=user_id, conversation_id=conversation_id)
    return {"cleared": True, "conversation_id": conversation_id}


@router.post("/transcribe")
async def transcribe_voice(
    audio: UploadFile = File(...),
    language: str = Form(default="en-IN"),
    conversation_id: str = Form(default="default"),
    transcribe_only: bool = Form(default=False),
    user_id: int = Depends(get_current_user_id),
) -> dict:
    """Transcribe recorded microphone audio on the server and optionally process conversationally."""
    audio_bytes = await audio.read()
    if len(audio_bytes) > 15 * 1024 * 1024:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail={
                "message": "Audio recording exceeds 15 MB limit. Please keep voice commands concise.",
                "code": "AUDIO_TOO_LARGE",
            },
        )

    try:
        stt_result = transcribe_audio_bytes(
            audio_bytes,
            filename=audio.filename or "recording.webm",
            content_type=audio.content_type or "audio/webm",
            language=language,
        )
    except SpeechTranscriptionError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"message": exc.message, "code": exc.code},
        ) from exc

    if transcribe_only:
        return {
            "transcript": stt_result["transcript"],
            "raw_transcript": stt_result.get("raw_transcript", stt_result["transcript"]),
            "provider": stt_result["provider"],
            "language": language,
            "duration_seconds": stt_result.get("duration_seconds"),
        }

    converse_res = conversation_context.converse_with_hisaro(
        transcript=stt_result["transcript"],
        language=language,
        conversation_id=conversation_id,
        user_id=user_id,
    )

    return {
        "transcript": stt_result["transcript"],
        "raw_transcript": stt_result.get("raw_transcript", stt_result["transcript"]),
        "provider": stt_result["provider"],
        "language": language,
        "duration_seconds": stt_result.get("duration_seconds"),
        "parsed": converse_res.parsed.model_dump(),
        "converse": converse_res.model_dump(),
    }
