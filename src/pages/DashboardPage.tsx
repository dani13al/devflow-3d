import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { ArrowRight, BarChart3, Play, Plus, Timer, Target, FolderKanban, CalendarClock, FileText, WifiOff } from 'lucide-react';
import { apiFetch } from '../lib/api';
import {
  cacheTasksSnapshot,
  cacheTodaySnapshot,
  getCachedTasksSnapshot,
  getCachedTodaySnapshot,
} from '../lib/offlineQueue';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTimer } from '../context/TimerContext';
import { FocusCore3D } from '../components/FocusCore3D';
import { HeatmapGrid } from '../components/HeatmapGrid';
import { ProgressRing } from '../components/ProgressRing';
import { SwipeTaskCard } from '../components/SwipeTaskCard';
import type { DashboardPayload, Task, User } from '../types';

export function DashboardPage() {
  const navigate = useNavigate();
  const { updateLocalUser } = useAuth();
  const { t, formatDate, formatDateShort, formatTime, formatNumber, formatDuration, formatMinutes, translateError } = useI18n();
  const { active, elapsedSeconds, remainingSeconds, progressPercent, startTimer } = useTimer();
  const [data, setData] = useState<DashboardPayload | null>(null);
  const [todayTasks, setTodayTasks] = useState<Task[]>([]);
  const [usingCache, setUsingCache] = useState(false);
  const [mobileToast, setMobileToast] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const id = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  const flashMobileToast = useCallback((msg: string) => {
    setMobileToast(msg);
    window.setTimeout(() => {
      setMobileToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  }, []);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [res, tasksRes] = await Promise.all([
        apiFetch<DashboardPayload>('/api/dashboard'),
        apiFetch<{ tasks: Task[] }>('/api/tasks'),
      ]);
      setData(res);
      setTodayTasks(tasksRes.tasks);
      setUsingCache(false);
      cacheTodaySnapshot(res);
      cacheTasksSnapshot(tasksRes.tasks);
    } catch (err) {
      const cached = getCachedTodaySnapshot();
      const cachedTasks = getCachedTasksSnapshot();
      if (cached) {
        setData(cached);
        setTodayTasks(cachedTasks);
        setUsingCache(true);
        setError(null);
      } else {
        setError(translateError(err));
      }
    } finally {
      setLoading(false);
    }
  }, [translateError]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    const onRefresh = () => void load();
    window.addEventListener('devflow:tasks-changed', onRefresh);
    return () => window.removeEventListener('devflow:tasks-changed', onRefresh);
  }, [load]);

  const handleStartTask = async (task: Task) => {
    await startTimer({
      task_id: task.id,
      project_id: task.project_id,
      mode: 'deep_work',
      target_seconds: Math.max(15, Math.min(90, task.estimated_minutes || 50)) * 60,
    });
    navigate('/focus');
  };

  const handleCompleteTask = async (task: Task) => {
    // Optimistic update for snappy swipe feedback
    setTodayTasks((prev) => prev.map((tk) => (tk.id === task.id ? { ...tk, status: 'done' } : tk)));
    try {
      const res = await apiFetch<{ task: Task; user?: User }>(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'done' }),
      });
      if (res.user) updateLocalUser(res.user);
      flashMobileToast(t('today.completedToast', { title: task.title }));
      window.dispatchEvent(new CustomEvent('devflow:tasks-changed'));
    } catch (err) {
      flashMobileToast(translateError(err));
      void load();
    }
  };

  const handleMoveTomorrow = async (task: Task) => {
    try {
      await apiFetch(`/api/tasks/${task.id}/move-tomorrow`, { method: 'POST' });
      flashMobileToast(t('today.movedTomorrow', { title: task.title }));
      window.dispatchEvent(new CustomEvent('devflow:tasks-changed'));
    } catch (err) {
      flashMobileToast(translateError(err));
    }
  };

  if (loading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-44 md:h-64 rounded-2xl bg-white/[0.04]" />
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 md:h-28 rounded-2xl bg-white/[0.04]" />
          ))}
        </div>
      </div>
    );
  }

  if (error || !data) {
    return (
      <div className="glass-panel rounded-2xl p-8 text-center space-y-3">
        <p className="text-sm text-rose-300">{error || t('dashboard.loadError')}</p>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-[44px] rounded-lg bg-white/10 px-4 py-2 text-sm font-medium text-white hover:bg-white/15 cursor-pointer"
        >
          {t('common.retry')}
        </button>
      </div>
    );
  }

  const dailyGoalMin = data.user.daily_focus_goal_min || 180;
  const dailyPct = Math.min(100, Math.round((data.metrics.todayFocusMinutes / dailyGoalMin) * 100));
  const completionPct =
    data.metrics.totalTasks > 0
      ? Math.round((data.metrics.completedTasks / data.metrics.totalTasks) * 100)
      : 0;

  const localizedWeekly = data.weeklySeries.map((pt) => ({
    ...pt,
    displayLabel: pt.date ? formatDateShort(pt.date) : pt.label,
  }));

  const firstName = data.user.name.split(' ')[0];

  // Mobile Today view strictly scopes to today's tasks (due today or scheduled today)
  const todayIso = now.toISOString().slice(0, 10);
  const todaysList = todayTasks.filter((tk) => {
    const due = tk.due_date?.slice(0, 10);
    const sched = tk.scheduled_start?.slice(0, 10);
    return due === todayIso || sched === todayIso || (tk.status === 'in_progress' && !due);
  });
  const sortedTodaysList = [...todaysList].sort((a, b) => {
    if (a.status === 'done' && b.status !== 'done') return 1;
    if (a.status !== 'done' && b.status === 'done') return -1;
    if (a.status === 'in_progress' && b.status !== 'in_progress') return -1;
    if (b.status === 'in_progress' && a.status !== 'in_progress') return 1;
    const rank: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
    return (rank[a.priority] ?? 2) - (rank[b.priority] ?? 2);
  });
  const openTodayTasks = sortedTodaysList.filter((tk) => tk.status !== 'done');
  const todayDoneCount = sortedTodaysList.filter((tk) => tk.status === 'done').length;
  const todayProgressPct =
    sortedTodaysList.length > 0 ? Math.round((todayDoneCount / sortedTodaysList.length) * 100) : dailyPct;

  const activeLinkedTask = active?.task_id
    ? todayTasks.find((tk) => tk.id === active.task_id) || null
    : null;
  const currentMobileTask = activeLinkedTask || openTodayTasks[0] || data.upcomingTasks[0] || null;
  const nextMobileTask =
    openTodayTasks.find((tk) => tk.id !== currentMobileTask?.id) ||
    data.upcomingTasks.find((tk) => tk.id !== currentMobileTask?.id) ||
    null;

  return (
    <>
      {/* ══════ Mobile-Only Today View (< 768px) ══════ */}
      <div className="md:hidden space-y-4">
        {usingCache && (
          <div className="flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
            <WifiOff className="h-4 w-4 shrink-0" />
            <span>{t('today.cachedBadge')}</span>
          </div>
        )}

        {mobileToast && (
          <div
            role="status"
            className="rounded-xl border border-cyan-400/30 bg-cyan-500/15 px-3.5 py-2.5 text-sm font-medium text-cyan-100"
          >
            {mobileToast}
          </div>
        )}

        {/* Header + Progress Ring */}
        <section className="surface-solid rounded-2xl p-4 flex items-center justify-between gap-4">
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-medium text-cyan-300 tabular-nums">{formatDate(now)}</p>
            <h1 className="text-xl font-bold text-white truncate">{t('today.greeting')}</h1>
            <p className="text-[14px] text-slate-300 tabular-nums">
              {t('today.progressLabel', { done: formatNumber(todayDoneCount), total: formatNumber(sortedTodaysList.length) })}
            </p>
            <p className="text-xs text-slate-400 tabular-nums">
              {formatMinutes(data.metrics.todayFocusMinutes)} / {formatMinutes(dailyGoalMin)}
            </p>
          </div>
          <ProgressRing
            percent={todayProgressPct}
            size={84}
            strokeWidth={7}
            label={`${formatNumber(todayProgressPct)}%`}
          />
        </section>

        {/* Current Task Card */}
        {(active || currentMobileTask) && (
          <section className="rounded-2xl border border-cyan-400/30 bg-gradient-to-br from-violet-600/20 via-blue-600/15 to-cyan-500/15 p-4 space-y-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-cyan-300">
              {t('today.currentTask')}
            </p>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 space-y-1">
                <h2 className="text-[16px] font-bold text-white leading-snug">
                  {active?.task_title || currentMobileTask?.title || t('focus.openSession')}
                </h2>
                <p className="text-[14px] text-slate-300 tabular-nums">
                  {active
                    ? formatDuration(remainingSeconds !== null ? remainingSeconds : elapsedSeconds)
                    : currentMobileTask
                      ? `${currentMobileTask.project_name || t('app.general')} · ${formatMinutes(currentMobileTask.estimated_minutes)}`
                      : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() =>
                  active ? navigate('/focus') : currentMobileTask ? void handleStartTask(currentMobileTask) : navigate('/focus')
                }
                className="focus-ring accent-btn min-h-[44px] px-4 rounded-xl inline-flex items-center gap-1.5 text-[14px] font-semibold text-white shrink-0 cursor-pointer"
              >
                {active ? <Timer className="h-4 w-4" /> : <Play className="h-4 w-4 rtl-flip" />}
                <span>{active ? t('today.openBtn') : t('today.startBtn')}</span>
              </button>
            </div>
          </section>
        )}

        {/* Next Task Card */}
        {nextMobileTask && (
          <section className="glass-panel rounded-2xl p-4 flex items-center justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <p className="text-xs font-medium text-slate-400">{t('today.nextTask')}</p>
              <p className="text-[15px] font-semibold text-white truncate">{nextMobileTask.title}</p>
              <p className="text-[13px] text-slate-400 tabular-nums">
                {nextMobileTask.project_name || t('app.general')} · {formatMinutes(nextMobileTask.estimated_minutes)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleStartTask(nextMobileTask)}
              aria-label={t('dashboard.startFocusAria', { title: nextMobileTask.title })}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/[0.08] border border-white/[0.12] flex items-center justify-center text-cyan-300 shrink-0 cursor-pointer"
            >
              <Play className="h-4 w-4 rtl-flip" />
            </button>
          </section>
        )}

        {/* Today's Swipeable Task List */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2 px-0.5">
            <h2 className="text-[15px] font-semibold text-white">{t('today.listTitle')}</h2>
            <button
              type="button"
              onClick={() => navigate('/tasks')}
              className="min-h-[44px] inline-flex items-center text-[13px] font-medium text-cyan-300 cursor-pointer"
            >
              {t('common.viewAll')}
            </button>
          </div>

          {sortedTodaysList.length > 0 && (
            <p className="text-xs text-slate-400 px-0.5">{t('today.swipeHint')}</p>
          )}

          {sortedTodaysList.length === 0 ? (
            <div className="glass-panel rounded-2xl p-6 text-center space-y-2">
              <p className="text-[14px] text-slate-300">{t('today.emptyToday')}</p>
              <p className="text-[13px] text-slate-400">{t('today.emptyHint')}</p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {sortedTodaysList.map((task) => (
                <SwipeTaskCard
                  key={task.id}
                  task={task}
                  onComplete={(tk) => void handleCompleteTask(tk)}
                  onMoveTomorrow={(tk) => void handleMoveTomorrow(tk)}
                  onStart={(tk) => void handleStartTask(tk)}
                />
              ))}
            </div>
          )}
        </section>

        {/* Compact Insights Summary Card */}
        <button
          type="button"
          onClick={() => navigate('/insights')}
          className="w-full glass-panel rounded-2xl p-4 flex items-center justify-between gap-3 text-start cursor-pointer hover:border-cyan-400/35 transition-colors"
        >
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-11 w-11 rounded-xl bg-violet-500/20 border border-violet-400/30 flex items-center justify-center text-violet-300 shrink-0">
              <BarChart3 className="h-5 w-5" />
            </div>
            <div className="min-w-0">
              <p className="text-[14px] font-semibold text-white">{t('today.insightsSummary')}</p>
              <p className="text-[13px] text-slate-400 tabular-nums">
                {formatNumber(dailyPct)}% · {t('common.streakDays', { days: data.user.streak_days })}
              </p>
            </div>
          </div>
          <span className="inline-flex items-center gap-1 text-[13px] font-semibold text-cyan-300 shrink-0">
            <span>{t('today.viewInsights')}</span>
            <ArrowRight className="h-4 w-4 rtl-flip" />
          </span>
        </button>
      </div>

      {/* ══════ Desktop Dashboard (>= 768px) ══════ */}
      <div className="hidden md:block space-y-6">
        {usingCache && (
          <div className="inline-flex items-center gap-2 rounded-xl border border-amber-400/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
            <WifiOff className="h-4 w-4" />
            <span>{t('today.cachedBadge')}</span>
          </div>
        )}
        {/* Hero Focus Stage (solid surface behind WebGL canvas — no backdrop-filter over 3D) */}
        <section className="surface-solid rounded-2xl p-6 sm:p-8 grid lg:grid-cols-12 gap-6 items-center overflow-hidden">
        <div className="lg:col-span-7 space-y-5">
          <div className="space-y-2">
            <p className="text-xs font-medium text-cyan-300 tabular-nums">
              {formatDate(now)} · {formatTime(now)} · {t('common.level')} {formatNumber(data.levelInfo.level)} · {formatNumber(data.user.xp)} {t('app.xp')}
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold text-white leading-tight">
              {t('dashboard.welcomeBack', { name: firstName })}
            </h1>
            <p className="text-sm sm:text-[15px] text-slate-400 max-w-xl leading-relaxed">
              {active
                ? active.task_title
                  ? t('dashboard.activeSessionDesc', { mode: t(`modes.${active.mode}`), task: active.task_title })
                  : t('dashboard.activeSessionOpen', { mode: t(`modes.${active.mode}`) })
                : t('dashboard.dailyProgressDesc', {
                    logged: formatMinutes(data.metrics.todayFocusMinutes),
                    goal: formatMinutes(dailyGoalMin),
                  })}
            </p>
          </div>

          <div className="space-y-2 max-w-md">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>{t('dashboard.dailyTarget')}</span>
              <span className="font-mono tabular-nums text-slate-200">{formatNumber(dailyPct)}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-violet-500 via-blue-500 to-cyan-400 transition-all duration-300"
                style={{ width: `${dailyPct}%` }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={() => navigate('/focus')}
              className="focus-ring accent-btn inline-flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white whitespace-nowrap cursor-pointer"
            >
              <Timer className="h-4 w-4" />
              <span>
                {active
                  ? t('dashboard.openActiveTimer', {
                      time: formatDuration(remainingSeconds !== null ? remainingSeconds : elapsedSeconds),
                    })
                  : t('dashboard.startFocusSession')}
              </span>
            </button>
            <button
              type="button"
              onClick={() => navigate('/tasks')}
              className="focus-ring inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-2.5 text-sm font-medium text-slate-200 hover:bg-white/[0.08] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>{t('dashboard.manageTasks')}</span>
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 h-[220px] sm:h-[260px] w-full">
          <FocusCore3D
            active={Boolean(active)}
            progress={active ? progressPercent / 100 : dailyPct / 100}
            className="h-full w-full"
            compact
          />
        </div>
      </section>

      {/* Quick Actions Strip */}
      <section className="flex flex-wrap items-center gap-2.5">
        {[
          { label: t('dashboard.quickNewTask'), icon: Plus, to: '/tasks' },
          { label: t('dashboard.quickStartFocus'), icon: Timer, to: '/focus' },
          { label: t('dashboard.quickGoals'), icon: Target, to: '/goals' },
          { label: t('dashboard.quickProjects'), icon: FolderKanban, to: '/projects' },
          { label: t('dashboard.quickCalendar'), icon: CalendarClock, to: '/schedule' },
          { label: t('dashboard.quickReports'), icon: FileText, to: '/reports' },
        ].map((qa) => {
          const Icon = qa.icon;
          return (
            <button
              key={qa.to}
              type="button"
              onClick={() => navigate(qa.to)}
              className="glass-panel inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium text-slate-200 hover:border-cyan-400/40 transition-colors whitespace-nowrap cursor-pointer"
            >
              <Icon className="h-3.5 w-3.5 text-cyan-400" />
              <span>{qa.label}</span>
            </button>
          );
        })}
      </section>

      {/* Extended KPI Grid */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel rounded-2xl p-5 space-y-1.5">
          <p className="text-xs text-slate-400">{t('dashboard.focusedToday')}</p>
          <p className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-white">
            {formatMinutes(data.metrics.todayFocusMinutes)}
          </p>
          <p className="text-xs text-slate-500">{t('dashboard.goalLabel', { goal: formatMinutes(dailyGoalMin) })}</p>
        </div>
        <div className="glass-panel rounded-2xl p-5 space-y-1.5">
          <p className="text-xs text-slate-400">{t('dashboard.productivityScore')}</p>
          <p className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-cyan-300">
            {formatNumber(data.metrics.productivityScore ?? dailyPct)}/{formatNumber(100)}
          </p>
          <p className="text-xs text-slate-500">{t('dashboard.weekLabel', { time: formatMinutes(data.metrics.weekFocusMinutes) })}</p>
        </div>
        <div className="glass-panel rounded-2xl p-5 space-y-1.5">
          <p className="text-xs text-slate-400">{t('dashboard.tasksCompleted')}</p>
          <p className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-white">
            {formatNumber(data.metrics.completedTasks)}/{formatNumber(data.metrics.totalTasks)}
          </p>
          <p className="text-xs text-slate-500">
            {t('common.donePercent', { pct: formatNumber(completionPct) })}
            {(data.metrics.overdueTasks || 0) > 0
              ? ` · ${t('dashboard.overdueCount', { count: data.metrics.overdueTasks || 0 })}`
              : ''}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-5 space-y-1.5">
          <p className="text-xs text-slate-400">{t('dashboard.plannedVsActual')}</p>
          <p className="font-mono tabular-nums text-2xl sm:text-3xl font-semibold text-white">
            {formatMinutes(data.metrics.actualTodayMinutes || 0)}
          </p>
          <p className="text-xs text-slate-500">
            {t('dashboard.plannedLabel', { time: formatMinutes(data.metrics.plannedTodayMinutes || 0) })} · {t('common.streakDays', { days: data.user.streak_days })}
          </p>
        </div>
      </section>

      {/* Main Content Split */}
      <div className="grid lg:grid-cols-12 gap-6">
        {/* Weekly Focus Trend */}
        <section className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-white">{t('dashboard.weeklyFocusOutput')}</h2>
              <p className="text-xs text-slate-400">{t('dashboard.weeklyFocusSubtitle')}</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/analytics')}
              className="inline-flex items-center gap-1 text-xs font-medium text-cyan-300 hover:text-cyan-200 whitespace-nowrap cursor-pointer"
            >
              <span>{t('dashboard.fullAnalytics')}</span>
              <ArrowRight className="h-3.5 w-3.5 rtl-flip" />
            </button>
          </div>
          <div className="h-60 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={localizedWeekly} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <defs>
                  <linearGradient id="focusGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#22d3ee" stopOpacity={0.38} />
                    <stop offset="95%" stopColor="#7c5cff" stopOpacity={0.02} />
                  </linearGradient>
                </defs>
                <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                <XAxis dataKey="displayLabel" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v) => formatNumber(Number(v))} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b1224',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 10,
                    fontSize: 12,
                    color: '#f1f5f9',
                  }}
                  formatter={(v: unknown) => [formatMinutes(Number(v)), t('dashboard.focusedTooltip')]}
                />
                <Area
                  type="monotone"
                  dataKey="minutes"
                  stroke="#22d3ee"
                  strokeWidth={2.2}
                  fill="url(#focusGrad)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Up Next Queue */}
        <section className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-white">{t('dashboard.upNext')}</h2>
              <p className="text-xs text-slate-400">{t('dashboard.upNextSubtitle')}</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/schedule')}
              className="text-xs font-medium text-cyan-300 hover:text-cyan-200 whitespace-nowrap cursor-pointer"
            >
              {t('dashboard.scheduleLink')}
            </button>
          </div>

          {data.upcomingTasks.length === 0 ? (
            <p className="py-10 text-center text-sm text-slate-400">
              {t('dashboard.allCaughtUp')}
            </p>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {data.upcomingTasks.map((task) => (
                <div key={task.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <p className="text-sm font-medium text-slate-100 truncate">{task.title}</p>
                    <p className="text-xs text-slate-400 flex items-center gap-1.5 flex-wrap">
                      <span>{task.project_name || t('app.general')}</span>
                      <span aria-hidden="true">·</span>
                      <span>{t(`priorities.${task.priority}`)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{formatMinutes(task.estimated_minutes)}</span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleStartTask(task)}
                    aria-label={t('dashboard.startFocusAria', { title: task.title })}
                    className="focus-ring p-2 rounded-lg bg-white/[0.05] text-cyan-300 hover:bg-cyan-400/15 transition-colors shrink-0 cursor-pointer"
                  >
                    <Play className="h-4 w-4 rtl-flip" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      {/* Bottom Split: Projects + Heatmap */}
      <div className="grid lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-semibold text-white">{t('dashboard.activeProjects')}</h2>
            <button
              type="button"
              onClick={() => navigate('/projects')}
              className="text-xs font-medium text-cyan-300 hover:text-cyan-200 cursor-pointer"
            >
              {t('common.viewAll')}
            </button>
          </div>
          <div className="space-y-4">
            {data.projects.map((p) => {
              const total = p.task_count || 0;
              const done = p.done_count || 0;
              const pct = total > 0 ? Math.round((done / total) * 100) : 0;
              return (
                <div key={p.id} className="space-y-1.5">
                  <div className="flex items-center justify-between text-sm">
                    <span className="font-medium text-slate-100 truncate pe-3">{p.name}</span>
                    <span className="font-mono tabular-nums text-xs text-slate-400 shrink-0">
                      {formatNumber(done)}/{formatNumber(total)} · {formatMinutes((p.logged_seconds || 0) / 60)}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/[0.07] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${pct}%`, backgroundColor: p.color || '#7c5cff' }}
                    />
                  </div>
                </div>
              );
            })}
            {data.projects.length === 0 && (
              <p className="py-6 text-sm text-slate-400">{t('dashboard.noProjects')}</p>
            )}
          </div>
        </section>

        <section className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-white">{t('dashboard.heatmapTitle')}</h2>
              <p className="text-xs text-slate-400">{t('dashboard.heatmapSubtitle')}</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/analytics')}
              className="text-xs font-medium text-cyan-300 hover:text-cyan-200 cursor-pointer"
            >
              {t('dashboard.heatmap26View')}
            </button>
          </div>
          <HeatmapGrid data={data.heatmap} compact />
        </section>
      </div>
    </div>
    </>
  );
}
