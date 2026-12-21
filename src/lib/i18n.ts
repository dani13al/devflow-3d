import enDict from '../i18n/en.json';
import faDict from '../i18n/fa.json';
import {
  PERSIAN_MONTHS,
  gregorianToJalali,
  isoToJalali,
  localizeDigits,
} from './jalali';

export type AppLanguage = 'en' | 'fa';
export type CalendarSystem = 'gregorian' | 'jalali';

const DICTS: Record<AppLanguage, Record<string, unknown>> = {
  en: enDict as Record<string, unknown>,
  fa: faDict as Record<string, unknown>,
};

const EN_MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const EN_MONTHS_LONG = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const LANG_STORAGE_KEY = 'devflow_lang';

export function detectBrowserLanguage(): AppLanguage {
  if (typeof navigator === 'undefined') return 'en';
  const nav = (navigator.language || navigator.languages?.[0] || 'en').toLowerCase();
  return nav.startsWith('fa') ? 'fa' : 'en';
}

export function getInitialLanguage(): AppLanguage {
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved === 'fa' || saved === 'en') return saved;
  } catch {
    // Ignore storage access errors
  }
  return detectBrowserLanguage();
}

function lookup(dict: Record<string, unknown>, key: string): string | undefined {
  const parts = key.split('.');
  let current: unknown = dict;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return typeof current === 'string' ? current : undefined;
}

export function translate(
  lang: AppLanguage,
  key: string,
  vars?: Record<string, string | number | null | undefined>,
): string {
  const raw = lookup(DICTS[lang], key) ?? lookup(DICTS.en, key) ?? key;
  if (!vars) return raw;
  return raw.replace(/\{\{(\w+)\}\}/g, (_, name: string) => {
    const val = vars[name];
    if (val === null || val === undefined) return '';
    return typeof val === 'number' ? localizeDigits(val, lang) : String(val);
  });
}

export function formatAppNumber(value: number | string, lang: AppLanguage): string {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return localizeDigits(0, lang);
    const formatted = new Intl.NumberFormat(lang === 'fa' ? 'fa-IR' : 'en-US').format(value);
    return formatted;
  }
  return localizeDigits(value, lang);
}

function parseIsoOrDate(isoDate: string | Date | null | undefined): Date | null {
  if (!isoDate) return null;
  if (isoDate instanceof Date) {
    return Number.isNaN(isoDate.getTime()) ? null : isoDate;
  }
  const s = String(isoDate).trim();
  if (!s) return null;
  const d = /^\d{4}-\d{2}-\d{2}$/.test(s) ? new Date(`${s}T12:00:00Z`) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatAppDate(
  isoDate: string | Date | null | undefined,
  calendar: CalendarSystem = 'gregorian',
  lang: AppLanguage = 'en',
): string {
  if (!isoDate) return '—';
  if (calendar === 'jalali') {
    let jalali: [number, number, number] | null = null;
    if (typeof isoDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(isoDate)) {
      jalali = isoToJalali(isoDate.slice(0, 10));
    } else {
      const d = parseIsoOrDate(isoDate);
      if (d) {
        jalali = gregorianToJalali(d.getFullYear(), d.getMonth() + 1, d.getDate());
      }
    }
    if (jalali) {
      const [jy, jm, jd] = jalali;
      const monthName = PERSIAN_MONTHS[jm - 1] || '';
      return localizeDigits(`${jd} ${monthName} ${jy}`, lang);
    }
  }
  const d = parseIsoOrDate(isoDate);
  if (!d) return String(isoDate);
  if (typeof isoDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    const [y, m, day] = isoDate.split('-').map(Number);
    if (lang === 'fa') {
      return localizeDigits(`${day} ${EN_MONTHS_SHORT[m - 1]} ${y}`, 'fa');
    }
    return `${EN_MONTHS_SHORT[m - 1]} ${day}, ${y}`;
  }
  try {
    return new Intl.DateTimeFormat(lang === 'fa' ? 'fa-IR' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(d);
  } catch {
    return localizeDigits(d.toISOString().slice(0, 10), lang);
  }
}

export function formatAppDateShort(
  isoDate: string | Date | null | undefined,
  calendar: CalendarSystem = 'gregorian',
  lang: AppLanguage = 'en',
): string {
  if (!isoDate) return '—';
  if (calendar === 'jalali') {
    let jalali: [number, number, number] | null = null;
    if (typeof isoDate === 'string' && /^\d{4}-\d{2}-\d{2}/.test(isoDate)) {
      jalali = isoToJalali(isoDate.slice(0, 10));
    } else {
      const d = parseIsoOrDate(isoDate);
      if (d) jalali = gregorianToJalali(d.getFullYear(), d.getMonth() + 1, d.getDate());
    }
    if (jalali) {
      const [, jm, jd] = jalali;
      return localizeDigits(`${jd} ${PERSIAN_MONTHS[jm - 1] || ''}`, lang);
    }
  }
  const d = parseIsoOrDate(isoDate);
  if (!d) return String(isoDate);
  if (typeof isoDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(isoDate)) {
    const [, m, day] = isoDate.split('-').map(Number);
    return localizeDigits(`${EN_MONTHS_SHORT[m - 1]} ${day}`, lang);
  }
  try {
    return new Intl.DateTimeFormat(lang === 'fa' ? 'fa-IR' : 'en-US', {
      month: 'short',
      day: 'numeric',
    }).format(d);
  } catch {
    return localizeDigits(d.toISOString().slice(5, 10), lang);
  }
}

export function formatAppMonthYear(
  date: Date,
  calendar: CalendarSystem = 'gregorian',
  lang: AppLanguage = 'en',
): string {
  if (calendar === 'jalali') {
    const [jy, jm] = gregorianToJalali(date.getFullYear(), date.getMonth() + 1, date.getDate());
    return localizeDigits(`${PERSIAN_MONTHS[jm - 1]} ${jy}`, lang);
  }
  return localizeDigits(`${EN_MONTHS_LONG[date.getMonth()]} ${date.getFullYear()}`, lang);
}

export function formatAppTime(
  date: Date,
  lang: AppLanguage = 'en',
  timeFormat: string = '24h',
): string {
  try {
    return new Intl.DateTimeFormat(lang === 'fa' ? 'fa-IR' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: timeFormat === '12h',
    }).format(date);
  } catch {
    return localizeDigits(date.toTimeString().slice(0, 5), lang);
  }
}

export function formatAppDuration(totalSeconds: number, lang: AppLanguage): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(s).padStart(2, '0');
  const out = h > 0 ? `${String(h).padStart(2, '0')}:${mm}:${ss}` : `${mm}:${ss}`;
  return localizeDigits(out, lang);
}

export function formatAppMinutes(minutes: number, lang: AppLanguage): string {
  const m = Math.max(0, Math.round(minutes));
  const h = Math.floor(m / 60);
  const rem = m % 60;
  if (lang === 'fa') {
    if (h === 0) return `${localizeDigits(rem, 'fa')} د`;
    if (rem === 0) return `${localizeDigits(h, 'fa')} س`;
    return `${localizeDigits(h, 'fa')} س ${localizeDigits(rem, 'fa')} د`;
  }
  if (h === 0) return `${rem}m`;
  if (rem === 0) return `${h}h`;
  return `${h}h ${rem}m`;
}

export function formatAppBytes(bytes: number, lang: AppLanguage): string {
  if (!Number.isFinite(bytes) || bytes < 1024) {
    return `${localizeDigits(Math.max(0, Math.round(bytes || 0)), lang)} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${localizeDigits((bytes / 1024).toFixed(1), lang)} KB`;
  }
  return `${localizeDigits((bytes / (1024 * 1024)).toFixed(1), lang)} MB`;
}

export function getCategoryLabel(name: string | null | undefined, lang: AppLanguage): string {
  if (!name) return '';
  const key = `categories.${name}`;
  const found = lookup(DICTS[lang], key);
  return found ?? name;
}

export function getAchievementTitle(code: string, fallback: string, lang: AppLanguage): string {
  return lookup(DICTS[lang], `achievementDefs.${code}.title`) ?? fallback;
}

export function getAchievementDesc(code: string, fallback: string, lang: AppLanguage): string {
  return lookup(DICTS[lang], `achievementDefs.${code}.description`) ?? fallback;
}

export function translateXpReason(reason: string | null | undefined, lang: AppLanguage): string {
  if (!reason) return '';
  if (reason === 'No XP: no focus session or report') {
    return translate(lang, 'notifications.noXpAntiCheat');
  }
  if (reason === 'Task completed') {
    return translate(lang, 'statuses.done');
  }
  return reason;
}

export function translateApiError(err: unknown, lang: AppLanguage): string {
  if (err && typeof err === 'object') {
    const anyErr = err as { code?: string; message?: string; status?: number };
    if (anyErr.code) {
      const key = `errors.${anyErr.code}`;
      const translated = lookup(DICTS[lang], key);
      if (translated) return translated;
    }
    if (anyErr.message) {
      const lower = anyErr.message.toLowerCase();
      if (lower.includes('invalid email or password')) return translate(lang, 'errors.INVALID_CREDENTIALS');
      if (lower.includes('already exists')) return translate(lang, 'errors.EMAIL_EXISTS');
      if (lower.includes('push not configured')) return translate(lang, 'errors.PUSH_NOT_CONFIGURED');
      if (lower.includes('insufficient xp')) return translate(lang, 'errors.INSUFFICIENT_XP');
      if (lower.includes('already redeemed')) return translate(lang, 'errors.REWARD_ALREADY_REDEEMED');
      if (lower.includes('no active timer')) return translate(lang, 'errors.NO_ACTIVE_TIMER');
      if (lower.includes('svg')) return translate(lang, 'errors.UPLOAD_SVG_FORBIDDEN');
      if (lower.includes('current password')) return translate(lang, 'errors.WRONG_CURRENT_PASSWORD');
      if (lower.includes('too many')) return translate(lang, 'errors.RATE_LIMIT_API');
      if (lang === 'en') return anyErr.message;
      if (anyErr.status === 401) return translate(lang, 'errors.UNAUTHORIZED');
      if (anyErr.status === 404) return translate(lang, 'errors.NOT_FOUND');
      if (anyErr.status === 429) return translate(lang, 'errors.RATE_LIMIT_API');
      if (anyErr.status && anyErr.status >= 500) return translate(lang, 'errors.INTERNAL_ERROR');
      return anyErr.message;
    }
  }
  return translate(lang, 'errors.INTERNAL_ERROR');
}
