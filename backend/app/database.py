"""SQLite database connection management, schema initialization, and user-scoped helpers."""

from __future__ import annotations

import hashlib
import os
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path
from typing import Iterator
from zoneinfo import ZoneInfo

import bcrypt

IST = ZoneInfo("Asia/Kolkata")
DEFAULT_DB_PATH = Path(__file__).resolve().parent.parent / "data" / "hisaro.db"


def get_db_path() -> Path:
    """Return configured SQLite database path."""
    env_path = os.environ.get("HISARO_DB_PATH")
    if env_path:
        return Path(env_path)
    return DEFAULT_DB_PATH


def now_ist() -> datetime:
    """Return current timezone-aware datetime in IST (Asia/Kolkata)."""
    return datetime.now(IST)


def hash_password(password: str, salt: str | None = None) -> str:
    """Hash a password using bcrypt (12 rounds) with cryptographically secure salt."""
    pw_bytes = password.encode("utf-8")
    salt_bytes = bcrypt.gensalt(rounds=12)
    return bcrypt.hashpw(pw_bytes, salt_bytes).decode("utf-8")


def verify_password(password: str, stored_hash: str) -> bool:
    """Verify a password against stored bcrypt hash or legacy PBKDF2 hash."""
    if not stored_hash or not isinstance(stored_hash, str):
        return False
    pw_bytes = password.encode("utf-8")
    # Bcrypt format ($2b$, $2a$, or $2y$)
    if stored_hash.startswith(("$2b$", "$2a$", "$2y$")):
        try:
            return bcrypt.checkpw(pw_bytes, stored_hash.encode("utf-8"))
        except Exception:
            return False
    # Legacy PBKDF2 format: salt$digest
    if "$" in stored_hash:
        salt, _ = stored_hash.split("$", 1)
        digest = hashlib.pbkdf2_hmac(
            "sha256",
            pw_bytes,
            salt.encode("utf-8"),
            120_000,
        ).hex()
        return secrets.compare_digest(f"{salt}${digest}", stored_hash)
    return False


def connect(db_path: Path | None = None) -> sqlite3.Connection:
    """Open a SQLite connection configured with row factory and integrity pragmas."""
    target = db_path or get_db_path()
    if str(target) != ":memory:":
        target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), check_same_thread=False, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    conn.execute("PRAGMA synchronous = NORMAL;")
    conn.execute("PRAGMA secure_delete = ON;")
    return conn


@contextmanager
def get_connection(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    """Yield a SQLite connection inside an explicit transaction."""
    conn = connect(db_path)
    try:
        conn.execute("BEGIN IMMEDIATE;")
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


@contextmanager
def get_readonly_connection(db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    """Yield a SQLite connection for read queries."""
    conn = connect(db_path)
    try:
        yield conn
    finally:
        conn.close()


def _column_exists(conn: sqlite3.Connection, table: str, column: str) -> bool:
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return any(str(r["name"]) == column for r in rows)


def ensure_default_settings(conn: sqlite3.Connection, user_id: int, shop_name: str = "My Kirana Store", language: str = "en-IN") -> None:
    """Create default settings rows for a user if absent."""
    ts = now_ist().isoformat()
    defaults = {
        "shop_name": shop_name,
        "speech_language": language,
        "auto_speak": "true",
        "dark_mode": "false",
        "currency": "INR",
        "notify_low_stock": "true",
        "notify_udhaar_reminders": "true",
        "notify_supplier_due": "true",
        "notify_daily_summary": "true",
    }
    for key, value in defaults.items():
        conn.execute(
            """
            INSERT OR IGNORE INTO settings (user_id, key, value, updated_at)
            VALUES (?, ?, ?, ?)
            """,
            (user_id, key, value, ts),
        )


def init_db(db_path: Path | None = None) -> None:
    """Initialize all database tables, indexes, migrations, and default demo user."""
    with get_connection(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                full_name TEXT NOT NULL,
                phone TEXT NOT NULL DEFAULT '',
                email TEXT NOT NULL DEFAULT '',
                password_hash TEXT NOT NULL DEFAULT '',
                shop_name TEXT NOT NULL DEFAULT 'My Kirana Store',
                shop_address TEXT NOT NULL DEFAULT '',
                business_category TEXT NOT NULL DEFAULT 'Kirana & General Store',
                gstin TEXT NOT NULL DEFAULT '',
                preferred_language TEXT NOT NULL DEFAULT 'en-IN',
                hinglish_enabled INTEGER NOT NULL DEFAULT 1,
                opening_cash_paise INTEGER NOT NULL DEFAULT 0,
                onboarding_completed INTEGER NOT NULL DEFAULT 0,
                auth_provider TEXT NOT NULL DEFAULT 'email',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS sessions (
                token TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                created_at TEXT NOT NULL,
                expires_at TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS customers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                name_normalized TEXT NOT NULL,
                phone TEXT NOT NULL DEFAULT '',
                address TEXT NOT NULL DEFAULT '',
                notes TEXT NOT NULL DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS products (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                name_normalized TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT 'Groceries',
                unit TEXT NOT NULL DEFAULT 'kg',
                purchase_price_paise INTEGER NOT NULL DEFAULT 0,
                selling_price_paise INTEGER NOT NULL DEFAULT 0,
                quantity REAL NOT NULL DEFAULT 0,
                low_stock_threshold REAL NOT NULL DEFAULT 5,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE UNIQUE INDEX IF NOT EXISTS idx_products_user_name
                ON products(user_id, name_normalized);

            CREATE TABLE IF NOT EXISTS stock_movements (
                id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
                product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                delta_quantity REAL NOT NULL,
                previous_quantity REAL NOT NULL,
                new_quantity REAL NOT NULL,
                movement_type TEXT NOT NULL CHECK(movement_type IN ('ADD', 'DEDUCT', 'SALE', 'INITIAL')),
                reason TEXT NOT NULL DEFAULT '',
                source TEXT NOT NULL DEFAULT 'MANUAL',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS transactions (
                id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
                customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE,
                product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
                transaction_type TEXT NOT NULL CHECK(transaction_type IN ('CREDIT', 'PAYMENT', 'SALE', 'ADJUSTMENT')),
                payment_mode TEXT NOT NULL DEFAULT 'CASH' CHECK(payment_mode IN ('CASH', 'UPI', 'CREDIT')),
                amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
                description TEXT NOT NULL DEFAULT '',
                idempotency_key TEXT UNIQUE,
                source TEXT NOT NULL DEFAULT 'MANUAL' CHECK(source IN ('VOICE', 'MANUAL')),
                business_date TEXT NOT NULL,
                created_at TEXT NOT NULL,
                adjustment_type TEXT NOT NULL DEFAULT '',
                adjustment_reason TEXT NOT NULL DEFAULT ''
            );

            CREATE TABLE IF NOT EXISTS expenses (
                id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
                category TEXT NOT NULL DEFAULT 'Other',
                amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
                description TEXT NOT NULL DEFAULT '',
                payment_mode TEXT NOT NULL DEFAULT 'CASH' CHECK(payment_mode IN ('CASH', 'UPI', 'BANK')),
                idempotency_key TEXT,
                source TEXT NOT NULL DEFAULT 'MANUAL' CHECK(source IN ('VOICE', 'MANUAL')),
                business_date TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS suppliers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
                name TEXT NOT NULL,
                name_normalized TEXT NOT NULL,
                phone TEXT NOT NULL DEFAULT '',
                address TEXT NOT NULL DEFAULT '',
                category TEXT NOT NULL DEFAULT 'Wholesale Distributor',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE UNIQUE INDEX IF NOT EXISTS idx_suppliers_user_name
                ON suppliers(user_id, name_normalized);

            CREATE TABLE IF NOT EXISTS supplier_transactions (
                id TEXT PRIMARY KEY,
                user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
                supplier_id INTEGER NOT NULL REFERENCES suppliers(id) ON DELETE CASCADE,
                txn_type TEXT NOT NULL CHECK(txn_type IN ('PURCHASE', 'PAYMENT')),
                amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
                description TEXT NOT NULL DEFAULT '',
                idempotency_key TEXT,
                business_date TEXT NOT NULL,
                created_at TEXT NOT NULL
            );
            """
        )

        # Migrate legacy tables if upgrading an existing local SQLite DB
        if not _column_exists(conn, "sessions", "expires_at"):
            conn.execute("ALTER TABLE sessions ADD COLUMN expires_at TEXT NOT NULL DEFAULT '';")
        if not _column_exists(conn, "users", "gstin"):
            conn.execute("ALTER TABLE users ADD COLUMN gstin TEXT NOT NULL DEFAULT '';")
        if not _column_exists(conn, "users", "hinglish_enabled"):
            conn.execute("ALTER TABLE users ADD COLUMN hinglish_enabled INTEGER NOT NULL DEFAULT 1;")
        if not _column_exists(conn, "customers", "user_id"):
            conn.execute("ALTER TABLE customers ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1;")
        if not _column_exists(conn, "customers", "address"):
            conn.execute("ALTER TABLE customers ADD COLUMN address TEXT NOT NULL DEFAULT '';")
        if not _column_exists(conn, "transactions", "user_id"):
            conn.execute("ALTER TABLE transactions ADD COLUMN user_id INTEGER NOT NULL DEFAULT 1;")
        if not _column_exists(conn, "transactions", "payment_mode"):
            conn.execute("ALTER TABLE transactions ADD COLUMN payment_mode TEXT NOT NULL DEFAULT 'CASH';")
        if not _column_exists(conn, "transactions", "product_id"):
            conn.execute("ALTER TABLE transactions ADD COLUMN product_id INTEGER;")
        if not _column_exists(conn, "transactions", "adjustment_type"):
            conn.execute("ALTER TABLE transactions ADD COLUMN adjustment_type TEXT NOT NULL DEFAULT '';")
        if not _column_exists(conn, "transactions", "adjustment_reason"):
            conn.execute("ALTER TABLE transactions ADD COLUMN adjustment_reason TEXT NOT NULL DEFAULT '';")

        # Ensure transactions table CHECK constraint supports ADJUSTMENT
        txn_sql_row = conn.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name='transactions'").fetchone()
        if txn_sql_row and "ADJUSTMENT" not in (txn_sql_row[0] or ""):
            conn.execute("PRAGMA foreign_keys = OFF;")
            conn.execute(
                """
                CREATE TABLE transactions_migrated (
                    id TEXT PRIMARY KEY,
                    user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
                    customer_id INTEGER REFERENCES customers(id) ON DELETE CASCADE,
                    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
                    transaction_type TEXT NOT NULL CHECK(transaction_type IN ('CREDIT', 'PAYMENT', 'SALE', 'ADJUSTMENT')),
                    payment_mode TEXT NOT NULL DEFAULT 'CASH' CHECK(payment_mode IN ('CASH', 'UPI', 'CREDIT')),
                    amount_paise INTEGER NOT NULL CHECK(amount_paise > 0),
                    description TEXT NOT NULL DEFAULT '',
                    idempotency_key TEXT UNIQUE,
                    source TEXT NOT NULL DEFAULT 'MANUAL' CHECK(source IN ('VOICE', 'MANUAL')),
                    business_date TEXT NOT NULL,
                    created_at TEXT NOT NULL,
                    adjustment_type TEXT NOT NULL DEFAULT '',
                    adjustment_reason TEXT NOT NULL DEFAULT ''
                );
                """
            )
            conn.execute(
                """
                INSERT INTO transactions_migrated (
                    id, user_id, customer_id, product_id, transaction_type, payment_mode,
                    amount_paise, description, idempotency_key, source, business_date, created_at,
                    adjustment_type, adjustment_reason
                )
                SELECT
                    id,
                    user_id,
                    customer_id,
                    product_id,
                    transaction_type,
                    payment_mode,
                    amount_paise,
                    description,
                    idempotency_key,
                    source,
                    business_date,
                    created_at,
                    COALESCE(adjustment_type, ''),
                    COALESCE(adjustment_reason, '')
                FROM transactions;
                """
            )
            conn.execute("DROP TABLE transactions;")
            conn.execute("ALTER TABLE transactions_migrated RENAME TO transactions;")
            conn.execute("PRAGMA foreign_keys = ON;")
        if not _column_exists(conn, "expenses", "idempotency_key"):
            conn.execute("ALTER TABLE expenses ADD COLUMN idempotency_key TEXT;")
        if not _column_exists(conn, "supplier_transactions", "idempotency_key"):
            conn.execute("ALTER TABLE supplier_transactions ADD COLUMN idempotency_key TEXT;")
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_expenses_idempotency ON expenses(idempotency_key) WHERE idempotency_key IS NOT NULL;"
        )
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_supplier_txns_idempotency ON supplier_transactions(idempotency_key) WHERE idempotency_key IS NOT NULL;"
        )

        # Ensure default demo user (id=1) exists BEFORE migrating settings/FK references
        ts = now_ist().isoformat()
        demo_user = conn.execute("SELECT id FROM users WHERE id = 1").fetchone()
        if demo_user is None:
            conn.execute(
                """
                INSERT INTO users (
                    id, full_name, phone, email, password_hash,
                    shop_name, shop_address, business_category,
                    preferred_language, opening_cash_paise, onboarding_completed,
                    auth_provider, created_at, updated_at
                )
                VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'demo', ?, ?)
                """,
                (
                    "Rajesh Gupta",
                    "9876543210",
                    "demo@hisaro.in",
                    hash_password("demo1234"),
                    "Gupta Kirana & General Store",
                    "Shop 14, Main Market, Sector 7",
                    "Kirana & General Store",
                    "en-IN",
                    1500000,
                    ts,
                    ts,
                ),
            )

        # Rebuild settings table if legacy schema lacked user_id
        settings_exists = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name='settings'"
        ).fetchone()
        if settings_exists and not _column_exists(conn, "settings", "user_id"):
            legacy_rows = conn.execute("SELECT key, value, updated_at FROM settings").fetchall()
            conn.execute("DROP TABLE settings;")
            conn.execute(
                """
                CREATE TABLE settings (
                    user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
                    key TEXT NOT NULL,
                    value TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (user_id, key)
                );
                """
            )
            for row in legacy_rows:
                conn.execute(
                    "INSERT OR IGNORE INTO settings (user_id, key, value, updated_at) VALUES (1, ?, ?, ?)",
                    (row["key"], row["value"], row["updated_at"]),
                )
        elif not settings_exists:
            conn.execute(
                """
                CREATE TABLE settings (
                    user_id INTEGER NOT NULL DEFAULT 1 REFERENCES users(id) ON DELETE CASCADE,
                    key TEXT NOT NULL,
                    value TEXT NOT NULL,
                    updated_at TEXT NOT NULL,
                    PRIMARY KEY (user_id, key)
                );
                """
            )

        # Ensure per-user unique customer name index
        conn.execute("DROP INDEX IF EXISTS idx_customers_name_normalized;")
        conn.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_customers_user_name ON customers(user_id, name_normalized);"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_transactions_customer_id ON transactions(customer_id);"
        )
        conn.execute(
            "CREATE INDEX IF NOT EXISTS idx_transactions_user_date ON transactions(user_id, business_date);"
        )

        ensure_default_settings(conn, 1, shop_name="Gupta Kirana & General Store", language="en-IN")

        # Migrate existing plaintext customer notes to AES-256-GCM encryption
        from app.services.crypto import encrypt_string, is_encrypted

        if _column_exists(conn, "customers", "notes"):
            unenc_rows = conn.execute(
                "SELECT id, notes FROM customers WHERE notes != '' AND notes NOT LIKE 'enc:%'"
            ).fetchall()
            for u_row in unenc_rows:
                raw_n = str(u_row["notes"] or "")
                if raw_n and not is_encrypted(raw_n):
                    conn.execute(
                        "UPDATE customers SET notes = ? WHERE id = ?",
                        (encrypt_string(raw_n), u_row["id"]),
                    )
