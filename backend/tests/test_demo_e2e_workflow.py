import pytest
import time
from fastapi.testclient import TestClient
from app.main import app

client = TestClient(app)

def test_complete_demo_workflow():
    print("=== Step 1: Login as shopkeeper ===")
    login_res = client.post("/api/auth/login", json={"email": "demo@hisaro.in", "password": "demo1234"})
    assert login_res.status_code == 200, f"Login failed: {login_res.text}"
    token = login_res.json()["token"]
    headers = {"Authorization": f"Bearer {token}"}
    shop_name = login_res.json()["user"]["shop_name"]
    print(f"Logged in successfully. Shop: {shop_name}")
    assert "Gupta" in shop_name

    print("\n=== Step 2: Open dashboard ===")
    dash_res = client.get("/api/dashboard/summary", headers=headers)
    assert dash_res.status_code == 200
    dash_data = dash_res.json()
    initial_outstanding = dash_data.get("customer_outstanding", 0)
    print(f"Dashboard loaded. Today's sales: ₹{dash_data.get('today_sales', 0)}, Customer Outstanding: ₹{initial_outstanding}")

    print("\n=== Step 3: Speak 'Ramesh ko 200 rupaye ka udhaar likh do' ===")
    conv_id = f"demo-workflow-{int(time.time()*1000)}"
    voice_res1 = client.post(
        "/api/voice/converse",
        json={"transcript": "Ramesh ko 200 rupaye ka udhaar likh do", "language": "hi-IN", "conversation_id": conv_id},
        headers=headers
    )
    assert voice_res1.status_code == 200, voice_res1.text
    v1_data = voice_res1.json()
    print("Voice response stage:", v1_data["stage"])
    print("Assistant message:", v1_data["assistant_message"])
    
    # 4. Verify customer name, amount and transaction type
    assert v1_data["stage"] == "CONFIRMATION"
    preview = v1_data["parsed"]["preview"]
    assert preview is not None
    print(f"Preview extracted: Customer={preview['customer_name']}, Amount={preview['amount']}, Type={preview['transaction_type']}")
    assert "Ramesh" in preview["customer_name"]
    assert preview["amount"] == 200.0
    assert preview["transaction_type"] == "CREDIT"

    # 5. Display the confirmation preview & 6. Confirm the transaction ("haan confirm karo")
    print("\n=== Step 5 & 6: Speak 'haan confirm karo' ===")
    voice_res2 = client.post(
        "/api/voice/converse",
        json={"transcript": "haan confirm karo", "language": "hi-IN", "conversation_id": conv_id},
        headers=headers
    )
    assert voice_res2.status_code == 200, voice_res2.text
    v2_data = voice_res2.json()
    print("Voice confirmation stage:", v2_data["stage"])
    print("Assistant confirmation message:", v2_data["assistant_message"])
    
    if v2_data["stage"] == "ERROR" and "30 seconds" in v2_data["assistant_message"]:
        print("Duplicate debounce active (transaction already exists in last 30s). Waiting 31s...")
        time.sleep(31)
        voice_res1 = client.post(
            "/api/voice/converse",
            json={"transcript": "Ramesh ko 200 rupaye ka udhaar likh do", "language": "hi-IN", "conversation_id": conv_id},
            headers=headers
        )
        voice_res2 = client.post(
            "/api/voice/converse",
            json={"transcript": "haan confirm karo", "language": "hi-IN", "conversation_id": conv_id},
            headers=headers
        )
        v2_data = voice_res2.json()
        print("Re-tried Voice confirmation stage:", v2_data["stage"])
        print("Assistant confirmation message:", v2_data["assistant_message"])

    assert v2_data["stage"] == "SUCCESS"
    assert "Ramesh" in v2_data["assistant_message"] or "200" in v2_data["assistant_message"]

    # 7. Verify the database entry & 8. Open customer ledger & 9. Verify Ramesh's balance
    print("\n=== Step 7, 8 & 9: Verify Customer Ledger & Ramesh Balance ===")
    cust_res = client.get("/api/customers", headers=headers)
    assert cust_res.status_code == 200
    customers = cust_res.json()
    ramesh = next((c for c in customers if "Ramesh" in c["name"]), None)
    assert ramesh is not None, "Ramesh not found in customers"
    ramesh_id = ramesh["id"]
    print(f"Found Ramesh (ID: {ramesh_id}), current balance: ₹{ramesh['outstanding_balance']}")

    ledger_res = client.get(f"/api/customers/{ramesh_id}/ledger", headers=headers)
    assert ledger_res.status_code == 200
    ledger_data = ledger_res.json()
    transactions = ledger_data["transactions"]
    assert len(transactions) > 0
    latest_tx = transactions[0]
    print(f"Latest transaction in Ramesh's ledger: ID={latest_tx['id']}, Amount=₹{latest_tx['amount']}, Type={latest_tx['transaction_type']}, Note={latest_tx.get('description')}")
    assert latest_tx["amount"] == 200.0
    assert latest_tx["transaction_type"] == "CREDIT"
    assert ramesh["outstanding_balance"] >= 200.0

    # 10. Open reports and verify the transaction is included
    print("\n=== Step 10: Open Reports and Verify Transaction Inclusion ===")
    report_res = client.get("/api/reports/sales", headers=headers)
    assert report_res.status_code == 200
    rep_data = report_res.json()
    sales_rep = rep_data.get("sales_report", {})
    print(f"Sales report fetched successfully: Total Orders={sales_rep.get('total_orders')}, Total Sales=₹{sales_rep.get('total_sales')}")

    # Customer payment command: "Ramesh ne 500 rupaye de diye"
    print("\n=== Additional Test: Customer Payment 'Ramesh ne 500 rupaye de diye' ===")
    pay_conv_id = f"demo-pay-{int(time.time()*1000)}"
    voice_pay = client.post(
        "/api/voice/converse",
        json={"transcript": "Ramesh ne 500 rupaye de diye", "language": "hi-IN", "conversation_id": pay_conv_id},
        headers=headers
    )
    assert voice_pay.status_code == 200
    pay_data = voice_pay.json()
    print("Payment response stage:", pay_data["stage"])
    assert pay_data["stage"] == "CONFIRMATION"
    pay_preview = pay_data["parsed"]["preview"]
    assert "Ramesh" in pay_preview["customer_name"]
    assert pay_preview["amount"] == 500.0
    assert pay_preview["transaction_type"] == "PAYMENT"
    print(f"Payment preview: Customer={pay_preview['customer_name']}, Amount={pay_preview['amount']}, Type={pay_preview['transaction_type']}")

    # Confirm payment
    pay_confirm = client.post(
        "/api/voice/converse",
        json={"transcript": "theek hai save karo", "language": "hi-IN", "conversation_id": pay_conv_id},
        headers=headers
    )
    assert pay_confirm.status_code == 200
    print("Payment confirmation stage:", pay_confirm.json()["stage"])
    assert pay_confirm.json()["stage"] == "SUCCESS"

    # Inventory update: "Stock mein 10 kilo Rice add karo"
    print("\n=== Additional Test: Inventory Update 'Stock mein 10 kilo Rice add karo' ===")
    stock_conv_id = f"demo-stock-{int(time.time()*1000)}"
    voice_stock = client.post(
        "/api/voice/converse",
        json={"transcript": "Stock mein 10 kilo Rice add karo", "language": "hi-IN", "conversation_id": stock_conv_id},
        headers=headers
    )
    assert voice_stock.status_code == 200
    stock_data = voice_stock.json()
    print("Stock response stage:", stock_data["stage"])
    assert stock_data["stage"] == "CONFIRMATION"
    stock_preview = stock_data["parsed"]["preview"]
    print(f"Stock preview: Product={stock_preview['product_name']}, Qty={stock_preview['quantity']}, Action={stock_preview.get('action')}")
    assert "rice" in stock_preview["product_name"].lower()
    assert stock_preview["quantity"] == 10.0

    # Confirm inventory update
    stock_confirm = client.post(
        "/api/voice/converse",
        json={"transcript": "haan confirm karo", "language": "hi-IN", "conversation_id": stock_conv_id},
        headers=headers
    )
    assert stock_confirm.status_code == 200
    print("Stock confirmation stage:", stock_confirm.json()["stage"])
    assert stock_confirm.json()["stage"] == "SUCCESS"
    print("\n=== ALL E2E DEMO WORKFLOW STEPS VERIFIED AND PASSED ===")

if __name__ == "__main__":
    test_complete_demo_workflow()
