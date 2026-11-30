"""Customer CRUD and ledger endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.schemas import (
    CustomerAdjustmentCreate,
    CustomerCreate,
    CustomerLedgerResponse,
    CustomerSummary,
    CustomerUpdate,
    TransactionOut,
)
from app.services import ledger
from app.services.auth import get_current_user_id
from app.services.ledger import ConflictError, NotFoundError

router = APIRouter(prefix="/api/customers", tags=["Customers"])


@router.get("", response_model=list[CustomerSummary])
def get_customers(
    search: str = Query(default="", max_length=80),
    only_outstanding: bool = Query(default=False),
    user_id: int = Depends(get_current_user_id),
) -> list[CustomerSummary]:
    return ledger.list_customers(search=search, only_outstanding=only_outstanding, user_id=user_id)


@router.get("/similar", response_model=list[CustomerSummary])
def get_similar_customers(
    name: str = Query(default="", max_length=80),
    phone: str = Query(default="", max_length=20),
    exclude_id: int | None = Query(default=None),
    user_id: int = Depends(get_current_user_id),
) -> list[CustomerSummary]:
    """Check for potentially duplicate accounts with similar names or same phone."""
    return ledger.find_similar_customers(name=name, phone=phone, exclude_id=exclude_id, user_id=user_id)


@router.post("", response_model=CustomerSummary, status_code=status.HTTP_201_CREATED)
def add_customer(
    payload: CustomerCreate,
    user_id: int = Depends(get_current_user_id),
) -> CustomerSummary:
    try:
        return ledger.create_customer(payload, user_id=user_id)
    except ConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.get("/{customer_id}", response_model=CustomerLedgerResponse)
def get_customer(
    customer_id: int,
    user_id: int = Depends(get_current_user_id),
) -> CustomerLedgerResponse:
    try:
        return ledger.get_customer_ledger(customer_id, user_id=user_id)
    except NotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.get("/{customer_id}/ledger", response_model=CustomerLedgerResponse)
def get_customer_ledger_explicit(
    customer_id: int,
    user_id: int = Depends(get_current_user_id),
) -> CustomerLedgerResponse:
    try:
        return ledger.get_customer_ledger(customer_id, user_id=user_id)
    except NotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.post("/{customer_id}/adjustments", response_model=TransactionOut, status_code=status.HTTP_201_CREATED)
def add_customer_adjustment(
    customer_id: int,
    payload: CustomerAdjustmentCreate,
    user_id: int = Depends(get_current_user_id),
) -> TransactionOut:
    """Create an authorized balance adjustment (credit or debit) with mandatory reason."""
    try:
        return ledger.create_customer_adjustment(
            customer_id=customer_id,
            amount=payload.amount,
            adjustment_type=payload.adjustment_type,
            reason=payload.reason,
            business_date=payload.business_date,
            user_id=user_id,
        )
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


@router.put("/{customer_id}", response_model=CustomerSummary)
def edit_customer(
    customer_id: int,
    payload: CustomerUpdate,
    user_id: int = Depends(get_current_user_id),
) -> CustomerSummary:
    try:
        return ledger.update_customer(customer_id, payload, user_id=user_id)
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


@router.delete("/{customer_id}")
def remove_customer(
    customer_id: int,
    force: bool = Query(default=False),
    user_id: int = Depends(get_current_user_id),
) -> dict:
    try:
        return ledger.delete_customer(customer_id, force=force, user_id=user_id)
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
