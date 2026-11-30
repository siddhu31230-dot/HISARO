"""Database-backed ledger, inventory, expenses, suppliers, dashboard, notifications, and reporting services."""

from __future__ import annotations

import csv
import difflib
import io
import re
import sqlite3
import uuid
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from app.database import ensure_default_settings, get_connection, get_readonly_connection, now_ist
from app.services.crypto import decrypt_string, encrypt_string
from app.schemas import (
    CustomerCreate,
    CustomerLedgerResponse,
    CustomerSummary,
    CustomerUpdate,
    ExpenseCreate,
    ExpenseOut,
    PaymentMode,
    ProductCreate,
    ProductOut,
    ProductUpdate,
    StockAdjustRequest,
    StockMovementOut,
    SupplierCreate,
    SupplierLedgerResponse,
    SupplierSummary,
    SupplierTransactionCreate,
    SupplierTransactionOut,
    SupplierUpdate,
    TransactionCreate,
    TransactionOut,
    TransactionSource,
    TransactionType,
)


class LedgerError(Exception):
    """Base domain exception for ledger operations."""

    def __init__(self, message: str, code: str = "LEDGER_ERROR") -> None:
        super().__init__(message)
        self.message = message
        self.code = code


class NotFoundError(LedgerError):
    """Raised when a referenced entity does not exist."""


class ConflictError(LedgerError):
    """Raised on duplicate entities, duplicate transactions, or delete safeguards."""


def rupees_to_paise(amount: float) -> int:
    return int(round(amount * 100))


def paise_to_rupees(paise: int | None) -> float:
    if not paise:
        return 0.0
    return round(paise / 100.0, 2)


def normalize_name(name: str) -> str:
    return " ".join(name.lower().split())


def _row_to_customer_summary(row: sqlite3.Row) -> CustomerSummary:
    credit_paise = int(row["total_credit_paise"] or 0)
    payment_paise = int(row["total_payment_paise"] or 0)
    balance = paise_to_rupees(credit_paise - payment_paise)
    if balance > 0:
        status_label = "Udhaar Due"
    elif balance < 0:
        status_label = "Advance"
    else:
        status_label = "Settled"
    
    last_tx_date = None
    if "last_transaction_date" in row.keys() and row["last_transaction_date"]:
        last_tx_date = str(row["last_transaction_date"])

    address = str(row["address"] or "") if "address" in row.keys() else ""

    return CustomerSummary(
        id=int(row["id"]),
        name=str(row["name"]),
        phone=str(row["phone"] or ""),
        address=address,
        notes=decrypt_string(str(row["notes"] or "")),
        total_credit=paise_to_rupees(credit_paise),
        total_payments=paise_to_rupees(payment_paise),
        outstanding_balance=balance,
        payment_status=status_label,
        transaction_count=int(row["transaction_count"] or 0),
        last_transaction_date=last_tx_date,
        created_at=str(row["created_at"]),
        updated_at=str(row["updated_at"]),
    )


def _row_to_transaction(row: sqlite3.Row) -> TransactionOut:
    raw_mode = str(row["payment_mode"] or "CASH")
    adj_type = str(row["adjustment_type"] or "") if "adjustment_type" in row.keys() else ""
    adj_reason = str(row["adjustment_reason"] or "") if "adjustment_reason" in row.keys() else ""
    amount_paise = int(row["amount_paise"])
    amt = paise_to_rupees(amount_paise)
    ttype = TransactionType(row["transaction_type"])

    credit_amt = None
    payment_amt = None
    if ttype == TransactionType.CREDIT or (ttype == TransactionType.ADJUSTMENT and adj_type == "CREDIT"):
        credit_amt = amt
    elif ttype == TransactionType.PAYMENT or (ttype == TransactionType.ADJUSTMENT and adj_type == "DEBIT"):
        payment_amt = amt

    return TransactionOut(
        id=str(row["id"]),
        customer_id=int(row["customer_id"]) if row["customer_id"] is not None else None,
        customer_name=str(row["customer_name"]) if row["customer_name"] is not None else None,
        product_id=int(row["product_id"]) if row["product_id"] is not None else None,
        transaction_type=ttype,
        payment_mode=PaymentMode(raw_mode) if raw_mode in PaymentMode.__members__ else PaymentMode.CASH,
        amount=amt,
        description=str(row["description"] or ""),
        source=TransactionSource(row["source"]),
        business_date=str(row["business_date"]),
        created_at=str(row["created_at"]),
        adjustment_type=adj_type or None,
        adjustment_reason=adj_reason or None,
        credit_amount=credit_amt,
        payment_amount=payment_amt,
        running_balance=None,
    )


def _row_to_product(row: sqlite3.Row) -> ProductOut:
    qty = round(float(row["quantity"] or 0), 3)
    thresh = round(float(row["low_stock_threshold"] or 0), 3)
    if qty <= 0:
        stock_status = "OUT_OF_STOCK"
    elif qty <= thresh:
        stock_status = "LOW_STOCK"
    else:
        stock_status = "IN_STOCK"
    return ProductOut(
        id=int(row["id"]),
        name=str(row["name"]),
        category=str(row["category"]),
        unit=str(row["unit"]),
        purchase_price=paise_to_rupees(int(row["purchase_price_paise"])),
        selling_price=paise_to_rupees(int(row["selling_price_paise"])),
        quantity=qty,
        low_stock_threshold=thresh,
        stock_status=stock_status,
        created_at=str(row["created_at"]),
        updated_at=str(row["updated_at"]),
    )


def _row_to_expense(row: sqlite3.Row) -> ExpenseOut:
    return ExpenseOut(
        id=str(row["id"]),
        category=str(row["category"]),
        amount=paise_to_rupees(int(row["amount_paise"])),
        description=str(row["description"] or ""),
        payment_mode=str(row["payment_mode"] or "CASH"),
        source=str(row["source"] or "MANUAL"),
        business_date=str(row["business_date"]),
        created_at=str(row["created_at"]),
    )


def _row_to_supplier(row: sqlite3.Row) -> SupplierSummary:
    purchases_p = int(row["total_purchase_paise"] or 0)
    paid_p = int(row["total_paid_paise"] or 0)
    return SupplierSummary(
        id=int(row["id"]),
        name=str(row["name"]),
        phone=str(row["phone"] or ""),
        address=str(row["address"] or ""),
        category=str(row["category"] or "Wholesale Distributor"),
        total_purchases=paise_to_rupees(purchases_p),
        total_paid=paise_to_rupees(paid_p),
        pending_balance=paise_to_rupees(purchases_p - paid_p),
        transaction_count=int(row["transaction_count"] or 0),
        created_at=str(row["created_at"]),
    )


_CUSTOMER_SUMMARY_SELECT = """
    SELECT
        c.id,
        c.name,
        c.phone,
        c.address,
        c.notes,
        c.created_at,
        c.updated_at,
        COALESCE(SUM(CASE 
            WHEN t.transaction_type = 'CREDIT' THEN t.amount_paise 
            WHEN t.transaction_type = 'ADJUSTMENT' AND t.adjustment_type = 'CREDIT' THEN t.amount_paise
            ELSE 0 
        END), 0) AS total_credit_paise,
        COALESCE(SUM(CASE 
            WHEN t.transaction_type = 'PAYMENT' THEN t.amount_paise 
            WHEN t.transaction_type = 'ADJUSTMENT' AND t.adjustment_type = 'DEBIT' THEN t.amount_paise
            ELSE 0 
        END), 0) AS total_payment_paise,
        COUNT(t.id) AS transaction_count,
        MAX(t.business_date) AS last_transaction_date
    FROM customers c
    LEFT JOIN transactions t ON t.customer_id = c.id
"""


# --- Customers ---


def find_similar_customers(
    name: str,
    phone: str = "",
    user_id: int = 1,
    exclude_id: int | None = None,
    db_path: Path | None = None,
) -> list[CustomerSummary]:
    """Find existing customers for shopkeeper review (similar name or matching phone)."""
    all_customers = list_customers(user_id=user_id, db_path=db_path)
    norm = normalize_name(name)
    clean_phone = re.sub(r"[^\d]", "", phone) if phone else ""
    similar: list[CustomerSummary] = []

    for c in all_customers:
        if exclude_id is not None and c.id == exclude_id:
            continue
        c_phone_clean = re.sub(r"[^\d]", "", c.phone) if c.phone else ""
        # Match phone if provided
        if clean_phone and c_phone_clean and clean_phone == c_phone_clean:
            similar.append(c)
            continue
        # Match exact normalized name
        c_norm = normalize_name(c.name)
        if norm and norm == c_norm:
            similar.append(c)
            continue
        # Substring / partial name match (e.g. "Ramesh" in "Ramesh Kumar" or "Ramesh Patel")
        if norm and len(norm) >= 3 and (norm in c_norm or c_norm in norm):
            similar.append(c)
            continue
        # Ratio match for small typos (e.g. "Ramesh" vs "Rameesh")
        if norm and c_norm:
            ratio = difflib.SequenceMatcher(None, norm, c_norm).ratio()
            if ratio >= 0.75:
                similar.append(c)

    return similar


def list_customers(
    search: str = "",
    only_outstanding: bool = False,
    user_id: int = 1,
    db_path: Path | None = None,
) -> list[CustomerSummary]:
    with get_readonly_connection(db_path) as conn:
        clauses = ["c.user_id = ?"]
        params: list[Any] = [user_id]
        if search.strip():
            like = f"%{search.strip().lower()}%"
            clauses.append("(LOWER(c.name) LIKE ? OR c.phone LIKE ? OR LOWER(c.address) LIKE ?)")
            params.extend([like, f"%{search.strip()}%", like])
        query = f"{_CUSTOMER_SUMMARY_SELECT} WHERE {' AND '.join(clauses)} GROUP BY c.id ORDER BY LOWER(c.name) ASC"
        rows = conn.execute(query, params).fetchall()

    summaries = [_row_to_customer_summary(r) for r in rows]
    if only_outstanding:
        summaries = [c for c in summaries if c.outstanding_balance > 0]
    return summaries


def get_customer_summary(
    customer_id: int,
    user_id: int = 1,
    db_path: Path | None = None,
) -> CustomerSummary:
    with get_readonly_connection(db_path) as conn:
        row = conn.execute(
            _CUSTOMER_SUMMARY_SELECT + " WHERE c.id = ? AND c.user_id = ? GROUP BY c.id",
            (customer_id, user_id),
        ).fetchone()
    if row is None:
        raise NotFoundError("Customer not found.", code="CUSTOMER_NOT_FOUND")
    return _row_to_customer_summary(row)


def create_customer(
    payload: CustomerCreate,
    user_id: int = 1,
    db_path: Path | None = None,
) -> CustomerSummary:
    norm = normalize_name(payload.name)
    ts = now_ist().isoformat()
    with get_connection(db_path) as conn:
        existing = conn.execute(
            "SELECT id, name FROM customers WHERE user_id = ? AND name_normalized = ?",
            (user_id, norm),
        ).fetchone()
        if existing is not None:
            raise ConflictError(
                f"Customer '{existing['name']}' already exists.",
                code="DUPLICATE_CUSTOMER",
            )
        
        # Accidental duplicate prevention: detect similar accounts unless explicitly permitted
        if not payload.allow_similar:
            similar = find_similar_customers(
                name=payload.name,
                phone=payload.phone,
                user_id=user_id,
                db_path=db_path,
            )
            if similar:
                sim = similar[0]
                phone_info = f" (Phone: {sim.phone})" if sim.phone else ""
                raise ConflictError(
                    f"A similar customer '{sim.name}'{phone_info} already exists with balance ₹{sim.outstanding_balance:,.2f}.",
                    code="SIMILAR_CUSTOMER_EXISTS",
                )

        enc_notes = encrypt_string(payload.notes) if payload.notes else ""
        cursor = conn.execute(
            """
            INSERT INTO customers (user_id, name, name_normalized, phone, address, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, payload.name, norm, payload.phone, payload.address, enc_notes, ts, ts),
        )
        new_id = int(cursor.lastrowid)
    return get_customer_summary(new_id, user_id=user_id, db_path=db_path)


def update_customer(
    customer_id: int,
    payload: CustomerUpdate,
    user_id: int = 1,
    db_path: Path | None = None,
) -> CustomerSummary:
    ts = now_ist().isoformat()
    with get_connection(db_path) as conn:
        current = conn.execute(
            "SELECT id, name, name_normalized, phone, address, notes FROM customers WHERE id = ? AND user_id = ?",
            (customer_id, user_id),
        ).fetchone()
        if current is None:
            raise NotFoundError("Customer not found.", code="CUSTOMER_NOT_FOUND")

        new_name = payload.name if payload.name is not None else str(current["name"])
        new_norm = normalize_name(new_name)
        new_phone = payload.phone if payload.phone is not None else str(current["phone"] or "")
        new_addr = payload.address if payload.address is not None else str(current["address"] or "")
        if payload.notes is not None:
            new_notes = encrypt_string(payload.notes) if payload.notes else ""
        else:
            new_notes = str(current["notes"] or "")

        if new_norm != str(current["name_normalized"]):
            conflict = conn.execute(
                "SELECT id, name FROM customers WHERE user_id = ? AND name_normalized = ? AND id != ?",
                (user_id, new_norm, customer_id),
            ).fetchone()
            if conflict is not None:
                raise ConflictError(
                    f"Another customer named '{conflict['name']}' already exists.",
                    code="DUPLICATE_CUSTOMER",
                )

        conn.execute(
            """
            UPDATE customers
            SET name = ?, name_normalized = ?, phone = ?, address = ?, notes = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (new_name, new_norm, new_phone, new_addr, new_notes, ts, customer_id, user_id),
        )
    return get_customer_summary(customer_id, user_id=user_id, db_path=db_path)


def delete_customer(
    customer_id: int,
    force: bool = False,
    user_id: int = 1,
    db_path: Path | None = None,
) -> dict[str, Any]:
    with get_connection(db_path) as conn:
        row = conn.execute(
            _CUSTOMER_SUMMARY_SELECT + " WHERE c.id = ? AND c.user_id = ? GROUP BY c.id",
            (customer_id, user_id),
        ).fetchone()
        if row is None:
            raise NotFoundError("Customer not found.", code="CUSTOMER_NOT_FOUND")

        summary = _row_to_customer_summary(row)
        if summary.transaction_count > 0 and not force:
            raise ConflictError(
                (
                    f"{summary.name} has {summary.transaction_count} transaction(s) and an "
                    f"outstanding balance of ₹{summary.outstanding_balance:,.2f}. "
                    "Confirm force deletion to permanently remove the customer and their ledger."
                ),
                code="CUSTOMER_HAS_TRANSACTIONS",
            )

        conn.execute("DELETE FROM customers WHERE id = ? AND user_id = ?", (customer_id, user_id))
    return {
        "deleted": True,
        "customer_id": customer_id,
        "customer_name": summary.name,
        "removed_transactions": summary.transaction_count,
    }


def get_customer_ledger(
    customer_id: int,
    user_id: int = 1,
    db_path: Path | None = None,
) -> CustomerLedgerResponse:
    summary = get_customer_summary(customer_id, user_id=user_id, db_path=db_path)
    with get_readonly_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT t.*, c.name AS customer_name
            FROM transactions t
            LEFT JOIN customers c ON c.id = t.customer_id
            WHERE t.customer_id = ? AND t.user_id = ?
            ORDER BY t.business_date ASC, t.created_at ASC, t.rowid ASC
            """,
            (customer_id, user_id),
        ).fetchall()

    running_paise = 0
    calculated_txns: list[TransactionOut] = []
    for r in rows:
        amount_p = int(r["amount_paise"])
        ttype = str(r["transaction_type"])
        adj_type = str(r["adjustment_type"] or "") if "adjustment_type" in r.keys() else ""
        
        credit_amt = None
        payment_amt = None
        if ttype == "CREDIT" or (ttype == "ADJUSTMENT" and adj_type == "CREDIT"):
            running_paise += amount_p
            credit_amt = paise_to_rupees(amount_p)
        elif ttype == "PAYMENT" or (ttype == "ADJUSTMENT" and adj_type == "DEBIT"):
            running_paise -= amount_p
            payment_amt = paise_to_rupees(amount_p)

        tx_out = _row_to_transaction(r)
        tx_out.running_balance = paise_to_rupees(running_paise)
        tx_out.credit_amount = credit_amt
        tx_out.payment_amount = payment_amt
        calculated_txns.append(tx_out)

    # Return newest transactions first for table view, each row with its correct running balance
    calculated_txns.reverse()

    return CustomerLedgerResponse(
        customer=summary,
        transactions=calculated_txns,
    )


# --- Transactions ---


def create_transaction(
    payload: TransactionCreate,
    user_id: int = 1,
    db_path: Path | None = None,
) -> TransactionOut:
    now = now_ist()
    business_date = payload.business_date or now.strftime("%Y-%m-%d")
    created_at = now.isoformat()
    amount_paise = rupees_to_paise(payload.amount)
    txn_id = f"TXN-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    payment_mode = payload.payment_mode or (
        PaymentMode.CREDIT if payload.transaction_type == TransactionType.CREDIT else PaymentMode.CASH
    )

    with get_connection(db_path) as conn:
        customer_summary = None
        if payload.customer_id is not None:
            customer_row = conn.execute(
                "SELECT id, name FROM customers WHERE id = ? AND user_id = ?",
                (payload.customer_id, user_id),
            ).fetchone()
            if customer_row is None:
                raise NotFoundError("Selected customer was not found.", code="CUSTOMER_NOT_FOUND")
            customer_summary = get_customer_summary(payload.customer_id, user_id=user_id, db_path=db_path)

        # Financial integrity: Check adjustment reason and negative balance restriction
        if payload.transaction_type == TransactionType.ADJUSTMENT:
            if not payload.customer_id:
                raise ConflictError("Customer is required for balance adjustments.", code="CUSTOMER_REQUIRED")
            adj_reason = (payload.adjustment_reason or payload.description).strip()
            if not adj_reason:
                raise ConflictError("An authorized reason is mandatory for balance adjustments.", code="REASON_REQUIRED")
            adj_type = (payload.adjustment_type or "DEBIT").upper()
            if adj_type not in ("CREDIT", "DEBIT"):
                raise ConflictError("Adjustment type must be 'CREDIT' or 'DEBIT'.", code="INVALID_ADJUSTMENT_TYPE")
            if adj_type == "DEBIT" and customer_summary is not None:
                if round(payload.amount, 2) > round(customer_summary.outstanding_balance, 2) and customer_summary.outstanding_balance >= 0:
                    raise ConflictError(
                        f"Debit adjustment of ₹{payload.amount:,.2f} exceeds outstanding balance of ₹{customer_summary.outstanding_balance:,.2f}.",
                        code="EXCEEDS_OUTSTANDING_BALANCE",
                    )

        if payload.product_id is not None:
            prod_row = conn.execute(
                "SELECT id FROM products WHERE id = ? AND user_id = ?",
                (payload.product_id, user_id),
            ).fetchone()
            if prod_row is None:
                raise NotFoundError("Selected product was not found.", code="PRODUCT_NOT_FOUND")

        if payload.idempotency_key:
            dup_key = conn.execute(
                "SELECT id FROM transactions WHERE idempotency_key = ?",
                (payload.idempotency_key,),
            ).fetchone()
            if dup_key is not None:
                raise ConflictError(
                    "This transaction has already been saved (duplicate submission blocked).",
                    code="DUPLICATE_IDEMPOTENCY_KEY",
                )

        if not payload.allow_duplicate:
            cutoff = (now - timedelta(seconds=30)).isoformat()
            if payload.customer_id is None:
                recent = conn.execute(
                    """
                    SELECT id FROM transactions
                    WHERE user_id = ?
                      AND customer_id IS NULL
                      AND transaction_type = ?
                      AND amount_paise = ?
                      AND created_at >= ?
                    LIMIT 1
                    """,
                    (user_id, payload.transaction_type.value, amount_paise, cutoff),
                ).fetchone()
            else:
                recent = conn.execute(
                    """
                    SELECT id FROM transactions
                    WHERE user_id = ?
                      AND customer_id = ?
                      AND transaction_type = ?
                      AND amount_paise = ?
                      AND created_at >= ?
                    LIMIT 1
                    """,
                    (user_id, payload.customer_id, payload.transaction_type.value, amount_paise, cutoff),
                ).fetchone()

            if recent is not None:
                raise ConflictError(
                    (
                        f"A matching {payload.transaction_type.value} transaction of "
                        f"₹{payload.amount:,.2f} was just recorded within the last 30 seconds."
                    ),
                    code="POTENTIAL_DUPLICATE",
                )

        adj_type_str = ""
        adj_reason_str = ""
        if payload.transaction_type == TransactionType.ADJUSTMENT:
            adj_type_str = (payload.adjustment_type or "DEBIT").upper()
            adj_reason_str = (payload.adjustment_reason or payload.description).strip()
            default_desc = f"Adjustment ({adj_type_str}): {adj_reason_str}"
        else:
            default_desc = {
                TransactionType.CREDIT: "Udhaar added",
                TransactionType.PAYMENT: "Payment received",
                TransactionType.SALE: f"{payment_mode.value} sale",
            }[payload.transaction_type]
        description = payload.description or default_desc

        conn.execute(
            """
            INSERT INTO transactions (
                id, user_id, customer_id, product_id, transaction_type, payment_mode,
                amount_paise, description, idempotency_key, source, business_date, created_at,
                adjustment_type, adjustment_reason
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                txn_id,
                user_id,
                payload.customer_id,
                payload.product_id,
                payload.transaction_type.value,
                payment_mode.value,
                amount_paise,
                description,
                payload.idempotency_key,
                payload.source.value,
                business_date,
                created_at,
                adj_type_str,
                adj_reason_str,
            ),
        )

        saved_row = conn.execute(
            """
            SELECT t.*, c.name AS customer_name
            FROM transactions t
            LEFT JOIN customers c ON c.id = t.customer_id
            WHERE t.id = ?
            """,
            (txn_id,),
        ).fetchone()
    assert saved_row is not None
    return _row_to_transaction(saved_row)


def create_customer_adjustment(
    customer_id: int,
    amount: float,
    adjustment_type: str,
    reason: str,
    business_date: str | None = None,
    source: TransactionSource = TransactionSource.MANUAL,
    user_id: int = 1,
    db_path: Path | None = None,
) -> TransactionOut:
    """Create an authorized balance adjustment with mandatory reason and audit record."""
    adj_type = adjustment_type.strip().upper()
    if adj_type not in ("CREDIT", "DEBIT"):
        raise ConflictError("Adjustment type must be 'CREDIT' or 'DEBIT'.", code="INVALID_ADJUSTMENT_TYPE")
    if not reason.strip():
        raise ConflictError("An adjustment reason is mandatory.", code="REASON_REQUIRED")
    
    return create_transaction(
        TransactionCreate(
            transaction_type=TransactionType.ADJUSTMENT,
            amount=amount,
            customer_id=customer_id,
            adjustment_type=adj_type,
            adjustment_reason=reason.strip(),
            description=f"Balance adjustment ({adj_type}): {reason.strip()}",
            business_date=business_date,
            source=source,
        ),
        user_id=user_id,
        db_path=db_path,
    )
    assert saved_row is not None
    return _row_to_transaction(saved_row)


def list_transactions(
    transaction_type: TransactionType | None = None,
    payment_mode: PaymentMode | None = None,
    customer_id: int | None = None,
    search: str = "",
    date_from: str | None = None,
    date_to: str | None = None,
    limit: int = 100,
    user_id: int = 1,
    db_path: Path | None = None,
) -> list[TransactionOut]:
    clauses: list[str] = ["t.user_id = ?"]
    params: list[Any] = [user_id]

    if transaction_type is not None:
        clauses.append("t.transaction_type = ?")
        params.append(transaction_type.value)
    if payment_mode is not None:
        clauses.append("t.payment_mode = ?")
        params.append(payment_mode.value)
    if customer_id is not None:
        clauses.append("t.customer_id = ?")
        params.append(customer_id)
    if date_from:
        clauses.append("t.business_date >= ?")
        params.append(date_from)
    if date_to:
        clauses.append("t.business_date <= ?")
        params.append(date_to)
    if search.strip():
        like = f"%{search.strip().lower()}%"
        clauses.append(
            "(LOWER(COALESCE(c.name, '')) LIKE ? OR LOWER(t.description) LIKE ? OR LOWER(t.id) LIKE ?)"
        )
        params.extend([like, like, like])

    where_sql = f"WHERE {' AND '.join(clauses)}"
    safe_limit = max(1, min(limit, 500))

    with get_readonly_connection(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT t.*, c.name AS customer_name
            FROM transactions t
            LEFT JOIN customers c ON c.id = t.customer_id
            {where_sql}
            ORDER BY t.created_at DESC, t.rowid DESC
            LIMIT ?
            """,
            [*params, safe_limit],
        ).fetchall()
    return [_row_to_transaction(r) for r in rows]


# --- Inventory & Stock ---


def list_products(
    search: str = "",
    category: str = "",
    stock_filter: str = "",
    user_id: int = 1,
    db_path: Path | None = None,
) -> list[ProductOut]:
    clauses = ["user_id = ?"]
    params: list[Any] = [user_id]
    if search.strip():
        clauses.append("LOWER(name) LIKE ?")
        params.append(f"%{search.strip().lower()}%")
    if category.strip():
        clauses.append("LOWER(category) = ?")
        params.append(category.strip().lower())

    with get_readonly_connection(db_path) as conn:
        rows = conn.execute(
            f"SELECT * FROM products WHERE {' AND '.join(clauses)} ORDER BY LOWER(name) ASC",
            params,
        ).fetchall()

    items = [_row_to_product(r) for r in rows]
    if stock_filter == "LOW_STOCK":
        items = [p for p in items if p.stock_status in ("LOW_STOCK", "OUT_OF_STOCK")]
    elif stock_filter == "OUT_OF_STOCK":
        items = [p for p in items if p.stock_status == "OUT_OF_STOCK"]
    return items


def create_product(
    payload: ProductCreate,
    user_id: int = 1,
    db_path: Path | None = None,
) -> ProductOut:
    norm = normalize_name(payload.name)
    ts = now_ist().isoformat()
    with get_connection(db_path) as conn:
        exists = conn.execute(
            "SELECT id, name FROM products WHERE user_id = ? AND name_normalized = ?",
            (user_id, norm),
        ).fetchone()
        if exists is not None:
            raise ConflictError(f"Product '{exists['name']}' already exists.", code="DUPLICATE_PRODUCT")

        cur = conn.execute(
            """
            INSERT INTO products (
                user_id, name, name_normalized, category, unit,
                purchase_price_paise, selling_price_paise, quantity,
                low_stock_threshold, created_at, updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                user_id,
                payload.name,
                norm,
                payload.category,
                payload.unit,
                rupees_to_paise(payload.purchase_price),
                rupees_to_paise(payload.selling_price),
                round(payload.quantity, 3),
                round(payload.low_stock_threshold, 3),
                ts,
                ts,
            ),
        )
        pid = int(cur.lastrowid)
        if payload.quantity > 0:
            conn.execute(
                """
                INSERT INTO stock_movements (
                    id, user_id, product_id, delta_quantity, previous_quantity,
                    new_quantity, movement_type, reason, source, created_at
                )
                VALUES (?, ?, ?, ?, 0, ?, 'INITIAL', 'Opening stock added', 'MANUAL', ?)
                """,
                (f"STK-{uuid.uuid4().hex[:8].upper()}", user_id, pid, payload.quantity, payload.quantity, ts),
            )
        row = conn.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
    assert row is not None
    return _row_to_product(row)


def update_product(
    product_id: int,
    payload: ProductUpdate,
    user_id: int = 1,
    db_path: Path | None = None,
) -> ProductOut:
    ts = now_ist().isoformat()
    with get_connection(db_path) as conn:
        cur_row = conn.execute(
            "SELECT * FROM products WHERE id = ? AND user_id = ?",
            (product_id, user_id),
        ).fetchone()
        if cur_row is None:
            raise NotFoundError("Product not found.", code="PRODUCT_NOT_FOUND")

        name = payload.name if payload.name is not None else str(cur_row["name"])
        norm = normalize_name(name)
        if norm != str(cur_row["name_normalized"]):
            dup = conn.execute(
                "SELECT id FROM products WHERE user_id = ? AND name_normalized = ? AND id != ?",
                (user_id, norm, product_id),
            ).fetchone()
            if dup is not None:
                raise ConflictError("Another product with that name already exists.", code="DUPLICATE_PRODUCT")

        category = payload.category if payload.category is not None else str(cur_row["category"])
        unit = payload.unit if payload.unit is not None else str(cur_row["unit"])
        buy_p = (
            rupees_to_paise(payload.purchase_price)
            if payload.purchase_price is not None
            else int(cur_row["purchase_price_paise"])
        )
        sell_p = (
            rupees_to_paise(payload.selling_price)
            if payload.selling_price is not None
            else int(cur_row["selling_price_paise"])
        )
        thresh = (
            round(payload.low_stock_threshold, 3)
            if payload.low_stock_threshold is not None
            else float(cur_row["low_stock_threshold"])
        )

        conn.execute(
            """
            UPDATE products
            SET name = ?, name_normalized = ?, category = ?, unit = ?,
                purchase_price_paise = ?, selling_price_paise = ?,
                low_stock_threshold = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (name, norm, category, unit, buy_p, sell_p, thresh, ts, product_id, user_id),
        )
        updated = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    assert updated is not None
    return _row_to_product(updated)


def adjust_product_stock(
    product_id: int,
    payload: StockAdjustRequest,
    user_id: int = 1,
    db_path: Path | None = None,
) -> ProductOut:
    ts = now_ist().isoformat()
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT * FROM products WHERE id = ? AND user_id = ?",
            (product_id, user_id),
        ).fetchone()
        if row is None:
            raise NotFoundError("Product not found.", code="PRODUCT_NOT_FOUND")

        prev_qty = float(row["quantity"] or 0)
        new_qty = round(prev_qty + payload.delta_quantity, 3)
        if new_qty < 0:
            raise ConflictError(
                f"Cannot deduct {abs(payload.delta_quantity)} {row['unit']} — only {prev_qty} {row['unit']} available.",
                code="INSUFFICIENT_STOCK",
            )

        mtype = "ADD" if payload.delta_quantity > 0 else "DEDUCT"
        conn.execute(
            "UPDATE products SET quantity = ?, updated_at = ? WHERE id = ?",
            (new_qty, ts, product_id),
        )
        conn.execute(
            """
            INSERT INTO stock_movements (
                id, user_id, product_id, delta_quantity, previous_quantity,
                new_quantity, movement_type, reason, source, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                f"STK-{uuid.uuid4().hex[:8].upper()}",
                user_id,
                product_id,
                round(payload.delta_quantity, 3),
                prev_qty,
                new_qty,
                mtype,
                payload.reason,
                payload.source.value,
                ts,
            ),
        )
        updated = conn.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    assert updated is not None
    return _row_to_product(updated)


def delete_product(
    product_id: int,
    user_id: int = 1,
    db_path: Path | None = None,
) -> dict[str, Any]:
    with get_connection(db_path) as conn:
        row = conn.execute(
            "SELECT id, name FROM products WHERE id = ? AND user_id = ?",
            (product_id, user_id),
        ).fetchone()
        if row is None:
            raise NotFoundError("Product not found.", code="PRODUCT_NOT_FOUND")
        conn.execute("DELETE FROM products WHERE id = ? AND user_id = ?", (product_id, user_id))
    return {"deleted": True, "product_id": product_id, "name": str(row["name"])}


def list_stock_movements(
    product_id: int | None = None,
    limit: int = 50,
    user_id: int = 1,
    db_path: Path | None = None,
) -> list[StockMovementOut]:
    clauses = ["sm.user_id = ?"]
    params: list[Any] = [user_id]
    if product_id is not None:
        clauses.append("sm.product_id = ?")
        params.append(product_id)

    with get_readonly_connection(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT sm.*, p.name AS product_name, p.unit AS unit
            FROM stock_movements sm
            JOIN products p ON p.id = sm.product_id
            WHERE {' AND '.join(clauses)}
            ORDER BY sm.created_at DESC
            LIMIT ?
            """,
            [*params, max(1, min(limit, 200))],
        ).fetchall()
    return [
        StockMovementOut(
            id=str(r["id"]),
            product_id=int(r["product_id"]),
            product_name=str(r["product_name"]),
            unit=str(r["unit"]),
            delta_quantity=float(r["delta_quantity"]),
            previous_quantity=float(r["previous_quantity"]),
            new_quantity=float(r["new_quantity"]),
            movement_type=str(r["movement_type"]),
            reason=str(r["reason"] or ""),
            source=str(r["source"] or "MANUAL"),
            created_at=str(r["created_at"]),
        )
        for r in rows
    ]


# --- Expenses ---


def list_expenses(
    category: str = "",
    date_from: str | None = None,
    date_to: str | None = None,
    limit: int = 150,
    user_id: int = 1,
    db_path: Path | None = None,
) -> list[ExpenseOut]:
    clauses = ["user_id = ?"]
    params: list[Any] = [user_id]
    if category.strip():
        clauses.append("LOWER(category) = ?")
        params.append(category.strip().lower())
    if date_from:
        clauses.append("business_date >= ?")
        params.append(date_from)
    if date_to:
        clauses.append("business_date <= ?")
        params.append(date_to)

    with get_readonly_connection(db_path) as conn:
        rows = conn.execute(
            f"""
            SELECT * FROM expenses
            WHERE {' AND '.join(clauses)}
            ORDER BY business_date DESC, created_at DESC
            LIMIT ?
            """,
            [*params, max(1, min(limit, 500))],
        ).fetchall()
    return [_row_to_expense(r) for r in rows]


def create_expense(
    payload: ExpenseCreate,
    user_id: int = 1,
    db_path: Path | None = None,
) -> ExpenseOut:
    now = now_ist()
    bdate = payload.business_date or now.strftime("%Y-%m-%d")
    ts = now.isoformat()
    exp_id = f"EXP-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    with get_connection(db_path) as conn:
        if payload.idempotency_key:
            dup = conn.execute(
                "SELECT id FROM expenses WHERE idempotency_key = ?",
                (payload.idempotency_key,),
            ).fetchone()
            if dup is not None:
                raise ConflictError(
                    "This expense has already been saved (duplicate submission blocked).",
                    code="DUPLICATE_IDEMPOTENCY_KEY",
                )
        conn.execute(
            """
            INSERT INTO expenses (
                id, user_id, category, amount_paise, description,
                payment_mode, idempotency_key, source, business_date, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                exp_id,
                user_id,
                payload.category,
                rupees_to_paise(payload.amount),
                payload.description or payload.category,
                payload.payment_mode,
                payload.idempotency_key,
                payload.source.value,
                bdate,
                ts,
            ),
        )
        row = conn.execute("SELECT * FROM expenses WHERE id = ?", (exp_id,)).fetchone()
    assert row is not None
    return _row_to_expense(row)


def delete_expense(expense_id: str, user_id: int = 1, db_path: Path | None = None) -> dict:
    with get_connection(db_path) as conn:
        cur = conn.execute(
            "DELETE FROM expenses WHERE id = ? AND user_id = ?",
            (expense_id, user_id),
        )
        if cur.rowcount == 0:
            raise NotFoundError("Expense record not found.", code="EXPENSE_NOT_FOUND")
    return {"deleted": True, "id": expense_id}


# --- Suppliers ---


_SUPPLIER_SELECT = """
    SELECT
        s.id, s.name, s.phone, s.address, s.category, s.created_at,
        COALESCE(SUM(CASE WHEN st.txn_type = 'PURCHASE' THEN st.amount_paise ELSE 0 END), 0) AS total_purchase_paise,
        COALESCE(SUM(CASE WHEN st.txn_type = 'PAYMENT' THEN st.amount_paise ELSE 0 END), 0) AS total_paid_paise,
        COUNT(st.id) AS transaction_count
    FROM suppliers s
    LEFT JOIN supplier_transactions st ON st.supplier_id = s.id
"""


def list_suppliers(search: str = "", user_id: int = 1, db_path: Path | None = None) -> list[SupplierSummary]:
    clauses = ["s.user_id = ?"]
    params: list[Any] = [user_id]
    if search.strip():
        like = f"%{search.strip().lower()}%"
        clauses.append("(LOWER(s.name) LIKE ? OR s.phone LIKE ?)")
        params.extend([like, f"%{search.strip()}%"])
    with get_readonly_connection(db_path) as conn:
        rows = conn.execute(
            f"{_SUPPLIER_SELECT} WHERE {' AND '.join(clauses)} GROUP BY s.id ORDER BY LOWER(s.name) ASC",
            params,
        ).fetchall()
    return [_row_to_supplier(r) for r in rows]


def get_supplier_summary(supplier_id: int, user_id: int = 1, db_path: Path | None = None) -> SupplierSummary:
    with get_readonly_connection(db_path) as conn:
        row = conn.execute(
            f"{_SUPPLIER_SELECT} WHERE s.id = ? AND s.user_id = ? GROUP BY s.id",
            (supplier_id, user_id),
        ).fetchone()
    if row is None:
        raise NotFoundError("Supplier not found.", code="SUPPLIER_NOT_FOUND")
    return _row_to_supplier(row)


def create_supplier(payload: SupplierCreate, user_id: int = 1, db_path: Path | None = None) -> SupplierSummary:
    norm = normalize_name(payload.name)
    ts = now_ist().isoformat()
    with get_connection(db_path) as conn:
        exists = conn.execute(
            "SELECT id, name FROM suppliers WHERE user_id = ? AND name_normalized = ?",
            (user_id, norm),
        ).fetchone()
        if exists is not None:
            raise ConflictError(f"Supplier '{exists['name']}' already exists.", code="DUPLICATE_SUPPLIER")
        cur = conn.execute(
            """
            INSERT INTO suppliers (user_id, name, name_normalized, phone, address, category, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (user_id, payload.name, norm, payload.phone, payload.address, payload.category, ts, ts),
        )
        sid = int(cur.lastrowid)
    return get_supplier_summary(sid, user_id=user_id, db_path=db_path)


def update_supplier(
    supplier_id: int,
    payload: SupplierUpdate,
    user_id: int = 1,
    db_path: Path | None = None,
) -> SupplierSummary:
    ts = now_ist().isoformat()
    with get_connection(db_path) as conn:
        cur_row = conn.execute(
            "SELECT * FROM suppliers WHERE id = ? AND user_id = ?",
            (supplier_id, user_id),
        ).fetchone()
        if cur_row is None:
            raise NotFoundError("Supplier not found.", code="SUPPLIER_NOT_FOUND")
        name = payload.name if payload.name is not None else str(cur_row["name"])
        norm = normalize_name(name)
        phone = payload.phone if payload.phone is not None else str(cur_row["phone"])
        address = payload.address if payload.address is not None else str(cur_row["address"])
        category = payload.category if payload.category is not None else str(cur_row["category"])
        conn.execute(
            """
            UPDATE suppliers
            SET name = ?, name_normalized = ?, phone = ?, address = ?, category = ?, updated_at = ?
            WHERE id = ? AND user_id = ?
            """,
            (name, norm, phone, address, category, ts, supplier_id, user_id),
        )
    return get_supplier_summary(supplier_id, user_id=user_id, db_path=db_path)


def delete_supplier(
    supplier_id: int,
    force: bool = False,
    user_id: int = 1,
    db_path: Path | None = None,
) -> dict[str, Any]:
    with get_connection(db_path) as conn:
        row = conn.execute(
            _SUPPLIER_SELECT + " WHERE s.id = ? AND s.user_id = ? GROUP BY s.id",
            (supplier_id, user_id),
        ).fetchone()
        if row is None:
            raise NotFoundError("Supplier not found.", code="SUPPLIER_NOT_FOUND")

        summary = _row_to_supplier(row)
        if summary.transaction_count > 0 and not force:
            raise ConflictError(
                (
                    f"{summary.name} has {summary.transaction_count} transaction(s) and an "
                    f"outstanding balance of ₹{summary.pending_balance:,.2f}. "
                    "Confirm force deletion to permanently remove the supplier and their transaction history."
                ),
                code="SUPPLIER_HAS_TRANSACTIONS",
            )

        conn.execute("DELETE FROM suppliers WHERE id = ? AND user_id = ?", (supplier_id, user_id))
    return {
        "deleted": True,
        "supplier_id": supplier_id,
        "supplier_name": summary.name,
        "removed_transactions": summary.transaction_count,
    }


def get_supplier_ledger(supplier_id: int, user_id: int = 1, db_path: Path | None = None) -> SupplierLedgerResponse:
    summary = get_supplier_summary(supplier_id, user_id=user_id, db_path=db_path)
    with get_readonly_connection(db_path) as conn:
        rows = conn.execute(
            """
            SELECT st.*, s.name AS supplier_name
            FROM supplier_transactions st
            JOIN suppliers s ON s.id = st.supplier_id
            WHERE st.supplier_id = ? AND st.user_id = ?
            ORDER BY st.business_date DESC, st.created_at DESC
            """,
            (supplier_id, user_id),
        ).fetchall()
    return SupplierLedgerResponse(
        supplier=summary,
        transactions=[
            SupplierTransactionOut(
                id=str(r["id"]),
                supplier_id=int(r["supplier_id"]),
                supplier_name=str(r["supplier_name"]),
                txn_type=str(r["txn_type"]),
                amount=paise_to_rupees(int(r["amount_paise"])),
                description=str(r["description"] or ""),
                business_date=str(r["business_date"]),
                created_at=str(r["created_at"]),
            )
            for r in rows
        ],
    )


def create_supplier_transaction(
    supplier_id: int,
    payload: SupplierTransactionCreate,
    user_id: int = 1,
    db_path: Path | None = None,
) -> SupplierTransactionOut:
    now = now_ist()
    bdate = payload.business_date or now.strftime("%Y-%m-%d")
    ts = now.isoformat()
    st_id = f"SUP-{now.strftime('%Y%m%d')}-{uuid.uuid4().hex[:6].upper()}"
    with get_connection(db_path) as conn:
        if payload.idempotency_key:
            dup = conn.execute(
                "SELECT id FROM supplier_transactions WHERE idempotency_key = ?",
                (payload.idempotency_key,),
            ).fetchone()
            if dup is not None:
                raise ConflictError(
                    "This supplier transaction has already been saved (duplicate submission blocked).",
                    code="DUPLICATE_IDEMPOTENCY_KEY",
                )
        sup = conn.execute(
            "SELECT id, name FROM suppliers WHERE id = ? AND user_id = ?",
            (supplier_id, user_id),
        ).fetchone()
        if sup is None:
            raise NotFoundError("Supplier not found.", code="SUPPLIER_NOT_FOUND")
        desc = payload.description or (
            "Stock purchase bill" if payload.txn_type == "PURCHASE" else "Payment to supplier"
        )
        conn.execute(
            """
            INSERT INTO supplier_transactions (
                id, user_id, supplier_id, txn_type, amount_paise, description, idempotency_key, business_date, created_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                st_id,
                user_id,
                supplier_id,
                payload.txn_type,
                rupees_to_paise(payload.amount),
                desc,
                payload.idempotency_key,
                bdate,
                ts,
            ),
        )

        # Inventory update after confirmed goods receipt / purchase
        if payload.txn_type == "PURCHASE" and payload.product_id and payload.quantity and payload.quantity > 0:
            prod_row = conn.execute(
                "SELECT * FROM products WHERE id = ? AND user_id = ?",
                (payload.product_id, user_id),
            ).fetchone()
            if prod_row is not None:
                p_prev = float(prod_row["quantity"] or 0)
                p_new = round(p_prev + payload.quantity, 3)
                conn.execute(
                    "UPDATE products SET quantity = ?, updated_at = ? WHERE id = ?",
                    (p_new, ts, payload.product_id),
                )
                conn.execute(
                    """
                    INSERT INTO stock_movements (
                        id, user_id, product_id, delta_quantity, previous_quantity,
                        new_quantity, movement_type, reason, source, created_at
                    )
                    VALUES (?, ?, ?, ?, ?, ?, 'ADD', ?, 'MANUAL', ?)
                    """,
                    (
                        f"STK-{uuid.uuid4().hex[:8].upper()}",
                        user_id,
                        payload.product_id,
                        round(payload.quantity, 3),
                        p_prev,
                        p_new,
                        f"Purchase receipt from {sup['name']} ({st_id})",
                        ts,
                    ),
                )

        sup_name = str(sup["name"])
    return SupplierTransactionOut(
        id=st_id,
        supplier_id=supplier_id,
        supplier_name=sup_name,
        txn_type=payload.txn_type,
        amount=round(payload.amount, 2),
        description=desc,
        business_date=bdate,
        created_at=ts,
    )


# --- Dashboard, Reports, Notifications & Settings ---


def _last_n_months(anchor: datetime, count: int = 6) -> list[str]:
    year = anchor.year
    month = anchor.month
    months: list[str] = []
    for _ in range(count):
        months.append(f"{year:04d}-{month:02d}")
        month -= 1
        if month == 0:
            month = 12
            year -= 1
    months.reverse()
    return months


def _month_label(ym: str) -> str:
    dt = datetime.strptime(f"{ym}-01", "%Y-%m-%d")
    return dt.strftime("%b %Y")


def get_dashboard_summary(user_id: int = 1, db_path: Path | None = None) -> dict[str, Any]:
    now = now_ist()
    today = now.strftime("%Y-%m-%d")
    today_date = now.date()
    week_dates = [(today_date - timedelta(days=offset)).isoformat() for offset in range(6, -1, -1)]
    months = _last_n_months(now, 6)

    customers = list_customers(user_id=user_id, db_path=db_path)
    total_outstanding_udhaar = round(sum(max(0.0, c.outstanding_balance) for c in customers), 2)
    customers_with_udhaar = sum(1 for c in customers if c.outstanding_balance > 0)

    products = list_products(user_id=user_id, db_path=db_path)
    low_stock_products = [p.model_dump() for p in products if p.stock_status in ("LOW_STOCK", "OUT_OF_STOCK")]

    suppliers = list_suppliers(user_id=user_id, db_path=db_path)
    pending_supplier_payments = round(sum(max(0.0, s.pending_balance) for s in suppliers), 2)

    with get_readonly_connection(db_path) as conn:
        totals_row = conn.execute(
            """
            SELECT
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' AND business_date = ? THEN amount_paise ELSE 0 END), 0) AS today_sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'PAYMENT' THEN amount_paise ELSE 0 END), 0) AS total_payments_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'PAYMENT' AND business_date = ? THEN amount_paise ELSE 0 END), 0) AS today_payments_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'CREDIT' AND business_date = ? THEN amount_paise ELSE 0 END), 0) AS today_credit_paise,
                COUNT(*) AS total_transactions
            FROM transactions
            WHERE user_id = ?
            """,
            (today, today, today, user_id),
        ).fetchone()

        expense_row = conn.execute(
            """
            SELECT
                COALESCE(SUM(amount_paise), 0) AS total_expenses_paise,
                COALESCE(SUM(CASE WHEN business_date = ? THEN amount_paise ELSE 0 END), 0) AS today_expenses_paise
            FROM expenses
            WHERE user_id = ?
            """,
            (today, user_id),
        ).fetchone()

        weekly_rows = conn.execute(
            """
            SELECT
                business_date,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' THEN amount_paise ELSE 0 END), 0) AS sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'CREDIT' THEN amount_paise ELSE 0 END), 0) AS credit_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'PAYMENT' THEN amount_paise ELSE 0 END), 0) AS payments_paise
            FROM transactions
            WHERE user_id = ? AND business_date >= ?
            GROUP BY business_date
            """,
            (user_id, week_dates[0]),
        ).fetchall()

        monthly_rows = conn.execute(
            """
            SELECT
                substr(business_date, 1, 7) AS ym,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' THEN amount_paise ELSE 0 END), 0) AS sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'CREDIT' THEN amount_paise ELSE 0 END), 0) AS credit_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'PAYMENT' THEN amount_paise ELSE 0 END), 0) AS payments_paise
            FROM transactions
            WHERE user_id = ? AND substr(business_date, 1, 7) >= ?
            GROUP BY ym
            """,
            (user_id, months[0]),
        ).fetchall()

        recent_rows = conn.execute(
            """
            SELECT t.*, c.name AS customer_name
            FROM transactions t
            LEFT JOIN customers c ON c.id = t.customer_id
            WHERE t.user_id = ?
            ORDER BY t.created_at DESC, t.rowid DESC
            LIMIT 8
            """,
            (user_id,),
        ).fetchall()

    weekly_map = {str(r["business_date"]): r for r in weekly_rows}
    weekly_sales_chart = []
    for d in week_dates:
        r = weekly_map.get(d)
        dt = datetime.strptime(d, "%Y-%m-%d")
        weekly_sales_chart.append(
            {
                "date": d,
                "label": dt.strftime("%a"),
                "sales": paise_to_rupees(int(r["sales_paise"])) if r else 0.0,
                "credit": paise_to_rupees(int(r["credit_paise"])) if r else 0.0,
                "payments": paise_to_rupees(int(r["payments_paise"])) if r else 0.0,
            }
        )

    monthly_map = {str(r["ym"]): r for r in monthly_rows}
    monthly_chart = []
    for ym in months:
        r = monthly_map.get(ym)
        monthly_chart.append(
            {
                "month": ym,
                "label": _month_label(ym),
                "sales": paise_to_rupees(int(r["sales_paise"])) if r else 0.0,
                "credit": paise_to_rupees(int(r["credit_paise"])) if r else 0.0,
                "payments": paise_to_rupees(int(r["payments_paise"])) if r else 0.0,
            }
        )

    assert totals_row is not None and expense_row is not None
    today_sales = paise_to_rupees(int(totals_row["today_sales_paise"]))
    today_expenses = paise_to_rupees(int(expense_row["today_expenses_paise"]))
    total_expenses = paise_to_rupees(int(expense_row["total_expenses_paise"]))
    estimated_daily_profit = round(today_sales - today_expenses, 2)

    outstanding_customers = sorted(
        [c.model_dump() for c in customers if c.outstanding_balance > 0],
        key=lambda item: (-item["outstanding_balance"], item["name"].lower()),
    )

    weekly_sales_val = round(sum(item["sales"] for item in weekly_sales_chart), 2)
    monthly_sales_val = round(sum(item["sales"] for item in monthly_chart), 2)
    inventory_val = round(sum(p.quantity * p.purchase_price for p in products), 2)

    return {
        "today_date": today,
        "today_sales": today_sales,
        "weekly_sales": weekly_sales_val,
        "monthly_sales": monthly_sales_val,
        "total_outstanding_udhaar": total_outstanding_udhaar,
        "customer_outstanding_balance": total_outstanding_udhaar,
        "supplier_outstanding_balance": pending_supplier_payments,
        "inventory_valuation": inventory_val,
        "payments_collected": paise_to_rupees(int(totals_row["total_payments_paise"])),
        "today_payments": paise_to_rupees(int(totals_row["today_payments_paise"])),
        "today_repayments": paise_to_rupees(int(totals_row["today_payments_paise"])),
        "today_credit": paise_to_rupees(int(totals_row["today_credit_paise"])),
        "pending_payments": round(total_outstanding_udhaar + pending_supplier_payments, 2),
        "pending_supplier_payments": pending_supplier_payments,
        "today_expenses": today_expenses,
        "total_expenses": total_expenses,
        "estimated_daily_profit": estimated_daily_profit,
        "total_customers": len(customers),
        "customers_with_udhaar": customers_with_udhaar,
        "customers_with_pending_payments": customers_with_udhaar,
        "customers_list": [c.model_dump() for c in customers],
        "outstanding_customers": outstanding_customers[:6],
        "total_transactions": int(totals_row["total_transactions"]),
        "total_products": len(products),
        "low_stock_count": len(low_stock_products),
        "low_stock_products": low_stock_products,
        "recent_transactions": [_row_to_transaction(r).model_dump() for r in recent_rows],
        "weekly_sales_chart": weekly_sales_chart,
        "monthly_sales_chart": monthly_chart,
    }


def get_reports_summary(
    date_from: str | None = None,
    date_to: str | None = None,
    filter_preset: str | None = None,
    user_id: int = 1,
    db_path: Path | None = None,
) -> dict[str, Any]:
    now = now_ist()
    today_date = now.date()

    # Handle filter presets if provided
    if filter_preset:
        fp = filter_preset.strip().lower()
        if fp == "today":
            date_from = today_date.isoformat()
            date_to = today_date.isoformat()
        elif fp == "yesterday":
            y = today_date - timedelta(days=1)
            date_from = y.isoformat()
            date_to = y.isoformat()
        elif fp == "last_7_days":
            date_from = (today_date - timedelta(days=6)).isoformat()
            date_to = today_date.isoformat()
        elif fp == "last_30_days":
            date_from = (today_date - timedelta(days=29)).isoformat()
            date_to = today_date.isoformat()
        elif fp == "this_month":
            date_from = today_date.replace(day=1).isoformat()
            date_to = today_date.isoformat()

    daily_dates = [(today_date - timedelta(days=offset)).isoformat() for offset in range(13, -1, -1)]
    months = _last_n_months(now, 6)

    customers = list_customers(user_id=user_id, db_path=db_path)
    total_credit_issued = round(sum(c.total_credit for c in customers), 2)
    total_payments_received = round(sum(c.total_payments for c in customers), 2)
    total_outstanding_credit = round(sum(max(0.0, c.outstanding_balance) for c in customers), 2)

    date_clauses: list[str] = ["user_id = ?"]
    date_params: list[Any] = [user_id]
    if date_from:
        date_clauses.append("business_date >= ?")
        date_params.append(date_from)
    if date_to:
        date_clauses.append("business_date <= ?")
        date_params.append(date_to)
    where_filtered = " AND ".join(date_clauses)

    with get_readonly_connection(db_path) as conn:
        daily_rows = conn.execute(
            """
            SELECT
                business_date,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' THEN amount_paise ELSE 0 END), 0) AS sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'CREDIT' THEN amount_paise ELSE 0 END), 0) AS credit_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'PAYMENT' THEN amount_paise ELSE 0 END), 0) AS payments_paise
            FROM transactions
            WHERE user_id = ? AND business_date >= ?
            GROUP BY business_date
            """,
            (user_id, daily_dates[0]),
        ).fetchall()

        daily_exp_rows = conn.execute(
            """
            SELECT business_date, COALESCE(SUM(amount_paise), 0) AS expense_paise
            FROM expenses
            WHERE user_id = ? AND business_date >= ?
            GROUP BY business_date
            """,
            (user_id, daily_dates[0]),
        ).fetchall()

        weekly_start = (today_date - timedelta(days=55)).isoformat()
        weekly_txn_rows = conn.execute(
            """
            SELECT business_date, transaction_type, amount_paise
            FROM transactions
            WHERE user_id = ? AND business_date >= ?
            """,
            (user_id, weekly_start),
        ).fetchall()

        monthly_rows = conn.execute(
            """
            SELECT
                substr(business_date, 1, 7) AS ym,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' THEN amount_paise ELSE 0 END), 0) AS sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'CREDIT' THEN amount_paise ELSE 0 END), 0) AS credit_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'PAYMENT' THEN amount_paise ELSE 0 END), 0) AS payments_paise
            FROM transactions
            WHERE user_id = ? AND substr(business_date, 1, 7) >= ?
            GROUP BY ym
            """,
            (user_id, months[0]),
        ).fetchall()

        yesterday_str = (today_date - timedelta(days=1)).isoformat()
        prev_week_start_str = (today_date - timedelta(days=13)).isoformat()
        prev_week_end_str = (today_date - timedelta(days=7)).isoformat()
        if today_date.month == 1:
            prev_month_str = f"{today_date.year - 1}-12"
        else:
            prev_month_str = f"{today_date.year}-{today_date.month - 1:02d}"

        all_sales_row = conn.execute(
            """
            SELECT
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' THEN amount_paise ELSE 0 END), 0) AS total_sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' AND business_date = ? THEN amount_paise ELSE 0 END), 0) AS today_sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' AND business_date = ? THEN amount_paise ELSE 0 END), 0) AS yesterday_sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' AND business_date >= ? THEN amount_paise ELSE 0 END), 0) AS week_sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' AND business_date >= ? AND business_date <= ? THEN amount_paise ELSE 0 END), 0) AS prev_week_sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' AND substr(business_date, 1, 7) = ? THEN amount_paise ELSE 0 END), 0) AS month_sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' AND substr(business_date, 1, 7) = ? THEN amount_paise ELSE 0 END), 0) AS prev_month_sales_paise
            FROM transactions
            WHERE user_id = ?
            """,
            (
                today_date.isoformat(),
                yesterday_str,
                (today_date - timedelta(days=6)).isoformat(),
                prev_week_start_str,
                prev_week_end_str,
                today_date.strftime("%Y-%m"),
                prev_month_str,
                user_id,
            ),
        ).fetchone()

        filtered_sales_row = conn.execute(
            f"""
            SELECT
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' THEN amount_paise ELSE 0 END), 0) AS sales_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' AND payment_mode = 'CASH' THEN amount_paise ELSE 0 END), 0) AS cash_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'SALE' AND payment_mode = 'UPI' THEN amount_paise ELSE 0 END), 0) AS upi_paise,
                COALESCE(SUM(CASE WHEN transaction_type = 'CREDIT' THEN amount_paise ELSE 0 END), 0) AS credit_paise,
                COUNT(CASE WHEN transaction_type = 'SALE' THEN 1 END) AS total_orders
            FROM transactions
            WHERE {where_filtered}
            """,
            date_params,
        ).fetchone()

        filtered_exp_row = conn.execute(
            f"SELECT COALESCE(SUM(amount_paise), 0) AS exp_paise FROM expenses WHERE {where_filtered}",
            date_params,
        ).fetchone()

        exp_breakdown_rows = conn.execute(
            f"""
            SELECT category, COALESCE(SUM(amount_paise), 0) AS total_paise, COUNT(*) AS count
            FROM expenses
            WHERE {where_filtered}
            GROUP BY category
            ORDER BY total_paise DESC
            """,
            date_params,
        ).fetchall()

        # Product-wise sales breakdown for all products with sales in filtered range
        product_sales_rows = conn.execute(
            f"""
            SELECT p.id, p.name, p.category, p.unit,
                   COALESCE(SUM(t.amount_paise), 0) AS revenue_paise,
                   COUNT(t.id) AS sale_count
            FROM transactions t
            JOIN products p ON p.id = t.product_id
            WHERE t.user_id = ? AND t.transaction_type = 'SALE'
            {' AND t.business_date >= ?' if date_from else ''}
            {' AND t.business_date <= ?' if date_to else ''}
            GROUP BY p.id
            ORDER BY revenue_paise DESC
            """,
            [user_id, *([date_from] if date_from else []), *([date_to] if date_to else [])],
        ).fetchall()

        top_products_rows = product_sales_rows[:5]

        best_days_rows = conn.execute(
            f"""
            SELECT business_date, COALESCE(SUM(amount_paise), 0) AS sales_paise, COUNT(*) AS txn_count
            FROM transactions
            WHERE {where_filtered} AND transaction_type = 'SALE'
            GROUP BY business_date
            ORDER BY sales_paise DESC
            LIMIT 5
            """,
            date_params,
        ).fetchall()

        # Data availability inspection for accurate profit calculation
        total_txns_count = conn.execute(
            f"SELECT COUNT(*) as cnt FROM transactions WHERE {where_filtered} AND transaction_type = 'SALE'",
            date_params,
        ).fetchone()["cnt"]

        has_any_records = conn.execute(
            f"SELECT (SELECT COUNT(*) FROM transactions WHERE user_id = ?) + (SELECT COUNT(*) FROM expenses WHERE user_id = ?) + (SELECT COUNT(*) FROM products WHERE user_id = ?) AS total_cnt",
            (user_id, user_id, user_id),
        ).fetchone()["total_cnt"] > 0

    daily_map = {str(r["business_date"]): r for r in daily_rows}
    daily_exp_map = {str(r["business_date"]): int(r["expense_paise"]) for r in daily_exp_rows}
    daily_sales = []
    profit_trends = []
    for d in daily_dates:
        r = daily_map.get(d)
        dt = datetime.strptime(d, "%Y-%m-%d")
        s_val = paise_to_rupees(int(r["sales_paise"])) if r else 0.0
        e_val = paise_to_rupees(daily_exp_map.get(d, 0))
        daily_sales.append(
            {
                "date": d,
                "label": dt.strftime("%d %b"),
                "sales": s_val,
                "credit": paise_to_rupees(int(r["credit_paise"])) if r else 0.0,
                "payments": paise_to_rupees(int(r["payments_paise"])) if r else 0.0,
            }
        )
        profit_trends.append(
            {
                "date": d,
                "label": dt.strftime("%d %b"),
                "revenue": s_val,
                "expenses": e_val,
                "profit": round(s_val - e_val, 2),
            }
        )

    weekly_buckets: list[dict[str, Any]] = []
    for idx in range(7, -1, -1):
        end_d = today_date - timedelta(days=idx * 7)
        start_d = end_d - timedelta(days=6)
        weekly_buckets.append(
            {
                "start_date": start_d.isoformat(),
                "end_date": end_d.isoformat(),
                "label": f"{start_d.strftime('%d %b')}–{end_d.strftime('%d %b')}",
                "sales_paise": 0,
                "credit_paise": 0,
                "payments_paise": 0,
            }
        )

    for r in weekly_txn_rows:
        b_date = str(r["business_date"])
        for bucket in weekly_buckets:
            if bucket["start_date"] <= b_date <= bucket["end_date"]:
                t_type = str(r["transaction_type"])
                amt = int(r["amount_paise"])
                if t_type == "SALE":
                    bucket["sales_paise"] += amt
                elif t_type == "CREDIT":
                    bucket["credit_paise"] += amt
                elif t_type == "PAYMENT":
                    bucket["payments_paise"] += amt
                break

    weekly_sales = [
        {
            "start_date": b["start_date"],
            "end_date": b["end_date"],
            "label": b["label"],
            "sales": paise_to_rupees(b["sales_paise"]),
            "credit": paise_to_rupees(b["credit_paise"]),
            "payments": paise_to_rupees(b["payments_paise"]),
        }
        for b in weekly_buckets
    ]

    monthly_map = {str(r["ym"]): r for r in monthly_rows}
    monthly_sales = []
    for ym in months:
        r = monthly_map.get(ym)
        monthly_sales.append(
            {
                "month": ym,
                "label": _month_label(ym),
                "sales": paise_to_rupees(int(r["sales_paise"])) if r else 0.0,
                "credit": paise_to_rupees(int(r["credit_paise"])) if r else 0.0,
                "payments": paise_to_rupees(int(r["payments_paise"])) if r else 0.0,
            }
        )

    customer_balances = sorted(
        [c.model_dump() for c in customers],
        key=lambda item: (-item["outstanding_balance"], item["name"].lower()),
    )

    assert all_sales_row is not None and filtered_sales_row is not None and filtered_exp_row is not None
    filtered_rev = paise_to_rupees(int(filtered_sales_row["sales_paise"]))
    filtered_exp = paise_to_rupees(int(filtered_exp_row["exp_paise"]))
    total_orders = int(filtered_sales_row["total_orders"])
    average_order_value = round(filtered_rev / total_orders, 2) if total_orders > 0 else 0.0

    products = list_products(user_id=user_id, db_path=db_path)
    inventory_valuation = round(sum(p.quantity * p.purchase_price for p in products), 2)
    inventory_retail_value = round(sum(p.quantity * p.selling_price for p in products), 2)
    low_stock_products = [p.model_dump() for p in products if p.stock_status in ("LOW_STOCK", "OUT_OF_STOCK")]
    out_of_stock_products = [p.model_dump() for p in products if p.stock_status == "OUT_OF_STOCK"]

    suppliers = list_suppliers(user_id=user_id, db_path=db_path)
    supplier_liabilities = round(sum(max(0.0, s.pending_balance) for s in suppliers), 2)
    recent_txns = list_transactions(date_from=date_from, date_to=date_to, limit=15, user_id=user_id, db_path=db_path)
    stock_movements = list_stock_movements(limit=20, user_id=user_id, db_path=db_path)

    # Accounting data sufficiency check:
    # If there are zero sales, expenses, and products, profit is marked with insufficient_data flag
    insufficient_profit_data = not has_any_records
    profit_status_text = "Insufficient data" if insufficient_profit_data else f"₹{round(filtered_rev - filtered_exp, 2):,.2f}"

    today_sales_val = paise_to_rupees(int(all_sales_row["today_sales_paise"]))
    yesterday_sales_val = paise_to_rupees(int(all_sales_row["yesterday_sales_paise"]))
    today_change_pct = (
        round(((today_sales_val - yesterday_sales_val) / yesterday_sales_val) * 100, 1)
        if yesterday_sales_val > 0
        else (100.0 if today_sales_val > 0 else 0.0)
    )

    week_sales_val = paise_to_rupees(int(all_sales_row["week_sales_paise"]))
    prev_week_sales_val = paise_to_rupees(int(all_sales_row["prev_week_sales_paise"]))
    week_change_pct = (
        round(((week_sales_val - prev_week_sales_val) / prev_week_sales_val) * 100, 1)
        if prev_week_sales_val > 0
        else (100.0 if week_sales_val > 0 else 0.0)
    )

    month_sales_val = paise_to_rupees(int(all_sales_row["month_sales_paise"]))
    prev_month_sales_val = paise_to_rupees(int(all_sales_row["prev_month_sales_paise"]))
    month_change_pct = (
        round(((month_sales_val - prev_month_sales_val) / prev_month_sales_val) * 100, 1)
        if prev_month_sales_val > 0
        else (100.0 if month_sales_val > 0 else 0.0)
    )

    filtered_cash = paise_to_rupees(int(filtered_sales_row["cash_paise"]))
    filtered_upi = paise_to_rupees(int(filtered_sales_row["upi_paise"]))
    filtered_credit = paise_to_rupees(int(filtered_sales_row["credit_paise"]))
    total_payment_vol = round(filtered_cash + filtered_upi + filtered_credit, 2)

    payment_breakdown = {
        "cash": {
            "amount": filtered_cash,
            "percentage": round((filtered_cash / total_payment_vol) * 100, 1) if total_payment_vol > 0 else 0.0,
        },
        "upi": {
            "amount": filtered_upi,
            "percentage": round((filtered_upi / total_payment_vol) * 100, 1) if total_payment_vol > 0 else 0.0,
        },
        "credit": {
            "amount": filtered_credit,
            "percentage": round((filtered_credit / total_payment_vol) * 100, 1) if total_payment_vol > 0 else 0.0,
        },
        "total_volume": total_payment_vol,
    }

    product_stock_summaries = [
        {
            "id": p.id,
            "name": p.name,
            "category": p.category,
            "unit": p.unit,
            "quantity": p.quantity,
            "purchase_price": p.purchase_price,
            "selling_price": p.selling_price,
            "cost_value": round(p.quantity * p.purchase_price, 2),
            "retail_value": round(p.quantity * p.selling_price, 2),
            "low_stock_threshold": p.low_stock_threshold,
            "stock_status": p.stock_status,
        }
        for p in products
    ]

    return {
        "filter": {
            "preset": filter_preset or "custom",
            "date_from": date_from,
            "date_to": date_to,
        },
        "summary": {
            "today_sales": today_sales_val,
            "yesterday_sales": yesterday_sales_val,
            "today_sales_change_pct": today_change_pct,
            "last_7_days_sales": week_sales_val,
            "previous_week_sales": prev_week_sales_val,
            "weekly_sales_change_pct": week_change_pct,
            "current_month_sales": month_sales_val,
            "previous_month_sales": prev_month_sales_val,
            "monthly_sales_change_pct": month_change_pct,
            "all_time_sales": paise_to_rupees(int(all_sales_row["total_sales_paise"])),
            "total_credit_issued": total_credit_issued,
            "total_payments_received": total_payments_received,
            "total_outstanding_credit": total_outstanding_credit,
            "inventory_valuation": inventory_valuation,
            "inventory_retail_value": inventory_retail_value,
            "supplier_liabilities": supplier_liabilities,
            "filtered_revenue": filtered_rev,
            "filtered_cash_sales": filtered_cash,
            "filtered_upi_sales": filtered_upi,
            "filtered_credit_sales": filtered_credit,
            "payment_breakdown": payment_breakdown,
            "filtered_expenses": filtered_exp,
            "filtered_estimated_profit": round(filtered_rev - filtered_exp, 2),
            "estimated_profit": round(filtered_rev - filtered_exp, 2),
            "profit_status": profit_status_text,
            "has_insufficient_data": insufficient_profit_data,
            "total_orders": total_orders,
            "average_order_value": average_order_value,
        },
        "sales_report": {
            "total_revenue": filtered_rev,
            "total_orders": total_orders,
            "average_order_value": average_order_value,
            "cash_breakdown": paise_to_rupees(int(filtered_sales_row["cash_paise"])),
            "upi_breakdown": paise_to_rupees(int(filtered_sales_row["upi_paise"])),
            "credit_breakdown": paise_to_rupees(int(filtered_sales_row["credit_paise"])),
            "payment_breakdown": payment_breakdown,
            "product_sales": [
                {
                    "product_id": int(r["id"]),
                    "product_name": str(r["name"]),
                    "category": str(r["category"]),
                    "unit": str(r["unit"]),
                    "revenue": paise_to_rupees(int(r["revenue_paise"])),
                    "sale_count": int(r["sale_count"]),
                }
                for r in product_sales_rows
            ],
            "best_selling_products": [
                {
                    "id": int(r["id"]),
                    "name": str(r["name"]),
                    "category": str(r["category"]),
                    "revenue": paise_to_rupees(int(r["revenue_paise"])),
                    "sale_count": int(r["sale_count"]),
                }
                for r in top_products_rows
            ],
        },
        "expense_and_profit_report": {
            "revenue": filtered_rev,
            "operating_expenses": filtered_exp,
            "estimated_profit": round(filtered_rev - filtered_exp, 2),
            "profit_status": profit_status_text,
            "insufficient_data": insufficient_profit_data,
            "documentation": "Estimated Profit = Confirmed Sales Revenue - Operating Expenses (excluding asset purchase investments).",
            "expense_breakdown": [
                {
                    "category": str(r["category"]),
                    "amount": paise_to_rupees(int(r["total_paise"])),
                    "count": int(r["count"]),
                }
                for r in exp_breakdown_rows
            ],
        },
        "customer_supplier_report": {
            "total_customer_credit": total_outstanding_credit,
            "customer_balances": customer_balances,
            "total_supplier_liabilities": supplier_liabilities,
            "supplier_balances": [s.model_dump() for s in suppliers],
        },
        "inventory_report": {
            "current_stock_value": inventory_valuation,
            "retail_stock_value": inventory_retail_value,
            "total_products": len(products),
            "low_stock_products": low_stock_products,
            "low_stock_count": len(low_stock_products),
            "out_of_stock_products": out_of_stock_products,
            "out_of_stock_count": len(out_of_stock_products),
            "stock_movement_history": [sm.model_dump() for sm in stock_movements],
            "product_stock_summaries": product_stock_summaries,
        },
        "daily_sales": daily_sales,
        "weekly_sales": weekly_sales,
        "monthly_sales": monthly_sales,
        "profit_trends": profit_trends,
        "expense_breakdown": [
            {
                "category": str(r["category"]),
                "amount": paise_to_rupees(int(r["total_paise"])),
                "count": int(r["count"]),
            }
            for r in exp_breakdown_rows
        ],
        "most_sold_products": [
            {
                "id": int(r["id"]),
                "name": str(r["name"]),
                "category": str(r["category"]),
                "revenue": paise_to_rupees(int(r["revenue_paise"])),
                "sale_count": int(r["sale_count"]),
            }
            for r in top_products_rows
        ],
        "best_performing_days": [
            {
                "date": str(r["business_date"]),
                "label": datetime.strptime(str(r["business_date"]), "%Y-%m-%d").strftime("%d %b %Y"),
                "sales": paise_to_rupees(int(r["sales_paise"])),
                "txn_count": int(r["txn_count"]),
            }
            for r in best_days_rows
        ],
        "customer_balances": customer_balances,
        "supplier_balances": [s.model_dump() for s in suppliers],
        "recent_transactions": [t.model_dump() for t in recent_txns],
    }


def get_notifications(user_id: int = 1, db_path: Path | None = None) -> dict[str, Any]:
    """Generate database-backed reminders and operational alerts."""
    settings = get_settings(user_id=user_id, db_path=db_path)
    dash = get_dashboard_summary(user_id=user_id, db_path=db_path)
    customers = list_customers(only_outstanding=True, user_id=user_id, db_path=db_path)
    suppliers = list_suppliers(user_id=user_id, db_path=db_path)
    products = list_products(user_id=user_id, db_path=db_path)

    items: list[dict[str, Any]] = []

    if settings.get("notify_udhaar_reminders", True):
        for c in sorted(customers, key=lambda x: -x.outstanding_balance)[:5]:
            items.append(
                {
                    "id": f"udhaar-{c.id}",
                    "type": "UDHAAR_REMINDER",
                    "severity": "warning",
                    "title": f"Payment reminder: {c.name}",
                    "message": f"{c.name} has ₹{c.outstanding_balance:,.0f} outstanding udhaar.",
                    "target_tab": "customers",
                    "action_label": "Record Payment",
                    "customer_id": c.id,
                    "customer_name": c.name,
                    "amount": c.outstanding_balance,
                }
            )

    if settings.get("notify_low_stock", True):
        for p in products:
            if p.stock_status == "OUT_OF_STOCK":
                items.append(
                    {
                        "id": f"stock-out-{p.id}",
                        "type": "OUT_OF_STOCK",
                        "severity": "critical",
                        "title": f"Out of stock: {p.name}",
                        "message": f"{p.name} has 0 {p.unit} remaining. Restock immediately.",
                        "target_tab": "inventory",
                        "action_label": "Update Stock",
                    }
                )
            elif p.stock_status == "LOW_STOCK":
                items.append(
                    {
                        "id": f"stock-low-{p.id}",
                        "type": "LOW_STOCK",
                        "severity": "warning",
                        "title": f"Low stock: {p.name}",
                        "message": f"Only {p.quantity} {p.unit} left (alert threshold: {p.low_stock_threshold} {p.unit}).",
                        "target_tab": "inventory",
                        "action_label": "Restock",
                    }
                )

    if settings.get("notify_supplier_due", True):
        for s in suppliers:
            if s.pending_balance > 0:
                items.append(
                    {
                        "id": f"supplier-{s.id}",
                        "type": "SUPPLIER_DUE",
                        "severity": "info",
                        "title": f"Supplier payment due: {s.name}",
                        "message": f"Pending balance of ₹{s.pending_balance:,.0f} payable to {s.name}.",
                        "target_tab": "suppliers",
                        "action_label": "Pay Supplier",
                    }
                )

    if settings.get("notify_daily_summary", True):
        items.append(
            {
                "id": f"daily-summary-{dash['today_date']}",
                "type": "DAILY_SUMMARY",
                "severity": "success",
                "title": "Today's Business Summary",
                "message": (
                    f"Sales: ₹{dash['today_sales']:,.0f} · Expenses: ₹{dash['today_expenses']:,.0f} · "
                    f"Est. Profit: ₹{dash['estimated_daily_profit']:,.0f}"
                ),
                "target_tab": "reports",
                "action_label": "View Reports",
            }
        )

    return {"count": len(items), "notifications": items}


def get_settings(user_id: int = 1, db_path: Path | None = None) -> dict[str, Any]:
    with get_readonly_connection(db_path) as conn:
        rows = conn.execute(
            "SELECT key, value FROM settings WHERE user_id = ?",
            (user_id,),
        ).fetchall()
        user_row = conn.execute(
            "SELECT shop_name, shop_address, business_category, preferred_language FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
    raw = {str(r["key"]): str(r["value"]) for r in rows}
    ui_lang = raw.get("speech_language") or (str(user_row["preferred_language"]) if user_row else "en-IN")
    voice_lang = raw.get("voice_language") or ui_lang
    return {
        "shop_name": raw.get("shop_name") or (str(user_row["shop_name"]) if user_row else "My Kirana Store"),
        "shop_address": str(user_row["shop_address"] or "") if user_row else "",
        "business_category": str(user_row["business_category"] or "Kirana & General Store") if user_row else "Kirana & General Store",
        "speech_language": ui_lang,
        "voice_language": voice_lang,
        "auto_speak": raw.get("auto_speak", "true").lower() == "true",
        "dark_mode": raw.get("dark_mode", "false").lower() == "true",
        "currency": "INR",
        "notify_low_stock": raw.get("notify_low_stock", "true").lower() == "true",
        "notify_udhaar_reminders": raw.get("notify_udhaar_reminders", "true").lower() == "true",
        "notify_supplier_due": raw.get("notify_supplier_due", "true").lower() == "true",
        "notify_daily_summary": raw.get("notify_daily_summary", "true").lower() == "true",
    }


def update_settings(
    shop_name: str | None = None,
    shop_address: str | None = None,
    business_category: str | None = None,
    speech_language: str | None = None,
    voice_language: str | None = None,
    auto_speak: bool | None = None,
    dark_mode: bool | None = None,
    notify_low_stock: bool | None = None,
    notify_udhaar_reminders: bool | None = None,
    notify_supplier_due: bool | None = None,
    notify_daily_summary: bool | None = None,
    user_id: int = 1,
    db_path: Path | None = None,
) -> dict[str, Any]:
    ts = now_ist().isoformat()
    updates: dict[str, str] = {}
    if shop_name is not None:
        cleaned = " ".join(shop_name.split()).strip()
        if cleaned:
            updates["shop_name"] = cleaned
    if speech_language is not None:
        updates["speech_language"] = speech_language
    if voice_language is not None:
        updates["voice_language"] = voice_language
    if auto_speak is not None:
        updates["auto_speak"] = "true" if auto_speak else "false"
    if dark_mode is not None:
        updates["dark_mode"] = "true" if dark_mode else "false"
    if notify_low_stock is not None:
        updates["notify_low_stock"] = "true" if notify_low_stock else "false"
    if notify_udhaar_reminders is not None:
        updates["notify_udhaar_reminders"] = "true" if notify_udhaar_reminders else "false"
    if notify_supplier_due is not None:
        updates["notify_supplier_due"] = "true" if notify_supplier_due else "false"
    if notify_daily_summary is not None:
        updates["notify_daily_summary"] = "true" if notify_daily_summary else "false"

    with get_connection(db_path) as conn:
        ensure_default_settings(conn, user_id)
        for k, v in updates.items():
            conn.execute(
                """
                INSERT INTO settings (user_id, key, value, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(user_id, key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = excluded.updated_at
                """,
                (user_id, k, v, ts),
            )
        if any(x is not None for x in (shop_name, shop_address, business_category, speech_language)):
            user_row = conn.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
            if user_row is not None:
                conn.execute(
                    """
                    UPDATE users
                    SET shop_name = ?, shop_address = ?, business_category = ?, preferred_language = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (
                        updates.get("shop_name", str(user_row["shop_name"])),
                        shop_address if shop_address is not None else str(user_row["shop_address"]),
                        business_category if business_category is not None else str(user_row["business_category"]),
                        speech_language if speech_language is not None else str(user_row["preferred_language"]),
                        ts,
                        user_id,
                    ),
                )
    return get_settings(user_id=user_id, db_path=db_path)


def export_report_csv(
    report_type: str = "sales",
    date_from: str | None = None,
    date_to: str | None = None,
    filter_preset: str | None = None,
    user_id: int = 1,
    db_path: Path | None = None,
) -> tuple[str, str]:
    """
    Generate an RFC-4180 compliant CSV export with official HISARO metadata header.
    Returns (filename, csv_text).
    """
    now = now_ist()
    reports = get_reports_summary(
        date_from=date_from,
        date_to=date_to,
        filter_preset=filter_preset,
        user_id=user_id,
        db_path=db_path,
    )

    with get_readonly_connection(db_path) as conn:
        user_row = conn.execute("SELECT shop_name, full_name, gstin FROM users WHERE id = ?", (user_id,)).fetchone()
        shop_name = str(user_row["shop_name"]) if user_row else "My Kirana Store"

    date_range_label = (
        f"{date_from or 'Start'} to {date_to or 'Today'}"
        if (date_from or date_to)
        else (filter_preset or "All Time")
    )
    gen_time = now.strftime("%Y-%m-%d %H:%M:%S IST")

    titles = {
        "sales": "Sales & Orders Report",
        "expenses": "Operating Expenses Report",
        "profit": "Profit & Loss Summary Report",
        "customers": "Customer Ledger & Udhaar Balances Report",
        "suppliers": "Supplier Purchases & Balances Report",
        "inventory": "Inventory Valuation & Stock Report",
    }
    title = titles.get(report_type, "Business Report")
    filename = f"hisaro_{report_type}_{now.strftime('%Y%m%d_%H%M%S')}.csv"

    output = io.StringIO()
    writer = csv.writer(output, lineterminator="\n")

    # Header branding
    writer.writerow(["# HISARO - Kirana AI Bookkeeping & Voice Assistant"])
    writer.writerow([f"# Shop Name: {shop_name}"])
    writer.writerow([f"# Report Title: {title}"])
    writer.writerow([f"# Date Range: {date_range_label}"])
    writer.writerow([f"# Generated At: {gen_time}"])
    writer.writerow([])

    if report_type == "sales":
        writer.writerow(["Order ID", "Business Date", "Created At", "Customer", "Product", "Payment Mode", "Amount (INR)", "Description"])
        txns = list_transactions(date_from=date_from, date_to=date_to, user_id=user_id, db_path=db_path)
        sales_txns = [t for t in txns if t.transaction_type == TransactionType.SALE]
        prod_map = {p.id: p.name for p in list_products(user_id=user_id, db_path=db_path)}
        for t in sales_txns:
            p_name = prod_map.get(t.product_id, "General Sale") if t.product_id else "General Sale"
            writer.writerow([
                t.id,
                t.business_date,
                t.created_at,
                t.customer_name or "Cash Walk-in",
                p_name,
                t.payment_mode or "CASH",
                f"{t.amount:.2f}",
                t.description or "",
            ])
        writer.writerow([])
        writer.writerow(["Total Orders", len(sales_txns)])
        writer.writerow(["Total Revenue (INR)", f"{reports['sales_report']['total_revenue']:.2f}"])
        writer.writerow(["Cash Sales (INR)", f"{reports['sales_report']['cash_breakdown']:.2f}"])
        writer.writerow(["UPI Sales (INR)", f"{reports['sales_report']['upi_breakdown']:.2f}"])

    elif report_type == "expenses":
        writer.writerow(["Expense ID", "Business Date", "Category", "Payment Mode", "Amount (INR)", "Description"])
        exps = list_expenses(date_from=date_from, date_to=date_to, user_id=user_id, db_path=db_path)
        for e in exps:
            writer.writerow([
                e.id,
                e.business_date,
                e.category,
                e.payment_mode,
                f"{e.amount:.2f}",
                e.description or "",
            ])
        writer.writerow([])
        writer.writerow(["Total Expenses (INR)", f"{reports['summary']['filtered_expenses']:.2f}"])

    elif report_type == "profit":
        writer.writerow(["Date", "Day", "Sales Revenue (INR)", "Operating Expenses (INR)", "Estimated Net Profit (INR)"])
        for p in reports["profit_trends"]:
            writer.writerow([
                p["date"],
                p["label"],
                f"{p['revenue']:.2f}",
                f"{p['expenses']:.2f}",
                f"{p['profit']:.2f}",
            ])
        writer.writerow([])
        writer.writerow(["Filtered Revenue (INR)", f"{reports['summary']['filtered_revenue']:.2f}"])
        writer.writerow(["Filtered Expenses (INR)", f"{reports['summary']['filtered_expenses']:.2f}"])
        writer.writerow(["Net Estimated Profit (INR)", f"{reports['summary']['filtered_estimated_profit']:.2f}"])
        writer.writerow(["Profit Status", reports["summary"]["profit_status"]])

    elif report_type == "customers":
        writer.writerow(["Customer ID", "Customer Name", "Phone", "Address", "Total Credit (INR)", "Total Payments (INR)", "Outstanding Udhaar (INR)", "Status", "Last Transaction Date"])
        for c in reports["customer_balances"]:
            writer.writerow([
                c["id"],
                c["name"],
                c["phone"],
                c["address"],
                f"{c['total_credit']:.2f}",
                f"{c['total_payments']:.2f}",
                f"{c['outstanding_balance']:.2f}",
                c["payment_status"],
                c["last_transaction_date"] or "N/A",
            ])
        writer.writerow([])
        writer.writerow(["Total Customer Credit Issued (INR)", f"{reports['summary']['total_credit_issued']:.2f}"])
        writer.writerow(["Total Payments Collected (INR)", f"{reports['summary']['total_payments_received']:.2f}"])
        writer.writerow(["Total Outstanding Udhaar (INR)", f"{reports['summary']['total_outstanding_credit']:.2f}"])

    elif report_type == "suppliers":
        writer.writerow(["Supplier ID", "Supplier Name", "Phone", "Address", "Category", "Total Purchases (INR)", "Total Paid (INR)", "Outstanding Liabilities (INR)"])
        for s in reports["customer_supplier_report"]["supplier_balances"]:
            writer.writerow([
                s["id"],
                s["name"],
                s["phone"],
                s["address"],
                s["category"],
                f"{s['total_purchases']:.2f}",
                f"{s['total_paid']:.2f}",
                f"{s['pending_balance']:.2f}",
            ])
        writer.writerow([])
        writer.writerow(["Total Supplier Liabilities (INR)", f"{reports['summary']['supplier_liabilities']:.2f}"])

    elif report_type == "inventory":
        writer.writerow(["Product ID", "Product Name", "Category", "Unit", "Current Stock", "Purchase Price (INR)", "Selling Price (INR)", "Cost Valuation (INR)", "Retail Valuation (INR)", "Threshold", "Stock Status"])
        for p in reports["inventory_report"]["product_stock_summaries"]:
            writer.writerow([
                p["id"],
                p["name"],
                p["category"],
                p["unit"],
                p["quantity"],
                f"{p['purchase_price']:.2f}",
                f"{p['selling_price']:.2f}",
                f"{p['cost_value']:.2f}",
                f"{p['retail_value']:.2f}",
                p["low_stock_threshold"],
                p["stock_status"],
            ])
        writer.writerow([])
        writer.writerow(["Total Inventory Valuation at Cost (INR)", f"{reports['summary']['inventory_valuation']:.2f}"])
        writer.writerow(["Total Inventory Valuation at Retail (INR)", f"{reports['summary']['inventory_retail_value']:.2f}"])
        writer.writerow(["Low Stock Products Count", reports["inventory_report"]["low_stock_count"]])
        writer.writerow(["Out of Stock Products Count", reports["inventory_report"]["out_of_stock_count"]])

    return filename, output.getvalue()
