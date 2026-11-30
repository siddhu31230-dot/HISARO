import React, { useState } from 'react';
import { formatINR } from '../utils/formatters';

export function BarComparisonChart({
  data = [],
  height = 240,
  emptyTitle = 'No data recorded yet',
  emptySubtitle = 'Add sales, udhaar, or payments to visualize trends here.',
  showAllSeries = true,
}) {
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const hasAnyValue = data.some(
    (d) => (d.sales || 0) > 0 || (d.credit || 0) > 0 || (d.payments || 0) > 0,
  );

  if (!data.length || !hasAnyValue) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 px-4 py-12 text-center dark:border-emerald-800 dark:bg-emerald-950/20">
        <p className="text-sm font-semibold text-slate-700 dark:text-emerald-200">{emptyTitle}</p>
        <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-emerald-300/60">{emptySubtitle}</p>
      </div>
    );
  }

  const maxVal = Math.max(
    1,
    ...data.map((d) =>
      showAllSeries
        ? Math.max(d.sales || 0, d.credit || 0, d.payments || 0)
        : d.sales || 0,
    ),
  );

  const chartHeight = height - 48;

  return (
    <div className="w-full">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 dark:text-emerald-200/80">
        <div className="flex flex-wrap items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <span className="h-2.5 w-2.5 rounded-sm bg-[#0D5C3E]" />
            Sales
          </span>
          {showAllSeries && (
            <>
              <span className="inline-flex items-center gap-1.5 font-medium">
                <span className="h-2.5 w-2.5 rounded-sm bg-amber-500" />
                Udhaar Issued
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium">
                <span className="h-2.5 w-2.5 rounded-sm bg-emerald-400" />
                Payments Collected
              </span>
            </>
          )}
        </div>
        {hoveredIdx !== null && data[hoveredIdx] && (
          <div className="rounded-lg bg-emerald-50 px-2.5 py-1 text-xs font-medium text-[#0D5C3E] ring-1 ring-emerald-200 dark:bg-emerald-900/60 dark:text-emerald-200 dark:ring-emerald-700">
            <span className="font-semibold">{data[hoveredIdx].label}:</span>{' '}
            Sales {formatINR(data[hoveredIdx].sales)}
            {showAllSeries &&
              ` · Credit ${formatINR(data[hoveredIdx].credit)} · Paid ${formatINR(data[hoveredIdx].payments)}`}
          </div>
        )}
      </div>

      <div className="relative overflow-x-auto pb-1">
        <div
          className="flex min-w-[420px] items-end justify-between gap-2 border-b border-slate-200 px-2 pt-4 dark:border-emerald-900"
          style={{ height: `${chartHeight + 24}px` }}
        >
          {data.map((item, idx) => {
            const saleH = Math.max(
              item.sales > 0 ? 6 : 0,
              Math.round(((item.sales || 0) / maxVal) * chartHeight),
            );
            const creditH = Math.max(
              item.credit > 0 ? 6 : 0,
              Math.round(((item.credit || 0) / maxVal) * chartHeight),
            );
            const payH = Math.max(
              item.payments > 0 ? 6 : 0,
              Math.round(((item.payments || 0) / maxVal) * chartHeight),
            );
            const isHovered = hoveredIdx === idx;

            return (
              <div
                key={item.month || item.date || item.label || idx}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className={`group flex flex-1 cursor-pointer flex-col items-center rounded-t-lg px-1 pt-2 transition-colors ${
                  isHovered ? 'bg-emerald-50/70 dark:bg-emerald-950/40' : ''
                }`}
              >
                <div
                  className="flex w-full items-end justify-center gap-1"
                  style={{ height: `${chartHeight}px` }}
                >
                  <div
                    title={`Sales: ${formatINR(item.sales)}`}
                    className={`rounded-t-md bg-[#0D5C3E] transition-all duration-300 ${
                      showAllSeries ? 'w-2.5 sm:w-3.5' : 'w-5 sm:w-7'
                    }`}
                    style={{ height: `${saleH}px` }}
                  />
                  {showAllSeries && (
                    <>
                      <div
                        title={`Udhaar: ${formatINR(item.credit)}`}
                        className="w-2.5 rounded-t-md bg-amber-500 transition-all duration-300 sm:w-3.5"
                        style={{ height: `${creditH}px` }}
                      />
                      <div
                        title={`Payments: ${formatINR(item.payments)}`}
                        className="w-2.5 rounded-t-md bg-emerald-400 transition-all duration-300 sm:w-3.5"
                        style={{ height: `${payH}px` }}
                      />
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex min-w-[420px] justify-between gap-2 px-2">
          {data.map((item, idx) => (
            <div
              key={`lbl-${item.month || item.date || idx}`}
              className="flex-1 truncate text-center text-[11px] font-medium text-slate-500 dark:text-emerald-300/70"
              title={item.label}
            >
              {item.label}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function TrendLineChart({
  data = [],
  height = 200,
  emptyTitle = 'No trend records available',
  emptySubtitle = 'Recorded daily performance will chart here.',
}) {
  const [hoveredIdx, setHoveredIdx] = useState(null);

  const hasData = data && data.length > 0 && data.some((d) => (d.revenue || 0) > 0 || (d.expenses || 0) > 0 || (d.profit || 0) !== 0);

  if (!hasData) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 px-4 py-12 text-center dark:border-emerald-800 dark:bg-emerald-950/20">
        <p className="text-sm font-semibold text-slate-700 dark:text-emerald-200">{emptyTitle}</p>
        <p className="mt-1 max-w-sm text-xs text-slate-500 dark:text-emerald-300/60">{emptySubtitle}</p>
      </div>
    );
  }

  const maxVal = Math.max(1, ...data.map((d) => Math.max(d.revenue || 0, d.expenses || 0, Math.abs(d.profit || 0))));
  const w = 500;
  const h = height - 40;
  const pad = 30;

  const getPoints = (key) =>
    data.map((d, i) => {
      const x = pad + (i / Math.max(1, data.length - 1)) * (w - pad * 2);
      const val = d[key] || 0;
      const y = h - pad - (Math.max(0, val) / maxVal) * (h - pad * 2);
      return `${x},${y}`;
    }).join(' ');

  const revPoints = getPoints('revenue');
  const expPoints = getPoints('expenses');
  const profitPoints = getPoints('profit');

  return (
    <div className="w-full">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-emerald-200">
            <span className="h-2 w-2 rounded-full bg-[#0D5C3E]" /> Revenue
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-emerald-200">
            <span className="h-2 w-2 rounded-full bg-rose-500" /> Expenses
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-slate-700 dark:text-emerald-200">
            <span className="h-2 w-2 rounded-full bg-teal-500" /> Est. Profit
          </span>
        </div>
        {hoveredIdx !== null && data[hoveredIdx] && (
          <div className="rounded-lg bg-emerald-50 px-2 py-0.5 text-xs font-semibold text-[#0D5C3E] dark:bg-emerald-900/60 dark:text-emerald-200">
            {data[hoveredIdx].label}: Rev {formatINR(data[hoveredIdx].revenue)} · Exp {formatINR(data[hoveredIdx].expenses)} · Profit {formatINR(data[hoveredIdx].profit)}
          </div>
        )}
      </div>

      <svg viewBox={`0 0 ${w} ${h}`} className="w-full overflow-visible" style={{ height: `${height}px` }}>
        {/* Baseline grid lines */}
        <line x1={pad} y1={h - pad} x2={w - pad} y2={h - pad} stroke="#cbd5e1" strokeDasharray="3 3" />
        <line x1={pad} y1={pad} x2={w - pad} y2={pad} stroke="#f1f5f9" strokeDasharray="3 3" />

        {/* Lines */}
        <polyline fill="none" stroke="#0D5C3E" strokeWidth="2.5" points={revPoints} />
        <polyline fill="none" stroke="#f43f5e" strokeWidth="2" strokeDasharray="4 2" points={expPoints} />
        <polyline fill="none" stroke="#14b8a6" strokeWidth="2.5" points={profitPoints} />

        {/* Interactive Dots */}
        {data.map((d, i) => {
          const x = pad + (i / Math.max(1, data.length - 1)) * (w - pad * 2);
          const y = h - pad - (Math.max(0, d.revenue || 0) / maxVal) * (h - pad * 2);
          const isHov = hoveredIdx === i;
          return (
            <g key={d.date || i} onMouseEnter={() => setHoveredIdx(i)} onMouseLeave={() => setHoveredIdx(null)} className="cursor-pointer">
              <circle cx={x} cy={y} r={isHov ? 6 : 3.5} fill="#0D5C3E" className="transition-all" />
              <text x={x} y={h - 10} textAnchor="middle" fontSize="10" fill="#64748b">
                {d.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function PaymentBreakdownDonut({ cash = 0, upi = 0, credit = 0 }) {
  const total = (cash || 0) + (upi || 0) + (credit || 0);

  if (total <= 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-emerald-200 bg-emerald-50/40 p-6 text-center dark:border-emerald-800 dark:bg-emerald-950/20">
        <p className="text-sm font-semibold text-slate-700 dark:text-emerald-200">No Payment Records</p>
        <p className="mt-1 text-xs text-slate-500 dark:text-emerald-300/60">Sales transactions by Cash, UPI, and Udhaar appear here.</p>
      </div>
    );
  }

  const pCash = Math.round((cash / total) * 100);
  const pUpi = Math.round((upi / total) * 100);
  const pCredit = Math.max(0, 100 - pCash - pUpi);

  const radius = 54;
  const circumference = 2 * Math.PI * radius;
  const offCash = 0;
  const dashCash = (pCash / 100) * circumference;
  const dashUpi = (pUpi / 100) * circumference;
  const dashCredit = (pCredit / 100) * circumference;

  return (
    <div className="flex flex-col items-center justify-center gap-6 sm:flex-row">
      <div className="relative flex items-center justify-center">
        <svg width="150" height="150" viewBox="0 0 150 150" className="-rotate-90">
          <circle cx="75" cy="75" r={radius} fill="none" stroke="#f1f5f9" strokeWidth="20" />
          {pCash > 0 && (
            <circle
              cx="75"
              cy="75"
              r={radius}
              fill="none"
              stroke="#0D5C3E"
              strokeWidth="20"
              strokeDasharray={`${dashCash} ${circumference}`}
              strokeDashoffset={-offCash}
            />
          )}
          {pUpi > 0 && (
            <circle
              cx="75"
              cy="75"
              r={radius}
              fill="none"
              stroke="#0284c7"
              strokeWidth="20"
              strokeDasharray={`${dashUpi} ${circumference}`}
              strokeDashoffset={-dashCash}
            />
          )}
          {pCredit > 0 && (
            <circle
              cx="75"
              cy="75"
              r={radius}
              fill="none"
              stroke="#f59e0b"
              strokeWidth="20"
              strokeDasharray={`${dashCredit} ${circumference}`}
              strokeDashoffset={-(dashCash + dashUpi)}
            />
          )}
        </svg>
        <div className="absolute flex flex-col items-center justify-center text-center">
          <span className="text-[10px] font-bold uppercase text-slate-400">Total</span>
          <span className="text-sm font-extrabold text-slate-800 dark:text-emerald-100">{formatINR(total)}</span>
        </div>
      </div>

      <div className="flex flex-col gap-2.5 text-xs">
        <div className="flex items-center justify-between gap-6">
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-sm bg-[#0D5C3E]" />
            <span className="font-semibold text-slate-700 dark:text-emerald-200">Cash</span>
          </div>
          <span className="font-bold text-slate-900 dark:text-emerald-100">{formatINR(cash)} ({pCash}%)</span>
        </div>
        <div className="flex items-center justify-between gap-6">
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-sm bg-[#0284c7]" />
            <span className="font-semibold text-slate-700 dark:text-emerald-200">UPI Digital</span>
          </div>
          <span className="font-bold text-slate-900 dark:text-emerald-100">{formatINR(upi)} ({pUpi}%)</span>
        </div>
        <div className="flex items-center justify-between gap-6">
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-sm bg-[#f59e0b]" />
            <span className="font-semibold text-slate-700 dark:text-emerald-200">Customer Udhaar</span>
          </div>
          <span className="font-bold text-slate-900 dark:text-emerald-100">{formatINR(credit)} ({pCredit}%)</span>
        </div>
      </div>
    </div>
  );
}

export function HorizontalBarRanking({ items = [], maxItems = 5, emptyText = 'No items found.' }) {
  if (!items.length) {
    return <p className="py-6 text-center text-xs text-slate-400">{emptyText}</p>;
  }

  const topItems = items.slice(0, maxItems);
  const maxVal = Math.max(1, ...topItems.map((i) => i.revenue || i.amount || 0));

  return (
    <div className="space-y-3">
      {topItems.map((item, idx) => {
        const val = item.revenue || item.amount || 0;
        const pct = Math.min(100, Math.round((val / maxVal) * 100));
        const title = item.name || item.category || `Item ${idx + 1}`;
        const sub = item.unit ? `${item.sale_count || 0} orders` : item.count ? `${item.count} items` : '';

        return (
          <div key={item.id || item.category || idx} className="space-y-1">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span className="truncate text-slate-700 dark:text-emerald-200">{title}</span>
              <span className="text-[#0D5C3E] dark:text-emerald-300">{formatINR(val)}</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-emerald-950">
              <div className="h-full rounded-full bg-[#0D5C3E] transition-all duration-500" style={{ width: `${pct}%` }} />
            </div>
            {sub && <p className="text-[10px] text-slate-400">{sub}</p>}
          </div>
        );
      })}
    </div>
  );
}
