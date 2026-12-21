import crypto from 'node:crypto';
import { db } from './db.ts';
import { sendWebPushToUser } from './push.ts';
import { spawnNextRecurringTask } from './domain-rules.ts';

let schedulerHandle: NodeJS.Timeout | null = null;
let ticking = false;

export function enqueueJob(
  userId: string,
  jobType: string,
  dedupeKey: string,
  runAtIso: string,
  payload: Record<string, unknown> = {},
) {
  db.prepare(`
    INSERT INTO scheduled_jobs (id, user_id, job_type, dedupe_key, payload_json, run_at, status)
    VALUES (?, ?, ?, ?, ?, ?, 'pending')
    ON CONFLICT(dedupe_key) DO NOTHING
  `).run(crypto.randomUUID(), userId, jobType, dedupeKey, JSON.stringify(payload), runAtIso);
}

async function deliverNotification(
  userId: string,
  title: string,
  body: string,
  category: string,
  taskId?: string | null,
) {
  db.prepare(`
    INSERT INTO notifications (id, user_id, title, body, category)
    VALUES (?, ?, ?, ?, ?)
  `).run(crypto.randomUUID(), userId, title, body, category);

  // Real Web Push delivery (silently no-ops when VAPID is unset; deletes 404/410 subscriptions)
  await sendWebPushToUser(userId, {
    title,
    body,
    category,
    taskId: taskId || null,
    url: taskId ? `/focus?taskId=${encodeURIComponent(taskId)}` : '/',
  });
}

function scanAndEnqueueTaskJobs() {
  const now = new Date();
  const nowIso = now.toISOString();
  const horizonIso = new Date(now.getTime() + 60 * 60_000).toISOString();

  // 1. Task start reminders (5m / 10m / at start time)
  const upcoming = db
    .prepare(`
      SELECT t.id, t.user_id, t.title, t.scheduled_start, t.estimated_minutes, t.reminder_minutes_before,
             u.notifications_enabled, u.notif_prefs_json
      FROM tasks t
      JOIN users u ON u.id = t.user_id
      WHERE t.status NOT IN ('done', 'cancelled')
        AND t.scheduled_start IS NOT NULL
        AND t.scheduled_start >= ?
        AND t.scheduled_start <= ?
    `)
    .all(new Date(now.getTime() - 10 * 60_000).toISOString(), horizonIso) as Array<{
    id: string;
    user_id: string;
    title: string;
    scheduled_start: string;
    estimated_minutes: number;
    reminder_minutes_before: number;
    notifications_enabled: number;
    notif_prefs_json: string;
  }>;

  for (const t of upcoming) {
    if (!t.notifications_enabled) continue;
    let prefs: Record<string, boolean> = {};
    try {
      prefs = JSON.parse(t.notif_prefs_json || '{}');
    } catch {
      prefs = {};
    }
    const startMs = new Date(t.scheduled_start).getTime();
    const minBefore = Math.max(0, t.reminder_minutes_before || 10);
    if (minBefore > 0 && prefs.before_10 !== false) {
      const remMs = startMs - minBefore * 60_000;
      if (remMs <= now.getTime() + 60_000 && remMs >= now.getTime() - 10 * 60_000) {
        enqueueJob(
          t.user_id,
          'task_reminder',
          `rem:${t.id}:${t.scheduled_start}:${minBefore}`,
          nowIso,
          { taskId: t.id, title: t.title, scheduledStart: t.scheduled_start, minutesBefore: minBefore, estimatedMinutes: t.estimated_minutes },
        );
      }
    }
    if (prefs.at_start !== false && startMs <= now.getTime() + 60_000 && startMs >= now.getTime() - 5 * 60_000) {
      enqueueJob(
        t.user_id,
        'task_start',
        `start:${t.id}:${t.scheduled_start}`,
        nowIso,
        { taskId: t.id, title: t.title, scheduledStart: t.scheduled_start, estimatedMinutes: t.estimated_minutes },
      );
    }
  }

  // 2. Overdue detection (idempotent per task per day)
  const today = nowIso.slice(0, 10);
  const overdueTasks = db
    .prepare(`
      SELECT t.id, t.user_id, t.title, t.due_date, u.notifications_enabled
      FROM tasks t
      JOIN users u ON u.id = t.user_id
      WHERE t.status NOT IN ('done', 'cancelled')
        AND t.due_date IS NOT NULL
        AND t.due_date < ?
    `)
    .all(today) as Array<{ id: string; user_id: string; title: string; due_date: string; notifications_enabled: number }>;

  for (const t of overdueTasks) {
    if (!t.notifications_enabled) continue;
    enqueueJob(t.user_id, 'overdue_reminder', `overdue:${t.id}:${today}`, nowIso, {
      taskId: t.id,
      title: t.title,
      dueDate: t.due_date,
    });
  }

  // 3. Recurring tasks: guarantee completed recurring tasks spawn their next instance idempotently
  const completedRecurring = db
    .prepare(`
      SELECT id FROM tasks
      WHERE status = 'done'
        AND recurrence IN ('daily', 'weekly', 'monthly', 'yearly', 'custom')
      LIMIT 50
    `)
    .all() as Array<{ id: string }>;

  for (const t of completedRecurring) {
    spawnNextRecurringTask(t.id);
  }
}

async function processDueJobs() {
  const nowIso = new Date().toISOString();
  const dueJobs = db
    .prepare(`
      SELECT * FROM scheduled_jobs
      WHERE status = 'pending' AND run_at <= ?
      ORDER BY run_at ASC LIMIT 25
    `)
    .all(nowIso) as Array<{
    id: string;
    user_id: string;
    job_type: string;
    payload_json: string;
    attempts: number;
    max_attempts: number;
  }>;

  for (const job of dueJobs) {
    const lock = db
      .prepare("UPDATE scheduled_jobs SET status = 'running', locked_at = ?, attempts = attempts + 1 WHERE id = ? AND status = 'pending'")
      .run(nowIso, job.id);
    if (lock.changes === 0) continue;

    try {
      const payload = JSON.parse(job.payload_json || '{}') as Record<string, unknown>;
      const taskId = typeof payload.taskId === 'string' ? payload.taskId : null;

      const langRow = db.prepare('SELECT language FROM users WHERE id = ?').get(job.user_id) as { language?: string } | undefined;
      const isFa = langRow?.language === 'fa';
      const titleStr = String(payload.title || (isFa ? 'تسک' : 'Task'));
      const minsBefore = String(payload.minutesBefore || 10);
      const estMins = String(payload.estimatedMinutes || 45);

      if (job.job_type === 'task_reminder') {
        await deliverNotification(
          job.user_id,
          isFa ? `تسک پیش‌رو (${minsBefore} دقیقه)` : `Upcoming Task (${minsBefore}m)`,
          isFa
            ? `«${titleStr}» به‌زودی شروع می‌شود · ${estMins} دقیقه برنامه‌ریزی شده.`
            : `"${titleStr}" starts soon · ${estMins} min planned.`,
          'reminder',
          taskId,
        );
      } else if (job.job_type === 'task_start') {
        await deliverNotification(
          job.user_id,
          isFa ? 'زمان شروع تسک' : 'Time to Start Task',
          isFa
            ? `زمان شروع «${titleStr}» رسیده است · ${estMins} دقیقه.`
            : `"${titleStr}" is scheduled now · ${estMins} min.`,
          'reminder',
          taskId,
        );
      } else if (job.job_type === 'snoozed_reminder') {
        await deliverNotification(
          job.user_id,
          isFa ? `یادآور به تعویق‌افتاده: ${titleStr}` : `Snoozed Reminder: ${titleStr}`,
          isFa ? '۱۰ دقیقه تعویق تمام شد. آماده شروع تمرکز هستید؟' : 'Your 10-minute snooze finished. Ready to start focusing?',
          'reminder',
          taskId,
        );
      } else if (job.job_type === 'overdue_reminder') {
        await deliverNotification(
          job.user_id,
          isFa ? 'یادآور تسک عقب‌افتاده' : 'Overdue Task Reminder',
          isFa
            ? `موعد «${titleStr}» (${String(payload.dueDate)}) گذشته است. زمان‌بندی مجدد یا تکمیل کنید.`
            : `"${titleStr}" was due on ${String(payload.dueDate)}. Reschedule or complete it.`,
          'overdue',
          taskId,
        );
      } else if (job.job_type === 'daily_summary') {
        await deliverNotification(
          job.user_id,
          isFa ? 'خلاصه بهره‌وری روزانه' : 'Daily Productivity Summary',
          String(payload.message || (isFa ? 'پیشرفت امروز را مرور و فردا را برنامه‌ریزی کنید.' : 'Review your progress and plan tomorrow.')),
          'summary',
        );
      }

      db.prepare("UPDATE scheduled_jobs SET status = 'completed', completed_at = ?, locked_at = NULL WHERE id = ?").run(
        new Date().toISOString(),
        job.id,
      );
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Job execution error';
      const nextAttempts = job.attempts + 1;
      if (nextAttempts >= job.max_attempts) {
        db.prepare("UPDATE scheduled_jobs SET status = 'failed', last_error = ?, locked_at = NULL WHERE id = ?").run(
          errMsg,
          job.id,
        );
      } else {
        const retryAt = new Date(Date.now() + 30_000 * Math.pow(2, nextAttempts)).toISOString();
        db.prepare("UPDATE scheduled_jobs SET status = 'pending', run_at = ?, last_error = ?, locked_at = NULL WHERE id = ?").run(
          retryAt,
          errMsg,
          job.id,
        );
      }
    }
  }
}

export function startJobScheduler() {
  if (schedulerHandle) return;
  db.exec("UPDATE scheduled_jobs SET status = 'pending', locked_at = NULL WHERE status = 'running';");

  const runTick = () => {
    if (ticking) return;
    ticking = true;
    Promise.resolve()
      .then(async () => {
        scanAndEnqueueTaskJobs();
        await processDueJobs();
      })
      .catch((err) => {
        console.error('Job scheduler tick failed:', err);
      })
      .finally(() => {
        ticking = false;
      });
  };

  runTick();
  schedulerHandle = setInterval(runTick, 30_000);
}

export function getSchedulerStatus(userId: string) {
  const counts = db
    .prepare(`
      SELECT
        SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
        SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed,
        SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failed
      FROM scheduled_jobs WHERE user_id = ?
    `)
    .get(userId) as { pending: number | null; completed: number | null; failed: number | null };

  return {
    running: Boolean(schedulerHandle),
    pending: counts?.pending || 0,
    completed: counts?.completed || 0,
    failed: counts?.failed || 0,
  };
}
