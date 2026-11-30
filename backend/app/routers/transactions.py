"""Transaction creation and ledger query endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.schemas import (
    PaymentMode,
    TransactionCreate,
    TransactionOut,
    TransactionSaveResponse,
    TransactionType,
)
from app.services import ledger
from app.services.auth import get_current_user_id
from app.services.ledger import ConflictError, NotFoundError
from app.services.voice_parser import build_confirmation_spoken_message

router = APIRouter(prefix="/api/transactions", tags=["Transactions"])


@router.get("", response_model=list[TransactionOut])
def get_transactions(
    transaction_type: TransactionType | None = Query(default=None),
    payment_mode: PaymentMode | None = Query(default=None),
    customer_id: int | None = Query(default=None, ge=1),
    search: str = Query(default="", max_length=80),
    date_from: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    date_to: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    limit: int = Query(default=100, ge=1, le=500),
    user_id: int = Depends(get_current_user_id),
) -> list[TransactionOut]:
    return ledger.list_transactions(
        transaction_type=transaction_type,
        payment_mode=payment_mode,
        customer_id=customer_id,
        search=search,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
        user_id=user_id,
    )


@router.post("", response_model=TransactionSaveResponse, status_code=status.HTTP_201_CREATED)
def add_transaction(
    payload: TransactionCreate,
    language: str = Query(default="en-IN", max_length=20),
    user_id: int = Depends(get_current_user_id),
) -> TransactionSaveResponse:
    try:
        saved = ledger.create_transaction(payload, user_id=user_id)
    except NotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": exc.message, "code": exc.code},
        ) from exc
    except ConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": exc.message, "code": exc.code},
        ) from exc

    customer_balance: float | None = None
    if saved.customer_id is not None:
        customer_balance = ledger.get_customer_summary(
            saved.customer_id, user_id=user_id
        ).outstanding_balance

    spoken_message = build_confirmation_spoken_message(
        transaction_type=saved.transaction_type,
        amount=saved.amount,
        customer_name=saved.customer_name,
        language=language,
        transcript=saved.description,
    )

    return TransactionSaveResponse(
        **saved.model_dump(),
        spoken_message=spoken_message,
        customer_balance=customer_balance,
    )
