"""API endpoints for genuine human voice validation."""

from __future__ import annotations

from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile, status
from fastapi.responses import FileResponse, PlainTextResponse

from app.services import voice_validation
from app.services.auth import get_current_user_id

router = APIRouter(prefix="/api/voice/validation", tags=["Human Voice Validation"])


@router.get("/protocol")
def get_validation_protocol(user_id: int = Depends(get_current_user_id)) -> dict:
    """Return protocol configuration, consenting kirana participants, and test matrix."""
    _ = user_id
    return voice_validation.get_validation_data()


@router.post("/record")
async def record_human_audio(
    audio: UploadFile = File(...),
    test_id: Optional[str] = Form(default=None),
    participant_name: str = Form(default="Kirana Participant"),
    shop_name: str = Form(default="Kirana Store"),
    language: str = Form(default="hi-IN"),
    expected_transcript: str = Form(default=""),
    expected_customer: Optional[str] = Form(default=None),
    expected_amount: Optional[float] = Form(default=None),
    expected_intent: Optional[str] = Form(default=None),
    consent_obtained: bool = Form(default=False),
    user_id: int = Depends(get_current_user_id),
) -> dict:
    """Record, transcribe, and evaluate genuine human audio.

    Requires explicit participant consent. Isolated dry-run mode: does not write real financial transactions.
    """
    if not consent_obtained:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "message": "Participant consent is strictly required before capturing human voice recordings.",
                "code": "CONSENT_REQUIRED",
            },
        )

    audio_bytes = await audio.read()
    if len(audio_bytes) > 15 * 1024 * 1024:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail={"message": "Audio file exceeds 15 MB limit.", "code": "AUDIO_TOO_LARGE"},
        )

    try:
        result = voice_validation.evaluate_human_audio(
            audio_bytes=audio_bytes,
            filename=audio.filename or "human_audio.webm",
            content_type=audio.content_type or "audio/webm",
            test_id=test_id,
            participant_name=participant_name,
            shop_name=shop_name,
            language=language,
            expected_transcript=expected_transcript,
            expected_customer=expected_customer,
            expected_amount=expected_amount,
            expected_intent=expected_intent,
            consent_obtained=consent_obtained,
            user_id=user_id,
        )
        return result
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            detail={"message": str(exc), "code": "VALIDATION_FAILED"},
        ) from exc


@router.get("/audio/{filename}")
def stream_human_audio(filename: str) -> FileResponse:
    """Stream back recorded human audio file for in-browser playback."""
    file_path = voice_validation.get_audio_file_path(filename)
    if not file_path:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": "Audio file not found.", "code": "AUDIO_NOT_FOUND"},
        )
    media_type = "audio/webm"
    if file_path.suffix == ".wav":
        media_type = "audio/wav"
    return FileResponse(path=str(file_path), media_type=media_type, filename=filename)


@router.post("/reset")
def reset_validation(user_id: int = Depends(get_current_user_id)) -> dict:
    """Reset human evaluation results back to pristine pending state."""
    _ = user_id
    return voice_validation.reset_validation_data()


@router.get("/report")
def get_validation_report(user_id: int = Depends(get_current_user_id)) -> PlainTextResponse:
    """Generate human validation field report in markdown."""
    _ = user_id
    markdown_text = voice_validation.generate_validation_markdown_report()
    return PlainTextResponse(content=markdown_text, media_type="text/markdown; charset=utf-8")
