import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  Edit2,
  MapPin,
  Phone,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
  TrendingDown,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { useI18n } from '../i18n';
import { TRANSACTION_META, formatDateTime, formatINR } from '../utils/formatters';

export function CustomerFormModal({ isOpen, onClose, editingCustomer, initialName = '', onSaved, onSelectExisting }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [address, setAddress] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [similarWarning, setSimilarWarning] = useState(null);

  useEffect(() => {
    if (isOpen) {
      setName(editingCustomer ? editingCustomer.name : initialName || '');
      setPhone(editingCustomer ? editingCustomer.phone || '' : '');
      setAddress(editingCustomer ? editingCustomer.address || '' : '');
      setNotes(editingCustomer ? editingCustomer.notes || '' : '');
      setError('');
      setSimilarWarning(null);
    }
  }, [isOpen, editingCustomer, initialName]);

  if (!isOpen) return null;

  async function handleSave(allowSimilar = false) {
    setError('');
    setSimilarWarning(null);
    if (name.trim().length < 2) {
      setError('Customer name must be at least 2 characters.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        name: name.trim(),
        phone: phone.trim(),
        address: address.trim(),
        notes: notes.trim(),
        allow_similar: allowSimilar,
      };
      const saved = editingCustomer
        ? await api.updateCustomer(editingCustomer.id, payload)
        : await api.createCustomer(payload);
      onSaved?.(saved, Boolean(editingCustomer));
      onClose();
    } catch (err) {
      if (err.code === 'SIMILAR_CUSTOMER_EXISTS' || (err.message && err.message.toLowerCase().includes('similar customer'))) {
        setSimilarWarning({
          message: err.message,
          candidateName: name.trim(),
        });
      } else {
        setError(err.message || 'Could not save customer.');
      }
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    handleSave(false);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-emerald-100 bg-white p-6 shadow-xl dark:border-emerald-800 dark:bg-[#0F1F18]">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-emerald-900/50">
          <h3 className="text-lg font-bold text-slate-900 dark:text-emerald-50">
            {editingCustomer ? 'Edit Customer' : 'Add New Customer'}
          </h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-emerald-950"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-emerald-200">
              Customer Name <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setSimilarWarning(null);
              }}
              placeholder="e.g. Ramesh"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm focus:border-[#0D5C3E] focus:outline-none focus:ring-2 focus:ring-[#0D5C3E]/15 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-50"
              required
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-emerald-200">
              Mobile Number (Optional)
            </label>
            <input
              type="tel"
              value={phone}
              onChange={(e) => {
                setPhone(e.target.value);
                setSimilarWarning(null);
              }}
              placeholder="e.g. 9876543210"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm focus:border-[#0D5C3E] focus:outline-none focus:ring-2 focus:ring-[#0D5C3E]/15 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-50"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-emerald-200">
              Address (Optional)
            </label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="e.g. House 42, Main Bazaar, Sector 4"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm focus:border-[#0D5C3E] focus:outline-none focus:ring-2 focus:ring-[#0D5C3E]/15 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-50"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-emerald-200">
              Notes (Optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Monthly milk and grocery buyer"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm focus:border-[#0D5C3E] focus:outline-none focus:ring-2 focus:ring-[#0D5C3E]/15 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-50"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
              {error}
            </div>
          )}

          {similarWarning && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 dark:border-amber-700 dark:bg-amber-950/50 dark:text-amber-200">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />
                <div className="flex-1">
                  <p className="font-bold">Similar Account Found</p>
                  <p className="mt-0.5">{similarWarning.message}</p>
                  <p className="mt-1 text-[11px] text-amber-800 dark:text-amber-300">
                    Would you like to use the existing account or create a separate new customer?
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onSelectExisting?.(similarWarning.candidateName);
                      }}
                      className="rounded-lg bg-amber-200 px-3 py-1.5 font-bold text-amber-900 hover:bg-amber-300 dark:bg-amber-900 dark:text-amber-100"
                    >
                      Use Existing Account
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleSave(true)}
                      className="rounded-lg bg-amber-800 px-3 py-1.5 font-bold text-white hover:bg-amber-900 dark:bg-amber-700"
                    >
                      Create New Anyway
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-emerald-800 dark:text-emerald-200 dark:hover:bg-emerald-950"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#0D5C3E] px-5 py-2 text-sm font-semibold text-white hover:bg-[#09422C] disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingCustomer ? 'Save Changes' : 'Add Customer'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function CustomerAdjustmentModal({ isOpen, onClose, customer, onAdjusted }) {
  const [amount, setAmount] = useState('');
  const [adjustmentType, setAdjustmentType] = useState('DEBIT'); // DEBIT = waiver/discount (-), CREDIT = surcharge/missed (+)
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (isOpen) {
      setAmount('');
      setAdjustmentType('DEBIT');
      setReason('');
      setError('');
    }
  }, [isOpen]);

  if (!isOpen || !customer) return null;

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    const parsedAmount = parseFloat(amount);
    if (!parsedAmount || parsedAmount <= 0) {
      setError('Please enter a valid amount greater than ₹0.');
      return;
    }
    if (!reason.trim() || reason.trim().length < 2) {
      setError('A mandatory reason is required for balance adjustments (e.g. Cash rounding, Waived discount).');
      return;
    }

    setSubmitting(true);
    try {
      const saved = await api.createCustomerAdjustment(customer.id, {
        amount: parsedAmount,
        adjustment_type: adjustmentType,
        reason: reason.trim(),
      });
      onAdjusted?.(saved);
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to apply balance adjustment.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-purple-200 bg-white p-6 shadow-xl dark:border-purple-900 dark:bg-[#0F1F18]">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-emerald-900/50">
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-emerald-50">Adjust Customer Balance</h3>
            <p className="text-xs text-slate-500">{customer.name} · Current Udhaar: {formatINR(customer.outstanding_balance)}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 dark:hover:bg-emerald-950"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-emerald-200">
              Adjustment Type <span className="text-red-600">*</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setAdjustmentType('DEBIT')}
                className={`flex flex-col items-center justify-center rounded-xl border p-3 text-center transition ${
                  adjustmentType === 'DEBIT'
                    ? 'border-emerald-500 bg-emerald-50 text-emerald-900 font-bold dark:bg-emerald-950 dark:text-emerald-100'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-emerald-850 dark:bg-[#0F1F18]'
                }`}
              >
                <TrendingDown className="h-4 w-4 text-emerald-600 mb-1" />
                <span className="text-xs">Waive / Discount (-)</span>
                <span className="text-[10px] text-slate-500">Decreases balance</span>
              </button>
              <button
                type="button"
                onClick={() => setAdjustmentType('CREDIT')}
                className={`flex flex-col items-center justify-center rounded-xl border p-3 text-center transition ${
                  adjustmentType === 'CREDIT'
                    ? 'border-amber-500 bg-amber-50 text-amber-900 font-bold dark:bg-amber-950 dark:text-amber-100'
                    : 'border-slate-200 bg-white text-slate-600 dark:border-emerald-850 dark:bg-[#0F1F18]'
                }`}
              >
                <TrendingUp className="h-4 w-4 text-amber-600 mb-1" />
                <span className="text-xs">Add Correction (+)</span>
                <span className="text-[10px] text-slate-500">Increases balance</span>
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-emerald-200">
              Adjustment Amount (₹) <span className="text-red-600">*</span>
            </label>
            <input
              type="number"
              step="0.01"
              min="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="e.g. 50"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm font-bold focus:border-[#0D5C3E] focus:outline-none focus:ring-2 focus:ring-[#0D5C3E]/15 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-50"
              required
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600 dark:text-emerald-200">
              Mandatory Reason <span className="text-red-600">*</span>
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Rounding waiver / Discount approved"
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm focus:border-[#0D5C3E] focus:outline-none focus:ring-2 focus:ring-[#0D5C3E]/15 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-50"
              required
            />
            <p className="mt-1 text-[11px] text-slate-500">
              This reason will be permanently recorded in the audit trail.
            </p>
          </div>

          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-emerald-800 dark:text-emerald-200 dark:hover:bg-emerald-950"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="rounded-xl bg-purple-700 px-5 py-2 text-sm font-semibold text-white hover:bg-purple-800 disabled:opacity-50"
            >
              {submitting ? 'Applying...' : 'Confirm Adjustment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export default function CustomersPage({
  customers = [],
  onDataChanged,
  onOpenTransactionModal,
  onOpenCustomerForm,
  refreshSignal,
}) {
  const { t } = useI18n();
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState('ALL'); // ALL, OUTSTANDING, FULLY_PAID, RECENT
  const [sortBy, setSortBy] = useState('BALANCE_DESC'); // BALANCE_DESC, NAME_ASC, RECENT
  const [selectedLedger, setSelectedLedger] = useState(null);
  const [ledgerLoading, setLedgerLoading] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteWarning, setDeleteWarning] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [pageError, setPageError] = useState('');
  const [adjustmentCustomer, setAdjustmentCustomer] = useState(null);

  // Customer filtering & sorting
  const filteredCustomers = customers
    .filter((c) => {
      const q = search.trim().toLowerCase();
      const matchesSearch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').includes(q) ||
        (c.address || '').toLowerCase().includes(q);

      let matchesFilter = true;
      if (filterType === 'OUTSTANDING') {
        matchesFilter = c.outstanding_balance > 0;
      } else if (filterType === 'FULLY_PAID') {
        matchesFilter = c.outstanding_balance <= 0;
      } else if (filterType === 'RECENT') {
        matchesFilter = Boolean(c.last_transaction_date);
      }

      return matchesSearch && matchesFilter;
    })
    .sort((a, b) => {
      if (sortBy === 'BALANCE_DESC') {
        return (b.outstanding_balance || 0) - (a.outstanding_balance || 0);
      }
      if (sortBy === 'NAME_ASC') {
        return a.name.localeCompare(b.name);
      }
      if (sortBy === 'RECENT') {
        const da = a.last_transaction_date || a.updated_at || '';
        const db = b.last_transaction_date || b.updated_at || '';
        return db.localeCompare(da);
      }
      return 0;
    });

  async function openLedger(customerId) {
    setLedgerLoading(true);
    setPageError('');
    try {
      const data = await api.getCustomerLedger(customerId);
      setSelectedLedger(data);
    } catch (err) {
      setPageError(err.message || 'Could not load customer ledger.');
    } finally {
      setLedgerLoading(false);
    }
  }

  useEffect(() => {
    if (selectedLedger?.customer?.id) {
      openLedger(selectedLedger.customer.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  async function attemptDelete(customer, force = false) {
    setDeleting(true);
    setPageError('');
    try {
      await api.deleteCustomer(customer.id, { force });
      setDeleteTarget(null);
      setDeleteWarning('');
      if (selectedLedger?.customer?.id === customer.id) {
        setSelectedLedger(null);
      }
      await onDataChanged?.();
    } catch (err) {
      if (err.code === 'CUSTOMER_HAS_TRANSACTIONS') {
        setDeleteTarget(customer);
        setDeleteWarning(err.message);
      } else {
        setPageError(err.message || 'Failed to delete customer.');
      }
    } finally {
      setDeleting(false);
    }
  }

  // Individual Customer Ledger View
  if (selectedLedger) {
    const { customer, transactions } = selectedLedger;
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setSelectedLedger(null)}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
          >
            <ArrowLeft className="h-4 w-4" />
            Back to Customers
          </button>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => onOpenCustomerForm(customer)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
            >
              <Edit2 className="h-3.5 w-3.5" />
              {t('common.edit')} Profile
            </button>
            <button
              type="button"
              onClick={() => {
                setDeleteTarget(customer);
                setDeleteWarning('');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-white px-3.5 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-800 dark:bg-red-950 dark:text-red-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {t('common.delete')}
            </button>
          </div>
        </div>

        {/* Customer Profile & Ledger Cards */}
        <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <div className="flex items-center gap-3">
                <h2 className="text-2xl font-extrabold text-slate-900 dark:text-emerald-50">{customer.name}</h2>
                <span
                  className={`rounded-full px-3 py-1 text-xs font-extrabold ${
                    customer.outstanding_balance > 0
                      ? 'bg-amber-100 text-amber-800 border border-amber-200 dark:bg-amber-950 dark:text-amber-200'
                      : customer.outstanding_balance < 0
                      ? 'bg-teal-100 text-teal-800 border border-teal-200'
                      : 'bg-emerald-100 text-emerald-800 border border-emerald-200 dark:bg-emerald-950 dark:text-emerald-200'
                  }`}
                >
                  {customer.payment_status}
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-500 dark:text-emerald-200/75">
                <span className="inline-flex items-center gap-1.5">
                  <Phone className="h-3.5 w-3.5 text-[#0D5C3E]" />
                  {customer.phone || 'No phone recorded'}
                </span>
                {customer.address && (
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 text-[#0D5C3E]" />
                    {customer.address}
                  </span>
                )}
                {customer.last_transaction_date && (
                  <span className="inline-flex items-center gap-1.5">
                    <Clock className="h-3.5 w-3.5 text-[#0D5C3E]" />
                    Last Transaction: {customer.last_transaction_date}
                  </span>
                )}
                {customer.notes && <span>· Note: {customer.notes}</span>}
              </div>
            </div>

            {/* Quick Action Buttons */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => onOpenTransactionModal('CREDIT', customer.id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-amber-700 shadow-xs"
              >
                <Plus className="h-4 w-4" />
                Add Udhaar
              </button>
              <button
                type="button"
                onClick={() => onOpenTransactionModal('PAYMENT', customer.id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D5C3E] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#09422C] shadow-xs"
              >
                <Plus className="h-4 w-4" />
                Record Payment
              </button>
              <button
                type="button"
                onClick={() => setAdjustmentCustomer(customer)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-purple-300 bg-purple-50 px-3.5 py-2.5 text-xs font-bold text-purple-800 hover:bg-purple-100 dark:border-purple-800 dark:bg-purple-950 dark:text-purple-200"
              >
                <SlidersHorizontal className="h-4 w-4" />
                Adjust Balance
              </button>
            </div>
          </div>

          {/* Ledger Financial Summary Grid */}
          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="rounded-xl bg-[#E8F7F0] p-4 ring-1 ring-[#0D5C3E]/20 dark:bg-emerald-900/50">
              <p className="text-xs font-semibold uppercase text-[#0D5C3E] dark:text-emerald-200">
                Outstanding Balance
              </p>
              <p className="tabular-nums mt-1 text-2xl font-black text-[#0D5C3E] dark:text-emerald-100">
                {formatINR(customer.outstanding_balance)}
              </p>
              <p className="mt-1 text-[11px] text-emerald-800/80 dark:text-emerald-300">
                {customer.outstanding_balance > 0 ? 'Pending collection from customer' : 'Account in good standing'}
              </p>
            </div>
            <div className="rounded-xl bg-amber-50/80 p-4 dark:bg-amber-950/30">
              <p className="text-xs font-semibold uppercase text-amber-800 dark:text-amber-300">
                Total Credit Given
              </p>
              <p className="tabular-nums mt-1 text-xl font-extrabold text-amber-900 dark:text-amber-200">
                {formatINR(customer.total_credit)}
              </p>
              <p className="mt-1 text-[11px] text-amber-700/80 dark:text-amber-300">
                All-time purchases on credit
              </p>
            </div>
            <div className="rounded-xl bg-emerald-50/80 p-4 dark:bg-emerald-950/30">
              <p className="text-xs font-semibold uppercase text-emerald-800 dark:text-emerald-300">
                Total Repayments Received
              </p>
              <p className="tabular-nums mt-1 text-xl font-extrabold text-emerald-900 dark:text-emerald-200">
                {formatINR(customer.total_payments)}
              </p>
              <p className="mt-1 text-[11px] text-emerald-700/80 dark:text-emerald-300">
                Collected payments & settlements
              </p>
            </div>
            <div className="rounded-xl bg-slate-50 p-4 dark:bg-emerald-950/20">
              <p className="text-xs font-semibold uppercase text-slate-600 dark:text-emerald-300">
                Ledger Activity
              </p>
              <p className="tabular-nums mt-1 text-xl font-extrabold text-slate-800 dark:text-emerald-100">
                {customer.transaction_count} Txn(s)
              </p>
              <p className="mt-1 text-[11px] text-slate-500 dark:text-emerald-300/70">
                Last: {customer.last_transaction_date || '—'}
              </p>
            </div>
          </div>
        </div>

        {/* Chronological Transaction Ledger Table */}
        <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="flex items-center justify-between mb-2">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-emerald-50">Customer Transaction History</h3>
              <p className="text-xs text-slate-500">Audit-safe chronological ledger with verified running balance.</p>
            </div>
            <span className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
              {transactions.length} record(s)
            </span>
          </div>

          {ledgerLoading ? (
            <p className="mt-4 text-sm text-slate-500">Refreshing ledger...</p>
          ) : transactions.length === 0 ? (
            <div className="mt-4 rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 p-8 text-center dark:border-emerald-800 dark:bg-emerald-950/20">
              <p className="text-sm font-semibold text-slate-700 dark:text-emerald-200">
                No transactions recorded for {customer.name} yet
              </p>
              <p className="mt-1 text-xs text-slate-500">
                Add udhaar or record a payment using the buttons above or hands-free voice commands.
              </p>
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs font-semibold uppercase tracking-wider text-slate-500 dark:border-emerald-900/60 dark:text-emerald-200/70">
                    <th className="py-3 pr-4">Txn ID</th>
                    <th className="py-3 pr-4">Date & Time</th>
                    <th className="py-3 pr-4">Type</th>
                    <th className="py-3 pr-4">Description / Reason</th>
                    <th className="py-3 pr-4 text-right">Credit (+)</th>
                    <th className="py-3 pr-4 text-right">Payment (-)</th>
                    <th className="py-3 text-right">Running Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-emerald-900/50">
                  {transactions.map((t) => {
                    const meta = TRANSACTION_META[t.transaction_type] || TRANSACTION_META.SALE;
                    return (
                      <tr key={t.id} className="hover:bg-slate-50/70 dark:hover:bg-emerald-950/30">
                        <td className="py-3 pr-4 font-mono text-xs text-slate-500 dark:text-emerald-300">
                          {t.id}
                        </td>
                        <td className="py-3 pr-4 text-xs text-slate-500 dark:text-emerald-200/80">
                          {formatDateTime(t.created_at)}
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                          >
                            {t.transaction_type === 'ADJUSTMENT' && t.adjustment_type
                              ? `ADJ (${t.adjustment_type})`
                              : meta.shortLabel}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-slate-700 dark:text-emerald-100">
                          <span>{t.description}</span>
                          {t.adjustment_reason && (
                            <span className="block text-[11px] text-purple-700 dark:text-purple-300">
                              Reason: {t.adjustment_reason}
                            </span>
                          )}
                        </td>
                        <td className="tabular-nums py-3 pr-4 text-right font-bold text-amber-700 dark:text-amber-300">
                          {t.credit_amount ? formatINR(t.credit_amount) : '—'}
                        </td>
                        <td className="tabular-nums py-3 pr-4 text-right font-bold text-emerald-700 dark:text-emerald-300">
                          {t.payment_amount ? formatINR(t.payment_amount) : '—'}
                        </td>
                        <td className="tabular-nums py-3 text-right font-black text-slate-900 dark:text-emerald-50">
                          {t.running_balance !== null && t.running_balance !== undefined
                            ? formatINR(t.running_balance)
                            : '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {adjustmentCustomer && (
          <CustomerAdjustmentModal
            isOpen={Boolean(adjustmentCustomer)}
            customer={adjustmentCustomer}
            onClose={() => setAdjustmentCustomer(null)}
            onAdjusted={async () => {
              await openLedger(customer.id);
              await onDataChanged?.();
            }}
          />
        )}
      </div>
    );
  }

  // Customers Master List View
  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-emerald-50">
            Customer Udhaar & Ledger
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-emerald-200/75">
            Manage customer accounts, track credit (udhaar), repayments, adjustments, and chronological history.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onOpenCustomerForm(null)}
          className="inline-flex items-center gap-2 rounded-xl bg-[#0D5C3E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#09422C] shadow-xs"
        >
          <UserPlus className="h-4 w-4" />
          Add Customer
        </button>
      </div>

      {pageError && (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/40 dark:text-red-200">
          {pageError}
        </div>
      )}

      {/* Filter and Search Bar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customers by name, mobile, or address..."
            className="w-full rounded-xl border border-slate-200 bg-white py-2.5 ps-10 pe-4 text-sm focus:border-[#0D5C3E] focus:outline-none dark:border-emerald-800 dark:bg-[#0F1F18] dark:text-emerald-50"
          />
        </div>

        {/* Filter Pills */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl border border-slate-200 bg-white p-1 dark:border-emerald-800 dark:bg-[#0F1F18]">
            <button
              type="button"
              onClick={() => setFilterType('ALL')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                filterType === 'ALL'
                  ? 'bg-[#0D5C3E] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-emerald-200'
              }`}
            >
              All ({customers.length})
            </button>
            <button
              type="button"
              onClick={() => setFilterType('OUTSTANDING')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                filterType === 'OUTSTANDING'
                  ? 'bg-[#0D5C3E] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-emerald-200'
              }`}
            >
              Outstanding ({customers.filter((c) => c.outstanding_balance > 0).length})
            </button>
            <button
              type="button"
              onClick={() => setFilterType('FULLY_PAID')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                filterType === 'FULLY_PAID'
                  ? 'bg-[#0D5C3E] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-emerald-200'
              }`}
            >
              Fully Paid ({customers.filter((c) => c.outstanding_balance <= 0).length})
            </button>
            <button
              type="button"
              onClick={() => setFilterType('RECENT')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                filterType === 'RECENT'
                  ? 'bg-[#0D5C3E] text-white shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 dark:text-emerald-200'
              }`}
            >
              Recent
            </button>
          </div>

          {/* Sort Selector */}
          <select
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value)}
            className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 focus:border-[#0D5C3E] focus:outline-none dark:border-emerald-800 dark:bg-[#0F1F18] dark:text-emerald-100"
          >
            <option value="BALANCE_DESC">Highest Udhaar First</option>
            <option value="NAME_ASC">Name (A-Z)</option>
            <option value="RECENT">Recent Activity</option>
          </select>
        </div>
      </div>

      {/* Customer List Grid */}
      {filteredCustomers.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-emerald-200 bg-white px-6 py-14 text-center dark:border-emerald-800 dark:bg-[#0F1F18]">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#E8F7F0] text-[#0D5C3E]">
            <Users className="h-6 w-6" />
          </div>
          <h3 className="mt-3 text-base font-bold text-slate-900 dark:text-emerald-50">
            {customers.length === 0 ? 'No customers added yet' : 'No matching customers'}
          </h3>
          <p className="mt-1 max-w-sm text-xs text-slate-500">
            {customers.length === 0
              ? 'Add your first kirana customer (for example, Ramesh) or speak "Add Ramesh as a new customer" to the voice assistant.'
              : 'Try clearing your search or switching the filter pills.'}
          </p>
          {customers.length === 0 && (
            <button
              type="button"
              onClick={() => onOpenCustomerForm(null)}
              className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#0D5C3E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#09422C]"
            >
              <UserPlus className="h-4 w-4" />
              Add First Customer
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {filteredCustomers.map((c) => (
            <div
              key={c.id}
              className="flex flex-col justify-between rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs transition hover:border-[#0D5C3E]/40 hover:shadow-sm dark:border-emerald-900/60 dark:bg-[#0F1F18]"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => openLedger(c.id)}
                    className="text-start hover:underline"
                  >
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-bold text-slate-900 dark:text-emerald-50">{c.name}</h3>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                          c.outstanding_balance > 0
                            ? 'bg-amber-100 text-amber-800'
                            : 'bg-emerald-100 text-emerald-800'
                        }`}
                      >
                        {c.payment_status}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {c.phone || 'No phone'} {c.address ? `· ${c.address}` : ''}
                    </p>
                  </button>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => onOpenCustomerForm(c)}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-emerald-950"
                      title={t('common.edit')}
                    >
                      <Edit2 className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setDeleteTarget(c);
                        setDeleteWarning('');
                      }}
                      className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600 dark:hover:bg-red-950"
                      title={t('common.delete')}
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {/* 3 Metric Mini-Row */}
                <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-[#F6FAF7] p-3 text-center dark:bg-emerald-950/40">
                  <div>
                    <p className="text-[10px] font-semibold uppercase text-slate-400">Total Credit</p>
                    <p className="tabular-nums mt-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                      {formatINR(c.total_credit)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold uppercase text-slate-400">Repayments</p>
                    <p className="tabular-nums mt-0.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                      {formatINR(c.total_payments)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] font-semibold uppercase text-slate-400">Udhaar Due</p>
                    <p
                      className={`tabular-nums mt-0.5 text-xs font-extrabold ${
                        c.outstanding_balance > 0 ? 'text-[#0D5C3E] dark:text-emerald-300' : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {formatINR(c.outstanding_balance)}
                    </p>
                  </div>
                </div>
              </div>

              {/* Bottom Quick-Action Row */}
              <div className="mt-4 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-emerald-900/50">
                <button
                  type="button"
                  onClick={() => openLedger(c.id)}
                  className="text-xs font-bold text-[#0D5C3E] hover:underline dark:text-emerald-300"
                >
                  View Ledger ({c.transaction_count} txns) →
                </button>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => onOpenTransactionModal('CREDIT', c.id)}
                    className="rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 hover:bg-amber-100 dark:bg-amber-950 dark:text-amber-200"
                  >
                    + Credit
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenTransactionModal('PAYMENT', c.id)}
                    className="rounded-lg bg-[#E8F7F0] px-2.5 py-1 text-[11px] font-semibold text-[#0D5C3E] hover:bg-emerald-100 dark:bg-emerald-900/50 dark:text-emerald-200"
                  >
                    - Pay
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {deleteTarget && (
        <DeleteCustomerDialog
          customer={deleteTarget}
          warning={deleteWarning}
          deleting={deleting}
          onCancel={() => {
            setDeleteTarget(null);
            setDeleteWarning('');
          }}
          onConfirm={(force) => attemptDelete(deleteTarget, force)}
        />
      )}
    </div>
  );
}

function DeleteCustomerDialog({ customer, warning, deleting, onCancel, onConfirm }) {
  const needsForce = Boolean(warning) || customer.transaction_count > 0;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl border border-red-200 bg-white p-6 shadow-xl dark:border-red-900 dark:bg-[#0F1F18]">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-red-100 text-red-600 dark:bg-red-950">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-emerald-50">Delete {customer.name}?</h3>
            <p className="mt-1 text-sm text-slate-600 dark:text-emerald-200/80">
              {warning ||
                (customer.transaction_count > 0
                  ? `${customer.name} has ${customer.transaction_count} transaction(s) and an outstanding balance of ${formatINR(customer.outstanding_balance)}. Deleting will permanently remove their entire ledger.`
                  : `Are you sure you want to remove ${customer.name}?`)}
            </p>
          </div>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-emerald-800 dark:text-emerald-200"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={() => onConfirm(needsForce)}
            className="rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
          >
            {deleting
              ? 'Deleting...'
              : needsForce
                ? 'Delete Customer & Ledger'
                : 'Confirm Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}
