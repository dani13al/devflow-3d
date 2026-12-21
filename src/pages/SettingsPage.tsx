import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, Clock, CloudOff, Download, KeyRound, LogOut, RefreshCw, Save, Shield, Sparkles, Trash2 } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiFetch, getAuthToken } from '../lib/api';
import { getOfflineQueue, syncOfflineTasks } from '../lib/offlineQueue';
import { useReduceEffects } from '../lib/preferences';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { PWAInstallButton } from '../components/PWAWidgets';
import type { LevelInfo, User } from '../types';

interface NotifPrefs {
  before_5: boolean;
  before_10: boolean;
  at_start: boolean;
  overdue: boolean;
  goal: boolean;
  daily_summary: boolean;
  weekly_summary: boolean;
}

const DEFAULT_NOTIF_PREFS: NotifPrefs = {
  before_5: true,
  before_10: true,
  at_start: true,
  overdue: true,
  goal: true,
  daily_summary: true,
  weekly_summary: true,
};

interface SessionItem {
  id: string;
  device_label: string;
  created_at: string;
  expires_at: string;
  isCurrent: boolean;
}

interface SchedulerStatus {
  running: boolean;
  lastTickAt?: string | null;
  pending?: number;
  failed?: number;
  completed?: number;
  [key: string]: unknown;
}

function parseNotifPrefs(raw?: string): NotifPrefs {
  if (!raw) return DEFAULT_NOTIF_PREFS;
  try {
    const parsed = JSON.parse(raw) as Partial<NotifPrefs>;
    return { ...DEFAULT_NOTIF_PREFS, ...parsed };
  } catch {
    return DEFAULT_NOTIF_PREFS;
  }
}

const DEFAULT_AVATAR = '/src/assets/images/devflow_avatar_default_1797635144379.jpg';

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  const buffer = new ArrayBuffer(raw.length);
  const output = new Uint8Array(buffer);
  for (let i = 0; i < raw.length; i += 1) {
    output[i] = raw.charCodeAt(i);
  }
  return output;
}

export function SettingsPage() {
  const { user, updateLocalUser, logout } = useAuth();
  const {
    t,
    formatDate,
    formatDigits,
    setLanguage: setAppLanguage,
    setCalendar: setAppCalendar,
    translateError,
  } = useI18n();
  const navigate = useNavigate();

  const [name, setName] = useState(user?.name || '');
  const [username, setUsername] = useState(user?.username || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [country, setCountry] = useState(user?.country || '');
  const [role, setRole] = useState(user?.role || 'developer');
  const [bio, setBio] = useState(user?.bio || '');
  const [theme, setTheme] = useState<'dark' | 'light' | 'system'>(user?.theme || 'dark');
  const [language, setLanguage] = useState<'en' | 'fa'>(user?.language || 'en');
  const [calendarSystem, setCalendarSystem] = useState<'gregorian' | 'jalali'>(user?.calendar_system || 'gregorian');
  const [timeFormat, setTimeFormat] = useState<'24h' | '12h'>(user?.time_format || '24h');
  const [dailyGoal, setDailyGoal] = useState(user?.daily_focus_goal_min || 180);
  const [workStart, setWorkStart] = useState(user?.work_start_hour ?? 9);
  const [workEnd, setWorkEnd] = useState(user?.work_end_hour ?? 18);
  const [pomWork, setPomWork] = useState(user?.pomodoro_work_min || 25);
  const [pomBreak, setPomBreak] = useState(user?.pomodoro_break_min || 5);
  const [defaultBreak, setDefaultBreak] = useState(user?.default_break_min || 5);
  const [notifEnabled, setNotifEnabled] = useState(Boolean(user?.notifications_enabled));
  const [soundEnabled, setSoundEnabled] = useState(Boolean(user?.sound_enabled));
  const [notifPrefs, setNotifPrefs] = useState<NotifPrefs>(() => parseNotifPrefs(user?.notif_prefs_json));

  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [browserPerm, setBrowserPerm] = useState<string>(
    typeof Notification !== 'undefined' ? Notification.permission : 'unsupported',
  );
  const [pushConfigured, setPushConfigured] = useState(false);
  const [pushSubCount, setPushSubCount] = useState(0);
  const [pushMsg, setPushMsg] = useState<string | null>(null);
  const [sendingPush, setSendingPush] = useState(false);

  const [schedulerStatus, setSchedulerStatus] = useState<SchedulerStatus | null>(null);
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [securityMsg, setSecurityMsg] = useState<string | null>(null);
  const [securityErr, setSecurityErr] = useState<string | null>(null);

  const { reduceEffects, setReduceEffects } = useReduceEffects();
  const [offlineCount, setOfflineCount] = useState(() => getOfflineQueue().length);
  const [syncingQueue, setSyncingQueue] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [deletePassword, setDeletePassword] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  useEffect(() => {
    const onQueueChange = () => setOfflineCount(getOfflineQueue().length);
    window.addEventListener('devflow:offline-queue-changed', onQueueChange);
    return () => window.removeEventListener('devflow:offline-queue-changed', onQueueChange);
  }, []);

  const handleManualSync = async () => {
    setSyncingQueue(true);
    try {
      await syncOfflineTasks();
      setOfflineCount(getOfflineQueue().length);
    } finally {
      setSyncingQueue(false);
    }
  };

  useEffect(() => {
    if (!user) return;
    setName(user.name);
    setUsername(user.username || '');
    setPhone(user.phone || '');
    setCountry(user.country || '');
    setRole(user.role);
    setBio(user.bio);
    setTheme(user.theme || 'dark');
    setLanguage(user.language || 'en');
    setCalendarSystem(user.calendar_system || 'gregorian');
    setTimeFormat(user.time_format || '24h');
    setDailyGoal(user.daily_focus_goal_min);
    setWorkStart(user.work_start_hour);
    setWorkEnd(user.work_end_hour);
    setPomWork(user.pomodoro_work_min);
    setPomBreak(user.pomodoro_break_min);
    setDefaultBreak(user.default_break_min || 5);
    setNotifEnabled(Boolean(user.notifications_enabled));
    setSoundEnabled(Boolean(user.sound_enabled));
    setNotifPrefs(parseNotifPrefs(user.notif_prefs_json));
  }, [user]);

  const loadMeta = useCallback(async () => {
    const [notifRes, schedRes, sessRes] = await Promise.all([
      apiFetch<{ pushConfigured: boolean; subscriptionCount: number }>('/api/notifications'),
      apiFetch<SchedulerStatus>('/api/scheduler/status').catch(() => null),
      apiFetch<{ sessions: SessionItem[] }>('/api/auth/sessions').catch(() => ({ sessions: [] })),
    ]);
    setPushConfigured(notifRes.pushConfigured);
    setPushSubCount(notifRes.subscriptionCount);
    setSchedulerStatus(schedRes);
    setSessions(sessRes.sessions || []);
  }, []);

  useEffect(() => {
    void loadMeta();
  }, [loadMeta]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      const res = await apiFetch<{ user: User; levelInfo: LevelInfo }>('/api/auth/profile', {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          username,
          phone,
          country,
          role,
          bio,
          theme,
          language,
          calendar_system: calendarSystem,
          time_format: timeFormat,
          daily_focus_goal_min: Number(dailyGoal),
          work_start_hour: Number(workStart),
          work_end_hour: Number(workEnd),
          pomodoro_work_min: Number(pomWork),
          pomodoro_break_min: Number(pomBreak),
          default_break_min: Number(defaultBreak),
          notifications_enabled: notifEnabled,
          sound_enabled: soundEnabled,
          notif_prefs_json: JSON.stringify(notifPrefs),
        }),
      });
      updateLocalUser(res.user, res.levelInfo);
      void setAppLanguage(language, { syncCalendar: false, persist: false });
      void setAppCalendar(calendarSystem, { persist: false });
      setSavedMsg(t('settings.savedMsg'));
    } catch (err) {
      setErrorMsg(translateError(err) || t('settings.saveFailed'));
    } finally {
      setSaving(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityMsg(null);
    setSecurityErr(null);
    try {
      await apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setSecurityMsg(t('settings.passwordUpdated'));
    } catch (err) {
      setSecurityErr(translateError(err) || t('settings.passwordFailed'));
    }
  };

  const handleRevokeSession = async (prefix: string) => {
    setSecurityErr(null);
    try {
      await apiFetch(`/api/auth/sessions/${prefix}`, { method: 'DELETE' });
      setSecurityMsg(t('settings.sessionRevoked'));
      await loadMeta();
    } catch (err) {
      setSecurityErr(translateError(err) || t('settings.revokeFailed'));
    }
  };

  const handleExportData = async () => {
    setSecurityErr(null);
    const token = getAuthToken();
    const res = await fetch('/api/auth/export-data', {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) {
      setSecurityErr(t('settings.exportFailed'));
      return;
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'devflow-personal-data.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setSecurityMsg(t('settings.exportSuccess'));
  };

  const handleDeleteAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setSecurityErr(null);
    try {
      await apiFetch('/api/auth/account', {
        method: 'DELETE',
        body: JSON.stringify({ password: deletePassword }),
      });
      await logout();
      navigate('/auth');
    } catch (err) {
      setSecurityErr(translateError(err) || t('settings.deleteFailed'));
    }
  };

  const handleRequestNotifications = async () => {
    setPushMsg(null);
    if (typeof Notification === 'undefined') {
      setPushMsg(t('settings.notifUnsupported'));
      return;
    }
    const perm = await Notification.requestPermission();
    setBrowserPerm(perm);
    if (perm !== 'granted') {
      setPushMsg(t('settings.notifDenied'));
      return;
    }

    if (pushConfigured && 'serviceWorker' in navigator && 'PushManager' in window) {
      try {
        const keyRes = await apiFetch<{ configured: boolean; publicKey: string | null }>(
          '/api/v1/notifications/vapid-public-key',
        );
        if (keyRes.configured && keyRes.publicKey) {
          const registration = await navigator.serviceWorker.ready;
          let subscription = await registration.pushManager.getSubscription();
          if (!subscription) {
            subscription = await registration.pushManager.subscribe({
              userVisibleOnly: true,
              applicationServerKey: urlBase64ToUint8Array(keyRes.publicKey),
            });
          }
          await apiFetch('/api/v1/notifications/subscribe', {
            method: 'POST',
            body: JSON.stringify({ subscription: subscription.toJSON() }),
          });
          await loadMeta();
          setPushMsg(t('settings.pushSubscribed'));
          return;
        }
      } catch (err) {
        setPushMsg(
          t('settings.pushSubError', {
            error: translateError(err),
          }),
        );
        return;
      }
    }

    await apiFetch('/api/v1/notifications/test', { method: 'POST' });
    setPushMsg(
      pushConfigured ? t('settings.pushBrowserFallback') : t('settings.pushUnconfiguredFallback'),
    );
  };

  const handleTestInApp = async () => {
    setPushMsg(null);
    await apiFetch('/api/v1/notifications/test', { method: 'POST' });
    setPushMsg(t('settings.testAlertSent'));
  };

  const handleSendTestPush = async () => {
    setSendingPush(true);
    setPushMsg(null);
    try {
      const res = await apiFetch<{ sent: number; failed: number; removed: number; message?: string }>(
        '/api/v1/notifications/test-push',
        { method: 'POST' },
      );
      await loadMeta();
      if (res.sent > 0) {
        const base = t('settings.testPushSent', { sent: res.sent });
        const stale = res.removed > 0 ? t('settings.testPushStaleRemoved', { removed: res.removed }) : '';
        setPushMsg(`${base}${stale}.`);
      } else {
        setPushMsg(res.message || t('settings.testPushNone'));
      }
    } catch (err) {
      setPushMsg(translateError(err) || t('notifications.pushNotConfigured'));
    } finally {
      setSendingPush(false);
    }
  };

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold text-white">{t('settings.title')}</h1>
        <p className="text-sm text-slate-400">{t('settings.subtitle')}</p>
      </div>

      {/* Profile Form */}
      <form onSubmit={handleSave} className="glass-panel rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-wrap items-center gap-4 pb-5 border-b border-white/[0.07]">
          <img
            src={user?.avatar_url || DEFAULT_AVATAR}
            alt={user?.name || 'Developer'}
            className="h-16 w-16 rounded-2xl object-cover border border-white/10"
            referrerPolicy="no-referrer"
          />
          <div>
            <h2 className="text-lg font-semibold text-white">{user?.name}</h2>
            <p className="text-sm text-slate-400">
              {user?.email} · {t('common.levelLabel', { level: user?.level ?? 1 })}
            </p>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.displayName')}</label>
            <input
              type="text"
              required
              minLength={2}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.primaryRole')}</label>
            <select
              value={role}
              onChange={(e) => setRole(e.target.value)}
              className="focus-ring w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
            >
              <option value="developer">{t('roles.developer')}</option>
              <option value="student">{t('roles.student')}</option>
              <option value="designer">{t('roles.designer')}</option>
              <option value="researcher">{t('roles.researcher')}</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.username')}</label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="devflow_user"
              dir="ltr"
              className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white text-start"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">{t('settings.phone')}</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+98 / +1..."
                dir="ltr"
                className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2.5 text-sm text-white text-start"
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-slate-300">{t('settings.country')}</label>
              <input
                type="text"
                value={country}
                onChange={(e) => setCountry(e.target.value)}
                placeholder={t('settings.countryPlaceholder')}
                className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
              />
            </div>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-300">{t('settings.bio')}</label>
          <textarea
            rows={2}
            value={bio}
            onChange={(e) => setBio(e.target.value)}
            placeholder={t('settings.bioPlaceholder')}
            className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
          />
        </div>

        {/* Theme, Language, Calendar & Time Format */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-3 border-t border-white/[0.07]">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.theme')}</label>
            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value as 'dark' | 'light' | 'system')}
              className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2 text-sm text-white"
            >
              <option value="dark">{t('settings.themeDark')}</option>
              <option value="light">{t('settings.themeLight')}</option>
              <option value="system">{t('settings.themeSystem')}</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.language')}</label>
            <select
              value={language}
              onChange={(e) => {
                const nextLang = e.target.value as 'en' | 'fa';
                setLanguage(nextLang);
                void setAppLanguage(nextLang, { syncCalendar: false, persist: false });
              }}
              className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2 text-sm text-white"
            >
              <option value="en">English (LTR)</option>
              <option value="fa">فارسی (RTL)</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.calendar')}</label>
            <select
              value={calendarSystem}
              onChange={(e) => {
                const nextCal = e.target.value as 'gregorian' | 'jalali';
                setCalendarSystem(nextCal);
                void setAppCalendar(nextCal, { persist: false });
              }}
              className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2 text-sm text-white"
            >
              <option value="gregorian">{t('settings.calendarGregorian')}</option>
              <option value="jalali">{t('settings.calendarJalali')}</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.timeFormat')}</label>
            <select
              value={timeFormat}
              onChange={(e) => setTimeFormat(e.target.value as '24h' | '12h')}
              className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2 text-sm text-white"
            >
              <option value="24h">{t('settings.time24h')}</option>
              <option value="12h">{t('settings.time12h')}</option>
            </select>
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-4 pt-2 border-t border-white/[0.07]">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.dailyGoal')}</label>
            <input
              type="number"
              min={15}
              max={720}
              value={dailyGoal}
              onChange={(e) => setDailyGoal(Number(e.target.value))}
              className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm font-mono text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.workStart')}</label>
            <input
              type="number"
              min={0}
              max={22}
              value={workStart}
              onChange={(e) => setWorkStart(Number(e.target.value))}
              className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm font-mono text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.workEnd')}</label>
            <input
              type="number"
              min={1}
              max={23}
              value={workEnd}
              onChange={(e) => setWorkEnd(Number(e.target.value))}
              className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm font-mono text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.pomWork')}</label>
            <input
              type="number"
              min={10}
              max={90}
              value={pomWork}
              onChange={(e) => setPomWork(Number(e.target.value))}
              className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm font-mono text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.pomBreak')}</label>
            <input
              type="number"
              min={3}
              max={30}
              value={pomBreak}
              onChange={(e) => setPomBreak(Number(e.target.value))}
              className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm font-mono text-white"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-slate-300">{t('settings.defaultBreak')}</label>
            <input
              type="number"
              min={1}
              max={60}
              value={defaultBreak}
              onChange={(e) => setDefaultBreak(Number(e.target.value))}
              className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm font-mono text-white"
            />
          </div>
        </div>

        <div className="space-y-3 pt-2 border-t border-white/[0.07]">
          <div className="flex flex-wrap gap-6">
            <label className="inline-flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={notifEnabled}
                onChange={(e) => setNotifEnabled(e.target.checked)}
                className="h-4 w-4 accent-cyan-400"
              />
              <span>{t('settings.focusAlerts')}</span>
            </label>
            <label className="inline-flex items-center gap-2.5 text-sm text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={soundEnabled}
                onChange={(e) => setSoundEnabled(e.target.checked)}
                className="h-4 w-4 accent-cyan-400"
              />
              <span>{t('settings.chimeAudio')}</span>
            </label>
          </div>
          <p className="text-xs font-medium text-slate-400">{t('settings.granularPrefs')}</p>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-slate-300">
            {(
              [
                ['before_5', t('settings.prefBefore5')],
                ['before_10', t('settings.prefBefore10')],
                ['at_start', t('settings.prefAtStart')],
                ['overdue', t('settings.prefOverdue')],
                ['goal', t('settings.prefGoal')],
                ['daily_summary', t('settings.prefDaily')],
                ['weekly_summary', t('settings.prefWeekly')],
              ] as Array<[keyof NotifPrefs, string]>
            ).map(([key, label]) => (
              <label key={key} className="inline-flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={notifPrefs[key]}
                  onChange={(e) => setNotifPrefs((prev) => ({ ...prev, [key]: e.target.checked }))}
                  className="h-3.5 w-3.5 accent-cyan-400"
                />
                <span>{label}</span>
              </label>
            ))}
          </div>
        </div>

        {savedMsg && (
          <p className="inline-flex items-center gap-1.5 text-xs text-cyan-300">
            <CheckCircle2 className="h-4 w-4" />
            {savedMsg}
          </p>
        )}
        {errorMsg && <p className="text-xs text-rose-300">{errorMsg}</p>}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="focus-ring accent-btn inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white disabled:opacity-60"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? t('common.saving') : t('settings.saveSettings')}</span>
          </button>
        </div>
      </form>

      {/* Push Notifications & PWA */}
      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Bell className="h-4 w-4 text-cyan-300" />
              <span>{t('settings.pushTitle')}</span>
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              {t('settings.browserPerm')}{' '}
              <span className="font-mono text-slate-200 capitalize">{browserPerm}</span> ·{' '}
              {pushConfigured ? (
                <span className="font-mono text-emerald-300">{t('settings.pushConfiguredLabel')}</span>
              ) : (
                <span className="font-mono text-amber-300">{t('settings.pushNotConfiguredLabel')}</span>
              )}
              {pushConfigured && pushSubCount > 0
                ? ` · ${t('settings.pushSubCount', { count: pushSubCount })}`
                : ''}
              {!pushConfigured ? ` ${t('settings.pushInAppActive')}` : ''}
            </p>
          </div>
          <PWAInstallButton compact />
        </div>

        <div className="flex flex-wrap gap-3">
          <button
            type="button"
            onClick={() => void handleRequestNotifications()}
            className="rounded-xl bg-white/[0.08] border border-white/[0.1] px-4 py-2 text-xs font-medium text-white hover:bg-white/[0.14]"
          >
            {t('settings.enableBrowserNotif')}
          </button>
          <button
            type="button"
            onClick={() => void handleSendTestPush()}
            disabled={sendingPush || !pushConfigured}
            title={!pushConfigured ? t('notifications.pushNotConfigured') : t('settings.sendTestPush')}
            className="rounded-xl border border-violet-400/35 bg-violet-500/15 px-4 py-2 text-xs font-medium text-violet-200 hover:bg-violet-500/25 disabled:opacity-50"
          >
            {sendingPush ? t('settings.sending') : t('settings.sendTestPush')}
          </button>
          <button
            type="button"
            onClick={() => void handleTestInApp()}
            className="rounded-xl border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-400/20"
          >
            {t('settings.sendTestAlert')}
          </button>
        </div>

        {pushMsg && <p className="text-xs text-cyan-200">{pushMsg}</p>}
      </section>

      {/* Performance (Reduce Effects) & Offline Sync Queue */}
      <section className="glass-panel rounded-2xl p-6 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-violet-300" />
              <span>{t('settings.reduceEffects')}</span>
            </h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              {t('settings.reduceEffectsDesc')}
            </p>
          </div>
          <label className="relative inline-flex items-center min-h-[44px] cursor-pointer shrink-0">
            <input
              type="checkbox"
              checked={reduceEffects}
              onChange={(e) => setReduceEffects(e.target.checked)}
              aria-label={t('settings.reduceEffects')}
              className="sr-only peer"
            />
            <span className="h-7 w-12 rounded-full bg-white/[0.12] peer-checked:bg-cyan-500 transition-colors flex items-center px-1">
              <span
                className={`h-5 w-5 rounded-full bg-white shadow transition-transform ${
                  reduceEffects ? 'translate-x-5 rtl:-translate-x-5' : ''
                }`}
              />
            </span>
          </label>
        </div>

        <div className="pt-4 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <CloudOff className="h-4 w-4 text-cyan-300" />
              <span>{t('settings.offlineQueueTitle')}</span>
            </h3>
            <p className="text-xs text-slate-400">
              {offlineCount > 0
                ? t('settings.offlineQueueCount', { count: offlineCount })
                : t('settings.offlineQueueEmpty')}
            </p>
          </div>
          <button
            type="button"
            disabled={syncingQueue || offlineCount === 0}
            onClick={() => void handleManualSync()}
            className="min-h-[44px] inline-flex items-center gap-2 rounded-xl border border-cyan-400/35 bg-cyan-400/10 px-4 py-2 text-xs font-semibold text-cyan-200 hover:bg-cyan-400/20 disabled:opacity-45 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingQueue ? 'animate-spin' : ''}`} />
            <span>{t('settings.syncNow')}</span>
          </button>
        </div>
      </section>

      {/* Persistent Job Scheduler Status */}
      {schedulerStatus && (
        <section className="glass-panel rounded-2xl p-6 space-y-3">
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <Clock className="h-4 w-4 text-violet-400" />
            <span>{t('settings.schedulerTitle')}</span>
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3">
              <p className="text-slate-400">{t('settings.schedulerStatus')}</p>
              <p className="mt-1 font-mono font-semibold text-cyan-300">
                {schedulerStatus.running ? t('settings.schedulerActive') : t('settings.schedulerIdle')}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3">
              <p className="text-slate-400">{t('settings.schedulerPending')}</p>
              <p className="mt-1 font-mono font-semibold text-white">
                {formatDigits(String(schedulerStatus.pending ?? 0))}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3">
              <p className="text-slate-400">{t('settings.schedulerCompleted')}</p>
              <p className="mt-1 font-mono font-semibold text-emerald-300">
                {formatDigits(String(schedulerStatus.completed ?? 0))}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3">
              <p className="text-slate-400">{t('settings.schedulerFailed')}</p>
              <p className="mt-1 font-mono font-semibold text-rose-300">
                {formatDigits(String(schedulerStatus.failed ?? 0))}
              </p>
            </div>
          </div>
          {schedulerStatus.lastTickAt && (
            <p className="text-[11px] font-mono text-slate-500">
              {t('settings.schedulerLastTick', { time: formatDate(schedulerStatus.lastTickAt) })}
            </p>
          )}
        </section>
      )}

      {/* Security: Password Change, Active Sessions, Export & Delete Account */}
      <section className="glass-panel rounded-2xl p-6 space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <Shield className="h-4 w-4 text-cyan-300" />
            <span>{t('settings.securityTitle')}</span>
          </h2>
          <button
            type="button"
            onClick={() => void handleExportData()}
            className="inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>{t('settings.exportData')}</span>
          </button>
        </div>

        {securityMsg && <p className="text-xs text-cyan-300">{securityMsg}</p>}
        {securityErr && <p className="text-xs text-rose-300">{securityErr}</p>}

        {/* Change Password */}
        <form onSubmit={handleChangePassword} className="space-y-3 pt-2 border-t border-white/[0.06]">
          <h3 className="text-sm font-medium text-slate-200 flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 text-slate-400" />
            <span>{t('settings.changePassword')}</span>
          </h3>
          <div className="grid sm:grid-cols-3 gap-3">
            <input
              type="password"
              required
              value={currentPassword}
              onChange={(e) => setCurrentPassword(e.target.value)}
              placeholder={t('settings.currentPassword')}
              className="rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-xs text-white"
            />
            <input
              type="password"
              required
              minLength={8}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder={t('settings.newPassword')}
              className="rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-xs text-white"
            />
            <button
              type="submit"
              className="rounded-xl border border-cyan-400/30 bg-cyan-400/10 px-4 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-400/20"
            >
              {t('settings.updatePassword')}
            </button>
          </div>
        </form>

        {/* Active Sessions */}
        <div className="space-y-2.5 pt-3 border-t border-white/[0.06]">
          <h3 className="text-sm font-medium text-slate-200">
            {t('settings.activeSessions', { count: sessions.length })}
          </h3>
          <div className="divide-y divide-white/[0.06]">
            {sessions.map((s) => (
              <div key={s.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <p className="text-slate-100 truncate">
                    {s.device_label}{' '}
                    {s.isCurrent && <span className="text-cyan-300">{t('settings.currentSession')}</span>}
                  </p>
                  <p className="font-mono text-[11px] text-slate-500">
                    {t('settings.sessionMeta', {
                      id: s.id,
                      created: formatDate(s.created_at.slice(0, 10)),
                      expires: formatDate(s.expires_at.slice(0, 10)),
                    })}
                  </p>
                </div>
                {!s.isCurrent && (
                  <button
                    type="button"
                    onClick={() => void handleRevokeSession(s.id)}
                    className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-200 hover:bg-rose-500/20 shrink-0"
                  >
                    {t('settings.revoke')}
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>

        {/* Delete Account */}
        <div className="space-y-3 pt-3 border-t border-rose-500/20">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-medium text-rose-300">{t('settings.deleteAccount')}</h3>
              <p className="text-xs text-slate-400">{t('settings.deleteAccountWarn')}</p>
            </div>
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3.5 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/20"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>{t('settings.deleteAccount')}</span>
            </button>
          </div>
          {confirmDeleteOpen && (
            <form onSubmit={handleDeleteAccount} className="flex flex-wrap gap-2.5 pt-1">
              <input
                type="password"
                required
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder={t('settings.confirmPasswordPlaceholder')}
                className="flex-1 min-w-[220px] rounded-xl bg-white/[0.04] border border-rose-500/30 px-3 py-2 text-xs text-white"
              />
              <button
                type="submit"
                className="rounded-xl bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-500"
              >
                {t('settings.confirmDelete')}
              </button>
            </form>
          )}
        </div>
      </section>

      <section className="glass-panel rounded-2xl p-6 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-white">{t('settings.sessionSection')}</h2>
          <p className="text-xs text-slate-400">{t('settings.sessionSignOutDesc')}</p>
        </div>
        <button
          type="button"
          onClick={async () => {
            await logout();
            navigate('/auth');
          }}
          className="inline-flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-medium text-rose-200 hover:bg-rose-500/20"
        >
          <LogOut className="h-4 w-4 rtl-flip" />
          <span>{t('settings.signOut')}</span>
        </button>
      </section>
    </div>
  );
}
