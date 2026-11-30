import React, { useEffect, useState } from 'react';
import { CheckCircle2, LogOut, Moon, RotateCcw, Save, Sun, Volume2 } from 'lucide-react';
import { api } from '../api/client';
import { useI18n } from '../i18n';
import LanguageSelect from '../i18n/LanguageSelect';
import { getLanguageMeta } from '../i18n/languages';
import {
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  speakText,
} from '../utils/speech';

export default function SettingsPage({
  user,
  settings,
  backendOnline,
  onSettingsSaved,
  onDemoReset,
  onLogout,
}) {
  const { setLanguage, t } = useI18n();
  const [form, setForm] = useState({
    shop_name: settings?.shop_name || 'My Kirana Store',
    shop_address: settings?.shop_address || '',
    business_category: settings?.business_category || 'Kirana & General Store',
    speech_language: settings?.speech_language || 'en-IN',
    voice_language: settings?.voice_language || settings?.speech_language || 'en-IN',
    auto_speak: settings?.auto_speak ?? true,
    dark_mode: settings?.dark_mode ?? false,
    notify_low_stock: settings?.notify_low_stock ?? true,
    notify_udhaar_reminders: settings?.notify_udhaar_reminders ?? true,
    notify_supplier_due: settings?.notify_supplier_due ?? true,
    notify_daily_summary: settings?.notify_daily_summary ?? true,
  });

  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [confirmResetOpen, setConfirmResetOpen] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);

  async function handleResetDemo() {
    setResettingDemo(true);
    setError('');
    setMessage('');
    try {
      const res = await api.resetDemoData();
      setConfirmResetOpen(false);
      setMessage(res.message || 'Demo data reset.');
      await onDemoReset?.();
    } catch (err) {
      setError(err.message || 'Could not reset demo data.');
    } finally {
      setResettingDemo(false);
    }
  }

  useEffect(() => {
    if (settings) {
      setForm({
        shop_name: settings.shop_name || 'My Kirana Store',
        shop_address: settings.shop_address || '',
        business_category: settings.business_category || 'Kirana & General Store',
        speech_language: settings.speech_language || 'en-IN',
        voice_language: settings.voice_language || settings.speech_language || 'en-IN',
        auto_speak: Boolean(settings.auto_speak),
        dark_mode: Boolean(settings.dark_mode),
        notify_low_stock: Boolean(settings.notify_low_stock ?? true),
        notify_udhaar_reminders: Boolean(settings.notify_udhaar_reminders ?? true),
        notify_supplier_due: Boolean(settings.notify_supplier_due ?? true),
        notify_daily_summary: Boolean(settings.notify_daily_summary ?? true),
      });
    }
  }, [settings]);

  const recognitionSupported = isSpeechRecognitionSupported();
  const ttsSupported = isSpeechSynthesisSupported();
  const voiceMeta = getLanguageMeta(form.voice_language);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    setMessage('');
    setError('');
    try {
      const updated = await api.updateSettings(form);
      setLanguage(updated.speech_language);
      onSettingsSaved?.(updated);
      setMessage(t('settings.saveSettings'));
    } catch (err) {
      setError(err.message || 'Could not save settings.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">{t('settings.title')}</h2>
            <p className="mt-1 text-sm text-slate-500 dark:text-emerald-200/70">
              {t('settings.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onLogout}
            className="inline-flex items-center gap-1.5 rounded-xl border border-red-200 bg-red-50 px-4 py-2 text-xs font-bold text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
          >
            <LogOut className="h-4 w-4" />
            {t('settings.logout')}
          </button>
        </div>

        <form onSubmit={handleSave} className="mt-6 space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-500">
                {t('auth.shopName')}
              </label>
              <input
                type="text"
                value={form.shop_name}
                onChange={(e) => setForm((f) => ({ ...f, shop_name: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
                required
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-500">
                {t('auth.businessCategory')}
              </label>
              <input
                type="text"
                value={form.business_category}
                onChange={(e) => setForm((f) => ({ ...f, business_category: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-500">
                {t('auth.shopAddress')}
              </label>
              <input
                type="text"
                value={form.shop_address}
                onChange={(e) => setForm((f) => ({ ...f, shop_address: e.target.value }))}
                className="w-full rounded-xl border border-slate-200 px-3.5 py-2.5 text-sm dark:border-emerald-800 dark:bg-emerald-950"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-500">
                {t('settings.appLanguage')}
              </label>
              <LanguageSelect
                value={form.speech_language}
                onChange={(val) => {
                  const meta = getLanguageMeta(val);
                  setLanguage(val);
                  setForm((f) => ({
                    ...f,
                    speech_language: val,
                    voice_language: meta.whisperSupported || meta.browserSttSupported ? val : f.voice_language,
                  }));
                }}
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-500">
                {t('settings.voiceLanguage')}
              </label>
              <LanguageSelect
                value={form.voice_language}
                onChange={(val) => setForm((f) => ({ ...f, voice_language: val }))}
              />
              {!voiceMeta.whisperSupported && !voiceMeta.browserSttSupported && (
                <p className="mt-1 text-[11px] text-amber-700">
                  {t('voice.unsupportedVoiceBanner', { language: voiceMeta.nativeName })}
                </p>
              )}
            </div>
            <div className="sm:col-span-2">
              <label className="mb-1.5 block text-xs font-semibold uppercase text-slate-500">
                {t('settings.currencyLabel')}
              </label>
              <input
                type="text"
                value="INR (₹)"
                readOnly
                className="w-full rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-sm font-semibold text-slate-600 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-200"
              />
            </div>
          </div>

          <div className="space-y-3 rounded-2xl border border-slate-200 bg-[#F6FAF7] p-4 dark:border-emerald-900 dark:bg-emerald-950/40">
            <div className="flex items-center justify-between">
              <p className="text-sm font-semibold">{t('settings.appearance')}</p>
              <button
                type="button"
                onClick={() => setForm((f) => ({ ...f, dark_mode: !f.dark_mode }))}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold dark:border-emerald-800 dark:bg-emerald-900"
              >
                {form.dark_mode ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
                {form.dark_mode ? t('settings.darkMode') : t('settings.lightMode')}
              </button>
            </div>

            <div className="flex items-center justify-between border-t border-slate-200/70 pt-3 dark:border-emerald-900">
              <p className="text-sm font-semibold">{t('settings.voiceOutput')}</p>
              <input
                type="checkbox"
                checked={form.auto_speak}
                onChange={(e) => setForm((f) => ({ ...f, auto_speak: e.target.checked }))}
                className="h-4 w-4 accent-[#0D5C3E]"
              />
            </div>

            <div className="grid grid-cols-1 gap-2 border-t border-slate-200/70 pt-3 text-xs sm:grid-cols-2 dark:border-emerald-900">
              {[
                { key: 'notify_udhaar_reminders', label: t('customers.title') },
                { key: 'notify_low_stock', label: t('dashboard.lowStockTitle') },
                { key: 'notify_supplier_due', label: t('suppliers.title') },
                { key: 'notify_daily_summary', label: t('dashboard.todaySales') },
              ].map((item) => (
                <label key={item.key} className="flex items-center gap-2 font-medium">
                  <input
                    type="checkbox"
                    checked={form[item.key]}
                    onChange={(e) => setForm((f) => ({ ...f, [item.key]: e.target.checked }))}
                    className="h-4 w-4 accent-[#0D5C3E]"
                  />
                  {item.label}
                </label>
              ))}
            </div>
          </div>

          {message && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-[#E8F7F0] px-4 py-3 text-xs font-semibold text-[#0D5C3E]">
              <CheckCircle2 className="h-4 w-4" />
              {message}
            </div>
          )}
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              {error}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              disabled={!ttsSupported}
              onClick={() =>
                speakText(voiceMeta.sampleCommand || 'HISARO ready.', form.voice_language)
              }
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 px-4 py-2.5 text-xs font-semibold dark:border-emerald-800"
            >
              <Volume2 className="h-4 w-4 text-[#0D5C3E]" />
              {t('settings.testSpeech')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-2 rounded-xl bg-[#0D5C3E] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#09422C]"
            >
              <Save className="h-4 w-4" />
              {saving ? t('common.saving') : t('settings.saveSettings')}
            </button>
          </div>
        </form>
      </div>

      <div className="rounded-2xl border border-emerald-100 bg-white p-6 shadow-xs dark:border-emerald-900/60 dark:bg-[#0F1F18]">
        <h3 className="text-base font-bold">{t('settings.accountStatus')}</h3>
        <div className="mt-4 divide-y divide-slate-100 text-sm dark:divide-emerald-900/50">
          <div className="flex items-center justify-between py-2.5">
            <span className="text-slate-600 dark:text-emerald-200/80">{user?.full_name}</span>
            <span className="font-semibold">{user?.email || user?.phone}</span>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <span className="text-slate-600 dark:text-emerald-200/80">SQLite Database</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                backendOnline ? 'bg-emerald-50 text-emerald-700' : 'bg-red-50 text-red-700'
              }`}
            >
              {backendOnline ? 'Connected' : 'Offline'}
            </span>
          </div>
          <div className="flex items-center justify-between py-2.5">
            <span className="text-slate-600 dark:text-emerald-200/80">SpeechRecognition</span>
            <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-700">
              {recognitionSupported ? 'Browser + Backend STT' : 'Backend STT'}
            </span>
          </div>
        </div>
      </div>

      {user?.id === 1 && (
        <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-6 shadow-xs dark:border-amber-900/60 dark:bg-amber-950/30">
          <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
            <div>
              <h3 className="text-base font-bold text-amber-900 dark:text-amber-200">
                Demo Mode Controls
              </h3>
              <p className="mt-1 text-xs text-amber-800/80 dark:text-amber-300/80">
                Demo transactions are strictly isolated from real accounts. Resetting restores the
                initial sample kirana ledger, inventory, suppliers, and sales.
              </p>
            </div>
            {!confirmResetOpen ? (
              <button
                type="button"
                onClick={() => setConfirmResetOpen(true)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-4 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 dark:border-amber-700 dark:bg-amber-950 dark:text-amber-200"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Reset Demo Data
              </button>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmResetOpen(false)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-100"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={resettingDemo}
                  onClick={handleResetDemo}
                  className="rounded-xl bg-amber-600 px-4 py-2 text-xs font-bold text-white hover:bg-amber-700 disabled:opacity-50"
                >
                  {resettingDemo ? 'Resetting...' : 'Confirm Reset'}
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
