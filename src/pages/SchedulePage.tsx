import { useCallback, useEffect, useState } from 'react';
import { CalendarClock, ChevronLeft, ChevronRight, Play, Sparkles, X, AlertTriangle, ArrowRight } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTimer } from '../context/TimerContext';
import { LocalizedDatePicker } from '../components/LocalizedDatePicker';
import {
  PERSIAN_MONTHS,
  PERSIAN_WEEKDAYS_SHORT,
  getJalaliMonthLength,
  getSaturdayFirstDayIndex,
  isoToJalali,
  jalaliToGregorian,
  jalaliToIso,
  localizeDigits,
} from '../lib/jalali';
import type { Task } from '../types';

interface ConflictItem {
  a: { id: string; title: string };
  b: { id: string; title: string };
  overlapMinutes: number;
}

export function SchedulePage() {
  const { user } = useAuth();
  const { t, lang, calendar, formatDate, formatDateShort, formatNumber, formatMinutes } = useI18n();
  const { startTimer } = useTimer();
  const navigate = useNavigate();

  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [viewMode, setViewMode] = useState<'day' | 'week' | 'month'>('day');
  const [scheduled, setScheduled] = useState<Task[]>([]);
  const [unscheduled, setUnscheduled] = useState<Task[]>([]);
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [suggestTask, setSuggestTask] = useState<Task | null>(null);
  const [suggestions, setSuggestions] = useState<Array<{ start: string; end: string; label: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [autoBusy, setAutoBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [data, cData] = await Promise.all([
        apiFetch<{ scheduled: Task[]; unscheduled: Task[] }>('/api/schedule'),
        apiFetch<{ conflicts: ConflictItem[] }>('/api/schedule/conflicts'),
      ]);
      setScheduled(data.scheduled);
      setUnscheduled(data.unscheduled);
      setConflicts(cData.conflicts);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shiftDate = (days: number) => {
    const d = new Date(`${selectedDate}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    setSelectedDate(d.toISOString().slice(0, 10));
  };

  const handleAutoSchedule = async () => {
    setAutoBusy(true);
    setMessage(null);
    try {
      const res = await apiFetch<{ scheduledCount: number; date: string }>('/api/schedule/auto', {
        method: 'POST',
        body: JSON.stringify({ date: selectedDate }),
      });
      setMessage(
        res.scheduledCount > 0
          ? t('schedule.placedMessage', { count: res.scheduledCount, date: formatDate(res.date) })
          : t('schedule.noFitMessage'),
      );
      await load();
    } finally {
      setAutoBusy(false);
    }
  };

  const handleScheduleAtHour = async (task: Task, hour: number) => {
    const [y, m, d] = selectedDate.split('-').map(Number);
    const start = new Date(Date.UTC(y, m - 1, d, hour, 0, 0));
    const end = new Date(start.getTime() + Math.max(15, task.estimated_minutes || 45) * 60_000);
    await apiFetch(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({
        scheduled_start: start.toISOString(),
        scheduled_end: end.toISOString(),
      }),
    });
    await load();
  };

  const handleUnschedule = async (task: Task) => {
    await apiFetch(`/api/tasks/${task.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ scheduled_start: null, scheduled_end: null }),
    });
    await load();
  };

  const handleMoveTomorrow = async (task: Task) => {
    const res = await apiFetch<{ scheduled_start: string }>(`/api/tasks/${task.id}/move-tomorrow`, { method: 'POST' });
    setMessage(t('schedule.movedTomorrow', { title: task.title, date: formatDate(res.scheduled_start.slice(0, 10)) }));
    await load();
  };

  const handleLoadSuggestions = async (task: Task) => {
    const res = await apiFetch<{ suggestions: Array<{ start: string; end: string; label: string }> }>('/api/schedule/suggest', {
      method: 'POST',
      body: JSON.stringify({ date: selectedDate, duration_minutes: task.estimated_minutes || 45 }),
    });
    setSuggestTask(task);
    setSuggestions(res.suggestions);
  };

  const handleApplySuggestion = async (slot: { start: string; end: string; label: string }) => {
    if (!suggestTask) return;
    await apiFetch(`/api/tasks/${suggestTask.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ scheduled_start: slot.start, scheduled_end: slot.end }),
    });
    setMessage(t('schedule.scheduledAt', { title: suggestTask.title, label: localizeDigits(slot.label, lang) }));
    setSuggestTask(null);
    setSuggestions([]);
    await load();
  };

  const startHour = user?.work_start_hour ?? 9;
  const endHour = user?.work_end_hour ?? 18;
  const hours = Array.from({ length: Math.max(1, endHour - startHour + 1) }, (_, i) => startHour + i);

  const dayTasks = scheduled.filter((tk) => tk.scheduled_start?.slice(0, 10) === selectedDate);

  const formatTimeRange = (task: Task) => {
    if (!task.scheduled_start) return '';
    const s = new Date(task.scheduled_start);
    const e = task.scheduled_end ? new Date(task.scheduled_end) : s;
    const fmt = (dt: Date) =>
      localizeDigits(`${String(dt.getUTCHours()).padStart(2, '0')}:${String(dt.getUTCMinutes()).padStart(2, '0')}`, lang);
    return `${fmt(s)} – ${fmt(e)}`;
  };

  const buildMonthCells = () => {
    if (calendar === 'jalali') {
      const jal = isoToJalali(selectedDate) || [1405, 1, 1];
      const [jy, jm] = jal;
      const monthLen = getJalaliMonthLength(jy, jm);
      const [gy, gm, gd] = jalaliToGregorian(jy, jm, 1);
      const offset = getSaturdayFirstDayIndex(new Date(Date.UTC(gy, gm - 1, gd)));
      const cells: Array<{ day: number; iso: string } | null> = [];
      for (let i = 0; i < offset; i++) cells.push(null);
      for (let d = 1; d <= monthLen; d++) cells.push({ day: d, iso: jalaliToIso(jy, jm, d) });
      return {
        label: `${PERSIAN_MONTHS[jm - 1]} ${localizeDigits(jy, lang)}`,
        headers: [...PERSIAN_WEEKDAYS_SHORT],
        cells,
      };
    }
    const base = new Date(`${selectedDate}T12:00:00Z`);
    const y = base.getUTCFullYear();
    const m = base.getUTCMonth();
    const first = new Date(Date.UTC(y, m, 1));
    const offset = first.getUTCDay();
    const daysInMonth = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const cells: Array<{ day: number; iso: string } | null> = [];
    for (let i = 0; i < offset; i++) cells.push(null);
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ day: d, iso: new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10) });
    }
    return {
      label: formatDate(selectedDate),
      headers: [
        t('weekdays.0'),
        t('weekdays.1'),
        t('weekdays.2'),
        t('weekdays.3'),
        t('weekdays.4'),
        t('weekdays.5'),
        t('weekdays.6'),
      ],
      cells,
    };
  };

  const monthData = buildMonthCells();

  const buildWeekDays = () => {
    const base = new Date(`${selectedDate}T12:00:00Z`);
    if (calendar === 'jalali') {
      const satOffset = getSaturdayFirstDayIndex(base);
      base.setUTCDate(base.getUTCDate() - satOffset);
    }
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(base.getTime());
      d.setUTCDate(d.getUTCDate() + i);
      return d.toISOString().slice(0, 10);
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{t('schedule.title')}</h1>
          <p className="text-sm text-slate-400">
            {t('schedule.subtitle', {
              start: localizeDigits(String(startHour).padStart(2, '0'), lang),
              end: localizeDigits(String(endHour).padStart(2, '0'), lang),
            })}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 rounded-xl bg-white/[0.04] border border-white/[0.09]">
            {(['day', 'week', 'month'] as const).map((vm) => (
              <button
                key={vm}
                type="button"
                onClick={() => setViewMode(vm)}
                className={`px-3 py-1 rounded-lg text-xs font-medium cursor-pointer ${
                  viewMode === vm ? 'bg-white/[0.14] text-white' : 'text-slate-400'
                }`}
              >
                {t(`schedule.${vm}`)}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-xl bg-white/[0.04] border border-white/[0.09] p-1">
            <button
              type="button"
              onClick={() => shiftDate(-1)}
              aria-label={t('schedule.prevDay')}
              className="p-1.5 rounded-lg text-slate-300 hover:bg-white/[0.08] cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4 rtl-flip" />
            </button>
            <LocalizedDatePicker
              value={selectedDate}
              onChange={(iso) => {
                if (iso) setSelectedDate(iso);
              }}
              clearable={false}
              className="min-w-[140px]"
            />
            <button
              type="button"
              onClick={() => shiftDate(1)}
              aria-label={t('schedule.nextDay')}
              className="p-1.5 rounded-lg text-slate-300 hover:bg-white/[0.08] cursor-pointer"
            >
              <ChevronRight className="h-4 w-4 rtl-flip" />
            </button>
          </div>

          <button
            type="button"
            disabled={autoBusy}
            onClick={() => void handleAutoSchedule()}
            className="focus-ring accent-btn inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-60 whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="h-4 w-4" />
            <span>{autoBusy ? t('schedule.scheduling') : t('schedule.autoSchedule')}</span>
          </button>
        </div>
      </div>

      {conflicts.length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-200 space-y-1">
          <p className="font-semibold inline-flex items-center gap-1.5">
            <AlertTriangle className="h-4 w-4" />
            {t('schedule.conflictsTitle', { count: conflicts.length })}
          </p>
          {conflicts.slice(0, 3).map((c, idx) => (
            <p key={idx}>
              {t('schedule.conflictOverlap', {
                a: c.a.title,
                b: c.b.title,
                minutes: formatNumber(c.overlapMinutes),
              })}
            </p>
          ))}
        </div>
      )}

      {message && (
        <div className="flex items-center justify-between rounded-xl border border-cyan-400/25 bg-cyan-400/10 px-4 py-2.5 text-xs text-cyan-200">
          <span>{message}</span>
          <button type="button" onClick={() => setMessage(null)} aria-label={t('common.dismiss')} className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {suggestTask && (
        <div className="glass-panel rounded-2xl p-4 space-y-3">
          <div className="flex items-center justify-between">
            <p className="text-xs font-semibold text-white">
              {t('schedule.suggestedFor', { title: suggestTask.title, date: formatDate(selectedDate) })}
            </p>
            <button type="button" onClick={() => setSuggestTask(null)} className="text-slate-400 hover:text-white cursor-pointer">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          {suggestions.length === 0 ? (
            <p className="text-xs text-slate-400">{t('schedule.noOpenSlots')}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {suggestions.map((slot) => (
                <button
                  key={slot.start}
                  type="button"
                  onClick={() => void handleApplySuggestion(slot)}
                  className="accent-btn rounded-lg px-3 py-1.5 text-xs font-mono cursor-pointer"
                >
                  {t('schedule.applySlot', { label: localizeDigits(slot.label, lang) })}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {loading ? (
        <div className="h-80 rounded-2xl bg-white/[0.04] animate-pulse" />
      ) : (
        <div className="grid lg:grid-cols-12 gap-6 items-start">
          {/* Hourly Timeline / Week / Month */}
          <section className="lg:col-span-8 glass-panel rounded-2xl p-6 space-y-1">
            <div className="flex items-center justify-between pb-3 border-b border-white/[0.07]">
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <CalendarClock className="h-4 w-4 text-cyan-300" />
                <span>{viewMode === 'month' ? monthData.label : formatDate(selectedDate)}</span>
              </h2>
              <span className="font-mono tabular-nums text-xs text-slate-400">
                {t('schedule.scheduledBlocks', { count: dayTasks.length })}
              </span>
            </div>

            {viewMode === 'week' ? (
              <div className="grid sm:grid-cols-2 lg:grid-cols-7 gap-2.5 pt-3">
                {buildWeekDays().map((iso) => {
                  const items = scheduled.filter((tk) => tk.scheduled_start?.slice(0, 10) === iso);
                  return (
                    <button
                      key={iso}
                      type="button"
                      onClick={() => {
                        setSelectedDate(iso);
                        setViewMode('day');
                      }}
                      className={`text-start rounded-xl border p-2.5 space-y-2 min-h-[140px] cursor-pointer ${
                        iso === selectedDate ? 'border-cyan-400 bg-cyan-500/10' : 'border-white/[0.07] bg-white/[0.02]'
                      }`}
                    >
                      <div className="text-[11px] font-mono text-slate-400 tabular-nums">{formatDateShort(iso)}</div>
                      {items.map((tk) => (
                        <div key={tk.id} className="rounded-lg bg-white/[0.05] p-2 text-[11px] text-white truncate">
                          {tk.title}
                        </div>
                      ))}
                    </button>
                  );
                })}
              </div>
            ) : viewMode === 'month' ? (
              <div className="pt-3 space-y-2">
                <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-medium text-slate-400">
                  {monthData.headers.map((hd) => (
                    <span key={hd}>{hd}</span>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {monthData.cells.map((cell, idx) => {
                    if (!cell) return <span key={`empty-${idx}`} />;
                    const count = scheduled.filter((tk) => tk.scheduled_start?.slice(0, 10) === cell.iso).length;
                    return (
                      <button
                        key={cell.iso}
                        type="button"
                        onClick={() => {
                          setSelectedDate(cell.iso);
                          setViewMode('day');
                        }}
                        className={`rounded-lg border p-2 text-start text-xs min-h-[58px] cursor-pointer ${
                          cell.iso === selectedDate ? 'border-cyan-400 bg-cyan-500/15' : 'border-white/[0.07] bg-white/[0.02]'
                        }`}
                      >
                        <div className="font-mono text-slate-300 tabular-nums">{localizeDigits(cell.day, lang)}</div>
                        {count > 0 && (
                          <div className="text-[10px] text-cyan-400 tabular-nums">
                            {t('schedule.blocksShort', { count })}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {hours.map((h) => {
                  const slotTasks = dayTasks.filter((tk) => new Date(tk.scheduled_start!).getUTCHours() === h);
                  return (
                    <div key={h} className="py-3 grid grid-cols-[64px_1fr] gap-4 min-h-[58px] items-start">
                      <span className="font-mono tabular-nums text-xs text-slate-500 pt-1">
                        {localizeDigits(`${String(h).padStart(2, '0')}:00`, lang)}
                      </span>
                      <div className="space-y-2">
                        {slotTasks.map((task) => (
                          <div
                            key={task.id}
                            className="rounded-xl border border-white/[0.09] bg-white/[0.04] px-4 py-3 flex items-center justify-between gap-3"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <p className="text-sm font-medium text-white truncate">{task.title}</p>
                              <p className="text-xs text-slate-400 tabular-nums">
                                <span dir="ltr" className="inline-block font-mono">{formatTimeRange(task)}</span> · {task.project_name || t('app.general')} · {t(`priorities.${task.priority}`)}
                              </p>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => void handleMoveTomorrow(task)}
                                title={t('schedule.moveTomorrowTitle')}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-amber-300 hover:bg-amber-500/10 cursor-pointer"
                              >
                                <ArrowRight className="h-4 w-4 rtl-flip" />
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  await startTimer({
                                    task_id: task.id,
                                    project_id: task.project_id,
                                    mode: 'deep_work',
                                    target_seconds: Math.max(15, task.estimated_minutes) * 60,
                                  });
                                  navigate('/focus');
                                }}
                                aria-label={t('dashboard.startFocusAria', { title: task.title })}
                                className="p-1.5 rounded-lg text-cyan-300 hover:bg-cyan-400/15 cursor-pointer"
                              >
                                <Play className="h-4 w-4 rtl-flip" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleUnschedule(task)}
                                aria-label={t('schedule.unscheduleAria', { title: task.title })}
                                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                              >
                                <X className="h-4 w-4" />
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Unscheduled Queue */}
          <section className="lg:col-span-4 glass-panel rounded-2xl p-6 space-y-4">
            <div>
              <h2 className="text-base font-semibold text-white">{t('schedule.backlogTitle')}</h2>
              <p className="text-xs text-slate-400">
                {t('schedule.backlogSubtitle', { date: formatDate(selectedDate) })}
              </p>
            </div>

            {unscheduled.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-400">{t('schedule.allAssigned')}</p>
            ) : (
              <div className="space-y-3">
                {unscheduled.map((task) => (
                  <div
                    key={task.id}
                    className="rounded-xl bg-white/[0.035] border border-white/[0.07] p-3.5 space-y-2.5"
                  >
                    <div>
                      <p className="text-sm font-medium text-slate-100">{task.title}</p>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {task.project_name || t('app.general')} · {t(`priorities.${task.priority}`)} ·{' '}
                        <span className="font-mono tabular-nums">{formatMinutes(task.estimated_minutes)}</span>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <select
                        defaultValue=""
                        onChange={(e) => {
                          const val = Number(e.target.value);
                          if (!Number.isNaN(val) && e.target.value !== '') {
                            void handleScheduleAtHour(task, val);
                          }
                        }}
                        aria-label={t('schedule.pickSlotAria', { title: task.title })}
                        className="flex-1 rounded-lg bg-[#0C1426] border border-white/[0.1] px-2.5 py-1.5 text-xs text-slate-200"
                      >
                        <option value="">{t('schedule.assignHour')}</option>
                        {hours.map((h) => (
                          <option key={h} value={h}>
                            {localizeDigits(`${String(h).padStart(2, '0')}:00 UTC`, lang)}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleLoadSuggestions(task)}
                        title={t('schedule.suggestBtn')}
                        className="rounded-lg border border-cyan-400/35 bg-cyan-500/10 px-2.5 py-1.5 text-xs text-cyan-300 hover:bg-cyan-500/20 cursor-pointer"
                      >
                        {t('schedule.suggestBtn')}
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
