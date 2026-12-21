import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { apiFetch } from '../lib/api';
import {
  LANG_STORAGE_KEY,
  formatAppBytes,
  formatAppDate,
  formatAppDateShort,
  formatAppDuration,
  formatAppMinutes,
  formatAppMonthYear,
  formatAppNumber,
  formatAppTime,
  getInitialLanguage,
  translate,
  translateApiError,
  type AppLanguage,
  type CalendarSystem,
} from '../lib/i18n';
import { localizeDigits } from '../lib/jalali';
import { useAuth } from './AuthContext';
import type { LevelInfo, User } from '../types';

interface I18nContextValue {
  lang: AppLanguage;
  dir: 'ltr' | 'rtl';
  calendar: CalendarSystem;
  isRtl: boolean;
  setLanguage: (nextLang: AppLanguage, options?: { syncCalendar?: boolean; persist?: boolean }) => Promise<void>;
  toggleLanguage: () => Promise<void>;
  setCalendar: (nextCal: CalendarSystem, options?: { persist?: boolean }) => Promise<void>;
  t: (key: string, vars?: Record<string, string | number | null | undefined>) => string;
  formatDate: (isoDate: string | Date | null | undefined) => string;
  formatDateShort: (isoDate: string | Date | null | undefined) => string;
  formatMonthYear: (date: Date) => string;
  formatTime: (date: Date) => string;
  formatNumber: (value: number | string) => string;
  formatDigits: (value: string | number) => string;
  formatDuration: (totalSeconds: number) => string;
  formatMinutes: (minutes: number) => string;
  formatBytes: (bytes: number) => string;
  translateError: (err: unknown) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: React.ReactNode }) {
  const { user, updateLocalUser } = useAuth();
  const [lang, setLangState] = useState<AppLanguage>(() => getInitialLanguage());
  const [calendar, setCalendarState] = useState<CalendarSystem>(() =>
    getInitialLanguage() === 'fa' ? 'jalali' : 'gregorian',
  );

  // Sync from authenticated user profile once loaded
  useEffect(() => {
    if (!user) return;
    const userLang: AppLanguage = user.language === 'fa' ? 'fa' : 'en';
    const userCal: CalendarSystem = user.calendar_system === 'jalali' ? 'jalali' : 'gregorian';
    setLangState(userLang);
    setCalendarState(userCal);
    try {
      localStorage.setItem(LANG_STORAGE_KEY, userLang);
    } catch {
      // Ignore storage error
    }
  }, [user?.id, user?.language, user?.calendar_system]);

  // Apply lang, dir, and title immediately on <html>
  const dir: 'ltr' | 'rtl' = lang === 'fa' ? 'rtl' : 'ltr';
  useEffect(() => {
    const html = document.documentElement;
    html.setAttribute('lang', lang);
    html.setAttribute('dir', dir);
  }, [lang, dir]);

  const persistProfilePrefs = useCallback(
    async (patch: { language?: AppLanguage; calendar_system?: CalendarSystem }) => {
      if (!user) return;
      try {
        const res = await apiFetch<{ user: User; levelInfo?: LevelInfo }>('/api/auth/profile', {
          method: 'PATCH',
          body: JSON.stringify(patch),
        });
        if (res?.user) {
          updateLocalUser(res.user, res.levelInfo);
        }
      } catch {
        // Keep local UI language active even if network fails temporarily
      }
    },
    [user, updateLocalUser],
  );

  const setLanguage = useCallback(
    async (nextLang: AppLanguage, options: { syncCalendar?: boolean; persist?: boolean } = {}) => {
      const syncCalendar = options.syncCalendar ?? true;
      const persist = options.persist ?? true;
      const nextCal: CalendarSystem = syncCalendar
        ? nextLang === 'fa'
          ? 'jalali'
          : 'gregorian'
        : calendar;

      setLangState(nextLang);
      if (syncCalendar) {
        setCalendarState(nextCal);
      }
      try {
        localStorage.setItem(LANG_STORAGE_KEY, nextLang);
      } catch {
        // Ignore storage error
      }
      if (persist && user) {
        await persistProfilePrefs(
          syncCalendar
            ? { language: nextLang, calendar_system: nextCal }
            : { language: nextLang },
        );
      }
    },
    [calendar, user, persistProfilePrefs],
  );

  const toggleLanguage = useCallback(async () => {
    await setLanguage(lang === 'fa' ? 'en' : 'fa', { syncCalendar: true, persist: true });
  }, [lang, setLanguage]);

  const setCalendar = useCallback(
    async (nextCal: CalendarSystem, options: { persist?: boolean } = {}) => {
      setCalendarState(nextCal);
      if ((options.persist ?? true) && user) {
        await persistProfilePrefs({ calendar_system: nextCal });
      }
    },
    [user, persistProfilePrefs],
  );

  const timeFormat = user?.time_format || '24h';

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      dir,
      calendar,
      isRtl: dir === 'rtl',
      setLanguage,
      toggleLanguage,
      setCalendar,
      t: (key, vars) => translate(lang, key, vars),
      formatDate: (isoDate) => formatAppDate(isoDate, calendar, lang),
      formatDateShort: (isoDate) => formatAppDateShort(isoDate, calendar, lang),
      formatMonthYear: (date) => formatAppMonthYear(date, calendar, lang),
      formatTime: (date) => formatAppTime(date, lang, timeFormat),
      formatNumber: (v) => formatAppNumber(v, lang),
      formatDigits: (v) => localizeDigits(v, lang),
      formatDuration: (sec) => formatAppDuration(sec, lang),
      formatMinutes: (min) => formatAppMinutes(min, lang),
      formatBytes: (bytes) => formatAppBytes(bytes, lang),
      translateError: (err) => translateApiError(err, lang),
    }),
    [lang, dir, calendar, timeFormat, setLanguage, toggleLanguage, setCalendar],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}
