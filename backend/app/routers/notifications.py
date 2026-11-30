"""Reminders and operational notifications endpoint."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.services import ledger
from app.services.auth import get_current_user_id

router = APIRouter(prefix="/api/notifications", tags=["Notifications"])


@router.get("")
def get_notifications(user_id: int = Depends(get_current_user_id)) -> dict:
    return ledger.get_notifications(user_id=user_id)
