import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronRight, Flag, Plus, Trash2, X } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { LocalizedDatePicker } from '../components/LocalizedDatePicker';
import type { Goal, GoalMilestone, Project, User } from '../types';

const TIMEFRAMES: Goal['timeframe'][] = ['daily', 'weekly', 'monthly', 'yearly'];

export function GoalsPage() {
  const { updateLocalUser } = useAuth();
  const { t, formatDate, formatNumber } = useI18n();
  const [timeframe, setTimeframe] = useState<Goal['timeframe'] | 'all'>('all');
  const [goals, setGoals] = useState<Goal[]>([]);
  const [allGoals, setAllGoals] = useState<Goal[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const [expandedGoalId, setExpandedGoalId] = useState<string | null>(null);
  const [milestonesByGoal, setMilestonesByGoal] = useState<Record<string, GoalMilestone[]>>({});
  const [newMilestoneTitle, setNewMilestoneTitle] = useState<Record<string, string>>({});
  const [newMilestoneDue, setNewMilestoneDue] = useState<Record<string, string>>({});

  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [formTimeframe, setFormTimeframe] = useState<Goal['timeframe']>('weekly');
  const [targetValue, setTargetValue] = useState(10);
  const [unit, setUnit] = useState(() => t('goals.unitPlaceholder'));
  const [dueDate, setDueDate] = useState('');
  const [projectId, setProjectId] = useState('');
  const [parentGoalId, setParentGoalId] = useState('');

  const load = useCallback(async () => {
    try {
      const [gRes, allRes, pRes] = await Promise.all([
        apiFetch<{ goals: Goal[] }>(timeframe === 'all' ? '/api/goals' : `/api/goals?timeframe=${timeframe}`),
        apiFetch<{ goals: Goal[] }>('/api/goals'),
        apiFetch<{ projects: Project[] }>('/api/projects'),
      ]);
      setGoals(gRes.goals);
      setAllGoals(allRes.goals);
      setProjects(pRes.projects);
    } finally {
      setLoading(false);
    }
  }, [timeframe]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadMilestones = async (goalId: string) => {
    const res = await apiFetch<{ milestones: GoalMilestone[] }>(`/api/goals/${goalId}/milestones`);
    setMilestonesByGoal((prev) => ({ ...prev, [goalId]: res.milestones }));
  };

  const toggleExpandGoal = async (goalId: string) => {
    if (expandedGoalId === goalId) {
      setExpandedGoalId(null);
      return;
    }
    setExpandedGoalId(goalId);
    if (!milestonesByGoal[goalId]) {
      await loadMilestones(goalId);
    }
  };

  const handleAddMilestone = async (e: React.FormEvent, goalId: string) => {
    e.preventDefault();
    const mTitle = (newMilestoneTitle[goalId] || '').trim();
    if (!mTitle) return;
    await apiFetch(`/api/goals/${goalId}/milestones`, {
      method: 'POST',
      body: JSON.stringify({
        title: mTitle,
        due_date: newMilestoneDue[goalId] || null,
      }),
    });
    setNewMilestoneTitle((prev) => ({ ...prev, [goalId]: '' }));
    setNewMilestoneDue((prev) => ({ ...prev, [goalId]: '' }));
    await loadMilestones(goalId);
  };

  const handleToggleMilestone = async (goalId: string, ms: GoalMilestone) => {
    const res = await apiFetch<{ ok: boolean; user?: User }>(`/api/goal-milestones/${ms.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ is_completed: !ms.is_completed }),
    });
    if (res.user) updateLocalUser(res.user);
    if (!ms.is_completed) setNotice(t('goals.milestoneCompleted', { title: ms.title }));
    await loadMilestones(goalId);
  };

  const handleDeleteMilestone = async (goalId: string, id: string) => {
    await apiFetch(`/api/goal-milestones/${id}`, { method: 'DELETE' });
    await loadMilestones(goalId);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiFetch('/api/goals', {
      method: 'POST',
      body: JSON.stringify({
        title,
        description,
        timeframe: formTimeframe,
        target_value: Number(targetValue) || 1,
        current_value: 0,
        unit,
        due_date: dueDate || null,
        project_id: projectId || null,
        parent_goal_id: parentGoalId || null,
      }),
    });
    setModalOpen(false);
    setTitle('');
    setDescription('');
    setParentGoalId('');
    setNotice(t('goals.goalAdded'));
    await load();
  };

  const handleIncrement = async (goal: Goal, delta: number) => {
    const next = Math.max(0, Number((goal.current_value + delta).toFixed(2)));
    const res = await apiFetch<{ goal: Goal; awardedXp: number; user?: User }>(`/api/goals/${goal.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ current_value: next }),
    });
    if (res.user) updateLocalUser(res.user);
    if (res.awardedXp > 0) setNotice(t('goals.goalAchieved', { title: goal.title, xp: formatNumber(res.awardedXp) }));
    await load();
  };

  const handleComplete = async (goal: Goal) => {
    const res = await apiFetch<{ goal: Goal; awardedXp: number; user?: User }>(`/api/goals/${goal.id}`, {
      method: 'PATCH',
      body: JSON.stringify({ current_value: goal.target_value, status: 'completed' }),
    });
    if (res.user) updateLocalUser(res.user);
    if (res.awardedXp > 0) setNotice(t('goals.goalAchieved', { title: goal.title, xp: formatNumber(res.awardedXp) }));
    await load();
  };

  const handleDelete = async (goal: Goal) => {
    await apiFetch(`/api/goals/${goal.id}`, { method: 'DELETE' });
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{t('goals.title')}</h1>
          <p className="text-sm text-slate-400">{t('goals.subtitle')}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            setFormTimeframe(timeframe === 'all' ? 'weekly' : timeframe);
            setUnit(t('goals.unitPlaceholder'));
            setModalOpen(true);
          }}
          className="focus-ring accent-btn inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Plus className="h-4 w-4" />
          <span>{t('goals.newGoal')}</span>
        </button>
      </div>

      {notice && (
        <div className="flex items-center justify-between rounded-xl border border-cyan-400/25 bg-cyan-400/10 px-4 py-2.5 text-xs text-cyan-200">
          <span>{notice}</span>
          <button type="button" onClick={() => setNotice(null)} aria-label={t('common.dismiss')} className="cursor-pointer">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Timeframe Tabs */}
      <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08]">
        <button
          type="button"
          onClick={() => setTimeframe('all')}
          className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
            timeframe === 'all' ? 'bg-white/[0.14] text-white' : 'text-slate-400 hover:text-white'
          }`}
        >
          {t('timeframes.all')}
        </button>
        {TIMEFRAMES.map((tf) => (
          <button
            key={tf}
            type="button"
            onClick={() => setTimeframe(tf)}
            className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors cursor-pointer ${
              timeframe === tf ? 'bg-white/[0.14] text-white' : 'text-slate-400 hover:text-white'
            }`}
          >
            {t(`timeframes.${tf}`)}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="grid md:grid-cols-2 gap-4 animate-pulse">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-40 rounded-2xl bg-white/[0.04]" />
          ))}
        </div>
      ) : goals.length === 0 ? (
        <div className="glass-panel rounded-2xl p-12 text-center space-y-2">
          <p className="text-base font-medium text-white">{t('goals.emptyTitle')}</p>
          <p className="text-sm text-slate-400">{t('goals.emptySubtitle')}</p>
        </div>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {goals.map((g) => {
            const pct = g.target_value > 0 ? Math.min(100, Math.round((g.current_value / g.target_value) * 100)) : 0;
            const done = g.status === 'completed';
            const parentGoal = g.parent_goal_id ? allGoals.find((p) => p.id === g.parent_goal_id) : null;
            const isExpanded = expandedGoalId === g.id;
            const milestones = milestonesByGoal[g.id] || [];
            const msDone = milestones.filter((m) => m.is_completed).length;
            const step = g.target_value >= 20 ? 1 : 0.5;
            return (
              <div key={g.id} className="glass-panel rounded-2xl p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <p className="text-xs text-slate-400">
                      {t(`timeframes.${g.timeframe}`)}
                      {g.project_name ? ` · ${g.project_name}` : ''}
                      {` · +${formatNumber(g.xp_reward)} ${t('app.xp')}`}
                    </p>
                    {parentGoal && (
                      <p className="text-[11px] text-violet-300/90 truncate">
                        {t('goals.parentLabel', { title: parentGoal.title })}
                      </p>
                    )}
                    <h3 className={`text-base font-semibold ${done ? 'text-cyan-200' : 'text-white'}`}>{g.title}</h3>
                    {g.description && <p className="text-xs text-slate-400 leading-relaxed">{g.description}</p>}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleDelete(g)}
                    aria-label={t('common.delete')}
                    className="p-1.5 rounded-lg text-slate-500 hover:text-rose-300 hover:bg-rose-500/10 shrink-0 cursor-pointer"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>

                <div className="space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-mono tabular-nums text-slate-200">
                      {formatNumber(g.current_value)} / {formatNumber(g.target_value)} {g.unit}
                    </span>
                    <span className="font-mono tabular-nums text-cyan-300">{formatNumber(pct)}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-white/[0.08] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-violet-500 via-blue-500 to-cyan-400 transition-all duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {done ? (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-300">
                      <CheckCircle2 className="h-4 w-4" />
                      {t('statuses.completed')}
                    </span>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleIncrement(g, step)}
                        className="rounded-lg bg-white/[0.06] px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-white/[0.12] cursor-pointer"
                      >
                        +{formatNumber(step)} {g.unit}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleComplete(g)}
                        className="rounded-lg border border-cyan-400/30 bg-cyan-400/10 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-400/20 cursor-pointer"
                      >
                        {t('goals.markComplete')}
                      </button>
                    </div>
                  )}
                  {g.due_date && (
                    <span className="font-mono tabular-nums text-[11px] text-slate-500">
                      {t('goals.duePrefix', { date: formatDate(g.due_date) })}
                    </span>
                  )}
                </div>

                {/* Expandable Milestones */}
                <div className="pt-2 border-t border-white/[0.06] space-y-3">
                  <button
                    type="button"
                    onClick={() => void toggleExpandGoal(g.id)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300 hover:text-cyan-300 transition-colors cursor-pointer"
                  >
                    {isExpanded ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5 rtl-flip" />}
                    <Flag className="h-3.5 w-3.5 text-violet-400" />
                    <span>
                      {t('goals.milestones')}
                      {milestones.length > 0 ? ` (${formatNumber(msDone)}/${formatNumber(milestones.length)})` : ''}
                    </span>
                  </button>

                  {isExpanded && (
                    <div className="space-y-2.5 ps-1">
                      {milestones.length === 0 ? (
                        <p className="text-xs text-slate-500">{t('goals.milestonesEmpty')}</p>
                      ) : (
                        <ul className="space-y-1.5">
                          {milestones.map((ms) => (
                            <li
                              key={ms.id}
                              className="flex items-center justify-between gap-2 rounded-lg bg-white/[0.03] px-3 py-2 text-xs"
                            >
                              <label className="flex items-center gap-2 min-w-0 cursor-pointer flex-1">
                                <input
                                  type="checkbox"
                                  checked={Boolean(ms.is_completed)}
                                  onChange={() => void handleToggleMilestone(g.id, ms)}
                                  className="h-3.5 w-3.5 accent-cyan-400 shrink-0"
                                />
                                <span
                                  className={`truncate ${
                                    ms.is_completed ? 'line-through text-slate-500' : 'text-slate-200'
                                  }`}
                                >
                                  {ms.title}
                                </span>
                                {ms.due_date && (
                                  <span className="font-mono tabular-nums text-[10px] text-slate-500 shrink-0">
                                    {formatDate(ms.due_date)}
                                  </span>
                                )}
                              </label>
                              <button
                                type="button"
                                onClick={() => void handleDeleteMilestone(g.id, ms.id)}
                                aria-label={t('common.delete')}
                                className="p-1 text-slate-500 hover:text-rose-300 shrink-0 cursor-pointer"
                              >
                                <Trash2 className="h-3 w-3" />
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}

                      <form onSubmit={(e) => void handleAddMilestone(e, g.id)} className="flex flex-wrap gap-2">
                        <input
                          type="text"
                          value={newMilestoneTitle[g.id] || ''}
                          onChange={(e) => setNewMilestoneTitle((prev) => ({ ...prev, [g.id]: e.target.value }))}
                          placeholder={t('goals.milestonePlaceholder')}
                          className="focus-ring flex-1 min-w-[140px] rounded-lg bg-white/[0.04] border border-white/[0.1] px-2.5 py-1.5 text-xs text-white"
                        />
                        <LocalizedDatePicker
                          value={newMilestoneDue[g.id] || ''}
                          onChange={(iso) => setNewMilestoneDue((prev) => ({ ...prev, [g.id]: iso }))}
                          className="min-w-[130px]"
                        />
                        <button
                          type="submit"
                          className="rounded-lg bg-cyan-400/15 px-3 py-1.5 text-xs font-medium text-cyan-200 hover:bg-cyan-400/25 cursor-pointer"
                        >
                          {t('common.add')}
                        </button>
                      </form>
                    </div>
                  )}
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
              <h2 className="text-lg font-semibold text-white">{t('goals.createTitle')}</h2>
              <button type="button" onClick={() => setModalOpen(false)} aria-label={t('common.close')} className="text-slate-400 hover:text-white cursor-pointer">
                <X className="h-5 w-5" />
              </button>
            </div>
            <form onSubmit={handleCreate} className="space-y-4">
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">{t('goals.goalTitle')}</label>
                <input
                  type="text"
                  required
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={t('goals.goalTitlePlaceholder')}
                  className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2.5 text-sm text-white"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">{t('common.description')}</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="focus-ring w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3.5 py-2 text-sm text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('goals.timeframe')}</label>
                  <select
                    value={formTimeframe}
                    onChange={(e) => setFormTimeframe(e.target.value as Goal['timeframe'])}
                    className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                  >
                    {TIMEFRAMES.map((tf) => (
                      <option key={tf} value={tf}>
                        {t(`timeframes.${tf}`)}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('common.project')}</label>
                  <select
                    value={projectId}
                    onChange={(e) => setProjectId(e.target.value)}
                    className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                  >
                    <option value="">{t('goals.personalProject')}</option>
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-slate-300">{t('goals.parentGoal')}</label>
                <select
                  value={parentGoalId}
                  onChange={(e) => setParentGoalId(e.target.value)}
                  className="w-full rounded-xl bg-[#0C1426] border border-white/[0.1] px-3 py-2.5 text-sm text-white"
                >
                  <option value="">{t('goals.noParent')}</option>
                  {allGoals.map((ag) => (
                    <option key={ag.id} value={ag.id}>
                      [{t(`timeframes.${ag.timeframe}`)}] {ag.title}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('goals.target')}</label>
                  <input
                    type="number"
                    min={1}
                    step="0.5"
                    required
                    value={targetValue}
                    onChange={(e) => setTargetValue(Number(e.target.value))}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm font-mono text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('goals.unit')}</label>
                  <input
                    type="text"
                    required
                    value={unit}
                    onChange={(e) => setUnit(e.target.value)}
                    placeholder={t('goals.unitPlaceholder')}
                    className="w-full rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-slate-300">{t('common.dueDate')}</label>
                  <LocalizedDatePicker value={dueDate} onChange={setDueDate} className="w-full" />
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
                  {t('goals.saveGoal')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
