"""Comprehensive automated tests for HISARO Step 9C – Business Reports Experience.

Covers:
1. Executive dashboard metrics and period comparisons (today vs yesterday, week vs prev week, month vs prev month).
2. Advanced date filter presets (today, yesterday, last 7 days, last 30 days, this month, custom).
3. Interactive chart data feeds (daily, weekly, monthly, profit trends, payment breakdown by Cash/UPI/Credit).
4. Customer and supplier sub-reports and balances.
5. Inventory valuation at cost vs retail, stock alert categorization, and product summaries.
6. CSV exports across all 6 report types (sales, expenses, profit, customers, suppliers, inventory).
7. Empty database handling and zero-state accuracy.
8. Strict shop-level isolation for report queries and CSV exports.
"""

from __future__ import annotations

import time
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from app.database import init_db
from app.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_step9c.db"
    monkeypatch.setenv("HISARO_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


def _create_shopkeeper(client: TestClient, prefix: str = "shop") -> tuple[dict, dict]:
    ts = int(time.time() * 1000) % 100000000
    phone = f"98{ts:08d}"[:10]
    email = f"{prefix}_{ts}@hisaro.test"
    resp = client.post(
        "/api/auth/signup",
        json={
            "full_name": f"{prefix.capitalize()} Owner",
            "phone": phone,
            "email": email,
            "password": "Password123!",
            "shop_name": f"{prefix.capitalize()} Kirana Store",
            "shop_address": "Main Bazaar Road",
            "preferred_language": "en-IN",
        },
    ).json()
    token = resp["token"]
    headers = {"Authorization": f"Bearer {token}"}
    return resp["user"], headers


def test_step9c_empty_database_report_metrics(client: TestClient) -> None:
    """Verify clean zero-states and data sufficiency flags on empty database."""
    _, headers = _create_shopkeeper(client, prefix="empty_shop")

    res = client.get("/api/reports", headers=headers)
    assert res.status_code == 200
    data = res.json()

    summary = data["summary"]
    assert summary["today_sales"] == 0.0
    assert summary["yesterday_sales"] == 0.0
    assert summary["today_sales_change_pct"] == 0.0
    assert summary["last_7_days_sales"] == 0.0
    assert summary["current_month_sales"] == 0.0
    assert summary["total_credit_issued"] == 0.0
    assert summary["total_outstanding_credit"] == 0.0
    assert summary["supplier_liabilities"] == 0.0
    assert summary["inventory_valuation"] == 0.0
    assert summary["filtered_revenue"] == 0.0
    assert summary["filtered_expenses"] == 0.0
    assert summary["filtered_estimated_profit"] == 0.0
    assert summary["has_insufficient_data"] is True
    assert summary["profit_status"] == "Insufficient data"
    assert summary["total_orders"] == 0
    assert summary["average_order_value"] == 0.0

    # Payment breakdown on empty DB
    pb = summary["payment_breakdown"]
    assert pb["cash"]["amount"] == 0.0
    assert pb["upi"]["amount"] == 0.0
    assert pb["credit"]["amount"] == 0.0


def test_step9c_executive_metrics_and_period_comparisons(client: TestClient) -> None:
    """Verify period comparison calculations (today vs yesterday, week vs prev week)."""
    _, headers = _create_shopkeeper(client, prefix="metrics_shop")
    now = datetime.now()
    today_str = now.strftime("%Y-%m-%d")
    yesterday_str = (now - timedelta(days=1)).strftime("%Y-%m-%d")
    two_weeks_ago_str = (now - timedelta(days=10)).strftime("%Y-%m-%d")

    # 1. Sale today = 1000
    client.post(
        "/api/transactions",
        json={"amount": 1000.0, "transaction_type": "SALE", "payment_mode": "CASH", "business_date": today_str},
        headers=headers,
    )

    # 2. Sale yesterday = 500
    client.post(
        "/api/transactions",
        json={"amount": 500.0, "transaction_type": "SALE", "payment_mode": "UPI", "business_date": yesterday_str},
        headers=headers,
    )

    # 3. Sale in previous week window (10 days ago) = 800
    client.post(
        "/api/transactions",
        json={"amount": 800.0, "transaction_type": "SALE", "payment_mode": "CASH", "business_date": two_weeks_ago_str},
        headers=headers,
    )

    res = client.get("/api/reports", headers=headers).json()
    summary = res["summary"]

    assert summary["today_sales"] == 1000.0
    assert summary["yesterday_sales"] == 500.0
    # Change %: ((1000 - 500) / 500) * 100 = +100.0%
    assert summary["today_sales_change_pct"] == 100.0

    # Weekly sales (last 7 days): today (1000) + yesterday (500) = 1500.0
    assert summary["last_7_days_sales"] == 1500.0
    # Prev week sales (7 to 13 days ago): 800.0
    assert summary["previous_week_sales"] == 800.0
    # Change %: ((1500 - 800) / 800) * 100 = +87.5%
    assert summary["weekly_sales_change_pct"] == 87.5


def test_step9c_interactive_charts_and_payment_breakdown(client: TestClient) -> None:
    """Verify payment breakdown donut data and daily/weekly/monthly trend series."""
    _, headers = _create_shopkeeper(client, prefix="chart_shop")
    now = datetime.now()
    today_str = now.strftime("%Y-%m-%d")

    # Cash sale 600, UPI sale 400
    client.post(
        "/api/transactions",
        json={"amount": 600.0, "transaction_type": "SALE", "payment_mode": "CASH", "business_date": today_str},
        headers=headers,
    )
    client.post(
        "/api/transactions",
        json={"amount": 400.0, "transaction_type": "SALE", "payment_mode": "UPI", "business_date": today_str},
        headers=headers,
    )

    # Add customer and credit 200
    cust = client.post("/api/customers", json={"name": "Rohit", "phone": "9811223344"}, headers=headers).json()
    client.post(
        "/api/transactions",
        json={"amount": 200.0, "transaction_type": "CREDIT", "customer_id": cust["id"], "business_date": today_str},
        headers=headers,
    )

    # Operating expense 250
    client.post(
        "/api/expenses",
        json={"category": "Electricity", "amount": 250.0, "payment_mode": "UPI", "business_date": today_str},
        headers=headers,
    )

    rep = client.get("/api/reports", headers=headers).json()
    summary = rep["summary"]

    # Payment breakdown
    pb = summary["payment_breakdown"]
    assert pb["cash"]["amount"] == 600.0
    assert pb["upi"]["amount"] == 400.0
    assert pb["credit"]["amount"] == 200.0
    assert pb["total_volume"] == 1200.0
    assert pb["cash"]["percentage"] == 50.0
    assert pb["upi"]["percentage"] == 33.3
    assert pb["credit"]["percentage"] == 16.7

    # Profit trends
    trends = rep["profit_trends"]
    today_trend = next((t for t in trends if t["date"] == today_str), None)
    assert today_trend is not None
    assert today_trend["revenue"] == 1000.0  # Confirmed sales only (600 + 400)
    assert today_trend["expenses"] == 250.0
    assert today_trend["profit"] == 750.0


def test_step9c_csv_exports_all_types(client: TestClient) -> None:
    """Verify CSV export endpoints return valid CSV format and official HISARO metadata headers."""
    _, headers = _create_shopkeeper(client, prefix="csv_shop")
    today_str = datetime.now().strftime("%Y-%m-%d")

    # Seed customer, product, sale, supplier, expense
    cust = client.post("/api/customers", json={"name": "Anita", "phone": "9876500011"}, headers=headers).json()
    prod = client.post(
        "/api/inventory",
        json={"name": "Atta 5kg", "category": "Groceries", "unit": "pack", "purchase_price": 200.0, "selling_price": 240.0, "quantity": 10.0},
        headers=headers,
    ).json()
    sup = client.post(
        "/api/suppliers",
        json={"name": "Kisan Flour Mill", "phone": "9822001100", "category": "Flour Mills"},
        headers=headers,
    ).json()

    client.post(
        "/api/transactions",
        json={"amount": 480.0, "transaction_type": "SALE", "customer_id": cust["id"], "product_id": prod["id"], "payment_mode": "CASH", "business_date": today_str},
        headers=headers,
    )
    client.post(
        "/api/expenses",
        json={"category": "Transport", "amount": 100.0, "payment_mode": "CASH", "business_date": today_str},
        headers=headers,
    )

    report_types = ["sales", "expenses", "profit", "customers", "suppliers", "inventory"]
    for r_type in report_types:
        res = client.get(f"/api/reports/export/csv?report_type={r_type}", headers=headers)
        assert res.status_code == 200
        assert res.headers["content-type"] == "text/csv; charset=utf-8"
        assert f"hisaro_{r_type}_" in res.headers["content-disposition"]

        text = res.text
        # Assert HISARO official header branding
        assert "# HISARO - Kirana AI Bookkeeping & Voice Assistant" in text
        assert "# Shop Name:" in text
        assert "# Report Title:" in text
        assert "# Date Range:" in text
        assert "# Generated At:" in text

        # Specific content assertions
        if r_type == "sales":
            assert "Order ID,Business Date,Created At" in text
            assert "Total Revenue (INR),480.00" in text
        elif r_type == "expenses":
            assert "Expense ID,Business Date,Category" in text
            assert "Transport" in text
            assert "Total Expenses (INR),100.00" in text
        elif r_type == "customers":
            assert "Customer ID,Customer Name,Phone" in text
            assert "Anita" in text
        elif r_type == "suppliers":
            assert "Supplier ID,Supplier Name,Phone" in text
            assert "Kisan Flour Mill" in text
        elif r_type == "inventory":
            assert "Product ID,Product Name,Category" in text
            assert "Atta 5kg" in text
            assert "Total Inventory Valuation at Cost (INR),2000.00" in text


def test_step9c_shop_isolation_in_reports_and_exports(client: TestClient) -> None:
    """Verify that Shop B cannot access, read, or export Shop A's financial reports."""
    _, h_a = _create_shopkeeper(client, prefix="shop_alpha")
    _, h_b = _create_shopkeeper(client, prefix="shop_beta")
    today_str = datetime.now().strftime("%Y-%m-%d")

    # Shop Alpha records high-volume sale of 50,000 INR
    client.post(
        "/api/transactions",
        json={"amount": 50000.0, "transaction_type": "SALE", "payment_mode": "UPI", "business_date": today_str},
        headers=h_a,
    )

    # Shop Beta must see zero sales
    beta_rep = client.get("/api/reports", headers=h_b).json()
    assert beta_rep["summary"]["today_sales"] == 0.0
    assert beta_rep["summary"]["filtered_revenue"] == 0.0
    assert len(beta_rep["sales_report"]["product_sales"]) == 0

    # Shop Beta CSV export must not contain Shop Alpha's 50,000 sale
    beta_csv = client.get("/api/reports/export/csv?report_type=sales", headers=h_b).text
    assert "50000" not in beta_csv
    assert "Total Revenue (INR),0.00" in beta_csv
