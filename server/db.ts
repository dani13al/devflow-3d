import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const DEFAULT_DB_PATH = path.resolve(process.cwd(), process.env.DATABASE_PATH || './data/devflow.db');
const dbDir = path.dirname(DEFAULT_DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

export const UPLOAD_DIR = path.resolve(process.cwd(), process.env.UPLOAD_DIR || './data/uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export const db = new DatabaseSync(DEFAULT_DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

export function initSchema() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'developer',
      bio TEXT NOT NULL DEFAULT '',
      avatar_url TEXT NOT NULL DEFAULT '',
      xp INTEGER NOT NULL DEFAULT 0,
      level INTEGER NOT NULL DEFAULT 1,
      streak_days INTEGER NOT NULL DEFAULT 0,
      best_streak INTEGER NOT NULL DEFAULT 0,
      last_active_date TEXT,
      daily_focus_goal_min INTEGER NOT NULL DEFAULT 180,
      work_start_hour INTEGER NOT NULL DEFAULT 9,
      work_end_hour INTEGER NOT NULL DEFAULT 18,
      timezone TEXT NOT NULL DEFAULT 'UTC',
      pomodoro_work_min INTEGER NOT NULL DEFAULT 25,
      pomodoro_break_min INTEGER NOT NULL DEFAULT 5,
      notifications_enabled INTEGER NOT NULL DEFAULT 1,
      sound_enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT '#7C5CFF',
      status TEXT NOT NULL DEFAULT 'active',
      target_date TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'todo',
      priority TEXT NOT NULL DEFAULT 'medium',
      estimated_minutes INTEGER NOT NULL DEFAULT 45,
      actual_minutes INTEGER NOT NULL DEFAULT 0,
      due_date TEXT,
      scheduled_start TEXT,
      scheduled_end TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      xp_reward INTEGER NOT NULL DEFAULT 30,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS time_entries (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      task_id TEXT,
      project_id TEXT,
      mode TEXT NOT NULL DEFAULT 'deep_work',
      started_at TEXT NOT NULL,
      ended_at TEXT,
      duration_seconds INTEGER NOT NULL DEFAULT 0,
      target_seconds INTEGER NOT NULL DEFAULT 1500,
      notes TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS goals (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      timeframe TEXT NOT NULL DEFAULT 'weekly',
      target_value REAL NOT NULL DEFAULT 10,
      current_value REAL NOT NULL DEFAULT 0,
      unit TEXT NOT NULL DEFAULT 'hours',
      status TEXT NOT NULL DEFAULT 'active',
      due_date TEXT,
      xp_reward INTEGER NOT NULL DEFAULT 80,
      completed_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS task_reports (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      task_id TEXT,
      title TEXT NOT NULL,
      summary TEXT NOT NULL,
      blockers TEXT NOT NULL DEFAULT '',
      outcome TEXT NOT NULL DEFAULT 'completed',
      time_spent_minutes INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      report_id TEXT,
      task_id TEXT,
      original_name TEXT NOT NULL,
      stored_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (report_id) REFERENCES task_reports(id) ON DELETE CASCADE,
      FOREIGN KEY (task_id) REFERENCES tasks(id) ON DELETE SET NULL
    );

    CREATE TABLE IF NOT EXISTS achievements (
      code TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      category TEXT NOT NULL,
      xp_bonus INTEGER NOT NULL,
      icon TEXT NOT NULL,
      threshold INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS user_achievements (
      user_id TEXT NOT NULL,
      achievement_code TEXT NOT NULL,
      unlocked_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, achievement_code),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (achievement_code) REFERENCES achievements(code) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS xp_events (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      source TEXT NOT NULL,
      amount INTEGER NOT NULL,
      description TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS ai_messages (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      suggestions_json TEXT NOT NULL DEFAULT '[]',
      interaction_id TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      endpoint TEXT UNIQUE NOT NULL,
      keys_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'system',
      read_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id);
    CREATE INDEX IF NOT EXISTS idx_time_entries_user_start ON time_entries(user_id, started_at);
    CREATE INDEX IF NOT EXISTS idx_goals_user ON goals(user_id);
    CREATE INDEX IF NOT EXISTS idx_xp_events_user ON xp_events(user_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);
  `);

  const achievementDefs = [
    ['first_task', 'First Commit', 'Complete your first task in DevFlow 3D.', 'tasks', 50, 'check', 1],
    ['task_sprinter', 'Velocity Builder', 'Complete 10 tasks across your projects.', 'tasks', 150, 'zap', 10],
    ['task_master', 'Ship Architect', 'Complete 25 tasks with consistent follow-through.', 'tasks', 350, 'layers', 25],
    ['first_focus', 'In The Zone', 'Finish your first tracked focus session.', 'focus', 50, 'timer', 1],
    ['deep_diver', 'Deep Work Diver', 'Log 10 total hours of focused work.', 'focus', 200, 'clock', 600],
    ['century_club', 'Flow Veteran', 'Log 50 total hours of focused engineering time.', 'focus', 500, 'flame', 3000],
    ['streak_3', 'Momentum Spark', 'Maintain a 3-day active productivity streak.', 'streak', 100, 'trending', 3],
    ['streak_7', 'Weekly Lock-In', 'Maintain a 7-day active productivity streak.', 'streak', 250, 'award', 7],
    ['streak_30', 'Unstoppable Cadence', 'Maintain a 30-day productivity streak.', 'streak', 600, 'shield', 30],
    ['goal_getter', 'Goal Setter', 'Complete your first Daily, Weekly, Monthly, or Yearly goal.', 'goals', 120, 'target', 1],
    ['reporter', 'Clear Communicator', 'Submit 3 task reports to document progress.', 'reports', 100, 'file', 3],
    ['project_lead', 'Multi-Track Lead', 'Create 3 or more active workspaces/projects.', 'projects', 90, 'folder', 3],
  ];

  const insertAch = db.prepare(`
    INSERT INTO achievements (code, title, description, category, xp_bonus, icon, threshold)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(code) DO UPDATE SET
      title = excluded.title,
      description = excluded.description,
      category = excluded.category,
      xp_bonus = excluded.xp_bonus,
      icon = excluded.icon,
      threshold = excluded.threshold
  `);
  for (const row of achievementDefs) {
    insertAch.run(...row);
  }
}

export function calculateLevelFromXp(xp: number): {
  level: number;
  currentLevelXp: number;
  nextLevelXp: number;
  progressPercent: number;
} {
  // Smooth RPG curve: level L requires 150 * L * (L - 1) cumulative XP
  let level = 1;
  while (level < 100) {
    const reqForNext = 150 * level * (level + 1) / 2;
    if (xp < reqForNext) {
      const reqForCurrent = 150 * (level - 1) * level / 2;
      const span = Math.max(1, reqForNext - reqForCurrent);
      const into = Math.max(0, xp - reqForCurrent);
      return {
        level,
        currentLevelXp: into,
        nextLevelXp: span,
        progressPercent: Math.min(100, Math.round((into / span) * 100)),
      };
    }
    level++;
  }
  return { level: 100, currentLevelXp: 0, nextLevelXp: 1, progressPercent: 100 };
}

export function getTodayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

export function awardXp(userId: string, source: string, amount: number, description: string) {
  if (amount <= 0) return;
  const user = db.prepare('SELECT xp, level, streak_days, best_streak, last_active_date FROM users WHERE id = ?').get(userId) as
    | { xp: number; level: number; streak_days: number; best_streak: number; last_active_date: string | null }
    | undefined;
  if (!user) return;

  const newXp = user.xp + amount;
  const levelInfo = calculateLevelFromXp(newXp);
  const today = getTodayIsoDate();
  const yesterdayDate = new Date();
  yesterdayDate.setUTCDate(yesterdayDate.getUTCDate() - 1);
  const yesterday = yesterdayDate.toISOString().slice(0, 10);

  let streak = user.streak_days;
  if (user.last_active_date === today) {
    streak = Math.max(1, streak);
  } else if (user.last_active_date === yesterday) {
    streak = streak + 1;
  } else {
    streak = 1;
  }
  const bestStreak = Math.max(user.best_streak, streak);

  db.prepare(`
    INSERT INTO xp_events (id, user_id, source, amount, description)
    VALUES (?, ?, ?, ?, ?)
  `).run(crypto.randomUUID(), userId, source, amount, description);

  db.prepare(`
    UPDATE users
    SET xp = ?, level = ?, streak_days = ?, best_streak = ?, last_active_date = ?
    WHERE id = ?
  `).run(newXp, levelInfo.level, streak, bestStreak, today, userId);

  try {
    const focusMinToday = Math.round(
      ((db.prepare('SELECT COALESCE(SUM(duration_seconds), 0) as s FROM time_entries WHERE user_id = ? AND is_active = 0 AND substr(started_at, 1, 10) = ?').get(userId, today) as { s: number }).s || 0) / 60,
    );
    const doneToday = (db.prepare("SELECT COUNT(*) as c FROM tasks WHERE user_id = ? AND status = 'done' AND substr(COALESCE(completed_at,''), 1, 10) = ?").get(userId, today) as { c: number }).c || 0;
    db.prepare(`
      INSERT INTO streak_history (id, user_id, activity_date, streak_days, xp_total, focus_minutes, tasks_completed)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, activity_date) DO UPDATE SET
        streak_days = excluded.streak_days,
        xp_total = excluded.xp_total,
        focus_minutes = excluded.focus_minutes,
        tasks_completed = excluded.tasks_completed
    `).run(crypto.randomUUID(), userId, today, streak, newXp, focusMinToday, doneToday);
  } catch {
    // Non-fatal if streak_history table hasn't migrated yet during bootstrap
  }

  if (levelInfo.level > user.level) {
    db.prepare(`
      INSERT INTO notifications (id, user_id, title, body, category)
      VALUES (?, ?, ?, ?, 'achievement')
    `).run(crypto.randomUUID(), userId, `Level ${levelInfo.level} Unlocked`, `You reached Level ${levelInfo.level} with ${newXp} total XP.`);
  }

  checkAndUnlockAchievements(userId);
}

export function checkAndUnlockAchievements(userId: string) {
  const counts = {
    tasks: (db.prepare("SELECT COUNT(*) as c FROM tasks WHERE user_id = ? AND status = 'done'").get(userId) as { c: number }).c,
    sessions: (db.prepare('SELECT COUNT(*) as c FROM time_entries WHERE user_id = ? AND is_active = 0 AND duration_seconds >= 60').get(userId) as { c: number }).c,
    minutes: Math.floor((db.prepare('SELECT COALESCE(SUM(duration_seconds), 0) as s FROM time_entries WHERE user_id = ? AND is_active = 0').get(userId) as { s: number }).s / 60),
    goals: (db.prepare("SELECT COUNT(*) as c FROM goals WHERE user_id = ? AND status = 'completed'").get(userId) as { c: number }).c,
    reports: (db.prepare('SELECT COUNT(*) as c FROM task_reports WHERE user_id = ?').get(userId) as { c: number }).c,
    projects: (db.prepare('SELECT COUNT(*) as c FROM projects WHERE user_id = ?').get(userId) as { c: number }).c,
  };
  const user = db.prepare('SELECT streak_days, xp FROM users WHERE id = ?').get(userId) as { streak_days: number; xp: number } | undefined;
  if (!user) return;

  const unlockedRows = db.prepare('SELECT achievement_code FROM user_achievements WHERE user_id = ?').all(userId) as { achievement_code: string }[];
  const unlockedSet = new Set(unlockedRows.map((r) => r.achievement_code));

  const allAch = db.prepare('SELECT * FROM achievements').all() as Array<{
    code: string;
    title: string;
    category: string;
    xp_bonus: number;
    threshold: number;
  }>;

  const insertUnlock = db.prepare('INSERT OR IGNORE INTO user_achievements (user_id, achievement_code) VALUES (?, ?)');
  let bonusXp = 0;

  for (const a of allAch) {
    if (unlockedSet.has(a.code)) continue;
    let met = false;
    if (a.category === 'tasks') met = counts.tasks >= a.threshold;
    else if (a.code === 'first_focus') met = counts.sessions >= a.threshold;
    else if (a.category === 'focus') met = counts.minutes >= a.threshold;
    else if (a.category === 'streak') met = user.streak_days >= a.threshold;
    else if (a.category === 'goals') met = counts.goals >= a.threshold;
    else if (a.category === 'reports') met = counts.reports >= a.threshold;
    else if (a.category === 'projects') met = counts.projects >= a.threshold;

    if (met) {
      insertUnlock.run(userId, a.code);
      bonusXp += a.xp_bonus;
      db.prepare(`
        INSERT INTO xp_events (id, user_id, source, amount, description)
        VALUES (?, ?, 'achievement', ?, ?)
      `).run(crypto.randomUUID(), userId, a.xp_bonus, `Unlocked achievement: ${a.title}`);
      db.prepare(`
        INSERT INTO notifications (id, user_id, title, body, category)
        VALUES (?, ?, ?, ?, 'achievement')
      `).run(crypto.randomUUID(), userId, `Achievement Unlocked: ${a.title}`, `Bonus +${a.xp_bonus} XP awarded to your profile.`);
    }
  }

  if (bonusXp > 0) {
    const newXp = user.xp + bonusXp;
    const lvl = calculateLevelFromXp(newXp).level;
    db.prepare('UPDATE users SET xp = ?, level = ? WHERE id = ?').run(newXp, lvl, userId);
  }
}

export function seedStarterWorkspace(userId: string) {
  // Clean onboarding only: no fake historical focus sessions, fake streaks, or fabricated XP.
  const now = new Date();
  const isoDay = (offsetDays: number) => {
    const d = new Date(now);
    d.setUTCDate(d.getUTCDate() + offsetDays);
    return d.toISOString().slice(0, 10);
  };

  const p1 = crypto.randomUUID();
  db.prepare(`
    INSERT INTO projects (id, user_id, name, description, color, status, target_date)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    p1,
    userId,
    'Getting Started',
    'Your first real workspace project. Edit or delete it anytime.',
    '#7C5CFF',
    'active',
    isoDay(14),
  );

  db.prepare(`
    INSERT INTO tasks (id, user_id, project_id, title, description, status, priority, estimated_minutes, due_date, xp_reward, xp_awarded)
    VALUES (?, ?, ?, ?, ?, 'todo', 'medium', 25, ?, 35, 0)
  `).run(
    crypto.randomUUID(),
    userId,
    p1,
    'Run your first 25-minute focus session',
    'Start a real timer from Focus Center to log verified minutes and earn XP.',
    isoDay(0),
  );

  db.prepare(`
    INSERT INTO notifications (id, user_id, title, body, category)
    VALUES (?, ?, ?, ?, 'system')
  `).run(
    crypto.randomUUID(),
    userId,
    'Welcome to DevFlow 3D',
    'Start by creating a project or launching a real focus timer. Your heatmap and XP grow strictly from real activity.',
  );
}

initSchema();
