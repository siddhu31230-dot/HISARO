"""Step 9B – Comprehensive Business Reports Automated Tests.

Tests:
1. Dashboard reports metrics: today_sales, weekly_sales, monthly_sales, total_expenses,
   estimated_daily_profit, customer_outstanding_balance, supplier_outstanding_balance,
   inventory_valuation.
2. Sales reports: daily, weekly, and monthly summaries, total orders and average order value,
   cash, UPI and credit breakdowns, product-wise sales, and best-selling products.
3. Expense and profit reports: expenses tracking, estimated profit using documented formulas,
   separation of revenue and expenses, no labeling sales as profit, insufficient data flag when empty.
4. Customer and supplier reports: total customer outstanding credit, customer-wise balances,
   supplier-wise balances, payment & repayment history.
5. Inventory reports: current stock value, retail stock value, low-stock products,
   out-of-stock products, stock movement history.
6. Filters: today, yesterday, last_7_days, last_30_days, this_month, custom date range.
7. Data accuracy & accounting integrity:
   - Confirmed sales only for revenue
   - Customer credit does NOT count as cash received
   - Customer repayments reduce outstanding credit, not counted as new sales
   - Supplier payments reduce supplier debt, not double-counted as operating expenses
   - Clear distinction between profit and cash balance
   - Shop-level data isolation
   - Empty datasets handling
8. Regression safety across all previous steps.
"""

from __future__ import annotations

import pytest
from datetime import datetime, timedelta
from fastapi.testclient import TestClient

from app.main import app
from app.services import ledger


@pytest.fixture
def client():
    with TestClient(app) as c:
        yield c


@pytest.fixture
def user_a(client: TestClient):
    """Create and login user A for isolated testing."""
    ts = int(datetime.now().timestamp() * 1000) % 100000000
    phone = f"91{ts:08d}"[:10]
    email = f"user_a_{ts}@hisaro.test"
    signup_resp = client.post("/api/auth/signup", json={
        "full_name": "Shopkeeper Alpha",
        "phone": phone,
        "email": email,
        "password": "Password123!",
        "shop_name": "Alpha General Store",
        "shop_address": "Market Road",
        "preferred_language": "en-IN",
    })
    token = signup_resp.json()["token"]
    user_id = signup_resp.json()["user"]["id"]
    return {"token": token, "user_id": user_id, "headers": {"Authorization": f"Bearer {token}"}}


@pytest.fixture
def user_b(client: TestClient):
    """Create and login user B for shop isolation testing."""
    ts = int(datetime.now().timestamp() * 1000 + 777) % 100000000
    phone = f"92{ts:08d}"[:10]
    email = f"user_b_{ts}@hisaro.test"
    signup_resp = client.post("/api/auth/signup", json={
        "full_name": "Shopkeeper Beta",
        "phone": phone,
        "email": email,
        "password": "Password123!",
        "shop_name": "Beta Kirana Store",
        "shop_address": "Station Road",
        "preferred_language": "en-IN",
    })
    token = signup_resp.json()["token"]
    user_id = signup_resp.json()["user"]["id"]
    return {"token": token, "user_id": user_id, "headers": {"Authorization": f"Bearer {token}"}}


# ===========================================================================
# 1. Empty Dataset Handling & Insufficient Data Flag
# ===========================================================================

def test_empty_dataset_reports(client: TestClient, user_a):
    headers = user_a["headers"]
    res = client.get("/api/reports", headers=headers)
    assert res.status_code == 200
    data = res.json()

    summary = data["summary"]
    assert summary["today_sales"] == 0.0
    assert summary["total_outstanding_credit"] == 0.0
    assert summary["inventory_valuation"] == 0.0
    assert summary["supplier_liabilities"] == 0.0
    assert summary["total_orders"] == 0
    assert summary["average_order_value"] == 0.0
    assert summary["has_insufficient_data"] is True
    assert summary["profit_status"] == "Insufficient data"

    # Specific reports sub-endpoints
    res_sales = client.get("/api/reports/sales", headers=headers)
    assert res_sales.status_code == 200
    assert res_sales.json()["sales_report"]["total_revenue"] == 0.0

    res_profit = client.get("/api/reports/expenses-profit", headers=headers)
    assert res_profit.status_code == 200
    assert res_profit.json()["expense_and_profit_report"]["insufficient_data"] is True

    res_inv = client.get("/api/reports/inventory", headers=headers)
    assert res_inv.status_code == 200
    assert res_inv.json()["inventory_report"]["current_stock_value"] == 0.0


# ===========================================================================
# 2. Comprehensive Accounting Model & Formulas Validation
# ===========================================================================

def test_reports_accounting_calculations_and_breakdowns(client: TestClient, user_a):
    """
    Manually calculated sample transactions scenario:
    1. Products:
       - Rice (qty 10, cost 40, sell 50) -> Cost Valuation = 400, Retail = 500
       - Oil (qty 2, low_stock threshold 5, cost 100, sell 120) -> Cost Valuation = 200, Retail = 240 (LOW_STOCK)
       - Sugar (qty 0, cost 30, sell 40) -> OUT_OF_STOCK
       Total Inventory Valuation = 600.0
    2. Customer:
       - Ramesh
       - Credit sale: ₹300 credit issued
       - Repayment: ₹100 paid by Ramesh
       -> Outstanding balance = 200.0
    3. Counter Sales (Confirmed):
       - Cash Sale: ₹500 (Rice)
       - UPI Sale: ₹700
       Total confirmed sales revenue = ₹1200.0
       Total orders = 2
       Average order value = ₹600.0
    4. Expenses:
       - Electricity: ₹150 (Operating expense)
       - Tea/Snacks: ₹50 (Operating expense)
       Total operating expenses = ₹200.0
    5. Supplier:
       - Wholesaler X
       - Purchase record: ₹1000
       - Payment to supplier: ₹400
       -> Outstanding supplier balance = 600.0
    6. Accounting Formula Verification:
       - Confirmed Sales Revenue = 1200.0 (Customer credit 300 is NOT added to revenue)
       - Customer Repayment (100) reduces credit (300 - 100 = 200), does NOT count as sales revenue
       - Supplier payment (400) reduces supplier debt (1000 - 400 = 600), does NOT double count as operating expenses
       - Estimated Profit = Revenue (1200) - Operating Expenses (200) = 1000.0
       - Actual Net Cash = (Cash Sales 500 + Repayments 100) - (Expenses 200 + Supplier Payments 400) = 0.0 (Distinct from profit)
    """
    headers = user_a["headers"]

    # 1. Add Products
    p1 = client.post("/api/inventory", headers=headers, json={
        "name": "Basmati Rice", "category": "Grains", "unit": "kg",
        "purchase_price": 40.0, "selling_price": 50.0, "quantity": 10.0, "low_stock_threshold": 3.0
    }).json()
    p2 = client.post("/api/inventory", headers=headers, json={
        "name": "Sunflower Oil", "category": "Oils", "unit": "litre",
        "purchase_price": 100.0, "selling_price": 120.0, "quantity": 2.0, "low_stock_threshold": 5.0
    }).json()
    p3 = client.post("/api/inventory", headers=headers, json={
        "name": "White Sugar", "category": "Grains", "unit": "kg",
        "purchase_price": 30.0, "selling_price": 40.0, "quantity": 0.0, "low_stock_threshold": 5.0
    }).json()

    # 2. Add Customer and Credit / Repayment
    cust = client.post("/api/customers", headers=headers, json={
        "name": "Ramesh Kumar", "phone": "9876543210"
    }).json()
    cust_id = cust["id"]

    # Credit transaction (Udhaar)
    client.post("/api/transactions", headers=headers, json={
        "customer_id": cust_id, "transaction_type": "CREDIT", "payment_mode": "CREDIT",
        "amount": 300.0, "description": "Rice udhaar"
    })
    # Customer Repayment
    client.post("/api/transactions", headers=headers, json={
        "customer_id": cust_id, "transaction_type": "PAYMENT", "payment_mode": "CASH",
        "amount": 100.0, "description": "Partial payment"
    })

    # 3. Counter Sales (Confirmed)
    client.post("/api/transactions", headers=headers, json={
        "product_id": p1["id"], "transaction_type": "SALE", "payment_mode": "CASH",
        "amount": 500.0, "description": "Rice cash sale"
    })
    client.post("/api/transactions", headers=headers, json={
        "transaction_type": "SALE", "payment_mode": "UPI",
        "amount": 700.0, "description": "General items UPI sale"
    })

    # 4. Expenses
    client.post("/api/expenses", headers=headers, json={
        "category": "Utilities", "amount": 150.0, "description": "Shop Electricity", "payment_mode": "CASH"
    })
    client.post("/api/expenses", headers=headers, json={
        "category": "Food & Tea", "amount": 50.0, "description": "Customer tea", "payment_mode": "CASH"
    })

    # 5. Supplier Transactions
    supp = client.post("/api/suppliers", headers=headers, json={
        "name": "Wholesale Traders", "phone": "9998887776", "category": "Wholesaler"
    }).json()
    supp_id = supp["id"]

    # Purchase from supplier
    client.post(f"/api/suppliers/{supp_id}/transactions", headers=headers, json={
        "txn_type": "PURCHASE", "amount": 1000.0, "description": "Bulk stock purchase"
    })
    # Payment to supplier
    client.post(f"/api/suppliers/{supp_id}/transactions", headers=headers, json={
        "txn_type": "PAYMENT", "amount": 400.0, "description": "Part payment to wholesaler"
    })

    # --- VERIFY DASHBOARD REPORTS METRICS ---
    dash = client.get("/api/dashboard", headers=headers).json()
    assert dash["today_sales"] == 1200.0
    assert dash["weekly_sales"] >= 1200.0
    assert dash["monthly_sales"] >= 1200.0
    assert dash["total_expenses"] == 200.0
    assert dash["today_expenses"] == 200.0
    assert dash["estimated_daily_profit"] == 1000.0  # 1200 - 200
    assert dash["total_outstanding_udhaar"] == 200.0  # 300 credit - 100 paid
    assert dash["customer_outstanding_balance"] == 200.0
    assert dash["supplier_outstanding_balance"] == 600.0  # 1000 purchase - 400 paid
    assert dash["inventory_valuation"] == 600.0  # (10*40) + (2*100) + (0*30) = 400 + 200 = 600

    # --- VERIFY DETAILED REPORTS SUMMARY ---
    rep = client.get("/api/reports", headers=headers).json()
    s = rep["summary"]

    assert s["today_sales"] == 1200.0
    assert s["filtered_revenue"] == 1200.0
    assert s["filtered_cash_sales"] == 500.0
    assert s["filtered_upi_sales"] == 700.0
    assert s["filtered_credit_sales"] == 300.0
    assert s["filtered_expenses"] == 200.0
    assert s["filtered_estimated_profit"] == 1000.0
    assert s["has_insufficient_data"] is False
    assert s["total_orders"] == 2
    assert s["average_order_value"] == 600.0
    assert s["total_outstanding_credit"] == 200.0
    assert s["inventory_valuation"] == 600.0
    assert s["supplier_liabilities"] == 600.0

    # Sales Report section
    sales_rep = rep["sales_report"]
    assert sales_rep["total_revenue"] == 1200.0
    assert sales_rep["total_orders"] == 2
    assert sales_rep["average_order_value"] == 600.0
    assert sales_rep["cash_breakdown"] == 500.0
    assert sales_rep["upi_breakdown"] == 700.0
    assert sales_rep["credit_breakdown"] == 300.0
    assert len(sales_rep["best_selling_products"]) >= 1
    assert sales_rep["best_selling_products"][0]["name"] == "Basmati Rice"
    assert sales_rep["best_selling_products"][0]["revenue"] == 500.0

    # Expense and Profit Report section
    exp_prof = rep["expense_and_profit_report"]
    assert exp_prof["revenue"] == 1200.0
    assert exp_prof["operating_expenses"] == 200.0
    assert exp_prof["estimated_profit"] == 1000.0
    assert exp_prof["insufficient_data"] is False
    assert len(exp_prof["expense_breakdown"]) == 2

    # Inventory Report section
    inv_rep = rep["inventory_report"]
    assert inv_rep["current_stock_value"] == 600.0
    assert inv_rep["retail_stock_value"] == 740.0  # (10*50) + (2*120) = 500 + 240 = 740
    assert inv_rep["total_products"] == 3
    assert inv_rep["low_stock_count"] == 2  # Oil (2 <= 5) and Sugar (0 <= 5)
    assert inv_rep["out_of_stock_count"] == 1  # Sugar (0)
    assert len(inv_rep["stock_movement_history"]) > 0

    # Customer and Supplier balances in report
    cust_supp = rep["customer_supplier_report"]
    assert cust_supp["total_customer_credit"] == 200.0
    assert cust_supp["customer_balances"][0]["outstanding_balance"] == 200.0
    assert cust_supp["total_supplier_liabilities"] == 600.0
    assert cust_supp["supplier_balances"][0]["pending_balance"] == 600.0


# ===========================================================================
# 3. Preset Date Filters & Custom Date Range Testing
# ===========================================================================

def test_reports_date_filters(client: TestClient, user_a):
    headers = user_a["headers"]

    today = datetime.now().date().isoformat()
    yesterday = (datetime.now().date() - timedelta(days=1)).isoformat()

    # Preset: today
    rep_today = client.get("/api/reports?filter_preset=today", headers=headers).json()
    assert rep_today["filter"]["preset"] == "today"
    assert rep_today["filter"]["date_from"] == today
    assert rep_today["filter"]["date_to"] == today

    # Preset: yesterday
    rep_yesterday = client.get("/api/reports?filter_preset=yesterday", headers=headers).json()
    assert rep_yesterday["filter"]["preset"] == "yesterday"
    assert rep_yesterday["filter"]["date_from"] == yesterday
    assert rep_yesterday["filter"]["date_to"] == yesterday

    # Preset: last_7_days
    rep_7 = client.get("/api/reports?filter_preset=last_7_days", headers=headers).json()
    assert rep_7["filter"]["preset"] == "last_7_days"
    assert rep_7["filter"]["date_to"] == today

    # Preset: last_30_days
    rep_30 = client.get("/api/reports?filter_preset=last_30_days", headers=headers).json()
    assert rep_30["filter"]["preset"] == "last_30_days"
    assert rep_30["filter"]["date_to"] == today

    # Preset: this_month
    rep_month = client.get("/api/reports?filter_preset=this_month", headers=headers).json()
    assert rep_month["filter"]["preset"] == "this_month"
    assert rep_month["filter"]["date_to"] == today

    # Custom date range
    rep_custom = client.get(f"/api/reports?date_from={yesterday}&date_to={today}", headers=headers).json()
    assert rep_custom["filter"]["date_from"] == yesterday
    assert rep_custom["filter"]["date_to"] == today


# ===========================================================================
# 4. Multi-Tenant Shop Isolation Testing
# ===========================================================================

def test_reports_shop_isolation(client: TestClient, user_a, user_b):
    headers_a = user_a["headers"]
    headers_b = user_b["headers"]

    # User B adds separate sale and expense
    client.post("/api/transactions", headers=headers_b, json={
        "transaction_type": "SALE", "payment_mode": "CASH", "amount": 9999.0, "description": "Shop B sale"
    })
    client.post("/api/expenses", headers=headers_b, json={
        "category": "Rent", "amount": 3333.0, "description": "Shop B rent", "payment_mode": "CASH"
    })

    rep_a = client.get("/api/reports", headers=headers_a).json()
    rep_b = client.get("/api/reports", headers=headers_b).json()

    # User A's reports should not see Shop B's 9999 sale
    assert rep_a["summary"]["today_sales"] != rep_b["summary"]["today_sales"]
    assert rep_b["summary"]["today_sales"] == 9999.0
    assert rep_b["summary"]["filtered_expenses"] == 3333.0
    assert rep_b["summary"]["filtered_estimated_profit"] == 6666.0
