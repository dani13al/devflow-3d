import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Circle, Plus, Trash2, X, Link2, History } from 'lucide-react';
import { useI18n } from '../context/I18nContext';
import { apiFetch } from '../lib/api';
import { getCategoryLabel } from '../lib/i18n';
import type { Subtask, Task, TaskStatusHistoryItem } from '../types';

interface Props {
  task: Task;
  allTasks: Task[];
  onClose: () => void;
  onUpdated: () => Promise<void>;
}

export function TaskDetailModal({ task, allTasks, onClose, onUpdated }: Props) {
  const { t, lang, formatNumber, formatMinutes, formatDate, formatTime } = useI18n();
  const [subtasks, setSubtasks] = useState<Subtask[]>([]);
  const [deps, setDeps] = useState<Array<{ id: string; title: string; status: string; priority: string }>>([]);
  const [history, setHistory] = useState<TaskStatusHistoryItem[]>([]);
  const [newSub, setNewSub] = useState('');
  const [depId, setDepId] = useState('');
  const [notes, setNotes] = useState(task.notes || '');
  const [savingNotes, setSavingNotes] = useState(false);

  const load = useCallback(async () => {
    const [sRes, dRes, hRes] = await Promise.all([
      apiFetch<{ subtasks: Subtask[] }>(`/api/tasks/${task.id}/subtasks`),
      apiFetch<{ dependencies: Array<{ id: string; title: string; status: string; priority: string }> }>(
        `/api/tasks/${task.id}/dependencies`,
      ),
      apiFetch<{ statusHistory: TaskStatusHistoryItem[] }>(`/api/tasks/${task.id}/history`),
    ]);
    setSubtasks(sRes.subtasks);
    setDeps(dRes.dependencies);
    setHistory(hRes.statusHistory);
  }, [task.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddSubtask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSub.trim()) return;
    await apiFetch(`/api/tasks/${task.id}/subtasks`, {
      method: 'POST',
      body: JSON.stringify({ title: newSub.trim() }),
    });
    setNewSub('');
    await load();
    await onUpdated();
  };

  const handleToggleSub = async (sub: Subtask) => {
    await apiFetch(`/api/subtasks/${sub.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_done: !sub.is_done }),
    });
    await load();
    await onUpdated();
  };

  const handleDeleteSub = async (subId: string) => {
    await apiFetch(`/api/subtasks/${subId}`, { method: 'DELETE' });
    await load();
    await onUpdated();
  };

  const handleAddDep = async () => {
    if (!depId) return;
    await apiFetch(`/api/tasks/${task.id}/dependencies`, {
      method: 'POST',
      body: JSON.stringify({ depends_on_task_id: depId }),
    });
    setDepId('');
    await load();
  };

  const handleRemoveDep = async (id: string) => {
    await apiFetch(`/api/tasks/${task.id}/dependencies/${id}`, { method: 'DELETE' });
    await load();
  };

  const handleSaveNotes = async () => {
    setSavingNotes(true);
    try {
      await apiFetch(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ notes }),
      });
      await onUpdated();
    } finally {
      setSavingNotes(false);
    }
  };

  const doneCount = subtasks.filter((s) => s.is_done).length;
  const pct = subtasks.length > 0 ? Math.round((doneCount / subtasks.length) * 100) : task.status === 'done' ? 100 : 0;
  const candidates = allTasks.filter((tk) => tk.id !== task.id && !deps.some((d) => d.id === tk.id));

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div className="surface-solid w-full max-w-2xl max-h-[90vh] rounded-2xl p-6 overflow-y-auto space-y-6">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold text-white">{task.title}</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {t('taskDetail.metaLine', {
                project: task.project_name || t('app.general'),
                category: task.category_name ? getCategoryLabel(task.category_name, lang) : t('app.uncategorized'),
                minutes: formatMinutes(task.estimated_minutes),
                recurrence: t(`recurrence.${task.recurrence || 'none'}`),
              })}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close')}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Subtasks Checklist */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">
              {t('taskDetail.subtasksHeading', { done: doneCount, total: subtasks.length })}
            </h3>
            <span className="text-xs font-mono text-cyan-400 tabular-nums">{formatNumber(pct)}%</span>
          </div>
          <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
            <div className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all" style={{ width: `${pct}%` }} />
          </div>
          <form onSubmit={handleAddSubtask} className="flex gap-2">
            <input
              type="text"
              value={newSub}
              onChange={(e) => setNewSub(e.target.value)}
              placeholder={t('taskDetail.addChecklistPlaceholder')}
              className="flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white focus-ring"
            />
            <button type="submit" className="accent-btn inline-flex items-center gap-1 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer">
              <Plus className="h-3.5 w-3.5" />
              {t('common.add')}
            </button>
          </form>
          <div className="space-y-1.5">
            {subtasks.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-3 py-2">
                <button type="button" onClick={() => void handleToggleSub(s)} className="flex items-center gap-2 text-start cursor-pointer">
                  {s.is_done ? (
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                  ) : (
                    <Circle className="h-4 w-4 text-slate-500 shrink-0" />
                  )}
                  <span className={`text-xs ${s.is_done ? 'line-through text-slate-500' : 'text-slate-100'}`}>{s.title}</span>
                </button>
                <button
                  type="button"
                  aria-label={t('common.delete')}
                  onClick={() => void handleDeleteSub(s.id)}
                  className="text-slate-500 hover:text-rose-400 p-1 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>

        {/* Dependencies */}
        <section className="space-y-3 border-t border-white/[0.07] pt-4">
          <h3 className="text-sm font-semibold text-white inline-flex items-center gap-1.5">
            <Link2 className="h-4 w-4 text-violet-400" />
            {t('taskDetail.dependenciesHeading')}
          </h3>
          <div className="flex gap-2">
            <select
              value={depId}
              onChange={(e) => setDepId(e.target.value)}
              className="flex-1 rounded-lg bg-[#0C1426] border border-white/10 px-3 py-2 text-xs text-white"
            >
              <option value="">{t('taskDetail.selectPrerequisite')}</option>
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => void handleAddDep()}
              className="rounded-lg border border-white/15 bg-white/[0.05] px-3 py-2 text-xs text-white hover:bg-white/[0.1] cursor-pointer"
            >
              {t('taskDetail.linkBtn')}
            </button>
          </div>
          {deps.length > 0 && (
            <ul className="space-y-1.5">
              {deps.map((d) => (
                <li key={d.id} className="flex items-center justify-between text-xs bg-white/[0.03] rounded-lg px-3 py-2">
                  <span className={d.status === 'done' ? 'line-through text-emerald-400' : 'text-amber-300'}>
                    {d.title} ({t(`statuses.${d.status}`)})
                  </span>
                  <button
                    type="button"
                    aria-label={t('common.delete')}
                    onClick={() => void handleRemoveDep(d.id)}
                    className="text-slate-500 hover:text-rose-400 cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Notes */}
        <section className="space-y-2 border-t border-white/[0.07] pt-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">{t('taskDetail.notesHeading')}</h3>
            <button
              type="button"
              disabled={savingNotes}
              onClick={() => void handleSaveNotes()}
              className="text-xs text-cyan-400 hover:underline disabled:opacity-50 cursor-pointer"
            >
              {savingNotes ? t('common.saving') : t('taskDetail.saveNotes')}
            </button>
          </div>
          <textarea
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t('taskDetail.notesPlaceholder')}
            className="w-full rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white focus-ring"
          />
        </section>

        {/* Status History */}
        <section className="space-y-2 border-t border-white/[0.07] pt-4">
          <h3 className="text-sm font-semibold text-white inline-flex items-center gap-1.5">
            <History className="h-4 w-4 text-cyan-400" />
            {t('taskDetail.historyHeading')}
          </h3>
          <div className="space-y-1.5 max-h-36 overflow-y-auto">
            {history.length === 0 ? (
              <p className="text-xs text-slate-400">{t('taskDetail.noTransitions')}</p>
            ) : (
              history.map((h) => {
                const dt = new Date(h.created_at);
                const fromLabel = h.from_status ? t(`statuses.${h.from_status}`) : t('statuses.new');
                const toLabel = t(`statuses.${h.to_status}`);
                return (
                  <div key={h.id} className="text-xs flex items-center justify-between gap-2 text-slate-400">
                    <span>{h.note || `${fromLabel} → ${toLabel}`}</span>
                    <span className="font-mono text-[11px] tabular-nums shrink-0">
                      {formatDate(dt)} · {formatTime(dt)}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
