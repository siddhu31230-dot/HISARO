"""Authentication, onboarding, session resolution, and realistic demo seeding."""

from __future__ import annotations

import os
import secrets
import uuid
from datetime import timedelta
from pathlib import Path

from fastapi import Header, HTTPException, status

from app.database import (
    ensure_default_settings,
    get_connection,
    get_readonly_connection,
    hash_password,
    now_ist,
    verify_password,
)
from app.schemas import (
    AuthResponse,
    EmailLoginRequest,
    ForgotPasswordRequest,
    OnboardingRequest,
    OtpDemoLoginRequest,
    SignupRequest,
    UserProfile,
)


def get_auth_status() -> dict:
    """Return non-secret auth & database capability status."""
    supabase_url = bool(os.environ.get("SUPABASE_URL", "").strip())
    supabase_anon = bool(os.environ.get("SUPABASE_ANON_KEY", "").strip())
    supabase_ready = supabase_url and supabase_anon
    google_ready = supabase_ready and (
        os.environ.get("SUPABASE_GOOGLE_ENABLED", "").strip().lower() == "true"
        or bool(os.environ.get("GOOGLE_CLIENT_ID", "").strip())
    )
    sms_ready = supabase_ready and (
        os.environ.get("SUPABASE_SMS_ENABLED", "").strip().lower() == "true"
    )
    return {
        "supabase_configured": supabase_ready,
        "google_oauth_configured": google_ready,
        "sms_otp_configured": sms_ready,
        "mode": "supabase" if supabase_ready else "local_sqlite",
    }


def _row_to_user_profile(row) -> UserProfile:
    keys = row.keys()
    return UserProfile(
        id=int(row["id"]),
        full_name=str(row["full_name"]),
        phone=str(row["phone"] or ""),
        email=str(row["email"] or ""),
        shop_name=str(row["shop_name"]),
        shop_address=str(row["shop_address"] or ""),
        business_category=str(row["business_category"] or "Kirana & General Store"),
        gstin=str(row["gstin"] or "") if "gstin" in keys else "",
        preferred_language=str(row["preferred_language"] or "en-IN"),
        hinglish_enabled=bool(row["hinglish_enabled"]) if "hinglish_enabled" in keys else True,
        opening_cash_balance=round(int(row["opening_cash_paise"] or 0) / 100.0, 2),
        onboarding_completed=bool(row["onboarding_completed"]),
        auth_provider=str(row["auth_provider"] or "email"),
    )


def get_current_user_id(authorization: str | None = Header(default=None)) -> int:
    """Resolve authenticated user ID from Bearer token; enforces token validity and expiration."""
    if not authorization:
        # Enforce authentication if in strict mode or production
        is_strict = os.environ.get("HISARO_STRICT_AUTH", "").lower() in ("true", "1", "yes")
        is_prod = os.environ.get("HISARO_ENV", "").lower() == "production"
        if is_strict or is_prod:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={"message": "Authentication required. Missing Bearer token.", "code": "UNAUTHORIZED"},
            )
        return 1

    parts = authorization.split(" ", 1)
    if len(parts) != 2 or parts[0].lower() != "bearer":
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"message": "Invalid authorization header format.", "code": "UNAUTHORIZED"},
        )
    token = parts[1].strip()
    if not token:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"message": "Missing session token.", "code": "UNAUTHORIZED"},
        )

    with get_readonly_connection() as conn:
        row = conn.execute(
            "SELECT user_id, expires_at FROM sessions WHERE token = ?",
            (token,),
        ).fetchone()
    if row is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"message": "Session expired or invalid. Please log in again.", "code": "UNAUTHORIZED"},
        )

    expires_at = str(row["expires_at"] or "")
    if expires_at and expires_at < now_ist().isoformat():
        # Clean up expired token
        try:
            with get_connection() as conn_w:
                conn_w.execute("DELETE FROM sessions WHERE token = ?", (token,))
        except Exception:
            pass
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={"message": "Session has expired. Please log in again.", "code": "SESSION_EXPIRED"},
        )

    return int(row["user_id"])


def _issue_session(conn, user_id: int) -> str:
    token = secrets.token_urlsafe(32)
    now = now_ist()
    timeout_hours = int(os.environ.get("HISARO_SESSION_TIMEOUT_HOURS", "24"))
    expires_at = (now + timedelta(hours=timeout_hours)).isoformat()
    conn.execute(
        "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
        (token, user_id, now.isoformat(), expires_at),
    )
    return token


def seed_demo_data_if_empty(conn, user_id: int = 1) -> None:
    """Populate realistic kirana sample data for demo account if empty."""
    has_customers = conn.execute(
        "SELECT 1 FROM customers WHERE user_id = ? LIMIT 1", (user_id,)
    ).fetchone()
    has_products = conn.execute(
        "SELECT 1 FROM products WHERE user_id = ? LIMIT 1", (user_id,)
    ).fetchone()
    has_txns = conn.execute(
        "SELECT 1 FROM transactions WHERE user_id = ? LIMIT 1", (user_id,)
    ).fetchone()

    if has_customers or has_products or has_txns:
        return

    now = now_ist()
    ts = now.isoformat()
    today = now.strftime("%Y-%m-%d")
    yesterday = (now - timedelta(days=1)).strftime("%Y-%m-%d")
    two_days_ago = (now - timedelta(days=2)).strftime("%Y-%m-%d")
    four_days_ago = (now - timedelta(days=4)).strftime("%Y-%m-%d")
    last_month = (now - timedelta(days=32)).strftime("%Y-%m-%d")

    # 1. Sample Customers (Ramesh starts settled at ₹0 so "+200 udhaar" yields exact ₹200 demo!)
    customers_seed = [
        ("Ramesh", "ramesh", "9876543210", "Regular daily customer"),
        ("Suresh", "suresh", "9820112233", "Monthly grocery account"),
        ("Priya", "priya", "9811223344", "Dairy & ration buyer"),
        ("Amit", "amit", "9900112244", "Near bus stand"),
    ]
    cust_ids: dict[str, int] = {}
    for name, norm, phone, notes in customers_seed:
        cur = conn.execute(
            """
            INSERT INTO customers (user_id, name, name_normalized, phone, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, name, norm, phone, notes, ts, ts),
        )
        cust_ids[name] = int(cur.lastrowid)

    # 2. Sample Inventory Products (including Low Stock & Out of Stock alerts)
    products_seed = [
        ("Chawal (Basmati Rice)", "chawal (basmati rice)", "Rice", "kg", 6200, 7800, 25.0, 10.0),
        ("Wheat (Atta)", "wheat (atta)", "Groceries", "kg", 3600, 4400, 15.0, 8.0),
        ("Sugar (Cheeni)", "sugar (cheeni)", "Groceries", "kg", 4000, 4600, 8.0, 10.0),
        ("Toor Dal", "toor dal", "Pulses", "kg", 11800, 14500, 4.0, 8.0),
        ("Amul Taaza Milk", "amul taaza milk", "Dairy", "L", 5000, 5600, 0.0, 12.0),
        ("Fortune Sunlite Oil", "fortune sunlite oil", "Groceries", "L", 13200, 15500, 12.0, 6.0),
        ("Parle-G Family Pack", "parle-g family pack", "Beverages", "pack", 2200, 2800, 34.0, 10.0),
        ("Surf Excel 1kg", "surf excel 1kg", "Household", "pack", 11500, 13800, 3.0, 5.0),
    ]
    prod_ids: dict[str, int] = {}
    for name, norm, cat, unit, buy_p, sell_p, qty, thresh in products_seed:
        cur = conn.execute(
            """
            INSERT INTO products (
                user_id, name, name_normalized, category, unit,
                purchase_price_paise, selling_price_paise, quantity,
                low_stock_threshold, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, name, norm, cat, unit, buy_p, sell_p, qty, thresh, ts, ts),
        )
        pid = int(cur.lastrowid)
        prod_ids[name] = pid
        if qty > 0:
            conn.execute(
                """
                INSERT INTO stock_movements (
                    id, user_id, product_id, delta_quantity, previous_quantity,
                    new_quantity, movement_type, reason, source, created_at
                )
                VALUES (?, ?, ?, ?, 0, ?, 'INITIAL', 'Opening demo stock', 'MANUAL', ?)
                """,
                (f"STK-{uuid.uuid4().hex[:8].upper()}", user_id, pid, qty, qty, ts),
            )

    # 3. Sample Transactions (Sales, Credits, Payments)
    txns_seed = [
        (cust_ids["Ramesh"], None, "CREDIT", "CREDIT", 50000, "Previous week groceries", "MANUAL", four_days_ago, (now - timedelta(days=4)).isoformat()),
        (cust_ids["Ramesh"], None, "PAYMENT", "UPI", 50000, "Settled previous bill via UPI", "MANUAL", two_days_ago, (now - timedelta(days=2)).isoformat()),
        (cust_ids["Suresh"], None, "CREDIT", "CREDIT", 80000, "Rice & Dal monthly bag", "MANUAL", two_days_ago, (now - timedelta(days=2)).isoformat()),
        (cust_ids["Suresh"], None, "PAYMENT", "CASH", 30000, "Partial cash payment", "MANUAL", yesterday, (now - timedelta(days=1)).isoformat()),
        (cust_ids["Priya"], None, "CREDIT", "CREDIT", 45000, "Cooking oil & household items", "MANUAL", yesterday, (now - timedelta(days=1)).isoformat()),
        (cust_ids["Amit"], None, "CREDIT", "CREDIT", 65000, "Ration order", "MANUAL", two_days_ago, (now - timedelta(days=2)).isoformat()),
        (None, prod_ids["Chawal (Basmati Rice)"], "SALE", "CASH", 240000, "Morning counter cash sales", "MANUAL", today, (now - timedelta(hours=3)).isoformat()),
        (None, prod_ids["Fortune Sunlite Oil"], "SALE", "UPI", 185000, "Afternoon UPI sales", "MANUAL", today, (now - timedelta(hours=1)).isoformat()),
        (None, prod_ids["Toor Dal"], "SALE", "CASH", 310000, "Yesterday counter sales", "MANUAL", yesterday, (now - timedelta(days=1)).isoformat()),
        (None, prod_ids["Parle-G Family Pack"], "SALE", "UPI", 275000, "Two days ago UPI sales", "MANUAL", two_days_ago, (now - timedelta(days=2)).isoformat()),
        (None, None, "SALE", "CASH", 340000, "Weekly weekend rush sales", "MANUAL", four_days_ago, (now - timedelta(days=4)).isoformat()),
        (None, None, "SALE", "CASH", 4200000, "Last month total counter sales", "MANUAL", last_month, (now - timedelta(days=32)).isoformat()),
    ]
    for cid, pid, ttype, mode, amt, desc, src, bdate, c_at in txns_seed:
        conn.execute(
            """
            INSERT INTO transactions (
                id, user_id, customer_id, product_id, transaction_type, payment_mode,
                amount_paise, description, idempotency_key, source, business_date, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)
            """,
            (f"TXN-{uuid.uuid4().hex[:8].upper()}", user_id, cid, pid, ttype, mode, amt, desc, src, bdate, c_at),
        )

    # 4. Sample Expenses
    expenses_seed = [
        ("Electricity & Utilities", 65000, "Shop electricity bill", "UPI", today, (now - timedelta(hours=2)).isoformat()),
        ("Staff Salary", 40000, "Delivery helper daily wage", "CASH", today, (now - timedelta(hours=4)).isoformat()),
        ("Packaging", 22000, "Carry bags & paper wraps", "CASH", yesterday, (now - timedelta(days=1)).isoformat()),
        ("Transport", 48000, "Wholesale mandi auto fare", "CASH", two_days_ago, (now - timedelta(days=2)).isoformat()),
    ]
    for cat, amt, desc, mode, bdate, c_at in expenses_seed:
        conn.execute(
            """
            INSERT INTO expenses (id, user_id, category, amount_paise, description, payment_mode, source, business_date, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'MANUAL', ?, ?)
            """,
            (f"EXP-{uuid.uuid4().hex[:8].upper()}", user_id, cat, amt, desc, mode, bdate, c_at),
        )

    # 5. Sample Suppliers & Bills
    sup1_cur = conn.execute(
        """
        INSERT INTO suppliers (user_id, name, name_normalized, phone, address, category, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (user_id, "Sri Balaji Agro Mills", "sri balaji agro mills", "9848011223", "APMC Yard, Block C", "Rice & Pulses", ts, ts),
    )
    sup1_id = int(sup1_cur.lastrowid)
    sup2_cur = conn.execute(
        """
        INSERT INTO suppliers (user_id, name, name_normalized, phone, address, category, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (user_id, "Metro Wholesale Traders", "metro wholesale traders", "9820998877", "Market Road", "FMCG & Beverages", ts, ts),
    )
    sup2_id = int(sup2_cur.lastrowid)

    sup_txns = [
        (sup1_id, "PURCHASE", 950000, "100kg Basmati & 50kg Toor Dal", four_days_ago),
        (sup1_id, "PAYMENT", 600000, "NEFT partial payment", two_days_ago),
        (sup2_id, "PURCHASE", 420000, "Oil cartons & Surf Excel", yesterday),
        (sup2_id, "PAYMENT", 200000, "UPI advance paid", yesterday),
    ]
    for sid, stype, amt, desc, bdate in sup_txns:
        conn.execute(
            """
            INSERT INTO supplier_transactions (id, user_id, supplier_id, txn_type, amount_paise, description, business_date, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (f"SUP-{uuid.uuid4().hex[:8].upper()}", user_id, sid, stype, amt, desc, bdate, ts),
        )


def signup_user(payload: SignupRequest, db_path: Path | None = None) -> AuthResponse:
    """Register a new shopkeeper account in SQLite."""
    ts = now_ist().isoformat()
    with get_connection(db_path) as conn:
        existing_email = conn.execute(
            "SELECT id FROM users WHERE LOWER(email) = ?", (payload.email,)
        ).fetchone()
        if existing_email is not None:
            raise ValueError("An account with this email address already exists.")
        if payload.phone.strip():
            existing_phone = conn.execute(
                "SELECT id FROM users WHERE phone = ?", (payload.phone.strip(),)
            ).fetchone()
            if existing_phone is not None:
                raise ValueError("An account with this phone number already exists.")

        cur = conn.execute(
            """
            INSERT INTO users (
                full_name, phone, email, password_hash,
                shop_name, shop_address, business_category,
                preferred_language, opening_cash_paise, onboarding_completed,
                auth_provider, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'email', ?, ?)
            """,
            (
                payload.full_name,
                payload.phone,
                payload.email,
                hash_password(payload.password),
                payload.shop_name,
                payload.shop_address,
                payload.business_category,
                payload.preferred_language,
                ts,
                ts,
            ),
        )
        user_id = int(cur.lastrowid)
        ensure_default_settings(
            conn, user_id, shop_name=payload.shop_name, language=payload.preferred_language
        )
        token = _issue_session(conn, user_id)
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    assert row is not None
    return AuthResponse(token=token, user=_row_to_user_profile(row), is_demo=False)


def login_with_email(payload: EmailLoginRequest, db_path: Path | None = None) -> AuthResponse:
    """Authenticate an existing shopkeeper by email and password."""
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM users WHERE LOWER(email) = ?", (payload.email,)
        ).fetchone()
        if row is None or not verify_password(payload.password, str(row["password_hash"])):
            raise PermissionError("Invalid email or password.")
        user_id = int(row["id"])
        if user_id == 1:
            seed_demo_data_if_empty(conn, user_id=1)
        token = _issue_session(conn, user_id)
    return AuthResponse(token=token, user=_row_to_user_profile(row), is_demo=(user_id == 1))


def login_demo(db_path: Path | None = None) -> AuthResponse:
    """One-click demo login with seeded Indian kirana sample store."""
    with get_connection(db_path) as conn:
        seed_demo_data_if_empty(conn, user_id=1)
        row = conn.execute("SELECT * FROM users WHERE id = 1").fetchone()
        assert row is not None
        token = _issue_session(conn, 1)
    return AuthResponse(
        token=token,
        user=_row_to_user_profile(row),
        is_demo=True,
        notice="Signed in to Demo Kirana Store (local SQLite persistence active).",
    )


def login_otp_demo(payload: OtpDemoLoginRequest, db_path: Path | None = None) -> AuthResponse:
    """Demo OTP login (clearly simulated because no live SMS gateway is configured)."""
    if payload.otp.strip() != "123456":
        raise PermissionError("Invalid demo OTP. Enter 123456 to continue in Demo OTP mode.")

    ts = now_ist().isoformat()
    with get_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM users WHERE phone = ?", (payload.phone,)).fetchone()
        if row is None:
            cur = conn.execute(
                """
                INSERT INTO users (
                    full_name, phone, email, password_hash,
                    shop_name, shop_address, business_category,
                    preferred_language, opening_cash_paise, onboarding_completed,
                    auth_provider, created_at, updated_at
                )
                VALUES (?, ?, ?, '', ?, '', 'Kirana & General Store', 'en-IN', 0, 0, 'otp_demo', ?, ?)
                """,
                (
                    "Kirana Shopkeeper",
                    payload.phone,
                    f"{payload.phone}@otp.demo.hisaro.in",
                    "My Kirana Store",
                    ts,
                    ts,
                ),
            )
            uid = int(cur.lastrowid)
            ensure_default_settings(conn, uid)
            row = conn.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
        else:
            uid = int(row["id"])
            if uid == 1:
                seed_demo_data_if_empty(conn, user_id=1)
        token = _issue_session(conn, int(row["id"]))
    assert row is not None
    return AuthResponse(
        token=token,
        user=_row_to_user_profile(row),
        is_demo=True,
        notice="Demo OTP mode: simulated local verification (no external SMS service connected).",
    )


def login_google_demo(db_path: Path | None = None) -> AuthResponse:
    """Demo Google login (connects to local demo profile when OAuth/Supabase is not configured)."""
    with get_connection(db_path) as conn:
        seed_demo_data_if_empty(conn, user_id=1)
        row = conn.execute("SELECT * FROM users WHERE id = 1").fetchone()
        assert row is not None
        token = _issue_session(conn, 1)
    return AuthResponse(
        token=token,
        user=_row_to_user_profile(row),
        is_demo=True,
        notice="Demo Google Sign-In: using local demo store (configure Supabase/Google OAuth for live SSO).",
    )


def reset_password_demo(payload: ForgotPasswordRequest, db_path: Path | None = None) -> dict:
    """Update user password in local SQLite (demo reset without email dispatch)."""
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT id FROM users WHERE LOWER(email) = ?", (payload.email,)
        ).fetchone()
        if row is None:
            raise LookupError("No account found with that email address.")
        conn.execute(
            "UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?",
            (hash_password(payload.new_password), now_ist().isoformat(), int(row["id"])),
        )
    return {"reset": True, "message": "Password updated successfully. You can now sign in."}


def complete_onboarding(
    user_id: int,
    payload: OnboardingRequest,
    db_path: Path | None = None,
) -> UserProfile:
    """Save onboarding details (owner, shop info, GSTIN, language, Hinglish, opening balance)."""
    ts = now_ist().isoformat()
    with get_connection(db_path) as conn:
        current = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        if current is None:
            raise LookupError("User not found.")

        owner_name = payload.owner_name or str(current["full_name"])
        phone = payload.phone if payload.phone is not None else str(current["phone"] or "")
        shop_name = payload.shop_name or str(current["shop_name"])
        shop_address = payload.shop_address if payload.shop_address is not None else str(current["shop_address"])
        business_category = payload.business_category or str(current["business_category"])
        gstin = payload.gstin if payload.gstin is not None else str(current["gstin"] or "")
        preferred_language = payload.preferred_language or str(current["preferred_language"])
        hinglish_enabled = (
            payload.hinglish_enabled
            if payload.hinglish_enabled is not None
            else bool(current["hinglish_enabled"])
        )
        opening_cash_paise = (
            int(round(payload.opening_cash_balance * 100))
            if payload.opening_cash_balance is not None
            else int(current["opening_cash_paise"] or 0)
        )

        # Prevent duplicate shop profile with same shop name & phone across users
        if shop_name.strip() and phone.strip():
            dup_shop = conn.execute(
                "SELECT id FROM users WHERE LOWER(shop_name) = LOWER(?) AND phone = ? AND id != ?",
                (shop_name.strip(), phone.strip(), user_id),
            ).fetchone()
            if dup_shop is not None:
                raise ValueError("A shop profile with this shop name and phone number already exists.")

        conn.execute(
            """
            UPDATE users
            SET full_name = ?, phone = ?, shop_name = ?, shop_address = ?, business_category = ?,
                gstin = ?, preferred_language = ?, hinglish_enabled = ?, opening_cash_paise = ?,
                onboarding_completed = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                owner_name,
                phone,
                shop_name,
                shop_address,
                business_category,
                gstin,
                preferred_language,
                1 if hinglish_enabled else 0,
                opening_cash_paise,
                1 if payload.completed else 0,
                ts,
                user_id,
            ),
        )

        # Sync settings
        for k, v in [
            ("shop_name", shop_name),
            ("speech_language", preferred_language),
            ("voice_language", preferred_language),
        ]:
            conn.execute(
                """
                INSERT INTO settings (user_id, key, value, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
                """,
                (user_id, k, v, ts),
            )

        if payload.first_customer_name and payload.first_customer_name.strip():
            cname = " ".join(payload.first_customer_name.split()).strip()
            cnorm = cname.lower()
            exists = conn.execute(
                "SELECT id FROM customers WHERE user_id = ? AND name_normalized = ?",
                (user_id, cnorm),
            ).fetchone()
            if exists is None:
                conn.execute(
                    """
                    INSERT INTO customers (user_id, name, name_normalized, phone, notes, created_at, updated_at)
                    VALUES (?, ?, ?, ?, 'Added during onboarding', ?, ?)
                    """,
                    (user_id, cname, cnorm, (payload.first_customer_phone or "").strip(), ts, ts),
                )

        updated = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    assert updated is not None
    return _row_to_user_profile(updated)


def get_user_profile(user_id: int, db_path: Path | None = None) -> UserProfile:
    with get_readonly_connection(db_path) as conn:
        row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    if row is None:
        raise LookupError("User not found.")
    return _row_to_user_profile(row)


def logout_session(authorization: str | None, db_path: Path | None = None) -> dict:
    if authorization and " " in authorization:
        token = authorization.split(" ", 1)[1].strip()
        if token:
            with get_connection(db_path) as conn:
                conn.execute("DELETE FROM sessions WHERE token = ?", (token,))
    return {"logged_out": True}


def reset_demo_data(user_id: int, db_path: Path | None = None) -> dict:
    """Reset demo store records back to clean sample seed (restricted to demo user 1)."""
    if user_id != 1:
        raise PermissionError("Demo data reset is only available for the Demo Kirana Store account.")

    with get_connection(db_path) as conn:
        conn.execute("DELETE FROM stock_movements WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM transactions WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM expenses WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM supplier_transactions WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM customers WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM products WHERE user_id = ?", (user_id,))
        conn.execute("DELETE FROM suppliers WHERE user_id = ?", (user_id,))
        seed_demo_data_if_empty(conn, user_id=1)

    return {
        "reset": True,
        "message": "Demo store data has been reset to clean sample records.",
    }
