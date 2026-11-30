import React, { useEffect, useState } from 'react';
import { AlertTriangle, Edit2, History, Package, Plus, Search, Trash2, X } from 'lucide-react';
import { api } from '../api/client';
import { useI18n } from '../i18n';
import { formatDateTime, formatINR } from '../utils/formatters';

const CATEGORIES = ['Groceries', 'Rice', 'Pulses', 'Beverages', 'Dairy', 'Household'];
const UNITS = ['kg', 'g', 'L', 'ml', 'pack', 'pcs'];

export default function InventoryPage({ refreshSignal, onDataChanged }) {
  const { t } = useI18n();
  const [products, setProducts] = useState([]);
  const [movements, setMovements] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [stockFilter, setStockFilter] = useState('');
  const [viewMode, setViewMode] = useState('products'); // 'products' | 'history'

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [adjustTarget, setAdjustTarget] = useState(null);
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  async function handleDeleteProduct() {
    if (!deleteTarget) return;
    setDeleting(true);
    setError('');
    try {
      await api.deleteProduct(deleteTarget.id);
      setDeleteTarget(null);
      await loadInventory();
      await onDataChanged?.();
    } catch (err) {
      setError(err.message || 'Could not delete product.');
    } finally {
      setDeleting(false);
    }
  }

  async function loadInventory() {
    setLoading(true);
    setError('');
    try {
      const [prods, movs] = await Promise.all([
        api.listProducts({ search, category, stockFilter }),
        api.listStockMovements(),
      ]);
      setProducts(prods);
      setMovements(movs);
    } catch (err) {
      setError(err.message || 'Could not load inventory.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadInventory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, stockFilter, refreshSignal]);

  const lowCount = products.filter((p) => p.stock_status === 'LOW_STOCK').length;
  const outCount = products.filter((p) => p.stock_status === 'OUT_OF_STOCK').length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs sm:flex-row sm:items-center dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <div>
          <h2 className="text-xl font-bold">{t('inventory.title')}</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-emerald-200/70">
            {t('inventory.subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setViewMode((m) => (m === 'products' ? 'history' : 'products'))}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
          >
            <History className="h-4 w-4" />
            {viewMode === 'products' ? t('inventory.stockHistory') : t('inventory.productsList')}
          </button>
          <button
            type="button"
            onClick={() => {
              setEditing(null);
              setFormOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D5C3E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#09422C]"
          >
            <Plus className="h-4 w-4" />
            {t('inventory.addProduct')}
          </button>
        </div>
      </div>

      {/* Low Stock / Out of Stock Alert Strip */}
      {(lowCount > 0 || outCount > 0) && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-5 py-3.5 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
          <div className="flex items-center gap-2 font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
            <span>
              Stock Alert: {outCount} out-of-stock item(s) and {lowCount} low-stock item(s) need
              restocking.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setStockFilter((f) => (f === 'LOW_STOCK' ? '' : 'LOW_STOCK'))}
            className="rounded-lg bg-amber-600 px-3 py-1 font-bold text-white hover:bg-amber-700"
          >
            {stockFilter === 'LOW_STOCK' ? 'Show All Products' : 'View Alerts Only'}
          </button>
        </div>
      )}

      {error && (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {viewMode === 'products' ? (
        <>
          <div className="grid grid-cols-1 gap-3 rounded-2xl border border-emerald-100 bg-white p-4 shadow-xs sm:grid-cols-12 dark:border-emerald-900/60 dark:bg-[#0F1F18]">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                loadInventory();
              }}
              className="relative sm:col-span-6"
            >
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search products (e.g. Chawal, Dal, Milk)..."
                className="w-full rounded-xl border border-slate-200 py-2 pl-10 pr-4 text-sm dark:border-emerald-800 dark:bg-emerald-950"
              />
            </form>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm sm:col-span-3 dark:border-emerald-800 dark:bg-emerald-950"
            >
              <option value="">All Categories</option>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <select
              value={stockFilter}
              onChange={(e) => setStockFilter(e.target.value)}
              className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm sm:col-span-3 dark:border-emerald-800 dark:bg-emerald-950"
            >
              <option value="">All Stock Levels</option>
              <option value="LOW_STOCK">Low & Out of Stock</option>
              <option value="OUT_OF_STOCK">Out of Stock Only</option>
            </select>
          </div>

          {loading ? (
            <div className="h-48 animate-pulse rounded-2xl bg-white p-6 dark:bg-[#0F1F18]" />
          ) : products.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-emerald-200 bg-white p-12 text-center dark:border-emerald-800 dark:bg-[#0F1F18]">
              <Package className="h-8 w-8 text-[#0D5C3E]" />
              <p className="mt-3 text-base font-bold">No products found</p>
              <p className="mt-1 text-xs text-slate-500">
                Add products like Rice, Dal, Milk, or Oil to track stock levels.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {products.map((p) => {
                const badge =
                  p.stock_status === 'OUT_OF_STOCK'
                    ? 'bg-red-100 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                    : p.stock_status === 'LOW_STOCK'
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      : 'bg-[#E8F7F0] text-[#0D5C3E] dark:bg-emerald-900/50 dark:text-emerald-300';
                const statusText =
                  p.stock_status === 'OUT_OF_STOCK'
                    ? 'Out of Stock'
                    : p.stock_status === 'LOW_STOCK'
                      ? 'Low Stock'
                      : 'In Stock';

                return (
                  <div
                    key={p.id}
                    className="flex flex-col justify-between rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]"
                  >
                    <div>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                            {p.category}
                          </span>
                          <h3 className="text-base font-bold">{p.name}</h3>
                        </div>
                        <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${badge}`}>
                          {statusText}
                        </span>
                      </div>

                      <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-[#F6FAF7] p-3 text-center dark:bg-emerald-950/40">
                        <div>
                          <p className="text-[10px] font-semibold uppercase text-slate-400">Buy</p>
                          <p className="tabular-nums text-xs font-bold">
                            {formatINR(p.purchase_price)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] font-semibold uppercase text-slate-400">Sell</p>
                          <p className="tabular-nums text-xs font-bold text-[#0D5C3E] dark:text-emerald-300">
                            {formatINR(p.selling_price)}
                          </p>
                        </div>
                        <div>
                          <p className="text-[10px] font-semibold uppercase text-slate-400">Stock</p>
                          <p className="tabular-nums text-xs font-extrabold">
                            {p.quantity} {p.unit}
                          </p>
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 dark:border-emerald-900/50">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(p);
                            setFormOpen(true);
                          }}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:text-emerald-200/80"
                        >
                          <Edit2 className="h-3.5 w-3.5" />
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(p)}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-slate-400 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Delete
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => setAdjustTarget(p)}
                        className="rounded-lg bg-[#E8F7F0] px-3 py-1.5 text-xs font-bold text-[#0D5C3E] hover:bg-emerald-100 dark:bg-emerald-900/60 dark:text-emerald-200"
                      >
                        Update Stock
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      ) : (
        <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <h3 className="text-base font-bold">Stock Movement History</h3>
          {movements.length === 0 ? (
            <p className="mt-4 text-sm text-slate-500">No stock movements logged yet.</p>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-100 text-xs uppercase text-slate-400 dark:border-emerald-900">
                    <th className="py-2.5 pr-4">Date & Time</th>
                    <th className="py-2.5 pr-4">Product</th>
                    <th className="py-2.5 pr-4">Change</th>
                    <th className="py-2.5 pr-4">New Stock</th>
                    <th className="py-2.5 pr-4">Reason</th>
                    <th className="py-2.5">Source</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-emerald-900/50">
                  {movements.map((m) => (
                    <tr key={m.id}>
                      <td className="py-3 pr-4 text-xs text-slate-500">
                        {formatDateTime(m.created_at)}
                      </td>
                      <td className="py-3 pr-4 font-semibold">{m.product_name}</td>
                      <td
                        className={`tabular-nums py-3 pr-4 font-bold ${
                          m.delta_quantity >= 0 ? 'text-emerald-600' : 'text-amber-600'
                        }`}
                      >
                        {m.delta_quantity >= 0 ? `+${m.delta_quantity}` : m.delta_quantity} {m.unit}
                      </td>
                      <td className="tabular-nums py-3 pr-4 font-semibold">
                        {m.new_quantity} {m.unit}
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600 dark:text-emerald-100/70">
                        {m.reason}
                      </td>
                      <td className="py-3 text-xs uppercase text-slate-400">{m.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {formOpen && (
        <ProductFormModal
          editing={editing}
          onClose={() => setFormOpen(false)}
          onSaved={async () => {
            setFormOpen(false);
            await loadInventory();
            await onDataChanged?.();
          }}
        />
      )}

      {adjustTarget && (
        <StockAdjustModal
          product={adjustTarget}
          onClose={() => setAdjustTarget(null)}
          onSaved={async () => {
            setAdjustTarget(null);
            await loadInventory();
            await onDataChanged?.();
          }}
        />
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-red-200 bg-white p-6 shadow-xl dark:bg-[#0F1F18]">
            <h3 className="text-base font-bold">Delete {deleteTarget.name}?</h3>
            <p className="mt-1 text-xs text-slate-500">
              This removes {deleteTarget.name} ({deleteTarget.quantity} {deleteTarget.unit}) from inventory.
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="rounded-xl border px-4 py-2 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={handleDeleteProduct}
                className="rounded-xl bg-red-600 px-4 py-2 text-xs font-bold text-white"
              >
                {deleting ? 'Deleting...' : 'Delete Product'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function ProductFormModal({ editing, onClose, onSaved }) {
  const [form, setForm] = useState({
    name: editing?.name || '',
    category: editing?.category || 'Groceries',
    unit: editing?.unit || 'kg',
    purchase_price: editing?.purchase_price ?? '',
    selling_price: editing?.selling_price ?? '',
    quantity: editing?.quantity ?? '',
    low_stock_threshold: editing?.low_stock_threshold ?? 5,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: form.name.trim(),
        category: form.category,
        unit: form.unit,
        purchase_price: Number(form.purchase_price || 0),
        selling_price: Number(form.selling_price || 0),
        low_stock_threshold: Number(form.low_stock_threshold || 5),
        ...(editing ? {} : { quantity: Number(form.quantity || 0) }),
      };
      if (editing) {
        await api.updateProduct(editing.id, payload);
      } else {
        await api.createProduct(payload);
      }
      onSaved();
    } catch (err) {
      setError(err.message || 'Could not save product.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-[#0F1F18]">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-emerald-900">
          <h3 className="text-lg font-bold">{editing ? 'Edit Product' : 'Add Product'}</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400">
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 grid grid-cols-2 gap-3.5">
          <div className="col-span-2">
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
              Product Name *
            </label>
            <input
              type="text"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              placeholder="e.g. Chawal (Basmati Rice)"
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
              Category
            </label>
            <select
              value={form.category}
              onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
              Unit
            </label>
            <select
              value={form.unit}
              onChange={(e) => setForm((f) => ({ ...f, unit: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
            >
              {UNITS.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
              Purchase Price (₹)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.purchase_price}
              onChange={(e) => setForm((f) => ({ ...f, purchase_price: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
              Selling Price (₹)
            </label>
            <input
              type="number"
              min="0"
              step="0.01"
              value={form.selling_price}
              onChange={(e) => setForm((f) => ({ ...f, selling_price: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
              required
            />
          </div>
          {!editing && (
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
                Opening Qty
              </label>
              <input
                type="number"
                min="0"
                step="0.1"
                value={form.quantity}
                onChange={(e) => setForm((f) => ({ ...f, quantity: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
                required
              />
            </div>
          )}
          <div className={editing ? 'col-span-2' : ''}>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
              Low-Stock Alert At
            </label>
            <input
              type="number"
              min="0"
              step="0.1"
              value={form.low_stock_threshold}
              onChange={(e) => setForm((f) => ({ ...f, low_stock_threshold: e.target.value }))}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
            />
          </div>

          {error && (
            <div className="col-span-2 rounded-xl bg-red-50 p-2.5 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="col-span-2 flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#0D5C3E] px-5 py-2 text-sm font-bold text-white"
            >
              {saving ? 'Saving...' : 'Save Product'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function StockAdjustModal({ product, onClose, onSaved }) {
  const [mode, setMode] = useState('ADD');
  const [qty, setQty] = useState('');
  const [reason, setReason] = useState('New stock received');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    const num = Number(qty);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter a positive quantity.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await api.adjustStock(product.id, {
        delta_quantity: mode === 'ADD' ? num : -num,
        reason: reason.trim() || 'Manual stock adjustment',
        source: 'MANUAL',
      });
      onSaved();
    } catch (err) {
      setError(err.message || 'Could not update stock.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-xl dark:bg-[#0F1F18]">
        <h3 className="text-lg font-bold">Update Stock: {product.name}</h3>
        <p className="text-xs text-slate-500">
          Current available: {product.quantity} {product.unit}
        </p>
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setMode('ADD');
                setReason('New stock received');
              }}
              className={`rounded-xl py-2 text-xs font-bold ${
                mode === 'ADD' ? 'bg-[#0D5C3E] text-white' : 'border border-slate-200'
              }`}
            >
              + Add Stock
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('DEDUCT');
                setReason('Stock sold / damaged');
              }}
              className={`rounded-xl py-2 text-xs font-bold ${
                mode === 'DEDUCT' ? 'bg-amber-600 text-white' : 'border border-slate-200'
              }`}
            >
              - Deduct Stock
            </button>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
              Quantity ({product.unit})
            </label>
            <input
              type="number"
              min="0.01"
              step="0.01"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm font-bold dark:border-emerald-800 dark:bg-emerald-950"
              required
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
              Reason
            </label>
            <input
              type="text"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
            />
          </div>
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
              {saving ? 'Updating...' : 'Save Stock'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
