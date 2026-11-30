import React from 'react';
import { ALL_LANGUAGES } from './languages';

export default function LanguageSelect({
  value,
  onChange,
  filterVoiceOnly = false,
  disabled = false,
  className = '',
  ariaLabel = 'Select language',
}) {
  const options = filterVoiceOnly
    ? ALL_LANGUAGES.filter((l) => l.whisperSupported || l.browserSttSupported)
    : ALL_LANGUAGES;

  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-label={ariaLabel}
      className={`w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-sm text-slate-900 focus:border-[#0D5C3E] focus:outline-none dark:border-emerald-800 dark:bg-emerald-950 dark:text-emerald-50 ${className}`}
    >
      {options.map((lang) => (
        <option key={lang.bcp47} value={lang.bcp47}>
          {lang.nativeName} — {lang.name}
          {lang.dir === 'rtl' ? ' (RTL)' : ''}
          {!lang.whisperSupported && !lang.browserSttSupported ? ' · Text UI Only' : ''}
        </option>
      ))}
    </select>
  );
}
