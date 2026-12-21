import { Router } from 'express';
import crypto from 'node:crypto';
import { z } from 'zod';
import { db, awardXp, calculateLevelFromXp } from './db.ts';
import {
  type AuthenticatedRequest,
  clearSessionCookie,
  destroySession,
  getSafeUserById,
  hashPassword,
  requireAuth,
  verifyPassword,
} from './auth.ts';
import {
  ensureDefaultCategoriesForUser,
  logActivity,
  recomputeTaskProgress,
} from './migrations.ts';
import { getSchedulerStatus } from './scheduler.ts';
import { runProductivityAssistant, type SuggestedTask } from './ai.ts';

export const extRouter = Router();

// =========================
// TASK CATEGORIES
// =========================
extRouter.get('/categories', requireAuth, (req: AuthenticatedRequest, res) => {
  ensureDefaultCategoriesForUser(req.user!.id);
  const categories = db
    .prepare('SELECT * FROM task_categories WHERE user_id = ? ORDER BY is_default DESC, name ASC')
    .all(req.user!.id);
  res.json({ categories });
});

extRouter.post('/categories', requireAuth, (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(40),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    icon: z.string().max(24).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid category' });
    return;
  }
  const id = crypto.randomUUID();
  try {
    db.prepare('INSERT INTO task_categories (id, user_id, name, color, icon, is_default) VALUES (?, ?, ?, ?, ?, 0)').run(
      id,
      req.user!.id,
      parsed.data.name,
      parsed.data.color || '#8B5CF6',
      parsed.data.icon || 'tag',
    );
  } catch {
    res.status(409).json({ error: 'Category already exists.' });
    return;
  }
  const category = db.prepare('SELECT * FROM task_categories WHERE id = ?').get(id);
  res.status(201).json({ category });
});

extRouter.delete('/categories/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const result = db.prepare('DELETE FROM task_categories WHERE id = ? AND user_id = ? AND is_default = 0').run(
    req.params.id,
    req.user!.id,
  );
  if (result.changes === 0) {
    res.status(404).json({ error: 'Custom category not found' });
    return;
  }
  res.json({ ok: true });
});

// =========================
// SUBTASKS & CHECKLISTS
// =========================
extRouter.get('/tasks/:id/subtasks', requireAuth, (req: AuthenticatedRequest, res) => {
  const subtasks = db
    .prepare('SELECT * FROM task_subtasks WHERE task_id = ? AND user_id = ? ORDER BY sort_order ASC, created_at ASC')
    .all(req.params.id, req.user!.id);
  res.json({ subtasks });
});

extRouter.post('/tasks/:id/subtasks', requireAuth, (req: AuthenticatedRequest, res) => {
  const task = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id);
  if (!task) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  if (!title || title.length > 160) {
    res.status(400).json({ error: 'Subtask title is required (max 160 chars).' });
    return;
  }
  const id = crypto.randomUUID();
  const maxOrder = (db
    .prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM task_subtasks WHERE task_id = ?')
    .get(req.params.id) as { m: number }).m;
  db.prepare('INSERT INTO task_subtasks (id, user_id, task_id, title, is_done, sort_order) VALUES (?, ?, ?, ?, 0, ?)').run(
    id,
    req.user!.id,
    req.params.id,
    title,
    maxOrder + 1,
  );
  const progress = recomputeTaskProgress(req.params.id, req.user!.id);
  const subtask = db.prepare('SELECT * FROM task_subtasks WHERE id = ?').get(id);
  res.status(201).json({ subtask, progress });
});

extRouter.patch('/subtasks/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const existing = db
    .prepare('SELECT * FROM task_subtasks WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as { id: string; task_id: string; title: string; is_done: number } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Subtask not found' });
    return;
  }
  const nextTitle = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 160) : existing.title;
  const nextDone = req.body?.is_done !== undefined ? (req.body.is_done ? 1 : 0) : existing.is_done;
  db.prepare('UPDATE task_subtasks SET title = ?, is_done = ? WHERE id = ? AND user_id = ?').run(
    nextTitle || existing.title,
    nextDone,
    req.params.id,
    req.user!.id,
  );
  const progress = recomputeTaskProgress(existing.task_id, req.user!.id);
  const subtask = db.prepare('SELECT * FROM task_subtasks WHERE id = ?').get(req.params.id);
  res.json({ subtask, progress });
});

extRouter.delete('/subtasks/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const existing = db
    .prepare('SELECT task_id FROM task_subtasks WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as { task_id: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Subtask not found' });
    return;
  }
  db.prepare('DELETE FROM task_subtasks WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  const progress = recomputeTaskProgress(existing.task_id, req.user!.id);
  res.json({ ok: true, progress });
});

// =========================
// TASK DEPENDENCIES & HISTORY
// =========================
extRouter.get('/tasks/:id/dependencies', requireAuth, (req: AuthenticatedRequest, res) => {
  const dependencies = db
    .prepare(`
      SELECT t.id, t.title, t.status, t.priority
      FROM task_dependencies d
      JOIN tasks t ON t.id = d.depends_on_task_id
      WHERE d.task_id = ? AND d.user_id = ?
    `)
    .all(req.params.id, req.user!.id);
  res.json({ dependencies });
});

extRouter.post('/tasks/:id/dependencies', requireAuth, (req: AuthenticatedRequest, res) => {
  const depId = typeof req.body?.depends_on_task_id === 'string' ? req.body.depends_on_task_id : '';
  if (!depId || depId === req.params.id) {
    res.status(400).json({ error: 'Select a different prerequisite task.' });
    return;
  }
  const ownA = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id);
  const ownB = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(depId, req.user!.id);
  if (!ownA || !ownB) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  db.prepare('INSERT OR IGNORE INTO task_dependencies (task_id, depends_on_task_id, user_id) VALUES (?, ?, ?)').run(
    req.params.id,
    depId,
    req.user!.id,
  );
  res.status(201).json({ ok: true });
});

extRouter.delete('/tasks/:id/dependencies/:depId', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('DELETE FROM task_dependencies WHERE task_id = ? AND depends_on_task_id = ? AND user_id = ?').run(
    req.params.id,
    req.params.depId,
    req.user!.id,
  );
  res.json({ ok: true });
});

extRouter.get('/tasks/:id/history', requireAuth, (req: AuthenticatedRequest, res) => {
  const task = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id);
  if (!task) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }
  const statusHistory = db
    .prepare('SELECT * FROM task_status_history WHERE task_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(req.params.id, req.user!.id);
  const sessions = db
    .prepare('SELECT * FROM time_entries WHERE task_id = ? AND user_id = ? ORDER BY started_at DESC LIMIT 20')
    .all(req.params.id, req.user!.id);
  const reports = db
    .prepare('SELECT * FROM task_reports WHERE task_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 10')
    .all(req.params.id, req.user!.id);
  const attachments = db
    .prepare('SELECT id, original_name, mime_type, size_bytes, created_at FROM attachments WHERE task_id = ? AND user_id = ? ORDER BY created_at DESC')
    .all(req.params.id, req.user!.id);
  res.json({ task, statusHistory, sessions, reports, attachments });
});

// =========================
// TASK TEMPLATES
// =========================
extRouter.get('/templates', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare('SELECT * FROM task_templates WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user!.id) as Array<Record<string, unknown>>;
  res.json({
    templates: rows.map((r) => ({
      ...r,
      tags: JSON.parse(String(r.tags_json || '[]')),
      subtasks: JSON.parse(String(r.subtasks_json || '[]')),
    })),
  });
});

extRouter.post('/templates', requireAuth, (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(2).max(80),
    title: z.string().trim().min(2).max(160),
    description: z.string().max(1000).optional(),
    priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
    estimated_minutes: z.number().int().min(5).max(480).optional(),
    recurrence: z.enum(['none', 'daily', 'weekly', 'monthly', 'yearly', 'custom']).optional(),
    tags: z.array(z.string().max(24)).max(6).optional(),
    subtasks: z.array(z.string().max(120)).max(12).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid template' });
    return;
  }
  const d = parsed.data;
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO task_templates (id, user_id, name, title, description, priority, estimated_minutes, recurrence, tags_json, subtasks_json)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    req.user!.id,
    d.name,
    d.title,
    d.description || '',
    d.priority || 'medium',
    d.estimated_minutes || 45,
    d.recurrence || 'none',
    JSON.stringify(d.tags || []),
    JSON.stringify(d.subtasks || []),
  );
  res.status(201).json({ id, ok: true });
});

extRouter.post('/templates/:id/instantiate', requireAuth, (req: AuthenticatedRequest, res) => {
  const tpl = db
    .prepare('SELECT * FROM task_templates WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as Record<string, unknown> | undefined;
  if (!tpl) {
    res.status(404).json({ error: 'Template not found' });
    return;
  }
  const taskId = crypto.randomUUID();
  const priorityXp: Record<string, number> = { low: 20, medium: 35, high: 50, urgent: 70 };
  const prio = String(tpl.priority || 'medium');
  db.prepare(`
    INSERT INTO tasks (id, user_id, title, description, status, priority, estimated_minutes, due_date, tags_json, xp_reward, recurrence)
    VALUES (?, ?, ?, ?, 'todo', ?, ?, ?, ?, ?, ?)
  `).run(
    taskId,
    req.user!.id,
    String(tpl.title),
    String(tpl.description || ''),
    prio,
    Number(tpl.estimated_minutes || 45),
    new Date().toISOString().slice(0, 10),
    String(tpl.tags_json || '[]'),
    priorityXp[prio] || 35,
    String(tpl.recurrence || 'none'),
  );
  const subs = JSON.parse(String(tpl.subtasks_json || '[]')) as string[];
  const insSub = db.prepare('INSERT INTO task_subtasks (id, user_id, task_id, title, is_done, sort_order) VALUES (?, ?, ?, ?, 0, ?)');
  subs.forEach((st, i) => insSub.run(crypto.randomUUID(), req.user!.id, taskId, st, i));
  logActivity(req.user!.id, 'task', taskId, 'created', `Created from template "${String(tpl.name)}"`);
  res.status(201).json({ taskId, ok: true });
});

extRouter.delete('/templates/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('DELETE FROM task_templates WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  res.json({ ok: true });
});

// =========================
// SCHEDULE CONFLICTS, SUGGESTIONS & MOVE TOMORROW
// =========================
extRouter.get('/schedule/conflicts', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT id, title, scheduled_start, scheduled_end
      FROM tasks
      WHERE user_id = ? AND status != 'done' AND scheduled_start IS NOT NULL AND scheduled_end IS NOT NULL
      ORDER BY scheduled_start ASC
    `)
    .all(req.user!.id) as Array<{ id: string; title: string; scheduled_start: string; scheduled_end: string }>;

  const conflicts: Array<{ a: { id: string; title: string }; b: { id: string; title: string }; overlapMinutes: number }> = [];
  for (let i = 0; i < rows.length; i++) {
    const aStart = new Date(rows[i].scheduled_start).getTime();
    const aEnd = new Date(rows[i].scheduled_end).getTime();
    for (let j = i + 1; j < rows.length; j++) {
      const bStart = new Date(rows[j].scheduled_start).getTime();
      const bEnd = new Date(rows[j].scheduled_end).getTime();
      if (bStart >= aEnd) break;
      const overlap = Math.min(aEnd, bEnd) - Math.max(aStart, bStart);
      if (overlap > 0) {
        conflicts.push({
          a: { id: rows[i].id, title: rows[i].title },
          b: { id: rows[j].id, title: rows[j].title },
          overlapMinutes: Math.round(overlap / 60_000),
        });
      }
    }
  }
  res.json({ conflicts });
});

extRouter.post('/schedule/suggest', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const dateStr =
    typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date)
      ? req.body.date
      : new Date().toISOString().slice(0, 10);
  const durationMin = Math.max(15, Math.min(240, Number(req.body?.duration_minutes) || 45));

  const existing = db
    .prepare(`
      SELECT scheduled_start, scheduled_end FROM tasks
      WHERE user_id = ? AND status != 'done' AND scheduled_start IS NOT NULL AND substr(scheduled_start, 1, 10) = ?
    `)
    .all(user.id, dateStr) as Array<{ scheduled_start: string; scheduled_end: string }>;

  const busy = existing
    .map((e) => ({ start: new Date(e.scheduled_start).getTime(), end: new Date(e.scheduled_end || e.scheduled_start).getTime() }))
    .sort((a, b) => a.start - b.start);

  const [y, m, d] = dateStr.split('-').map(Number);
  const startDay = Date.UTC(y, m - 1, d, user.work_start_hour, 0, 0);
  const endDay = Date.UTC(y, m - 1, d, user.work_end_hour, 0, 0);
  const durMs = durationMin * 60_000;
  const suggestions: Array<{ start: string; end: string; label: string }> = [];

  for (let cur = startDay; cur + durMs <= endDay && suggestions.length < 5; cur += 30 * 60_000) {
    const end = cur + durMs;
    const hit = busy.some((b) => cur < b.end && end > b.start);
    if (!hit) {
      const s = new Date(cur);
      const e = new Date(end);
      const fmt = (dt: Date) => `${String(dt.getUTCHours()).padStart(2, '0')}:${String(dt.getUTCMinutes()).padStart(2, '0')}`;
      suggestions.push({ start: s.toISOString(), end: e.toISOString(), label: `${fmt(s)} – ${fmt(e)} UTC` });
      cur = end;
    }
  }
  res.json({ date: dateStr, suggestions });
});

extRouter.post('/tasks/:id/move-tomorrow', requireAuth, (req: AuthenticatedRequest, res) => {
  const existing = db
    .prepare('SELECT id, title, estimated_minutes, scheduled_start FROM tasks WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as { id: string; title: string; estimated_minutes: number; scheduled_start: string | null } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }
  const base = existing.scheduled_start ? new Date(existing.scheduled_start) : new Date();
  base.setUTCDate(base.getUTCDate() + 1);
  if (!existing.scheduled_start) base.setUTCHours(req.user!.work_start_hour, 0, 0, 0);
  const end = new Date(base.getTime() + Math.max(15, existing.estimated_minutes || 45) * 60_000);
  db.prepare("UPDATE tasks SET scheduled_start = ?, scheduled_end = ?, due_date = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?").run(
    base.toISOString(),
    end.toISOString(),
    base.toISOString().slice(0, 10),
    existing.id,
    req.user!.id,
  );
  logActivity(req.user!.id, 'task', existing.id, 'rescheduled', `Moved "${existing.title}" to ${base.toISOString().slice(0, 10)}`);
  res.json({ ok: true, scheduled_start: base.toISOString(), scheduled_end: end.toISOString() });
});

// =========================
// TIMER PAUSE / RESUME / DISTRACTION
// =========================
extRouter.post('/timer/pause', requireAuth, (req: AuthenticatedRequest, res) => {
  const entry = db
    .prepare('SELECT * FROM time_entries WHERE user_id = ? AND is_active = 1 ORDER BY started_at DESC LIMIT 1')
    .get(req.user!.id) as Record<string, unknown> | undefined;
  if (!entry) {
    res.status(404).json({ error: 'No active timer to pause.', code: 'NO_ACTIVE_TIMER' });
    return;
  }
  if (entry.paused_at) {
    res.json({ active: entry });
    return;
  }
  const nowIso = new Date().toISOString();
  const events = JSON.parse(String(entry.pause_events_json || '[]')) as Array<Record<string, unknown>>;
  events.push({ paused_at: nowIso });
  db.prepare("UPDATE time_entries SET paused_at = ?, status = 'paused', pause_count = pause_count + 1, pause_events_json = ? WHERE id = ?").run(
    nowIso,
    JSON.stringify(events),
    String(entry.id),
  );
  // Mirror into focus_sessions and open a focus_breaks record
  const fsRow = db.prepare('SELECT id FROM focus_sessions WHERE time_entry_id = ?').get(String(entry.id)) as { id: string } | undefined;
  if (fsRow) {
    db.prepare("UPDATE focus_sessions SET status = 'paused' WHERE id = ?").run(fsRow.id);
  }
  db.prepare(
    'INSERT INTO focus_breaks (id, user_id, focus_session_id, time_entry_id, started_at, reason) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(crypto.randomUUID(), req.user!.id, fsRow?.id || null, String(entry.id), nowIso, 'pause');

  const updated = db
    .prepare(`
      SELECT te.*, t.title as task_title, p.name as project_name, p.color as project_color
      FROM time_entries te
      LEFT JOIN tasks t ON t.id = te.task_id
      LEFT JOIN projects p ON p.id = te.project_id
      WHERE te.id = ?
    `)
    .get(String(entry.id));
  res.json({ active: updated });
});

extRouter.post('/timer/resume', requireAuth, (req: AuthenticatedRequest, res) => {
  const entry = db
    .prepare('SELECT * FROM time_entries WHERE user_id = ? AND is_active = 1 ORDER BY started_at DESC LIMIT 1')
    .get(req.user!.id) as Record<string, unknown> | undefined;
  if (!entry) {
    res.status(404).json({ error: 'No active timer found.', code: 'NO_ACTIVE_TIMER' });
    return;
  }
  if (!entry.paused_at) {
    res.json({ active: entry });
    return;
  }
  const nowIso = new Date().toISOString();
  const pausedMs = Math.max(0, Date.now() - new Date(String(entry.paused_at)).getTime());
  const breakSec = Math.round(pausedMs / 1000);
  const pausedTotal = Number(entry.paused_total_seconds || 0) + breakSec;
  const events = JSON.parse(String(entry.pause_events_json || '[]')) as Array<Record<string, unknown>>;
  if (events.length > 0 && !events[events.length - 1].resumed_at) {
    events[events.length - 1].resumed_at = nowIso;
  }
  db.prepare("UPDATE time_entries SET paused_at = NULL, status = 'running', paused_total_seconds = ?, pause_events_json = ? WHERE id = ?").run(
    pausedTotal,
    JSON.stringify(events),
    String(entry.id),
  );
  // Close open focus_breaks row & update focus_sessions
  db.prepare(
    'UPDATE focus_breaks SET ended_at = ?, duration_seconds = ? WHERE time_entry_id = ? AND ended_at IS NULL',
  ).run(nowIso, breakSec, String(entry.id));
  db.prepare("UPDATE focus_sessions SET status = 'running', paused_seconds = ? WHERE time_entry_id = ?").run(
    pausedTotal,
    String(entry.id),
  );

  const updated = db
    .prepare(`
      SELECT te.*, t.title as task_title, p.name as project_name, p.color as project_color
      FROM time_entries te
      LEFT JOIN tasks t ON t.id = te.task_id
      LEFT JOIN projects p ON p.id = te.project_id
      WHERE te.id = ?
    `)
    .get(String(entry.id));
  res.json({ active: updated });
});

extRouter.post('/timer/distraction', requireAuth, (req: AuthenticatedRequest, res) => {
  const entry = db
    .prepare('SELECT id FROM time_entries WHERE user_id = ? AND is_active = 1 ORDER BY started_at DESC LIMIT 1')
    .get(req.user!.id) as { id: string } | undefined;
  if (!entry) {
    res.status(404).json({ error: 'No active timer found.', code: 'NO_ACTIVE_TIMER' });
    return;
  }
  db.prepare('UPDATE time_entries SET distractions = distractions + 1 WHERE id = ?').run(entry.id);
  db.prepare('UPDATE focus_sessions SET distractions = distractions + 1 WHERE time_entry_id = ?').run(entry.id);
  const updated = db.prepare('SELECT distractions FROM time_entries WHERE id = ?').get(entry.id) as { distractions: number };
  res.json({ distractions: updated.distractions });
});

// =========================
// GOAL MILESTONES
// =========================
extRouter.get('/goals/:id/milestones', requireAuth, (req: AuthenticatedRequest, res) => {
  const milestones = db
    .prepare('SELECT * FROM goal_milestones WHERE goal_id = ? AND user_id = ? ORDER BY created_at ASC')
    .all(req.params.id, req.user!.id);
  res.json({ milestones });
});

extRouter.post('/goals/:id/milestones', requireAuth, (req: AuthenticatedRequest, res) => {
  const goal = db.prepare('SELECT id FROM goals WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id);
  if (!goal) {
    res.status(404).json({ error: 'Goal not found' });
    return;
  }
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  if (!title) {
    res.status(400).json({ error: 'Milestone title is required.' });
    return;
  }
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO goal_milestones (id, user_id, goal_id, title, due_date) VALUES (?, ?, ?, ?, ?)').run(
    id,
    req.user!.id,
    req.params.id,
    title.slice(0, 140),
    typeof req.body?.due_date === 'string' ? req.body.due_date : null,
  );
  res.status(201).json({ milestone: db.prepare('SELECT * FROM goal_milestones WHERE id = ?').get(id) });
});

extRouter.patch('/goal-milestones/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const existing = db
    .prepare('SELECT * FROM goal_milestones WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as { id: string; goal_id: string; is_completed: number; title: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Milestone not found' });
    return;
  }
  const next = req.body?.is_completed ? 1 : 0;
  db.prepare('UPDATE goal_milestones SET is_completed = ?, completed_at = ? WHERE id = ?').run(
    next,
    next ? new Date().toISOString() : null,
    existing.id,
  );
  if (next && !existing.is_completed) {
    awardXp(req.user!.id, 'milestone', 35, `Completed goal milestone: ${existing.title}`);
  }
  res.json({ ok: true, user: getSafeUserById(req.user!.id) });
});

extRouter.delete('/goal-milestones/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('DELETE FROM goal_milestones WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  res.json({ ok: true });
});

// =========================
// PROJECT DETAIL & MILESTONES
// =========================
extRouter.get('/projects/:id/detail', requireAuth, (req: AuthenticatedRequest, res) => {
  const project = db
    .prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) as task_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') as done_count,
        (SELECT COALESCE(SUM(te.duration_seconds), 0) FROM time_entries te WHERE te.project_id = p.id AND te.is_active = 0) as logged_seconds,
        (SELECT COALESCE(SUM(t.estimated_minutes), 0) FROM tasks t WHERE t.project_id = p.id) as estimated_minutes
      FROM projects p WHERE p.id = ? AND p.user_id = ?
    `)
    .get(req.params.id, req.user!.id);
  if (!project) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  const tasks = db.prepare('SELECT * FROM tasks WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC').all(req.params.id, req.user!.id);
  const milestones = db.prepare('SELECT * FROM project_milestones WHERE project_id = ? AND user_id = ? ORDER BY created_at ASC').all(req.params.id, req.user!.id);
  const goals = db.prepare('SELECT * FROM goals WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC').all(req.params.id, req.user!.id);
  const files = db
    .prepare('SELECT id, original_name, mime_type, size_bytes, created_at FROM attachments WHERE project_id = ? AND user_id = ? ORDER BY created_at DESC')
    .all(req.params.id, req.user!.id);
  const activity = db
    .prepare('SELECT * FROM activity_logs WHERE entity_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 20')
    .all(req.params.id, req.user!.id);
  res.json({ project, tasks, milestones, goals, files, activity });
});

extRouter.post('/projects/:id/milestones', requireAuth, (req: AuthenticatedRequest, res) => {
  const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id);
  if (!proj) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  const title = typeof req.body?.title === 'string' ? req.body.title.trim() : '';
  if (!title) {
    res.status(400).json({ error: 'Milestone title is required.' });
    return;
  }
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO project_milestones (id, user_id, project_id, title, description, due_date) VALUES (?, ?, ?, ?, ?, ?)').run(
    id,
    req.user!.id,
    req.params.id,
    title.slice(0, 140),
    typeof req.body?.description === 'string' ? req.body.description.slice(0, 500) : '',
    typeof req.body?.due_date === 'string' ? req.body.due_date : null,
  );
  logActivity(req.user!.id, 'project', req.params.id, 'milestone_added', `Added milestone: ${title}`);
  res.status(201).json({ milestone: db.prepare('SELECT * FROM project_milestones WHERE id = ?').get(id) });
});

extRouter.patch('/project-milestones/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const existing = db
    .prepare('SELECT * FROM project_milestones WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as { id: string; project_id: string; is_completed: number; title: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Milestone not found' });
    return;
  }
  const next = req.body?.is_completed ? 1 : 0;
  db.prepare('UPDATE project_milestones SET is_completed = ?, completed_at = ? WHERE id = ?').run(
    next,
    next ? new Date().toISOString() : null,
    existing.id,
  );
  if (next && !existing.is_completed) {
    awardXp(req.user!.id, 'milestone', 100, `Completed project milestone: ${existing.title}`);
    logActivity(req.user!.id, 'project', existing.project_id, 'milestone_done', `Completed milestone: ${existing.title}`);
  }
  res.json({ ok: true, user: getSafeUserById(req.user!.id) });
});

extRouter.delete('/project-milestones/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('DELETE FROM project_milestones WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  res.json({ ok: true });
});

// =========================
// PERSONAL REWARDS STORE
// =========================
extRouter.get('/rewards', requireAuth, (req: AuthenticatedRequest, res) => {
  const rewards = db.prepare('SELECT * FROM rewards WHERE user_id = ? ORDER BY is_redeemed ASC, xp_cost ASC').all(req.user!.id);
  const redemptions = db
    .prepare(`
      SELECT rr.*, r.title
      FROM reward_redemptions rr
      JOIN rewards r ON r.id = rr.reward_id
      WHERE rr.user_id = ?
      ORDER BY rr.redeemed_at DESC LIMIT 20
    `)
    .all(req.user!.id);
  res.json({ rewards, redemptions, xpBalance: req.user!.xp });
});

extRouter.post('/rewards', requireAuth, (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    title: z.string().trim().min(2).max(120),
    description: z.string().max(400).optional(),
    xp_cost: z.number().int().min(25).max(50000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid reward' });
    return;
  }
  const id = crypto.randomUUID();
  db.prepare('INSERT INTO rewards (id, user_id, title, description, xp_cost) VALUES (?, ?, ?, ?, ?)').run(
    id,
    req.user!.id,
    parsed.data.title,
    parsed.data.description || '',
    parsed.data.xp_cost,
  );
  res.status(201).json({ reward: db.prepare('SELECT * FROM rewards WHERE id = ?').get(id) });
});

extRouter.post('/rewards/:id/redeem', requireAuth, (req: AuthenticatedRequest, res) => {
  const reward = db
    .prepare('SELECT * FROM rewards WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as { id: string; title: string; xp_cost: number; is_redeemed: number } | undefined;
  if (!reward) {
    res.status(404).json({ error: 'Reward not found', code: 'NOT_FOUND' });
    return;
  }
  const user = req.user!;
  if (user.xp < reward.xp_cost) {
    res.status(400).json({ error: `Need ${reward.xp_cost - user.xp} more XP to unlock this reward.`, code: 'INSUFFICIENT_XP' });
    return;
  }
  db.prepare('INSERT INTO reward_redemptions (id, user_id, reward_id, xp_spent) VALUES (?, ?, ?, ?)').run(
    crypto.randomUUID(),
    user.id,
    reward.id,
    reward.xp_cost,
  );
  db.prepare("UPDATE rewards SET is_redeemed = 1, redeemed_at = datetime('now') WHERE id = ?").run(reward.id);
  const nextXp = Math.max(0, user.xp - reward.xp_cost);
  const nextLvl = calculateLevelFromXp(nextXp).level;
  db.prepare('UPDATE users SET xp = ?, level = ? WHERE id = ?').run(nextXp, nextLvl, user.id);
  db.prepare("INSERT INTO xp_events (id, user_id, source, amount, description) VALUES (?, ?, 'reward', ?, ?)").run(
    crypto.randomUUID(),
    user.id,
    -reward.xp_cost,
    `Redeemed reward: ${reward.title}`,
  );
  res.json({ ok: true, user: getSafeUserById(user.id) });
});

extRouter.delete('/rewards/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('DELETE FROM rewards WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  res.json({ ok: true });
});

// =========================
// FILE CENTER
// =========================
extRouter.get('/files', requireAuth, (req: AuthenticatedRequest, res) => {
  const filter = typeof req.query.filter === 'string' ? req.query.filter : 'all';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
  const rows = db
    .prepare(`
      SELECT a.id, a.report_id, a.task_id, a.project_id, a.original_name, a.mime_type, a.size_bytes, a.created_at,
             t.title as task_title, p.name as project_name, r.title as report_title
      FROM attachments a
      LEFT JOIN tasks t ON t.id = a.task_id
      LEFT JOIN projects p ON p.id = a.project_id
      LEFT JOIN task_reports r ON r.id = a.report_id
      WHERE a.user_id = ?
      ORDER BY a.created_at DESC
    `)
    .all(req.user!.id) as Array<Record<string, unknown>>;

  const filtered = rows.filter((f) => {
    const name = String(f.original_name || '').toLowerCase();
    const mime = String(f.mime_type || '').toLowerCase();
    if (q && !name.includes(q)) return false;
    if (filter === 'images') return mime.startsWith('image/');
    if (filter === 'documents') return mime.includes('pdf') || mime.includes('text') || mime.includes('word') || mime.includes('sheet') || name.endsWith('.md') || name.endsWith('.csv');
    if (filter === 'archives') return mime.includes('zip') || name.endsWith('.zip');
    if (filter === 'tasks') return Boolean(f.task_id || f.report_id);
    if (filter === 'projects') return Boolean(f.project_id);
    return true;
  });
  res.json({ files: filtered });
});

// =========================
// PERIOD REPORTS (DAILY / WEEKLY / MONTHLY / YEARLY)
// =========================
extRouter.get('/reports/period', requireAuth, (req: AuthenticatedRequest, res) => {
  const range = typeof req.query.range === 'string' ? req.query.range : 'weekly';
  const daysBack = range === 'daily' ? 0 : range === 'weekly' ? 6 : range === 'monthly' ? 29 : 364;
  const start = new Date();
  start.setUTCDate(start.getUTCDate() - daysBack);
  const startIso = start.toISOString().slice(0, 10);
  const userId = req.user!.id;

  const focus = db
    .prepare(`
      SELECT COALESCE(SUM(duration_seconds), 0) as total_sec, COUNT(*) as sessions
      FROM time_entries WHERE user_id = ? AND is_active = 0 AND substr(started_at, 1, 10) >= ?
    `)
    .get(userId, startIso) as { total_sec: number; sessions: number };

  const tasks = db
    .prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) as completed,
        COALESCE(SUM(estimated_minutes), 0) as planned_min,
        COALESCE(SUM(actual_minutes), 0) as actual_min
      FROM tasks WHERE user_id = ? AND (substr(created_at, 1, 10) >= ? OR substr(COALESCE(completed_at,''), 1, 10) >= ?)
    `)
    .get(userId, startIso, startIso) as { total: number; completed: number; planned_min: number; actual_min: number };

  const xpEarned = (db
    .prepare('SELECT COALESCE(SUM(amount), 0) as total FROM xp_events WHERE user_id = ? AND amount > 0 AND substr(created_at, 1, 10) >= ?')
    .get(userId, startIso) as { total: number }).total;

  const goalsDone = (db
    .prepare("SELECT COUNT(*) as c FROM goals WHERE user_id = ? AND status = 'completed' AND substr(COALESCE(completed_at,''), 1, 10) >= ?")
    .get(userId, startIso) as { c: number }).c;

  res.json({
    range,
    startDate: startIso,
    endDate: new Date().toISOString().slice(0, 10),
    focusMinutes: Math.round((focus.total_sec || 0) / 60),
    focusHours: Number(((focus.total_sec || 0) / 3600).toFixed(1)),
    sessions: focus.sessions || 0,
    tasksTotal: tasks.total || 0,
    tasksCompleted: tasks.completed || 0,
    plannedMinutes: tasks.planned_min || 0,
    actualMinutes: tasks.actual_min || 0,
    xpEarned: xpEarned || 0,
    goalsCompleted: goalsDone || 0,
  });
});

// =========================
// SPECIALIZED AI ENDPOINTS
// =========================
async function handleStructuredAi(
  req: AuthenticatedRequest,
  res: Parameters<typeof extRouter.post>[1] extends never ? never : import('express').Response,
  prompt: string,
) {
  try {
    const lang = req.body?.language === 'fa' || req.body?.language === 'en' ? req.body.language : undefined;
    const result = await runProductivityAssistant(req.user!, prompt, [], lang);
    res.json({ reply: result.reply, suggestedTasks: result.suggestedTasks });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'AI service unavailable.';
    const code = msg.toLowerCase().includes('gemini api key') ? 'AI_NOT_CONFIGURED' : 'INTERNAL_ERROR';
    res.status(502).json({ error: msg, code });
  }
}

extRouter.post('/ai/task-breakdown', requireAuth, async (req: AuthenticatedRequest, res) => {
  const goal = typeof req.body?.goal === 'string' ? req.body.goal.trim() : '';
  if (!goal) {
    res.status(400).json({ error: 'Please describe the goal or project to break down.' });
    return;
  }
  await handleStructuredAi(
    req,
    res,
    `Break down this goal into clear, concrete execution steps across Research, Design, Implementation, Testing, and Delivery. Return 3 to 4 concrete suggestedTasks ready to add directly:\n\n"${goal}"`,
  );
});

extRouter.post('/ai/plan-day', requireAuth, async (req: AuthenticatedRequest, res) => {
  const dateLabel = typeof req.body?.date === 'string' ? req.body.date : 'tomorrow';
  await handleStructuredAi(
    req,
    res,
    `Create a realistic time-blocked deep work plan for ${dateLabel} inside my configured work window using my open tasks, priorities, deadlines, and recommended breaks.`,
  );
});

extRouter.post('/ai/weekly-review', requireAuth, async (req: AuthenticatedRequest, res) => {
  await handleStructuredAi(
    req,
    res,
    'Generate a structured Weekly Productivity Review covering overall output, completed highlights, overdue/at-risk goals, focus consistency, and 3 concrete adjustments for next week.',
  );
});

// Suppress unused import warning cleanly
export type { SuggestedTask };

// =========================
// SECURITY, SESSIONS, DATA EXPORT & ACCOUNT DELETION
// =========================
extRouter.post('/auth/change-password', requireAuth, (req: AuthenticatedRequest, res) => {
  const schema = z.object({
    currentPassword: z.string().min(1),
    newPassword: z.string().min(8).max(128),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid password payload' });
    return;
  }
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as { password_hash: string } | undefined;
  if (!row || !verifyPassword(parsed.data.currentPassword, row.password_hash)) {
    res.status(401).json({ error: 'Current password is incorrect.', code: 'WRONG_CURRENT_PASSWORD' });
    return;
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hashPassword(parsed.data.newPassword), req.user!.id);
  logActivity(req.user!.id, 'security', req.user!.id, 'password_changed', 'Account password updated');
  res.json({ ok: true });
});

extRouter.get('/auth/sessions', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare('SELECT token_hash, device_label, created_at, expires_at FROM sessions WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user!.id) as Array<{ token_hash: string; device_label: string; created_at: string; expires_at: string }>;
  res.json({
    sessions: rows.map((r) => ({
      id: r.token_hash.slice(0, 12),
      device_label: r.device_label || 'Browser session',
      created_at: r.created_at,
      expires_at: r.expires_at,
      isCurrent: r.token_hash === req.sessionTokenHash,
    })),
  });
});

extRouter.delete('/auth/sessions/:prefix', requireAuth, (req: AuthenticatedRequest, res) => {
  const prefix = req.params.prefix;
  if (!/^[a-f0-9]{12}$/.test(prefix)) {
    res.status(400).json({ error: 'Invalid session ID.' });
    return;
  }
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND substr(token_hash, 1, 12) = ?').run(req.user!.id, prefix);
  res.json({ ok: true });
});

extRouter.get('/auth/export-data', requireAuth, (req: AuthenticatedRequest, res) => {
  const uid = req.user!.id;
  const payload = {
    exportedAt: new Date().toISOString(),
    user: getSafeUserById(uid),
    projects: db.prepare('SELECT * FROM projects WHERE user_id = ?').all(uid),
    tasks: db.prepare('SELECT * FROM tasks WHERE user_id = ?').all(uid),
    subtasks: db.prepare('SELECT * FROM task_subtasks WHERE user_id = ?').all(uid),
    timeEntries: db.prepare('SELECT * FROM time_entries WHERE user_id = ?').all(uid),
    goals: db.prepare('SELECT * FROM goals WHERE user_id = ?').all(uid),
    reports: db.prepare('SELECT * FROM task_reports WHERE user_id = ?').all(uid),
    xpEvents: db.prepare('SELECT * FROM xp_events WHERE user_id = ?').all(uid),
    rewards: db.prepare('SELECT * FROM rewards WHERE user_id = ?').all(uid),
  };
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="devflow-personal-data.json"');
  res.send(JSON.stringify(payload, null, 2));
});

extRouter.delete('/auth/account', requireAuth, (req: AuthenticatedRequest, res) => {
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user!.id) as { password_hash: string } | undefined;
  if (!row || !verifyPassword(password, row.password_hash)) {
    res.status(401).json({ error: 'Please confirm your current password to delete your account.', code: 'WRONG_CURRENT_PASSWORD' });
    return;
  }
  if (req.sessionTokenHash) destroySession(req.sessionTokenHash);
  db.prepare('DELETE FROM users WHERE id = ?').run(req.user!.id);
  clearSessionCookie(res);
  res.json({ ok: true });
});

extRouter.get('/scheduler/status', requireAuth, (req: AuthenticatedRequest, res) => {
  res.json(getSchedulerStatus(req.user!.id));
});

// =========================
// PRODUCTIVITY INSIGHTS (REAL SQLITE DATA ONLY)
// =========================
extRouter.get('/insights', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const dailyGoalMin = Math.max(15, Number(req.user!.daily_focus_goal_min || 180));
  const now = new Date();
  const toIso = (d: Date) => d.toISOString().slice(0, 10);
  const todayIso = toIso(now);

  // Pull real time entries & completed tasks for the last 180 days (also for streaks)
  const since180 = new Date(now);
  since180.setUTCDate(since180.getUTCDate() - 179);
  const since180Iso = toIso(since180);

  const entries = db
    .prepare(`
      SELECT started_at, duration_seconds
      FROM time_entries
      WHERE user_id = ? AND is_active = 0 AND duration_seconds > 0 AND substr(started_at, 1, 10) >= ?
      ORDER BY started_at ASC
    `)
    .all(userId, since180Iso) as Array<{ started_at: string; duration_seconds: number }>;

  const allTasks = db
    .prepare(`
      SELECT id, status, due_date, scheduled_start, estimated_minutes, actual_minutes, completed_at, created_at
      FROM tasks
      WHERE user_id = ?
    `)
    .all(userId) as Array<{
    id: string;
    status: string;
    due_date: string | null;
    scheduled_start: string | null;
    estimated_minutes: number;
    actual_minutes: number;
    completed_at: string | null;
    created_at: string;
  }>;

  // Map daily focus minutes, sessions, and completed task counts
  const dayMap = new Map<string, { minutes: number; sessions: number; completed: number }>();
  const touchDay = (iso: string) => {
    let cur = dayMap.get(iso);
    if (!cur) {
      cur = { minutes: 0, sessions: 0, completed: 0 };
      dayMap.set(iso, cur);
    }
    return cur;
  };

  const hourMinutes = new Array<number>(24).fill(0);
  const weekdayMinutes = new Array<number>(7).fill(0);
  const weekdayActiveCounts = new Array<number>(7).fill(0);
  const activeDatesSet = new Set<string>();

  for (const e of entries) {
    const iso = String(e.started_at).slice(0, 10);
    const min = Math.round((Number(e.duration_seconds) || 0) / 60);
    const row = touchDay(iso);
    row.minutes += min;
    row.sessions += 1;
    if (min > 0) activeDatesSet.add(iso);

    const dt = new Date(e.started_at);
    if (!Number.isNaN(dt.getTime())) {
      hourMinutes[dt.getUTCHours()] += min;
      weekdayMinutes[dt.getUTCDay()] += min;
    }
  }

  for (const tk of allTasks) {
    if (tk.status === 'done' && tk.completed_at) {
      const iso = String(tk.completed_at).slice(0, 10);
      touchDay(iso).completed += 1;
      activeDatesSet.add(iso);
    }
  }

  for (const iso of activeDatesSet) {
    const dt = new Date(`${iso}T12:00:00Z`);
    if (!Number.isNaN(dt.getTime())) {
      weekdayActiveCounts[dt.getUTCDay()] += 1;
    }
  }

  const activeDays = activeDatesSet.size;
  const hasEnoughData = activeDays >= 3;

  // Today efficiency
  const todayTasks = allTasks.filter((tk) => {
    const dueIso = tk.due_date ? String(tk.due_date).slice(0, 10) : null;
    const schedIso = tk.scheduled_start ? String(tk.scheduled_start).slice(0, 10) : null;
    const doneIso = tk.completed_at ? String(tk.completed_at).slice(0, 10) : null;
    return dueIso === todayIso || schedIso === todayIso || doneIso === todayIso;
  });
  const todayTasksDone = todayTasks.filter((tk) => tk.status === 'done').length;
  const todayCompletionPct = todayTasks.length > 0 ? Math.round((todayTasksDone / todayTasks.length) * 100) : 0;
  const todayFocusMinutes = dayMap.get(todayIso)?.minutes || 0;
  const plannedTodayMinutes = todayTasks.reduce((sum, tk) => sum + (Number(tk.estimated_minutes) || 0), 0);
  const focusTargetMin = plannedTodayMinutes > 0 ? plannedTodayMinutes : dailyGoalMin;
  const focusEfficiencyPct = focusTargetMin > 0 ? Math.round((todayFocusMinutes / focusTargetMin) * 100) : 0;

  // Estimation accuracy: average (actual_minutes / estimated_minutes)
  const estSamples = allTasks.filter(
    (tk) => tk.status === 'done' && Number(tk.actual_minutes) > 0 && Number(tk.estimated_minutes) > 0,
  );
  const estimationAccuracy =
    estSamples.length > 0
      ? {
          ratio: Number(
            (
              estSamples.reduce((acc, tk) => acc + tk.actual_minutes / tk.estimated_minutes, 0) /
              estSamples.length
            ).toFixed(2),
          ),
          samples: estSamples.length,
        }
      : null;

  // Helper for window totals
  const summarizeWindow = (daysAgoStart: number, daysAgoEnd: number) => {
    let focusMin = 0;
    let tasksDone = 0;
    let tasksTotal = 0;
    const startDt = new Date(now);
    startDt.setUTCDate(startDt.getUTCDate() - daysAgoStart);
    const endDt = new Date(now);
    endDt.setUTCDate(endDt.getUTCDate() - daysAgoEnd);
    const sIso = toIso(startDt);
    const eIso = toIso(endDt);

    for (const [iso, val] of dayMap.entries()) {
      if (iso >= sIso && iso <= eIso) {
        focusMin += val.minutes;
        tasksDone += val.completed;
      }
    }
    for (const tk of allTasks) {
      const refIso = (tk.due_date || tk.created_at || '').slice(0, 10);
      if (refIso >= sIso && refIso <= eIso) tasksTotal += 1;
    }
    const denom = Math.max(tasksTotal, tasksDone);
    return {
      focusMinutes: focusMin,
      focusHours: Number((focusMin / 60).toFixed(1)),
      tasksDone,
      tasksTotal: denom,
      completionPct: denom > 0 ? Math.round((tasksDone / denom) * 100) : 0,
    };
  };

  const thisWeek = summarizeWindow(6, 0);
  const lastWeek = summarizeWindow(13, 7);
  const pctDelta = (cur: number, prev: number) => {
    if (prev === 0) return cur > 0 ? 100 : 0;
    return Math.round(((cur - prev) / prev) * 100);
  };

  // Best focus hour
  let bestFocusHour: number | null = null;
  let maxHourMin = 0;
  for (let h = 0; h < 24; h++) {
    if (hourMinutes[h] > maxHourMin) {
      maxHourMin = hourMinutes[h];
      bestFocusHour = h;
    }
  }

  // Best & worst weekday (among days with recorded focus)
  let bestWeekday: number | null = null;
  let worstWeekday: number | null = null;
  let maxWd = -1;
  let minWd = Number.POSITIVE_INFINITY;
  let activeWdCount = 0;
  for (let wd = 0; wd < 7; wd++) {
    if (weekdayMinutes[wd] > 0) {
      activeWdCount += 1;
      if (weekdayMinutes[wd] > maxWd) {
        maxWd = weekdayMinutes[wd];
        bestWeekday = wd;
      }
      if (weekdayMinutes[wd] < minWd) {
        minWd = weekdayMinutes[wd];
        worstWeekday = wd;
      }
    }
  }
  if (activeWdCount < 2) worstWeekday = null;

  // Last 7 days bar series
  const last7Days: Array<{ date: string; focusMinutes: number; tasksDone: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - i);
    const iso = toIso(d);
    const entry = dayMap.get(iso);
    last7Days.push({
      date: iso,
      focusMinutes: entry?.minutes || 0,
      tasksDone: entry?.completed || 0,
    });
  }

  // 30-day heatmap
  const heatmap30: Array<{ date: string; minutes: number; sessions: number; completed: number }> = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() - i);
    const iso = toIso(d);
    const entry = dayMap.get(iso);
    heatmap30.push({
      date: iso,
      minutes: entry?.minutes || 0,
      sessions: entry?.sessions || 0,
      completed: entry?.completed || 0,
    });
  }

  // Current & Best streak from real sorted active dates
  const sortedDates = [...activeDatesSet].sort();
  let bestStreak = 0;
  let run = 0;
  let prevTime: number | null = null;
  for (const iso of sortedDates) {
    const t = new Date(`${iso}T12:00:00Z`).getTime();
    if (prevTime !== null && Math.round((t - prevTime) / 86_400_000) === 1) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > bestStreak) bestStreak = run;
    prevTime = t;
  }

  let currentStreak = 0;
  const cursor = new Date(`${todayIso}T12:00:00Z`);
  if (!activeDatesSet.has(todayIso)) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }
  while (activeDatesSet.has(toIso(cursor))) {
    currentStreak += 1;
    cursor.setUTCDate(cursor.getUTCDate() - 1);
  }

  res.json({
    hasEnoughData,
    activeDays,
    minDaysRequired: 3,
    today: {
      tasksTotal: todayTasks.length,
      tasksDone: todayTasksDone,
      completionPct: todayCompletionPct,
      focusMinutes: todayFocusMinutes,
      focusHours: Number((todayFocusMinutes / 60).toFixed(1)),
      plannedMinutes: plannedTodayMinutes,
      plannedHours: Number((plannedTodayMinutes / 60).toFixed(1)),
      targetMinutes: focusTargetMin,
      targetHours: Number((focusTargetMin / 60).toFixed(1)),
      focusEfficiencyPct,
      usingDailyGoalFallback: plannedTodayMinutes === 0,
    },
    estimationAccuracy,
    weekComparison: {
      thisWeek,
      lastWeek,
      delta: {
        focusPct: pctDelta(thisWeek.focusMinutes, lastWeek.focusMinutes),
        tasksPct: pctDelta(thisWeek.tasksDone, lastWeek.tasksDone),
        completionDelta: thisWeek.completionPct - lastWeek.completionPct,
      },
    },
    bestFocusHour,
    bestFocusHourMinutes: bestFocusHour !== null ? hourMinutes[bestFocusHour] : 0,
    bestWeekday,
    worstWeekday,
    last7Days,
    heatmap30,
    streaks: {
      current: currentStreak,
      best: Math.max(bestStreak, req.user!.streak_days || 0, currentStreak),
    },
    weeklyReviewFallback: {
      focusHours: thisWeek.focusHours,
      tasksDone: thisWeek.tasksDone,
      completionPct: thisWeek.completionPct,
      focusDeltaPct: pctDelta(thisWeek.focusMinutes, lastWeek.focusMinutes),
      tasksDeltaPct: pctDelta(thisWeek.tasksDone, lastWeek.tasksDone),
      streakDays: currentStreak,
    },
  });
});

// =========================
// NATURAL LANGUAGE QUICK-ADD PARSER (AI + LOCAL FALLBACK)
// =========================
extRouter.post('/tasks/parse-nl', requireAuth, async (req: AuthenticatedRequest, res) => {
  const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
  if (!text) {
    res.status(400).json({ error: 'Input text is required.', code: 'VALIDATION_ERROR' });
    return;
  }
  const projects = db
    .prepare('SELECT id, name FROM projects WHERE user_id = ? AND status != ?')
    .all(req.user!.id, 'archived') as Array<{ id: string; name: string }>;

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    res.json({ source: 'local', parsed: null });
    return;
  }

  try {
    const { GoogleGenAI } = await import('@google/genai');
    const ai = new GoogleGenAI({ apiKey });
    const projNames = projects.map((p) => p.name).join(', ') || 'None';
    const prompt = [
      'Parse this task quick-add sentence (may be Persian or English) into strict JSON only (no markdown fences).',
      `Available user projects: ${projNames}`,
      'Return JSON with keys: {"title": string, "startPreset": "now"|"today"|"tomorrow", "startTime": "HH:MM"|null, "durationMinutes": number|null, "priority": "low"|"medium"|"high"|"urgent"|null, "projectName": string|null}.',
      `Sentence: "${text.slice(0, 300)}"`,
    ].join('\n');

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
      config: { responseMimeType: 'application/json' },
    });
    const raw = (response.text || '').trim();
    const json = JSON.parse(raw) as {
      title?: string;
      startPreset?: string;
      startTime?: string | null;
      durationMinutes?: number | null;
      priority?: string | null;
      projectName?: string | null;
    };
    const matchedProj = json.projectName
      ? projects.find((p) => p.name.toLowerCase() === String(json.projectName).toLowerCase() || p.name.toLowerCase().includes(String(json.projectName).toLowerCase()))
      : undefined;

    res.json({
      source: 'ai',
      parsed: {
        title: typeof json.title === 'string' && json.title.trim() ? json.title.trim().slice(0, 160) : text,
        startPreset: json.startPreset === 'now' || json.startPreset === 'tomorrow' ? json.startPreset : 'today',
        startTime: typeof json.startTime === 'string' && /^\d{2}:\d{2}$/.test(json.startTime) ? json.startTime : null,
        durationMinutes:
          typeof json.durationMinutes === 'number' && Number.isFinite(json.durationMinutes)
            ? Math.max(5, Math.min(480, Math.round(json.durationMinutes)))
            : null,
        priority:
          json.priority === 'low' || json.priority === 'medium' || json.priority === 'high' || json.priority === 'urgent'
            ? json.priority
            : null,
        projectId: matchedProj?.id || null,
        projectName: matchedProj?.name || null,
      },
    });
  } catch {
    res.json({ source: 'local', parsed: null });
  }
});
