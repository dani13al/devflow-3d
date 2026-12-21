import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Pencil, Plus, Trash2, X, ArrowUpRight } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useI18n } from '../context/I18nContext';
import { LocalizedDatePicker } from '../components/LocalizedDatePicker';
import type { Project } from '../types';

const PALETTE = ['#7C5CFF', '#3B82F6', '#22D3EE', '#A78BFA', '#38BDF8', '#6366F1'];

export function ProjectsPage() {
  const { t, formatDate, formatNumber, formatMinutes } = useI18n();
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Project | null>(null);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [color, setColor] = useState('#7C5CFF');
  const [status, setStatus] = useState<Project['status']>('active');
  const [targetDate, setTargetDate] = useState('');

  const load = useCallback(async () => {
    try {
      const data = await apiFetch<{ projects: Project[] }>('/api/projects');
      setProjects(data.projects);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setDescription('');
    setColor('#7C5CFF');
    setStatus('active');
    setTargetDate('');
    setModalOpen(true);
  };

  const openEdit = (p: Project) => {
    setEditing(p);
    setName(p.name);
    setDescription(p.description);
    setColor(p.color || '#7C5CFF');
    setStatus(p.status);
    setTargetDate(p.target_date || '');
    setModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload = {
      name,
      description,
      color,
      status,
      target_date: targetDate || null,
    };
    if (editing) {
      await apiFetch(`/api/projects/${editing.id}`, { method: 'PATCH', body: JSON.stringify(payload) });
    } else {
      await apiFetch('/api/projects', { method: 'POST', body: JSON.stringify(payload) });
    }
    setModalOpen(false);
    await load();
  };

  const handleDelete = async (p: Project) => {
    await apiFetch(`/api/projects/${p.id}`, { method: 'DELETE' });
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{t('projects.title')}</h1>
          <p className="text-sm text-slate-400">{t('projects.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="focus-ring accent-btn inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>{t('projects.newProject')}</span>
        </button>
      </div>

      {loading ? (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 rounded-2xl bg-white/[0.04]" />
          ))}
        </div>
      ) : projects.length === 0 ? (
        <div className="glass-panel rounded-2xl p-12 text-center space-y-2">
          <p className="text-base font-medium text-white">{t('projects.emptyTitle')}</p>
          <p className="text-sm text-slate-400">{t('projects.emptySubtitle')}</p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-5">
          {projects.map((p) => {
            const total = p.task_count || 0;
            const done = p.done_count || 0;
            const pct = total > 0 ? Math.round((done / total) * 100) : 0;
            return (
              <div key={p.id} className="glass-panel rounded-2xl p-6 flex flex-col justify-between gap-5">
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1 min-w-0">
                      <p className="text-xs text-slate-400">
                        {t(`statuses.${p.status}`)}
                        {p.target_date ? ` · ${t('projects.targetPrefix', { date: formatDate(p.target_date) })}` : ''}
                      </p>
                      <Link to={`/projects/${p.id}`} className="group inline-flex items-center gap-1.5 min-w-0">
                        <h2 className="text-lg font-semibold text-white truncate group-hover:text-cyan-400 transition-colors">{p.name}</h2>
                        <ArrowUpRight className="h-4 w-4 text-slate-500 group-hover:text-cyan-400 shrink-0 rtl-flip" />
                      </Link>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        aria-label={t('common.edit')}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/[0.07] cursor-pointer"
                      >
                        <Pencil className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(p)}
                        aria-label={t('common.delete')}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                  <p className="text-sm text-slate-400 leading-relaxed line-clamp-2">
                    {p.description || t('projects.noDescription')}
                  </p>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs text-slate-300">
                    <span className="font-mono tabular-nums">
                      {t('projects.tasksDoneRatio', { done: formatNumber(done), total: formatNumber(total) })}
                    </span>
                    <span className="font-mono tabular-nums text-cyan-300">
                      {t('projects.loggedTime', { time: formatMinutes((p.logged_seconds || 0) / 60) })}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{ width: `${pct}%`, backgroundColor: p.color || '#7C5CFF' }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="surface-solid w-full max-w-md rounded-2xl p-6 shadow-2xl space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-white">
                {editing ? t('projects.editProject') : t('projects.newProject')}
              </h2>
              <button type="button" onClick={() => setModalOpen(false)} aria-label={t('common.close')} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleSave} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">{t('projects.projectName')}</label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">{t('common.description')}</label>
                <textarea
                  rows={3}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2 text-sm text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('common.status')}</label>
                  <select
                    value={status}
                    onChange={(e) => setStatus(e.target.value as Project['status'])}
                    className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                  >
                    <option value="planning">{t('statuses.planning')}</option>
                    <option value="active">{t('statuses.active')}</option>
                    <option value="paused">{t('statuses.paused')}</option>
                    <option value="completed">{t('statuses.completed')}</option>
                    <option value="archived">{t('statuses.archived')}</option>
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('common.targetDate')}</label>
                  <LocalizedDatePicker value={targetDate} onChange={setTargetDate} className="w-full" />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">{t('projects.accentColor')}</label>
                <div className="flex items-center gap-2">
                  {PALETTE.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setColor(hex)}
                      aria-label={t('projects.selectColorAria', { hex })}
                      className={`h-7 w-7 rounded-full border-2 transition-transform cursor-pointer ${
                        color === hex ? 'border-white scale-110' : 'border-transparent'
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-xl px-4 py-2 text-sm text-slate-300 hover:bg-white/[0.06] cursor-pointer"
                >
                  {t('common.cancel')}
                </button>
                <button type="submit" className="accent-btn rounded-xl px-5 py-2 text-sm font-semibold text-white cursor-pointer">
                  {editing ? t('common.saveChanges') : t('projects.createProject')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
