import React, { useEffect, useState } from 'react';
import { ArrowLeft, Edit2, Phone, Plus, Search, Trash2, Truck, X } from 'lucide-react';
import { api } from '../api/client';
import { useI18n } from '../i18n';
import { formatDateOnly, formatINR } from '../utils/formatters';

export default function SuppliersPage({ refreshSignal, onDataChanged }) {
  const { t } = useI18n();
  const [suppliers, setSuppliers] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [selectedLedger, setSelectedLedger] = useState(null);
  const [supplierModalOpen, setSupplierModalOpen] = useState(false);
  const [editingSupplier, setEditingSupplier] = useState(null);
  const [txnModal, setTxnModal] = useState({ open: false, supplierId: null, txnType: 'PURCHASE' });

  async function loadSuppliers() {
    setLoading(true);
    try {
      const data = await api.listSuppliers({ search });
      setSuppliers(data);
    } finally {
      setLoading(false);
    }
  }

  async function openLedger(id) {
    const data = await api.getSupplierLedger(id);
    setSelectedLedger(data);
  }

  useEffect(() => {
    loadSuppliers();
    if (selectedLedger?.supplier?.id) {
      openLedger(selectedLedger.supplier.id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshSignal]);

  const totalPending = suppliers.reduce((sum, s) => sum + Math.max(0, s.pending_balance), 0);

  if (selectedLedger) {
    const { supplier, transactions } = selectedLedger;
    return (
      <div className="space-y-6">
        <button
          type="button"
          onClick={() => setSelectedLedger(null)}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-semibold dark:border-emerald-800 dark:bg-[#0F1F18]"
        >
          <ArrowLeft className="h-4 w-4" /> {t('suppliers.backToSuppliers')}
        </button>

        <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <span className="text-xs font-semibold uppercase text-[#0D5C3E] dark:text-emerald-300">
                {supplier.category}
              </span>
              <h2 className="text-2xl font-extrabold">{supplier.name}</h2>
              <p className="mt-1 flex items-center gap-2 text-xs text-slate-500">
                <Phone className="h-3.5 w-3.5" /> {supplier.phone || '—'}
                {supplier.address && ` · ${supplier.address}`}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() =>
                  setTxnModal({ open: true, supplierId: supplier.id, txnType: 'PURCHASE' })
                }
                className="rounded-xl bg-amber-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-amber-700"
              >
                {t('suppliers.purchaseBill')}
              </button>
              <button
                type="button"
                onClick={() =>
                  setTxnModal({ open: true, supplierId: supplier.id, txnType: 'PAYMENT' })
                }
                className="rounded-xl bg-[#0D5C3E] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#09422C]"
              >
                {t('suppliers.recordPayment')}
              </button>
              <button
                type="button"
                onClick={async () => {
                  if (window.confirm(`Delete supplier ${supplier.name}? If transactions exist, force delete will be required.`)) {
                    try {
                      await api.deleteSupplier(supplier.id);
                      setSelectedLedger(null);
                      loadSuppliers();
                      onDataChanged?.();
                    } catch (err) {
                      if (window.confirm(`${err.message} Do you want to force delete permanently?`)) {
                        await api.deleteSupplier(supplier.id, { force: true });
                        setSelectedLedger(null);
                        loadSuppliers();
                        onDataChanged?.();
                      }
                    }
                  }
                }}
                className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-bold text-rose-700 hover:bg-rose-100 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-300"
                title="Deactivate / Delete Supplier"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-xl bg-amber-50/80 p-4 dark:bg-amber-950/30">
              <p className="text-xs font-semibold uppercase text-amber-800 dark:text-amber-300">
                {t('suppliers.totalPurchases')}
              </p>
              <p className="tabular-nums mt-1 text-xl font-extrabold">
                {formatINR(supplier.total_purchases)}
              </p>
            </div>
            <div className="rounded-xl bg-emerald-50/80 p-4 dark:bg-emerald-950/30">
              <p className="text-xs font-semibold uppercase text-emerald-800 dark:text-emerald-300">
                {t('suppliers.totalPaid')}
              </p>
              <p className="tabular-nums mt-1 text-xl font-extrabold">
                {formatINR(supplier.total_paid)}
              </p>
            </div>
            <div className="rounded-xl bg-[#E8F7F0] p-4 dark:bg-emerald-900/50">
              <p className="text-xs font-semibold uppercase text-[#0D5C3E] dark:text-emerald-200">
                {t('suppliers.pendingPayable')}
              </p>
              <p className="tabular-nums mt-1 text-xl font-extrabold text-[#0D5C3E] dark:text-emerald-200">
                {formatINR(supplier.pending_balance)}
              </p>
            </div>
          </div>
        </div>

        <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <h3 className="text-base font-bold">Purchase & Payment History</h3>
          {transactions.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No supplier bills or payments yet.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-xs uppercase text-slate-400 dark:border-emerald-900">
                    <th className="py-2.5 pr-4">Date</th>
                    <th className="py-2.5 pr-4">Type</th>
                    <th className="py-2.5 pr-4">Description</th>
                    <th className="py-2.5 text-right">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-emerald-900/50">
                  {transactions.map((t) => (
                    <tr key={t.id}>
                      <td className="py-3 pr-4 text-xs text-slate-500">
                        {formatDateOnly(t.business_date)}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            t.txn_type === 'PURCHASE'
                              ? 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                              : 'bg-[#E8F7F0] text-[#0D5C3E] dark:bg-emerald-950 dark:text-emerald-300'
                          }`}
                        >
                          {t.txn_type}
                        </span>
                      </td>
                      <td className="py-3 pr-4">{t.description}</td>
                      <td className="tabular-nums py-3 text-right font-bold">
                        {formatINR(t.amount)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {txnModal.open && (
          <SupplierTxnModal
            supplierId={txnModal.supplierId}
            initialType={txnModal.txnType}
            onClose={() => setTxnModal({ open: false, supplierId: null, txnType: 'PURCHASE' })}
            onSaved={async () => {
              setTxnModal({ open: false, supplierId: null, txnType: 'PURCHASE' });
              await openLedger(supplier.id);
              await loadSuppliers();
              await onDataChanged?.();
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs sm:flex-row sm:items-center dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <div>
          <h2 className="text-xl font-bold">{t('suppliers.title')}</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-emerald-200/70">
            {t('suppliers.pendingPayable')}: <strong>{formatINR(totalPending)}</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={() => {
            setEditingSupplier(null);
            setSupplierModalOpen(true);
          }}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D5C3E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#09422C]"
        >
          <Plus className="h-4 w-4" />
          {t('suppliers.addSupplier')}
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          loadSuppliers();
        }}
        className="relative"
      >
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search suppliers by name or phone..."
          className="w-full rounded-xl border border-slate-200 bg-white py-2.5 pl-10 pr-4 text-sm dark:border-emerald-800 dark:bg-[#0F1F18]"
        />
      </form>

      {loading ? (
        <div className="h-40 animate-pulse rounded-2xl bg-white dark:bg-[#0F1F18]" />
      ) : suppliers.length === 0 ? (
        <div className="flex flex-col items-center rounded-2xl border border-dashed border-emerald-200 bg-white p-12 text-center dark:border-emerald-800 dark:bg-[#0F1F18]">
          <Truck className="h-8 w-8 text-[#0D5C3E]" />
          <p className="mt-2 text-base font-bold">No suppliers added yet</p>
          <p className="mt-1 text-xs text-slate-500">
            Add wholesale distributors to track purchase bills and pending payments.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {suppliers.map((s) => (
            <div
              key={s.id}
              className="flex flex-col justify-between rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <span className="text-[11px] font-semibold uppercase text-slate-400">
                      {s.category}
                    </span>
                    <h3 className="text-base font-bold">{s.name}</h3>
                    <p className="text-xs text-slate-500">{s.phone || 'No phone'}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingSupplier(s);
                      setSupplierModalOpen(true);
                    }}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                    title="Edit Supplier"
                  >
                    <Edit2 className="h-4 w-4" />
                  </button>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-[#F6FAF7] p-3 text-center dark:bg-emerald-950/40">
                  <div>
                    <p className="text-[10px] uppercase text-slate-400">Bills</p>
                    <p className="tabular-nums text-xs font-bold">{formatINR(s.total_purchases)}</p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-slate-400">Paid</p>
                    <p className="tabular-nums text-xs font-bold text-emerald-600">
                      {formatINR(s.total_paid)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[10px] uppercase text-slate-400">Pending</p>
                    <p className="tabular-nums text-xs font-extrabold text-amber-700 dark:text-amber-300">
                      {formatINR(s.pending_balance)}
                    </p>
                  </div>
                </div>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-emerald-900/50">
                <button
                  type="button"
                  onClick={() => openLedger(s.id)}
                  className="text-xs font-bold text-[#0D5C3E] hover:underline dark:text-emerald-300"
                >
                  View Ledger →
                </button>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() => setTxnModal({ open: true, supplierId: s.id, txnType: 'PURCHASE' })}
                    className="rounded-lg bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200"
                  >
                    + Bill
                  </button>
                  <button
                    type="button"
                    onClick={() => setTxnModal({ open: true, supplierId: s.id, txnType: 'PAYMENT' })}
                    className="rounded-lg bg-[#E8F7F0] px-2.5 py-1 text-[11px] font-semibold text-[#0D5C3E] dark:bg-emerald-900/60 dark:text-emerald-200"
                  >
                    + Pay
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {supplierModalOpen && (
        <AddSupplierModal
          editingSupplier={editingSupplier}
          onClose={() => {
            setSupplierModalOpen(false);
            setEditingSupplier(null);
          }}
          onSaved={async () => {
            setSupplierModalOpen(false);
            setEditingSupplier(null);
            await loadSuppliers();
            await onDataChanged?.();
          }}
        />
      )}

      {txnModal.open && (
        <SupplierTxnModal
          supplierId={txnModal.supplierId}
          initialType={txnModal.txnType}
          onClose={() => setTxnModal({ open: false, supplierId: null, txnType: 'PURCHASE' })}
          onSaved={async () => {
            setTxnModal({ open: false, supplierId: null, txnType: 'PURCHASE' });
            await loadSuppliers();
            await onDataChanged?.();
          }}
        />
      )}
    </div>
  );
}

function AddSupplierModal({ editingSupplier, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: editingSupplier?.name || '',
    phone: editingSupplier?.phone || '',
    address: editingSupplier?.address || '',
    category: editingSupplier?.category || 'Wholesale Distributor',
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      if (editingSupplier) {
        await api.updateSupplier(editingSupplier.id, form);
      } else {
        await api.createSupplier(form);
      }
      onSaved();
    } catch (err) {
      setError(err.message || 'Could not save supplier.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-[#0F1F18]">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-emerald-900">
          <h3 className="text-lg font-bold">{editingSupplier ? 'Edit Supplier' : 'Add Supplier'}</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400">
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <input
            type="text"
            placeholder="Supplier / Agency Name *"
            value={form.name}
            onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
            required
          />
          <input
            type="tel"
            placeholder="Phone Number"
            value={form.phone}
            onChange={(e) => setForm((f) => ({ ...f, phone: e.target.value }))}
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
          />
          <input
            type="text"
            placeholder="Category (e.g. Rice & Pulses)"
            value={form.category}
            onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
          />
          <input
            type="text"
            placeholder="Address"
            value={form.address}
            onChange={(e) => setForm((f) => ({ ...f, address: e.target.value }))}
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
          />
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="rounded-xl border px-4 py-2 text-sm">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#0D5C3E] px-5 py-2 text-sm font-bold text-white"
            >
              {saving ? 'Saving...' : 'Save Supplier'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function SupplierTxnModal({ supplierId, initialType, onClose, onSaved }) {
  const [txnType, setTxnType] = useState(initialType);
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [products, setProducts] = useState([]);
  const [selectedProductId, setSelectedProductId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.listProducts().then(setProducts).catch(() => {});
  }, []);

  async function handleSubmit(e) {
    e.preventDefault();
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter a valid amount.');
      return;
    }
    const qNum = quantity ? Number(quantity) : null;
    if (quantity && (!Number.isFinite(qNum) || qNum <= 0)) {
      setError('Enter a valid positive quantity.');
      return;
    }
    setSaving(true);
    try {
      await api.createSupplierTransaction(supplierId, {
        txn_type: txnType,
        amount: num,
        description: description.trim(),
        product_id: selectedProductId ? Number(selectedProductId) : null,
        quantity: qNum,
      });
      onSaved();
    } catch (err) {
      setError(err.message || 'Could not record transaction.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl dark:bg-[#0F1F18]">
        <h3 className="text-lg font-bold">Supplier Entry</h3>
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setTxnType('PURCHASE')}
              className={`rounded-xl py-2 text-xs font-bold ${
                txnType === 'PURCHASE' ? 'bg-amber-600 text-white' : 'border border-slate-200'
              }`}
            >
              Purchase Bill
            </button>
            <button
              type="button"
              onClick={() => setTxnType('PAYMENT')}
              className={`rounded-xl py-2 text-xs font-bold ${
                txnType === 'PAYMENT' ? 'bg-[#0D5C3E] text-white' : 'border border-slate-200'
              }`}
            >
              Payment Made
            </button>
          </div>
          <input
            type="number"
            min="1"
            step="0.01"
            placeholder="Amount (₹)"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-bold dark:border-emerald-800 dark:bg-emerald-950"
            required
          />

          {txnType === 'PURCHASE' && products.length > 0 && (
            <div className="space-y-2 rounded-xl bg-slate-50 p-3 dark:bg-emerald-950/40">
              <label className="text-[11px] font-semibold text-slate-500">
                Link to Inventory Stock Receipt (Optional)
              </label>
              <select
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-emerald-800 dark:bg-[#0F1F18]"
              >
                <option value="">-- None (General purchase bill) --</option>
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} ({p.quantity} {p.unit} in stock)
                  </option>
                ))}
              </select>
              {selectedProductId && (
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  placeholder="Received Quantity"
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs dark:border-emerald-800 dark:bg-[#0F1F18]"
                  required
                />
              )}
            </div>
          )}

          <input
            type="text"
            placeholder="Description (e.g. 50kg Rice bill)"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
          />
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" onClick={onClose} className="rounded-xl border px-4 py-2 text-xs">
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#0D5C3E] px-4 py-2 text-xs font-bold text-white"
            >
              {saving ? 'Saving...' : 'Save'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
