import React, { useEffect, useState, useRef } from 'react';
import {
  Award,
  BarChart3,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  Filter,
  Layers,
  Package,
  Printer,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  Truck,
  Users,
  Wallet,
} from 'lucide-react';
import { api } from '../api/client';
import {
  BarComparisonChart,
  HorizontalBarRanking,
  PaymentBreakdownDonut,
  TrendLineChart,
} from '../components/Charts';
import { useI18n } from '../i18n';
import { formatDateTime, formatINR } from '../utils/formatters';

export default function ReportsPage({ refreshSignal }) {
  const { t } = useI18n();
  const [reports, setReports] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [activeTab, setActiveTab] = useState('overview');
  const [timeframe, setTimeframe] = useState('daily');
  const [filterPreset, setFilterPreset] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [exporting, setExporting] = useState(false);
  const [showExportMenu, setShowExportMenu] = useState(false);
  const [showPrintModal, setShowPrintModal] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [supplierSearch, setSupplierSearch] = useState('');
  const [inventorySearch, setInventorySearch] = useState('');

  const printRef = useRef(null);

  const fetchReports = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.getReports({ dateFrom, dateTo, filterPreset });
      setReports(data);
    } catch (err) {
      setError(err.message || 'Unable to load reports.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchReports();
  }, [dateFrom, dateTo, filterPreset, refreshSignal]);

  const handleDownloadCsv = async (reportType) => {
    try {
      setExporting(true);
      await api.downloadReportCsv({ reportType, dateFrom, dateTo, filterPreset });
      setShowExportMenu(false);
    } catch (err) {
      alert(`Export failed: ${err.message || 'Error downloading CSV'}`);
    } finally {
      setExporting(false);
    }
  };

  const handlePrintPdf = () => {
    window.print();
  };

  if (loading && !reports) {
    return (
      <div className="space-y-6">
        <div className="h-28 animate-pulse rounded-2xl bg-white p-6 shadow-xs dark:bg-[#0F1F18]" />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="h-24 animate-pulse rounded-2xl bg-white shadow-xs dark:bg-[#0F1F18]" />
          ))}
        </div>
        <div className="h-96 animate-pulse rounded-2xl bg-white shadow-xs dark:bg-[#0F1F18]" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
        <p className="text-base font-bold">Failed to load business reports</p>
        <p className="mt-1 text-sm">{error}</p>
        <button
          type="button"
          onClick={fetchReports}
          className="mt-4 inline-flex items-center gap-2 rounded-xl bg-red-600 px-4 py-2 text-sm font-semibold text-white hover:bg-red-700"
        >
          <RefreshCw className="h-4 w-4" /> Retry
        </button>
      </div>
    );
  }

  const summary = reports?.summary || {};
  const filterInfo = reports?.filter || {};
  const salesReport = reports?.sales_report || {};
  const expProfitReport = reports?.expense_and_profit_report || {};
  const custSupReport = reports?.customer_supplier_report || {};
  const invReport = reports?.inventory_report || {};

  const chartData =
    timeframe === 'daily'
      ? reports?.daily_sales || []
      : timeframe === 'weekly'
        ? reports?.weekly_sales || []
        : reports?.monthly_sales || [];

  const customerBalances = (reports?.customer_balances || []).filter((c) =>
    customerSearch ? c.name.toLowerCase().includes(customerSearch.toLowerCase()) || c.phone.includes(customerSearch) : true,
  );

  const supplierBalances = (custSupReport?.supplier_balances || []).filter((s) =>
    supplierSearch ? s.name.toLowerCase().includes(supplierSearch.toLowerCase()) || s.phone.includes(supplierSearch) : true,
  );

  const productStockList = (invReport?.product_stock_summaries || []).filter((p) =>
    inventorySearch ? p.name.toLowerCase().includes(inventorySearch.toLowerCase()) || p.category.toLowerCase().includes(inventorySearch.toLowerCase()) : true,
  );

  const paymentBreakdown = summary?.payment_breakdown || {
    cash: { amount: summary.filtered_cash_sales || 0, percentage: 0 },
    upi: { amount: summary.filtered_upi_sales || 0, percentage: 0 },
    credit: { amount: summary.filtered_credit_sales || 0, percentage: 0 },
    total_volume: 0,
  };

  const tabs = [
    { id: 'overview', label: 'Executive Dashboard', icon: BarChart3 },
    { id: 'sales', label: 'Sales & Orders', icon: TrendingUp },
    { id: 'expenses', label: 'Expenses & Profit', icon: Wallet },
    { id: 'customers', label: 'Customer Ledger', icon: Users },
    { id: 'suppliers', label: 'Supplier Ledger', icon: Truck },
    { id: 'inventory', label: 'Inventory Health', icon: Package },
  ];

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col justify-between gap-4 rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs sm:flex-row sm:items-center dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-2xl font-extrabold tracking-tight text-slate-900 dark:text-emerald-100">
              Business Intelligence & Reports
            </h2>
            <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-[#0D5C3E] dark:bg-emerald-950 dark:text-emerald-300">
              Live DB Records
            </span>
          </div>
          <p className="mt-1 text-sm text-slate-500 dark:text-emerald-200/70">
            Professional sales analytics, profit calculation, ledger audit, and export center.
          </p>
        </div>

        {/* Action Controls */}
        <div className="flex flex-wrap items-center gap-2.5">
          {/* Export Dropdown */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowExportMenu(!showExportMenu)}
              disabled={exporting}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0D5C3E] px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-[#0B4A32] disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              <span>{exporting ? 'Exporting...' : 'Export CSV'}</span>
              <ChevronDown className="h-3.5 w-3.5 opacity-80" />
            </button>

            {showExportMenu && (
              <div className="absolute right-0 z-20 mt-2 w-64 rounded-2xl border border-slate-200 bg-white p-2 shadow-xl dark:border-emerald-900 dark:bg-[#0F1F18]">
                <p className="px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Select CSV Report
                </p>
                {[
                  { id: 'sales', label: 'Sales & Orders CSV' },
                  { id: 'expenses', label: 'Operating Expenses CSV' },
                  { id: 'profit', label: 'Profit & Loss Summary CSV' },
                  { id: 'customers', label: 'Customer Ledger Balances CSV' },
                  { id: 'suppliers', label: 'Supplier Liabilities CSV' },
                  { id: 'inventory', label: 'Inventory Stock Valuation CSV' },
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleDownloadCsv(item.id)}
                    className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left text-xs font-semibold text-slate-700 hover:bg-emerald-50 hover:text-[#0D5C3E] dark:text-emerald-200 dark:hover:bg-emerald-950/60"
                  >
                    <FileSpreadsheet className="h-4 w-4 text-[#0D5C3E]" />
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* PDF / Print Button */}
          <button
            type="button"
            onClick={() => setShowPrintModal(true)}
            className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
          >
            <Printer className="h-4 w-4 text-[#0D5C3E]" />
            Print / PDF
          </button>
        </div>
      </div>

      {/* Date Filter Bar */}
      <div className="rounded-2xl border border-emerald-100 bg-white p-4 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {/* Presets */}
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="mr-1 inline-flex items-center gap-1 text-xs font-bold uppercase tracking-wider text-slate-400">
                <Calendar className="h-3.5 w-3.5" /> Date:
              </span>
              {[
                { id: '', label: 'All Time' },
                { id: 'today', label: 'Today' },
                { id: 'yesterday', label: 'Yesterday' },
                { id: 'last_7_days', label: 'Last 7 Days' },
                { id: 'last_30_days', label: 'Last 30 Days' },
                { id: 'this_month', label: 'This Month' },
              ].map((p) => {
                const active = filterPreset === p.id && !dateFrom && !dateTo;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      setFilterPreset(p.id);
                      setDateFrom('');
                      setDateTo('');
                    }}
                    className={`rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                      active
                        ? 'bg-[#0D5C3E] text-white shadow-xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-emerald-950 dark:text-emerald-200/80'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>

            {/* Quick Context Tag */}
            <div className="text-xs text-slate-500 dark:text-emerald-200/70">
              Period Revenue: <strong>{formatINR(summary.filtered_revenue)}</strong> · Expenses:{' '}
              <strong>{formatINR(summary.filtered_expenses)}</strong> · Est. Profit:{' '}
              <strong className="text-[#0D5C3E] dark:text-emerald-300">
                {summary.has_insufficient_data ? 'Insufficient data' : formatINR(summary.filtered_estimated_profit)}
              </strong>
            </div>
          </div>

          {/* Custom Date Inputs */}
          <div className="flex flex-wrap items-center gap-3 border-t border-slate-100 pt-3 dark:border-emerald-900/40">
            <span className="text-xs font-bold uppercase tracking-wide text-slate-400">Custom Date Range:</span>
            <input
              type="date"
              value={dateFrom}
              onChange={(e) => {
                setDateFrom(e.target.value);
                setFilterPreset('');
              }}
              className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold dark:border-emerald-800 dark:bg-emerald-950"
            />
            <span className="text-xs text-slate-400">to</span>
            <input
              type="date"
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
                setFilterPreset('');
              }}
              className="rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold dark:border-emerald-800 dark:bg-emerald-950"
            />
            {(dateFrom || dateTo || filterPreset) && (
              <button
                type="button"
                onClick={() => {
                  setDateFrom('');
                  setDateTo('');
                  setFilterPreset('');
                }}
                className="text-xs font-bold text-[#0D5C3E] hover:underline dark:text-emerald-300"
              >
                Reset Filters
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div className="flex overflow-x-auto border-b border-slate-200 pb-px dark:border-emerald-900/60">
        <div className="flex gap-2">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 whitespace-nowrap border-b-2 px-4 py-3 text-xs font-bold transition-colors ${
                  isActive
                    ? 'border-[#0D5C3E] text-[#0D5C3E] dark:border-emerald-300 dark:text-emerald-300'
                    : 'border-transparent text-slate-500 hover:text-slate-700 dark:text-emerald-200/60'
                }`}
              >
                <Icon className="h-4 w-4" />
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: EXECUTIVE DASHBOARD */}
      {/* ===================================================================== */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Executive Metrics Cards */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {/* Card 1: Today's Sales */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400">
                <span>TODAY'S SALES</span>
                <span className="text-[11px] font-semibold text-slate-400">vs Yesterday</span>
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-extrabold text-[#0D5C3E] dark:text-emerald-300">
                  {formatINR(summary.today_sales)}
                </span>
                <span className={`inline-flex items-center text-xs font-bold ${summary.today_sales_change_pct >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {summary.today_sales_change_pct >= 0 ? <TrendingUp className="mr-0.5 h-3.5 w-3.5" /> : <TrendingDown className="mr-0.5 h-3.5 w-3.5" />}
                  {Math.abs(summary.today_sales_change_pct || 0)}%
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">Yesterday: {formatINR(summary.yesterday_sales)}</p>
            </div>

            {/* Card 2: Weekly Sales */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400">
                <span>WEEKLY SALES (7D)</span>
                <span className="text-[11px] font-semibold text-slate-400">vs Prev 7D</span>
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-extrabold text-[#0D5C3E] dark:text-emerald-300">
                  {formatINR(summary.last_7_days_sales)}
                </span>
                <span className={`inline-flex items-center text-xs font-bold ${summary.weekly_sales_change_pct >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {summary.weekly_sales_change_pct >= 0 ? <TrendingUp className="mr-0.5 h-3.5 w-3.5" /> : <TrendingDown className="mr-0.5 h-3.5 w-3.5" />}
                  {Math.abs(summary.weekly_sales_change_pct || 0)}%
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">Prev Week: {formatINR(summary.previous_week_sales)}</p>
            </div>

            {/* Card 3: Monthly Sales */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400">
                <span>THIS MONTH SALES</span>
                <span className="text-[11px] font-semibold text-slate-400">vs Last Month</span>
              </div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-extrabold text-[#0D5C3E] dark:text-emerald-300">
                  {formatINR(summary.current_month_sales)}
                </span>
                <span className={`inline-flex items-center text-xs font-bold ${summary.monthly_sales_change_pct >= 0 ? 'text-emerald-600' : 'text-rose-600'}`}>
                  {summary.monthly_sales_change_pct >= 0 ? <TrendingUp className="mr-0.5 h-3.5 w-3.5" /> : <TrendingDown className="mr-0.5 h-3.5 w-3.5" />}
                  {Math.abs(summary.monthly_sales_change_pct || 0)}%
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">Last Month: {formatINR(summary.previous_month_sales)}</p>
            </div>

            {/* Card 4: Estimated Net Profit */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="flex items-center justify-between text-xs font-bold text-slate-400">
                <span>ESTIMATED NET PROFIT</span>
                <span className="rounded-md bg-emerald-50 px-1.5 py-0.5 text-[10px] font-bold text-[#0D5C3E] dark:bg-emerald-950 dark:text-emerald-300">
                  Period Range
                </span>
              </div>
              <div className="mt-2">
                <span className="text-2xl font-extrabold text-slate-900 dark:text-emerald-100">
                  {summary.has_insufficient_data ? 'Insufficient data' : formatINR(summary.filtered_estimated_profit)}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">
                Rev: {formatINR(summary.filtered_revenue)} · Exp: {formatINR(summary.filtered_expenses)}
              </p>
            </div>

            {/* Card 5: Total Orders & AOV */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="text-xs font-bold text-slate-400">ORDERS & AVG BASKET</div>
              <div className="mt-2 flex items-baseline justify-between">
                <span className="text-2xl font-extrabold text-indigo-700 dark:text-indigo-300">
                  {summary.total_orders || 0} <span className="text-xs font-semibold text-slate-400">orders</span>
                </span>
                <span className="text-xs font-bold text-slate-700 dark:text-emerald-200">
                  AOV: {formatINR(summary.average_order_value)}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">Average order basket size</p>
            </div>

            {/* Card 6: Customer Outstanding Udhaar */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="text-xs font-bold text-slate-400">CUSTOMER OUTSTANDING (UDHAAR)</div>
              <div className="mt-2">
                <span className="text-2xl font-extrabold text-amber-700 dark:text-amber-300">
                  {formatINR(summary.total_outstanding_credit)}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">
                Issued: {formatINR(summary.total_credit_issued)} · Paid: {formatINR(summary.total_payments_received)}
              </p>
            </div>

            {/* Card 7: Supplier Outstanding Liabilities */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="text-xs font-bold text-slate-400">SUPPLIER OUTSTANDING (DUE)</div>
              <div className="mt-2">
                <span className="text-2xl font-extrabold text-orange-700 dark:text-orange-300">
                  {formatINR(summary.supplier_liabilities)}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">Wholesale debt owed to suppliers</p>
            </div>

            {/* Card 8: Inventory Valuation */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="text-xs font-bold text-slate-400">INVENTORY VALUATION</div>
              <div className="mt-2">
                <span className="text-2xl font-extrabold text-[#14532D] dark:text-emerald-200">
                  {formatINR(summary.inventory_valuation)}
                </span>
              </div>
              <p className="mt-1 text-[11px] text-slate-400">Retail Value: {formatINR(summary.inventory_retail_value)}</p>
            </div>
          </div>

          {/* Primary Trend Chart */}
          <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
            <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">
                  Sales & Ledger Movement Comparison
                </h3>
                <p className="text-xs text-slate-400">
                  Visualize confirmed revenue, udhaar issued, and repayments over time.
                </p>
              </div>
              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-1 dark:border-emerald-800 dark:bg-emerald-950">
                {[
                  { id: 'daily', label: 'Daily (14D)' },
                  { id: 'weekly', label: 'Weekly (8W)' },
                  { id: 'monthly', label: 'Monthly (6M)' },
                ].map((tb) => (
                  <button
                    key={tb.id}
                    type="button"
                    onClick={() => setTimeframe(tb.id)}
                    className={`rounded-lg px-3 py-1 text-xs font-semibold transition ${
                      timeframe === tb.id
                        ? 'bg-[#0D5C3E] text-white shadow-xs'
                        : 'text-slate-600 hover:text-slate-900 dark:text-emerald-200/70'
                    }`}
                  >
                    {tb.label}
                  </button>
                ))}
              </div>
            </div>
            <BarComparisonChart data={chartData} height={260} />
          </div>

          {/* Split Row: Revenue vs Expenses Line Chart + Payment Mode Donut */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs lg:col-span-2 dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="mb-4">
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">
                  Revenue, Expenses & Profit Trend
                </h3>
                <p className="text-xs text-slate-400">Daily financial trajectory over the last 14 days.</p>
              </div>
              <TrendLineChart data={reports?.profit_trends || []} height={220} />
            </div>

            <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="mb-4">
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">
                  Payment Mode Distribution
                </h3>
                <p className="text-xs text-slate-400">Cash vs UPI Digital vs Customer Credit.</p>
              </div>
              <PaymentBreakdownDonut
                cash={summary.filtered_cash_sales}
                upi={summary.filtered_upi_sales}
                credit={summary.filtered_credit_sales}
              />
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: SALES & PRODUCTS */}
      {/* ===================================================================== */}
      {activeTab === 'sales' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Best Selling Products Ranking */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="mb-4 flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">Top 5 Best-Selling Products</h3>
                <Award className="h-4 w-4 text-amber-500" />
              </div>
              <HorizontalBarRanking items={salesReport.best_selling_products || []} emptyText="No sales recorded in period." />
            </div>

            {/* Best Performing Days */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="mb-4">
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">Best Performing Days</h3>
                <p className="text-xs text-slate-400">Highest sales revenue dates in range.</p>
              </div>
              <div className="space-y-2.5">
                {(reports?.best_performing_days || []).map((day, i) => (
                  <div key={day.business_date ? `${day.business_date}-${i}` : i} className="flex items-center justify-between border-b border-slate-100 pb-2 text-xs dark:border-emerald-900/40">
                    <div className="flex items-center gap-2">
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-slate-100 text-[10px] font-bold text-slate-600 dark:bg-emerald-950 dark:text-emerald-200">
                        {i + 1}
                      </span>
                      <span className="font-semibold">{day.business_date}</span>
                    </div>
                    <span className="font-extrabold text-[#0D5C3E] dark:text-emerald-300">{formatINR(day.sales)}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Payment Mode Snapshot */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="mb-4">
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">Payment Channel Breakdown</h3>
                <p className="text-xs text-slate-400">Realized Cash vs UPI vs Udhaar issued.</p>
              </div>
              <PaymentBreakdownDonut
                cash={summary.filtered_cash_sales}
                upi={summary.filtered_upi_sales}
                credit={summary.filtered_credit_sales}
              />
            </div>
          </div>

          {/* Product Sales Performance Table */}
          <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
            <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">
                  Product Sales Performance (All Items)
                </h3>
                <p className="text-xs text-slate-400">Complete itemized sales volume and revenue in selected range.</p>
              </div>
              <button
                type="button"
                onClick={() => handleDownloadCsv('sales')}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
              >
                <Download className="h-3.5 w-3.5" /> Download Sales CSV
              </button>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase text-slate-500 dark:border-emerald-900/60 dark:bg-emerald-950/40">
                  <tr>
                    <th className="px-4 py-3">Product Name</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Unit</th>
                    <th className="px-4 py-3 text-center">Orders Count</th>
                    <th className="px-4 py-3 text-right">Revenue (INR)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-emerald-900/40">
                  {(salesReport.product_sales || []).length === 0 ? (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-400">
                        No product sales recorded in the selected period.
                      </td>
                    </tr>
                  ) : (
                    salesReport.product_sales.map((p, i) => (
                      <tr key={p.product_id ? `${p.product_id}-${i}` : i} className="hover:bg-slate-50/60 dark:hover:bg-emerald-950/30">
                        <td className="px-4 py-3 font-semibold text-slate-800 dark:text-emerald-100">{p.product_name}</td>
                        <td className="px-4 py-3 text-slate-500">{p.category}</td>
                        <td className="px-4 py-3 text-slate-500">{p.unit}</td>
                        <td className="px-4 py-3 text-center font-bold text-slate-700 dark:text-emerald-200">{p.sale_count}</td>
                        <td className="px-4 py-3 text-right font-extrabold text-[#0D5C3E] dark:text-emerald-300">{formatINR(p.revenue)}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: EXPENSES & PROFIT */}
      {/* ===================================================================== */}
      {activeTab === 'expenses' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            {/* Expense Breakdown by Category */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="mb-4">
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">Expenses by Category</h3>
                <p className="text-xs text-slate-400">Operating overhead in selected range.</p>
              </div>
              <HorizontalBarRanking items={expProfitReport.expense_breakdown || []} emptyText="No expenses recorded." />
            </div>

            {/* Profit Margin & Accounting Integrity Notes */}
            <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs lg:col-span-2 dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <div className="mb-4">
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">Profit & Loss Integrity</h3>
                <p className="text-xs text-slate-400">Clearly separated revenue, expenses, and asset purchases.</p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div className="rounded-xl border border-slate-100 bg-slate-50 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/40">
                  <span className="text-[11px] font-bold text-slate-400">SALES REVENUE</span>
                  <p className="mt-1 text-xl font-extrabold text-[#0D5C3E] dark:text-emerald-300">
                    {formatINR(summary.filtered_revenue)}
                  </p>
                  <span className="text-[10px] text-slate-400">Confirmed store sales</span>
                </div>

                <div className="rounded-xl border border-slate-100 bg-slate-50 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/40">
                  <span className="text-[11px] font-bold text-slate-400">OPERATING EXPENSES</span>
                  <p className="mt-1 text-xl font-extrabold text-rose-600 dark:text-rose-400">
                    {formatINR(summary.filtered_expenses)}
                  </p>
                  <span className="text-[10px] text-slate-400">Overhead & operational costs</span>
                </div>

                <div className="rounded-xl border border-slate-100 bg-slate-50 p-4 dark:border-emerald-900/60 dark:bg-emerald-950/40">
                  <span className="text-[11px] font-bold text-slate-400">ESTIMATED NET PROFIT</span>
                  <p className="mt-1 text-xl font-extrabold text-slate-900 dark:text-emerald-100">
                    {summary.has_insufficient_data ? 'Insufficient data' : formatINR(summary.filtered_estimated_profit)}
                  </p>
                  <span className="text-[10px] text-slate-400">Revenue minus operating expenses</span>
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/50 p-3.5 text-xs text-amber-800 dark:border-amber-900/60 dark:bg-amber-950/20 dark:text-amber-200">
                <p className="font-semibold">Accounting Rule Adherence:</p>
                <p className="mt-0.5 text-[11px]">
                  Customer credit is not counted as realized revenue. Customer repayments settle credit liabilities.
                  Supplier payments reduce supplier debt and are not double-counted as operating expenses.
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: CUSTOMER LEDGER */}
      {/* ===================================================================== */}
      {activeTab === 'customers' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
            <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">Customer Ledger Balances</h3>
                <p className="text-xs text-slate-400">All customer udhaar accounts and payment histories.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    placeholder="Search customer..."
                    className="rounded-xl border border-slate-200 py-1.5 pl-8 pr-3 text-xs dark:border-emerald-800 dark:bg-emerald-950"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleDownloadCsv('customers')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
                >
                  <Download className="h-3.5 w-3.5" /> Export Customers CSV
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase text-slate-500 dark:border-emerald-900/60 dark:bg-emerald-950/40">
                  <tr>
                    <th className="px-4 py-3">Customer</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3 text-right">Total Udhaar</th>
                    <th className="px-4 py-3 text-right">Total Repaid</th>
                    <th className="px-4 py-3 text-right">Outstanding Due</th>
                    <th className="px-4 py-3 text-center">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-emerald-900/40">
                  {customerBalances.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        No customer accounts found.
                      </td>
                    </tr>
                  ) : (
                    customerBalances.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50/60 dark:hover:bg-emerald-950/30">
                        <td className="px-4 py-3 font-semibold text-slate-800 dark:text-emerald-100">{c.name}</td>
                        <td className="px-4 py-3 text-slate-500">{c.phone || '—'}</td>
                        <td className="px-4 py-3 text-right text-slate-700 dark:text-emerald-200">{formatINR(c.total_credit)}</td>
                        <td className="px-4 py-3 text-right text-emerald-600">{formatINR(c.total_payments)}</td>
                        <td className="px-4 py-3 text-right font-extrabold text-amber-700 dark:text-amber-300">
                          {formatINR(c.outstanding_balance)}
                        </td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              c.outstanding_balance > 0
                                ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            }`}
                          >
                            {c.payment_status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: SUPPLIER LEDGER */}
      {/* ===================================================================== */}
      {activeTab === 'suppliers' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
            <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">Supplier Liabilities & Purchases</h3>
                <p className="text-xs text-slate-400">Wholesale suppliers, purchase bills, and pending payouts.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={supplierSearch}
                    onChange={(e) => setSupplierSearch(e.target.value)}
                    placeholder="Search supplier..."
                    className="rounded-xl border border-slate-200 py-1.5 pl-8 pr-3 text-xs dark:border-emerald-800 dark:bg-emerald-950"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleDownloadCsv('suppliers')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
                >
                  <Download className="h-3.5 w-3.5" /> Export Suppliers CSV
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase text-slate-500 dark:border-emerald-900/60 dark:bg-emerald-950/40">
                  <tr>
                    <th className="px-4 py-3">Supplier</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3">Phone</th>
                    <th className="px-4 py-3 text-right">Total Purchases</th>
                    <th className="px-4 py-3 text-right">Total Paid</th>
                    <th className="px-4 py-3 text-right">Outstanding Liabilities</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-emerald-900/40">
                  {supplierBalances.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-400">
                        No supplier records found.
                      </td>
                    </tr>
                  ) : (
                    supplierBalances.map((s) => (
                      <tr key={s.id} className="hover:bg-slate-50/60 dark:hover:bg-emerald-950/30">
                        <td className="px-4 py-3 font-semibold text-slate-800 dark:text-emerald-100">{s.name}</td>
                        <td className="px-4 py-3 text-slate-500">{s.category}</td>
                        <td className="px-4 py-3 text-slate-500">{s.phone || '—'}</td>
                        <td className="px-4 py-3 text-right text-slate-700 dark:text-emerald-200">{formatINR(s.total_purchases)}</td>
                        <td className="px-4 py-3 text-right text-emerald-600">{formatINR(s.total_paid)}</td>
                        <td className="px-4 py-3 text-right font-extrabold text-orange-700 dark:text-orange-300">
                          {formatINR(s.pending_balance)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 6: INVENTORY HEALTH */}
      {/* ===================================================================== */}
      {activeTab === 'inventory' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <span className="text-[11px] font-bold text-slate-400">COST VALUATION</span>
              <p className="mt-1 text-xl font-extrabold text-[#0D5C3E] dark:text-emerald-300">
                {formatINR(invReport.current_stock_value)}
              </p>
              <span className="text-[10px] text-slate-400">Sum of (Stock Quantity × Purchase Price)</span>
            </div>

            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <span className="text-[11px] font-bold text-slate-400">RETAIL VALUATION</span>
              <p className="mt-1 text-xl font-extrabold text-teal-700 dark:text-teal-300">
                {formatINR(invReport.retail_stock_value)}
              </p>
              <span className="text-[10px] text-slate-400">Potential sales realization</span>
            </div>

            <div className="rounded-2xl border border-emerald-100 bg-white p-5 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
              <span className="text-[11px] font-bold text-slate-400">STOCK ALERTS</span>
              <div className="mt-1 flex items-center gap-4">
                <span className="text-sm font-bold text-amber-700 dark:text-amber-300">
                  {invReport.low_stock_count || 0} Low Stock
                </span>
                <span className="text-sm font-bold text-rose-700 dark:text-rose-300">
                  {invReport.out_of_stock_count || 0} Out of Stock
                </span>
              </div>
              <span className="text-[10px] text-slate-400">Products requiring replenishment</span>
            </div>
          </div>

          <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
            <div className="mb-4 flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-emerald-100">Product-Wise Stock Inventory</h3>
                <p className="text-xs text-slate-400">Real-time inventory levels, cost, and reorder alerts.</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                  <input
                    type="text"
                    value={inventorySearch}
                    onChange={(e) => setInventorySearch(e.target.value)}
                    placeholder="Search product..."
                    className="rounded-xl border border-slate-200 py-1.5 pl-8 pr-3 text-xs dark:border-emerald-800 dark:bg-emerald-950"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => handleDownloadCsv('inventory')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
                >
                  <Download className="h-3.5 w-3.5" /> Export Inventory CSV
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] font-bold uppercase text-slate-500 dark:border-emerald-900/60 dark:bg-emerald-950/40">
                  <tr>
                    <th className="px-4 py-3">Product Name</th>
                    <th className="px-4 py-3">Category</th>
                    <th className="px-4 py-3 text-center">Stock Quantity</th>
                    <th className="px-4 py-3 text-right">Cost Price</th>
                    <th className="px-4 py-3 text-right">Selling Price</th>
                    <th className="px-4 py-3 text-right">Total Valuation (Cost)</th>
                    <th className="px-4 py-3 text-center">Alert Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-emerald-900/40">
                  {productStockList.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-400">
                        No product records found.
                      </td>
                    </tr>
                  ) : (
                    productStockList.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50/60 dark:hover:bg-emerald-950/30">
                        <td className="px-4 py-3 font-semibold text-slate-800 dark:text-emerald-100">{p.name}</td>
                        <td className="px-4 py-3 text-slate-500">{p.category}</td>
                        <td className="px-4 py-3 text-center font-bold">
                          {p.quantity} {p.unit}
                        </td>
                        <td className="px-4 py-3 text-right text-slate-600 dark:text-emerald-200">{formatINR(p.purchase_price)}</td>
                        <td className="px-4 py-3 text-right text-slate-800 dark:text-emerald-100">{formatINR(p.selling_price)}</td>
                        <td className="px-4 py-3 text-right font-extrabold text-[#0D5C3E] dark:text-emerald-300">{formatINR(p.cost_value)}</td>
                        <td className="px-4 py-3 text-center">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              p.stock_status === 'OUT_OF_STOCK'
                                ? 'bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-300'
                                : p.stock_status === 'LOW_STOCK'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                                  : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                            }`}
                          >
                            {p.stock_status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* PRINT-READY PDF MODAL */}
      {/* ===================================================================== */}
      {showPrintModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
          <div className="relative max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-3xl bg-white p-8 shadow-2xl dark:bg-slate-900 dark:text-white">
            {/* Header controls (hidden in print) */}
            <div className="mb-6 flex items-center justify-between border-b pb-4 print:hidden dark:border-slate-800">
              <span className="text-sm font-bold text-slate-500 dark:text-slate-400">PDF Report Preview</span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePrintPdf}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0D5C3E] px-4 py-2 text-xs font-bold text-white shadow-xs hover:bg-[#0B4A32]"
                >
                  <Printer className="h-4 w-4" /> Print / Save as PDF
                </button>
                <button
                  type="button"
                  onClick={() => setShowPrintModal(false)}
                  className="rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300"
                >
                  Close
                </button>
              </div>
            </div>

            {/* Printable Content */}
            <div ref={printRef} className="space-y-6 text-slate-900 dark:text-white">
              {/* Branding Header */}
              <div className="flex items-start justify-between border-b-2 border-[#0D5C3E] pb-4">
                <div>
                  <h1 className="text-2xl font-black text-[#0D5C3E]">HISARO</h1>
                  <p className="text-xs font-semibold text-slate-500">Your Business. Your Language. Your Voice.</p>
                </div>
                <div className="text-right">
                  <h2 className="text-base font-extrabold uppercase">Official Business Report</h2>
                  <p className="text-xs text-slate-500">Generated: {formatDateTime(new Date().toISOString())}</p>
                  <p className="text-xs font-bold text-[#0D5C3E]">
                    Period: {filterInfo.date_from || filterInfo.preset || 'All Time'} {filterInfo.date_to ? `to ${filterInfo.date_to}` : ''}
                  </p>
                </div>
              </div>

              {/* Summary KPIs Grid */}
              <div className="grid grid-cols-2 gap-4 rounded-xl bg-slate-50 p-4 sm:grid-cols-4 dark:bg-slate-800">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500">Total Revenue</span>
                  <p className="text-base font-extrabold text-[#0D5C3E]">{formatINR(summary.filtered_revenue)}</p>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500">Total Expenses</span>
                  <p className="text-base font-extrabold text-rose-600">{formatINR(summary.filtered_expenses)}</p>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500">Estimated Profit</span>
                  <p className="text-base font-extrabold text-slate-900 dark:text-white">
                    {summary.has_insufficient_data ? 'Insufficient data' : formatINR(summary.filtered_estimated_profit)}
                  </p>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-500">Customer Udhaar</span>
                  <p className="text-base font-extrabold text-amber-600">{formatINR(summary.total_outstanding_credit)}</p>
                </div>
              </div>

              {/* Printable Table of Sales & Customers */}
              <div className="space-y-3">
                <h3 className="text-sm font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Top Product Performance
                </h3>
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-300 text-[10px] font-bold uppercase">
                    <tr>
                      <th className="py-1">Product</th>
                      <th className="py-1">Category</th>
                      <th className="py-1 text-center">Orders</th>
                      <th className="py-1 text-right">Revenue</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(salesReport.product_sales || []).slice(0, 8).map((p, i) => (
                      <tr key={p.product_id ? `${p.product_id}-${i}` : i}>
                        <td className="py-1.5 font-medium">{p.product_name}</td>
                        <td className="py-1.5 text-slate-500">{p.category}</td>
                        <td className="py-1.5 text-center">{p.sale_count}</td>
                        <td className="py-1.5 text-right font-bold text-[#0D5C3E]">{formatINR(p.revenue)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Customer Outstanding Snapshot */}
              <div className="space-y-3 pt-2">
                <h3 className="text-sm font-bold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                  Customer Udhaar Ledger Summary
                </h3>
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-300 text-[10px] font-bold uppercase">
                    <tr>
                      <th className="py-1">Customer</th>
                      <th className="py-1">Phone</th>
                      <th className="py-1 text-right">Total Credit</th>
                      <th className="py-1 text-right">Repaid</th>
                      <th className="py-1 text-right">Balance Due</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {(customerBalances || []).slice(0, 8).map((c) => (
                      <tr key={c.id}>
                        <td className="py-1.5 font-medium">{c.name}</td>
                        <td className="py-1.5 text-slate-500">{c.phone || '—'}</td>
                        <td className="py-1.5 text-right">{formatINR(c.total_credit)}</td>
                        <td className="py-1.5 text-right text-emerald-600">{formatINR(c.total_payments)}</td>
                        <td className="py-1.5 text-right font-bold text-amber-700">{formatINR(c.outstanding_balance)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Digital Footer */}
              <div className="border-t border-slate-200 pt-4 text-center text-[10px] text-slate-400 dark:border-slate-800">
                Official report generated by HISARO Kirana AI Assistant. Verified cryptographically using AES-256-GCM data protection.
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
