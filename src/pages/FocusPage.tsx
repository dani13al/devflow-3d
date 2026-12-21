import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Play, Pause, Square, Trash2, Volume2, VolumeX, Maximize2, Minimize2, AlertCircle, Sun, Sparkles } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { focusAudio, type AmbientMode } from '../lib/audio';
import { useReduceEffects } from '../lib/preferences';
import { useI18n } from '../context/I18nContext';
import { useTimer } from '../context/TimerContext';
import { FocusCore3D } from '../components/FocusCore3D';
import type { Project, Task, TimeEntry } from '../types';

const MODES = [
  { id: 'pomodoro', labelKey: 'modes.pomodoro', minutes: 25 },
  { id: 'deep_work', labelKey: 'modes.deep_work', minutes: 50 },
  { id: 'custom', labelKey: 'modes.custom', minutes: 45 },
  { id: 'stopwatch', labelKey: 'modes.stopwatch', minutes: 0 },
] as const;

const SOUND_MODES: Array<{ id: AmbientMode; labelKey: string }> = [
  { id: 'off', labelKey: 'focus.soundOff' },
  { id: 'brown', labelKey: 'focus.soundBrown' },
  { id: 'rain', labelKey: 'focus.soundRain' },
  { id: 'binaural', labelKey: 'focus.soundBinaural' },
];

export function FocusPage() {
  const { t, formatDate, formatNumber, formatDuration, formatMinutes } = useI18n();
  const {
    active,
    isPaused,
    elapsedSeconds,
    remainingSeconds,
    progressPercent,
    startTimer,
    pauseTimer,
    resumeTimer,
    logDistraction,
    stopTimer,
    cancelTimer,
  } = useTimer();
  const [deepFullscreen, setDeepFullscreen] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const { reduceEffects } = useReduceEffects();

  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [history, setHistory] = useState<TimeEntry[]>([]);
  const [mode, setMode] = useState<'pomodoro' | 'deep_work' | 'custom' | 'stopwatch'>('deep_work');
  const [customMinutes, setCustomMinutes] = useState(45);
  const [selectedTaskId, setSelectedTaskId] = useState('');
  const [selectedProjectId, setSelectedProjectId] = useState('');
  const [notes, setNotes] = useState('');
  const [ambient, setAmbient] = useState<AmbientMode>('off');
  const [volume, setVolume] = useState(0.25);
  const [busy, setBusy] = useState(false);

  const [searchParams, setSearchParams] = useSearchParams();
  const autoStartHandled = useRef(false);

  const loadData = useCallback(async () => {
    const [tRes, pRes, hRes] = await Promise.all([
      apiFetch<{ tasks: Task[] }>('/api/tasks'),
      apiFetch<{ projects: Project[] }>('/api/projects'),
      apiFetch<{ entries: TimeEntry[] }>('/api/timer/history'),
    ]);
    setTasks(tRes.tasks.filter((tk) => tk.status !== 'done'));
    setProjects(pRes.projects.filter((p) => p.status !== 'archived'));
    setHistory(hRes.entries);
  }, []);

  useEffect(() => {
    void loadData();
    return () => {
      focusAudio.stop();
    };
  }, [loadData]);

  useEffect(() => {
    const taskIdParam = searchParams.get('taskId');
    const shouldAutoStart = searchParams.get('autostart') === '1';
    if (autoStartHandled.current) return;

    if (taskIdParam) {
      if (tasks.length === 0) return;
      const matched = tasks.find((tk) => tk.id === taskIdParam);
      if (!matched) return;
      autoStartHandled.current = true;
      setSelectedTaskId(matched.id);
      if (matched.project_id) setSelectedProjectId(matched.project_id);
      setSearchParams({}, { replace: true });
      if (shouldAutoStart && !active) {
        void startTimer({
          task_id: matched.id,
          project_id: matched.project_id,
          mode: 'deep_work',
          target_seconds: Math.max(15, Math.min(90, matched.estimated_minutes || 45)) * 60,
        });
      }
      return;
    }

    // PWA shortcut "/focus?autostart=1" without taskId starts a default deep work session
    if (shouldAutoStart) {
      autoStartHandled.current = true;
      setSearchParams({}, { replace: true });
      if (!active) {
        void startTimer({
          task_id: null,
          project_id: null,
          mode: 'deep_work',
          target_seconds: 50 * 60,
        });
      }
    }
  }, [searchParams, setSearchParams, tasks, active, startTimer]);

  // Keep screen awake during an active, non-paused focus session (Wake Lock API)
  useEffect(() => {
    const nav = typeof navigator !== 'undefined'
      ? (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> } })
      : undefined;
    const shouldHold = Boolean(active) && !isPaused;
    let cancelled = false;

    const releaseLock = async () => {
      const current = wakeLockRef.current;
      wakeLockRef.current = null;
      if (current) {
        try {
          await current.release();
        } catch {
          // ignore already released lock
        }
      }
      if (!cancelled) setWakeLockActive(false);
    };

    const requestLock = async () => {
      if (!shouldHold || !nav?.wakeLock || document.visibilityState !== 'visible') return;
      try {
        const sentinel = await nav.wakeLock.request('screen');
        if (cancelled) {
          await sentinel.release().catch(() => {});
          return;
        }
        wakeLockRef.current = sentinel;
        setWakeLockActive(true);
      } catch {
        setWakeLockActive(false);
      }
    };

    if (shouldHold) {
      void requestLock();
    } else {
      void releaseLock();
    }

    const onVisChange = () => {
      if (document.visibilityState === 'visible' && shouldHold && !wakeLockRef.current) {
        void requestLock();
      }
    };
    document.addEventListener('visibilitychange', onVisChange);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisChange);
      void releaseLock();
    };
  }, [active, isPaused]);

  const handleAmbient = (next: AmbientMode) => {
    setAmbient(next);
    focusAudio.setMode(next, volume);
  };

  const handleVolume = (v: number) => {
    setVolume(v);
    focusAudio.setVolume(v);
  };

  const handleStart = async () => {
    setBusy(true);
    try {
      const targetMin =
        mode === 'stopwatch'
          ? 0
          : mode === 'custom'
            ? Math.max(5, Math.min(240, customMinutes))
            : mode === 'pomodoro'
              ? 25
              : 50;
      await startTimer({
        task_id: selectedTaskId || null,
        project_id: selectedProjectId || null,
        mode,
        target_seconds: targetMin * 60,
        notes,
      });
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    try {
      await stopTimer(notes);
      setNotes('');
      await loadData();
    } finally {
      setBusy(false);
    }
  };

  const handleCancel = async () => {
    await cancelTimer();
    focusAudio.stop();
    setAmbient('off');
  };

  const readout = active
    ? formatDuration(remainingSeconds !== null ? remainingSeconds : elapsedSeconds)
    : mode === 'stopwatch'
      ? formatDuration(0)
      : formatDuration((mode === 'custom' ? customMinutes : mode === 'pomodoro' ? 25 : 50) * 60);

  const todayIso = new Date().toISOString().slice(0, 10);
  const completedPomodorosToday = history.filter(
    (h) => h.mode === 'pomodoro' && h.started_at.slice(0, 10) === todayIso,
  ).length;
  const cyclePos = completedPomodorosToday % 4;

  return (
    <div className={deepFullscreen ? 'fixed inset-0 z-50 bg-[#060A14] p-6 overflow-auto space-y-6' : 'space-y-6'}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white">{t('focus.title')}</h1>
          <p className="hidden sm:block text-sm text-slate-400">{t('focus.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {wakeLockActive && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-2.5 py-1.5 text-xs font-medium text-emerald-200">
              <Sun className="h-3.5 w-3.5" />
              <span>{t('focus.wakeLockOn')}</span>
            </span>
          )}
          {reduceEffects && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-violet-400/30 bg-violet-500/10 px-2.5 py-1.5 text-xs font-medium text-violet-200">
              <Sparkles className="h-3.5 w-3.5" />
              <span>{t('focus.reduced3dNote')}</span>
            </span>
          )}
          <div className="text-xs text-slate-400 font-mono tabular-nums">
            {t('focus.pomodoroCycle', { pos: cyclePos })}
            {cyclePos === 0 && completedPomodorosToday > 0 ? t('focus.longBreakReady') : ''}
          </div>
          <button
            type="button"
            onClick={() => setDeepFullscreen((v) => !v)}
            className="glass-panel min-h-[44px] md:min-h-0 inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-cyan-400/40 cursor-pointer"
          >
            {deepFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            <span>{deepFullscreen ? t('focus.exitFullscreen') : t('focus.enterFullscreen')}</span>
          </button>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-6 items-stretch">
        {/* Main 3D Interactive Stage */}
        <section className="lg:col-span-7 surface-solid rounded-2xl p-5 sm:p-8 flex flex-col items-center justify-between gap-5 sm:gap-6">
          <div className="w-full flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1 p-1 rounded-xl bg-white/[0.05] border border-white/[0.08] overflow-x-auto max-w-full">
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  disabled={Boolean(active)}
                  onClick={() => setMode(m.id)}
                  className={`min-h-[40px] md:min-h-0 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap disabled:opacity-50 cursor-pointer ${
                    (active ? active.mode : mode) === m.id
                      ? 'bg-white/[0.14] text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {t(m.labelKey)}
                </button>
              ))}
            </div>
            {active && (
              <span className="font-mono tabular-nums text-xs text-cyan-300">
                {active.target_seconds > 0
                  ? t('focus.completePercent', { pct: formatNumber(progressPercent) })
                  : t('focus.stopwatchActive')}
              </span>
            )}
          </div>

          <div className="w-full h-[210px] sm:h-[300px]">
            <FocusCore3D
              active={Boolean(active)}
              progress={active ? progressPercent / 100 : 0}
              accentHex={active?.project_color || '#22d3ee'}
              className="h-full w-full"
            />
          </div>

          <div className="text-center space-y-2">
            <div className="font-mono tabular-nums text-5xl sm:text-6xl font-semibold tracking-tight text-white" dir="ltr">
              {readout}
            </div>
            <p className="text-[14px] sm:text-xs text-slate-400">
              {active?.task_title
                ? t('focus.focusingOn', { task: active.task_title })
                : active
                  ? t('focus.openSession')
                  : t('focus.selectToBegin')}
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-3 w-full">
            {!active ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleStart()}
                className="focus-ring accent-btn w-full sm:w-auto min-h-[56px] inline-flex items-center justify-center gap-2 rounded-2xl px-8 py-3 text-[15px] font-semibold text-white disabled:opacity-60 cursor-pointer"
              >
                <Play className="h-5 w-5 rtl-flip" />
                <span>{t('focus.startSession')}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void (isPaused ? resumeTimer() : pauseTimer())}
                  className="focus-ring w-full sm:w-auto min-h-[56px] inline-flex items-center justify-center gap-2 rounded-2xl border border-amber-400/40 bg-amber-500/15 px-6 py-3 text-[15px] font-semibold text-amber-200 hover:bg-amber-500/25 transition-colors cursor-pointer"
                >
                  {isPaused ? <Play className="h-5 w-5 rtl-flip" /> : <Pause className="h-5 w-5" />}
                  <span>{isPaused ? t('focus.resume') : t('focus.pause')}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleStop()}
                  className="focus-ring accent-btn flex-1 sm:flex-none min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold text-white disabled:opacity-60 cursor-pointer"
                >
                  <Square className="h-4 w-4" />
                  <span>{t('focus.completeSaveXp')}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void logDistraction()}
                  className="focus-ring min-h-[48px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-3 text-sm text-slate-300 hover:bg-white/[0.08] transition-colors cursor-pointer"
                >
                  <AlertCircle className="h-4 w-4 text-rose-400" />
                  <span className="font-mono tabular-nums">{t('focus.distractionCount', { count: active.distractions || 0 })}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCancel()}
                  className="focus-ring min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.04] px-4 py-3 text-sm text-slate-300 hover:bg-rose-500/15 hover:text-rose-200 transition-colors cursor-pointer"
                >
                  <Trash2 className="h-4 w-4" />
                  <span>{t('focus.discard')}</span>
                </button>
              </>
            )}
          </div>
        </section>

        {/* Session Controls & Soundscape */}
        <section className="lg:col-span-5 flex flex-col gap-6">
          <div className="glass-panel rounded-2xl p-6 space-y-4">
            <h2 className="text-base font-semibold text-white">{t('focus.configHeading')}</h2>

            {mode === 'custom' && !active && (
              <div className="space-y-1.5">
                <label className="text-xs text-slate-400">{t('focus.customDuration')}</label>
                <input
                  type="number"
                  min={5}
                  max={240}
                  value={customMinutes}
                  onChange={(e) => setCustomMinutes(Number(e.target.value))}
                  className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm font-mono text-white"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs text-slate-400">{t('focus.linkedTask')}</label>
              <select
                disabled={Boolean(active)}
                value={active ? active.task_id || '' : selectedTaskId}
                onChange={(e) => setSelectedTaskId(e.target.value)}
                className="focus-ring w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white disabled:opacity-60"
              >
                <option value="">{t('focus.noLinkedTask')}</option>
                {tasks.map((tk) => (
                  <option key={tk.id} value={tk.id}>
                    {tk.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs text-slate-400">{t('common.project')}</label>
              <select
                disabled={Boolean(active)}
                value={active ? active.project_id || '' : selectedProjectId}
                onChange={(e) => setSelectedProjectId(e.target.value)}
                className="focus-ring w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white disabled:opacity-60"
              >
                <option value="">{t('focus.autoProject')}</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs text-slate-400">{t('focus.sessionNotes')}</label>
              <textarea
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder={t('focus.sessionNotesPlaceholder')}
                className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white placeholder:text-slate-500"
              />
            </div>
          </div>

          <div className="glass-panel rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">{t('focus.ambientAudio')}</h2>
              {ambient === 'off' ? (
                <VolumeX className="h-4 w-4 text-slate-500" />
              ) : (
                <Volume2 className="h-4 w-4 text-cyan-300" />
              )}
            </div>

            <div className="grid grid-cols-2 gap-2">
              {SOUND_MODES.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => handleAmbient(s.id)}
                  className={`rounded-xl py-2.5 px-3 text-xs font-medium border transition-colors cursor-pointer ${
                    ambient === s.id
                      ? 'bg-cyan-400/15 border-cyan-400/40 text-cyan-100'
                      : 'bg-white/[0.03] border-white/[0.08] text-slate-300 hover:bg-white/[0.07]'
                  }`}
                >
                  {t(s.labelKey)}
                </button>
              ))}
            </div>

            {ambient !== 'off' && (
              <div className="space-y-1">
                <div className="flex justify-between text-xs text-slate-400">
                  <span>{t('focus.volume')}</span>
                  <span className="font-mono tabular-nums">{formatNumber(Math.round(volume * 100))}%</span>
                </div>
                <input
                  type="range"
                  min={0.05}
                  max={0.6}
                  step={0.01}
                  value={volume}
                  onChange={(e) => handleVolume(Number(e.target.value))}
                  className="w-full accent-cyan-400"
                />
              </div>
            )}
          </div>
        </section>
      </div>

      {/* Recent Focus Sessions */}
      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-semibold text-white">{t('focus.recentSessions')}</h2>
        {history.length === 0 ? (
          <p className="py-6 text-sm text-slate-400">{t('focus.emptyHistory')}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead>
                <tr className="border-b border-white/[0.07] text-xs text-slate-400">
                  <th className="py-2.5 pe-4 text-start">{t('common.date')}</th>
                  <th className="py-2.5 px-3 text-start">{t('tasks.colTask')}</th>
                  <th className="py-2.5 px-3 text-start">{t('common.project')}</th>
                  <th className="py-2.5 px-3 text-start">{t('focus.colMode')}</th>
                  <th className="py-2.5 ps-3 text-end">{t('focus.colDuration')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {history.slice(0, 12).map((entry) => (
                  <tr key={entry.id}>
                    <td className="py-2.5 pe-4 font-mono tabular-nums text-xs text-slate-400 whitespace-nowrap">
                      {formatDate(entry.started_at)}
                    </td>
                    <td className="py-2.5 px-3 text-slate-100 truncate max-w-[260px]">
                      {entry.task_title || entry.notes || t('focus.openSession')}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-400 whitespace-nowrap">
                      {entry.project_name || t('app.general')}
                    </td>
                    <td className="py-2.5 px-3 text-xs text-slate-300 whitespace-nowrap">
                      {t(`modes.${entry.mode}`)}
                    </td>
                    <td className="py-2.5 ps-3 font-mono tabular-nums text-xs text-cyan-300 text-end whitespace-nowrap">
                      {formatMinutes(entry.duration_seconds / 60)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
