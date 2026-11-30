import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  Edit3,
  Globe,
  Info,
  Loader2,
  Mic,
  Store,
} from 'lucide-react';
import { api } from '../api/client';
import HisaroLogo from '../components/HisaroLogo';
import { useI18n } from '../i18n';
import LanguageSelect from '../i18n/LanguageSelect';
import { getLanguageMeta } from '../i18n/languages';

const BUSINESS_TYPES = [
  'Kirana & General Store',
  'Supermarket & Mini Mart',
  'Dairy & Bakery',
  'Fruits & Vegetables',
  'Wholesale & Grains',
  'Pharmacy & Personal Care',
  'Other Retail Shop',
];

const PRIMARY_LANGUAGES = [
  {
    bcp47: 'hi-IN',
    name: 'Hindi',
    native: 'हिन्दी',
    sample: '“Ramesh ko 200 rupaye ka udhaar likh do.”',
  },
  {
    bcp47: 'te-IN',
    name: 'Telugu',
    native: 'తెలుగు',
    sample: '“రమేష్కు 200 రూపాయల అప్పు రాయండి.”',
  },
  {
    bcp47: 'en-IN',
    name: 'English',
    native: 'English (India)',
    sample: '“Add 200 rupees credit to Ramesh.”',
  },
];

const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

export default function OnboardingPage({ user, onCompleted }) {
  const { setLanguage, t } = useI18n();
  const [step, setStep] = useState(1);

  const [shopName, setShopName] = useState(
    user?.shop_name && user.shop_name !== 'My Kirana Store' ? user.shop_name : '',
  );
  const [ownerName, setOwnerName] = useState(
    user?.full_name && user.full_name !== 'Kirana Shopkeeper' ? user.full_name : '',
  );
  const [phone, setPhone] = useState(user?.phone || '');
  const [shopLocation, setShopLocation] = useState(user?.shop_address || '');
  const [businessType, setBusinessType] = useState(
    user?.business_category || 'Kirana & General Store',
  );
  const [gstin, setGstin] = useState(user?.gstin || '');
  const [selectedLang, setSelectedLang] = useState(user?.preferred_language || 'en-IN');
  const [hinglishEnabled, setHinglishEnabled] = useState(user?.hinglish_enabled ?? true);
  const [showMoreLanguages, setShowMoreLanguages] = useState(false);

  const [authStatus, setAuthStatus] = useState({ supabase_configured: false, mode: 'local_sqlite' });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    api
      .getAuthStatus()
      .then((res) => {
        if (active && res) setAuthStatus(res);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  function validateStep1() {
    if (shopName.trim().length < 2) {
      setError('Please enter your shop name (at least 2 characters).');
      return false;
    }
    if (ownerName.trim().length < 2) {
      setError('Please enter the shop owner name (at least 2 characters).');
      return false;
    }
    const digits = phone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 15) {
      setError('Please enter a valid 10-digit phone number.');
      return false;
    }
    setError('');
    return true;
  }

  function validateStep2() {
    if (shopLocation.trim().length < 2) {
      setError('Please enter your shop location or market address.');
      return false;
    }
    const cleanedGstin = gstin.trim().toUpperCase();
    if (cleanedGstin && !GSTIN_REGEX.test(cleanedGstin)) {
      setError('Please enter a valid 15-character GSTIN (e.g. 27AAPFU0939F1ZV) or leave it blank.');
      return false;
    }
    setError('');
    return true;
  }

  async function finishOnboarding(launchVoice = false) {
    if (!validateStep1() || !validateStep2()) return;
    setSaving(true);
    setError('');
    try {
      const updatedUser = await api.completeOnboarding({
        shop_name: shopName.trim(),
        owner_name: ownerName.trim(),
        phone: phone.trim(),
        shop_address: shopLocation.trim(),
        business_category: businessType,
        gstin: gstin.trim().toUpperCase(),
        preferred_language: selectedLang,
        hinglish_enabled: hinglishEnabled,
        completed: true,
      });
      setLanguage(selectedLang);
      onCompleted(updatedUser, launchVoice);
    } catch (err) {
      setError(err.message || 'Could not save shop registration.');
    } finally {
      setSaving(false);
    }
  }

  const langMeta = getLanguageMeta(selectedLang);
  const stepTitles = ['Shop Details', 'Business Info', 'Language', 'Confirm'];

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F8FAF8] p-4 sm:p-6">
      <div className="w-full max-w-2xl rounded-3xl border border-emerald-100 bg-white p-6 shadow-xl sm:p-10">
        {/* Top Branding & Progress */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <HisaroLogo size="sm" showTagline subtitle="Shop Registration Wizard" />
          <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-[#14532D]">
            Step {step} of 4 · {stepTitles[step - 1]}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-4 gap-2">
          {stepTitles.map((label, idx) => {
            const sNum = idx + 1;
            const active = sNum === step;
            const done = sNum < step;
            return (
              <div key={label} className="space-y-1">
                <div
                  className={`h-1.5 w-full rounded-full transition-all ${
                    done ? 'bg-[#16A34A]' : active ? 'bg-[#14532D]' : 'bg-slate-200'
                  }`}
                />
                <p
                  className={`text-[10px] font-semibold ${
                    active ? 'text-[#14532D]' : done ? 'text-[#16A34A]' : 'text-slate-400'
                  }`}
                >
                  {sNum}. {label}
                </p>
              </div>
            );
          })}
        </div>

        {error && (
          <div
            role="alert"
            className="mt-5 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-700"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Step 1: Shop Details */}
        {step === 1 && (
          <div className="mt-6 space-y-5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-[#14532D]">
                <Store className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-xl font-extrabold text-slate-900">Shop Details</h2>
                <p className="text-xs text-slate-500">Tell us about your store and owner details.</p>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Shop Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  value={shopName}
                  onChange={(e) => setShopName(e.target.value)}
                  placeholder="e.g. Gupta Kirana & General Store"
                  className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm focus:border-[#14532D] focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Owner Name <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  value={ownerName}
                  onChange={(e) => setOwnerName(e.target.value)}
                  placeholder="e.g. Rajesh Gupta"
                  className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm focus:border-[#14532D] focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Phone Number <span className="text-red-600">*</span>
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="e.g. 9876543210"
                  className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm focus:border-[#14532D] focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20"
                  required
                />
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <button
                type="button"
                onClick={() => {
                  if (validateStep1()) setStep(2);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#14532D] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#0f3f22]"
              >
                {t('common.next')} <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Business Information */}
        {step === 2 && (
          <div className="mt-6 space-y-5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-[#14532D]">
                <Building2 className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-xl font-extrabold text-slate-900">Business Information</h2>
                <p className="text-xs text-slate-500">Location, category, and optional GSTIN.</p>
              </div>
            </div>

            <div className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Shop Location <span className="text-red-600">*</span>
                </label>
                <input
                  type="text"
                  value={shopLocation}
                  onChange={(e) => setShopLocation(e.target.value)}
                  placeholder="e.g. Main Market, Sector 7, Jaipur"
                  className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm focus:border-[#14532D] focus:outline-none focus:ring-2 focus:ring-[#16A34A]/20"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Business Type
                </label>
                <select
                  value={businessType}
                  onChange={(e) => setBusinessType(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm focus:border-[#14532D] focus:outline-none"
                >
                  {BUSINESS_TYPES.map((bt) => (
                    <option key={bt} value={bt}>
                      {bt}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-600">
                  GSTIN (Optional)
                </label>
                <input
                  type="text"
                  maxLength={15}
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="e.g. 27AAPFU0939F1ZV"
                  className="w-full rounded-xl border border-slate-200 px-4 py-2.5 text-sm uppercase tracking-wider focus:border-[#14532D] focus:outline-none"
                />
                <p className="mt-1 text-[11px] text-slate-400">
                  Leave blank if your kirana store is not GST-registered.
                </p>
              </div>
            </div>

            <div className="flex justify-between pt-2">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setStep(1);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" /> {t('common.back')}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (validateStep2()) setStep(3);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#14532D] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#0f3f22]"
              >
                {t('common.next')} <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Language Preferences */}
        {step === 3 && (
          <div className="mt-6 space-y-5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-[#14532D]">
                <Globe className="h-5 w-5" />
              </div>
              <div>
                <h2 className="text-xl font-extrabold text-slate-900">Language Preferences</h2>
                <p className="text-xs text-slate-500">
                  Choose your primary language for HISARO menus and voice responses.
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {PRIMARY_LANGUAGES.map((opt) => {
                const selected = selectedLang === opt.bcp47;
                return (
                  <button
                    key={opt.bcp47}
                    type="button"
                    onClick={() => {
                      setSelectedLang(opt.bcp47);
                      setLanguage(opt.bcp47);
                    }}
                    className={`rounded-2xl border p-4 text-start transition ${
                      selected
                        ? 'border-[#14532D] bg-emerald-50/70 ring-2 ring-[#16A34A]/30'
                        : 'border-slate-200 hover:bg-[#F8FAF8]'
                    }`}
                  >
                    <p className="text-base font-extrabold text-[#14532D]">{opt.native}</p>
                    <p className="text-xs font-semibold text-slate-700">{opt.name}</p>
                    <p className="mt-2 text-[11px] text-slate-500">{opt.sample}</p>
                  </button>
                );
              })}
            </div>

            {/* Hinglish independent support */}
            <div className="flex items-start justify-between gap-4 rounded-2xl border border-emerald-200 bg-[#F8FAF8] p-4">
              <div className="flex items-start gap-2.5">
                <Mic className="mt-0.5 h-4 w-4 shrink-0 text-[#16A34A]" />
                <div>
                  <p className="text-xs font-bold text-slate-900">
                    Hinglish & Mixed-Language Voice Commands
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-600">
                    Understand natural Hinglish commands (e.g. “Ramesh ko 200 rupaye udhaar likh
                    do”) independently of your selected interface language.
                  </p>
                </div>
              </div>
              <input
                type="checkbox"
                checked={hinglishEnabled}
                onChange={(e) => setHinglishEnabled(e.target.checked)}
                aria-label="Enable Hinglish voice commands"
                className="mt-1 h-4 w-4 accent-[#14532D]"
              />
            </div>

            <div>
              <button
                type="button"
                onClick={() => setShowMoreLanguages((v) => !v)}
                className="text-xs font-semibold text-[#14532D] hover:underline"
              >
                {showMoreLanguages
                  ? 'Hide additional Indian languages'
                  : 'Or choose from all 22 Scheduled Languages + English →'}
              </button>
              {showMoreLanguages && (
                <div className="mt-2">
                  <LanguageSelect
                    value={selectedLang}
                    onChange={(val) => {
                      setSelectedLang(val);
                      setLanguage(val);
                    }}
                  />
                </div>
              )}
            </div>

            <div className="flex justify-between pt-2">
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setStep(2);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" /> {t('common.back')}
              </button>
              <button
                type="button"
                onClick={() => {
                  setError('');
                  setStep(4);
                }}
                className="inline-flex items-center gap-2 rounded-xl bg-[#14532D] px-6 py-2.5 text-sm font-bold text-white hover:bg-[#0f3f22]"
              >
                Review Details <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 4: Confirmation */}
        {step === 4 && (
          <div className="mt-6 space-y-5">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-emerald-50 text-[#16A34A]">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-xl font-extrabold text-slate-900">Confirm Shop Registration</h2>
                <p className="text-xs text-slate-500">
                  Review your details below. You can edit any section before saving.
                </p>
              </div>
            </div>

            <div className="space-y-3">
              <div className="rounded-2xl border border-slate-200 bg-[#F8FAF8] p-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wide text-[#14532D]">
                    1. Shop Details
                  </p>
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#14532D] hover:underline"
                  >
                    <Edit3 className="h-3 w-3" /> Edit
                  </button>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
                  <div>
                    <span className="block text-[11px] text-slate-500">Shop Name</span>
                    <span className="font-bold text-slate-900">{shopName}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500">Owner Name</span>
                    <span className="font-semibold text-slate-800">{ownerName}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500">Phone</span>
                    <span className="font-semibold text-slate-800">{phone}</span>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-[#F8FAF8] p-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wide text-[#14532D]">
                    2. Business Information
                  </p>
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#14532D] hover:underline"
                  >
                    <Edit3 className="h-3 w-3" /> Edit
                  </button>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
                  <div>
                    <span className="block text-[11px] text-slate-500">Location</span>
                    <span className="font-semibold text-slate-800">{shopLocation}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500">Business Type</span>
                    <span className="font-semibold text-slate-800">{businessType}</span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500">GSTIN</span>
                    <span className="font-mono text-xs font-semibold text-slate-800">
                      {gstin.trim() || 'Not provided'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="rounded-2xl border border-slate-200 bg-[#F8FAF8] p-4">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-bold uppercase tracking-wide text-[#14532D]">
                    3. Language Preferences
                  </p>
                  <button
                    type="button"
                    onClick={() => setStep(3)}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#14532D] hover:underline"
                  >
                    <Edit3 className="h-3 w-3" /> Edit
                  </button>
                </div>
                <div className="mt-2 grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                  <div>
                    <span className="block text-[11px] text-slate-500">Preferred Language</span>
                    <span className="font-bold text-[#14532D]">
                      {langMeta.nativeName} ({langMeta.name})
                    </span>
                  </div>
                  <div>
                    <span className="block text-[11px] text-slate-500">Hinglish Voice Commands</span>
                    <span className="font-semibold text-slate-800">
                      {hinglishEnabled ? 'Enabled (Recommended)' : 'Disabled'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {!authStatus.supabase_configured && (
              <div className="flex items-start gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-[11px] text-slate-600">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#14532D]" />
                <span>
                  Local Onboarding Mode: Your shop profile will be saved to the local SQLite
                  database. Connect Supabase credentials in <code>.env</code> for cloud sync.
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                type="button"
                onClick={() => setStep(3)}
                disabled={saving}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2.5 text-sm font-semibold text-slate-600 hover:bg-slate-50"
              >
                <ArrowLeft className="h-4 w-4" /> {t('common.back')}
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => finishOnboarding(false)}
                className="inline-flex items-center gap-2 rounded-xl bg-[#16A34A] px-6 py-3 text-sm font-bold text-white shadow-sm hover:bg-[#14532D] disabled:opacity-60"
              >
                {saving ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CheckCircle2 className="h-4 w-4" />
                )}
                {saving ? t('common.saving') : 'Confirm & Save Shop Profile'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
