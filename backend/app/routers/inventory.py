"""Inventory products and stock movement endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException, Query, status

from app.schemas import ProductCreate, ProductOut, ProductUpdate, StockAdjustRequest, StockMovementOut
from app.services import ledger
from app.services.auth import get_current_user_id
from app.services.ledger import ConflictError, NotFoundError

router = APIRouter(prefix="/api/inventory", tags=["Inventory"])


@router.get("", response_model=list[ProductOut])
def get_products(
    search: str = Query(default="", max_length=80),
    category: str = Query(default="", max_length=40),
    stock_filter: str = Query(default="", max_length=20),
    user_id: int = Depends(get_current_user_id),
) -> list[ProductOut]:
    return ledger.list_products(
        search=search,
        category=category,
        stock_filter=stock_filter,
        user_id=user_id,
    )


@router.post("", response_model=ProductOut, status_code=status.HTTP_201_CREATED)
def add_product(
    payload: ProductCreate,
    user_id: int = Depends(get_current_user_id),
) -> ProductOut:
    try:
        return ledger.create_product(payload, user_id=user_id)
    except ConflictError as exc:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={"message": exc.message, "code": exc.code},
        ) from exc


@router.put("/{product_id}", response_model=ProductOut)
def edit_product(
    product_id: int,
    payload: ProductUpdate,
    user_id: int = Depends(get_current_user_id),
) -> ProductOut:
    try:
        return ledger.update_product(product_id, payload, user_id=user_id)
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


@router.post("/{product_id}/stock", response_model=ProductOut)
def adjust_stock(
    product_id: int,
    payload: StockAdjustRequest,
    user_id: int = Depends(get_current_user_id),
) -> ProductOut:
    try:
        return ledger.adjust_product_stock(product_id, payload, user_id=user_id)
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


@router.get("/movements", response_model=list[StockMovementOut])
def get_stock_movements(
    product_id: int | None = Query(default=None, ge=1),
    limit: int = Query(default=50, ge=1, le=200),
    user_id: int = Depends(get_current_user_id),
) -> list[StockMovementOut]:
    return ledger.list_stock_movements(product_id=product_id, limit=limit, user_id=user_id)


@router.delete("/{product_id}")
def remove_product(
    product_id: int,
    user_id: int = Depends(get_current_user_id),
) -> dict:
    try:
        return ledger.delete_product(product_id, user_id=user_id)
    except NotFoundError as exc:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"message": exc.message, "code": exc.code},
        ) from exc
