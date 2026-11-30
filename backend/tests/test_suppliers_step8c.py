"""Automated tests for Step 8C: Supplier Management, Purchases, Inventory, Voice, and Isolation."""

from __future__ import annotations

from pathlib import Path
import pytest
from fastapi.testclient import TestClient

from app.database import init_db
from app.main import app


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> TestClient:
    db_file = tmp_path / "test_supplier_step8c.db"
    monkeypatch.setenv("HISARO_DB_PATH", str(db_file))
    init_db(db_file)
    with TestClient(app) as test_client:
        yield test_client


def test_supplier_crud_and_deactivation(client: TestClient) -> None:
    # 1. Create supplier
    res = client.post(
        "/api/suppliers",
        json={
            "name": "Gupta Whole Foods",
            "phone": "9876500001",
            "address": "Gali No 4, Grain Market",
            "category": "Grains & Spices",
        },
    )
    assert res.status_code == 201
    sup = res.json()
    assert sup["name"] == "Gupta Whole Foods"
    assert sup["phone"] == "9876500001"
    assert sup["pending_balance"] == 0.0
    assert sup["total_purchases"] == 0.0
    assert sup["total_paid"] == 0.0

    # 2. Duplicate supplier prevention
    dup = client.post(
        "/api/suppliers",
        json={"name": "gupta whole foods", "phone": "9876500002"},
    )
    assert dup.status_code == 409

    # 3. Update supplier
    upd = client.put(
        f"/api/suppliers/{sup['id']}",
        json={"phone": "9876599999", "category": "Wholesale Grains"},
    )
    assert upd.status_code == 200
    assert upd.json()["phone"] == "9876599999"
    assert upd.json()["category"] == "Wholesale Grains"

    # 4. Search suppliers
    listed = client.get("/api/suppliers?search=Gupta").json()
    assert len(listed) == 1
    assert listed[0]["id"] == sup["id"]

    # 5. Safe deletion without transactions
    del_res = client.delete(f"/api/suppliers/{sup['id']}")
    assert del_res.status_code == 200
    assert client.get("/api/suppliers").json() == []


def test_purchase_inventory_integration_and_partial_payments(client: TestClient) -> None:
    # Create supplier
    sup = client.post(
        "/api/suppliers",
        json={"name": "Kisan Agri Traders", "phone": "9811122233", "category": "Produce"},
    ).json()

    # Create product in inventory
    prod = client.post(
        "/api/inventory",
        json={
            "name": "Basmati Rice 25kg",
            "quantity": 10.0,
            "unit": "bag",
            "purchase_price": 1200.0,
            "selling_price": 1500.0,
        },
    ).json()
    assert prod["quantity"] == 10.0

    # 1. Record purchase record with inventory link
    pur_res = client.post(
        f"/api/suppliers/{sup['id']}/transactions",
        json={
            "txn_type": "PURCHASE",
            "amount": 24000.0,
            "description": "20 bags Basmati Rice",
            "product_id": prod["id"],
            "quantity": 20.0,
            "idempotency_key": "pur-inv-001",
        },
    )
    assert pur_res.status_code == 201

    # Verify inventory was updated automatically
    updated_prod = client.get(f"/api/inventory").json()
    matched_prod = next(p for p in updated_prod if p["id"] == prod["id"])
    assert matched_prod["quantity"] == 30.0  # 10 + 20

    # Verify stock movements recorded
    movements = client.get(f"/api/inventory/movements?product_id={prod['id']}").json()
    assert any(m["movement_type"] == "ADD" and m["delta_quantity"] == 20.0 for m in movements)

    # 2. Duplicate purchase prevention (idempotency key)
    pur_dup = client.post(
        f"/api/suppliers/{sup['id']}/transactions",
        json={
            "txn_type": "PURCHASE",
            "amount": 24000.0,
            "idempotency_key": "pur-inv-001",
        },
    )
    assert pur_dup.status_code == 409

    # 3. Partial payments tracking
    # Payment 1: ₹10,000
    pay1 = client.post(
        f"/api/suppliers/{sup['id']}/transactions",
        json={"txn_type": "PAYMENT", "amount": 10000.0, "description": "Bank NEFT part 1"},
    )
    assert pay1.status_code == 201

    sup_ledger1 = client.get(f"/api/suppliers/{sup['id']}").json()
    assert sup_ledger1["supplier"]["total_purchases"] == 24000.0
    assert sup_ledger1["supplier"]["total_paid"] == 10000.0
    assert sup_ledger1["supplier"]["pending_balance"] == 14000.0

    # Payment 2: ₹14,000 (clear balance)
    pay2 = client.post(
        f"/api/suppliers/{sup['id']}/transactions",
        json={"txn_type": "PAYMENT", "amount": 14000.0, "description": "UPI part 2"},
    )
    assert pay2.status_code == 201

    sup_ledger2 = client.get(f"/api/suppliers/{sup['id']}").json()
    assert sup_ledger2["supplier"]["pending_balance"] == 0.0
    assert len(sup_ledger2["transactions"]) == 3

    # Safe delete prevention when transactions exist
    del_block = client.delete(f"/api/suppliers/{sup['id']}")
    assert del_block.status_code == 409
    assert "transaction" in del_block.json()["detail"]["message"].lower()

    # Force delete removes supplier and transactions
    force_del = client.delete(f"/api/suppliers/{sup['id']}?force=true")
    assert force_del.status_code == 200
    assert force_del.json()["removed_transactions"] == 3


def test_supplier_voice_flow_and_confirmation(client: TestClient) -> None:
    # 1. Setup supplier
    sup = client.post(
        "/api/suppliers",
        json={"name": "Sharma Wholesale", "phone": "9911223344", "category": "Oils & Ghee"},
    ).json()

    # 2. Voice Query - Supplier balance
    query_res = client.post(
        "/api/voice/parse",
        json={"transcript": "Sharma Wholesale ka balance kitna hai?", "language": "hi-IN"},
    )
    assert query_res.status_code == 200
    q = query_res.json()
    assert q["status"] == "query_result"
    assert q["query_result"]["query_type"] == "SUPPLIER_BALANCE"
    assert "Sharma Wholesale" in q["query_result"]["answer_text"]

    # 3. Voice Purchase preview & confirmation
    pur_parse = client.post(
        "/api/voice/parse",
        json={"transcript": "Sharma Wholesale se 5000 rupaye ka purchase bill aaya.", "language": "hi-IN"},
    ).json()
    assert pur_parse["status"] == "preview"
    assert pur_parse["preview"]["action_type"] == "SUPPLIER_PURCHASE"
    assert pur_parse["preview"]["amount"] == 5000.0
    assert pur_parse["preview"]["supplier_id"] == sup["id"]

    # Voice Confirm purchase via /api/voice/convert
    conv_confirm = client.post(
        "/api/voice/convert",
        json={
            "transcript": "Haan confirm karo",
            "language": "hi-IN",
            "conversation_id": "test-sup-conv-1",
            "pending_preview": pur_parse["preview"],
        },
    ).json()
    assert conv_confirm["stage"] in ("COMPLETED", "SUCCESS")
    assert "saved" in conv_confirm["assistant_message"].lower() or "save" in conv_confirm["assistant_message"].lower()

    # Verify supplier ledger reflects purchase
    sup_ledger = client.get(f"/api/suppliers/{sup['id']}").json()
    assert sup_ledger["supplier"]["pending_balance"] == 5000.0

    # 4. Voice Payment preview & cancellation
    pay_parse = client.post(
        "/api/voice/parse",
        json={"transcript": "Sharma Wholesale ko 2000 rupaye payment kiya.", "language": "hi-IN"},
    ).json()
    assert pay_parse["status"] == "preview"
    assert pay_parse["preview"]["action_type"] == "SUPPLIER_PAYMENT"

    # Cancel payment
    conv_cancel = client.post(
        "/api/voice/convert",
        json={
            "transcript": "Nahi cancel karo",
            "language": "hi-IN",
            "conversation_id": "test-sup-conv-2",
            "pending_preview": pay_parse["preview"],
        },
    ).json()
    assert conv_cancel["stage"] == "CANCELLED"

    # Confirm balance is unchanged (still 5000)
    sup_ledger_after = client.get(f"/api/suppliers/{sup['id']}").json()
    assert sup_ledger_after["supplier"]["pending_balance"] == 5000.0

    # Total suppliers query
    tot_query = client.post(
        "/api/voice/parse",
        json={"transcript": "Suppliers ka total pending balance kitna hai?", "language": "hi-IN"},
    ).json()
    assert tot_query["status"] == "query_result"
    assert tot_query["query_result"]["query_type"] == "SUPPLIER_OUTSTANDING"
    assert tot_query["query_result"]["data"]["total_pending_balance"] == 5000.0


def test_supplier_shop_isolation(client: TestClient) -> None:
    # Shopkeeper 1
    u1 = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Shopkeeper One",
            "phone": "9000000001",
            "email": "shop1@hisaro.test",
            "password": "password123",
            "shop_name": "Shop One",
        },
    ).json()
    h1 = {"Authorization": f"Bearer {u1['token']}"}

    # Shopkeeper 2
    u2 = client.post(
        "/api/auth/signup",
        json={
            "full_name": "Shopkeeper Two",
            "phone": "9000000002",
            "email": "shop2@hisaro.test",
            "password": "password123",
            "shop_name": "Shop Two",
        },
    ).json()
    h2 = {"Authorization": f"Bearer {u2['token']}"}

    # Shop 1 creates supplier
    sup1 = client.post(
        "/api/suppliers",
        headers=h1,
        json={"name": "Unique Supplier A", "phone": "9111111111"},
    ).json()

    # Shop 2 creates same supplier name (should succeed because shops are isolated)
    sup2 = client.post(
        "/api/suppliers",
        headers=h2,
        json={"name": "Unique Supplier A", "phone": "9222222222"},
    ).json()
    assert sup1["id"] != sup2["id"]

    # Shop 1 purchase
    client.post(
        f"/api/suppliers/{sup1['id']}/transactions",
        headers=h1,
        json={"txn_type": "PURCHASE", "amount": 8000.0},
    )

    # Verify Shop 2 sees 0 balance for their supplier
    s2_ledger = client.get(f"/api/suppliers/{sup2['id']}", headers=h2).json()
    assert s2_ledger["supplier"]["pending_balance"] == 0.0

    # Cross-tenant access blocked
    s1_by_s2 = client.get(f"/api/suppliers/{sup1['id']}", headers=h2)
    assert s1_by_s2.status_code == 404
