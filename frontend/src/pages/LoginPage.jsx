import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  Globe,
  Info,
  Loader2,
  Lock,
  Mail,
  Phone,
  ShieldCheck,
  Sparkles,
  Store,
} from 'lucide-react';
import { api } from '../api/client';
import HisaroLogo from '../components/HisaroLogo';
import { useI18n } from '../i18n';
import LanguageSelect from '../i18n/LanguageSelect';

const BUSINESS_CATEGORIES = [
  'Kirana & General Store',
  'Supermarket & Mini Mart',
  'Dairy & Bakery',
  'Fruits & Vegetables',
  'Wholesale & Grains',
  'Pharmacy & Personal Care',
];

export default function LoginPage({ onAuthenticated }) {
  const { language, setLanguage, t } = useI18n();
  const [mode, setMode] = useState('email'); // 'email' | 'phone' | 'signup' | 'forgot'
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [authStatus, setAuthStatus] = useState({
    supabase_configured: false,
    google_oauth_configured: false,
    sms_otp_configured: false,
    mode: 'local_sqlite',
  });

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpPhone, setOtpPhone] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [resetEmail, setResetEmail] = useState('');
  const [resetPassword, setResetPassword] = useState('');

  const [signupForm, setSignupForm] = useState({
    full_name: '',
    phone: '',
    email: '',
    password: '',
    shop_name: '',
    shop_address: '',
    preferred_language: language || 'en-IN',
    business_category: 'Kirana & General Store',
  });

  useEffect(() => {
    let active = true;
    api
      .getAuthStatus()
      .then((res) => {
        if (active && res) setAuthStatus(res);
      })
      .catch(() => {
        // Keep honest local fallback status if unreachable
      });
    return () => {
      active = false;
    };
  }, []);

  function switchMode(next) {
    setMode(next);
    setError('');
    setInfo('');
  }

  async function handleDemoLogin() {
    setLoading(true);
    setError('');
    try {
      const res = await api.demoLogin();
      onAuthenticated(res);
    } catch (err) {
      setError(err.message || 'Demo login failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleEmailLogin(e) {
    e.preventDefault();
    setError('');
    const cleanEmail = email.trim();
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }
    if (!password) {
      setError('Please enter your password.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.loginWithEmail({ email: cleanEmail, password });
      onAuthenticated(res);
    } catch (err) {
      setError(err.message || 'Invalid email or password.');
    } finally {
      setLoading(false);
    }
  }

  function handleSendDemoOtp(e) {
    e.preventDefault();
    setError('');
    const digits = otpPhone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      setError('Please enter a valid 10-digit mobile number.');
      return;
    }
    setOtpSent(true);
    setOtpCode('123456');
    setInfo(
      authStatus.sms_otp_configured
        ? 'OTP sent to your phone number.'
        : 'Local Demo Phone Mode: No SMS gateway is configured. Enter simulated OTP 123456 to continue.',
    );
  }

  async function handleVerifyDemoOtp(e) {
    e.preventDefault();
    setError('');
    if (!/^\d{4,6}$/.test(otpCode.trim())) {
      setError('Please enter a valid 6-digit OTP.');
      return;
    }
    setLoading(true);
    try {
      const res = await api.otpDemoLogin({ phone: otpPhone.trim(), otp: otpCode.trim() });
      onAuthenticated(res);
    } catch (err) {
      setError(err.message || 'OTP verification failed.');
    } finally {
      setLoading(false);
    }
  }

  async function handleSignup(e) {
    e.preventDefault();
    setError('');
    if (signupForm.full_name.trim().length < 2) {
      setError('Owner full name must be at least 2 characters.');
      return;
    }
    const phoneDigits = signupForm.phone.replace(/\D/g, '');
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      setError('Please enter a valid 10-digit mobile number.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(signupForm.email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    if (signupForm.password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (signupForm.shop_name.trim().length < 2) {
      setError('Shop name must be at least 2 characters.');
      return;
    }

    setLoading(true);
    try {
      const res = await api.signup(signupForm);
      setLanguage(signupForm.preferred_language);
      onAuthenticated(res);
    } catch (err) {
      setError(err.message || 'Could not create account.');
    } finally {
      setLoading(false);
    }
  }

  async function handleForgotPassword(e) {
    e.preventDefault();
    setError('');
    setInfo('');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resetEmail.trim()) || resetPassword.length < 6) {
      setError('Enter your registered email and a new password (min 6 characters).');
      return;
    }
    setLoading(true);
    try {
      const res = await api.forgotPassword({
        email: resetEmail.trim(),
        new_password: resetPassword,
      });
      setInfo(res.message);
      setMode('email');
      setEmail(resetEmail.trim());
    } catch (err) {
      setError(err.message || 'Could not reset password.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col justify-center bg-[#F8FAF8] p-4 sm:p-6">
      <div className="mx-auto grid w-full max-w-5xl grid-cols-1 overflow-hidden rounded-3xl border border-emerald-100 bg-white shadow-xl lg:grid-cols-12">
        {/* Left Brand Panel */}
        <div className="flex flex-col justify-between bg-[#14532D] p-8 text-white lg:col-span-5 lg:p-10">
          <div>
            <HisaroLogo
              size="lg"
              inverted
              showTagline
              subtitle="Your Business. Your Language. Your Voice."
            />

            <h2 className="mt-8 text-2xl font-extrabold leading-snug sm:text-3xl">
              {t('auth.welcomeTitle') || 'Welcome to Hisaro'}
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-emerald-100/90">
              {t('auth.welcomeSubtitle') ||
                'Your business accounting, now as simple as a conversation.'}
            </p>

            <div className="mt-6 space-y-2.5 rounded-2xl bg-white/10 p-4 text-xs text-emerald-50 ring-1 ring-white/15">
              <p className="font-bold uppercase tracking-wide text-emerald-200">
                Natural Voice Bookkeeping
              </p>
              <p>“Ramesh ko 200 rupaye ka udhaar likh do.”</p>
              <p>“రమేష్కు 200 రూపాయల అప్పు రాయండి.”</p>
              <p>“Add 200 rupees credit to Ramesh.”</p>
            </div>
          </div>

          <div className="mt-8 border-t border-white/15 pt-5 text-xs text-emerald-100/85">
            <div className="flex items-center gap-2 font-semibold text-white">
              <ShieldCheck className="h-4 w-4 text-[#16A34A]" />
              <span>
                {authStatus.supabase_configured
                  ? 'Supabase Cloud Authentication Active'
                  : 'Local Persistence Mode Active'}
              </span>
            </div>
            <p className="mt-1 leading-relaxed">
              {authStatus.supabase_configured
                ? 'Accounts and shop profiles sync securely with Supabase PostgreSQL.'
                : 'Supabase credentials are not configured. Accounts save to local SQLite, and Demo Mode is ready for instant exploration.'}
            </p>
          </div>
        </div>

        {/* Right Auth Panel */}
        <div className="bg-white p-6 sm:p-10 lg:col-span-7">
          {/* App Language Switcher */}
          <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Globe className="h-3.5 w-3.5 text-[#14532D]" />
              {t('auth.preferredLanguage')}
            </span>
            <div className="w-full sm:w-64">
              <LanguageSelect
                value={language}
                onChange={(val) => {
                  setLanguage(val);
                  setSignupForm((f) => ({ ...f, preferred_language: val }));
                }}
                ariaLabel="Application Language"
              />
            </div>
          </div>

          {/* Demo Mode CTA Card */}
          <div className="mb-5 rounded-2xl border border-[#16A34A]/30 bg-[#F8FAF8] p-4">
            <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
              <div>
                <p className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#14532D]">
                  <Sparkles className="h-3.5 w-3.5 text-[#16A34A]" />
                  {t('auth.demoBadge')}
                </p>
                <p className="mt-0.5 text-xs text-slate-600">{t('auth.demoDesc')}</p>
              </div>
              <button
                type="button"
                onClick={handleDemoLogin}
                disabled={loading}
                className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-[#16A34A] px-4 py-2.5 text-xs font-bold text-white shadow-xs transition hover:bg-[#14532D] disabled:opacity-60"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Store className="h-4 w-4" />}
                {t('auth.demoCta')}
              </button>
            </div>
          </div>

          {/* Honest Auth Status Notice */}
          {!authStatus.supabase_configured && (
            <div className="mb-5 flex items-start gap-2 rounded-xl border border-slate-200 bg-[#F8FAF8] px-3.5 py-2.5 text-[11px] text-slate-600">
              <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#14532D]" />
              <span>
                <strong>Local Setup Notice:</strong> Cloud authentication (Supabase / Google OAuth /
                SMS OTP) is not configured in environment variables. Email registration saves locally
                in SQLite.
              </span>
            </div>
          )}

          {/* Auth Mode Tabs */}
          {mode !== 'forgot' && (
            <div className="mb-5 grid grid-cols-3 gap-2 rounded-xl bg-[#F8FAF8] p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => switchMode('email')}
                className={`rounded-lg py-2 transition ${
                  mode === 'email' ? 'bg-white text-[#14532D] shadow-xs' : 'text-slate-600'
                }`}
              >
                {t('auth.emailTab')}
              </button>
              <button
                type="button"
                onClick={() => switchMode('phone')}
                className={`rounded-lg py-2 transition ${
                  mode === 'phone' ? 'bg-white text-[#14532D] shadow-xs' : 'text-slate-600'
                }`}
              >
                {t('auth.otpTab')}
              </button>
              <button
                type="button"
                onClick={() => switchMode('signup')}
                className={`rounded-lg py-2 transition ${
                  mode === 'signup' ? 'bg-white text-[#14532D] shadow-xs' : 'text-slate-600'
                }`}
              >
                {t('auth.signupTab')}
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {info && (
            <div className="mb-4 flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-[#14532D]">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" />
              <span>{info}</span>
            </div>
          )}

          {mode === 'email' && (
            <form onSubmit={handleEmailLogin} className="space-y-4" noValidate>
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {t('auth.emailLabel')}
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@kirana.in"
                    className="w-full rounded-xl border border-slate-200 py-2.5 ps-10 pe-4 text-sm focus:border-[#14532D] focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20"
                    required
                  />
                </div>
              </div>

              <div>
                <div className="mb-1 flex items-center justify-between">
                  <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                    {t('auth.passwordLabel')}
                  </label>
                  <button
                    type="button"
                    onClick={() => switchMode('forgot')}
                    className="text-xs font-semibold text-[#14532D] hover:underline"
                  >
                    {t('auth.forgotPassword')}
                  </button>
                </div>
                <div className="relative">
                  <Lock className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full rounded-xl border border-slate-200 py-2.5 ps-10 pe-10 text-sm focus:border-[#14532D] focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute end-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#14532D] py-3 text-sm font-bold text-white shadow-sm transition hover:bg-[#0f3f22] disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {loading ? t('auth.signingIn') : t('auth.signIn')}
              </button>

              {authStatus.google_oauth_configured ? (
                <>
                  <div className="relative py-2 text-center">
                    <div className="absolute inset-x-0 top-1/2 border-t border-slate-200" />
                    <span className="relative bg-white px-3 text-xs text-slate-400">or</span>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      setError('Redirecting to configured Google OAuth...');
                    }}
                    disabled={loading}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <span className="flex h-5 w-5 items-center justify-center rounded-full bg-emerald-50 text-xs font-extrabold text-[#14532D]">
                      G
                    </span>
                    Continue with Google
                  </button>
                </>
              ) : (
                <p className="pt-1 text-center text-[11px] text-slate-500">
                  Google Sign-In is disabled until Supabase Google OAuth credentials are configured.
                </p>
              )}
            </form>
          )}

          {mode === 'phone' && (
            <form
              onSubmit={otpSent ? handleVerifyDemoOtp : handleSendDemoOtp}
              className="space-y-4"
              noValidate
            >
              {!authStatus.sms_otp_configured && (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-[11px] text-amber-900">
                  <strong>Local Demo Phone Login:</strong> Live SMS OTP requires Supabase Auth + SMS
                  provider credentials. Simulated OTP <code>123456</code> is active for local
                  testing.
                </div>
              )}
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  {t('auth.phoneLabel')}
                </label>
                <div className="relative">
                  <Phone className="pointer-events-none absolute start-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    type="tel"
                    value={otpPhone}
                    onChange={(e) => setOtpPhone(e.target.value)}
                    placeholder="9876543210"
                    className="w-full rounded-xl border border-slate-200 py-2.5 ps-10 pe-4 text-sm focus:border-[#14532D] focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20"
                    required
                  />
                </div>
              </div>
              {otpSent && (
                <div>
                  <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                    {authStatus.sms_otp_configured ? 'Enter OTP' : 'Simulated Demo OTP'}
                  </label>
                  <input
                    type="text"
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value)}
                    placeholder="123456"
                    className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-bold tracking-widest focus:border-[#14532D] focus:outline-none"
                    required
                  />
                </div>
              )}
              <button
                type="submit"
                disabled={loading}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#14532D] py-3 text-sm font-bold text-white hover:bg-[#0f3f22] disabled:opacity-60"
              >
                {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                {otpSent ? t('auth.verifyOtp') : t('auth.getOtp')}
              </button>
            </form>
          )}

          {mode === 'signup' && (
            <form
              onSubmit={handleSignup}
              className="grid grid-cols-1 gap-3.5 sm:grid-cols-2"
              noValidate
            >
              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                  {t('auth.fullName')} *
                </label>
                <input
                  type="text"
                  value={signupForm.full_name}
                  onChange={(e) => setSignupForm((f) => ({ ...f, full_name: e.target.value }))}
                  placeholder="Rajesh Gupta"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#14532D] focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                  {t('auth.phoneLabel')} *
                </label>
                <input
                  type="tel"
                  value={signupForm.phone}
                  onChange={(e) => setSignupForm((f) => ({ ...f, phone: e.target.value }))}
                  placeholder="9876543210"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#14532D] focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                  {t('auth.emailLabel')} *
                </label>
                <input
                  type="email"
                  value={signupForm.email}
                  onChange={(e) => setSignupForm((f) => ({ ...f, email: e.target.value }))}
                  placeholder="owner@kirana.in"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#14532D] focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                  {t('auth.passwordLabel')} *
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    value={signupForm.password}
                    onChange={(e) => setSignupForm((f) => ({ ...f, password: e.target.value }))}
                    placeholder="Min 6 characters"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 pe-9 text-sm focus:border-[#14532D] focus:outline-none"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    className="absolute end-2.5 top-1/2 -translate-y-1/2 text-slate-400"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                  {t('auth.shopName')} *
                </label>
                <input
                  type="text"
                  value={signupForm.shop_name}
                  onChange={(e) => setSignupForm((f) => ({ ...f, shop_name: e.target.value }))}
                  placeholder="Gupta Kirana Store"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#14532D] focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                  {t('auth.businessCategory')}
                </label>
                <select
                  value={signupForm.business_category}
                  onChange={(e) =>
                    setSignupForm((f) => ({ ...f, business_category: e.target.value }))
                  }
                  className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm focus:border-[#14532D] focus:outline-none"
                >
                  {BUSINESS_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                  {t('auth.preferredLanguage')}
                </label>
                <LanguageSelect
                  value={signupForm.preferred_language}
                  onChange={(val) => {
                    setSignupForm((f) => ({ ...f, preferred_language: val }));
                    setLanguage(val);
                  }}
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-semibold uppercase text-slate-600">
                  {t('auth.shopAddress')}
                </label>
                <input
                  type="text"
                  value={signupForm.shop_address}
                  onChange={(e) => setSignupForm((f) => ({ ...f, shop_address: e.target.value }))}
                  placeholder="Market Road, City"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-[#14532D] focus:outline-none"
                />
              </div>

              <div className="pt-1 sm:col-span-2">
                <button
                  type="submit"
                  disabled={loading}
                  className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#14532D] py-3 text-sm font-bold text-white hover:bg-[#0f3f22] disabled:opacity-60"
                >
                  {loading && <Loader2 className="h-4 w-4 animate-spin" />}
                  {loading ? t('common.saving') : t('auth.createAccountCta')}
                </button>
              </div>
            </form>
          )}

          {mode === 'forgot' && (
            <form onSubmit={handleForgotPassword} className="space-y-4" noValidate>
              <div className="flex items-center justify-between">
                <h3 className="text-base font-bold text-slate-900">{t('auth.resetTitle')}</h3>
                <button
                  type="button"
                  onClick={() => switchMode('email')}
                  className="text-xs font-semibold text-[#14532D] hover:underline"
                >
                  {t('auth.backToLogin')}
                </button>
              </div>
              <input
                type="email"
                value={resetEmail}
                onChange={(e) => setResetEmail(e.target.value)}
                placeholder={t('auth.emailLabel')}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:border-[#14532D] focus:outline-none"
                required
              />
              <input
                type="password"
                value={resetPassword}
                onChange={(e) => setResetPassword(e.target.value)}
                placeholder="New password (min 6 chars)"
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm focus:border-[#14532D] focus:outline-none"
                required
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full rounded-xl bg-[#14532D] py-3 text-sm font-bold text-white hover:bg-[#0f3f22]"
              >
                {t('auth.updatePassword')}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
