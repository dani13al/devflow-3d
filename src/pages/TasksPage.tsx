import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Calendar, Check, FileStack, LayoutGrid, List, ListChecks, Pencil, Play, Plus, Search, Tag, Trash2, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { getCategoryLabel, translateXpReason } from '../lib/i18n';
import { getSaturdayFirstDayIndex } from '../lib/jalali';
import { cacheTasksSnapshot, getCachedTasksSnapshot } from '../lib/offlineQueue';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { useTimer } from '../context/TimerContext';
import { LocalizedDatePicker } from '../components/LocalizedDatePicker';
import { TaskDetailModal } from '../components/TaskDetailModal';
import type { Project, Task, TaskCategory, TaskPriority, TaskStatus, TaskTemplate, User } from '../types';

const STATUS_IDS: TaskStatus[] = ['todo', 'in_progress', 'review', 'done'];

const PRIORITY_COLORS: Record<TaskPriority, string> = {
  low: 'text-slate-400',
  medium: 'text-blue-300',
  high: 'text-amber-300',
  urgent: 'text-rose-300',
};

const WEEKDAY_KEYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;

export function TasksPage() {
  const { updateLocalUser } = useAuth();
  const { t, lang, calendar, formatDate, formatDateShort, formatNumber, formatMinutes, translateError } = useI18n();
  const { startTimer } = useTimer();
  const navigate = useNavigate();

  const [tasks, setTasks] = useState<Task[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [categories, setCategories] = useState<TaskCategory[]>([]);
  const [templates, setTemplates] = useState<TaskTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'list' | 'board' | 'calendar'>('list');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('');
  const [projectFilter, setProjectFilter] = useState('');

  const [modalOpen, setModalOpen] = useState(false);
  const [detailTask, setDetailTask] = useState<Task | null>(null);
  const [catModalOpen, setCatModalOpen] = useState(false);
  const [tplModalOpen, setTplModalOpen] = useState(false);
  const [newCatName, setNewCatName] = useState('');
  const [newCatColor, setNewCatColor] = useState('#8B5CF6');
  const [newTplName, setNewTplName] = useState('');
  const [newTplTitle, setNewTplTitle] = useState('');
  const [newTplSubtasks, setNewTplSubtasks] = useState('');
  const [editing, setEditing] = useState<Task | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Form state
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [projectId, setProjectId] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('medium');
  const [status, setStatus] = useState<TaskStatus>('todo');
  const [estimatedMinutes, setEstimatedMinutes] = useState(45);
  const [recurrence, setRecurrence] = useState<'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom'>('none');
  const [recurrenceDays, setRecurrenceDays] = useState<number[]>([1, 3, 5]);
  const [reminderBefore, setReminderBefore] = useState(10);
  const [dueDate, setDueDate] = useState('');
  const [tagsInput, setTagsInput] = useState('');

  const orderedWeekdays = calendar === 'jalali' ? [6, 0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5, 6];

  const loadData = useCallback(async () => {
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set('status', statusFilter);
      if (priorityFilter) qs.set('priority', priorityFilter);
      if (projectFilter) qs.set('project_id', projectFilter);
      if (search.trim()) qs.set('q', search.trim());

      const [tRes, pRes, cRes, tplRes] = await Promise.all([
        apiFetch<{ tasks: Task[] }>(`/api/tasks?${qs.toString()}`),
        apiFetch<{ projects: Project[] }>('/api/projects'),
        apiFetch<{ categories: TaskCategory[] }>('/api/categories'),
        apiFetch<{ templates: TaskTemplate[] }>('/api/templates'),
      ]);
      setTasks(tRes.tasks);
      setProjects(pRes.projects);
      setCategories(cRes.categories);
      setTemplates(tplRes.templates);
      if (!statusFilter && !priorityFilter && !projectFilter && !search.trim()) {
        cacheTasksSnapshot(tRes.tasks);
      }
    } catch {
      const cached = getCachedTasksSnapshot();
      if (cached.length > 0) setTasks(cached);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, priorityFilter, projectFilter, search]);

  useEffect(() => {
    const id = window.setTimeout(() => void loadData(), 120);
    return () => window.clearTimeout(id);
  }, [loadData]);

  useEffect(() => {
    const onRefresh = () => void loadData();
    window.addEventListener('devflow:tasks-changed', onRefresh);
    return () => window.removeEventListener('devflow:tasks-changed', onRefresh);
  }, [loadData]);

  const openCreate = (defaultStatus: TaskStatus = 'todo') => {
    setEditing(null);
    setTitle('');
    setDescription('');
    setProjectId(projects[0]?.id || '');
    setCategoryId(categories[0]?.id || '');
    setPriority('medium');
    setStatus(defaultStatus);
    setEstimatedMinutes(45);
    setRecurrence('none');
    setRecurrenceDays([1, 3, 5]);
    setReminderBefore(10);
    setDueDate(new Date().toISOString().slice(0, 10));
    setTagsInput('');
    setFormError(null);
    setModalOpen(true);
  };

  const openEdit = (task: Task) => {
    setEditing(task);
    setTitle(task.title);
    setDescription(task.description);
    setProjectId(task.project_id || '');
    setCategoryId(task.category_id || '');
    setPriority(task.priority);
    setStatus(task.status);
    setEstimatedMinutes(task.estimated_minutes);
    setRecurrence(task.recurrence || 'none');
    setRecurrenceDays(Array.isArray(task.recurrence_days) && task.recurrence_days.length > 0 ? task.recurrence_days : [1, 3, 5]);
    setReminderBefore(task.reminder_minutes_before ?? 10);
    setDueDate(task.due_date || '');
    setTagsInput((task.tags || []).join(', '));
    setFormError(null);
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const payload = {
      title,
      description,
      project_id: projectId || null,
      category_id: categoryId || null,
      priority,
      status,
      estimated_minutes: Number(estimatedMinutes) || 45,
      recurrence,
      recurrence_days: recurrence === 'custom' ? recurrenceDays : [],
      reminder_minutes_before: Number(reminderBefore) || 10,
      due_date: dueDate || null,
      tags: tagsInput
        .split(',')
        .map((tg) => tg.trim())
        .filter(Boolean)
        .slice(0, 6),
    };
    try {
      if (editing) {
        const res = await apiFetch<{ task: Task; awardedXp: number; xpBlockedReason?: string | null; user?: User }>(
          `/api/tasks/${editing.id}`,
          {
            method: 'PATCH',
            body: JSON.stringify(payload),
          },
        );
        if (res.user) updateLocalUser(res.user);
        if (res.awardedXp > 0) setNotice(t('tasks.taskCompletedXp', { xp: formatNumber(res.awardedXp) }));
        else if (res.xpBlockedReason) setNotice(translateXpReason(res.xpBlockedReason, lang));
      } else {
        const res = await apiFetch<{ task: Task; awardedXp?: number; xpBlockedReason?: string | null }>('/api/tasks', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        if (res.xpBlockedReason) setNotice(`${t('tasks.taskCreated')} · ${translateXpReason(res.xpBlockedReason, lang)}`);
        else if ((res.awardedXp || 0) > 0) setNotice(`${t('tasks.taskCreated')} · +${formatNumber(res.awardedXp || 0)} ${t('app.xp')}`);
        else setNotice(t('tasks.taskCreated'));
      }
      setModalOpen(false);
      await loadData();
    } catch (err) {
      setFormError(translateError(err));
    }
  };

  const handleQuickStatus = async (task: Task, nextStatus: TaskStatus) => {
    try {
      const res = await apiFetch<{ task: Task; awardedXp: number; xpBlockedReason?: string | null; user?: User }>(
        `/api/tasks/${task.id}`,
        {
          method: 'PATCH',
          body: JSON.stringify({ status: nextStatus }),
        },
      );
      if (res.user) updateLocalUser(res.user);
      if (res.awardedXp > 0) setNotice(t('tasks.quickCompletedXp', { title: task.title, xp: formatNumber(res.awardedXp) }));
      else if (res.xpBlockedReason) setNotice(t('tasks.quickDoneBlocked', { title: task.title, reason: translateXpReason(res.xpBlockedReason, lang) }));
      await loadData();
    } catch (err) {
      setNotice(translateError(err));
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    await apiFetch('/api/categories', { method: 'POST', body: JSON.stringify({ name: newCatName.trim(), color: newCatColor }) });
    setNewCatName('');
    await loadData();
  };

  const handleAddTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTplName.trim() || !newTplTitle.trim()) return;
    await apiFetch('/api/templates', {
      method: 'POST',
      body: JSON.stringify({
        name: newTplName.trim(),
        title: newTplTitle.trim(),
        subtasks: newTplSubtasks.split('\n').map((s) => s.trim()).filter(Boolean),
      }),
    });
    setNewTplName('');
    setNewTplTitle('');
    setNewTplSubtasks('');
    await loadData();
  };

  const handleUseTemplate = async (id: string) => {
    await apiFetch(`/api/templates/${id}/instantiate`, { method: 'POST' });
    setTplModalOpen(false);
    setNotice(t('tasks.taskFromTemplate'));
    await loadData();
  };

  const handleDelete = async (task: Task) => {
    await apiFetch(`/api/tasks/${task.id}`, { method: 'DELETE' });
    setNotice(t('tasks.taskDeleted'));
    await loadData();
  };

  const handleFocus = async (task: Task) => {
    await startTimer({
      task_id: task.id,
      project_id: task.project_id,
      mode: 'deep_work',
      target_seconds: Math.max(15, Math.min(90, task.estimated_minutes || 45)) * 60,
    });
    navigate('/focus');
  };

  const buildCalendarDays = () => {
    const base = new Date();
    if (calendar === 'jalali') {
      const satOff = getSaturdayFirstDayIndex(base);
      base.setUTCDate(base.getUTCDate() - satOff);
    }
    return Array.from({ length: 7 }, (_, i) => {
      const d = new Date(base.getTime());
      d.setUTCDate(d.getUTCDate() + i);
      return d;
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{t('tasks.title')}</h1>
          <p className="text-sm text-slate-400">{t('tasks.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setCatModalOpen(true)}
            className="glass-panel inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-400/40 cursor-pointer"
          >
            <Tag className="h-3.5 w-3.5" />
            <span>{t('tasks.categoriesBtn')}</span>
          </button>
          <button
            type="button"
            onClick={() => setTplModalOpen(true)}
            className="glass-panel inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-medium text-slate-200 hover:border-cyan-400/40 cursor-pointer"
          >
            <FileStack className="h-3.5 w-3.5" />
            <span>{t('tasks.templatesBtn')}</span>
          </button>
          <button
            type="button"
            onClick={() => openCreate('todo')}
            className="focus-ring accent-btn inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            <span>{t('tasks.newTask')}</span>
          </button>
        </div>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-cyan-400/25 bg-cyan-400/10 px-4 py-2.5 text-xs text-cyan-200">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label={t('common.dismiss')} className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="glass-panel rounded-2xl p-4 flex flex-col lg:flex-row items-stretch lg:items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute start-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('tasks.searchPlaceholder')}
            className="focus-ring w-full rounded-lg bg-white/[0.04] border border-white/[0.09] ps-9 pe-3 py-2 text-sm text-white placeholder:text-slate-500"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label={t('common.status')}
            className="focus-ring rounded-lg bg-[#0C1426] border border-white/[0.1] px-3 py-2 text-xs text-slate-200"
          >
            <option value="">{t('tasks.allStatuses')}</option>
            {STATUS_IDS.map((sid) => (
              <option key={sid} value={sid}>
                {t(`statuses.${sid}`)}
              </option>
            ))}
          </select>

          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            aria-label={t('common.priority')}
            className="focus-ring rounded-lg bg-[#0C1426] border border-white/[0.1] px-3 py-2 text-xs text-slate-200"
          >
            <option value="">{t('tasks.allPriorities')}</option>
            <option value="urgent">{t('priorities.urgent')}</option>
            <option value="high">{t('priorities.high')}</option>
            <option value="medium">{t('priorities.medium')}</option>
            <option value="low">{t('priorities.low')}</option>
          </select>

          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            aria-label={t('common.project')}
            className="focus-ring rounded-lg bg-[#0C1426] border border-white/[0.1] px-3 py-2 text-xs text-slate-200"
          >
            <option value="">{t('tasks.allProjects')}</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
              </option>
            ))}
          </select>

          <div className="flex items-center p-1 rounded-lg bg-white/[0.05] border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setView('list')}
              aria-label={t('tasks.listView')}
              className={`p-1.5 rounded-md cursor-pointer ${view === 'list' ? 'bg-white/[0.14] text-white' : 'text-slate-400'}`}
            >
              <List className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setView('board')}
              aria-label={t('tasks.boardView')}
              className={`p-1.5 rounded-md cursor-pointer ${view === 'board' ? 'bg-white/[0.14] text-white' : 'text-slate-400'}`}
            >
              <LayoutGrid className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => setView('calendar')}
              aria-label={t('tasks.calendarView')}
              className={`p-1.5 rounded-md cursor-pointer ${view === 'calendar' ? 'bg-white/[0.14] text-white' : 'text-slate-400'}`}
            >
              <Calendar className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="space-y-3 animate-pulse">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-16 rounded-xl bg-white/[0.04]" />
          ))}
        </div>
      ) : tasks.length === 0 ? (
        <div className="glass-panel rounded-2xl p-12 text-center space-y-3">
          <p className="text-base font-medium text-white">{t('tasks.emptyTitle')}</p>
          <p className="text-sm text-slate-400">{t('tasks.emptySubtitle')}</p>
          <button
            type="button"
            onClick={() => openCreate('todo')}
            className="mt-2 inline-flex items-center gap-2 rounded-lg bg-white/10 px-4 py-2 text-xs font-medium text-white hover:bg-white/15 cursor-pointer"
          >
            <Plus className="h-4 w-4" />
            {t('tasks.addFirst')}
          </button>
        </div>
      ) : view === 'list' ? (
        <div className="glass-panel rounded-2xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-start border-collapse">
              <thead>
                <tr className="border-b border-white/[0.07] text-xs font-medium text-slate-400">
                  <th className="py-3 ps-5 pe-3 text-start">{t('tasks.colTask')}</th>
                  <th className="py-3 px-3 text-start">{t('tasks.colStatus')}</th>
                  <th className="py-3 px-3 text-start">{t('tasks.colPriority')}</th>
                  <th className="py-3 px-3 text-start">{t('tasks.colDue')}</th>
                  <th className="py-3 px-3 text-end">{t('tasks.colEstimate')}</th>
                  <th className="py-3 ps-3 pe-5 text-end">{t('tasks.colActions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-sm">
                {tasks.map((task) => (
                  <tr key={task.id} className="hover:bg-white/[0.025] transition-colors">
                    <td className="py-3.5 ps-5 pe-3 min-w-[240px]">
                      <div className="flex items-start gap-3">
                        <button
                          type="button"
                          onClick={() =>
                            void handleQuickStatus(task, task.status === 'done' ? 'todo' : 'done')
                          }
                          aria-label={t('tasks.toggleCompletionAria', { title: task.title })}
                          className={`mt-0.5 h-5 w-5 rounded-md border flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                            task.status === 'done'
                              ? 'bg-cyan-400/20 border-cyan-400 text-cyan-300'
                              : 'border-white/25 hover:border-cyan-400'
                          }`}
                        >
                          {task.status === 'done' && <Check className="h-3.5 w-3.5" />}
                        </button>
                        <div className="min-w-0">
                          <p
                            className={`font-medium truncate max-w-[340px] ${
                              task.status === 'done' ? 'line-through text-slate-500' : 'text-slate-100'
                            }`}
                          >
                            {task.title}
                          </p>
                          <p className="text-xs text-slate-400 mt-0.5">
                            {task.project_name || t('app.general')}
                            {task.category_name ? ` · ${getCategoryLabel(task.category_name, lang)}` : ''}
                            {(task.subtask_total || 0) > 0
                              ? ` · ${t('tasks.subtasksCount', { done: task.subtask_done || 0, total: task.subtask_total || 0 })}`
                              : ''}
                            {` · +${formatNumber(task.xp_reward)} ${t('app.xp')}`}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <select
                        value={task.status}
                        onChange={(e) => void handleQuickStatus(task, e.target.value as TaskStatus)}
                        aria-label={t('tasks.changeStatusAria', { title: task.title })}
                        className="rounded-md bg-[#0C1426] border border-white/[0.1] px-2.5 py-1 text-xs text-slate-200"
                      >
                        {STATUS_IDS.map((sid) => (
                          <option key={sid} value={sid}>
                            {t(`statuses.${sid}`)}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className={`py-3.5 px-3 text-xs font-medium whitespace-nowrap ${PRIORITY_COLORS[task.priority]}`}>
                      {t(`priorities.${task.priority}`)}
                    </td>
                    <td className="py-3.5 px-3 font-mono tabular-nums text-xs text-slate-400 whitespace-nowrap">
                      {task.due_date ? formatDate(task.due_date) : '—'}
                    </td>
                    <td className="py-3.5 px-3 font-mono tabular-nums text-xs text-slate-300 text-end whitespace-nowrap">
                      {task.actual_minutes > 0 ? `${formatNumber(task.actual_minutes)}/` : ''}
                      {formatMinutes(task.estimated_minutes)}
                    </td>
                    <td className="py-3.5 ps-3 pe-5 text-end whitespace-nowrap">
                      <div className="inline-flex items-center gap-1">
                        {task.status !== 'done' && (
                          <button
                            type="button"
                            onClick={() => void handleFocus(task)}
                            title={t('tasks.startFocusTitle')}
                            className="p-1.5 rounded-lg text-cyan-300 hover:bg-cyan-400/15 cursor-pointer"
                          >
                            <Play className="h-4 w-4 rtl-flip" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setDetailTask(task)}
                          title={t('tasks.detailsTitle')}
                          className="p-1.5 rounded-lg text-violet-300 hover:bg-violet-500/15 cursor-pointer"
                        >
                          <ListChecks className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openEdit(task)}
                          title={t('tasks.editTitle')}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.08] cursor-pointer"
                        >
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(task)}
                          title={t('tasks.deleteTitle')}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : view === 'calendar' ? (
        <div className="glass-panel rounded-2xl p-5 grid sm:grid-cols-2 lg:grid-cols-7 gap-3">
          {buildCalendarDays().map((d) => {
            const iso = d.toISOString().slice(0, 10);
            const dayKey = WEEKDAY_KEYS[d.getUTCDay()];
            const dayItems = tasks.filter((tk) => (tk.due_date || tk.scheduled_start?.slice(0, 10)) === iso);
            return (
              <div key={iso} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3 space-y-2 min-h-[160px]">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-white">{t(`weekdays.${dayKey}`)}</span>
                  <span className="font-mono text-slate-400 tabular-nums">{formatDateShort(iso)}</span>
                </div>
                {dayItems.length === 0 ? (
                  <p className="text-[11px] text-slate-500">{t('tasks.noTasksDay')}</p>
                ) : (
                  dayItems.map((tk) => (
                    <button
                      key={tk.id}
                      type="button"
                      onClick={() => setDetailTask(tk)}
                      className="w-full text-start rounded-lg bg-white/[0.04] hover:bg-white/[0.08] p-2 text-xs text-slate-100 cursor-pointer"
                    >
                      <p className={`truncate font-medium ${tk.status === 'done' ? 'line-through text-slate-500' : ''}`}>{tk.title}</p>
                      <p className="text-[10px] text-slate-400">{formatMinutes(tk.estimated_minutes)} · {t(`priorities.${tk.priority}`)}</p>
                    </button>
                  ))
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid sm:grid-cols-2 xl:grid-cols-4 gap-4 items-start">
          {STATUS_IDS.map((sid) => {
            const colTasks = tasks.filter((tk) => tk.status === sid);
            const colLabel = t(`statuses.${sid}`);
            return (
              <div key={sid} className="glass-panel rounded-2xl p-4 space-y-3">
                <div className="flex items-center justify-between pb-1 border-b border-white/[0.06]">
                  <span className="text-sm font-semibold text-white">{colLabel}</span>
                  <span className="font-mono tabular-nums text-xs text-slate-400">{formatNumber(colTasks.length)}</span>
                </div>
                <div className="space-y-3">
                  {colTasks.map((task) => (
                    <div key={task.id} className="rounded-xl bg-white/[0.035] p-3.5 space-y-2.5 border border-white/[0.06]">
                      <div className="space-y-1">
                        <p className="text-sm font-medium text-slate-100 leading-snug">{task.title}</p>
                        <p className="text-xs text-slate-400">
                          {task.project_name || t('app.general')} ·{' '}
                          <span className={PRIORITY_COLORS[task.priority]}>{t(`priorities.${task.priority}`)}</span> ·{' '}
                          <span className="font-mono tabular-nums">{formatMinutes(task.estimated_minutes)}</span>
                        </p>
                      </div>
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <select
                          value={task.status}
                          onChange={(e) => void handleQuickStatus(task, e.target.value as TaskStatus)}
                          aria-label={t('tasks.changeStatusAria', { title: task.title })}
                          className="rounded bg-[#0A1120] border border-white/[0.1] px-2 py-1 text-[11px] text-slate-300"
                        >
                          {STATUS_IDS.map((opt) => (
                            <option key={opt} value={opt}>
                              {t(`statuses.${opt}`)}
                            </option>
                          ))}
                        </select>
                        <div className="flex items-center gap-1">
                          {task.status !== 'done' && (
                            <button
                              type="button"
                              onClick={() => void handleFocus(task)}
                              className="p-1 text-cyan-300 hover:bg-cyan-400/15 rounded cursor-pointer"
                              aria-label={t('tasks.startFocusTitle')}
                            >
                              <Play className="h-3.5 w-3.5 rtl-flip" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => openEdit(task)}
                            className="p-1 text-slate-400 hover:text-white rounded cursor-pointer"
                            aria-label={t('tasks.editTitle')}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => openCreate(sid)}
                    className="w-full py-2 rounded-lg text-xs text-slate-400 hover:text-white hover:bg-white/[0.05] transition-colors cursor-pointer"
                  >
                    {t('tasks.addToCol', { label: colLabel })}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="surface-solid w-full max-w-lg rounded-2xl p-6 shadow-2xl space-y-5 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">{editing ? t('tasks.editTask') : t('tasks.newTask')}</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label={t('common.close')}
                className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">{t('common.title')}</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t('tasks.titlePlaceholder')}
                  className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">{t('common.description')}</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t('tasks.descPlaceholder')}
                  className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                />
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('common.project')}</label>
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="focus-ring w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                  >
                    <option value="">{t('app.general')}</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('common.priority')}</label>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as TaskPriority)}
                    className="focus-ring w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                  >
                    <option value="low">{t('tasks.priorityXpOption', { label: t('priorities.low'), xp: 15 })}</option>
                    <option value="medium">{t('tasks.priorityXpOption', { label: t('priorities.medium'), xp: 25 })}</option>
                    <option value="high">{t('tasks.priorityXpOption', { label: t('priorities.high'), xp: 40 })}</option>
                    <option value="urgent">{t('tasks.priorityXpOption', { label: t('priorities.urgent'), xp: 60 })}</option>
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('common.status')}</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as TaskStatus)}
                    className="focus-ring w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                  >
                    {STATUS_IDS.map((sid) => (
                      <option key={sid} value={sid}>
                        {t(`statuses.${sid}`)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('tasks.estimateMin')}</label>
                  <input
                    type="number"
                    min={5}
                    max={480}
                    value={estimatedMinutes}
                    onChange={(e) => setEstimatedMinutes(Number(e.target.value))}
                    className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2.5 text-sm font-mono text-white"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('common.dueDate')}</label>
                  <LocalizedDatePicker value={dueDate} onChange={setDueDate} className="w-full" />
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('common.category')}</label>
                  <select
                    value={categoryId}
                    onChange={(e) => setCategoryId(e.target.value)}
                    className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                  >
                    <option value="">{t('common.none')}</option>
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{getCategoryLabel(c.name, lang)}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('tasks.recurrenceLabel')}</label>
                  <select
                    value={recurrence}
                    onChange={(e) => setRecurrence(e.target.value as typeof recurrence)}
                    className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                  >
                    <option value="none">{t('recurrence.none')}</option>
                    <option value="daily">{t('recurrence.daily')}</option>
                    <option value="weekly">{t('recurrence.weekly')}</option>
                    <option value="monthly">{t('recurrence.monthly')}</option>
                    <option value="yearly">{t('recurrence.yearly')}</option>
                    <option value="custom">{t('recurrence.custom')}</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('tasks.remindBefore')}</label>
                  <input
                    type="number"
                    min={0}
                    max={120}
                    value={reminderBefore}
                    onChange={(e) => setReminderBefore(Number(e.target.value))}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2.5 text-sm font-mono text-white"
                  />
                </div>
              </div>

              {recurrence === 'custom' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('tasks.repeatOnWeekdays')}</label>
                  <div className="flex flex-wrap gap-1.5">
                    {orderedWeekdays.map((dayNum) => {
                      const selected = recurrenceDays.includes(dayNum);
                      return (
                        <button
                          key={dayNum}
                          type="button"
                          onClick={() =>
                            setRecurrenceDays((prev) =>
                              prev.includes(dayNum) ? prev.filter((d) => d !== dayNum) : [...prev, dayNum].sort(),
                            )
                          }
                          className={`rounded-lg px-2.5 py-1.5 text-xs font-medium border transition-colors cursor-pointer ${
                            selected
                              ? 'border-cyan-400/50 bg-cyan-400/20 text-cyan-200'
                              : 'border-white/[0.1] bg-white/[0.04] text-slate-400 hover:text-white'
                          }`}
                        >
                          {t(`weekdays.${WEEKDAY_KEYS[dayNum]}`)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">{t('tasks.tagsLabel')}</label>
                <input
                  type="text"
                  value={tagsInput}
                  onChange={(e) => setTagsInput(e.target.value)}
                  placeholder={t('tasks.tagsPlaceholder')}
                  className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                />
              </div>

              {formError && (
                <p className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3 py-2 text-xs text-rose-200">
                  {formError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl px-4 py-2 text-sm text-slate-300 hover:bg-white/[0.06] cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button
                  type="submit"
                  className="focus-ring accent-btn rounded-xl px-5 py-2 text-sm font-semibold text-white cursor-pointer"
                >
                  {editing ? t('common.saveChanges') : t('tasks.createTaskBtn')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {detailTask && (
        <TaskDetailModal
          task={detailTask}
          allTasks={tasks}
          onClose={() => setDetailTask(null)}
          onUpdated={loadData}
        />
      )}

      {catModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="surface-solid w-full max-w-md rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">{t('tasks.categoriesModalTitle')}</h2>
              <button type="button" onClick={() => setCatModalOpen(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleAddCategory} className="flex gap-2">
              <input
                type="text"
                value={newCatName}
                onChange={(e) => setNewCatName(e.target.value)}
                placeholder={t('tasks.newCategoryPlaceholder')}
                className="flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white"
              />
              <input type="color" value={newCatColor} onChange={(e) => setNewCatColor(e.target.value)} className="h-9 w-10 rounded bg-transparent" />
              <button type="submit" className="accent-btn rounded-lg px-3 py-2 text-xs font-medium cursor-pointer">{t('common.add')}</button>
            </form>
            <div className="space-y-1.5 max-h-60 overflow-y-auto">
              {categories.map((c) => (
                <div key={c.id} className="flex items-center justify-between rounded-lg bg-white/[0.03] px-3 py-2 text-xs">
                  <span className="flex items-center gap-2 text-white">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: c.color }} />
                    {getCategoryLabel(c.name, lang)}
                  </span>
                  {!c.is_default ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await apiFetch(`/api/categories/${c.id}`, { method: 'DELETE' });
                        await loadData();
                      }}
                      className="text-slate-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  ) : (
                    <span className="text-[10px] text-slate-500">{t('common.default')}</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tplModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="surface-solid w-full max-w-lg rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-white">{t('tasks.templatesModalTitle')}</h2>
              <button type="button" onClick={() => setTplModalOpen(false)} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleAddTemplate} className="space-y-2 border-b border-white/[0.08] pb-4">
              <input
                type="text"
                value={newTplName}
                onChange={(e) => setNewTplName(e.target.value)}
                placeholder={t('tasks.templateNamePlaceholder')}
                className="w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white"
              />
              <input
                type="text"
                value={newTplTitle}
                onChange={(e) => setNewTplTitle(e.target.value)}
                placeholder={t('tasks.templateTitlePlaceholder')}
                className="w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white"
              />
              <textarea
                rows={2}
                value={newTplSubtasks}
                onChange={(e) => setNewTplSubtasks(e.target.value)}
                placeholder={t('tasks.templateSubtasksPlaceholder')}
                className="w-full rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-xs text-white"
              />
              <button type="submit" className="accent-btn rounded-lg px-4 py-1.5 text-xs font-medium cursor-pointer">
                {t('tasks.saveTemplateBtn')}
              </button>
            </form>
            <div className="space-y-2 max-h-56 overflow-y-auto">
              {templates.length === 0 ? (
                <p className="text-xs text-slate-400">{t('tasks.noTemplates')}</p>
              ) : (
                templates.map((tpl) => (
                  <div key={tpl.id} className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-3 py-2">
                    <div>
                      <p className="text-xs font-semibold text-white">{tpl.name}</p>
                      <p className="text-[11px] text-slate-400">
                        {t('tasks.templateSubtaskCount', { title: tpl.title, count: tpl.subtasks.length })}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleUseTemplate(tpl.id)}
                        className="rounded-lg bg-cyan-500/20 text-cyan-300 px-2.5 py-1 text-xs hover:bg-cyan-500/30 cursor-pointer"
                      >
                        {t('tasks.createTaskBtn')}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/templates/${tpl.id}`, { method: 'DELETE' });
                          await loadData();
                        }}
                        className="text-slate-500 hover:text-rose-400 p-1 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
