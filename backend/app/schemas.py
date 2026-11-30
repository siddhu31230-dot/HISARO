"""Pydantic request and response models for HISARO API."""

from __future__ import annotations

import math
import re
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator

from app.services.languages import normalize_bcp47


class TransactionType(str, Enum):
    CREDIT = "CREDIT"
    PAYMENT = "PAYMENT"
    SALE = "SALE"
    ADJUSTMENT = "ADJUSTMENT"
    QUERY = "QUERY"
    UNKNOWN = "UNKNOWN"

class PaymentMode(str, Enum):
    CASH = "CASH"
    UPI = "UPI"
    CREDIT = "CREDIT"


class TransactionSource(str, Enum):
    VOICE = "VOICE"
    MANUAL = "MANUAL"


def _normalize_whitespace(value: str) -> str:
    return re.sub(r"\s+", " ", value).strip()


def _validate_phone_str(value: str) -> str:
    cleaned = value.strip()
    if not cleaned:
        return ""
    digits = re.sub(r"[\s\-\(\)\+]", "", cleaned)
    if not digits.isdigit() or not (7 <= len(digits) <= 15):
        raise ValueError("Phone number must contain 7 to 15 digits.")
    return cleaned


_GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$")


def _validate_gstin_str(value: str | None) -> str:
    if value is None:
        return ""
    cleaned = value.strip().upper()
    if not cleaned:
        return ""
    if not _GSTIN_RE.match(cleaned):
        raise ValueError("GSTIN must be a valid 15-character code (e.g., 27AAPFU0939F1ZV).")
    return cleaned


# --- Auth & Onboarding ---


class SignupRequest(BaseModel):
    full_name: str = Field(..., min_length=2, max_length=80)
    phone: str = Field(..., min_length=7, max_length=20)
    email: str = Field(..., min_length=4, max_length=120)
    password: str = Field(..., min_length=6, max_length=100)
    shop_name: str = Field(..., min_length=2, max_length=100)
    shop_address: str = Field(default="", max_length=200)
    preferred_language: str = Field(default="en-IN", max_length=20)
    business_category: str = Field(default="Kirana & General Store", max_length=80)

    @field_validator("preferred_language")
    @classmethod
    def validate_lang(cls, v: str) -> str:
        return normalize_bcp47(v)

    @field_validator("full_name", "shop_name", "shop_address", "business_category")
    @classmethod
    def clean_text(cls, v: str) -> str:
        return _normalize_whitespace(v)

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        return _validate_phone_str(v)

    @field_validator("email")
    @classmethod
    def validate_email(cls, v: str) -> str:
        cleaned = v.strip().lower()
        if "@" not in cleaned or "." not in cleaned.split("@")[-1]:
            raise ValueError("Please enter a valid email address.")
        return cleaned


class EmailLoginRequest(BaseModel):
    email: str = Field(..., min_length=4, max_length=120)
    password: str = Field(..., min_length=1, max_length=100)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return v.strip().lower()


class OtpDemoLoginRequest(BaseModel):
    phone: str = Field(..., min_length=7, max_length=20)
    otp: str = Field(..., min_length=4, max_length=6)

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        return _validate_phone_str(v)


class ForgotPasswordRequest(BaseModel):
    email: str = Field(..., min_length=4, max_length=120)
    new_password: str = Field(..., min_length=6, max_length=100)

    @field_validator("email")
    @classmethod
    def normalize_email(cls, v: str) -> str:
        return v.strip().lower()


class OnboardingRequest(BaseModel):
    owner_name: str | None = Field(default=None, min_length=2, max_length=80)
    phone: str | None = Field(default=None, min_length=7, max_length=20)
    shop_name: str | None = Field(default=None, min_length=2, max_length=100)
    shop_address: str | None = Field(default=None, max_length=200)
    business_category: str | None = Field(default=None, max_length=80)
    gstin: str | None = Field(default=None, max_length=15)
    preferred_language: str | None = Field(default=None, max_length=20)
    hinglish_enabled: bool | None = None
    opening_cash_balance: float | None = Field(default=None, ge=0, le=100_000_000)
    first_customer_name: str | None = Field(default=None, max_length=80)
    first_customer_phone: str | None = Field(default="", max_length=20)
    completed: bool = True

    @field_validator("preferred_language")
    @classmethod
    def validate_lang(cls, v: str | None) -> str | None:
        return normalize_bcp47(v) if v is not None else None

    @field_validator("owner_name", "shop_name", "shop_address", "business_category")
    @classmethod
    def clean_optional_text(cls, v: str | None) -> str | None:
        return _normalize_whitespace(v) if v is not None else None

    @field_validator("phone")
    @classmethod
    def validate_optional_phone(cls, v: str | None) -> str | None:
        return _validate_phone_str(v) if v is not None else None

    @field_validator("gstin")
    @classmethod
    def validate_gstin(cls, v: str | None) -> str | None:
        return _validate_gstin_str(v) if v is not None else None


class UserProfile(BaseModel):
    id: int
    full_name: str
    phone: str
    email: str
    shop_name: str
    shop_address: str
    business_category: str
    gstin: str = ""
    preferred_language: str
    hinglish_enabled: bool = True
    opening_cash_balance: float
    onboarding_completed: bool
    auth_provider: str


class AuthResponse(BaseModel):
    token: str
    user: UserProfile
    is_demo: bool = False
    notice: str = ""


# --- Customers ---


class CustomerCreate(BaseModel):
    name: str = Field(..., min_length=1, max_length=80)
    phone: str = Field(default="", max_length=20)
    address: str = Field(default="", max_length=200)
    notes: str = Field(default="", max_length=240)
    allow_similar: bool = False

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str) -> str:
        cleaned = _normalize_whitespace(v)
        if len(cleaned) < 2:
            raise ValueError("Customer name must be at least 2 characters.")
        return cleaned

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        return _validate_phone_str(v)

    @field_validator("address", "notes")
    @classmethod
    def validate_text(cls, v: str) -> str:
        return _normalize_whitespace(v)


class CustomerUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=80)
    phone: str | None = Field(default=None, max_length=20)
    address: str | None = Field(default=None, max_length=200)
    notes: str | None = Field(default=None, max_length=240)
    allow_similar: bool = False

    @field_validator("name")
    @classmethod
    def validate_name(cls, v: str | None) -> str | None:
        if v is None:
            return None
        cleaned = _normalize_whitespace(v)
        if len(cleaned) < 2:
            raise ValueError("Customer name must be at least 2 characters.")
        return cleaned

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return _validate_phone_str(v)

    @field_validator("address", "notes")
    @classmethod
    def validate_text(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return _normalize_whitespace(v)


class CustomerSummary(BaseModel):
    id: int
    name: str
    phone: str
    address: str = ""
    notes: str
    total_credit: float
    total_payments: float
    outstanding_balance: float
    payment_status: str = "Settled"
    transaction_count: int
    last_transaction_date: str | None = None
    created_at: str
    updated_at: str


class CustomerAdjustmentCreate(BaseModel):
    amount: float = Field(..., gt=0, le=10_000_000)
    adjustment_type: Literal["CREDIT", "DEBIT"] = "DEBIT"
    reason: str = Field(..., min_length=2, max_length=240)
    business_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")

    @field_validator("reason")
    @classmethod
    def validate_reason(cls, v: str) -> str:
        cleaned = _normalize_whitespace(v)
        if len(cleaned) < 2:
            raise ValueError("Adjustment reason is mandatory and must be at least 2 characters.")
        return cleaned


# --- Transactions ---


class TransactionCreate(BaseModel):
    transaction_type: TransactionType
    amount: float = Field(..., gt=0, le=10_000_000)
    customer_id: int | None = Field(default=None, ge=1)
    product_id: int | None = Field(default=None, ge=1)
    payment_mode: PaymentMode | None = None
    description: str = Field(default="", max_length=240)
    adjustment_type: Literal["", "CREDIT", "DEBIT"] = ""
    adjustment_reason: str = Field(default="", max_length=240)
    idempotency_key: str | None = Field(default=None, max_length=100)
    source: TransactionSource = TransactionSource.MANUAL
    allow_duplicate: bool = False
    business_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")

    @field_validator("amount")
    @classmethod
    def validate_amount(cls, v: float) -> float:
        if not math.isfinite(v):
            raise ValueError("Amount must be a finite number.")
        rounded = round(v, 2)
        if rounded <= 0:
            raise ValueError("Amount must be greater than ₹0.")
        return rounded

    @field_validator("description", "adjustment_reason")
    @classmethod
    def validate_description(cls, v: str) -> str:
        return _normalize_whitespace(v)

    @model_validator(mode="after")
    def validate_customer_requirement(self) -> "TransactionCreate":
        if self.transaction_type in (TransactionType.CREDIT, TransactionType.PAYMENT, TransactionType.ADJUSTMENT):
            if self.customer_id is None:
                raise ValueError(
                    f"Customer is required for {self.transaction_type.value} transactions."
                )
        if self.transaction_type == TransactionType.ADJUSTMENT:
            reason = self.adjustment_reason or self.description
            if not reason:
                raise ValueError("A reason is mandatory for balance adjustments.")
            if not self.adjustment_type:
                self.adjustment_type = "DEBIT"
            if not self.adjustment_reason:
                self.adjustment_reason = reason
        if self.payment_mode is None:
            self.payment_mode = (
                PaymentMode.CREDIT
                if self.transaction_type == TransactionType.CREDIT
                else PaymentMode.CASH
            )
        return self


class TransactionOut(BaseModel):
    id: str
    customer_id: int | None
    customer_name: str | None
    product_id: int | None = None
    transaction_type: TransactionType
    payment_mode: PaymentMode = PaymentMode.CASH
    amount: float
    description: str
    source: TransactionSource
    business_date: str
    created_at: str
    adjustment_type: str | None = None
    adjustment_reason: str | None = None
    credit_amount: float | None = None
    payment_amount: float | None = None
    running_balance: float | None = None


class TransactionSaveResponse(TransactionOut):
    spoken_message: str
    customer_balance: float | None = None


class CustomerLedgerResponse(BaseModel):
    customer: CustomerSummary
    transactions: list[TransactionOut]


# --- Inventory ---


class ProductCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    category: str = Field(default="Groceries", max_length=40)
    unit: str = Field(default="kg", max_length=20)
    purchase_price: float = Field(..., ge=0, le=1_000_000)
    selling_price: float = Field(..., ge=0, le=1_000_000)
    quantity: float = Field(default=0, ge=0, le=1_000_000)
    low_stock_threshold: float = Field(default=5, ge=0, le=100_000)

    @field_validator("name", "category", "unit")
    @classmethod
    def clean_fields(cls, v: str) -> str:
        return _normalize_whitespace(v)


class ProductUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    category: str | None = Field(default=None, max_length=40)
    unit: str | None = Field(default=None, max_length=20)
    purchase_price: float | None = Field(default=None, ge=0, le=1_000_000)
    selling_price: float | None = Field(default=None, ge=0, le=1_000_000)
    low_stock_threshold: float | None = Field(default=None, ge=0, le=100_000)


class StockAdjustRequest(BaseModel):
    delta_quantity: float = Field(..., ge=-100_000, le=100_000)
    reason: str = Field(default="Manual stock adjustment", max_length=160)
    source: TransactionSource = TransactionSource.MANUAL

    @field_validator("delta_quantity")
    @classmethod
    def check_nonzero(cls, v: float) -> float:
        if v == 0:
            raise ValueError("Stock change quantity cannot be 0.")
        return v


class ProductOut(BaseModel):
    id: int
    name: str
    category: str
    unit: str
    purchase_price: float
    selling_price: float
    quantity: float
    low_stock_threshold: float
    stock_status: Literal["IN_STOCK", "LOW_STOCK", "OUT_OF_STOCK"]
    created_at: str
    updated_at: str


class StockMovementOut(BaseModel):
    id: str
    product_id: int
    product_name: str
    unit: str
    delta_quantity: float
    previous_quantity: float
    new_quantity: float
    movement_type: str
    reason: str
    source: str
    created_at: str


# --- Expenses ---


class ExpenseCreate(BaseModel):
    category: str = Field(default="Other", max_length=50)
    amount: float = Field(..., gt=0, le=10_000_000)
    description: str = Field(default="", max_length=240)
    payment_mode: Literal["CASH", "UPI", "BANK"] = "CASH"
    idempotency_key: str | None = Field(default=None, max_length=100)
    source: TransactionSource = TransactionSource.MANUAL
    business_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")

    @field_validator("category", "description")
    @classmethod
    def clean_text(cls, v: str) -> str:
        return _normalize_whitespace(v)


class ExpenseOut(BaseModel):
    id: str
    category: str
    amount: float
    description: str
    payment_mode: str
    source: str
    business_date: str
    created_at: str


# --- Suppliers ---


class SupplierCreate(BaseModel):
    name: str = Field(..., min_length=2, max_length=80)
    phone: str = Field(default="", max_length=20)
    address: str = Field(default="", max_length=200)
    category: str = Field(default="Wholesale Distributor", max_length=60)

    @field_validator("name", "address", "category")
    @classmethod
    def clean_text(cls, v: str) -> str:
        return _normalize_whitespace(v)

    @field_validator("phone")
    @classmethod
    def validate_phone(cls, v: str) -> str:
        return _validate_phone_str(v)


class SupplierUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    phone: str | None = Field(default=None, max_length=20)
    address: str | None = Field(default=None, max_length=200)
    category: str | None = Field(default=None, max_length=60)


class SupplierTransactionCreate(BaseModel):
    txn_type: Literal["PURCHASE", "PAYMENT"]
    amount: float = Field(..., gt=0, le=10_000_000)
    description: str = Field(default="", max_length=240)
    idempotency_key: str | None = Field(default=None, max_length=100)
    business_date: str | None = Field(default=None, pattern=r"^\d{4}-\d{2}-\d{2}$")
    product_id: int | None = Field(default=None, ge=1)
    quantity: float | None = Field(default=None, gt=0)


class SupplierSummary(BaseModel):
    id: int
    name: str
    phone: str
    address: str
    category: str
    total_purchases: float
    total_paid: float
    pending_balance: float
    transaction_count: int
    created_at: str


class SupplierTransactionOut(BaseModel):
    id: str
    supplier_id: int
    supplier_name: str
    txn_type: str
    amount: float
    description: str
    business_date: str
    created_at: str


class SupplierLedgerResponse(BaseModel):
    supplier: SupplierSummary
    transactions: list[SupplierTransactionOut]


# --- Voice ---


class VoiceParseRequest(BaseModel):
    transcript: str = Field(..., min_length=1, max_length=500)
    language: str = Field(default="en-IN", max_length=20)

    @field_validator("transcript")
    @classmethod
    def validate_transcript(cls, v: str) -> str:
        cleaned = _normalize_whitespace(v)
        if not cleaned:
            raise ValueError("Transcript cannot be empty.")
        return cleaned


class VoiceTransactionPreview(BaseModel):
    action_type: Literal["TRANSACTION", "STOCK_ADD", "EXPENSE", "SUPPLIER_PAYMENT", "SUPPLIER_PURCHASE", "CREATE_CUSTOMER"] = "TRANSACTION"
    transaction_type: TransactionType | None = None
    amount: float | None = None
    customer_id: int | None = None
    customer_name: str | None = None
    matched_customer_text: str | None = None
    supplier_id: int | None = None
    supplier_name: str | None = None
    matched_supplier_text: str | None = None
    product_id: int | None = None
    product_name: str | None = None
    quantity: float | None = None
    unit: str | None = None
    expense_category: str | None = None
    payment_mode: PaymentMode = PaymentMode.CASH
    description: str
    idempotency_key: str


class VoiceQueryResult(BaseModel):
    query_type: Literal[
        "CUSTOMER_BALANCE",
        "TOTAL_UDHAAR",
        "TODAY_SALES",
        "TODAY_PROFIT",
        "PAYMENTS_COLLECTED",
        "RECENT_TRANSACTIONS",
        "OUTSTANDING_CUSTOMERS",
        "LOW_STOCK",
        "CASH_SUMMARY",
        "TODAY_EXPENSES",
        "CUSTOMER_TRANSACTION_HISTORY",
        "TOP_DEBTORS",
        "SUPPLIER_BALANCE",
        "SUPPLIER_OUTSTANDING",
    ]
    answer_text: str
    spoken_text: str
    data: dict[str, Any] = Field(default_factory=dict)


class VoiceParseResponse(BaseModel):
    status: Literal["preview", "query_result", "needs_clarification", "error"]
    intent: Literal[
        "CREATE_TRANSACTION",
        "CREATE_CUSTOMER",
        "ADD_STOCK",
        "ADD_EXPENSE",
        "ADD_SUPPLIER_PAYMENT",
        "ADD_SUPPLIER_PURCHASE",
        "QUERY",
        "UNKNOWN",
    ]
    transcript: str
    language: str
    message: str
    spoken_text: str
    missing_fields: list[str] = Field(default_factory=list)
    preview: VoiceTransactionPreview | None = None
    query_result: VoiceQueryResult | None = None
    structured_intent: dict[str, Any] | None = None
    suggested_customers: list[CustomerSummary] = Field(default_factory=list)
    suggested_products: list[ProductOut] = Field(default_factory=list)
    suggested_suppliers: list[SupplierSummary] = Field(default_factory=list)


class VoiceConverseRequest(BaseModel):
    transcript: str = Field(..., min_length=1, max_length=500)
    language: str = Field(default="en-IN", max_length=20)
    conversation_id: str = Field(default="default", min_length=1, max_length=80)
    pending_preview: VoiceTransactionPreview | None = None

    @field_validator("transcript")
    @classmethod
    def validate_transcript(cls, v: str) -> str:
        cleaned = _normalize_whitespace(v)
        if not cleaned:
            raise ValueError("Transcript cannot be empty.")
        return cleaned


class VoiceConverseResponse(BaseModel):
    stage: Literal["RESPONSE", "CONFIRMATION", "SUCCESS", "CANCELLED", "ERROR"]
    conversation_id: str
    resolved_customer_name: str | None = None
    parsed: VoiceParseResponse
    saved_result: dict[str, Any] | None = None
    assistant_message: str
    spoken_text: str


class SettingsUpdate(BaseModel):
    shop_name: str | None = Field(default=None, min_length=1, max_length=100)
    shop_address: str | None = Field(default=None, max_length=200)
    business_category: str | None = Field(default=None, max_length=80)
    speech_language: str | None = Field(default=None, max_length=20)
    voice_language: str | None = Field(default=None, max_length=20)
    auto_speak: bool | None = None
    dark_mode: bool | None = None
    notify_low_stock: bool | None = None
    notify_udhaar_reminders: bool | None = None
    notify_supplier_due: bool | None = None
    notify_daily_summary: bool | None = None

    @field_validator("speech_language", "voice_language")
    @classmethod
    def validate_langs(cls, v: str | None) -> str | None:
        return normalize_bcp47(v) if v is not None else None
