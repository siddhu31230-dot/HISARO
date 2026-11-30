import React, { useEffect, useState } from 'react';
import { Download, Plus, Receipt, Search } from 'lucide-react';
import { api } from '../api/client';
import { TRANSACTION_META, exportToCsv, formatDateTime, formatINR } from '../utils/formatters';

export default function TransactionsPage({ onOpenTransactionModal, refreshSignal }) {
  const [transactions, setTransactions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  async function loadTransactions() {
    setLoading(true);
    setError('');
    try {
      const data = await api.listTransactions({
        transactionType: typeFilter,
        search,
        dateFrom,
        dateTo,
        limit: 200,
      });
      setTransactions(data);
    } catch (err) {
      setError(err.message || 'Unable to load transactions.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadTransactions();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [typeFilter, dateFrom, dateTo, refreshSignal]);

  function handleExport() {
    exportToCsv(
      'hisaro-transactions.csv',
      transactions.map((t) => ({
        Transaction_ID: t.id,
        Date: t.business_date,
        Created_At: t.created_at,
        Type: t.transaction_type,
        Customer: t.customer_name || 'Walk-in Sale',
        Amount_INR: t.amount,
        Description: t.description,
        Source: t.source,
      })),
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs sm:flex-row sm:items-center">
        <div>
          <h2 className="text-xl font-bold text-slate-900">Transactions Ledger</h2>
          <p className="mt-1 text-sm text-slate-500">
            Complete audit trail of credits, payments, and shop sales.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={transactions.length === 0}
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <Download className="h-4 w-4" />
            Export CSV
          </button>
          <button
            type="button"
            onClick={() => onOpenTransactionModal('CREDIT')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D5C3E] px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-[#09422C]"
          >
            <Plus className="h-4 w-4" />
            Record Transaction
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-emerald-100 bg-white p-4 shadow-xs md:grid-cols-12">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            loadTransactions();
          }}
          className="relative md:col-span-5"
        >
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by customer, description, or ID..."
            className="w-full rounded-xl border border-slate-200 py-2 pl-10 pr-4 text-sm focus:border-[#0D5C3E] focus:outline-none"
          />
        </form>

        <select
          value={typeFilter}
          onChange={(e) => setTypeFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm md:col-span-3"
        >
          <option value="">All Types</option>
          <option value="CREDIT">Credit (Udhaar)</option>
          <option value="PAYMENT">Payment</option>
          <option value="SALE">Sale</option>
        </select>

        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          aria-label="From date"
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm md:col-span-2"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          aria-label="To date"
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm md:col-span-2"
        />
      </div>

      {error && (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs">
        {loading ? (
          <p className="py-8 text-center text-sm text-slate-500">Loading transactions...</p>
        ) : transactions.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 px-6 py-12 text-center">
            <Receipt className="h-8 w-8 text-[#0D5C3E]" />
            <p className="mt-3 text-sm font-bold text-slate-800">No transactions found</p>
            <p className="mt-1 text-xs text-slate-500">
              Try clearing filters or record a new udhaar, payment, or sale.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs uppercase text-slate-400">
                  <th className="py-3 pr-4">Transaction ID</th>
                  <th className="py-3 pr-4">Date & Time</th>
                  <th className="py-3 pr-4">Type</th>
                  <th className="py-3 pr-4">Customer</th>
                  <th className="py-3 pr-4">Description</th>
                  <th className="py-3 pr-4">Source</th>
                  <th className="py-3 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {transactions.map((t) => {
                  const meta = TRANSACTION_META[t.transaction_type] || TRANSACTION_META.SALE;
                  return (
                    <tr key={t.id} className="hover:bg-slate-50/70">
                      <td className="py-3 pr-4 font-mono text-xs text-slate-500">{t.id}</td>
                      <td className="py-3 pr-4 text-xs text-slate-600">
                        {formatDateTime(t.created_at)}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                        >
                          {meta.shortLabel}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-semibold text-slate-900">
                        {t.customer_name || 'Walk-in Sale'}
                      </td>
                      <td className="max-w-xs truncate py-3 pr-4 text-slate-600">
                        {t.description}
                      </td>
                      <td className="py-3 pr-4 text-xs uppercase text-slate-400">{t.source}</td>
                      <td className={`tabular-nums py-3 text-right font-bold ${meta.amountClass}`}>
                        {formatINR(t.amount)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
