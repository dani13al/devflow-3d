import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  Circle,
  Plus,
  Trash2,
  Upload,
  Download,
  Clock,
  Target,
  Activity,
} from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { LocalizedDatePicker } from '../components/LocalizedDatePicker';
import type { ActivityLog, Attachment, Goal, Project, ProjectMilestone, Task, User } from '../types';

interface ProjectDetailResponse {
  project: Project;
  tasks: Task[];
  milestones: ProjectMilestone[];
  goals: Goal[];
  files: Attachment[];
  activity: ActivityLog[];
}

export function ProjectDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { updateLocalUser } = useAuth();
  const { t, formatDate, formatNumber, formatMinutes, translateError } = useI18n();
  const [data, setData] = useState<ProjectDetailResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [msTitle, setMsTitle] = useState('');
  const [msDue, setMsDue] = useState('');
  const [taskTitle, setTaskTitle] = useState('');
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    if (!id) return;
    setLoading(true);
    try {
      const res = await apiFetch<ProjectDetailResponse>(`/api/projects/${id}/detail`);
      setData(res);
    } catch (err) {
      setError(translateError(err));
    } finally {
      setLoading(false);
    }
  }, [id, translateError]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAddMilestone = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!msTitle.trim() || !id) return;
    await apiFetch(`/api/projects/${id}/milestones`, {
      method: 'POST',
      body: JSON.stringify({ title: msTitle.trim(), due_date: msDue || null }),
    });
    setMsTitle('');
    setMsDue('');
    await load();
  };

  const handleToggleMilestone = async (ms: ProjectMilestone) => {
    const res = await apiFetch<{ ok: boolean; user?: User }>(`/api/project-milestones/${ms.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_completed: !ms.is_completed }),
    });
    if (res.user) updateLocalUser(res.user);
    await load();
  };

  const handleDeleteMilestone = async (msId: string) => {
    await apiFetch(`/api/project-milestones/${msId}`, { method: 'DELETE' });
    await load();
  };

  const handleQuickTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!taskTitle.trim() || !id) return;
    await apiFetch('/api/tasks', {
      method: 'POST',
      body: JSON.stringify({ title: taskTitle.trim(), project_id: id, priority: 'medium', estimated_minutes: 45 }),
    });
    setTaskTitle('');
    await load();
  };

  const handleToggleTask = async (task: Task) => {
    try {
      const res = await apiFetch<{ user?: User }>(`/api/tasks/${task.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: task.status === 'done' ? 'todo' : 'done' }),
      });
      if (res.user) updateLocalUser(res.user);
      await load();
    } catch (err) {
      setError(translateError(err));
    }
  };

  const handleUploadFile = async (file: File) => {
    if (!id) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('project_id', id);
      await apiFetch('/api/uploads', { method: 'POST', body: fd, isFormData: true });
      await load();
    } catch (err) {
      setError(translateError(err));
    } finally {
      setUploading(false);
    }
  };

  const handleDownload = async (file: Attachment) => {
    const token = getAuthToken();
    const res = await fetch(`/api/uploads/${file.id}/download`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      credentials: 'include',
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.original_name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return <div className="glass-panel rounded-2xl p-10 text-center text-sm text-slate-400">{t('projectDetail.loading')}</div>;
  }
  if (!data) {
    return (
      <div className="glass-panel rounded-2xl p-10 text-center space-y-3">
        <p className="text-sm text-rose-300">{error || t('projectDetail.notFound')}</p>
        <Link to="/projects" className="text-xs text-cyan-400 hover:underline">{t('projectDetail.backToProjects')}</Link>
      </div>
    );
  }

  const { project, tasks, milestones, goals, files, activity } = data;
  const totalTasks = project.task_count || 0;
  const doneTasks = project.done_count || 0;
  const pct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
  const loggedHours = formatNumber(Number(((project.logged_seconds || 0) / 3600).toFixed(1)));
  const estHours = formatNumber(Number(((project.estimated_minutes || 0) / 60).toFixed(1)));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <Link to="/projects" className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-cyan-400">
            <ArrowLeft className="h-3.5 w-3.5 rtl-flip" />
            <span>{t('projectDetail.allProjects')}</span>
          </Link>
          <div className="flex items-center gap-3">
            <span className="h-3.5 w-3.5 rounded-full shrink-0" style={{ backgroundColor: project.color }} />
            <h1 className="text-2xl font-bold text-white">{project.name}</h1>
          </div>
          {project.description && <p className="text-sm text-slate-400 max-w-2xl">{project.description}</p>}
        </div>
        <div className="text-xs text-slate-400 tabular-nums">
          {t('projectDetail.target', { date: formatDate(project.target_date) })}
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-300">{error}</div>
      )}

      {/* KPI Row */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-xs text-slate-400">{t('projectDetail.completion')}</p>
          <p className="mt-1 text-2xl font-bold text-white font-mono tabular-nums">{formatNumber(pct)}%</p>
          <div className="mt-2 h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
            <div className="h-full rounded-full" style={{ width: `${pct}%`, backgroundColor: project.color }} />
          </div>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-xs text-slate-400">{t('projectDetail.tasksDoneTotal')}</p>
          <p className="mt-1 text-2xl font-bold text-white font-mono tabular-nums">
            {formatNumber(doneTasks)} / {formatNumber(totalTasks)}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-xs text-slate-400 inline-flex items-center gap-1">
            <Clock className="h-3.5 w-3.5" /> {t('projectDetail.loggedEst')}
          </p>
          <p className="mt-1 text-2xl font-bold text-white font-mono tabular-nums">
            {loggedHours} / {estHours}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-4">
          <p className="text-xs text-slate-400">{t('projectDetail.milestones')}</p>
          <p className="mt-1 text-2xl font-bold text-white font-mono tabular-nums">
            {formatNumber(milestones.filter((m) => m.is_completed).length)} / {formatNumber(milestones.length)}
          </p>
        </div>
      </div>

      <div className="grid lg:grid-cols-3 gap-6">
        {/* Tasks + Quick Add */}
        <div className="lg:col-span-2 space-y-6">
          <section className="glass-panel rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-white">{t('projectDetail.projectTasks')}</h2>
            <form onSubmit={handleQuickTask} className="flex gap-2">
              <input
                type="text"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder={t('projectDetail.addTaskPlaceholder')}
                className="flex-1 rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white focus-ring"
              />
              <button type="submit" className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-medium cursor-pointer">
                <Plus className="h-4 w-4" />
                <span>{t('common.add')}</span>
              </button>
            </form>
            <div className="divide-y divide-white/[0.06]">
              {tasks.length === 0 ? (
                <p className="py-6 text-center text-xs text-slate-400">{t('projectDetail.noTasks')}</p>
              ) : (
                tasks.map((tk) => (
                  <div key={tk.id} className="py-2.5 flex items-center justify-between gap-3">
                    <button
                      type="button"
                      onClick={() => void handleToggleTask(tk)}
                      className="flex items-center gap-2.5 text-start min-w-0 cursor-pointer"
                    >
                      {tk.status === 'done' ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                      ) : (
                        <Circle className="h-4 w-4 text-slate-500 shrink-0" />
                      )}
                      <span className={`text-sm truncate ${tk.status === 'done' ? 'line-through text-slate-500' : 'text-white'}`}>
                        {tk.title}
                      </span>
                    </button>
                    <span className="text-xs font-mono tabular-nums text-slate-400 shrink-0">{formatMinutes(tk.estimated_minutes)}</span>
                  </div>
                ))
              )}
            </div>
          </section>

          {/* Milestones */}
          <section className="glass-panel rounded-2xl p-5 space-y-4">
            <h2 className="text-base font-semibold text-white">{t('projectDetail.milestonesXp')}</h2>
            <form onSubmit={handleAddMilestone} className="flex flex-wrap gap-2">
              <input
                type="text"
                value={msTitle}
                onChange={(e) => setMsTitle(e.target.value)}
                placeholder={t('projectDetail.milestoneTitlePlaceholder')}
                className="flex-1 min-w-[180px] rounded-lg border border-white/10 bg-white/[0.04] px-3 py-2 text-sm text-white focus-ring"
              />
              <LocalizedDatePicker value={msDue} onChange={setMsDue} className="min-w-[140px]" />
              <button type="submit" className="accent-btn rounded-lg px-4 py-2 text-sm font-medium cursor-pointer">{t('common.add')}</button>
            </form>
            <div className="space-y-2">
              {milestones.map((m) => (
                <div key={m.id} className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2.5">
                  <button type="button" onClick={() => void handleToggleMilestone(m)} className="flex items-center gap-2.5 text-start cursor-pointer">
                    {m.is_completed ? (
                      <CheckCircle2 className="h-4 w-4 text-cyan-400 shrink-0" />
                    ) : (
                      <Circle className="h-4 w-4 text-slate-500 shrink-0" />
                    )}
                    <span className={`text-sm ${m.is_completed ? 'line-through text-slate-500' : 'text-white'}`}>{m.title}</span>
                  </button>
                  <div className="flex items-center gap-2">
                    {m.due_date && (
                      <span className="text-[11px] text-slate-400 tabular-nums">{formatDate(m.due_date)}</span>
                    )}
                    <button
                      type="button"
                      aria-label={t('common.delete')}
                      onClick={() => void handleDeleteMilestone(m.id)}
                      className="p-1 text-slate-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </section>
        </div>

        {/* Side Column: Files, Linked Goals, Activity */}
        <div className="space-y-6">
          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">{t('projectDetail.projectFiles')}</h2>
              <label className="cursor-pointer inline-flex items-center gap-1 text-xs text-cyan-400 hover:underline">
                <Upload className="h-3.5 w-3.5" />
                <span>{uploading ? t('common.uploading') : t('common.upload')}</span>
                <input
                  type="file"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files?.[0]) void handleUploadFile(e.target.files[0]);
                    e.target.value = '';
                  }}
                />
              </label>
            </div>
            {files.length === 0 ? (
              <p className="text-xs text-slate-400">{t('projectDetail.noFiles')}</p>
            ) : (
              <ul className="space-y-2">
                {files.map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-200 truncate">{f.original_name}</span>
                    <button
                      type="button"
                      aria-label={t('common.download')}
                      onClick={() => void handleDownload(f)}
                      className="p-1 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-white inline-flex items-center gap-1.5">
              <Target className="h-4 w-4 text-violet-400" />
              {t('projectDetail.linkedGoals')}
            </h2>
            {goals.length === 0 ? (
              <p className="text-xs text-slate-400">{t('projectDetail.noGoals')}</p>
            ) : (
              <ul className="space-y-2">
                {goals.map((g) => (
                  <li key={g.id} className="text-xs flex items-center justify-between gap-2">
                    <span className="text-slate-200 truncate">{g.title}</span>
                    <span className="font-mono text-cyan-400 shrink-0 tabular-nums">
                      {formatNumber(g.current_value)}/{formatNumber(g.target_value)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <h2 className="text-sm font-semibold text-white inline-flex items-center gap-1.5">
              <Activity className="h-4 w-4 text-cyan-400" />
              {t('projectDetail.recentActivity')}
            </h2>
            {activity.length === 0 ? (
              <p className="text-xs text-slate-400">{t('projectDetail.noActivity')}</p>
            ) : (
              <ul className="space-y-2">
                {activity.slice(0, 10).map((a) => (
                  <li key={a.id} className="text-xs text-slate-400 leading-relaxed">
                    <span className="text-slate-200">{a.summary}</span>
                    <div className="text-[10px] text-slate-500 tabular-nums">{formatDate(a.created_at)}</div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
