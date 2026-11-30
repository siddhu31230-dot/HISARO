export function formatINR(amount) {
  const num = Number(amount || 0);
  const hasDecimals = Math.abs(num - Math.round(num)) > 0.001;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(num);
}

export function formatDateTime(isoString) {
  if (!isoString) return '—';
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) return isoString;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDateOnly(dateStr) {
  if (!dateStr) return '—';
  const date = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(date.getTime())) return dateStr;
  return new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(date);
}

export const TRANSACTION_META = {
  CREDIT: {
    label: 'Credit (Udhaar)',
    shortLabel: 'UDHAAR',
    badgeClass: 'bg-amber-50 text-amber-800 border border-amber-200',
    amountClass: 'text-amber-700',
    prefix: '+',
  },
  PAYMENT: {
    label: 'Payment Received',
    shortLabel: 'PAYMENT',
    badgeClass: 'bg-emerald-50 text-emerald-800 border border-emerald-200',
    amountClass: 'text-emerald-700',
    prefix: '-',
  },
  SALE: {
    label: 'Shop Sale',
    shortLabel: 'SALE',
    badgeClass: 'bg-teal-50 text-teal-800 border border-teal-200',
    amountClass: 'text-[#0D5C3E]',
    prefix: '+',
  },
  ADJUSTMENT: {
    label: 'Balance Adjustment',
    shortLabel: 'ADJUSTMENT',
    badgeClass: 'bg-purple-50 text-purple-800 border border-purple-200',
    amountClass: 'text-purple-700',
    prefix: '±',
  },
};

export function generateIdempotencyKey(prefix = 'txn') {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID()}`;
  }
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function exportToCsv(filename, rows) {
  if (!rows || rows.length === 0) return;
  const headers = Object.keys(rows[0]);
  const escapeCell = (val) => {
    const str = String(val ?? '');
    if (str.includes(',') || str.includes('"') || str.includes('\n')) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const csv = [
    headers.join(','),
    ...rows.map((row) => headers.map((h) => escapeCell(row[h])).join(',')),
  ].join('\n');

  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
