"""Dashboard summary endpoint."""

from __future__ import annotations

from fastapi import APIRouter, Depends

from app.services import ledger
from app.services.auth import get_current_user_id

router = APIRouter(prefix="/api/dashboard", tags=["Dashboard"])


@router.get("")
@router.get("/summary")
def get_dashboard(user_id: int = Depends(get_current_user_id)) -> dict:
    return ledger.get_dashboard_summary(user_id=user_id)
