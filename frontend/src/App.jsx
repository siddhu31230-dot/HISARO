import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Award,
  BarChart3,
  Bell,
  LayoutDashboard,
  LogOut,
  Menu,
  Mic,
  Moon,
  Package,
  Receipt,
  RefreshCw,
  Search,
  Settings,
  ShoppingBag,
  Sun,
  Truck,
  User,
  Users,
  X,
} from 'lucide-react';
import { api, getStoredToken, setStoredToken } from './api/client';
import HisaroLogo from './components/HisaroLogo';
import NotificationsDrawer from './components/NotificationsDrawer';
import TransactionModal from './components/TransactionModal';
import { useI18n } from './i18n';
import CustomersPage, { CustomerFormModal } from './pages/CustomersPage';
import DashboardPage from './pages/DashboardPage';
import ExpensesPage from './pages/ExpensesPage';
import InventoryPage from './pages/InventoryPage';
import LoginPage from './pages/LoginPage';
import OnboardingPage from './pages/OnboardingPage';
import ReportsPage from './pages/ReportsPage';
import SalesPage from './pages/SalesPage';
import SettingsPage from './pages/SettingsPage';
import SuppliersPage from './pages/SuppliersPage';
import VoiceAssistantPage from './pages/VoiceAssistantPage';
import VoiceValidationPage from './pages/VoiceValidationPage';

const NAV_ITEMS = [
  { id: 'dashboard', labelKey: 'nav.dashboard', icon: LayoutDashboard },
  { id: 'voice', labelKey: 'nav.voice', icon: Mic },
  { id: 'voice-validation', labelKey: 'nav.voiceValidation', icon: Award },
  { id: 'customers', labelKey: 'nav.customers', icon: Users },
  { id: 'inventory', labelKey: 'nav.inventory', icon: Package },
  { id: 'sales', labelKey: 'nav.sales', icon: ShoppingBag },
  { id: 'expenses', labelKey: 'nav.expenses', icon: Receipt },
  { id: 'suppliers', labelKey: 'nav.suppliers', icon: Truck },
  { id: 'reports', labelKey: 'nav.reports', icon: BarChart3 },
  { id: 'settings', labelKey: 'nav.settings', icon: Settings },
];

export default function App() {
  const { setLanguage, t } = useI18n();
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState(null);
  const [activeTab, setActiveTab] = useState('dashboard');

  const [dashboard, setDashboard] = useState(null);
  const [customers, setCustomers] = useState([]);
  const [products, setProducts] = useState([]);
  const [suppliers, setSuppliers] = useState([]);
  const [notifications, setNotifications] = useState([]);
  const [headerSearch, setHeaderSearch] = useState('');
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [settings, setSettings] = useState({
    shop_name: 'My Kirana Store',
    speech_language: 'en-IN',
    voice_language: 'en-IN',
    auto_speak: true,
    dark_mode: false,
  });

  const [loading, setLoading] = useState(false);
  const [backendOnline, setBackendOnline] = useState(true);
  const [globalError, setGlobalError] = useState('');
  const [refreshSignal, setRefreshSignal] = useState(0);
  const [toast, setToast] = useState('');
  const [notifOpen, setNotifOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [txnModalState, setTxnModalState] = useState({
    isOpen: false,
    initialType: 'CREDIT',
    initialCustomerId: '',
    initialPaymentMode: 'CASH',
  });
  const [customerModalState, setCustomerModalState] = useState({
    isOpen: false,
    editingCustomer: null,
    initialName: '',
  });
  const [pendingVoiceSample, setPendingVoiceSample] = useState('');

  const showToast = useCallback((msg) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 4000);
  }, []);

  useEffect(() => {
    const isDark = Boolean(settings?.dark_mode);
    document.documentElement.classList.toggle('dark', isDark);
  }, [settings?.dark_mode]);

  const refreshAll = useCallback(async () => {
    if (!getStoredToken()) return;
    setLoading(true);
    try {
      const [dashRes, custRes, prodRes, supRes, notifRes, settingsRes] = await Promise.all([
        api.getDashboard(),
        api.listCustomers(),
        api.listProducts(),
        api.listSuppliers(),
        api.getNotifications(),
        api.getSettings(),
      ]);
      setDashboard(dashRes);
      setCustomers(custRes);
      setProducts(prodRes);
      setSuppliers(supRes);
      setNotifications(notifRes.notifications || []);
      setSettings(settingsRes);
      if (settingsRes?.speech_language) {
        setLanguage(settingsRes.speech_language);
      }
      setBackendOnline(true);
      setGlobalError('');
      setRefreshSignal((s) => s + 1);
    } catch (err) {
      if (err.status === 401) {
        setStoredToken('');
        setUser(null);
      } else {
        setBackendOnline(err.status !== 0);
        setGlobalError(err.message || 'Unable to reach HISARO backend.');
      }
    } finally {
      setLoading(false);
    }
  }, [setLanguage]);

  useEffect(() => {
    let active = true;
    async function restoreSession() {
      const token = getStoredToken();
      if (!token) {
        if (active) setAuthChecking(false);
        return;
      }
      try {
        const me = await api.getMe();
        if (active) {
          setUser(me);
          setAuthChecking(false);
          refreshAll();
        }
      } catch {
        setStoredToken('');
        if (active) {
          setUser(null);
          setAuthChecking(false);
        }
      }
    }
    restoreSession();
    return () => {
      active = false;
    };
  }, [refreshAll]);

  async function handleAuthenticated(authRes) {
    setStoredToken(authRes.token);
    setUser(authRes.user);
    if (authRes.user?.preferred_language) {
      setLanguage(authRes.user.preferred_language);
    }
    setActiveTab('dashboard');
    if (authRes.notice) {
      showToast(authRes.notice);
    }
    await refreshAll();
  }

  async function handleLogout() {
    try {
      await api.logout();
    } catch {
      // ignore network error on logout
    }
    setStoredToken('');
    setUser(null);
    setDashboard(null);
    setCustomers([]);
    setProducts([]);
    setSuppliers([]);
    setNotifications([]);
    setSettings((s) => ({ ...s, dark_mode: false }));
  }

  async function handleToggleDarkMode() {
    const nextDark = !settings.dark_mode;
    setSettings((prev) => ({ ...prev, dark_mode: nextDark }));
    try {
      const updated = await api.updateSettings({ dark_mode: nextDark });
      setSettings(updated);
    } catch {
      // keep local state
    }
  }

  async function handleVoiceLanguageChange(langCode) {
    setSettings((prev) => ({ ...prev, voice_language: langCode }));
    try {
      const updated = await api.updateSettings({ voice_language: langCode });
      setSettings(updated);
    } catch {
      // keep local state
    }
  }

  async function handleToggleAutoSpeak() {
    const next = !settings.auto_speak;
    setSettings((prev) => ({ ...prev, auto_speak: next }));
    try {
      const updated = await api.updateSettings({ auto_speak: next });
      setSettings(updated);
    } catch {
      // keep local state
    }
  }

  if (authChecking) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F6FAF7]">
        <div className="text-center">
          <div className="mx-auto flex h-12 w-12 animate-pulse items-center justify-center rounded-2xl bg-[#0D5C3E] text-white">
            <Mic className="h-6 w-6" />
          </div>
          <p className="mt-3 text-sm font-bold text-[#0D5C3E]">{t('app.loading')}</p>
        </div>
      </div>
    );
  }

  if (!user) {
    return <LoginPage onAuthenticated={handleAuthenticated} />;
  }

  if (!user.onboarding_completed) {
    return (
      <OnboardingPage
        user={user}
        onCompleted={async (updatedUser, launchVoice) => {
          setUser(updatedUser);
          setActiveTab(launchVoice ? 'voice' : 'dashboard');
          await refreshAll();
        }}
      />
    );
  }

  const mobilePrimaryTabs = ['dashboard', 'voice', 'customers', 'inventory'];
  const activeNav = NAV_ITEMS.find((n) => n.id === activeTab);

  return (
    <div className="min-h-screen bg-[#F6FAF7] pb-20 text-slate-900 transition-colors dark:bg-[#09130F] dark:text-emerald-50 lg:pb-0">
      <div className="mx-auto flex min-h-screen max-w-[1440px]">
        {/* Desktop Sidebar */}
        <aside className="hidden w-64 shrink-0 flex-col justify-between border-e border-emerald-100 bg-white px-4 py-6 dark:border-emerald-900/60 dark:bg-[#0F1F18] lg:flex">
          <div>
            <div className="px-2">
              <HisaroLogo size="md" showTagline subtitle={t('app.tagline')} />
            </div>

            <nav className="mt-7 space-y-1">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setActiveTab(item.id)}
                    className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-2.5 text-start text-sm font-semibold transition ${
                      active
                        ? 'bg-[#0D5C3E] text-white shadow-xs'
                        : 'text-slate-600 hover:bg-[#E8F7F0] hover:text-[#0D5C3E] dark:text-emerald-100/80 dark:hover:bg-emerald-900/40'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{t(item.labelKey)}</span>
                  </button>
                );
              })}
            </nav>
          </div>

          <div className="rounded-2xl border border-emerald-100 bg-[#F6FAF7] p-4 dark:border-emerald-900/60 dark:bg-emerald-950/40">
            <p className="truncate text-xs font-bold text-[#0D5C3E] dark:text-emerald-300">
              {settings.shop_name}
            </p>
            <p className="mt-1 truncate text-[11px] text-slate-500 dark:text-emerald-200/70">
              {user.full_name}
            </p>
            <button
              type="button"
              onClick={() => setActiveTab('voice')}
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#0D5C3E] px-3 py-2 text-xs font-bold text-white hover:bg-[#09422C]"
            >
              <Mic className="h-3.5 w-3.5" />
              {t('app.speakCommand')}
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex items-center justify-between border-b border-emerald-100 bg-white/95 px-4 py-3.5 backdrop-blur-xs sm:px-6 dark:border-emerald-900/60 dark:bg-[#0F1F18]/95">
            <div className="lg:hidden">
              <HisaroLogo size="sm" showTagline subtitle={settings.shop_name} />
            </div>

            <div className="hidden lg:block">
              <div className="flex items-center gap-2">
                <p className="text-sm font-bold">{activeNav ? t(activeNav.labelKey) : ''}</p>
                {(user.id === 1 || user.auth_provider?.includes('demo')) && (
                  <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wide text-amber-800 dark:bg-amber-950 dark:text-amber-300">
                    Demo Mode
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-emerald-200/70">
                {settings.shop_name}
              </p>
            </div>

            {/* Global Header Search */}
            <div className="relative hidden max-w-xs flex-1 px-4 md:block">
              <Search className="pointer-events-none absolute start-7 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={headerSearch}
                onChange={(e) => setHeaderSearch(e.target.value)}
                placeholder="Search customer, product, supplier..."
                aria-label="Global search"
                className="w-full rounded-xl border border-slate-200 bg-[#F8FAF8] py-1.5 pe-3 ps-8 text-xs focus:border-[#14532D] focus:bg-white focus:outline-none dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-100"
              />
              {headerSearch.trim().length > 0 && (
                <div className="absolute inset-x-4 top-10 z-50 max-h-64 overflow-y-auto rounded-2xl border border-emerald-100 bg-white p-2 shadow-xl dark:border-emerald-800 dark:bg-[#0F1F18]">
                  {(() => {
                    const q = headerSearch.trim().toLowerCase();
                    const cHits = customers.filter((c) => c.name.toLowerCase().includes(q)).slice(0, 4);
                    const pHits = products.filter((p) => p.name.toLowerCase().includes(q)).slice(0, 4);
                    const sHits = suppliers.filter((s) => s.name.toLowerCase().includes(q)).slice(0, 3);
                    if (!cHits.length && !pHits.length && !sHits.length) {
                      return <p className="p-2 text-xs text-slate-500">No matches found.</p>;
                    }
                    return (
                      <div className="space-y-1">
                        {cHits.map((c) => (
                          <button
                            key={`hc-${c.id}`}
                            type="button"
                            onClick={() => {
                              setActiveTab('customers');
                              setHeaderSearch('');
                            }}
                            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-start text-xs hover:bg-[#E8F7F0] dark:hover:bg-emerald-900/50"
                          >
                            <span className="font-semibold">{c.name}</span>
                            <span className="text-[10px] text-slate-400">Customer</span>
                          </button>
                        ))}
                        {pHits.map((p) => (
                          <button
                            key={`hp-${p.id}`}
                            type="button"
                            onClick={() => {
                              setActiveTab('inventory');
                              setHeaderSearch('');
                            }}
                            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-start text-xs hover:bg-[#E8F7F0] dark:hover:bg-emerald-900/50"
                          >
                            <span className="font-semibold">{p.name}</span>
                            <span className="text-[10px] text-slate-400">{p.quantity} {p.unit}</span>
                          </button>
                        ))}
                        {sHits.map((s) => (
                          <button
                            key={`hs-${s.id}`}
                            type="button"
                            onClick={() => {
                              setActiveTab('suppliers');
                              setHeaderSearch('');
                            }}
                            className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-start text-xs hover:bg-[#E8F7F0] dark:hover:bg-emerald-900/50"
                          >
                            <span className="font-semibold">{s.name}</span>
                            <span className="text-[10px] text-slate-400">Supplier</span>
                          </button>
                        ))}
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleDarkMode}
                className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-emerald-800 dark:text-emerald-200 dark:hover:bg-emerald-900/50"
                title={t('settings.appearance')}
                aria-label={t('settings.appearance')}
              >
                {settings.dark_mode ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              </button>

              <button
                type="button"
                onClick={() => setNotifOpen(true)}
                className="relative rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-emerald-800 dark:text-emerald-200 dark:hover:bg-emerald-900/50"
                title={t('notifications.title')}
                aria-label={t('notifications.title')}
              >
                <Bell className="h-4 w-4" />
                {notifications.length > 0 && (
                  <span className="absolute -end-1 -top-1 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-extrabold text-white">
                    {notifications.length}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={refreshAll}
                className="rounded-xl border border-slate-200 p-2 text-slate-600 hover:bg-slate-50 dark:border-emerald-800 dark:text-emerald-200 dark:hover:bg-emerald-900/50"
                aria-label="Refresh"
              >
                <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
              </button>

              {/* Profile Menu */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setProfileMenuOpen((o) => !o)}
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:text-emerald-100 dark:hover:bg-emerald-900/50"
                  aria-label="Profile menu"
                >
                  <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#14532D] text-[11px] font-bold text-white">
                    {(user.full_name || 'U')[0].toUpperCase()}
                  </span>
                  <span className="hidden max-w-[100px] truncate sm:inline">{user.full_name}</span>
                </button>
                {profileMenuOpen && (
                  <div className="absolute end-0 top-11 z-50 w-52 rounded-2xl border border-emerald-100 bg-white p-2 shadow-xl dark:border-emerald-800 dark:bg-[#0F1F18]">
                    <div className="border-b border-slate-100 px-3 py-2 dark:border-emerald-900">
                      <p className="truncate text-xs font-bold">{user.full_name}</p>
                      <p className="truncate text-[11px] text-slate-500">{settings.shop_name}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        setActiveTab('settings');
                      }}
                      className="mt-1 flex w-full items-center gap-2 rounded-xl px-3 py-2 text-start text-xs font-semibold hover:bg-[#E8F7F0] dark:hover:bg-emerald-900/40"
                    >
                      <User className="h-3.5 w-3.5" /> Shop Profile & Settings
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setProfileMenuOpen(false);
                        handleLogout();
                      }}
                      className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-start text-xs font-semibold text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40"
                    >
                      <LogOut className="h-3.5 w-3.5" /> {t('settings.logout')}
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>

          {!backendOnline && globalError && (
            <div className="mx-4 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 sm:mx-6">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>{globalError}</span>
              </div>
              <button
                type="button"
                onClick={refreshAll}
                className="rounded-lg bg-red-600 px-3 py-1 text-xs font-semibold text-white"
              >
                {t('common.retry')}
              </button>
            </div>
          )}

          {toast && (
            <div className="fixed end-4 top-16 z-50 rounded-xl bg-[#0D5C3E] px-4 py-3 text-xs font-semibold text-white shadow-lg">
              {toast}
            </div>
          )}

          <main className="flex-1 p-4 pb-24 sm:p-6 sm:pb-24">
            {activeTab === 'dashboard' && (
              <DashboardPage
                dashboard={dashboard}
                loading={loading}
                error={backendOnline ? globalError : ''}
                user={user}
                isDemo={user.id === 1 || Boolean(user.auth_provider?.includes('demo'))}
                shopName={settings.shop_name}
                voiceLanguage={settings.voice_language || settings.speech_language}
                onNavigate={setActiveTab}
                onOpenTransactionModal={(type = 'SALE', customerId = '', mode = 'CASH') =>
                  setTxnModalState({
                    isOpen: true,
                    initialType: type,
                    initialCustomerId: customerId,
                    initialPaymentMode: mode,
                  })
                }
                onLaunchVoiceSample={(prompt) => {
                  setPendingVoiceSample(prompt);
                  setActiveTab('voice');
                }}
              />
            )}

            {activeTab === 'voice' && (
              <VoiceAssistantPage
                customers={customers}
                products={products}
                suppliers={suppliers}
                speechLanguage={settings.voice_language || settings.speech_language}
                autoSpeak={settings.auto_speak}
                onChangeLanguage={handleVoiceLanguageChange}
                onToggleAutoSpeak={handleToggleAutoSpeak}
                pendingSampleCommand={pendingVoiceSample}
                onConsumeSampleCommand={() => setPendingVoiceSample('')}
                onDataChanged={refreshAll}
                onQuickAddCustomer={(name) =>
                  setCustomerModalState({
                    isOpen: true,
                    editingCustomer: null,
                    initialName: name || '',
                  })
                }
                onOpenVoiceValidation={() => setActiveTab('voice-validation')}
              />
            )}

            {activeTab === 'customers' && (
              <CustomersPage
                customers={customers}
                onDataChanged={refreshAll}
                refreshSignal={refreshSignal}
                onOpenTransactionModal={(type = 'CREDIT', customerId = '') =>
                  setTxnModalState({
                    isOpen: true,
                    initialType: type,
                    initialCustomerId: customerId,
                    initialPaymentMode: type === 'CREDIT' ? 'CREDIT' : 'CASH',
                  })
                }
                onOpenCustomerForm={(customer = null) =>
                  setCustomerModalState({
                    isOpen: true,
                    editingCustomer: customer,
                    initialName: '',
                  })
                }
              />
            )}

            {activeTab === 'inventory' && (
              <InventoryPage refreshSignal={refreshSignal} onDataChanged={refreshAll} />
            )}

            {activeTab === 'sales' && (
              <SalesPage
                customers={customers}
                products={products}
                refreshSignal={refreshSignal}
                onOpenTransactionModal={(type = 'SALE', customerId = '', mode = 'CASH') =>
                  setTxnModalState({
                    isOpen: true,
                    initialType: type,
                    initialCustomerId: customerId,
                    initialPaymentMode: mode,
                  })
                }
              />
            )}

            {activeTab === 'expenses' && (
              <ExpensesPage
                dashboard={dashboard}
                refreshSignal={refreshSignal}
                onDataChanged={refreshAll}
              />
            )}

            {activeTab === 'suppliers' && (
              <SuppliersPage refreshSignal={refreshSignal} onDataChanged={refreshAll} />
            )}

            {activeTab === 'reports' && <ReportsPage refreshSignal={refreshSignal} />}

            {activeTab === 'voice-validation' && <VoiceValidationPage />}

            {activeTab === 'settings' && (
              <SettingsPage
                user={user}
                settings={settings}
                backendOnline={backendOnline}
                onSettingsSaved={(updated) => {
                  setSettings(updated);
                  if (updated?.speech_language) {
                    setLanguage(updated.speech_language);
                  }
                  showToast(t('settings.saveSettings'));
                }}
                onDemoReset={async () => {
                  await refreshAll();
                  showToast('Demo store data reset to clean sample records.');
                }}
                onLogout={handleLogout}
              />
            )}
          </main>
        </div>
      </div>

      {/* Prominent Floating Microphone Button */}
      {activeTab !== 'voice' && (
        <button
          type="button"
          onClick={() => setActiveTab('voice')}
          aria-label="Open HISARO Voice Assistant"
          className="animate-mic-pulse fixed bottom-20 end-5 z-40 flex h-16 w-16 items-center justify-center rounded-full bg-[#14532D] text-white shadow-2xl ring-4 ring-emerald-200/70 transition hover:scale-105 hover:bg-[#16A34A] dark:ring-emerald-800/70 lg:bottom-7 lg:end-7"
        >
          <Mic className="h-7 w-7" />
        </button>
      )}

      {/* Mobile Bottom Navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 grid grid-cols-5 border-t border-emerald-100 bg-white/95 py-1.5 backdrop-blur-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]/95 lg:hidden">
        {mobilePrimaryTabs.map((tabId) => {
          const item = NAV_ITEMS.find((n) => n.id === tabId);
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setActiveTab(item.id);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-semibold ${
                active ? 'text-[#0D5C3E] dark:text-emerald-300' : 'text-slate-500'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate">{t(item.labelKey)}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={() => setMobileMenuOpen((o) => !o)}
          className={`flex flex-col items-center justify-center gap-0.5 py-1 text-[10px] font-semibold ${
            !mobilePrimaryTabs.includes(activeTab)
              ? 'text-[#0D5C3E] dark:text-emerald-300'
              : 'text-slate-500'
          }`}
        >
          <Menu className="h-4 w-4" />
          <span>{t('app.more')}</span>
        </button>
      </nav>

      {/* Mobile More Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex items-end bg-slate-900/50 lg:hidden">
          <div className="w-full rounded-t-3xl bg-white p-6 dark:bg-[#0F1F18]">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-base font-bold">{t('app.allSections')}</h3>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="rounded-lg p-1 text-slate-400"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-3">
              {NAV_ITEMS.filter((n) => !mobilePrimaryTabs.includes(n.id)).map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className="flex flex-col items-center gap-2 rounded-2xl border border-emerald-100 bg-[#F6FAF7] p-4 text-xs font-bold text-[#0D5C3E] dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
                  >
                    <Icon className="h-5 w-5" />
                    <span className="text-center">{t(item.labelKey)}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <NotificationsDrawer
        isOpen={notifOpen}
        onClose={() => setNotifOpen(false)}
        notifications={notifications}
        onNavigate={setActiveTab}
        onRecordPayment={(customerId) =>
          setTxnModalState({
            isOpen: true,
            initialType: 'PAYMENT',
            initialCustomerId: customerId,
            initialPaymentMode: 'CASH',
          })
        }
        onCopyReminder={async (text) => {
          try {
            await navigator.clipboard.writeText(text);
            showToast(t('notifications.copyReminder'));
          } catch {
            showToast(text);
          }
        }}
      />

      <TransactionModal
        isOpen={txnModalState.isOpen}
        onClose={() => setTxnModalState((s) => ({ ...s, isOpen: false }))}
        customers={customers}
        products={products}
        initialType={txnModalState.initialType}
        initialCustomerId={txnModalState.initialCustomerId}
        initialPaymentMode={txnModalState.initialPaymentMode}
        speechLanguage={settings.voice_language || settings.speech_language}
        onSaved={async (saved) => {
          await refreshAll();
          showToast(saved.spoken_message || t('common.save'));
        }}
      />

      <CustomerFormModal
        isOpen={customerModalState.isOpen}
        onClose={() => setCustomerModalState((s) => ({ ...s, isOpen: false }))}
        editingCustomer={customerModalState.editingCustomer}
        initialName={customerModalState.initialName}
        onSaved={async (saved, isEdit) => {
          await refreshAll();
          showToast(isEdit ? `${saved.name} updated` : `Customer ${saved.name} added`);
        }}
        onSelectExisting={() => {
          setActiveTab('customers');
        }}
      />
    </div>
  );
}
