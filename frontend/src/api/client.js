const API_BASE = import.meta.env.VITE_API_BASE || '/api';
const TOKEN_KEY = 'hisaro_session_token';

export function getStoredToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setStoredToken(token) {
  try {
    if (token) {
      localStorage.setItem(TOKEN_KEY, token);
    } else {
      localStorage.removeItem(TOKEN_KEY);
    }
  } catch {
    // ignore storage failures
  }
}

export class ApiError extends Error {
  constructor(message, { status = 0, code = 'UNKNOWN_ERROR' } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request(path, options = {}) {
  const url = `${API_BASE}${path}`;
  const token = getStoredToken();
  const headers = {
    'Content-Type': 'application/json',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(options.headers || {}),
  };

  let response;
  try {
    response = await fetch(url, {
      ...options,
      headers,
    });
  } catch {
    throw new ApiError(
      'Unable to reach the HISARO backend server. Please verify the backend is running.',
      { status: 0, code: 'BACKEND_UNAVAILABLE' },
    );
  }

  let data = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      data = await response.json();
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    let code = 'API_ERROR';

    if (data?.detail) {
      if (typeof data.detail === 'string') {
        message = data.detail;
      } else if (Array.isArray(data.detail)) {
        message = data.detail.map((item) => item.msg || String(item)).join(' ');
        code = 'VALIDATION_ERROR';
      } else if (typeof data.detail === 'object') {
        message = data.detail.message || message;
        code = data.detail.code || code;
      }
    }

    throw new ApiError(message, { status: response.status, code });
  }

  return data;
}

export const api = {
  health: () => request('/health'),

  // Auth & Onboarding
  getAuthStatus: () => request('/auth/status'),
  signup: (payload) =>
    request('/auth/signup', { method: 'POST', body: JSON.stringify(payload) }),
  loginWithEmail: (payload) =>
    request('/auth/login', { method: 'POST', body: JSON.stringify(payload) }),
  demoLogin: () => request('/auth/demo-login', { method: 'POST' }),
  otpDemoLogin: (payload) =>
    request('/auth/otp-demo-login', { method: 'POST', body: JSON.stringify(payload) }),
  googleDemoLogin: () => request('/auth/google-demo-login', { method: 'POST' }),
  forgotPassword: (payload) =>
    request('/auth/forgot-password', { method: 'POST', body: JSON.stringify(payload) }),
  getMe: () => request('/auth/me'),
  completeOnboarding: (payload) =>
    request('/auth/onboarding', { method: 'POST', body: JSON.stringify(payload) }),
  logout: () => request('/auth/logout', { method: 'POST' }),
  resetDemoData: () => request('/auth/reset-demo', { method: 'POST' }),

  // Core Business
  getDashboard: () => request('/dashboard'),
  getReports: ({ dateFrom = '', dateTo = '', filterPreset = '' } = {}) => {
    const params = new URLSearchParams();
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    if (filterPreset) params.set('filter_preset', filterPreset);
    const qs = params.toString();
    return request(`/reports${qs ? `?${qs}` : ''}`);
  },
  downloadReportCsv: async ({ reportType = 'sales', dateFrom = '', dateTo = '', filterPreset = '' } = {}) => {
    const params = new URLSearchParams();
    params.set('report_type', reportType);
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    if (filterPreset) params.set('filter_preset', filterPreset);
    const url = `${API_BASE}/reports/export/csv?${params.toString()}`;
    const token = getStoredToken();
    const headers = token ? { Authorization: `Bearer ${token}` } : {};
    const res = await fetch(url, { headers });
    if (!res.ok) throw new ApiError('Failed to download CSV export', { status: res.status });
    const blob = await res.blob();
    const cd = res.headers.get('content-disposition') || '';
    const match = cd.match(/filename="?([^"]+)"?/);
    const filename = match ? match[1] : `hisaro_${reportType}_report.csv`;
    const blobUrl = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = blobUrl;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(blobUrl);
  },
  getNotifications: () => request('/notifications'),
  getSettings: () => request('/settings'),
  updateSettings: (payload) =>
    request('/settings', { method: 'PUT', body: JSON.stringify(payload) }),

  // Customers
  listCustomers: ({ search = '', onlyOutstanding = false } = {}) => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (onlyOutstanding) params.set('only_outstanding', 'true');
    const qs = params.toString();
    return request(`/customers${qs ? `?${qs}` : ''}`);
  },
  getCustomerLedger: (customerId) => request(`/customers/${customerId}`),
  createCustomer: (payload) =>
    request('/customers', { method: 'POST', body: JSON.stringify(payload) }),
  updateCustomer: (customerId, payload) =>
    request(`/customers/${customerId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteCustomer: (customerId, { force = false } = {}) =>
    request(`/customers/${customerId}${force ? '?force=true' : ''}`, { method: 'DELETE' }),
  createCustomerAdjustment: (customerId, payload) =>
    request(`/customers/${customerId}/adjustments`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getSimilarCustomers: ({ name = '', phone = '', excludeId = null } = {}) => {
    const params = new URLSearchParams();
    if (name) params.set('name', name);
    if (phone) params.set('phone', phone);
    if (excludeId) params.set('exclude_id', String(excludeId));
    const qs = params.toString();
    return request(`/customers/similar${qs ? `?${qs}` : ''}`);
  },

  // Transactions / Sales
  listTransactions: ({
    transactionType = '',
    paymentMode = '',
    customerId = '',
    search = '',
    dateFrom = '',
    dateTo = '',
    limit = 100,
  } = {}) => {
    const params = new URLSearchParams();
    if (transactionType) params.set('transaction_type', transactionType);
    if (paymentMode) params.set('payment_mode', paymentMode);
    if (customerId) params.set('customer_id', String(customerId));
    if (search) params.set('search', search);
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    if (limit) params.set('limit', String(limit));
    const qs = params.toString();
    return request(`/transactions${qs ? `?${qs}` : ''}`);
  },
  createTransaction: (payload, { language = 'en-IN' } = {}) =>
    request(`/transactions?language=${encodeURIComponent(language)}`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Inventory
  listProducts: ({ search = '', category = '', stockFilter = '' } = {}) => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    if (category) params.set('category', category);
    if (stockFilter) params.set('stock_filter', stockFilter);
    const qs = params.toString();
    return request(`/inventory${qs ? `?${qs}` : ''}`);
  },
  createProduct: (payload) =>
    request('/inventory', { method: 'POST', body: JSON.stringify(payload) }),
  updateProduct: (productId, payload) =>
    request(`/inventory/${productId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  adjustStock: (productId, payload) =>
    request(`/inventory/${productId}/stock`, { method: 'POST', body: JSON.stringify(payload) }),
  deleteProduct: (productId) => request(`/inventory/${productId}`, { method: 'DELETE' }),
  listStockMovements: (productId = null) =>
    request(`/inventory/movements${productId ? `?product_id=${productId}` : ''}`),

  // Expenses
  listExpenses: ({ category = '', dateFrom = '', dateTo = '' } = {}) => {
    const params = new URLSearchParams();
    if (category) params.set('category', category);
    if (dateFrom) params.set('date_from', dateFrom);
    if (dateTo) params.set('date_to', dateTo);
    const qs = params.toString();
    return request(`/expenses${qs ? `?${qs}` : ''}`);
  },
  createExpense: (payload) =>
    request('/expenses', { method: 'POST', body: JSON.stringify(payload) }),
  deleteExpense: (expenseId) =>
    request(`/expenses/${expenseId}`, { method: 'DELETE' }),

  // Suppliers
  listSuppliers: ({ search = '' } = {}) => {
    const params = new URLSearchParams();
    if (search) params.set('search', search);
    const qs = params.toString();
    return request(`/suppliers${qs ? `?${qs}` : ''}`);
  },
  createSupplier: (payload) =>
    request('/suppliers', { method: 'POST', body: JSON.stringify(payload) }),
  updateSupplier: (supplierId, payload) =>
    request(`/suppliers/${supplierId}`, { method: 'PUT', body: JSON.stringify(payload) }),
  getSupplierLedger: (supplierId) => request(`/suppliers/${supplierId}`),
  deleteSupplier: (supplierId, { force = false } = {}) =>
    request(`/suppliers/${supplierId}${force ? '?force=true' : ''}`, { method: 'DELETE' }),
  createSupplierTransaction: (supplierId, payload) =>
    request(`/suppliers/${supplierId}/transactions`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Voice
  getVoiceStatus: () => request('/voice/status'),
  getWakeStatus: () => request('/voice/wake-status'),
  parseVoiceCommand: ({ transcript, language = 'en-IN' }) =>
    request('/voice/parse', {
      method: 'POST',
      body: JSON.stringify({ transcript, language }),
    }),
  convertVoice: ({
    transcript,
    language = 'en-IN',
    conversationId = 'default',
    pendingPreview = null,
  }) =>
    request('/voice/convert', {
      method: 'POST',
      body: JSON.stringify({
        transcript,
        language,
        conversation_id: conversationId,
        pending_preview: pendingPreview,
      }),
    }),
  converseVoice: ({
    transcript,
    language = 'en-IN',
    conversationId = 'default',
    pendingPreview = null,
  }) =>
    request('/voice/converse', {
      method: 'POST',
      body: JSON.stringify({
        transcript,
        language,
        conversation_id: conversationId,
        pending_preview: pendingPreview,
      }),
    }),
  clearVoiceContext: (conversationId = 'default') => {
    const fd = new FormData();
    fd.append('conversation_id', conversationId);
    const token = getStoredToken();
    return fetch(`${API_BASE}/voice/clear-context`, {
      method: 'POST',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      body: fd,
    }).catch(() => {});
  },
  transcribeVoiceAudio: async ({
    audioBlob,
    filename = 'recording.webm',
    language = 'en-IN',
    conversationId = 'default',
    transcribeOnly = false,
  }) => {
    const url = `${API_BASE}/voice/transcribe`;
    const token = getStoredToken();
    const formData = new FormData();
    formData.append('audio', audioBlob, filename);
    formData.append('language', language);
    formData.append('conversation_id', conversationId);
    formData.append('transcribe_only', transcribeOnly ? 'true' : 'false');

    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
    } catch {
      throw new ApiError(
        'Unable to reach HISARO speech transcription server. Please check backend connection.',
        { status: 0, code: 'BACKEND_UNAVAILABLE' },
      );
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      const msg =
        data?.detail?.message || data?.detail || `Audio transcription failed (${response.status}).`;
      const code = data?.detail?.code || 'STT_ERROR';
      throw new ApiError(msg, { status: response.status, code });
    }
    return data;
  },
  checkWakeAudio: async ({
    audioBlob,
    filename = 'wake.webm',
    wakePhrase = 'Hey Hisaro',
    language = 'en-IN',
  }) => {
    const url = `${API_BASE}/voice/wake-check`;
    const token = getStoredToken();
    const formData = new FormData();
    formData.append('audio', audioBlob, filename);
    formData.append('wake_phrase', wakePhrase);
    formData.append('language', language);

    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
    } catch {
      throw new ApiError('Wake detector could not reach local HISARO server.', {
        status: 0,
        code: 'WAKE_BACKEND_UNAVAILABLE',
      });
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      const msg =
        data?.detail?.message || data?.detail || `Wake check failed (${response.status}).`;
      const code = data?.detail?.code || 'WAKE_CHECK_ERROR';
      throw new ApiError(msg, { status: response.status, code });
    }
    return data;
  },

  getValidationProtocol: () => request('/voice/validation/protocol'),

  recordValidationAudio: async (formData) => {
    const url = `${API_BASE}/voice/validation/record`;
    const token = getStoredToken();
    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: formData,
      });
    } catch {
      throw new ApiError('Voice validation service could not reach HISARO server.', {
        status: 0,
        code: 'VALIDATION_BACKEND_UNAVAILABLE',
      });
    }

    let data = null;
    try {
      data = await response.json();
    } catch {
      data = null;
    }

    if (!response.ok) {
      const msg =
        data?.detail?.message || data?.detail || `Validation recording failed (${response.status}).`;
      const code = data?.detail?.code || 'VALIDATION_ERROR';
      throw new ApiError(msg, { status: response.status, code });
    }
    return data;
  },

  resetValidation: () => request('/voice/validation/reset', { method: 'POST' }),

  getValidationReport: async () => {
    const url = `${API_BASE}/voice/validation/report`;
    const token = getStoredToken();
    const response = await fetch(url, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!response.ok) {
      throw new ApiError('Failed to fetch validation report.', { status: response.status });
    }
    return response.text();
  },
};
