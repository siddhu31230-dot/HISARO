import React, { useEffect, useState } from 'react';
import { Banknote, CreditCard, Download, Plus, QrCode, ShoppingBag } from 'lucide-react';
import { api } from '../api/client';
import { useI18n } from '../i18n';
import { exportToCsv, formatDateTime, formatINR } from '../utils/formatters';

export default function SalesPage({
  customers = [],
  products = [],
  refreshSignal,
  onOpenTransactionModal,
}) {
  const { t } = useI18n();
  const [sales, setSales] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modeFilter, setModeFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  async function loadSales() {
    setLoading(true);
    try {
      const [saleRows, creditRows] = await Promise.all([
        api.listTransactions({
          transactionType: 'SALE',
          paymentMode: modeFilter === 'CASH' || modeFilter === 'UPI' ? modeFilter : '',
          dateFrom,
          dateTo,
          limit: 200,
        }),
        modeFilter === '' || modeFilter === 'CREDIT'
          ? api.listTransactions({
              transactionType: 'CREDIT',
              dateFrom,
              dateTo,
              limit: 200,
            })
          : Promise.resolve([]),
      ]);

      const merged =
        modeFilter === 'CREDIT'
          ? creditRows
          : modeFilter === 'CASH' || modeFilter === 'UPI'
            ? saleRows
            : [...saleRows, ...creditRows].sort((a, b) =>
                b.created_at.localeCompare(a.created_at),
              );
      setSales(merged);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadSales();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modeFilter, dateFrom, dateTo, refreshSignal]);

  const cashTotal = sales
    .filter((s) => s.transaction_type === 'SALE' && s.payment_mode === 'CASH')
    .reduce((acc, s) => acc + s.amount, 0);
  const upiTotal = sales
    .filter((s) => s.transaction_type === 'SALE' && s.payment_mode === 'UPI')
    .reduce((acc, s) => acc + s.amount, 0);
  const creditTotal = sales
    .filter((s) => s.transaction_type === 'CREDIT')
    .reduce((acc, s) => acc + s.amount, 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs sm:flex-row sm:items-center dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <div>
          <h2 className="text-xl font-bold">{t('sales.title')}</h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-emerald-200/70">
            {t('sales.subtitle')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={sales.length === 0}
            onClick={() =>
              exportToCsv(
                'hisaro-sales.csv',
                sales.map((s) => ({
                  ID: s.id,
                  Date: s.business_date,
                  Mode: s.transaction_type === 'CREDIT' ? 'CREDIT' : s.payment_mode,
                  Customer: s.customer_name || 'Walk-in',
                  Amount_INR: s.amount,
                  Description: s.description,
                })),
              )
            }
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold dark:border-emerald-800"
          >
            <Download className="h-4 w-4" />
            {t('common.exportCsv')}
          </button>
          <button
            type="button"
            onClick={() => onOpenTransactionModal('SALE', '', 'CASH')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D5C3E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#09422C]"
          >
            <Plus className="h-4 w-4" />
            {t('sales.cashSale')}
          </button>
          <button
            type="button"
            onClick={() => onOpenTransactionModal('SALE', '', 'UPI')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-teal-800"
          >
            <QrCode className="h-4 w-4" />
            {t('sales.upiSale')}
          </button>
          <button
            type="button"
            onClick={() => onOpenTransactionModal('CREDIT', '', 'CREDIT')}
            className="inline-flex items-center gap-1.5 rounded-xl bg-amber-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-amber-700"
          >
            <CreditCard className="h-4 w-4" />
            {t('sales.creditSale')}
          </button>
        </div>
      </div>

      {/* Mode Totals */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase text-slate-500">
              {t('sales.cashTotal')}
            </span>
            <Banknote className="h-4 w-4 text-[#0D5C3E]" />
          </div>
          <p className="tabular-nums mt-2 text-2xl font-extrabold text-[#0D5C3E] dark:text-emerald-300">
            {formatINR(cashTotal)}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase text-slate-500">
              {t('sales.upiTotal')}
            </span>
            <QrCode className="h-4 w-4 text-teal-700" />
          </div>
          <p className="tabular-nums mt-2 text-2xl font-extrabold text-teal-700 dark:text-teal-300">
            {formatINR(upiTotal)}
          </p>
        </div>
        <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold uppercase text-slate-500">
              {t('sales.creditTotal')}
            </span>
            <CreditCard className="h-4 w-4 text-amber-600" />
          </div>
          <p className="tabular-nums mt-2 text-2xl font-extrabold text-amber-700 dark:text-amber-300">
            {formatINR(creditTotal)}
          </p>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-emerald-100 bg-white p-4 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <select
          value={modeFilter}
          onChange={(e) => setModeFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm dark:border-emerald-800 dark:bg-emerald-950"
        >
          <option value="">All Sales (Cash, UPI & Credit)</option>
          <option value="CASH">Cash Sales</option>
          <option value="UPI">UPI Sales</option>
          <option value="CREDIT">Credit Sales</option>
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

      <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        {loading ? (
          <p className="py-6 text-center text-sm text-slate-500">Loading sales...</p>
        ) : sales.length === 0 ? (
          <div className="flex flex-col items-center py-10 text-center">
            <ShoppingBag className="h-8 w-8 text-[#0D5C3E]" />
            <p className="mt-2 text-sm font-bold">No sales recorded for this filter</p>
            <p className="text-xs text-slate-500">
              Use Cash Sale, UPI Sale, or Voice Assistant to log sales.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs uppercase text-slate-400 dark:border-emerald-900">
                  <th className="py-2.5 pr-4">Date & Time</th>
                  <th className="py-2.5 pr-4">Mode</th>
                  <th className="py-2.5 pr-4">Customer / Product</th>
                  <th className="py-2.5 pr-4">Description</th>
                  <th className="py-2.5 text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-emerald-900/50">
                {sales.map((s) => {
                  const mode = s.transaction_type === 'CREDIT' ? 'CREDIT' : s.payment_mode;
                  const linkedProduct = products.find((p) => p.id === s.product_id);
                  return (
                    <tr key={s.id}>
                      <td className="py-3 pr-4 text-xs text-slate-500">
                        {formatDateTime(s.created_at)}
                      </td>
                      <td className="py-3 pr-4">
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                            mode === 'UPI'
                              ? 'bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-300'
                              : mode === 'CREDIT'
                                ? 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                : 'bg-[#E8F7F0] text-[#0D5C3E] dark:bg-emerald-950 dark:text-emerald-300'
                          }`}
                        >
                          {mode}
                        </span>
                      </td>
                      <td className="py-3 pr-4 font-semibold">
                        {s.customer_name || linkedProduct?.name || 'Counter Sale'}
                      </td>
                      <td className="py-3 pr-4 text-xs text-slate-600 dark:text-emerald-100/70">
                        {s.description}
                      </td>
                      <td className="tabular-nums py-3 text-right font-bold text-[#0D5C3E] dark:text-emerald-300">
                        {formatINR(s.amount)}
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
