import crypto from 'node:crypto';
import { db } from './db.ts';

function hasColumn(table: string, col: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((r) => r.name === col);
}

function addColumnIfMissing(table: string, col: string, definition: string) {
  if (!hasColumn(table, col)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} ${definition};`);
  }
}

export const DEFAULT_CATEGORIES = [
  { name: 'Programming', color: '#8B5CF6', icon: 'code' },
  { name: 'University', color: '#22D3EE', icon: 'graduation' },
  { name: 'Learning', color: '#3B82F6', icon: 'book' },
  { name: 'Personal', color: '#10B981', icon: 'user' },
  { name: 'Research', color: '#6366F1', icon: 'search' },
  { name: 'Projects', color: '#A78BFA', icon: 'folder' },
  { name: 'Exercise', color: '#F59E0B', icon: 'activity' },
  { name: 'Reading', color: '#38BDF8', icon: 'bookmark' },
  { name: 'Other', color: '#94A3B8', icon: 'tag' },
];

export function runMigrations() {
  // User profile, theme, language, Jalali/Gregorian & granular notification preferences
  addColumnIfMissing('users', 'username', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('users', 'phone', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('users', 'country', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('users', 'language', "TEXT NOT NULL DEFAULT 'en'");
  addColumnIfMissing('users', 'theme', "TEXT NOT NULL DEFAULT 'dark'");
  addColumnIfMissing('users', 'calendar_system', "TEXT NOT NULL DEFAULT 'gregorian'");
  addColumnIfMissing('users', 'week_start_day', 'INTEGER NOT NULL DEFAULT 1');
  addColumnIfMissing('users', 'date_format', "TEXT NOT NULL DEFAULT 'YYYY-MM-DD'");
  addColumnIfMissing('users', 'time_format', "TEXT NOT NULL DEFAULT '24h'");
  addColumnIfMissing('users', 'default_break_min', 'INTEGER NOT NULL DEFAULT 5');
  addColumnIfMissing('users', 'notif_prefs_json', `TEXT NOT NULL DEFAULT '{"before_5":true,"before_10":true,"at_start":true,"overdue":true,"goal":true,"daily_summary":true,"weekly_summary":true}'`);
  addColumnIfMissing('users', 'session_label', "TEXT NOT NULL DEFAULT 'Web'");

  // User sessions metadata
  addColumnIfMissing('sessions', 'device_label', "TEXT NOT NULL DEFAULT 'Browser session'");
  addColumnIfMissing('sessions', 'last_seen_at', "TEXT");

  // Tasks extra spec fields
  addColumnIfMissing('tasks', 'category_id', 'TEXT');
  addColumnIfMissing('tasks', 'goal_id', 'TEXT');
  addColumnIfMissing('tasks', 'recurrence', "TEXT NOT NULL DEFAULT 'none'");
  addColumnIfMissing('tasks', 'recurrence_days_json', "TEXT NOT NULL DEFAULT '[]'");
  addColumnIfMissing('tasks', 'recurrence_parent_id', 'TEXT');
  addColumnIfMissing('tasks', 'recurrence_dedupe_key', 'TEXT');
  addColumnIfMissing('tasks', 'xp_awarded', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('tasks', 'reminder_minutes_before', 'INTEGER NOT NULL DEFAULT 10');
  addColumnIfMissing('tasks', 'break_minutes', 'INTEGER NOT NULL DEFAULT 5');
  addColumnIfMissing('tasks', 'notes', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('tasks', 'progress_percent', 'INTEGER NOT NULL DEFAULT 0');

  // Time entries pause/resume/distractions
  addColumnIfMissing('time_entries', 'status', "TEXT NOT NULL DEFAULT 'completed'");
  addColumnIfMissing('time_entries', 'paused_at', 'TEXT');
  addColumnIfMissing('time_entries', 'paused_total_seconds', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('time_entries', 'pause_count', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('time_entries', 'distractions', 'INTEGER NOT NULL DEFAULT 0');
  addColumnIfMissing('time_entries', 'pause_events_json', "TEXT NOT NULL DEFAULT '[]'");

  // Reports extended fields
  addColumnIfMissing('task_reports', 'challenges', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('task_reports', 'remaining_work', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('task_reports', 'lessons_learned', "TEXT NOT NULL DEFAULT ''");
  addColumnIfMissing('task_reports', 'personal_notes', "TEXT NOT NULL DEFAULT ''");

  // Attachments project link
  addColumnIfMissing('attachments', 'project_id', 'TEXT');

  // Goals hierarchy
  addColumnIfMissing('goals', 'parent_goal_id', 'TEXT');

  // Projects notes
  addColumnIfMissing('projects', 'notes', "TEXT NOT NULL DEFAULT ''");

  // New tables required by the DevFlow 3D spec
  db.exec(`
    CREATE TABLE IF NOT EXISTS user_settings (
      user_id TEXT PRIMARY KEY,
      language TEXT NOT NULL DEFAULT 'en',
      theme TEXT NOT NULL DEFAULT 'dark',
      calendar_system TEXT NOT NULL DEFAULT 'gregorian',
      week_start_day INTEGER NOT NULL DEFAULT 1,
      date_format TEXT NOT NULL DEFAULT 'YYYY-MM-DD',
      time_format TEXT NOT NULL DEFAULT '24h',
      daily_focus_goal_min INTEGER NOT NULL DEFAULT 180,
      work_start_hour INTEGER NOT NULL DEFAULT 9,
      work_end_hour INTEGER NOT NULL DEFAULT 18,
      timezone TEXT NOT NULL DEFAULT 'UTC',
      pomodoro_work_min INTEGER NOT NULL DEFAULT 25,
      pomodoro_break_min INTEGER NOT NULL DEFAULT 5,
      default_break_min INTEGER NOT NULL DEFAULT 5,
      notifications_enabled INTEGER NOT NULL DEFAULT 1,
      sound_enabled INTEGER NOT NULL DEFAULT 1,
      notif_prefs_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS focus_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      time_entry_id TEXT UNIQUE,
      task_id TEXT,
      project_id TEXT,
      mode TEXT NOT NULL DEFAULT 'deep_work',
      status TEXT NOT NULL DEFAULT 'running',
      started_at TEXT NOT NULL,
      ended_at TEXT,
      active_seconds INTEGER NOT NULL DEFAULT 0,
      paused_seconds INTEGER NOT NULL DEFAULT 0,
      distractions INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (time_entry_id) REFERENCES time_entries(id) ON DELETE CASCADE,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS focus_breaks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      focus_session_id TEXT,
      time_entry_id TEXT,
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      reason TEXT NOT NULL DEFAULT 'pause',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (focus_session_id) REFERENCES focus_sessions(id) ON DELETE CASCADE,
      FOREIGN KEY (time_entry_id) REFERENCES time_entries(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS streak_history (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      activity_date TEXT NOT NULL,
      streak_days INTEGER NOT NULL,
      xp_total INTEGER NOT NULL,
      focus_minutes INTEGER NOT NULL DEFAULT 0,
      tasks_completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, activity_date),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS file_metadata (
      attachment_id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      sanitized_name TEXT NOT NULL,
      detected_magic_type TEXT,
      magic_verified INTEGER NOT NULL DEFAULT 0,
      sha256_hash TEXT NOT NULL,
      inline_allowed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (attachment_id) REFERENCES attachments(id) ON DELETE CASCADE,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_categories (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      color TEXT NOT NULL DEFAULT '#8B5CF6',
      icon TEXT NOT NULL DEFAULT 'tag',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(user_id, name),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_subtasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      title TEXT NOT NULL,
      is_done INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_dependencies (
      task_id TEXT NOT NULL,
      depends_on_task_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (task_id, depends_on_task_id),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE,
      FOREIGN KEY (depends_on_task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_status_history (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      task_id TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS task_templates (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category_id TEXT,
      priority TEXT NOT NULL DEFAULT 'medium',
      estimated_minutes INTEGER NOT NULL DEFAULT 45,
      recurrence TEXT NOT NULL DEFAULT 'none',
      tags_json TEXT NOT NULL DEFAULT '[]',
      subtasks_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS goal_milestones (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      goal_id TEXT NOT NULL,
      title TEXT NOT NULL,
      is_completed INTEGER NOT NULL DEFAULT 0,
      due_date TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (goal_id) REFERENCES goals(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS project_milestones (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_completed INTEGER NOT NULL DEFAULT 0,
      due_date TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS rewards (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      xp_cost INTEGER NOT NULL DEFAULT 250,
      is_redeemed INTEGER NOT NULL DEFAULT 0,
      redeemed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS reward_redemptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      reward_id TEXT NOT NULL,
      xp_spent INTEGER NOT NULL,
      redeemed_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (reward_id) REFERENCES rewards(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS scheduled_jobs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      job_type TEXT NOT NULL,
      dedupe_key TEXT UNIQUE NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      run_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 3,
      locked_at TEXT,
      last_error TEXT,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS activity_logs (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      action TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_recur_dedupe ON tasks(recurrence_dedupe_key) WHERE recurrence_dedupe_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_focus_sessions_user ON focus_sessions(user_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_focus_breaks_entry ON focus_breaks(time_entry_id);
    CREATE INDEX IF NOT EXISTS idx_streak_history_user ON streak_history(user_id, activity_date);
    CREATE INDEX IF NOT EXISTS idx_subtasks_task ON task_subtasks(task_id);
    CREATE INDEX IF NOT EXISTS idx_status_hist_task ON task_status_history(task_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_jobs_due ON scheduled_jobs(status, run_at);
    CREATE INDEX IF NOT EXISTS idx_activity_user ON activity_logs(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_proj_ms_proj ON project_milestones(project_id);
    CREATE INDEX IF NOT EXISTS idx_goal_ms_goal ON goal_milestones(goal_id);
  `);

  // Mark currently active time_entries as running if status defaulted to completed
  db.exec("UPDATE time_entries SET status = 'running' WHERE is_active = 1 AND status = 'completed';");
  // Backfill xp_awarded for tasks that already had completed_at prior to anti-cheat migration
  db.exec("UPDATE tasks SET xp_awarded = 1 WHERE status = 'done' AND completed_at IS NOT NULL AND xp_awarded = 0;");
}

export function syncUserSettingsRow(userId: string) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(userId) as Record<string, unknown> | undefined;
  if (!u) return;
  db.prepare(`
    INSERT INTO user_settings (
      user_id, language, theme, calendar_system, week_start_day, date_format, time_format,
      daily_focus_goal_min, work_start_hour, work_end_hour, timezone,
      pomodoro_work_min, pomodoro_break_min, default_break_min,
      notifications_enabled, sound_enabled, notif_prefs_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(user_id) DO UPDATE SET
      language = excluded.language,
      theme = excluded.theme,
      calendar_system = excluded.calendar_system,
      week_start_day = excluded.week_start_day,
      date_format = excluded.date_format,
      time_format = excluded.time_format,
      daily_focus_goal_min = excluded.daily_focus_goal_min,
      work_start_hour = excluded.work_start_hour,
      work_end_hour = excluded.work_end_hour,
      timezone = excluded.timezone,
      pomodoro_work_min = excluded.pomodoro_work_min,
      pomodoro_break_min = excluded.pomodoro_break_min,
      default_break_min = excluded.default_break_min,
      notifications_enabled = excluded.notifications_enabled,
      sound_enabled = excluded.sound_enabled,
      notif_prefs_json = excluded.notif_prefs_json,
      updated_at = datetime('now')
  `).run(
    userId,
    String(u.language || 'en'),
    String(u.theme || 'dark'),
    String(u.calendar_system || 'gregorian'),
    Number(u.week_start_day ?? 1),
    String(u.date_format || 'YYYY-MM-DD'),
    String(u.time_format || '24h'),
    Number(u.daily_focus_goal_min || 180),
    Number(u.work_start_hour ?? 9),
    Number(u.work_end_hour ?? 18),
    String(u.timezone || 'UTC'),
    Number(u.pomodoro_work_min || 25),
    Number(u.pomodoro_break_min || 5),
    Number(u.default_break_min || 5),
    Number(u.notifications_enabled ?? 1),
    Number(u.sound_enabled ?? 1),
    String(u.notif_prefs_json || '{}'),
  );
}

export function ensureDefaultCategoriesForUser(userId: string) {
  const existing = (db.prepare('SELECT COUNT(*) as c FROM task_categories WHERE user_id = ?').get(userId) as { c: number }).c;
  if (existing > 0) return;
  const ins = db.prepare(`
    INSERT OR IGNORE INTO task_categories (id, user_id, name, color, icon, is_default)
    VALUES (?, ?, ?, ?, ?, 1)
  `);
  for (const cat of DEFAULT_CATEGORIES) {
    ins.run(crypto.randomUUID(), userId, cat.name, cat.color, cat.icon);
  }
}

export function logActivity(userId: string, entityType: string, entityId: string | null, action: string, summary: string) {
  try {
    db.prepare(`
      INSERT INTO activity_logs (id, user_id, entity_type, entity_id, action, summary)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(crypto.randomUUID(), userId, entityType, entityId, action, summary);
  } catch {
    // Non-fatal audit log write
  }
}

export function recomputeTaskProgress(taskId: string, userId: string): number {
  const row = db
    .prepare('SELECT COUNT(*) as total, SUM(CASE WHEN is_done = 1 THEN 1 ELSE 0 END) as done FROM task_subtasks WHERE task_id = ? AND user_id = ?')
    .get(taskId, userId) as { total: number; done: number };
  if (!row || row.total === 0) {
    const task = db.prepare('SELECT status FROM tasks WHERE id = ? AND user_id = ?').get(taskId, userId) as { status: string } | undefined;
    const pct = task?.status === 'done' ? 100 : 0;
    db.prepare('UPDATE tasks SET progress_percent = ? WHERE id = ? AND user_id = ?').run(pct, taskId, userId);
    return pct;
  }
  const pct = Math.round(((row.done || 0) / row.total) * 100);
  db.prepare('UPDATE tasks SET progress_percent = ? WHERE id = ? AND user_id = ?').run(pct, taskId, userId);
  return pct;
}
