import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  LayoutDashboard,
  CheckSquare,
  CalendarClock,
  Timer,
  Target,
  FolderKanban,
  FileText,
  FolderOpen,
  BarChart3,
  Trophy,
  Sparkles,
  Settings,
  Bell,
  X,
  LogOut,
  Flame,
  TrendingUp,
  MoreHorizontal,
  Sun,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTimer } from '../context/TimerContext';
import { apiFetch } from '../lib/api';
import { syncOfflineTasks } from '../lib/offlineQueue';
import { LanguageToggle } from './LanguageToggle';
import { MiniTimerBar } from './MiniTimerBar';
import { OfflineIndicator, PWAInstallButton } from './PWAWidgets';
import { QuickAddSheet } from './QuickAddSheet';
import type { NotificationItem } from '../types';

const NAV_ITEMS = [
  { to: '/', labelKey: 'nav.today', icon: LayoutDashboard, end: true },
  { to: '/tasks', labelKey: 'nav.tasks', icon: CheckSquare },
  { to: '/schedule', labelKey: 'nav.schedule', icon: CalendarClock },
  { to: '/focus', labelKey: 'nav.focus', icon: Timer },
  { to: '/insights', labelKey: 'nav.insights', icon: TrendingUp },
  { to: '/goals', labelKey: 'nav.goals', icon: Target },
  { to: '/projects', labelKey: 'nav.projects', icon: FolderKanban },
  { to: '/reports', labelKey: 'nav.reports', icon: FileText },
  { to: '/files', labelKey: 'nav.files', icon: FolderOpen },
  { to: '/analytics', labelKey: 'nav.analytics', icon: BarChart3 },
  { to: '/achievements', labelKey: 'nav.achievements', icon: Trophy },
  { to: '/assistant', labelKey: 'nav.assistant', icon: Sparkles },
  { to: '/settings', labelKey: 'nav.settings', icon: Settings },
];

// Bottom nav strictly 4 primary routes + More drawer trigger (5 items total)
const MOBILE_PRIMARY_TABS = [
  { to: '/', labelKey: 'nav.today', icon: Sun, end: true },
  { to: '/tasks', labelKey: 'nav.tasks', icon: CheckSquare },
  { to: '/focus', labelKey: 'nav.focus', icon: Timer },
  { to: '/insights', labelKey: 'nav.insights', icon: TrendingUp },
];

const MORE_DRAWER_ITEMS = [
  { to: '/goals', labelKey: 'nav.goals', icon: Target },
  { to: '/projects', labelKey: 'nav.projects', icon: FolderKanban },
  { to: '/schedule', labelKey: 'nav.schedule', icon: CalendarClock },
  { to: '/reports', labelKey: 'nav.reports', icon: FileText },
  { to: '/files', labelKey: 'nav.files', icon: FolderOpen },
  { to: '/analytics', labelKey: 'nav.analytics', icon: BarChart3 },
  { to: '/achievements', labelKey: 'nav.achievements', icon: Trophy },
  { to: '/assistant', labelKey: 'nav.assistant', icon: Sparkles },
  { to: '/settings', labelKey: 'nav.settings', icon: Settings },
];

const DEFAULT_AVATAR = '/src/assets/images/devflow_avatar_default_1797635144379.jpg';

export function AppShell() {
  const { user, levelInfo, logout } = useAuth();
  const { t, formatNumber, formatDuration } = useI18n();
  const { active, isPaused, elapsedSeconds, remainingSeconds, lastAwardBanner, clearAwardBanner } = useTimer();
  const location = useLocation();
  const navigate = useNavigate();

  const [moreOpen, setMoreOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  const unreadCount = notifications.filter((n) => !n.read_at).length;

  const loadNotifications = async () => {
    try {
      const data = await apiFetch<{ notifications: NotificationItem[] }>('/api/notifications');
      setNotifications(data.notifications);
    } catch {
      // ignore transient or offline error
    }
  };

  useEffect(() => {
    void loadNotifications();
  }, [location.pathname]);

  // Flush queued offline tasks automatically on boot and reconnect
  useEffect(() => {
    void syncOfflineTasks();
    const onOnline = () => {
      void syncOfflineTasks();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  useEffect(() => {
    if (!lastAwardBanner) return;
    const timer = window.setTimeout(clearAwardBanner, 4500);
    return () => window.clearTimeout(timer);
  }, [lastAwardBanner, clearAwardBanner]);

  const handleMarkAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    setNotifications((prev) => prev.map((n) => ({ ...n, read_at: n.read_at || new Date().toISOString() })));
  };

  const handleLogout = async () => {
    await logout();
    navigate('/auth');
  };

  const matchedNav = NAV_ITEMS.find((item) => (item.end ? location.pathname === item.to : location.pathname.startsWith(item.to)));
  const pageTitle = matchedNav ? t(matchedNav.labelKey) : t('app.name');
  const isMoreRouteActive = MORE_DRAWER_ITEMS.some((item) => location.pathname.startsWith(item.to));
  const timerReadout = active
    ? formatDuration(remainingSeconds !== null ? remainingSeconds : elapsedSeconds)
    : null;

  return (
    <div className="devflow-ambient min-h-screen text-slate-900 dark:text-slate-100 flex overflow-x-clip">
      {/* Desktop / Tablet Sidebar (>= 768px) */}
      <aside className="hidden md:flex md:flex-col md:w-56 lg:w-64 md:shrink-0 md:sticky md:top-0 md:h-screen border-e border-slate-200 dark:border-white/[0.07] bg-white/90 dark:bg-[#070C19]/85 backdrop-blur-xl">
        <div className="px-5 py-5 flex items-center gap-3 border-b border-slate-200 dark:border-white/[0.06]">
          <img
            src="/icon.svg"
            alt={t('app.name')}
            className="h-8 w-8 rounded-lg shrink-0"
            referrerPolicy="no-referrer"
          />
          <span className="text-[17px] font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0">
            {t('app.name')}
          </span>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-0.5" aria-label={t('common.primaryNav')}>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `focus-ring flex items-center gap-3 px-3 py-2.5 rounded-lg text-[13.5px] font-medium transition-colors whitespace-nowrap min-h-[40px] ${
                    isActive
                      ? 'bg-gradient-to-r from-violet-500/15 via-blue-500/10 to-cyan-400/10 text-violet-700 dark:text-white border border-violet-500/20 dark:border-white/[0.09]'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.04] border border-transparent'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span className="truncate">{t(item.labelKey)}</span>
              </NavLink>
            );
          })}
        </nav>

        {/* Compact XP Profile Footer */}
        <div className="p-4 border-t border-slate-200 dark:border-white/[0.06] space-y-3">
          {user && levelInfo && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                <span className="font-semibold text-slate-900 dark:text-white">
                  {t('common.level')} {formatNumber(levelInfo.level)}
                </span>
                <span className="font-mono tabular-nums text-cyan-700 dark:text-cyan-300">
                  {formatNumber(user.xp)} {t('app.xp')}
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-violet-500 via-blue-500 to-cyan-400 transition-all duration-300"
                  style={{ width: `${levelInfo.progressPercent}%` }}
                />
              </div>
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                <span className="inline-flex items-center gap-1 tabular-nums">
                  <Flame className="h-3.5 w-3.5 text-amber-500 dark:text-amber-400" />
                  {t('common.streakDays', { days: user.streak_days })}
                </span>
                <span className="font-mono tabular-nums">
                  {formatNumber(levelInfo.currentLevelXp)}/{formatNumber(levelInfo.nextLevelXp)}
                </span>
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-2 pt-1">
            <PWAInstallButton compact />
            <button
              type="button"
              onClick={handleLogout}
              className="focus-ring inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors whitespace-nowrap cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5 rtl-flip" />
              <span>{t('nav.signOut')}</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile "More" Bottom Sheet / Drawer (< 768px) */}
      {moreOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex items-end">
          <div className="fixed inset-0 bg-black/70 backdrop-blur-sm" onClick={() => setMoreOpen(false)} />
          <div className="relative z-10 w-full rounded-t-3xl bg-white dark:bg-[#080E1E] border-t border-slate-200 dark:border-white/10 p-5 pb-safe max-h-[85vh] overflow-y-auto animate-sheet-up">
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />
            <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-white/[0.07]">
              <div className="flex items-center gap-2.5">
                <img src="/icon.svg" alt={t('app.name')} className="h-7 w-7 rounded-lg" referrerPolicy="no-referrer" />
                <span className="text-[15px] font-bold text-slate-900 dark:text-white">{t('nav.moreTitle')}</span>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                aria-label={t('common.closeMenu')}
                className="h-11 w-11 -me-2 rounded-xl flex items-center justify-center text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 py-4">
              {MORE_DRAWER_ITEMS.map((item) => {
                const Icon = item.icon;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to}
                    onClick={() => setMoreOpen(false)}
                    className={({ isActive }) =>
                      `min-h-[76px] rounded-2xl p-2.5 flex flex-col items-center justify-center gap-1.5 text-center border transition-colors ${
                        isActive
                          ? 'border-cyan-400/40 bg-cyan-400/15 text-cyan-200'
                          : 'border-slate-200 dark:border-white/[0.07] bg-slate-50 dark:bg-white/[0.03] text-slate-700 dark:text-slate-200 hover:bg-white/[0.07]'
                      }`
                    }
                  >
                    <Icon className="h-5 w-5 shrink-0" />
                    <span className="text-[13px] font-medium leading-tight">{t(item.labelKey)}</span>
                  </NavLink>
                );
              })}
            </div>

            <div className="pt-3 border-t border-slate-200 dark:border-white/[0.07] space-y-3">
              <div className="flex items-center justify-between min-h-[44px]">
                <span className="text-sm text-slate-500 dark:text-slate-300">{t('settings.language')}</span>
                <LanguageToggle compact />
              </div>
              <div className="flex flex-wrap gap-2">
                <PWAInstallButton />
                <button
                  type="button"
                  onClick={handleLogout}
                  className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-slate-100 dark:bg-white/[0.06] px-4 text-sm font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-white/[0.1] cursor-pointer"
                >
                  <LogOut className="h-4 w-4 rtl-flip" />
                  <span>{t('nav.signOut')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar with Safe Area Top Inset */}
        <header className="sticky top-0 z-30 pt-safe border-b border-slate-200 dark:border-white/[0.07] bg-white/85 dark:bg-[#060A14]/85 backdrop-blur-xl">
          <div className="h-14 md:h-16 px-4 sm:px-6 lg:px-8 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <img
                src="/icon.svg"
                alt={t('app.name')}
                className="md:hidden h-7 w-7 rounded-lg shrink-0"
                referrerPolicy="no-referrer"
              />
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="hidden sm:inline text-slate-400 dark:text-slate-500 whitespace-nowrap">{t('app.name')}</span>
                <span className="hidden sm:inline text-slate-300 dark:text-slate-600">/</span>
                <span className="text-[15px] md:text-sm font-semibold text-slate-900 dark:text-white truncate">{pageTitle}</span>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
              {/* Desktop timer chip (on mobile we use the persistent MiniTimerBar above Bottom Nav) */}
              {active && timerReadout && (
                <button
                  type="button"
                  onClick={() => navigate('/focus')}
                  className={`hidden md:inline-flex focus-ring items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isPaused
                      ? 'border-amber-400/50 bg-amber-500/10 text-amber-700 dark:text-amber-200'
                      : 'border-cyan-500/40 bg-cyan-500/10 text-cyan-700 dark:text-cyan-200 hover:bg-cyan-500/20'
                  }`}
                >
                  <Timer className="h-3.5 w-3.5" />
                  <span className="font-mono tabular-nums" dir="ltr">{timerReadout}</span>
                </button>
              )}

              <LanguageToggle compact className="bg-slate-100 dark:bg-white/[0.04] border-slate-200 dark:border-white/10" />

              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((v) => !v)}
                  aria-label={t('notifications.title')}
                  className="focus-ring relative h-11 w-11 md:h-9 md:w-9 rounded-xl flex items-center justify-center text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-white/[0.06] transition-colors cursor-pointer"
                >
                  <Bell className="h-[19px] w-[19px]" />
                  {unreadCount > 0 && (
                    <span className="absolute end-2 top-2 md:end-1.5 md:top-1.5 h-2 w-2 rounded-full bg-cyan-500" />
                  )}
                </button>

                {notifOpen && (
                  <div className="absolute end-0 mt-2 w-80 max-w-[90vw] rounded-2xl surface-solid shadow-2xl overflow-hidden z-40">
                    <div className="flex items-center justify-between px-4 py-3 border-b border-slate-200 dark:border-white/[0.07]">
                      <span className="text-sm font-semibold text-slate-900 dark:text-white">
                        {t('notifications.title')}
                      </span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={() => void handleMarkAllRead()}
                          className="text-xs text-cyan-600 dark:text-cyan-300 hover:underline cursor-pointer min-h-[36px]"
                        >
                          {t('notifications.markAllRead')}
                        </button>
                      )}
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-slate-200 dark:divide-white/[0.06]">
                      {notifications.length === 0 ? (
                        <p className="px-4 py-6 text-center text-xs text-slate-500 dark:text-slate-400">
                          {t('notifications.empty')}
                        </p>
                      ) : (
                        notifications.slice(0, 12).map((n) => (
                          <div key={n.id} className={`px-4 py-3 ${n.read_at ? 'opacity-65' : 'bg-slate-50 dark:bg-white/[0.02]'}`}>
                            <p className="text-xs font-semibold text-slate-900 dark:text-white">{n.title}</p>
                            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{n.body}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => navigate('/settings')}
                className="focus-ring flex items-center gap-2.5 rounded-xl min-h-[44px] min-w-[44px] md:min-h-[36px] md:min-w-[36px] justify-center p-1 md:pe-2 hover:bg-slate-100 dark:hover:bg-white/[0.05] transition-colors shrink-0 cursor-pointer"
                aria-label={t('common.profileSettings')}
              >
                <img
                  src={user?.avatar_url || DEFAULT_AVATAR}
                  alt={user?.name || t('nav.settings')}
                  className="h-8 w-8 rounded-lg object-cover border border-slate-200 dark:border-white/10"
                  referrerPolicy="no-referrer"
                />
                <span className="hidden lg:inline text-xs font-medium text-slate-700 dark:text-slate-200 max-w-[120px] truncate">
                  {user?.name}
                </span>
              </button>
            </div>
          </div>
        </header>

        {/* Award Toast */}
        {lastAwardBanner && (
          <div className="fixed end-4 top-20 z-40 rounded-xl border border-cyan-400/35 bg-[#0A162B]/95 px-4 py-2.5 text-sm font-medium text-cyan-100 shadow-2xl">
            {lastAwardBanner}
          </div>
        )}

        {/* Active Page Content */}
        <main className="flex-1 w-full max-w-[1380px] mx-auto px-4 sm:px-6 lg:px-8 py-4 md:py-6 mobile-main-pad">
          <Outlet />
        </main>
      </div>

      {/* Persistent Mobile Mini Timer (above Bottom Nav when active & not on /focus) */}
      <MiniTimerBar />

      {/* Mobile 5-item Bottom Navigation (< 768px) with Safe Area bottom padding */}
      <nav
        aria-label={t('common.mobileNav')}
        className="md:hidden fixed bottom-0 inset-x-0 z-30 pb-safe border-t border-slate-200 dark:border-white/[0.08] bg-white/95 dark:bg-[#070C19]/95 backdrop-blur-xl"
      >
        <div className="h-16 px-1 grid grid-cols-5 items-center">
          {MOBILE_PRIMARY_TABS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `min-h-[48px] min-w-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium transition-colors ${
                    isActive ? 'text-cyan-600 dark:text-cyan-300' : 'text-slate-500 dark:text-slate-400'
                  }`
                }
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span className="truncate max-w-[66px]">{t(item.labelKey)}</span>
              </NavLink>
            );
          })}
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-label={t('nav.more')}
            className={`min-h-[48px] min-w-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl text-[11px] font-medium transition-colors cursor-pointer ${
              moreOpen || isMoreRouteActive
                ? 'text-cyan-600 dark:text-cyan-300'
                : 'text-slate-500 dark:text-slate-400'
            }`}
          >
            <MoreHorizontal className="h-5 w-5 shrink-0" />
            <span className="truncate max-w-[66px]">{t('nav.more')}</span>
          </button>
        </div>
      </nav>

      {/* Global Quick Add FAB & Bottom Sheet */}
      <QuickAddSheet />

      <OfflineIndicator />
    </div>
  );
}
