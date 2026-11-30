"""Daily expense tracking endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.schemas import ExpenseCreate, ExpenseOut
from app.services import ledger
from app.services.auth import get_current_user_id
from app.services.ledger import ConflictError, NotFoundError

router = APIRouter(prefix="/api/expenses", tags=["Expenses"])


@router.get("", response_model=list[ExpenseOut])
def get_expenses(
    category: str = Query(default="", max_length=50),
    date_from: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    date_to: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    limit: int = Query(default=150, ge=1, le=500),
    user_id: int = Depends(get_current_user_id),
) -> list[ExpenseOut]:
    return ledger.list_expenses(
        category=category,
        date_from=date_from,
        date_to=date_to,
        limit=limit,
        user_id=user_id,
    )


@router.post("", response_model=ExpenseOut, status_code=status.HTTP_201_CREATED)
def add_expense(
    payload: ExpenseCreate,
    user_id: int = Depends(get_current_user_id),
) -> ExpenseOut:
    try:
        return ledger.create_expense(payload, user_id=user_id)
    except ConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.delete("/{expense_id}")
def remove_expense(
    expense_id: str,
    user_id: int = Depends(get_current_user_id),
) -> dict:
    try:
        return ledger.delete_expense(expense_id, user_id=user_id)
    except NotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": exc.message, "code": exc.code},
        ) from exc
