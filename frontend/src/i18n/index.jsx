import React, { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { ALL_LANGUAGES, getLanguageMeta } from './languages';
import { EN_LOCALE } from './locales/en';
import { INDIAN_LOCALES_A } from './locales/indianA';
import { INDIAN_LOCALES_B } from './locales/indianB';

const LOCALE_MAP = {
  en: EN_LOCALE,
  ...INDIAN_LOCALES_A,
  ...INDIAN_LOCALES_B,
};

function getNested(obj, path) {
  const parts = path.split('.');
  let cur = obj;
  for (const p of parts) {
    if (!cur || typeof cur !== 'object') return undefined;
    cur = cur[p];
  }
  return typeof cur === 'string' ? cur : undefined;
}

export function translate(langInput, key, vars = {}) {
  const meta = getLanguageMeta(langInput);
  const locale = LOCALE_MAP[meta.code] || EN_LOCALE;
  let template = getNested(locale, key) ?? getNested(EN_LOCALE, key) ?? key;
  for (const [k, v] of Object.entries(vars)) {
    template = template.replaceAll(`{${k}}`, String(v ?? ''));
  }
  return template;
}

const I18nContext = createContext({
  language: 'en-IN',
  langMeta: ALL_LANGUAGES[0],
  dir: 'ltr',
  setLanguage: () => {},
  t: (key, vars) => translate('en-IN', key, vars),
});

export function LanguageProvider({ initialLanguage = 'en-IN', children }) {
  const [language, setLanguageState] = useState(() => {
    try {
      return localStorage.getItem('hisaro_ui_language') || initialLanguage;
    } catch {
      return initialLanguage;
    }
  });

  const langMeta = useMemo(() => getLanguageMeta(language), [language]);

  useEffect(() => {
    document.documentElement.dir = langMeta.dir;
    document.documentElement.lang = langMeta.bcp47;
    try {
      localStorage.setItem('hisaro_ui_language', langMeta.bcp47);
    } catch {
      // ignore storage errors
    }
  }, [langMeta]);

  const value = useMemo(
    () => ({
      language: langMeta.bcp47,
      langMeta,
      dir: langMeta.dir,
      setLanguage: (next) => setLanguageState(getLanguageMeta(next).bcp47),
      t: (key, vars) => translate(langMeta.bcp47, key, vars),
    }),
    [langMeta],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}
