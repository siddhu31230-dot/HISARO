import React, { useEffect, useState } from 'react';
import { Plus, Receipt, Trash2, TrendingUp, X } from 'lucide-react';
import { api } from '../api/client';
import { useI18n } from '../i18n';
import { formatDateOnly, formatINR } from '../utils/formatters';

const EXPENSE_CATEGORIES = [
  'Electricity & Utilities',
  'Staff Salary',
  'Rent',
  'Stock Purchase',
  'Transport',
  'Packaging',
  'Other',
];

export default function ExpensesPage({ dashboard, refreshSignal, onDataChanged }) {
  const { t } = useI18n();
  const [expenses, setExpenses] = useState([]);
  const [loading, setLoading] = useState(true);
  const [category, setCategory] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [modalOpen, setModalOpen] = useState(false);

  async function loadExpenses() {
    setLoading(true);
    try {
      const data = await api.listExpenses({ category, dateFrom, dateTo });
      setExpenses(data);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadExpenses();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [category, dateFrom, dateTo, refreshSignal]);

  async function handleDelete(id) {
    await api.deleteExpense(id);
    await loadExpenses();
    await onDataChanged?.();
  }

  const totalFilteredExpenses = expenses.reduce((sum, e) => sum + e.amount, 0);
  const todaySales = dashboard?.today_sales || 0;
  const todayExpenses = dashboard?.today_expenses || 0;
  const estDailyProfit = dashboard?.estimated_daily_profit ?? todaySales - todayExpenses;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs sm:flex-row sm:items-center dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <div>
          <h2 className="text-xl font-bold">{t('expenses.title')}</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-emerald-200/70">
            {t('expenses.subtitle')}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D5C3E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#09422C]"
        >
          <Plus className="h-4 w-4" />
          {t('expenses.addExpense')}
        </button>
      </div>

      {/* Revenue vs Expense vs Estimated Profit Clarity Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
        <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <p className="text-xs font-semibold uppercase text-slate-500">
            {t('expenses.todayRevenue')}
          </p>
          <p className="tabular-nums mt-2 text-2xl font-extrabold text-[#0D5C3E] dark:text-emerald-300">
            {formatINR(todaySales)}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <p className="text-xs font-semibold uppercase text-slate-500">
            {t('expenses.todayExpenses')}
          </p>
          <p className="tabular-nums mt-2 text-2xl font-extrabold text-amber-700 dark:text-amber-300">
            {formatINR(todayExpenses)}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-200 bg-[#E8F7F0]/70 p-5 shadow-xs dark:border-emerald-800 dark:bg-emerald-950/50">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold uppercase text-[#0D5C3E] dark:text-emerald-300">
              {t('expenses.estDailyProfit')}
            </p>
            <TrendingUp className="h-4 w-4 text-[#0D5C3E] dark:text-emerald-300" />
          </div>
          <p className="tabular-nums mt-2 text-2xl font-extrabold text-[#0D5C3E] dark:text-emerald-200">
            {formatINR(estDailyProfit)}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <p className="text-xs font-semibold uppercase text-slate-500">
            {t('expenses.filteredTotal')}
          </p>
          <p className="tabular-nums mt-2 text-2xl font-extrabold">
            {formatINR(totalFilteredExpenses)}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-100 bg-white p-4 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
        >
          <option value="">All Categories</option>
          {EXPENSE_CATEGORIES.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </select>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
        />
      </div>

      {/* Table */}
      <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">Loading expenses...</p>
        ) : expenses.length === 0 ? (
          <div className="flex flex-col items-center py-10 text-center">
            <Receipt className="h-8 w-8 text-[#0D5C3E]" />
            <p className="mt-2 text-sm font-bold">No expenses recorded</p>
            <p className="text-xs text-slate-500">
              Add rent, electricity, transport, or staff expenses to calculate net profit.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs uppercase text-slate-400 dark:border-emerald-900">
                  <th className="py-2.5 pr-4">Date</th>
                  <th className="py-2.5 pr-4">Category</th>
                  <th className="py-2.5 pr-4">Description</th>
                  <th className="py-2.5 pr-4">Mode</th>
                  <th className="py-2.5 pr-4 text-right">Amount</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-emerald-900/50">
                {expenses.map((e) => (
                  <tr key={e.id}>
                    <td className="py-3 pr-4 text-xs text-slate-500">
                      {formatDateOnly(e.business_date)}
                    </td>
                    <td className="py-3 pr-4">
                      <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-[11px] font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                        {e.category}
                      </span>
                    </td>
                    <td className="py-3 pr-4">{e.description}</td>
                    <td className="py-3 pr-4 text-xs uppercase text-slate-400">{e.payment_mode}</td>
                    <td className="tabular-nums py-3 pr-4 text-right font-bold text-amber-700 dark:text-amber-300">
                      {formatINR(e.amount)}
                    </td>
                    <td className="py-3 text-right">
                      <button
                        type="button"
                        onClick={() => handleDelete(e.id)}
                        className="rounded-lg p-1.5 text-slate-400 hover:bg-red-50 hover:text-red-600"
                        title="Delete expense"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <AddExpenseModal
          onClose={() => setModalOpen(false)}
          onSaved={async () => {
            setModalOpen(false);
            await loadExpenses();
            await onDataChanged?.();
          }}
        />
      )}
    </div>
  );
}

function AddExpenseModal({ onClose, onSaved }) {
  const [category, setCategory] = useState('Electricity & Utilities');
  const [amount, setAmount] = useState('');
  const [paymentMode, setPaymentMode] = useState('CASH');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    const num = Number(amount);
    if (!Number.isFinite(num) || num <= 0) {
      setError('Enter a valid positive amount.');
      return;
    }
    setSaving(true);
    try {
      await api.createExpense({
        category,
        amount: num,
        payment_mode: paymentMode,
        description: description.trim() || category,
        source: 'MANUAL',
      });
      onSaved();
    } catch (err) {
      setError(err.message || 'Could not save expense.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-xs">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl dark:bg-[#0F1F18]">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3 dark:border-emerald-900">
          <h3 className="text-lg font-bold">Add Daily Expense</h3>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-slate-400">
            <X className="h-5 w-5" />
          </button>
        </div>
        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
              Category
            </label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
            >
              {EXPENSE_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
                Amount (₹) *
              </label>
              <input
                type="number"
                min="1"
                step="0.01"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm font-bold dark:border-emerald-800 dark:bg-emerald-950"
                required
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
                Mode
              </label>
              <select
                value={paymentMode}
                onChange={(e) => setPaymentMode(e.target.value)}
                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
              >
                <option value="CASH">Cash</option>
                <option value="UPI">UPI</option>
                <option value="BANK">Bank Transfer</option>
              </select>
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold uppercase text-slate-500">
              Description
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. Monthly shop electricity bill"
              className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
            />
          </div>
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
              {saving ? 'Saving...' : 'Save Expense'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
