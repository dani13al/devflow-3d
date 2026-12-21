import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Mic, MicOff, Plus, Sparkles, Undo2, X } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { apiFetch } from '../lib/api';
import { useI18n } from '../context/I18nContext';
import { getCategoryLabel } from '../lib/i18n';
import { useTimer } from '../context/TimerContext';
import { buildScheduledIso, parseQuickTaskLocal } from '../lib/nlParser';
import { enqueueOfflineTask, isOfflineTaskError, removeOfflineTask } from '../lib/offlineQueue';
import { useReduceEffects } from '../lib/preferences';
import type { Project, Task, TaskCategory } from '../types';

const DURATION_PRESETS = [15, 30, 60, 90] as const;

interface UndoToastState {
  message: string;
  taskId?: string;
  offlineLocalId?: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
}

function getSpeechCtor(): (new () => SpeechRecognitionInstance) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionInstance;
    webkitSpeechRecognition?: new () => SpeechRecognitionInstance;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function QuickAddSheet() {
  const { t, lang, formatDigits } = useI18n();
  const { active } = useTimer();
  const { isMobile } = useReduceEffects();
  const location = useLocation();
  const navigate = useNavigate();

  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [startPreset, setStartPreset] = useState<'now' | 'today' | 'tomorrow'>('today');
  const [detectedTime, setDetectedTime] = useState<string | null>(null);
  const [durationMin, setDurationMin] = useState<number>(30);
  const [showMore, setShowMore] = useState(false);

  const [priority, setPriority] = useState<'low' | 'medium' | 'high' | 'urgent'>('medium');
  const [projectId, setProjectId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [recurrence, setRecurrence] = useState<'none' | 'daily' | 'weekly' | 'monthly' | 'yearly'>('none');

  const [projects, setProjects] = useState<Project[]>([]);
  const [categories, setCategories] = useState<TaskCategory[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [aiParsing, setAiParsing] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [undoToast, setUndoToast] = useState<UndoToastState | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const speechSupported = useMemo(() => Boolean(getSpeechCtor()), []);

  const loadMeta = useCallback(async () => {
    try {
      const [pRes, cRes] = await Promise.all([
        apiFetch<{ projects: Project[] }>('/api/projects'),
        apiFetch<{ categories: TaskCategory[] }>('/api/categories'),
      ]);
      setProjects(pRes.projects.filter((p) => p.status !== 'archived'));
      setCategories(cRes.categories);
    } catch {
      // Offline fallback: keep previously loaded or empty lists
    }
  }, []);

  useEffect(() => {
    if (open) {
      void loadMeta();
      const id = window.setTimeout(() => inputRef.current?.focus(), 60);
      return () => window.clearTimeout(id);
    }
  }, [open, loadMeta]);

  // Support PWA shortcut "/?action=quick-add" and custom global event
  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get('action') === 'quick-add') {
      setOpen(true);
      params.delete('action');
      const nextSearch = params.toString();
      navigate({ pathname: location.pathname, search: nextSearch ? `?${nextSearch}` : '' }, { replace: true });
    }
  }, [location.pathname, location.search, navigate]);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener('devflow:open-quick-add', onOpen);
    return () => window.removeEventListener('devflow:open-quick-add', onOpen);
  }, []);

  // Show synced notification when offline tasks flush
  useEffect(() => {
    const onSynced = (e: Event) => {
      const detail = (e as CustomEvent<{ synced: number }>).detail;
      if (detail?.synced > 0) {
        showToast({ message: t('quickAdd.syncedToast', { count: detail.synced }) });
      }
    };
    window.addEventListener('devflow:offline-synced', onSynced);
    return () => window.removeEventListener('devflow:offline-synced', onSynced);
  }, [t]);

  const showToast = (next: UndoToastState) => {
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    setUndoToast(next);
    undoTimerRef.current = window.setTimeout(() => {
      setUndoToast(null);
      undoTimerRef.current = null;
    }, 5000);
  };

  useEffect(() => {
    return () => {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      recognitionRef.current?.stop();
    };
  }, []);

  const localPreview = useMemo(() => {
    if (!title.trim() || title.trim().length < 3) return null;
    const parsed = parseQuickTaskLocal(title, projects);
    const hasMeta =
      parsed.startPreset !== 'today' ||
      Boolean(parsed.startTime) ||
      Boolean(parsed.durationMinutes) ||
      Boolean(parsed.projectName) ||
      Boolean(parsed.priority);
    return hasMeta ? parsed : null;
  }, [title, projects]);

  const resetForm = () => {
    setTitle('');
    setStartPreset('today');
    setDetectedTime(null);
    setDurationMin(30);
    setPriority('medium');
    setProjectId('');
    setCategoryId('');
    setRecurrence('none');
    setShowMore(false);
    setVoiceError(null);
  };

  const handleSmartParse = async () => {
    if (!title.trim() || aiParsing) return;
    setAiParsing(true);
    try {
      const local = parseQuickTaskLocal(title, projects);
      let finalParsed = local;
      try {
        const res = await apiFetch<{ source: 'ai' | 'local'; parsed: typeof local | null }>('/api/tasks/parse-nl', {
          method: 'POST',
          body: JSON.stringify({ text: title, language: lang }),
        });
        if (res.source === 'ai' && res.parsed) {
          finalParsed = res.parsed;
        }
      } catch {
        // Fallback smoothly to local parser
      }
      setTitle(finalParsed.title);
      setStartPreset(finalParsed.startPreset);
      setDetectedTime(finalParsed.startTime);
      if (finalParsed.durationMinutes) setDurationMin(finalParsed.durationMinutes);
      if (finalParsed.priority) setPriority(finalParsed.priority);
      if (finalParsed.projectId) setProjectId(finalParsed.projectId);
    } finally {
      setAiParsing(false);
      inputRef.current?.focus();
    }
  };

  const toggleVoice = () => {
    setVoiceError(null);
    if (listening) {
      recognitionRef.current?.stop();
      setListening(false);
      return;
    }
    const Ctor = getSpeechCtor();
    if (!Ctor) {
      setVoiceError(t('quickAdd.voiceUnsupported'));
      return;
    }
    try {
      const rec = new Ctor();
      rec.lang = lang === 'fa' ? 'fa-IR' : 'en-US';
      rec.interimResults = false;
      rec.maxAlternatives = 1;
      rec.onresult = (e) => {
        const transcript = e.results?.[0]?.[0]?.transcript?.trim();
        if (transcript) {
          setTitle((prev) => (prev ? `${prev} ${transcript}` : transcript));
        }
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => setListening(false);
      recognitionRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setVoiceError(t('quickAdd.voiceUnsupported'));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = title.trim();
    if (!raw || submitting) return;

    setSubmitting(true);
    try {
      // Auto-apply local NL hints silently on submit so typing natural language works in 1 tap!
      const parsed = parseQuickTaskLocal(raw, projects);
      const effectiveTitle = localPreview ? parsed.title : raw;
      const effectivePreset = startPreset !== 'today' ? startPreset : parsed.startPreset;
      const effectiveTime = detectedTime || parsed.startTime;
      const effectiveDuration = durationMin !== 30 ? durationMin : parsed.durationMinutes || durationMin;
      const effectivePriority = priority !== 'medium' ? priority : parsed.priority || priority;
      const effectiveProject = projectId || parsed.projectId || null;

      const schedule = buildScheduledIso(effectivePreset, effectiveTime, effectiveDuration);
      const payload = {
        title: effectiveTitle,
        description: '',
        project_id: effectiveProject,
        category_id: categoryId || null,
        priority: effectivePriority,
        status: 'todo' as const,
        estimated_minutes: effectiveDuration,
        due_date: schedule.due_date,
        scheduled_start: schedule.scheduled_start,
        scheduled_end: schedule.scheduled_end,
        recurrence,
      };

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        const draft = enqueueOfflineTask(payload);
        setOpen(false);
        resetForm();
        showToast({ message: t('quickAdd.toastOffline'), offlineLocalId: draft.localId });
        window.dispatchEvent(new CustomEvent('devflow:tasks-changed'));
        return;
      }

      try {
        const res = await apiFetch<{ task: Task }>('/api/tasks', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setOpen(false);
        resetForm();
        showToast({
          message: t('quickAdd.toastAdded', { title: res.task.title }),
          taskId: res.task.id,
        });
        window.dispatchEvent(new CustomEvent('devflow:tasks-changed'));
      } catch (err) {
        if (isOfflineTaskError(err)) {
          const draft = enqueueOfflineTask(payload);
          setOpen(false);
          resetForm();
          showToast({ message: t('quickAdd.toastOffline'), offlineLocalId: draft.localId });
          window.dispatchEvent(new CustomEvent('devflow:tasks-changed'));
        }
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleUndo = async () => {
    if (!undoToast) return;
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    const snapshot = undoToast;
    setUndoToast(null);
    if (snapshot.offlineLocalId) {
      removeOfflineTask(snapshot.offlineLocalId);
      window.dispatchEvent(new CustomEvent('devflow:tasks-changed'));
      return;
    }
    if (snapshot.taskId) {
      try {
        await apiFetch(`/api/tasks/${snapshot.taskId}`, { method: 'DELETE' });
        window.dispatchEvent(new CustomEvent('devflow:tasks-changed'));
      } catch {
        // ignore if already deleted
      }
    }
  };

  // Shift FAB upward if MiniTimerBar is visible on mobile
  const miniTimerVisible = Boolean(active) && !location.pathname.startsWith('/focus');

  return (
    <>
      {/* Global Floating Action Button (always accessible on mobile, subtle bottom-end on desktop) */}
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={t('quickAdd.fabAria')}
        className="focus-ring accent-btn fixed end-4 z-40 h-14 w-14 rounded-2xl flex items-center justify-center text-white shadow-2xl cursor-pointer md:bottom-6 md:end-6 md:h-13 md:w-13"
        style={{
          bottom: !isMobile
            ? undefined
            : `calc(${miniTimerVisible ? '8.5rem' : '4.75rem'} + env(safe-area-inset-bottom, 0px))`,
        }}
      >
        <Plus className="h-6 w-6" />
      </button>

      {/* 5-second Undo Toast */}
      {undoToast && (
        <div
          role="status"
          className="fixed inset-x-4 md:inset-x-auto md:start-1/2 md:-translate-x-1/2 z-50 flex items-center justify-between gap-4 rounded-2xl border border-cyan-400/35 bg-[#0A162B]/98 px-4 py-3 text-sm text-white shadow-2xl"
          style={{
            bottom: !isMobile
              ? '1.5rem'
              : `calc(${miniTimerVisible ? '9rem' : '5rem'} + env(safe-area-inset-bottom, 0px))`,
          }}
        >
          <span className="truncate font-medium">{undoToast.message}</span>
          {(undoToast.taskId || undoToast.offlineLocalId) && (
            <button
              type="button"
              onClick={() => void handleUndo()}
              className="inline-flex items-center gap-1.5 rounded-xl bg-cyan-400/20 border border-cyan-400/35 px-3 py-1.5 text-xs font-semibold text-cyan-200 hover:bg-cyan-400/30 min-h-[36px] shrink-0 cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
              <span>{t('quickAdd.undo')}</span>
            </button>
          )}
        </div>
      )}

      {/* Quick Add Bottom Sheet */}
      {open && (
        <div className="fixed inset-0 z-50 flex items-end md:items-center justify-center bg-black/70 backdrop-blur-sm">
          <div className="fixed inset-0" onClick={() => setOpen(false)} />
          <div className="relative z-10 w-full md:max-w-lg rounded-t-3xl md:rounded-2xl surface-solid border-t md:border border-white/15 p-5 pb-safe shadow-2xl animate-sheet-up max-h-[90vh] overflow-y-auto">
            {/* Sheet grab handle (mobile) */}
            <div className="md:hidden mx-auto mb-3 h-1 w-10 rounded-full bg-white/20" />

            <div className="flex items-center justify-between mb-4">
              <h2 className="text-base font-semibold text-white">{t('quickAdd.title')}</h2>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t('common.close')}
                className="h-11 w-11 -me-2 rounded-xl flex items-center justify-center text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Field 1: Title (autofocus + Voice + AI NL parse) */}
              <div className="space-y-2">
                <div className="flex items-center gap-2 rounded-2xl bg-white/[0.05] border border-white/[0.12] px-3 py-1.5 focus-within:border-cyan-400/60">
                  <input
                    ref={inputRef}
                    type="text"
                    required
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder={t('quickAdd.titlePlaceholder')}
                    className="flex-1 bg-transparent py-2 text-[15px] text-white placeholder:text-slate-400 outline-none min-w-0"
                  />
                  {speechSupported && (
                    <button
                      type="button"
                      onClick={toggleVoice}
                      aria-label={listening ? t('quickAdd.voiceListening') : t('quickAdd.voiceStart')}
                      className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                        listening
                          ? 'bg-rose-500/25 text-rose-300 animate-pulse'
                          : 'text-slate-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      {listening ? <MicOff className="h-5 w-5" /> : <Mic className="h-5 w-5" />}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!title.trim() || aiParsing}
                    onClick={() => void handleSmartParse()}
                    title={t('quickAdd.smartParse')}
                    aria-label={t('quickAdd.smartParse')}
                    className="h-11 w-11 rounded-xl flex items-center justify-center shrink-0 text-cyan-300 hover:bg-cyan-400/15 disabled:opacity-40 cursor-pointer"
                  >
                    <Sparkles className={`h-5 w-5 ${aiParsing ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                {voiceError && <p className="text-xs text-rose-300">{voiceError}</p>}

                {/* Live NL parse preview chips */}
                {localPreview && (
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-cyan-200">
                    <span className="text-slate-400">{t('quickAdd.detectedPrefix')}</span>
                    <span className="rounded-lg bg-cyan-400/10 border border-cyan-400/25 px-2 py-0.5">
                      {t(`quickAdd.start${localPreview.startPreset[0].toUpperCase()}${localPreview.startPreset.slice(1)}`)}
                      {localPreview.startTime ? ` ${formatDigits(localPreview.startTime)}` : ''}
                    </span>
                    {localPreview.durationMinutes && (
                      <span className="rounded-lg bg-violet-400/10 border border-violet-400/25 px-2 py-0.5">
                        {formatDigits(localPreview.durationMinutes)}
                        {t('common.minUnit')}
                      </span>
                    )}
                    {localPreview.projectName && (
                      <span className="rounded-lg bg-blue-400/10 border border-blue-400/25 px-2 py-0.5">
                        {localPreview.projectName}
                      </span>
                    )}
                  </div>
                )}
              </div>

              {/* Field 2: Start time (single-tap Now / Today / Tomorrow) */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-400">{t('quickAdd.startLabel')}</label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      ['now', t('quickAdd.startNow')],
                      ['today', t('quickAdd.startToday')],
                      ['tomorrow', t('quickAdd.startTomorrow')],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setStartPreset(val)}
                      className={`min-h-[44px] rounded-xl text-sm font-medium border transition-colors cursor-pointer ${
                        startPreset === val
                          ? 'bg-cyan-400/20 border-cyan-400/50 text-cyan-100'
                          : 'bg-white/[0.04] border-white/[0.09] text-slate-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Field 3: Duration (single-tap 15 / 30 / 60 / 90 min) */}
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-400">{t('quickAdd.durationLabel')}</label>
                <div className="grid grid-cols-4 gap-2">
                  {DURATION_PRESETS.map((min) => (
                    <button
                      key={min}
                      type="button"
                      onClick={() => setDurationMin(min)}
                      className={`min-h-[44px] rounded-xl text-sm font-mono tabular-nums font-medium border transition-colors cursor-pointer ${
                        durationMin === min
                          ? 'bg-violet-500/25 border-violet-400/50 text-white'
                          : 'bg-white/[0.04] border-white/[0.09] text-slate-300 hover:bg-white/[0.08]'
                      }`}
                    >
                      {t('quickAdd.durationOption', { min })}
                    </button>
                  ))}
                </div>
              </div>

              {/* Expandable More Options */}
              <button
                type="button"
                onClick={() => setShowMore((v) => !v)}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl text-xs font-medium text-slate-300 hover:text-white hover:bg-white/[0.04] transition-colors cursor-pointer"
              >
                <span>{showMore ? t('quickAdd.lessOptions') : t('quickAdd.moreOptions')}</span>
                {showMore ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
              </button>

              {showMore && (
                <div className="grid grid-cols-2 gap-3 pt-1 border-t border-white/[0.07]">
                  <div className="space-y-1">
                    <label className="text-xs text-slate-400">{t('common.priority')}</label>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value as 'low' | 'medium' | 'high' | 'urgent')}
                      className="min-h-[44px] w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 text-sm text-white"
                    >
                      <option value="low">{t('priorities.low')}</option>
                      <option value="medium">{t('priorities.medium')}</option>
                      <option value="high">{t('priorities.high')}</option>
                      <option value="urgent">{t('priorities.urgent')}</option>
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-slate-400">{t('common.category')}</label>
                    <select
                      value={categoryId}
                      onChange={(e) => setCategoryId(e.target.value)}
                      className="min-h-[44px] w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 text-sm text-white"
                    >
                      <option value="">{t('app.general')}</option>
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {getCategoryLabel(c.name, lang)}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-slate-400">{t('common.project')}</label>
                    <select
                      value={projectId}
                      onChange={(e) => setProjectId(e.target.value)}
                      className="min-h-[44px] w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 text-sm text-white"
                    >
                      <option value="">{t('app.general')}</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="space-y-1">
                    <label className="text-xs text-slate-400">{t('tasks.recurrenceLabel')}</label>
                    <select
                      value={recurrence}
                      onChange={(e) =>
                        setRecurrence(e.target.value as 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly')
                      }
                      className="min-h-[44px] w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 text-sm text-white"
                    >
                      <option value="none">{t('recurrence.none')}</option>
                      <option value="daily">{t('recurrence.daily')}</option>
                      <option value="weekly">{t('recurrence.weekly')}</option>
                      <option value="monthly">{t('recurrence.monthly')}</option>
                      <option value="yearly">{t('recurrence.yearly')}</option>
                    </select>
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting || !title.trim()}
                className="focus-ring accent-btn w-full min-h-[48px] rounded-2xl text-[15px] font-semibold text-white disabled:opacity-50 cursor-pointer"
              >
                {submitting ? t('common.saving') : t('quickAdd.saveTask')}
              </button>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
