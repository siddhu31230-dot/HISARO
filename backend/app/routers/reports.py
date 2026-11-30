"""Financial and ledger reports endpoints."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Query

from app.services import ledger
from app.services.auth import get_current_user_id

router = APIRouter(prefix="/api/reports", tags=["Reports"])


@router.get("")
def get_reports(
    date_from: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    date_to: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    filter_preset: str | None = Query(default=None),
    user_id: int = Depends(get_current_user_id),
) -> dict:
    return ledger.get_reports_summary(
        date_from=date_from,
        date_to=date_to,
        filter_preset=filter_preset,
        user_id=user_id,
    )


@router.get("/sales")
def get_sales_report(
    date_from: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    date_to: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    filter_preset: str | None = Query(default=None),
    user_id: int = Depends(get_current_user_id),
) -> dict:
    rep = ledger.get_reports_summary(
        date_from=date_from,
        date_to=date_to,
        filter_preset=filter_preset,
        user_id=user_id,
    )
    return {
        "filter": rep["filter"],
        "sales_report": rep["sales_report"],
        "daily_sales": rep["daily_sales"],
        "weekly_sales": rep["weekly_sales"],
        "monthly_sales": rep["monthly_sales"],
    }


@router.get("/expenses-profit")
def get_expenses_profit_report(
    date_from: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    date_to: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    filter_preset: str | None = Query(default=None),
    user_id: int = Depends(get_current_user_id),
) -> dict:
    rep = ledger.get_reports_summary(
        date_from=date_from,
        date_to=date_to,
        filter_preset=filter_preset,
        user_id=user_id,
    )
    return {
        "filter": rep["filter"],
        "expense_and_profit_report": rep["expense_and_profit_report"],
        "profit_trends": rep["profit_trends"],
    }


@router.get("/customers-suppliers")
def get_customer_supplier_report(
    user_id: int = Depends(get_current_user_id),
) -> dict:
    rep = ledger.get_reports_summary(user_id=user_id)
    return {
        "customer_supplier_report": rep["customer_supplier_report"],
        "customer_balances": rep["customer_balances"],
        "supplier_balances": rep["supplier_balances"],
    }


@router.get("/inventory")
def get_inventory_report(
    user_id: int = Depends(get_current_user_id),
) -> dict:
    rep = ledger.get_reports_summary(user_id=user_id)
    return {
        "inventory_report": rep["inventory_report"],
    }


@router.get("/export/csv")
def export_csv_report(
    report_type: str = Query(default="sales", pattern=r"^(sales|expenses|profit|customers|suppliers|inventory)$"),
    date_from: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    date_to: str | None = Query(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$"),
    filter_preset: str | None = Query(default=None),
    user_id: int = Depends(get_current_user_id),
):
    from fastapi.responses import Response

    filename, csv_text = ledger.export_report_csv(
        report_type=report_type,
        date_from=date_from,
        date_to=date_to,
        filter_preset=filter_preset,
        user_id=user_id,
    )
    return Response(
        content=csv_text,
        media_type="text/csv",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"',
            "Cache-Control": "no-cache",
        },
    )
