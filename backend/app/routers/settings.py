"""Application settings endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel

from app.schemas import SettingsUpdate
from app.services import ledger
from app.services.auth import get_current_user_id
from app.services.languages import normalize_bcp47, VALID_BCP47_CODES

router = APIRouter(prefix="/api/settings", tags=["Settings"])


class LanguagePreference(BaseModel):
    language: str  # BCP-47 tag, e.g. "hi-IN"


@router.patch("/language", tags=["Multilingual"])
def set_preferred_language(
    payload: LanguagePreference,
    user_id: int = Depends(get_current_user_id),
) -> dict:
    """Set the user's preferred UI/voice language (BCP-47).

    Persists to the users table as preferred_language and to the app_settings
    table as speech_language and voice_language.
    Returns the canonical BCP-47 tag and the full settings object.
    """
    canon = normalize_bcp47(payload.language)
    if canon == "en-IN" and payload.language.lower() not in {"en", "en-in", "english"}:
        # normalize_bcp47 falls back to en-IN for unknown codes – reject those
        provided = payload.language.strip().lower().replace("_", "-")
        if provided not in {c.lower() for c in VALID_BCP47_CODES}:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail={"message": f"Unsupported language code '{payload.language}'. "
                                   f"Supported: {sorted(VALID_BCP47_CODES)}",
                        "code": "UNSUPPORTED_LANGUAGE"},
            )
    updated = ledger.update_settings(
        speech_language=canon,
        voice_language=canon,
        user_id=user_id,
    )
    return {"preferred_language": canon, "settings": updated}


@router.get("/languages", tags=["Multilingual"])
def list_supported_languages() -> list[dict]:
    """List all languages supported by HISARO (voice + UI)."""
    from app.services.languages import SUPPORTED_LANGUAGES
    return SUPPORTED_LANGUAGES


@router.get("")
def read_settings(user_id: int = Depends(get_current_user_id)) -> dict:
    return ledger.get_settings(user_id=user_id)


@router.put("")
def save_settings(
    payload: SettingsUpdate,
    user_id: int = Depends(get_current_user_id),
) -> dict:
    return ledger.update_settings(
        shop_name=payload.shop_name,
        shop_address=payload.shop_address,
        business_category=payload.business_category,
        speech_language=payload.speech_language,
        voice_language=payload.voice_language,
        auto_speak=payload.auto_speak,
        dark_mode=payload.dark_mode,
        notify_low_stock=payload.notify_low_stock,
        notify_udhaar_reminders=payload.notify_udhaar_reminders,
        notify_supplier_due=payload.notify_supplier_due,
        notify_daily_summary=payload.notify_daily_summary,
        user_id=user_id,
    )
