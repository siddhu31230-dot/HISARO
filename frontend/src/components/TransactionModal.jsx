import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, X } from 'lucide-react';
import { api } from '../api/client';
import { formatINR, generateIdempotencyKey } from '../utils/formatters';

export default function TransactionModal({
  isOpen,
  onClose,
  customers = [],
  products = [],
  initialType = 'CREDIT',
  initialCustomerId = '',
  initialPaymentMode = 'CASH',
  speechLanguage = 'en-IN',
  onSaved,
}) {
  const [transactionType, setTransactionType] = useState(initialType);
  const [paymentMode, setPaymentMode] = useState(initialPaymentMode);
  const [customerId, setCustomerId] = useState(initialCustomerId ? String(initialCustomerId) : '');
  const [productId, setProductId] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState(() => generateIdempotencyKey('manual'));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [duplicateWarning, setDuplicateWarning] = useState('');

  useEffect(() => {
    if (isOpen) {
      setTransactionType(initialType);
      setPaymentMode(initialType === 'CREDIT' ? 'CREDIT' : initialPaymentMode || 'CASH');
      setCustomerId(initialCustomerId ? String(initialCustomerId) : '');
      setProductId('');
      setAmount('');
      setDescription('');
      setError('');
      setDuplicateWarning('');
      setIdempotencyKey(generateIdempotencyKey('manual'));
    }
  }, [isOpen, initialType, initialCustomerId, initialPaymentMode]);

  if (!isOpen) return null;

  const needsCustomer = transactionType === 'CREDIT' || transactionType === 'PAYMENT';

  async function submitTransaction(allowDuplicate = false) {
    setError('');
    setDuplicateWarning('');

    const numericAmount = Number(amount);
    if (!Number.isFinite(numericAmount) || numericAmount <= 0) {
      setError('Please enter a valid positive rupee amount greater than ₹0.');
      return;
    }

    if (needsCustomer && !customerId) {
      setError(`Please select a customer for ${transactionType === 'CREDIT' ? 'Udhaar' : 'Payment'}.`);
      return;
    }

    setSubmitting(true);
    try {
      const saved = await api.createTransaction(
        {
          transaction_type: transactionType,
          payment_mode: transactionType === 'CREDIT' ? 'CREDIT' : paymentMode,
          amount: Math.round(numericAmount * 100) / 100,
          customer_id: customerId ? Number(customerId) : null,
          product_id: productId ? Number(productId) : null,
          description: description.trim(),
          idempotency_key: allowDuplicate ? generateIdempotencyKey('manual-dup') : idempotencyKey,
          source: 'MANUAL',
          allow_duplicate: allowDuplicate,
        },
        { language: speechLanguage },
      );
      onSaved?.(saved);
      onClose();
    } catch (err) {
      if (err.code === 'POTENTIAL_DUPLICATE') {
        setDuplicateWarning(err.message);
      } else {
        setError(err.message || 'Failed to save transaction.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-emerald-100 bg-white p-6 shadow-xl dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-emerald-900">
          <div>
            <h2 className="text-lg font-bold">Record Transaction</h2>
            <p className="text-xs text-slate-500">Validated and saved directly to SQLite.</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100"
            aria-label="Close modal"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitTransaction(false);
          }}
          className="mt-4 space-y-4"
        >
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Transaction Type
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { value: 'CREDIT', label: 'Udhaar (Credit)' },
                { value: 'PAYMENT', label: 'Payment' },
                { value: 'SALE', label: 'Sale' },
              ].map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => {
                    setTransactionType(opt.value);
                    if (opt.value === 'CREDIT') setPaymentMode('CREDIT');
                    else if (paymentMode === 'CREDIT') setPaymentMode('CASH');
                    setError('');
                    setDuplicateWarning('');
                  }}
                  className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    transactionType === opt.value
                      ? 'border-[#0D5C3E] bg-[#E8F7F0] text-[#0D5C3E] dark:bg-emerald-900/60 dark:text-emerald-200'
                      : 'border-slate-200 text-slate-600 dark:border-emerald-800 dark:text-emerald-100/70'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {transactionType !== 'CREDIT' && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                Payment Mode
              </label>
              <div className="grid grid-cols-2 gap-2">
                {['CASH', 'UPI'].map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => setPaymentMode(mode)}
                    className={`rounded-xl border px-3 py-2 text-xs font-bold transition ${
                      paymentMode === mode
                        ? 'border-[#0D5C3E] bg-[#0D5C3E] text-white'
                        : 'border-slate-200 text-slate-600 dark:border-emerald-800 dark:text-emerald-100/70'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Customer {needsCustomer ? <span className="text-red-600">*</span> : '(Optional)'}
            </label>
            <select
              value={customerId}
              onChange={(e) => setCustomerId(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
            >
              <option value="">
                {needsCustomer ? 'Select customer...' : 'Walk-in / General Sale'}
              </option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name} (Balance: {formatINR(c.outstanding_balance)})
                </option>
              ))}
            </select>
          </div>

          {transactionType === 'SALE' && products.length > 0 && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
                Product Sold (Optional)
              </label>
              <select
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
              >
                <option value="">General Store Sale</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({formatINR(p.selling_price)}/{p.unit})
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Amount (₹) <span className="text-red-600">*</span>
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              placeholder="e.g. 200"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-bold dark:border-emerald-800 dark:bg-emerald-950"
              required
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Description / Note
            </label>
            <input
              type="text"
              maxLength={200}
              placeholder="e.g. Ration items, atta & dal"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
            />
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {duplicateWarning && (
            <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <p>{duplicateWarning}</p>
              <button
                type="button"
                disabled={submitting}
                onClick={() => submitTransaction(true)}
                className="w-full rounded-lg bg-amber-600 px-3 py-1.5 font-semibold text-white"
              >
                Save Anyway (Confirm Duplicate)
              </button>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-medium dark:border-emerald-800"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D5C3E] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#09422C] disabled:opacity-50"
            >
              <CheckCircle2 className="h-4 w-4" />
              {submitting ? 'Saving...' : 'Save Transaction'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
