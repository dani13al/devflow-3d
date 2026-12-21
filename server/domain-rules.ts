import crypto from 'node:crypto';
import { db } from './db.ts';

export const NO_XP_REASON = 'No XP: no focus session or report';

export type RecurrenceMode = 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';

export interface XpEligibilityResult {
  eligible: boolean;
  reason: string | null;
  activeSeconds: number;
  requiredSeconds: number;
  hasQualifyingReport: boolean;
}

/**
 * Pure threshold rule:
 * Minimum required active focus time is 5 minutes (300s) OR 50% of estimated_minutes, whichever is LESS.
 */
export function getRequiredFocusSecondsForXp(estimatedMinutes: number): number {
  const est = Math.max(1, Number(estimatedMinutes) || 45);
  const halfEstSec = Math.round(est * 0.5 * 60);
  return Math.min(300, halfEstSec);
}

/**
 * Enforces anti-cheat XP rules for completing a task:
 * 1. XP can only be granted once (`xp_awarded === 0 && !existingCompletedXp`).
 * 2. User must have either:
 *    (a) >= min(5 min, 50% estimated) of active completed timer seconds on this task, OR
 *    (b) a linked report whose summary ("What did you do") is at least 20 trimmed characters.
 */
export function checkTaskXpEligibility(
  taskId: string,
  userId: string,
  estimatedMinutes: number,
  xpAlreadyAwarded: number,
): XpEligibilityResult {
  if (xpAlreadyAwarded) {
    return {
      eligible: false,
      reason: 'XP already awarded for this task',
      activeSeconds: 0,
      requiredSeconds: getRequiredFocusSecondsForXp(estimatedMinutes),
      hasQualifyingReport: false,
    };
  }

  const requiredSeconds = getRequiredFocusSecondsForXp(estimatedMinutes);
  const timerRow = db
    .prepare(
      'SELECT COALESCE(SUM(duration_seconds), 0) as total_sec FROM time_entries WHERE task_id = ? AND user_id = ? AND is_active = 0',
    )
    .get(taskId, userId) as { total_sec: number };
  const activeSeconds = Number(timerRow?.total_sec || 0);

  const reportRow = db
    .prepare(
      'SELECT COUNT(*) as c FROM task_reports WHERE task_id = ? AND user_id = ? AND length(trim(summary)) >= 20',
    )
    .get(taskId, userId) as { c: number };
  const hasQualifyingReport = Number(reportRow?.c || 0) > 0;

  if (activeSeconds >= requiredSeconds || hasQualifyingReport) {
    return {
      eligible: true,
      reason: null,
      activeSeconds,
      requiredSeconds,
      hasQualifyingReport,
    };
  }

  return {
    eligible: false,
    reason: NO_XP_REASON,
    activeSeconds,
    requiredSeconds,
    hasQualifyingReport: false,
  };
}

/**
 * Computes the next YYYY-MM-DD due date for a recurring task.
 * customDays uses JS UTC day indices: 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat.
 */
export function computeNextDueDate(
  recurrence: string,
  baseDateIso: string,
  customDays: number[] = [],
): string | null {
  const cleanBase = /^\d{4}-\d{2}-\d{2}$/.test(baseDateIso.slice(0, 10))
    ? baseDateIso.slice(0, 10)
    : new Date().toISOString().slice(0, 10);
  const [y, m, d] = cleanBase.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));

  switch (recurrence) {
    case 'daily':
      dt.setUTCDate(dt.getUTCDate() + 1);
      return dt.toISOString().slice(0, 10);
    case 'weekly':
      dt.setUTCDate(dt.getUTCDate() + 7);
      return dt.toISOString().slice(0, 10);
    case 'monthly':
      dt.setUTCMonth(dt.getUTCMonth() + 1);
      return dt.toISOString().slice(0, 10);
    case 'yearly':
      dt.setUTCFullYear(dt.getUTCFullYear() + 1);
      return dt.toISOString().slice(0, 10);
    case 'custom': {
      const validDays = Array.from(
        new Set(customDays.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)),
      ).sort((a, b) => a - b);
      if (validDays.length === 0) return null;
      for (let offset = 1; offset <= 7; offset++) {
        const probe = new Date(dt);
        probe.setUTCDate(probe.getUTCDate() + offset);
        if (validDays.includes(probe.getUTCDay())) {
          return probe.toISOString().slice(0, 10);
        }
      }
      return null;
    }
    default:
      return null;
  }
}

function shiftIsoToDate(isoTimestamp: string | null, nextDate: string): string | null {
  if (!isoTimestamp) return null;
  const timePart = isoTimestamp.includes('T') ? isoTimestamp.split('T')[1] : '09:00:00.000Z';
  return `${nextDate}T${timePart}`;
}

/**
 * Idempotently spawns the next occurrence of a completed recurring task.
 * Protected by UNIQUE dedupe_key (`recur:<sourceTaskId>:<nextDueDate>`).
 */
export function spawnNextRecurringTask(taskId: string): { created: boolean; taskId?: string; nextDueDate?: string } {
  const row = db.prepare('SELECT * FROM tasks WHERE id = ?').get(taskId) as Record<string, unknown> | undefined;
  if (!row) return { created: false };

  const recurrence = String(row.recurrence || 'none');
  if (recurrence === 'none' || row.status !== 'done') return { created: false };

  let customDays: number[] = [];
  try {
    const parsed = JSON.parse(String(row.recurrence_days_json || '[]'));
    if (Array.isArray(parsed)) customDays = parsed;
  } catch {
    customDays = [];
  }

  const baseDate = String(
    row.due_date || row.completed_at || new Date().toISOString().slice(0, 10),
  ).slice(0, 10);
  const nextDueDate = computeNextDueDate(recurrence, baseDate, customDays);
  if (!nextDueDate) return { created: false };

  const dedupeKey = `recur:${String(row.id)}:${nextDueDate}`;
  const existing = db
    .prepare('SELECT id FROM tasks WHERE recurrence_dedupe_key = ?')
    .get(dedupeKey) as { id: string } | undefined;
  if (existing) return { created: false, nextDueDate };

  const nextId = crypto.randomUUID();
  const nextStart = shiftIsoToDate(row.scheduled_start as string | null, nextDueDate);
  const nextEnd = shiftIsoToDate(row.scheduled_end as string | null, nextDueDate);

  try {
    db.prepare(`
      INSERT INTO tasks (
        id, user_id, project_id, category_id, goal_id, title, description, status, priority,
        estimated_minutes, actual_minutes, due_date, scheduled_start, scheduled_end,
        recurrence, recurrence_days_json, recurrence_parent_id, recurrence_dedupe_key,
        reminder_minutes_before, break_minutes, notes, tags_json, xp_reward, xp_awarded,
        completed_at, progress_percent
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 'todo', ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, NULL, 0)
    `).run(
      nextId,
      String(row.user_id),
      (row.project_id as string | null) || null,
      (row.category_id as string | null) || null,
      (row.goal_id as string | null) || null,
      String(row.title),
      String(row.description || ''),
      String(row.priority || 'medium'),
      Number(row.estimated_minutes || 45),
      nextDueDate,
      nextStart,
      nextEnd,
      recurrence,
      JSON.stringify(customDays),
      String(row.id),
      dedupeKey,
      Number(row.reminder_minutes_before ?? 10),
      Number(row.break_minutes ?? 5),
      String(row.notes || ''),
      String(row.tags_json || '[]'),
      Number(row.xp_reward || 35),
    );

    // Clone subtasks as unchecked items for the new recurring instance
    const subs = db
      .prepare('SELECT title, sort_order FROM task_subtasks WHERE task_id = ? AND user_id = ? ORDER BY sort_order ASC')
      .all(String(row.id), String(row.user_id)) as Array<{ title: string; sort_order: number }>;
    const insSub = db.prepare(
      'INSERT INTO task_subtasks (id, user_id, task_id, title, is_done, sort_order) VALUES (?, ?, ?, ?, 0, ?)',
    );
    for (const s of subs) {
      insSub.run(crypto.randomUUID(), String(row.user_id), nextId, s.title, s.sort_order);
    }

    db.prepare(
      'INSERT INTO task_status_history (id, user_id, task_id, from_status, to_status, note) VALUES (?, ?, ?, NULL, ?, ?)',
    ).run(
      crypto.randomUUID(),
      String(row.user_id),
      nextId,
      'todo',
      `Auto-created from recurring task (${recurrence})`,
    );

    return { created: true, taskId: nextId, nextDueDate };
  } catch {
    // UNIQUE dedupe_key constraint caught a concurrent duplicate attempt
    return { created: false, nextDueDate };
  }
}
