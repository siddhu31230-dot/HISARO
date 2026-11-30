import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  Globe,
  IndianRupee,
  Mic,
  Package,
  Plus,
  Receipt,
  ShoppingBag,
  Sparkles,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import { BarComparisonChart } from '../components/Charts';
import { useI18n } from '../i18n';
import { getLanguageMeta } from '../i18n/languages';
import { TRANSACTION_META, formatDateTime, formatINR } from '../utils/formatters';

function getTimeOfDayGreeting(langCode = 'en') {
  const hour = new Date().getHours();
  if (langCode === 'hi') {
    if (hour < 12) return 'Suprabhat';
    if (hour < 17) return 'Namaskar';
    return 'Shubh Sandhya';
  }
  if (langCode === 'te') {
    if (hour < 12) return 'శుభోదయం';
    if (hour < 17) return 'నమస్కారం';
    return 'శుభ సాయంత్రం';
  }
  if (hour < 12) return 'Good Morning';
  if (hour < 17) return 'Good Afternoon';
  return 'Good Evening';
}

const LANGUAGE_SAMPLE_PROMPTS = {
  hi: [
    'Ramesh ko 200 rupaye ka udhaar likh do.',
    'Aaj 500 rupaye ki sales hui.',
    'Aaj 300 rupaye ka transport expense hua.',
    '10 kilo chawal stock mein add karo.',
  ],
  te: [
    'రమేష్కు 200 రూపాయల అప్పు రాయండి.',
    'Ramesh ne 100 rupaye de diye.',
    'Aaj 500 rupaye ki sales hui.',
    '10 kilo chawal stock mein add karo.',
  ],
  en: [
    'Add 200 rupees credit to Ramesh.',
    'Ramesh ko 200 rupaye ka udhaar likh do.',
    'Aaj 500 rupaye ki sales hui.',
    'Aaj 300 rupaye ka transport expense hua.',
  ],
};

export default function DashboardPage({
  dashboard,
  loading,
  error,
  user,
  isDemo = false,
  shopName,
  voiceLanguage,
  onNavigate,
  onOpenTransactionModal,
  onLaunchVoiceSample,
}) {
  const { langMeta, t } = useI18n();
  const activeVoiceMeta = getLanguageMeta(voiceLanguage || langMeta.bcp47);
  const [customerFilter, setCustomerFilter] = useState('ALL');
  const [customerSearch, setCustomerSearch] = useState('');

  if (loading && !dashboard) {
    return (
      <div className="space-y-6">
        <div className="h-28 animate-pulse rounded-2xl bg-white p-5 shadow-xs dark:bg-[#0F1F18]" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div
              key={i}
              className="h-28 animate-pulse rounded-2xl bg-white p-5 shadow-xs dark:bg-[#0F1F18]"
            />
          ))}
        </div>
        <div className="h-72 animate-pulse rounded-2xl bg-white p-6 shadow-xs dark:bg-[#0F1F18]" />
      </div>
    );
  }

  const stats = dashboard || {
    today_sales: 0,
    total_outstanding_udhaar: 0,
    payments_collected: 0,
    pending_payments: 0,
    pending_supplier_payments: 0,
    today_expenses: 0,
    total_expenses: 0,
    estimated_daily_profit: 0,
    total_customers: 0,
    customers_with_udhaar: 0,
    outstanding_customers: [],
    today_payments: 0,
    low_stock_count: 0,
    low_stock_products: [],
    recent_transactions: [],
    weekly_sales_chart: [],
    monthly_sales_chart: [],
  };

  const todayFormatted = new Date().toLocaleDateString('en-IN', {
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timeGreeting = getTimeOfDayGreeting(langMeta.code);
  const ownerName = user?.full_name || 'Shopkeeper';
  const displayShopName = shopName || user?.shop_name || 'My Kirana Store';

  const dashboardCustomers = (stats.customers_list || []).filter((c) => {
    const q = customerSearch.trim().toLowerCase();
    const matchesSearch = !q || c.name.toLowerCase().includes(q) || (c.phone || '').includes(q);
    let matchesFilter = true;
    if (customerFilter === 'OUTSTANDING') {
      matchesFilter = c.outstanding_balance > 0;
    } else if (customerFilter === 'FULLY_PAID') {
      matchesFilter = c.outstanding_balance <= 0;
    } else if (customerFilter === 'RECENT') {
      matchesFilter = Boolean(c.last_transaction_date);
    }
    return matchesSearch && matchesFilter;
  });

  const overviewCards = [
    {
      title: "Today's Sales",
      value: formatINR(stats.today_sales),
      sub: 'Cash + UPI counter sales today',
      icon: ShoppingBag,
      tone: 'bg-[#E8F7F0] text-[#14532D] dark:bg-emerald-900/50 dark:text-emerald-300',
      onClick: () => onNavigate('sales'),
    },
    {
      title: 'Money Received',
      value: formatINR(stats.payments_collected),
      sub: `Today: ${formatINR(stats.today_payments || 0)} collected`,
      icon: Wallet,
      tone: 'bg-emerald-50 text-[#16A34A] dark:bg-emerald-950/60 dark:text-emerald-300',
      onClick: () => onNavigate('customers'),
    },
    {
      title: 'Total Customer Udhaar Outstanding',
      value: formatINR(stats.total_outstanding_udhaar),
      sub: `${stats.customers_with_udhaar || 0} of ${stats.total_customers || 0} customer(s)`,
      icon: IndianRupee,
      tone: 'bg-amber-50 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300',
      onClick: () => onNavigate('customers'),
    },
    {
      title: 'Total Expenses',
      value: formatINR(stats.total_expenses),
      sub: `Today: ${formatINR(stats.today_expenses || 0)}`,
      icon: Receipt,
      tone: 'bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300',
      onClick: () => onNavigate('expenses'),
    },
    {
      title: 'Pending Supplier Payments',
      value: formatINR(stats.pending_supplier_payments || 0),
      sub: 'Payable to wholesalers',
      icon: Truck,
      tone: 'bg-orange-50 text-orange-700 dark:bg-orange-950/50 dark:text-orange-300',
      onClick: () => onNavigate('suppliers'),
    },
    {
      title: 'Inventory Alerts',
      value: String(stats.low_stock_count ?? (stats.low_stock_products?.length || 0)),
      sub: `Est. Daily Profit: ${formatINR(stats.estimated_daily_profit)}`,
      icon: AlertTriangle,
      tone:
        (stats.low_stock_count || 0) > 0
          ? 'bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300'
          : 'bg-[#E8F7F0] text-[#14532D] dark:bg-emerald-950/60 dark:text-emerald-300',
      onClick: () => onNavigate('inventory'),
    },
  ];

  const samplePrompts =
    LANGUAGE_SAMPLE_PROMPTS[activeVoiceMeta.code] || LANGUAGE_SAMPLE_PROMPTS.en;

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {/* Welcome Section */}
      <section className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs sm:p-6 dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-[#16A34A] dark:text-emerald-300">
              {timeGreeting}, {ownerName}
            </p>
            <h2 className="mt-1 text-xl font-extrabold tracking-tight text-slate-900 sm:text-2xl dark:text-emerald-50">
              {displayShopName}
            </h2>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-emerald-200/75">
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#F8FAF8] px-2.5 py-1 font-medium dark:bg-emerald-950/60">
                <Calendar className="h-3.5 w-3.5 text-[#14532D] dark:text-emerald-300" />
                {todayFormatted}
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#F8FAF8] px-2.5 py-1 font-medium dark:bg-emerald-950/60">
                <Globe className="h-3.5 w-3.5 text-[#14532D] dark:text-emerald-300" />
                {langMeta.nativeName}
                {user?.hinglish_enabled !== false ? ' + Hinglish' : ''}
              </span>
            </div>
          </div>

          {isDemo && (
            <div className="inline-flex items-center gap-2 self-start rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-semibold text-amber-900 sm:self-center dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200">
              <Sparkles className="h-4 w-4 shrink-0 text-amber-600" />
              <span>Demo Mode · Sample store data (isolated)</span>
            </div>
          )}
        </div>
      </section>

      {/* Prominent Voice Assistant Card */}
      <div
        role="button"
        tabIndex={0}
        onClick={() => onNavigate('voice')}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onNavigate('voice');
          }
        }}
        className="group relative cursor-pointer overflow-hidden rounded-3xl bg-gradient-to-br from-[#14532D] via-[#114827] to-[#0B331B] p-6 text-white shadow-md transition hover:shadow-lg focus:outline-none focus:ring-4 focus:ring-emerald-300"
      >
        <div className="flex flex-col justify-between gap-6 lg:flex-row lg:items-center">
          <div className="max-w-2xl">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-white/15 px-3 py-1 text-xs font-semibold text-emerald-100">
              <Mic className="h-3.5 w-3.5" />
              {activeVoiceMeta.nativeName} · Hinglish Supported
            </span>
            <h3 className="mt-3 text-2xl font-extrabold tracking-tight sm:text-3xl">
              Speak to Hisaro
            </h3>
            <p className="mt-1.5 text-sm text-emerald-100/90">
              Record sales, udhaar, expenses and more using your voice.
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {samplePrompts.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onLaunchVoiceSample(prompt);
                  }}
                  className="rounded-full bg-white/12 px-3 py-1.5 text-xs font-medium text-emerald-50 ring-1 ring-white/20 transition hover:bg-white/25"
                >
                  “{prompt}”
                </button>
              ))}
            </div>
          </div>

          <div className="flex shrink-0 flex-col items-center gap-3 sm:flex-row">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onNavigate('voice');
              }}
              className="flex items-center gap-3.5 rounded-2xl bg-white px-5 py-3.5 text-sm font-extrabold text-[#14532D] shadow-xl transition group-hover:scale-[1.02] hover:bg-emerald-50"
            >
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-[#16A34A] text-white shadow-md">
                <Mic className="h-7 w-7" />
              </span>
              <span className="text-start">
                <span className="block text-base font-extrabold">Speak to Hisaro</span>
                <span className="block text-[11px] font-semibold text-slate-500">
                  {activeVoiceMeta.nativeName}
                </span>
              </span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onOpenTransactionModal('SALE', '', 'CASH');
              }}
              className="inline-flex items-center gap-2 rounded-2xl border border-white/25 bg-white/10 px-4 py-3.5 text-sm font-semibold text-white transition hover:bg-white/20"
            >
              <Plus className="h-4 w-4" />
              {t('dashboard.quickEntry')}
            </button>
          </div>
        </div>
      </div>

      {/* Quick Actions */}
      <div className="flex flex-wrap items-center gap-2.5">
        <button
          type="button"
          onClick={() => onOpenTransactionModal('SALE', '', 'CASH')}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#14532D] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#0f3f22]"
        >
          <Plus className="h-3.5 w-3.5" /> Record Sale
        </button>
        <button
          type="button"
          onClick={() => onOpenTransactionModal('CREDIT', '', 'CREDIT')}
          className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-bold text-amber-800 hover:bg-amber-100 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
        >
          <Plus className="h-3.5 w-3.5" /> Add Udhaar
        </button>
        <button
          type="button"
          onClick={() => onOpenTransactionModal('PAYMENT', '', 'CASH')}
          className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-[#E8F7F0] px-4 py-2 text-xs font-bold text-[#14532D] hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
        >
          <Plus className="h-3.5 w-3.5" /> Record Payment
        </button>
        <button
          type="button"
          onClick={() => onNavigate('inventory')}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-[#0F1F18] dark:text-emerald-100"
        >
          Manage Inventory
        </button>
        <button
          type="button"
          onClick={() => onNavigate('expenses')}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-[#0F1F18] dark:text-emerald-100"
        >
          Add Expense
        </button>
      </div>

      {/* Today's Business Overview */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-base font-extrabold text-slate-900 dark:text-emerald-50">
            Today's Business Overview
          </h3>
          {isDemo && (
            <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              Sample Demo Data
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {overviewCards.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.title}
                type="button"
                onClick={card.onClick}
                className="rounded-2xl border border-emerald-100/80 bg-white p-5 text-start shadow-xs transition hover:border-[#14532D]/40 hover:shadow-sm dark:border-emerald-900/60 dark:bg-[#0F1F18]"
              >
                <div className="flex items-start justify-between">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-emerald-200/70">
                      {card.title}
                    </p>
                    <p className="tabular-nums mt-2 text-2xl font-extrabold">{card.value}</p>
                  </div>
                  <div className={`rounded-xl p-2.5 ${card.tone}`}>
                    <Icon className="h-5 w-5" />
                  </div>
                </div>
                <p className="mt-2.5 text-xs text-slate-500 dark:text-emerald-200/60">{card.sub}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Customer Ledger Summary Cards */}
      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-extrabold text-slate-900 dark:text-emerald-50">
              Customer Ledger & Udhaar Summary
            </h3>
            <p className="text-xs text-slate-500">Live credit, repayment and debtor metrics across all customer accounts.</p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('customers')}
            className="text-xs font-semibold text-[#14532D] hover:underline dark:text-emerald-300"
          >
            Manage Customers →
          </button>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <div className="rounded-2xl border border-amber-200/80 bg-amber-50/70 p-4 dark:border-amber-900 dark:bg-amber-950/40">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300">Total Outstanding Udhaar</p>
            <p className="tabular-nums mt-1 text-xl font-black text-amber-900 dark:text-amber-100">{formatINR(stats.total_outstanding_udhaar)}</p>
            <p className="mt-1 text-[10px] text-amber-700/80">Pending customer credit</p>
          </div>
          <div className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-emerald-200/70">Total Customers</p>
            <p className="tabular-nums mt-1 text-xl font-black text-slate-900 dark:text-emerald-50">{stats.total_customers || 0}</p>
            <p className="mt-1 text-[10px] text-slate-500">Registered khata accounts</p>
          </div>
          <div className="rounded-2xl border border-orange-200/80 bg-orange-50/70 p-4 dark:border-orange-900 dark:bg-orange-950/40">
            <p className="text-[11px] font-bold uppercase tracking-wider text-orange-800 dark:text-orange-300">Pending Payments</p>
            <p className="tabular-nums mt-1 text-xl font-black text-orange-900 dark:text-orange-100">{stats.customers_with_pending_payments ?? stats.customers_with_udhaar ?? 0}</p>
            <p className="mt-1 text-[10px] text-orange-700/80">Customers owing balance</p>
          </div>
          <div className="rounded-2xl border border-emerald-200/80 bg-emerald-50/70 p-4 dark:border-emerald-900 dark:bg-emerald-950/40">
            <p className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300">Today's Repayments</p>
            <p className="tabular-nums mt-1 text-xl font-black text-emerald-900 dark:text-emerald-100">{formatINR(stats.today_repayments ?? stats.today_payments ?? 0)}</p>
            <p className="mt-1 text-[10px] text-emerald-700/80">Collected back today</p>
          </div>
          <div className="rounded-2xl border border-amber-100 bg-white p-4 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
            <p className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">Today's New Credit</p>
            <p className="tabular-nums mt-1 text-xl font-black text-amber-900 dark:text-amber-100">{formatINR(stats.today_credit || 0)}</p>
            <p className="mt-1 text-[10px] text-slate-500">Udhaar issued today</p>
          </div>
        </div>
      </section>

      {/* Customer Accounts Table with Filters on Dashboard */}
      <section className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between mb-4">
          <div>
            <h3 className="text-base font-bold text-slate-900 dark:text-emerald-50">Customer Accounts</h3>
            <p className="text-xs text-slate-500">Search customers, view balances and open individual ledgers directly.</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
              placeholder="Search by name or phone..."
              className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs focus:border-[#14532D] focus:outline-none dark:border-emerald-800 dark:bg-[#0F1F18]"
            />
            <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 dark:border-emerald-800 dark:bg-[#0F1F18]">
              {['ALL', 'OUTSTANDING', 'FULLY_PAID', 'RECENT'].map((f) => (
                <button
                  key={f}
                  type="button"
                  onClick={() => setCustomerFilter(f)}
                  className={`rounded-md px-2.5 py-1 text-[11px] font-semibold transition ${
                    customerFilter === f ? 'bg-[#14532D] text-white shadow-xs' : 'text-slate-600 dark:text-emerald-200'
                  }`}
                >
                  {f === 'ALL' ? 'All' : f === 'OUTSTANDING' ? 'Outstanding' : f === 'FULLY_PAID' ? 'Fully Paid' : 'Recent'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {dashboardCustomers.length === 0 ? (
          <div className="rounded-xl border border-dashed border-emerald-200 p-8 text-center text-xs text-slate-500">
            No customers match the current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-xs uppercase text-slate-400 dark:border-emerald-900/50">
                  <th className="py-2.5 pr-4">Customer Name</th>
                  <th className="py-2.5 pr-4">Mobile Number</th>
                  <th className="py-2.5 pr-4 text-right">Outstanding Balance</th>
                  <th className="py-2.5 pr-4">Last Transaction</th>
                  <th className="py-2.5 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-emerald-900/50">
                {dashboardCustomers.slice(0, 6).map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70 dark:hover:bg-emerald-950/30">
                    <td className="py-2.5 pr-4 font-semibold text-slate-900 dark:text-emerald-50">{c.name}</td>
                    <td className="py-2.5 pr-4 text-xs text-slate-500">{c.phone || '—'}</td>
                    <td className="tabular-nums py-2.5 pr-4 text-right font-extrabold text-amber-700 dark:text-amber-300">
                      {formatINR(c.outstanding_balance)}
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-slate-500">{c.last_transaction_date || '—'}</td>
                    <td className="py-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onNavigate('customers')}
                        className="rounded-lg bg-[#E8F7F0] px-2.5 py-1 text-xs font-bold text-[#14532D] hover:bg-emerald-100 dark:bg-emerald-900/50 dark:text-emerald-200"
                      >
                        View Ledger →
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <div className="rounded-2xl border border-emerald-100/80 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-base font-bold">Daily Sales Chart (Last 7 Days)</h3>
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="text-xs font-semibold text-[#14532D] hover:underline dark:text-emerald-300"
            >
              {t('dashboard.salesRegister')} →
            </button>
          </div>
          <BarComparisonChart data={stats.weekly_sales_chart || []} height={220} />
        </div>

        <div className="rounded-2xl border border-emerald-100/80 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="mb-4 flex items-center justify-between">
            <h3 className="text-base font-bold">{t('dashboard.monthlyChart')}</h3>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-xs font-semibold text-[#14532D] hover:underline dark:text-emerald-300"
            >
              {t('dashboard.fullReports')} →
            </button>
          </div>
          <BarComparisonChart data={stats.monthly_sales_chart || []} height={220} />
        </div>
      </div>

      {/* Outstanding Balances + Low Stock + Recent Transactions */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="rounded-2xl border border-emerald-100/80 bg-white p-6 shadow-xs xl:col-span-4 dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#14532D] dark:text-emerald-300" />
              <h3 className="text-base font-bold">Outstanding Customer Balances</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('customers')}
              className="text-xs font-semibold text-[#14532D] hover:underline dark:text-emerald-300"
            >
              View All →
            </button>
          </div>

          {!stats.outstanding_customers || stats.outstanding_customers.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 p-8 text-center dark:border-emerald-800 dark:bg-emerald-950/30">
              <p className="text-sm font-bold">All customer accounts settled</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-emerald-900/50">
              {stats.outstanding_customers.slice(0, 5).map((c) => (
                <div key={c.id} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                  <div>
                    <p className="text-sm font-semibold">{c.name}</p>
                    <p className="text-xs text-slate-500">{c.phone || 'Regular customer'}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="tabular-nums text-sm font-extrabold text-amber-700 dark:text-amber-300">
                      {formatINR(c.outstanding_balance)}
                    </span>
                    <button
                      type="button"
                      onClick={() => onOpenTransactionModal('PAYMENT', c.id, 'CASH')}
                      className="rounded-lg bg-[#E8F7F0] px-2 py-1 text-[10px] font-bold text-[#14532D] hover:bg-emerald-100 dark:bg-emerald-900/50 dark:text-emerald-200"
                    >
                      Pay
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-emerald-100/80 bg-white p-6 shadow-xs xl:col-span-4 dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 text-amber-600" />
              <h3 className="text-base font-bold">{t('dashboard.lowStockTitle')}</h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('inventory')}
              className="text-xs font-semibold text-[#14532D] hover:underline dark:text-emerald-300"
            >
              {t('dashboard.manageInventory')} →
            </button>
          </div>

          {!stats.low_stock_products || stats.low_stock_products.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 p-8 text-center dark:border-emerald-800 dark:bg-emerald-950/30">
              <Package className="h-7 w-7 text-[#14532D] dark:text-emerald-300" />
              <p className="mt-2 text-sm font-bold">{t('inventory.inStock')}</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-emerald-900/50">
              {stats.low_stock_products.slice(0, 5).map((p) => (
                <div key={p.id} className="flex items-center justify-between py-3 first:pt-0 last:pb-0">
                  <div>
                    <p className="text-sm font-semibold">{p.name}</p>
                    <p className="text-xs text-slate-500">{p.category}</p>
                  </div>
                  <span
                    className={`rounded-full px-2.5 py-1 text-xs font-bold ${
                      p.stock_status === 'OUT_OF_STOCK'
                        ? 'bg-red-100 text-red-700 dark:bg-red-950 dark:text-red-300'
                        : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                    }`}
                  >
                    {p.quantity} {p.unit}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="rounded-2xl border border-emerald-100/80 bg-white p-6 shadow-xs xl:col-span-4 dark:border-emerald-900/60 dark:bg-[#0F1F18]">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <h3 className="text-base font-bold">{t('dashboard.recentTransactions')}</h3>
              {isDemo && (
                <span className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-bold text-amber-800">
                  DEMO
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="text-xs font-semibold text-[#14532D] hover:underline dark:text-emerald-300"
            >
              {t('dashboard.viewSales')} →
            </button>
          </div>

          {!stats.recent_transactions || stats.recent_transactions.length === 0 ? (
            <div className="flex flex-col items-center rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 p-10 text-center dark:border-emerald-800 dark:bg-emerald-950/30">
              <p className="text-sm font-bold">{t('common.noData')}</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-emerald-900/50">
              {stats.recent_transactions.map((txn) => {
                const meta = TRANSACTION_META[txn.transaction_type] || TRANSACTION_META.SALE;
                const isPayment = txn.transaction_type === 'PAYMENT';
                return (
                  <div
                    key={txn.id}
                    className="flex items-center justify-between gap-3 py-3 first:pt-0 last:pb-0"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                          isPayment
                            ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300'
                            : txn.transaction_type === 'CREDIT'
                              ? 'bg-amber-50 text-amber-700 dark:bg-amber-950 dark:text-amber-300'
                              : 'bg-[#E8F7F0] text-[#14532D] dark:bg-emerald-900/50 dark:text-emerald-300'
                        }`}
                      >
                        {isPayment ? (
                          <ArrowDownLeft className="h-4 w-4" />
                        ) : (
                          <ArrowUpRight className="h-4 w-4" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold">
                          {txn.customer_name || `${txn.payment_mode || 'CASH'} Sale`}
                        </p>
                        <p className="truncate text-xs text-slate-500">
                          {meta.shortLabel} · {formatDateTime(txn.created_at)}
                        </p>
                      </div>
                    </div>
                    <div className="text-end">
                      <p className={`tabular-nums text-sm font-bold ${meta.amountClass}`}>
                        {formatINR(txn.amount)}
                      </p>
                      <span className="text-[10px] font-medium uppercase text-slate-400">
                        {txn.source}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
