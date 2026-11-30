"""Supplier management, purchase bills, and supplier payment endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.schemas import (
    SupplierCreate,
    SupplierLedgerResponse,
    SupplierSummary,
    SupplierTransactionCreate,
    SupplierTransactionOut,
    SupplierUpdate,
)
from app.services import ledger
from app.services.auth import get_current_user_id
from app.services.ledger import ConflictError, NotFoundError

router = APIRouter(prefix="/api/suppliers", tags=["Suppliers"])


@router.get("", response_model=list[SupplierSummary])
def get_suppliers(
    search: str = Query(default="", max_length=80),
    user_id: int = Depends(get_current_user_id),
) -> list[SupplierSummary]:
    return ledger.list_suppliers(search=search, user_id=user_id)


@router.post("", response_model=SupplierSummary, status_code=status.HTTP_201_CREATED)
def add_supplier(
    payload: SupplierCreate,
    user_id: int = Depends(get_current_user_id),
) -> SupplierSummary:
    try:
        return ledger.create_supplier(payload, user_id=user_id)
    except ConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.put("/{supplier_id}", response_model=SupplierSummary)
def edit_supplier(
    supplier_id: int,
    payload: SupplierUpdate,
    user_id: int = Depends(get_current_user_id),
) -> SupplierSummary:
    try:
        return ledger.update_supplier(supplier_id, payload, user_id=user_id)
    except NotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.get("/{supplier_id}", response_model=SupplierLedgerResponse)
def get_supplier(
    supplier_id: int,
    user_id: int = Depends(get_current_user_id),
) -> SupplierLedgerResponse:
    try:
        return ledger.get_supplier_ledger(supplier_id, user_id=user_id)
    except NotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.delete("/{supplier_id}")
def remove_supplier(
    supplier_id: int,
    force: bool = Query(default=False),
    user_id: int = Depends(get_current_user_id),
):
    try:
        return ledger.delete_supplier(supplier_id, force=force, user_id=user_id)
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


@router.post(
    "/{supplier_id}/transactions",
    response_model=SupplierTransactionOut,
    status_code=status.HTTP_201_CREATED,
)
def add_supplier_transaction(
    supplier_id: int,
    payload: SupplierTransactionCreate,
    user_id: int = Depends(get_current_user_id),
) -> SupplierTransactionOut:
    try:
        return ledger.create_supplier_transaction(supplier_id, payload, user_id=user_id)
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
