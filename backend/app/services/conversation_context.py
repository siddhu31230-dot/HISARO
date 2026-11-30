"""Conversational context tracking, pronoun resolution, and voice confirmation for HISARO."""

from __future__ import annotations

import re
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from app.schemas import (
    CustomerSummary,
    PaymentMode,
    TransactionCreate,
    TransactionSource,
    TransactionType,
    VoiceConverseResponse,
    VoiceParseResponse,
    VoiceTransactionPreview,
)
from app.services import ledger, voice_parser

_LOCK = threading.Lock()
_CONVERSATIONS: dict[str, "ConversationState"] = {}
_TTL_SECONDS = 3600

_PRONOUN_MARKERS = {
    # Hindi / Hinglish
    "usne",
    "uska",
    "uski",
    "uske",
    "usko",
    "use",
    "unhone",
    "unka",
    "unki",
    "unhe",
    "unko",
    "inhone",
    "iska",
    "isko",
    "ise",
    "wahi",
    # English
    "he",
    "she",
    "him",
    "her",
    "his",
    "hers",
    "they",
    "them",
    "their",
    # Telugu
    "athanu",
    "athani",
    "athaniki",
    "aame",
    "aameku",
    "vaadu",
    "vaadiki",
    "తను",
    "అతను",
    "ఆమె",
    "उसने",
    "उसका",
    "उसको",
    "उन्होंने",
}

_CONFIRM_PHRASES = {
    "haan",
    "ha",
    "haanji",
    "haan ji",
    "ji",
    "yes",
    "yeah",
    "yep",
    "confirm",
    "confirm karo",
    "confirm kar do",
    "save",
    "save karo",
    "save kar do",
    "kar do",
    "kardo",
    "likh do",
    "theek hai",
    "thik hai",
    "ok",
    "okay",
    "sure",
    "avunu",
    "cheyandi",
    "sare",
    "हाँ",
    "हां",
    "जी",
    "ठीक है",
    "कर दो",
    "अवुनु",
    "అవును",
    "సరే",
}

_CANCEL_PHRASES = {
    "nahi",
    "na",
    "no",
    "nope",
    "cancel",
    "cancel karo",
    "cancel kar do",
    "mat karo",
    "ruko",
    "chhodo",
    "rehne do",
    "stop",
    "vaddu",
    "oddu",
    "కాదు",
    "వద్దు",
    "नहीं",
    "मत करो",
    "रद्द करो",
}


@dataclass
class ConversationState:
    user_id: int
    conversation_id: str
    last_customer_id: int | None = None
    last_customer_name: str | None = None
    ambiguous_customer_context: bool = False
    pending_preview: VoiceTransactionPreview | None = None
    updated_at: float = field(default_factory=time.time)


def _cleanup_expired() -> None:
    cutoff = time.time() - _TTL_SECONDS
    stale = [k for k, v in _CONVERSATIONS.items() if v.updated_at < cutoff]
    for k in stale:
        _CONVERSATIONS.pop(k, None)


def get_or_create_state(user_id: int, conversation_id: str) -> ConversationState:
    key = f"{user_id}:{conversation_id}"
    with _LOCK:
        _cleanup_expired()
        state = _CONVERSATIONS.get(key)
        if state is None:
            state = ConversationState(user_id=user_id, conversation_id=conversation_id)
            _CONVERSATIONS[key] = state
        state.updated_at = time.time()
        return state


def clear_pending_preview(user_id: int, conversation_id: str) -> None:
    state = get_or_create_state(user_id, conversation_id)
    with _LOCK:
        state.pending_preview = None
        state.updated_at = time.time()


def _normalize_utterance(text: str) -> str:
    cleaned = re.sub(r"[.,!?।]+", " ", text.lower()).strip()
    return " ".join(cleaned.split())


def _is_voice_confirm(text: str) -> bool:
    norm = _normalize_utterance(text)
    if not norm:
        return False
    if norm in _CONFIRM_PHRASES:
        return True
    # Reject if any cancel word or digit appears
    words = norm.split()
    if len(words) > 6 or re.search(r"\d", norm):
        return False
    if any(
        w
        in {
            "nahi",
            "na",
            "no",
            "cancel",
            "mat",
            "vaddu",
            "oddu",
            "change",
            "edit",
            "update",
            "badlo",
            "delete",
            "kitna",
            "balance",
            "total",
            "what",
            "how",
        }
        for w in words
    ):
        return False
    # Match multi-word combinations like "haan confirm karo", "yes please confirm", "haan theek hai", or minor Whisper typos ("yes confirn")
    confirm_tokens = {
        "haan",
        "han",
        "ha",
        "haanji",
        "hanji",
        "ji",
        "yes",
        "yeah",
        "yep",
        "confirm",
        "confirn",
        "conferm",
        "karo",
        "kar",
        "do",
        "save",
        "theek",
        "thik",
        "hai",
        "ok",
        "okay",
        "please",
        "avunu",
        "cheyandi",
        "sare",
        "हाँ",
        "हां",
        "जी",
        "कर",
        "दो",
    }
    strong_confirm = {
        "haan",
        "han",
        "ha",
        "haanji",
        "hanji",
        "yes",
        "yeah",
        "yep",
        "confirm",
        "confirn",
        "save",
        "ok",
        "okay",
        "avunu",
        "cheyandi",
        "हाँ",
        "हां",
    }
    has_strong = any(w in strong_confirm for w in words)
    return has_strong and (all(w in confirm_tokens for w in words) or len(words) <= 3)


def _is_voice_cancel(text: str) -> bool:
    norm = _normalize_utterance(text)
    if not norm:
        return False
    if norm in _CANCEL_PHRASES:
        return True
    words = norm.split()
    if len(words) > 6 or re.search(r"\d", norm):
        return False
    cancel_tokens = {"nahi", "na", "no", "nope", "cancel", "karo", "kar", "do", "mat", "ruko", "chhodo", "rehne", "stop", "vaddu", "oddu", "please", "नहीं", "मत", "रद्द", "కాదు", "వద్దు"}
    return all(w in cancel_tokens for w in words) and any(
        w in {"nahi", "na", "no", "nope", "cancel", "mat", "ruko", "chhodo", "stop", "vaddu", "oddu", "नहीं", "रद्द", "కాదు", "వద్దు"}
        for w in words
    )


def _try_voice_edit_preview(
    text: str,
    preview: VoiceTransactionPreview,
    language: str,
    style: str,
    user_id: int = 1,
    db_path: Path | None = None,
) -> VoiceConverseResponse | None:
    """Handle follow-up voice edits like 'Change amount to 250' or 'Change customer to Suresh'."""
    lowered = _normalize_utterance(text)
    edit_cues = (
        "change",
        "edit",
        "update",
        "make it",
        "set",
        "badlo",
        "amount",
        "customer",
        "name",
        "naam",
        "quantity",
        "बदलो",
        "మార్చు",
    )
    has_edit_cue = any(cue in lowered for cue in edit_cues)
    if not has_edit_cue:
        return None
    # Do not hijack fresh commands that contain stock/credit/payment/sale/expense/supplier markers
    if any(
        voice_parser._contains_any(text, markers)
        for markers in (
            voice_parser._STOCK_MARKERS,
            voice_parser._CREDIT_MARKERS,
            voice_parser._PAYMENT_MARKERS,
            voice_parser._SALE_MARKERS,
            voice_parser._EXPENSE_MARKERS,
            voice_parser._SUPPLIER_MARKERS,
        )
    ):
        return None

    # 1. Customer name change on pending transaction (e.g., "Change customer to Suresh")
    if preview.action_type == "TRANSACTION":
        customers = ledger.list_customers(user_id=user_id, db_path=db_path)
        matched_custs, _unknown = voice_parser._match_customers(text, customers)
        if len(matched_custs) == 1:
            new_cust = matched_custs[0]
            updated = preview.model_copy(deep=True)
            updated.customer_id = new_cust.id
            updated.customer_name = new_cust.name
            amt_fmt = voice_parser._format_inr(updated.amount or 0)
            msg = (
                f"Customer update karke {new_cust.name} kar diya hai ({amt_fmt}). Confirm karun?"
                if style == "hinglish"
                else f"Updated customer to {new_cust.name} for {amt_fmt}. Should I confirm?"
            )
            return VoiceConverseResponse(
                stage="CONFIRMATION",
                conversation_id="",
                resolved_customer_name=new_cust.name,
                parsed=VoiceParseResponse(
                    status="preview",
                    intent="CREATE_TRANSACTION",
                    transcript=text,
                    language=language,
                    message=msg,
                    spoken_text=msg,
                    preview=updated,
                ),
                assistant_message=msg,
                spoken_text=msg,
            )

    new_amt, amt_err = voice_parser._extract_amount(text)
    if amt_err:
        return VoiceConverseResponse(
            stage="CONFIRMATION",
            conversation_id="",
            parsed=VoiceParseResponse(
                status="needs_clarification",
                intent="CREATE_TRANSACTION",
                transcript=text,
                language=language,
                message=amt_err,
                spoken_text=amt_err,
                missing_fields=["amount"],
                preview=preview,
            ),
            assistant_message=amt_err,
            spoken_text=amt_err,
        )
    if new_amt is None:
        return None

    updated = preview.model_copy(deep=True)
    if updated.action_type == "STOCK_ADD":
        updated.quantity = new_amt
        qty_disp = int(new_amt) if new_amt == int(new_amt) else new_amt
        msg = (
            f"{updated.product_name} ki quantity {qty_disp} {updated.unit} update kar di hai. Confirm karun?"
            if style == "hinglish"
            else f"Updated quantity to {qty_disp} {updated.unit} for {updated.product_name}. Shall I confirm?"
        )
        intent_name = "ADD_STOCK"
    else:
        updated.amount = new_amt
        amt_fmt = voice_parser._format_inr(new_amt)
        target = updated.customer_name or updated.supplier_name or updated.expense_category or "transaction"
        msg = (
            f"{target} ke liye amount update karke {amt_fmt} kar diya hai. Confirm karun?"
            if style == "hinglish"
            else f"Updated amount to {amt_fmt} for {target}. Shall I confirm?"
        )
        intent_name = (
            "ADD_SUPPLIER_PAYMENT"
            if updated.action_type == "SUPPLIER_PAYMENT"
            else ("ADD_SUPPLIER_PURCHASE" if updated.action_type == "SUPPLIER_PURCHASE" else ("ADD_EXPENSE" if updated.action_type == "EXPENSE" else "CREATE_TRANSACTION"))
        )

    return VoiceConverseResponse(
        stage="CONFIRMATION",
        conversation_id="",
        resolved_customer_name=updated.customer_name,
        parsed=VoiceParseResponse(
            status="preview",
            intent=intent_name,
            transcript=text,
            language=language,
            message=msg,
            spoken_text=msg,
            preview=updated,
        ),
        assistant_message=msg,
        spoken_text=msg,
    )


def _has_pronoun_reference(text: str) -> bool:
    tokens = set(re.findall(r"[\w\u0900-\u0D7F]+", text.lower()))
    return bool(tokens & _PRONOUN_MARKERS)


def _execute_preview_save(
    preview: VoiceTransactionPreview,
    language: str,
    user_id: int,
    db_path: Path | None = None,
) -> dict[str, Any]:
    """Persist a confirmed preview to the database and return spoken confirmation."""
    is_hi = (language or "en-IN").lower().startswith("hi")
    is_te = (language or "en-IN").lower().startswith("te")

    if preview.action_type == "STOCK_ADD":
        if not preview.product_id or not preview.quantity or preview.quantity <= 0:
            raise ledger.LedgerError("Product or quantity missing for stock update.", code="INVALID_STOCK")
        updated = ledger.adjust_product_stock(
            preview.product_id,
            ledger.StockAdjustRequest(
                delta_quantity=preview.quantity,
                reason=preview.description or "Voice stock update",
                source=TransactionSource.VOICE,
            ),
            user_id=user_id,
            db_path=db_path,
        )
        qty_disp = int(preview.quantity) if preview.quantity == int(preview.quantity) else preview.quantity
        if is_hi:
            spoken = f"{updated.name} mein {qty_disp} {updated.unit} stock add ho gaya. Ab total stock {updated.quantity} {updated.unit} hai."
        elif is_te:
            spoken = f"{updated.name} స్టాక్‌లో {qty_disp} {updated.unit} జోడించబడింది. మొత్తం స్టాక్ {updated.quantity} {updated.unit}."
        else:
            spoken = f"Added {qty_disp} {updated.unit} to {updated.name}. Total stock is now {updated.quantity} {updated.unit}."
        return {"id": f"STOCK-{updated.id}", "spoken_message": spoken, "subtext": f"{updated.quantity} {updated.unit}"}

    if preview.action_type == "EXPENSE":
        if not preview.amount or preview.amount <= 0:
            raise ledger.LedgerError("Expense amount must be positive.", code="INVALID_AMOUNT")
        saved_exp = ledger.create_expense(
            ledger.ExpenseCreate(
                category=preview.expense_category or "Other",
                amount=preview.amount,
                description=preview.description or "Voice expense",
                payment_mode="CASH",
                idempotency_key=preview.idempotency_key,
                source=TransactionSource.VOICE,
            ),
            user_id=user_id,
            db_path=db_path,
        )
        amt = voice_parser._format_inr(saved_exp.amount)
        if is_hi:
            spoken = f"{saved_exp.category} ka {amt} kharch successfully save ho gaya."
        elif is_te:
            spoken = f"{saved_exp.category} ఖర్చు {amt} విజయవంతంగా సేవ్ చేయబడింది."
        else:
            spoken = f"{amt} expense under {saved_exp.category} has been saved successfully."
        return {"id": saved_exp.id, "spoken_message": spoken, "subtext": f"ID: {saved_exp.id}"}

    if preview.action_type == "SUPPLIER_PAYMENT":
        if not preview.supplier_id or not preview.amount or preview.amount <= 0:
            raise ledger.LedgerError("Supplier or amount missing for supplier payment.", code="INVALID_SUPPLIER")
        saved_sup = ledger.create_supplier_transaction(
            preview.supplier_id,
            ledger.SupplierTransactionCreate(
                txn_type="PAYMENT",
                amount=preview.amount,
                description=preview.description or "Supplier payment via voice",
                idempotency_key=preview.idempotency_key,
            ),
            user_id=user_id,
            db_path=db_path,
        )
        amt = voice_parser._format_inr(saved_sup.amount)
        if is_hi:
            spoken = f"{saved_sup.supplier_name} ko {amt} supplier payment successfully save ho gaya."
        elif is_te:
            spoken = f"{saved_sup.supplier_name} కు {amt} సప్లయర్ చెల్లింపు సేవ్ చేయబడింది."
        else:
            spoken = f"Supplier payment of {amt} to {saved_sup.supplier_name} has been saved."
        return {"id": saved_sup.id, "spoken_message": spoken, "subtext": f"ID: {saved_sup.id}"}

    if preview.action_type == "SUPPLIER_PURCHASE":
        if not preview.supplier_id or not preview.amount or preview.amount <= 0:
            raise ledger.LedgerError("Supplier or amount missing for supplier purchase.", code="INVALID_SUPPLIER")
        saved_sup = ledger.create_supplier_transaction(
            preview.supplier_id,
            ledger.SupplierTransactionCreate(
                txn_type="PURCHASE",
                amount=preview.amount,
                description=preview.description or "Supplier purchase bill via voice",
                idempotency_key=preview.idempotency_key,
                product_id=preview.product_id,
                quantity=preview.quantity,
            ),
            user_id=user_id,
            db_path=db_path,
        )
        amt = voice_parser._format_inr(saved_sup.amount)
        if is_hi:
            spoken = f"{saved_sup.supplier_name} se {amt} ka purchase bill successfully save ho gaya."
        elif is_te:
            spoken = f"{saved_sup.supplier_name} నుండి {amt} కొనుగోలు బిల్లు సేవ్ చేయబడింది."
        else:
            spoken = f"Purchase bill of {amt} from {saved_sup.supplier_name} has been saved."
        return {"id": saved_sup.id, "spoken_message": spoken, "subtext": f"ID: {saved_sup.id}"}

    if preview.action_type == "CREATE_CUSTOMER":
        if not preview.customer_name:
            raise ledger.LedgerError("Customer name missing for customer creation.", code="INVALID_CUSTOMER")
        saved_cust = ledger.create_customer(
            ledger.CustomerCreate(name=preview.customer_name, allow_similar=True),
            user_id=user_id,
            db_path=db_path,
        )
        style = voice_parser._detect_style(preview.description or "", language)
        is_hi = language.startswith("hi") or style == "hinglish"
        is_te = language.startswith("te") or style == "telugu_roman"
        if is_hi:
            spoken = f"{saved_cust.name} ko naye customer ke roop me add kar diya gaya hai."
        elif is_te:
            spoken = f"{saved_cust.name} కొత్త కస్టమర్‌గా జోడించబడ్డారు."
        else:
            spoken = f"Customer {saved_cust.name} has been added successfully."
        return {
            "id": f"CUST-{saved_cust.id}",
            "customer_id": saved_cust.id,
            "customer_name": saved_cust.name,
            "spoken_message": spoken,
            "subtext": f"Customer ID: {saved_cust.id}",
            "customer_balance": 0.0,
        }

    # Standard TRANSACTION (CREDIT, PAYMENT, SALE)
    if not preview.transaction_type or not preview.amount or preview.amount <= 0:
        raise ledger.LedgerError("Transaction type or amount missing.", code="INVALID_TRANSACTION")

    saved = ledger.create_transaction(
        TransactionCreate(
            transaction_type=preview.transaction_type,
            payment_mode=(
                PaymentMode.CREDIT
                if preview.transaction_type == TransactionType.CREDIT
                else (preview.payment_mode or PaymentMode.CASH)
            ),
            amount=preview.amount,
            customer_id=preview.customer_id,
            description=preview.description or "",
            idempotency_key=preview.idempotency_key,
            source=TransactionSource.VOICE,
        ),
        user_id=user_id,
        db_path=db_path,
    )
    spoken = voice_parser.build_confirmation_spoken_message(
        transaction_type=saved.transaction_type,
        amount=saved.amount,
        customer_name=saved.customer_name,
        language=language,
        transcript=saved.description,
    )
    balance = None
    if saved.customer_id is not None:
        balance = ledger.get_customer_summary(saved.customer_id, user_id=user_id, db_path=db_path).outstanding_balance
    subtext = (
        f"ID: {saved.id} · Outstanding Balance: {voice_parser._format_inr(balance)}"
        if balance is not None
        else f"ID: {saved.id}"
    )
    return {
        "id": saved.id,
        "spoken_message": spoken,
        "subtext": subtext,
        "customer_balance": balance,
    }


def converse_with_hisaro(
    *,
    transcript: str,
    language: str = "en-IN",
    conversation_id: str = "default",
    pending_preview: VoiceTransactionPreview | None = None,
    user_id: int = 1,
    db_path: Path | None = None,
) -> VoiceConverseResponse:
    """Process one conversational voice turn with context tracking and safety checks."""
    cleaned = " ".join(transcript.split()).strip()
    state = get_or_create_state(user_id, conversation_id)
    active_preview = pending_preview or state.pending_preview
    style = voice_parser._detect_style(cleaned, language)

    # 1. Handle Voice Confirmation / Cancellation ONLY if a complete pending preview exists
    if active_preview is not None:
        preview_is_complete = (
            (active_preview.action_type == "TRANSACTION" and active_preview.amount and (
                active_preview.transaction_type == TransactionType.SALE or active_preview.customer_id
            ))
            or (active_preview.action_type == "STOCK_ADD" and active_preview.product_id and active_preview.quantity)
            or (active_preview.action_type == "EXPENSE" and active_preview.amount)
            or (active_preview.action_type == "SUPPLIER_PAYMENT" and active_preview.supplier_id and active_preview.amount)
            or (active_preview.action_type == "SUPPLIER_PURCHASE" and active_preview.supplier_id and active_preview.amount)
            or (active_preview.action_type == "CREATE_CUSTOMER" and active_preview.customer_name)
        )

        if _is_voice_cancel(cleaned):
            with _LOCK:
                state.pending_preview = None
            msg = (
                "Theek hai, transaction cancel kar diya gaya. Kuch save nahi hua."
                if style == "hinglish"
                else "Okay, cancelled. Nothing was saved."
            )
            return VoiceConverseResponse(
                stage="CANCELLED",
                conversation_id=conversation_id,
                resolved_customer_name=state.last_customer_name,
                parsed=VoiceParseResponse(
                    status="error",
                    intent="UNKNOWN",
                    transcript=cleaned,
                    language=language,
                    message=msg,
                    spoken_text=msg,
                ),
                assistant_message=msg,
                spoken_text=msg,
            )

        edited_res = _try_voice_edit_preview(
            cleaned, active_preview, language, style, user_id=user_id, db_path=db_path
        )
        if edited_res is not None:
            edited_res.conversation_id = conversation_id
            if edited_res.parsed.status == "preview" and edited_res.parsed.preview is not None:
                with _LOCK:
                    state.pending_preview = edited_res.parsed.preview
            return edited_res

        if _is_voice_confirm(cleaned):
            if not preview_is_complete:
                msg = (
                    "Abhi transaction ki details adhuri hain. Kripya pehle customer aur rashi spasht karein."
                    if style == "hinglish"
                    else "Transaction details are still incomplete. Please clarify the customer or amount first."
                )
                return VoiceConverseResponse(
                    stage="CONFIRMATION",
                    conversation_id=conversation_id,
                    resolved_customer_name=state.last_customer_name,
                    parsed=VoiceParseResponse(
                        status="needs_clarification",
                        intent="UNKNOWN",
                        transcript=cleaned,
                        language=language,
                        message=msg,
                        spoken_text=msg,
                        missing_fields=["details"],
                    ),
                    assistant_message=msg,
                    spoken_text=msg,
                )

            try:
                saved_info = _execute_preview_save(active_preview, language, user_id=user_id, db_path=db_path)
            except ledger.ConflictError as exc:
                with _LOCK:
                    state.pending_preview = None
                return VoiceConverseResponse(
                    stage="ERROR",
                    conversation_id=conversation_id,
                    resolved_customer_name=state.last_customer_name,
                    parsed=VoiceParseResponse(
                        status="error",
                        intent="UNKNOWN",
                        transcript=cleaned,
                        language=language,
                        message=exc.message,
                        spoken_text=exc.message,
                    ),
                    assistant_message=exc.message,
                    spoken_text=exc.message,
                )

            with _LOCK:
                state.pending_preview = None
                if saved_info.get("customer_id"):
                    state.last_customer_id = int(saved_info["customer_id"])
                    state.last_customer_name = str(saved_info.get("customer_name") or "")
            return VoiceConverseResponse(
                stage="SUCCESS",
                conversation_id=conversation_id,
                resolved_customer_name=state.last_customer_name,
                saved_result=saved_info,
                parsed=VoiceParseResponse(
                    status="query_result",
                    intent="CREATE_TRANSACTION",
                    transcript=cleaned,
                    language=language,
                    message=saved_info["spoken_message"],
                    spoken_text=saved_info["spoken_message"],
                ),
                assistant_message=saved_info["spoken_message"],
                spoken_text=saved_info["spoken_message"],
            )
    else:
        # No pending preview! Never treat ordinary words like "okay" or "haan" as confirmation.
        if _is_voice_confirm(cleaned) or _is_voice_cancel(cleaned):
            msg = (
                "Abhi koi transaction confirm karne ke liye pending nahi hai. Kripya naya command bolen, jaise: 'Ramesh ko 200 rupaye udhaar likho'."
                if style == "hinglish"
                else "There is no pending transaction to confirm right now. Please speak a new command."
            )
            return VoiceConverseResponse(
                stage="RESPONSE",
                conversation_id=conversation_id,
                resolved_customer_name=state.last_customer_name,
                parsed=VoiceParseResponse(
                    status="needs_clarification",
                    intent="UNKNOWN",
                    transcript=cleaned,
                    language=language,
                    message=msg,
                    spoken_text=msg,
                    missing_fields=["transaction_type"],
                ),
                assistant_message=msg,
                spoken_text=msg,
            )

    # 2. Context-aware Pronoun Resolution ("Usne abhi 500 diye" -> resolve Ramesh from prior turn)
    effective_transcript = cleaned
    used_context_name: str | None = None
    customers = ledger.list_customers(user_id=user_id, db_path=db_path)
    matched_explicit, _unknown = voice_parser._match_customers(cleaned, customers)

    if not matched_explicit and _has_pronoun_reference(cleaned):
        if state.last_customer_name and not state.ambiguous_customer_context:
            # Inject resolved customer cleanly at the start so NLU matches unambiguously
            effective_transcript = f"{state.last_customer_name} {cleaned}"
            used_context_name = state.last_customer_name
        else:
            msg = (
                "Aap kis customer ki baat kar rahe hain? Kripya customer ka naam batayein."
                if style == "hinglish"
                else "Which customer are you referring to? Please mention the customer's name."
            )
            return VoiceConverseResponse(
                stage="RESPONSE",
                conversation_id=conversation_id,
                resolved_customer_name=None,
                parsed=VoiceParseResponse(
                    status="needs_clarification",
                    intent="UNKNOWN",
                    transcript=cleaned,
                    language=language,
                    message=msg,
                    spoken_text=msg,
                    missing_fields=["customer"],
                    suggested_customers=customers[:6],
                ),
                assistant_message=msg,
                spoken_text=msg,
            )

    # 3. Parse command using deterministic + optional LLM NLU engine
    parsed = voice_parser.parse_voice_command(
        transcript=effective_transcript,
        language=language,
        user_id=user_id,
        db_path=db_path,
    )
    # Keep original user utterance as display transcript
    parsed.transcript = cleaned

    # If a complete confirmation was pending and user's reply was unclear, keep pending preview and ask to repeat
    if active_preview is not None and parsed.status in ("error", "needs_clarification") and parsed.intent == "UNKNOWN":
        with _LOCK:
            state.pending_preview = active_preview
        repeat_msg = (
            "Mujhe spasht samajh nahi aaya — kya main is transaction ko confirm karun? Haan ya Nahi bolen."
            if style == "hinglish"
            else "I didn't catch Yes or No clearly. Should I confirm this transaction? Please say Yes/Haan or No/Cancel."
        )
        return VoiceConverseResponse(
            stage="CONFIRMATION",
            conversation_id=conversation_id,
            resolved_customer_name=active_preview.customer_name or state.last_customer_name,
            parsed=VoiceParseResponse(
                status="preview",
                intent="CREATE_TRANSACTION",
                transcript=cleaned,
                language=language,
                message=repeat_msg,
                spoken_text=repeat_msg,
                preview=active_preview,
            ),
            assistant_message=repeat_msg,
            spoken_text=repeat_msg,
        )

    # 4. Update conversational context based on result
    with _LOCK:
        if parsed.status == "preview" and parsed.preview is not None:
            state.pending_preview = parsed.preview
            if parsed.preview.customer_id and parsed.preview.customer_name:
                state.last_customer_id = parsed.preview.customer_id
                state.last_customer_name = parsed.preview.customer_name
                state.ambiguous_customer_context = False
        elif parsed.status == "query_result" and parsed.query_result is not None:
            state.pending_preview = None
            if parsed.query_result.query_type == "CUSTOMER_BALANCE":
                cust_data = parsed.query_result.data.get("customer") or {}
                if cust_data.get("id") and cust_data.get("name"):
                    state.last_customer_id = int(cust_data["id"])
                    state.last_customer_name = str(cust_data["name"])
                    state.ambiguous_customer_context = False
            elif parsed.query_result.query_type == "OUTSTANDING_CUSTOMERS":
                # Multiple customers returned -> pronoun "usne" would be ambiguous
                state.last_customer_id = None
                state.last_customer_name = None
                state.ambiguous_customer_context = True
        else:
            state.pending_preview = None

    stage = "CONFIRMATION" if parsed.status == "preview" else ("ERROR" if parsed.status == "error" else "RESPONSE")

    return VoiceConverseResponse(
        stage=stage,
        conversation_id=conversation_id,
        resolved_customer_name=used_context_name or state.last_customer_name,
        parsed=parsed,
        assistant_message=parsed.message,
        spoken_text=parsed.spoken_text,
    )
