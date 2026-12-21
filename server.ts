import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import multer from 'multer';
import { z } from 'zod';
import { createServer as createViteServer } from 'vite';
import {
  db,
  UPLOAD_DIR,
  awardXp,
  calculateLevelFromXp,
  checkAndUnlockAchievements,
  seedStarterWorkspace,
} from './server/db.ts';
import {
  type AuthenticatedRequest,
  clearSessionCookie,
  createSession,
  destroySession,
  getSafeUserById,
  hashPassword,
  requireAuth,
  setSessionCookie,
  verifyPassword,
} from './server/auth.ts';
import { runProductivityAssistant } from './server/ai.ts';
import { ensureDefaultCategoriesForUser, logActivity, runMigrations, syncUserSettingsRow } from './server/migrations.ts';
import { enqueueJob, startJobScheduler } from './server/scheduler.ts';
import { extRouter } from './server/routes-ext.ts';
import { checkTaskXpEligibility, NO_XP_REASON, spawnNextRecurringTask } from './server/domain-rules.ts';
import { computeFileSha256, isSafeInlineMime, sanitizeFilename, validateMagicBytesFile } from './server/file-security.ts';
import { isPushConfigured, sendWebPushToUser } from './server/push.ts';

// Run idempotent SQLite migrations & start persistent job scheduler
runMigrations();
startJobScheduler();

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const app = express();
app.set('trust proxy', 1);

// API v1 compatibility alias: rewrite /api/v1/* -> /api/*
app.use((req, _res, next) => {
  if (req.url.startsWith('/api/v1/')) {
    req.url = req.url.replace('/api/v1/', '/api/');
  } else if (req.url === '/api/v1') {
    req.url = '/api';
  }
  next();
});

app.use(
  cors({
    origin: (origin, callback) => {
      if (!origin) return callback(null, true);
      const allowed = new Set<string>();
      if (process.env.APP_URL) {
        try {
          allowed.add(new URL(process.env.APP_URL).origin);
        } catch {
          // ignore malformed APP_URL
        }
      }
      try {
        const parsed = new URL(origin);
        if (
          allowed.has(parsed.origin) ||
          parsed.hostname === 'localhost' ||
          parsed.hostname === '127.0.0.1' ||
          parsed.hostname.endsWith('.run.app')
        ) {
          callback(null, true);
          return;
        }
      } catch {
        // reject malformed origin
      }
      callback(null, false);
    },
    credentials: true,
  }),
);
app.use(express.json({ limit: '2mb' }));

// Security headers via Helmet (CSP tuned for React/Vite, Three.js WebGL, Google Fonts, and iframe preview)
app.use(
  helmet({
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    xFrameOptions: false,
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'", "'unsafe-inline'", "'unsafe-eval'"],
        styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
        fontSrc: ["'self'", 'data:', 'https://fonts.gstatic.com'],
        imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
        connectSrc: ["'self'", 'https:', 'wss:', 'ws:'],
        mediaSrc: ["'self'", 'blob:', 'data:'],
        workerSrc: ["'self'", 'blob:'],
        objectSrc: ["'none'"],
        frameAncestors: ["'self'", 'https://*.google.com', 'https://*.run.app'],
      },
    },
  }),
);

// --- Multer file upload configuration (strict allowlist & UUID naming) ---
const ALLOWED_MIME = new Set([
  'application/pdf',
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/css',
  'text/javascript',
  'application/javascript',
  'application/json',
  'application/xml',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'video/mp4',
  'application/zip',
  'application/x-zip-compressed',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);
const ALLOWED_EXT = new Set([
  '.pdf', '.txt', '.md', '.csv', '.json', '.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4',
  '.zip', '.docx', '.xlsx',
  '.ts', '.tsx', '.js', '.jsx', '.py', '.cpp', '.c', '.h', '.java', '.css', '.sql', '.yaml', '.yml',
]);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(sanitizeFilename(file.originalname || '')).toLowerCase();
    const safeExt = ALLOWED_EXT.has(ext) ? ext : '.bin';
    cb(null, `${crypto.randomUUID()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (ext === '.svg' || mime.includes('svg')) {
      cb(new Error('SVG uploads are not permitted.'));
      return;
    }
    if (!ALLOWED_EXT.has(ext) && !ALLOWED_MIME.has(mime)) {
      cb(new Error('Unsupported file type.'));
      return;
    }
    cb(null, true);
  },
});

// Simple in-memory rate limiters (global /api: 300 req/min, auth: 25 req/min)
const authAttempts = new Map<string, { count: number; resetAt: number }>();
function rateLimitAuth(req: express.Request, res: express.Response, next: express.NextFunction) {
  const key = req.ip || 'unknown';
  const now = Date.now();
  const entry = authAttempts.get(key);
  if (!entry || entry.resetAt < now) {
    authAttempts.set(key, { count: 1, resetAt: now + 60_000 });
    return next();
  }
  if (entry.count >= 25) {
    res.status(429).json({ error: 'Too many authentication attempts. Please wait a minute.', code: 'RATE_LIMIT_AUTH' });
    return;
  }
  entry.count += 1;
  next();
}

const API_RATE_MAX = Number(process.env.API_RATE_LIMIT_MAX || 300);
const apiAttempts = new Map<string, { count: number; resetAt: number }>();
function rateLimitApi(req: express.Request, res: express.Response, next: express.NextFunction) {
  const authHeader = req.headers.authorization;
  const key = authHeader ? `tok:${authHeader.slice(-16)}` : `ip:${req.ip || 'unknown'}`;
  const now = Date.now();
  const entry = apiAttempts.get(key);
  if (!entry || entry.resetAt < now) {
    apiAttempts.set(key, { count: 1, resetAt: now + 60_000 });
    res.setHeader('X-RateLimit-Limit', String(API_RATE_MAX));
    res.setHeader('X-RateLimit-Remaining', String(Math.max(0, API_RATE_MAX - 1)));
    return next();
  }
  entry.count += 1;
  res.setHeader('X-RateLimit-Limit', String(API_RATE_MAX));
  res.setHeader('X-RateLimit-Remaining', String(Math.max(0, API_RATE_MAX - entry.count)));
  if (entry.count > API_RATE_MAX) {
    res.status(429).json({ error: 'API rate limit exceeded. Please wait a minute.', code: 'RATE_LIMIT_API' });
    return;
  }
  next();
}

app.use('/api', rateLimitApi);

// Health check (accessible on both /api/health and /api/v1/health)
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, service: 'DevFlow 3D', apiVersion: 'v1' });
});

// Mount extended PRD routes
app.use('/api', extRouter);

// =========================
// AUTH ROUTES
// =========================
const registerSchema = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(128),
  role: z.enum(['developer', 'student', 'designer', 'researcher']).optional(),
  seedStarter: z.boolean().optional(),
  language: z.enum(['en', 'fa']).optional(),
  calendar_system: z.enum(['gregorian', 'jalali']).optional(),
});

app.post('/api/auth/register', rateLimitAuth, (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid registration data', code: 'VALIDATION_ERROR' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    res.status(409).json({ error: 'An account with this email already exists.', code: 'EMAIL_EXISTS' });
    return;
  }

  const userId = crypto.randomUUID();
  const passwordHash = hashPassword(parsed.data.password);
  const regLang = parsed.data.language === 'fa' ? 'fa' : 'en';
  const regCal = parsed.data.calendar_system || (regLang === 'fa' ? 'jalali' : 'gregorian');
  db.prepare(`
    INSERT INTO users (id, email, name, password_hash, role, language, calendar_system)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(userId, email, parsed.data.name, passwordHash, parsed.data.role || 'developer', regLang, regCal);

  if (parsed.data.seedStarter === true) {
    seedStarterWorkspace(userId);
  }
  ensureDefaultCategoriesForUser(userId);
  syncUserSettingsRow(userId);

  const { token, expiresAt } = createSession(userId);
  setSessionCookie(res, token, expiresAt);
  const user = getSafeUserById(userId)!;
  res.status(201).json({ token, user, levelInfo: calculateLevelFromXp(user.xp) });
});

const loginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string().min(1),
});

app.post('/api/auth/login', rateLimitAuth, (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Please enter a valid email and password.', code: 'VALIDATION_ERROR' });
    return;
  }
  const email = parsed.data.email.toLowerCase();
  const row = db.prepare('SELECT id, password_hash FROM users WHERE email = ?').get(email) as
    | { id: string; password_hash: string }
    | undefined;
  if (!row || !verifyPassword(parsed.data.password, row.password_hash)) {
    res.status(401).json({ error: 'Incorrect email or password.', code: 'INVALID_CREDENTIALS' });
    return;
  }

  ensureDefaultCategoriesForUser(row.id);
  syncUserSettingsRow(row.id);
  const { token, expiresAt } = createSession(row.id);
  setSessionCookie(res, token, expiresAt);
  const user = getSafeUserById(row.id)!;
  res.json({ token, user, levelInfo: calculateLevelFromXp(user.xp) });
});

app.post('/api/auth/logout', requireAuth, (req: AuthenticatedRequest, res) => {
  if (req.sessionTokenHash) {
    destroySession(req.sessionTokenHash);
  }
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  res.json({ user, levelInfo: calculateLevelFromXp(user.xp) });
});

const profileUpdateSchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  username: z.string().trim().max(40).optional(),
  phone: z.string().trim().max(32).optional(),
  country: z.string().trim().max(64).optional(),
  role: z.enum(['developer', 'student', 'designer', 'researcher']).optional(),
  bio: z.string().max(400).optional(),
  language: z.enum(['en', 'fa']).optional(),
  theme: z.enum(['dark', 'light', 'system']).optional(),
  calendar_system: z.enum(['gregorian', 'jalali']).optional(),
  week_start_day: z.number().int().min(0).max(6).optional(),
  date_format: z.string().max(24).optional(),
  time_format: z.enum(['12h', '24h']).optional(),
  daily_focus_goal_min: z.number().int().min(15).max(720).optional(),
  work_start_hour: z.number().int().min(0).max(22).optional(),
  work_end_hour: z.number().int().min(1).max(23).optional(),
  timezone: z.string().max(64).optional(),
  pomodoro_work_min: z.number().int().min(10).max(90).optional(),
  pomodoro_break_min: z.number().int().min(3).max(30).optional(),
  default_break_min: z.number().int().min(1).max(30).optional(),
  notifications_enabled: z.boolean().optional(),
  sound_enabled: z.boolean().optional(),
  notif_prefs_json: z.string().max(600).optional(),
});

app.patch('/api/auth/profile', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = profileUpdateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid profile settings' });
    return;
  }
  const u = req.user!;
  const d = parsed.data;
  const startH = d.work_start_hour ?? u.work_start_hour;
  const endH = d.work_end_hour ?? u.work_end_hour;
  if (endH <= startH) {
    res.status(400).json({ error: 'Work end hour must be after work start hour.' });
    return;
  }

  db.prepare(`
    UPDATE users
    SET name = ?, username = ?, phone = ?, country = ?, role = ?, bio = ?,
        language = ?, theme = ?, calendar_system = ?, week_start_day = ?,
        date_format = ?, time_format = ?,
        daily_focus_goal_min = ?, work_start_hour = ?, work_end_hour = ?,
        timezone = ?, pomodoro_work_min = ?, pomodoro_break_min = ?,
        default_break_min = ?, notifications_enabled = ?, sound_enabled = ?,
        notif_prefs_json = ?
    WHERE id = ?
  `).run(
    d.name ?? u.name,
    d.username ?? u.username ?? '',
    d.phone ?? u.phone ?? '',
    d.country ?? u.country ?? '',
    d.role ?? u.role,
    d.bio ?? u.bio,
    d.language ?? u.language ?? 'en',
    d.theme ?? u.theme ?? 'dark',
    d.calendar_system ?? u.calendar_system ?? 'gregorian',
    d.week_start_day ?? u.week_start_day ?? 1,
    d.date_format ?? u.date_format ?? 'YYYY-MM-DD',
    d.time_format ?? u.time_format ?? '24h',
    d.daily_focus_goal_min ?? u.daily_focus_goal_min,
    startH,
    endH,
    d.timezone ?? u.timezone,
    d.pomodoro_work_min ?? u.pomodoro_work_min,
    d.pomodoro_break_min ?? u.pomodoro_break_min,
    d.default_break_min ?? u.default_break_min ?? 5,
    d.notifications_enabled !== undefined ? (d.notifications_enabled ? 1 : 0) : u.notifications_enabled,
    d.sound_enabled !== undefined ? (d.sound_enabled ? 1 : 0) : u.sound_enabled,
    d.notif_prefs_json ?? u.notif_prefs_json ?? '{}',
    u.id,
  );
  syncUserSettingsRow(u.id);
  const updated = getSafeUserById(u.id)!;
  res.json({ user: updated, levelInfo: calculateLevelFromXp(updated.xp) });
});

// =========================
// DASHBOARD OVERVIEW
// =========================
app.get('/api/dashboard', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date();
  weekAgo.setUTCDate(weekAgo.getUTCDate() - 6);
  const weekAgoIso = weekAgo.toISOString().slice(0, 10);

  const todaySec = (db
    .prepare(
      'SELECT COALESCE(SUM(duration_seconds), 0) as s FROM time_entries WHERE user_id = ? AND is_active = 0 AND substr(started_at, 1, 10) = ?',
    )
    .get(userId, today) as { s: number }).s;

  const weekSec = (db
    .prepare(
      'SELECT COALESCE(SUM(duration_seconds), 0) as s FROM time_entries WHERE user_id = ? AND is_active = 0 AND substr(started_at, 1, 10) >= ?',
    )
    .get(userId, weekAgoIso) as { s: number }).s;

  const taskStats = db
    .prepare(`
      SELECT
        COUNT(*) as total,
        SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) as done,
        SUM(CASE WHEN status = 'in_progress' THEN 1 ELSE 0 END) as in_progress,
        SUM(CASE WHEN status = 'review' THEN 1 ELSE 0 END) as review,
        SUM(CASE WHEN status = 'todo' THEN 1 ELSE 0 END) as todo,
        SUM(CASE WHEN status != 'done' AND due_date IS NOT NULL AND due_date < ? THEN 1 ELSE 0 END) as overdue,
        COALESCE(SUM(CASE WHEN due_date = ? OR substr(COALESCE(scheduled_start,''),1,10) = ? THEN estimated_minutes ELSE 0 END), 0) as planned_today,
        COALESCE(SUM(CASE WHEN due_date = ? OR substr(COALESCE(scheduled_start,''),1,10) = ? THEN actual_minutes ELSE 0 END), 0) as actual_today
      FROM tasks WHERE user_id = ?
    `)
    .get(today, today, today, today, today, userId) as {
      total: number; done: number; in_progress: number; review: number; todo: number;
      overdue: number; planned_today: number; actual_today: number;
    };

  const activeTimer = db
    .prepare(`
      SELECT te.*, t.title as task_title, p.name as project_name, p.color as project_color
      FROM time_entries te
      LEFT JOIN tasks t ON t.id = te.task_id
      LEFT JOIN projects p ON p.id = te.project_id
      WHERE te.user_id = ? AND te.is_active = 1
      ORDER BY te.started_at DESC LIMIT 1
    `)
    .get(userId);

  const upcomingTasks = db
    .prepare(`
      SELECT t.*, p.name as project_name, p.color as project_color
      FROM tasks t
      LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.user_id = ? AND t.status != 'done'
      ORDER BY
        CASE WHEN t.scheduled_start IS NOT NULL THEN 0 ELSE 1 END,
        t.scheduled_start ASC,
        CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END
      LIMIT 6
    `)
    .all(userId);

  const projects = db
    .prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) as task_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') as done_count,
        (SELECT COALESCE(SUM(te.duration_seconds), 0) FROM time_entries te WHERE te.project_id = p.id AND te.is_active = 0) as logged_seconds
      FROM projects p
      WHERE p.user_id = ? AND p.status != 'archived'
      ORDER BY p.created_at DESC LIMIT 4
    `)
    .all(userId);

  // Weekly focus series (7 days)
  const weeklyRows = db
    .prepare(`
      SELECT substr(started_at, 1, 10) as day, COALESCE(SUM(duration_seconds), 0) as total_sec
      FROM time_entries
      WHERE user_id = ? AND is_active = 0 AND substr(started_at, 1, 10) >= ?
      GROUP BY day
    `)
    .all(userId, weekAgoIso) as Array<{ day: string; total_sec: number }>;
  const dayMap = new Map(weeklyRows.map((r) => [r.day, r.total_sec]));
  const weeklySeries = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    const iso = d.toISOString().slice(0, 10);
    const label = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
    weeklySeries.push({
      date: iso,
      label,
      minutes: Math.round((dayMap.get(iso) || 0) / 60),
    });
  }

  // Compact 12-week heatmap preview
  const hmStart = new Date();
  hmStart.setUTCDate(hmStart.getUTCDate() - 83);
  const hmRows = db
    .prepare(`
      SELECT substr(started_at, 1, 10) as day, COALESCE(SUM(duration_seconds), 0) as total_sec
      FROM time_entries
      WHERE user_id = ? AND is_active = 0 AND substr(started_at, 1, 10) >= ?
      GROUP BY day
    `)
    .all(userId, hmStart.toISOString().slice(0, 10)) as Array<{ day: string; total_sec: number }>;
  const hmMap = new Map(hmRows.map((r) => [r.day, Math.round(r.total_sec / 60)]));
  const heatmap = [];
  for (let i = 83; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    const iso = d.toISOString().slice(0, 10);
    heatmap.push({ date: iso, minutes: hmMap.get(iso) || 0 });
  }

  const unreadNotifs = (db
    .prepare('SELECT COUNT(*) as c FROM notifications WHERE user_id = ? AND read_at IS NULL')
    .get(userId) as { c: number }).c;

  const todayMin = Math.round(todaySec / 60);
  const goalRatio = Math.min(1, todayMin / Math.max(15, req.user!.daily_focus_goal_min || 180));
  const doneRatio = taskStats.total > 0 ? (taskStats.done || 0) / taskStats.total : 0;
  const overduePenalty = Math.min(0.25, (taskStats.overdue || 0) * 0.05);
  const productivityScore = Math.max(0, Math.min(100, Math.round((goalRatio * 0.55 + doneRatio * 0.45 - overduePenalty) * 100)));

  res.json({
    user: req.user,
    levelInfo: calculateLevelFromXp(req.user!.xp),
    metrics: {
      todayFocusMinutes: todayMin,
      weekFocusMinutes: Math.round(weekSec / 60),
      totalTasks: taskStats.total || 0,
      completedTasks: taskStats.done || 0,
      inProgressTasks: taskStats.in_progress || 0,
      reviewTasks: taskStats.review || 0,
      todoTasks: taskStats.todo || 0,
      overdueTasks: taskStats.overdue || 0,
      plannedTodayMinutes: taskStats.planned_today || 0,
      actualTodayMinutes: taskStats.actual_today || 0,
      productivityScore,
      unreadNotifications: unreadNotifs,
    },
    activeTimer: activeTimer || null,
    upcomingTasks,
    projects,
    weeklySeries,
    heatmap,
  });
});

// =========================
// PROJECTS
// =========================
const projectSchema = z.object({
  name: z.string().trim().min(2).max(80),
  description: z.string().max(400).optional(),
  notes: z.string().max(3000).optional(),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  status: z.enum(['planning', 'active', 'paused', 'completed', 'archived']).optional(),
  target_date: z.string().max(20).nullable().optional(),
});

app.get('/api/projects', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT p.*,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id) as task_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.project_id = p.id AND t.status = 'done') as done_count,
        (SELECT COALESCE(SUM(te.duration_seconds), 0) FROM time_entries te WHERE te.project_id = p.id AND te.is_active = 0) as logged_seconds
      FROM projects p
      WHERE p.user_id = ?
      ORDER BY CASE WHEN p.status = 'archived' THEN 1 ELSE 0 END, p.created_at DESC
    `)
    .all(req.user!.id);
  res.json({ projects: rows });
});

app.post('/api/projects', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = projectSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid project data' });
    return;
  }
  const id = crypto.randomUUID();
  const d = parsed.data;
  db.prepare(`
    INSERT INTO projects (id, user_id, name, description, color, status, target_date)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user!.id, d.name, d.description || '', d.color || '#7C5CFF', d.status || 'active', d.target_date || null);
  checkAndUnlockAchievements(req.user!.id);
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(id);
  res.status(201).json({ project });
});

app.patch('/api/projects/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const existing = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  const parsed = projectSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid project update' });
    return;
  }
  const d = parsed.data;
  db.prepare(`
    UPDATE projects SET name = ?, description = ?, notes = ?, color = ?, status = ?, target_date = ?
    WHERE id = ? AND user_id = ?
  `).run(
    d.name ?? (existing.name as string),
    d.description ?? (existing.description as string),
    d.notes ?? String(existing.notes || ''),
    d.color ?? (existing.color as string),
    d.status ?? (existing.status as string),
    d.target_date !== undefined ? d.target_date : (existing.target_date as string | null),
    req.params.id,
    req.user!.id,
  );
  logActivity(req.user!.id, 'project', req.params.id, 'updated', `Updated project "${d.name ?? String(existing.name)}"`);
  const updated = db.prepare('SELECT * FROM projects WHERE id = ?').get(req.params.id);
  res.json({ project: updated });
});

app.delete('/api/projects/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const result = db.prepare('DELETE FROM projects WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Project not found' });
    return;
  }
  res.json({ ok: true });
});

// =========================
// TASKS
// =========================
const taskSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().max(1500).optional(),
  project_id: z.string().uuid().nullable().optional(),
  category_id: z.string().uuid().nullable().optional(),
  goal_id: z.string().uuid().nullable().optional(),
  status: z.enum(['todo', 'in_progress', 'review', 'done']).optional(),
  priority: z.enum(['low', 'medium', 'high', 'urgent']).optional(),
  estimated_minutes: z.number().int().min(5).max(480).optional(),
  due_date: z.string().max(32).nullable().optional(),
  scheduled_start: z.string().max(40).nullable().optional(),
  scheduled_end: z.string().max(40).nullable().optional(),
  recurrence: z.enum(['none', 'daily', 'weekly', 'monthly', 'yearly', 'custom']).optional(),
  recurrence_days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  reminder_minutes_before: z.number().int().min(0).max(120).optional(),
  break_minutes: z.number().int().min(0).max(60).optional(),
  notes: z.string().max(3000).optional(),
  tags: z.array(z.string().trim().max(24)).max(8).optional(),
  enforce_dependencies: z.boolean().optional(),
});

function serializeTask(row: Record<string, unknown>) {
  let tags: string[] = [];
  let recurrence_days: number[] = [];
  try {
    tags = JSON.parse(String(row.tags_json || '[]'));
  } catch {
    tags = [];
  }
  try {
    recurrence_days = JSON.parse(String(row.recurrence_days_json || '[]'));
  } catch {
    recurrence_days = [];
  }
  return { ...row, tags, recurrence_days };
}

app.get('/api/tasks', requireAuth, (req: AuthenticatedRequest, res) => {
  const statusFilter = typeof req.query.status === 'string' ? req.query.status : '';
  const priorityFilter = typeof req.query.priority === 'string' ? req.query.priority : '';
  const projectFilter = typeof req.query.project_id === 'string' ? req.query.project_id : '';
  const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';

  const clauses = ['t.user_id = ?'];
  const params: Array<string> = [req.user!.id];
  if (['todo', 'in_progress', 'review', 'done'].includes(statusFilter)) {
    clauses.push('t.status = ?');
    params.push(statusFilter);
  }
  if (['low', 'medium', 'high', 'urgent'].includes(priorityFilter)) {
    clauses.push('t.priority = ?');
    params.push(priorityFilter);
  }
  if (projectFilter) {
    clauses.push('t.project_id = ?');
    params.push(projectFilter);
  }
  if (q) {
    clauses.push('(LOWER(t.title) LIKE ? OR LOWER(t.description) LIKE ?)');
    params.push(`%${q}%`, `%${q}%`);
  }

  const rows = db
    .prepare(`
      SELECT t.*, p.name as project_name, p.color as project_color,
             c.name as category_name, c.color as category_color,
             (SELECT COUNT(*) FROM task_subtasks s WHERE s.task_id = t.id) as subtask_total,
             (SELECT COUNT(*) FROM task_subtasks s WHERE s.task_id = t.id AND s.is_done = 1) as subtask_done
      FROM tasks t
      LEFT JOIN projects p ON p.id = t.project_id
      LEFT JOIN task_categories c ON c.id = t.category_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY
        CASE WHEN t.status = 'done' THEN 1 ELSE 0 END,
        CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
        COALESCE(t.due_date, '9999-12-31') ASC,
        t.created_at DESC
    `)
    .all(...params) as Array<Record<string, unknown>>;

  res.json({ tasks: rows.map(serializeTask) });
});

app.post('/api/tasks', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = taskSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task data' });
    return;
  }
  const d = parsed.data;
  if (d.project_id) {
    const owned = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(d.project_id, req.user!.id);
    if (!owned) {
      res.status(400).json({ error: 'Selected project was not found.' });
      return;
    }
  }
  const priorityXp = { low: 20, medium: 35, high: 50, urgent: 70 };
  const xpReward = priorityXp[d.priority || 'medium'];
  const id = crypto.randomUUID();
  const completedAt = d.status === 'done' ? new Date().toISOString() : null;

  db.prepare(`
    INSERT INTO tasks (
      id, user_id, project_id, category_id, goal_id, title, description, status, priority,
      estimated_minutes, due_date, scheduled_start, scheduled_end, recurrence, recurrence_days_json,
      reminder_minutes_before, break_minutes, notes, tags_json, xp_reward, xp_awarded, completed_at, progress_percent
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
  `).run(
    id,
    req.user!.id,
    d.project_id || null,
    d.category_id || null,
    d.goal_id || null,
    d.title,
    d.description || '',
    d.status || 'todo',
    d.priority || 'medium',
    d.estimated_minutes || 45,
    d.due_date || null,
    d.scheduled_start || null,
    d.scheduled_end || null,
    d.recurrence || 'none',
    JSON.stringify(d.recurrence_days || []),
    d.reminder_minutes_before ?? 10,
    d.break_minutes ?? 5,
    d.notes || '',
    JSON.stringify(d.tags || []),
    xpReward,
    completedAt,
    d.status === 'done' ? 100 : 0,
  );

  db.prepare('INSERT INTO task_status_history (id, user_id, task_id, from_status, to_status, note) VALUES (?, ?, ?, NULL, ?, ?)').run(
    crypto.randomUUID(),
    req.user!.id,
    id,
    d.status || 'todo',
    'Task created',
  );
  if (d.project_id) {
    logActivity(req.user!.id, 'project', d.project_id, 'task_created', `Added task "${d.title}"`);
  }

  // XP anti-cheat: newly created task with status=done has no focus session or report yet
  let awardedXp = 0;
  let xpBlockedReason: string | null = null;
  if (d.status === 'done') {
    xpBlockedReason = NO_XP_REASON;
    if (d.recurrence && d.recurrence !== 'none') {
      spawnNextRecurringTask(id);
    }
  }

  const row = db
    .prepare(`
      SELECT t.*, p.name as project_name, p.color as project_color, c.name as category_name, c.color as category_color
      FROM tasks t
      LEFT JOIN projects p ON p.id = t.project_id
      LEFT JOIN task_categories c ON c.id = t.category_id
      WHERE t.id = ?
    `)
    .get(id) as Record<string, unknown>;
  res.status(201).json({ task: serializeTask(row), awardedXp, xpBlockedReason });
});

app.patch('/api/tasks/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }
  const parsed = taskSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid task update' });
    return;
  }
  const d = parsed.data;
  if (d.project_id) {
    const owned = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(d.project_id, req.user!.id);
    if (!owned) {
      res.status(400).json({ error: 'Selected project was not found.' });
      return;
    }
  }

  const nextStatus = d.status ?? (existing.status as string);
  const wasDone = existing.status === 'done';
  const nowDone = nextStatus === 'done';
  const completedAt = nowDone
    ? (existing.completed_at as string | null) || new Date().toISOString()
    : null;

  // Dependency check when moving into done
  if (nowDone && !wasDone) {
    const blockers = db
      .prepare(`
        SELECT t.title FROM task_dependencies d
        JOIN tasks t ON t.id = d.depends_on_task_id
        WHERE d.task_id = ? AND d.user_id = ? AND t.status != 'done'
      `)
      .all(req.params.id, req.user!.id) as Array<{ title: string }>;
    if (blockers.length > 0 && d.enforce_dependencies !== false) {
      res.status(409).json({
        error: `Complete prerequisite task(s) first: ${blockers.map((b) => b.title).join(', ')}`,
      });
      return;
    }
  }

  db.prepare(`
    UPDATE tasks
    SET title = ?, description = ?, project_id = ?, category_id = ?, goal_id = ?,
        status = ?, priority = ?, estimated_minutes = ?, due_date = ?,
        scheduled_start = ?, scheduled_end = ?, recurrence = ?, recurrence_days_json = ?,
        reminder_minutes_before = ?, break_minutes = ?, notes = ?,
        tags_json = ?, completed_at = ?, progress_percent = ?, updated_at = datetime('now')
    WHERE id = ? AND user_id = ?
  `).run(
    d.title ?? (existing.title as string),
    d.description ?? (existing.description as string),
    d.project_id !== undefined ? d.project_id : (existing.project_id as string | null),
    d.category_id !== undefined ? d.category_id : (existing.category_id as string | null),
    d.goal_id !== undefined ? d.goal_id : (existing.goal_id as string | null),
    nextStatus,
    d.priority ?? (existing.priority as string),
    d.estimated_minutes ?? (existing.estimated_minutes as number),
    d.due_date !== undefined ? d.due_date : (existing.due_date as string | null),
    d.scheduled_start !== undefined ? d.scheduled_start : (existing.scheduled_start as string | null),
    d.scheduled_end !== undefined ? d.scheduled_end : (existing.scheduled_end as string | null),
    d.recurrence ?? String(existing.recurrence || 'none'),
    d.recurrence_days !== undefined ? JSON.stringify(d.recurrence_days) : String(existing.recurrence_days_json || '[]'),
    d.reminder_minutes_before ?? Number(existing.reminder_minutes_before ?? 10),
    d.break_minutes ?? Number(existing.break_minutes ?? 5),
    d.notes ?? String(existing.notes || ''),
    d.tags !== undefined ? JSON.stringify(d.tags) : (existing.tags_json as string),
    completedAt,
    nowDone ? 100 : Number(existing.progress_percent || 0),
    req.params.id,
    req.user!.id,
  );

  if (nextStatus !== existing.status) {
    db.prepare('INSERT INTO task_status_history (id, user_id, task_id, from_status, to_status, note) VALUES (?, ?, ?, ?, ?, ?)').run(
      crypto.randomUUID(),
      req.user!.id,
      req.params.id,
      String(existing.status),
      nextStatus,
      `Moved from ${String(existing.status)} to ${nextStatus}`,
    );
    const projId = d.project_id !== undefined ? d.project_id : (existing.project_id as string | null);
    if (projId) {
      logActivity(req.user!.id, 'project', projId, 'task_status', `"${d.title ?? existing.title}" → ${nextStatus}`);
    }
  }

  // XP anti-cheat & one-time issuance (Done -> Todo -> Done never re-awards XP)
  let awarded = 0;
  let xpBlockedReason: string | null = null;
  let nextRecurringTaskId: string | null = null;

  if (!wasDone && nowDone) {
    const alreadyAwarded = Number(existing.xp_awarded || 0);
    const estMin = d.estimated_minutes ?? Number(existing.estimated_minutes || 45);
    const check = checkTaskXpEligibility(req.params.id, req.user!.id, estMin, alreadyAwarded);
    if (check.eligible) {
      awarded = Number(existing.xp_reward || 30);
      db.prepare('UPDATE tasks SET xp_awarded = 1 WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
      awardXp(req.user!.id, 'task', awarded, `Completed task: ${d.title ?? existing.title}`);
    } else if (!alreadyAwarded) {
      xpBlockedReason = NO_XP_REASON;
    }

    const effRecurrence = d.recurrence ?? String(existing.recurrence || 'none');
    if (effRecurrence !== 'none') {
      const spawned = spawnNextRecurringTask(req.params.id);
      if (spawned.created && spawned.taskId) nextRecurringTaskId = spawned.taskId;
    }
  }

  const row = db
    .prepare(`
      SELECT t.*, p.name as project_name, p.color as project_color, c.name as category_name, c.color as category_color
      FROM tasks t
      LEFT JOIN projects p ON p.id = t.project_id
      LEFT JOIN task_categories c ON c.id = t.category_id
      WHERE t.id = ?
    `)
    .get(req.params.id) as Record<string, unknown>;
  const freshUser = getSafeUserById(req.user!.id)!;
  res.json({ task: serializeTask(row), awardedXp: awarded, xpBlockedReason, nextRecurringTaskId, user: freshUser });
});

app.delete('/api/tasks/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const result = db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Task not found' });
    return;
  }
  res.json({ ok: true });
});

// =========================
// SMART SCHEDULING
// =========================
app.get('/api/schedule', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const scheduled = db
    .prepare(`
      SELECT t.*, p.name as project_name, p.color as project_color
      FROM tasks t
      LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.user_id = ? AND t.scheduled_start IS NOT NULL
      ORDER BY t.scheduled_start ASC
    `)
    .all(userId) as Array<Record<string, unknown>>;

  const unscheduled = db
    .prepare(`
      SELECT t.*, p.name as project_name, p.color as project_color
      FROM tasks t
      LEFT JOIN projects p ON p.id = t.project_id
      WHERE t.user_id = ? AND t.status != 'done' AND t.scheduled_start IS NULL
      ORDER BY CASE t.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
               COALESCE(t.due_date, '9999-12-31') ASC
    `)
    .all(userId) as Array<Record<string, unknown>>;

  res.json({
    scheduled: scheduled.map(serializeTask),
    unscheduled: unscheduled.map(serializeTask),
  });
});

app.post('/api/schedule/auto', requireAuth, (req: AuthenticatedRequest, res) => {
  const user = req.user!;
  const targetDateStr = typeof req.body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.body.date)
    ? req.body.date
    : new Date().toISOString().slice(0, 10);

  const existing = db
    .prepare(`
      SELECT scheduled_start, scheduled_end FROM tasks
      WHERE user_id = ? AND scheduled_start IS NOT NULL AND substr(scheduled_start, 1, 10) = ?
    `)
    .all(user.id, targetDateStr) as Array<{ scheduled_start: string; scheduled_end: string }>;

  const busy = existing
    .map((e) => ({
      start: new Date(e.scheduled_start).getTime(),
      end: new Date(e.scheduled_end || e.scheduled_start).getTime(),
    }))
    .sort((a, b) => a.start - b.start);

  const pending = db
    .prepare(`
      SELECT id, title, estimated_minutes FROM tasks
      WHERE user_id = ? AND status != 'done' AND scheduled_start IS NULL
      ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'medium' THEN 2 ELSE 3 END,
               COALESCE(due_date, '9999-12-31') ASC
      LIMIT 6
    `)
    .all(user.id) as Array<{ id: string; title: string; estimated_minutes: number }>;

  const [year, month, day] = targetDateStr.split('-').map(Number);
  let cursor = Date.UTC(year, month - 1, day, user.work_start_hour, 0, 0);
  const endLimit = Date.UTC(year, month - 1, day, user.work_end_hour, 0, 0);
  const bufferMs = 15 * 60_000;
  const scheduledIds: string[] = [];

  const updateStmt = db.prepare(
    "UPDATE tasks SET scheduled_start = ?, scheduled_end = ?, updated_at = datetime('now') WHERE id = ? AND user_id = ?",
  );

  for (const task of pending) {
    const durMs = Math.max(15, Math.min(180, task.estimated_minutes || 45)) * 60_000;
    let placed = false;
    while (cursor + durMs <= endLimit) {
      const slotEnd = cursor + durMs;
      const conflict = busy.find((b) => cursor < b.end && slotEnd > b.start);
      if (!conflict) {
        updateStmt.run(new Date(cursor).toISOString(), new Date(slotEnd).toISOString(), task.id, user.id);
        busy.push({ start: cursor, end: slotEnd });
        busy.sort((a, b) => a.start - b.start);
        cursor = slotEnd + bufferMs;
        scheduledIds.push(task.id);
        placed = true;
        break;
      } else {
        cursor = Math.max(cursor + 15 * 60_000, conflict.end + bufferMs);
      }
    }
    if (!placed) break;
  }

  res.json({ ok: true, scheduledCount: scheduledIds.length, date: targetDateStr });
});

// =========================
// REAL-TIME TIMER ENGINE
// =========================
app.get('/api/timer/active', requireAuth, (req: AuthenticatedRequest, res) => {
  const active = db
    .prepare(`
      SELECT te.*, t.title as task_title, p.name as project_name, p.color as project_color
      FROM time_entries te
      LEFT JOIN tasks t ON t.id = te.task_id
      LEFT JOIN projects p ON p.id = te.project_id
      WHERE te.user_id = ? AND te.is_active = 1
      ORDER BY te.started_at DESC LIMIT 1
    `)
    .get(req.user!.id);
  res.json({ active: active || null });
});

const startTimerSchema = z.object({
  task_id: z.string().uuid().nullable().optional(),
  project_id: z.string().uuid().nullable().optional(),
  mode: z.enum(['pomodoro', 'deep_work', 'custom', 'stopwatch']).optional(),
  target_seconds: z.number().int().min(60).max(14400).optional(),
  notes: z.string().max(500).optional(),
});

app.post('/api/timer/start', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = startTimerSchema.safeParse(req.body || {});
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid timer settings' });
    return;
  }
  const userId = req.user!.id;
  const d = parsed.data;

  // Finish any existing active timer first
  const existingActive = db
    .prepare('SELECT id, started_at, task_id FROM time_entries WHERE user_id = ? AND is_active = 1')
    .all(userId) as Array<{ id: string; started_at: string; task_id: string | null }>;
  for (const prev of existingActive) {
    const elapsed = Math.max(1, Math.floor((Date.now() - new Date(prev.started_at).getTime()) / 1000));
    db.prepare('UPDATE time_entries SET is_active = 0, ended_at = ?, duration_seconds = ? WHERE id = ?').run(
      new Date().toISOString(),
      elapsed,
      prev.id,
    );
  }

  let projectId = d.project_id || null;
  if (d.task_id) {
    const t = db.prepare('SELECT id, project_id, status FROM tasks WHERE id = ? AND user_id = ?').get(d.task_id, userId) as
      | { id: string; project_id: string | null; status: string }
      | undefined;
    if (!t) {
      res.status(400).json({ error: 'Selected task not found.' });
      return;
    }
    if (!projectId) projectId = t.project_id;
    if (t.status === 'todo') {
      db.prepare("UPDATE tasks SET status = 'in_progress', updated_at = datetime('now') WHERE id = ?").run(t.id);
    }
  } else if (projectId) {
    const p = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(projectId, userId);
    if (!p) {
      res.status(400).json({ error: 'Selected project not found.' });
      return;
    }
  }

  const mode = d.mode || 'deep_work';
  const defaultTargets: Record<string, number> = {
    pomodoro: (req.user!.pomodoro_work_min || 25) * 60,
    deep_work: 50 * 60,
    custom: 45 * 60,
    stopwatch: 0,
  };
  const id = crypto.randomUUID();
  const startedAt = new Date().toISOString();

  db.prepare(`
    INSERT INTO time_entries (id, user_id, task_id, project_id, mode, status, started_at, duration_seconds, target_seconds, notes, is_active)
    VALUES (?, ?, ?, ?, ?, 'running', ?, 0, ?, ?, 1)
  `).run(id, userId, d.task_id || null, projectId, mode, startedAt, d.target_seconds ?? defaultTargets[mode], d.notes || '');

  // Mirror into normalized focus_sessions table
  db.prepare(`
    INSERT INTO focus_sessions (id, user_id, time_entry_id, task_id, project_id, mode, status, started_at)
    VALUES (?, ?, ?, ?, ?, ?, 'running', ?)
  `).run(crypto.randomUUID(), userId, id, d.task_id || null, projectId, mode, startedAt);

  const active = db
    .prepare(`
      SELECT te.*, t.title as task_title, p.name as project_name, p.color as project_color
      FROM time_entries te
      LEFT JOIN tasks t ON t.id = te.task_id
      LEFT JOIN projects p ON p.id = te.project_id
      WHERE te.id = ?
    `)
    .get(id);
  res.status(201).json({ active });
});

app.post('/api/timer/stop', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  const entryId = typeof req.body?.id === 'string' ? req.body.id : '';
  const notes = typeof req.body?.notes === 'string' ? req.body.notes.slice(0, 500) : undefined;
  const overrideSec = Number.isFinite(Number(req.body?.duration_seconds)) ? Number(req.body.duration_seconds) : null;

  const entry = entryId
    ? (db.prepare('SELECT * FROM time_entries WHERE id = ? AND user_id = ? AND is_active = 1').get(entryId, userId) as
        | Record<string, unknown>
        | undefined)
    : (db.prepare('SELECT * FROM time_entries WHERE user_id = ? AND is_active = 1 ORDER BY started_at DESC LIMIT 1').get(userId) as
        | Record<string, unknown>
        | undefined);

  if (!entry) {
    res.status(404).json({ error: 'No active timer found.' });
    return;
  }

  const rawElapsed = Math.max(1, Math.floor((Date.now() - new Date(String(entry.started_at)).getTime()) / 1000));
  const pausedTotal = Number(entry.paused_total_seconds || 0) +
    (entry.paused_at ? Math.max(0, Math.floor((Date.now() - new Date(String(entry.paused_at)).getTime()) / 1000)) : 0);
  const activeElapsed = Math.max(1, rawElapsed - pausedTotal);
  const durationSeconds = overrideSec !== null ? Math.max(1, Math.min(activeElapsed + 5, Math.round(overrideSec))) : activeElapsed;
  const endedAt = new Date().toISOString();

  db.prepare("UPDATE time_entries SET is_active = 0, status = 'completed', paused_at = NULL, paused_total_seconds = ?, ended_at = ?, duration_seconds = ?, notes = ? WHERE id = ?").run(
    pausedTotal,
    endedAt,
    durationSeconds,
    notes ?? String(entry.notes || ''),
    String(entry.id),
  );
  // Finalize linked focus_sessions & close any unclosed focus_breaks row
  db.prepare(
    'UPDATE focus_breaks SET ended_at = ?, duration_seconds = COALESCE(NULLIF(duration_seconds, 0), ?) WHERE time_entry_id = ? AND ended_at IS NULL',
  ).run(
    endedAt,
    entry.paused_at ? Math.max(0, Math.floor((Date.now() - new Date(String(entry.paused_at)).getTime()) / 1000)) : 0,
    String(entry.id),
  );
  db.prepare(
    "UPDATE focus_sessions SET status = 'completed', ended_at = ?, active_seconds = ?, paused_seconds = ? WHERE time_entry_id = ?",
  ).run(endedAt, durationSeconds, pausedTotal, String(entry.id));

  const minutesLogged = Math.max(1, Math.round(durationSeconds / 60));
  if (entry.task_id) {
    db.prepare('UPDATE tasks SET actual_minutes = actual_minutes + ? WHERE id = ? AND user_id = ?').run(
      minutesLogged,
      String(entry.task_id),
      userId,
    );
  }

  // Award XP: 2 XP per minute of focused work (minimum 5 XP if >= 60s)
  let awardedXp = 0;
  if (durationSeconds >= 60) {
    awardedXp = Math.max(5, Math.min(180, minutesLogged * 2));
    awardXp(userId, 'focus', awardedXp, `Completed ${minutesLogged} min ${String(entry.mode).replace('_', ' ')} session`);
    db.prepare(`
      INSERT INTO notifications (id, user_id, title, body, category)
      VALUES (?, ?, ?, ?, 'focus')
    `).run(crypto.randomUUID(), userId, 'Focus Session Complete', `Logged ${minutesLogged} minutes and earned +${awardedXp} XP.`);
  }

  const saved = db
    .prepare(`
      SELECT te.*, t.title as task_title, p.name as project_name, p.color as project_color
      FROM time_entries te
      LEFT JOIN tasks t ON t.id = te.task_id
      LEFT JOIN projects p ON p.id = te.project_id
      WHERE te.id = ?
    `)
    .get(String(entry.id));

  res.json({ entry: saved, awardedXp, user: getSafeUserById(userId) });
});

app.post('/api/timer/cancel', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('DELETE FROM time_entries WHERE user_id = ? AND is_active = 1').run(req.user!.id);
  res.json({ ok: true });
});

app.get('/api/timer/history', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT te.*, t.title as task_title, p.name as project_name, p.color as project_color
      FROM time_entries te
      LEFT JOIN tasks t ON t.id = te.task_id
      LEFT JOIN projects p ON p.id = te.project_id
      WHERE te.user_id = ? AND te.is_active = 0
      ORDER BY te.started_at DESC LIMIT 30
    `)
    .all(req.user!.id);
  res.json({ entries: rows });
});

// =========================
// GOALS
// =========================
const goalSchema = z.object({
  title: z.string().trim().min(2).max(160),
  description: z.string().max(600).optional(),
  project_id: z.string().uuid().nullable().optional(),
  parent_goal_id: z.string().uuid().nullable().optional(),
  timeframe: z.enum(['daily', 'weekly', 'monthly', 'yearly']),
  target_value: z.number().positive().max(100000),
  current_value: z.number().min(0).max(100000).optional(),
  unit: z.string().trim().min(1).max(24).optional(),
  status: z.enum(['active', 'completed', 'paused']).optional(),
  due_date: z.string().max(32).nullable().optional(),
});

app.get('/api/goals', requireAuth, (req: AuthenticatedRequest, res) => {
  const timeframe = typeof req.query.timeframe === 'string' ? req.query.timeframe : '';
  const clauses = ['g.user_id = ?'];
  const params: string[] = [req.user!.id];
  if (['daily', 'weekly', 'monthly', 'yearly'].includes(timeframe)) {
    clauses.push('g.timeframe = ?');
    params.push(timeframe);
  }
  const rows = db
    .prepare(`
      SELECT g.*, p.name as project_name, p.color as project_color
      FROM goals g LEFT JOIN projects p ON p.id = g.project_id
      WHERE ${clauses.join(' AND ')}
      ORDER BY CASE WHEN g.status = 'completed' THEN 1 ELSE 0 END, g.due_date ASC, g.created_at DESC
    `)
    .all(...params);
  res.json({ goals: rows });
});

app.post('/api/goals', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = goalSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid goal data' });
    return;
  }
  const d = parsed.data;
  const xpMap = { daily: 45, weekly: 100, monthly: 220, yearly: 600 };
  const id = crypto.randomUUID();
  const current = d.current_value ?? 0;
  const isDone = d.status === 'completed' || current >= d.target_value;
  db.prepare(`
    INSERT INTO goals (id, user_id, project_id, parent_goal_id, title, description, timeframe, target_value, current_value, unit, status, due_date, xp_reward, completed_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    req.user!.id,
    d.project_id || null,
    d.parent_goal_id || null,
    d.title,
    d.description || '',
    d.timeframe,
    d.target_value,
    current,
    d.unit || 'hours',
    isDone ? 'completed' : d.status || 'active',
    d.due_date || null,
    xpMap[d.timeframe],
    isDone ? new Date().toISOString() : null,
  );
  if (isDone) {
    awardXp(req.user!.id, 'goal', xpMap[d.timeframe], `Completed ${d.timeframe} goal: ${d.title}`);
  }
  const goal = db.prepare('SELECT * FROM goals WHERE id = ?').get(id);
  res.status(201).json({ goal });
});

app.patch('/api/goals/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const existing = db.prepare('SELECT * FROM goals WHERE id = ? AND user_id = ?').get(req.params.id, req.user!.id) as
    | Record<string, unknown>
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Goal not found' });
    return;
  }
  const parsed = goalSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid goal update' });
    return;
  }
  const d = parsed.data;
  const nextCurrent = d.current_value ?? Number(existing.current_value);
  const nextTarget = d.target_value ?? Number(existing.target_value);
  let nextStatus = d.status ?? String(existing.status);
  if (nextCurrent >= nextTarget && nextStatus === 'active') {
    nextStatus = 'completed';
  }
  const wasDone = existing.status === 'completed';
  const nowDone = nextStatus === 'completed';
  const completedAt = nowDone ? (existing.completed_at as string | null) || new Date().toISOString() : null;

  db.prepare(`
    UPDATE goals
    SET title = ?, description = ?, project_id = ?, parent_goal_id = ?, timeframe = ?, target_value = ?,
        current_value = ?, unit = ?, status = ?, due_date = ?, completed_at = ?
    WHERE id = ? AND user_id = ?
  `).run(
    d.title ?? String(existing.title),
    d.description ?? String(existing.description),
    d.project_id !== undefined ? d.project_id : (existing.project_id as string | null),
    d.parent_goal_id !== undefined ? d.parent_goal_id : (existing.parent_goal_id as string | null),
    d.timeframe ?? String(existing.timeframe),
    nextTarget,
    nextCurrent,
    d.unit ?? String(existing.unit),
    nextStatus,
    d.due_date !== undefined ? d.due_date : (existing.due_date as string | null),
    completedAt,
    req.params.id,
    req.user!.id,
  );

  let awarded = 0;
  if (!wasDone && nowDone && !existing.completed_at) {
    awarded = Number(existing.xp_reward || 80);
    awardXp(req.user!.id, 'goal', awarded, `Completed goal: ${d.title ?? existing.title}`);
  }

  const goal = db
    .prepare('SELECT g.*, p.name as project_name, p.color as project_color FROM goals g LEFT JOIN projects p ON p.id = g.project_id WHERE g.id = ?')
    .get(req.params.id);
  res.json({ goal, awardedXp: awarded, user: getSafeUserById(req.user!.id) });
});

app.delete('/api/goals/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const result = db.prepare('DELETE FROM goals WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Goal not found' });
    return;
  }
  res.json({ ok: true });
});

// =========================
// TASK REPORTS & FILE UPLOADS
// =========================
app.get('/api/reports', requireAuth, (req: AuthenticatedRequest, res) => {
  const reports = db
    .prepare(`
      SELECT r.*, t.title as task_title
      FROM task_reports r
      LEFT JOIN tasks t ON t.id = r.task_id
      WHERE r.user_id = ?
      ORDER BY r.created_at DESC
    `)
    .all(req.user!.id) as Array<Record<string, unknown>>;

  const attachments = db
    .prepare('SELECT id, report_id, task_id, original_name, mime_type, size_bytes, created_at FROM attachments WHERE user_id = ? ORDER BY created_at DESC')
    .all(req.user!.id) as Array<Record<string, unknown>>;

  const byReport = new Map<string, Array<Record<string, unknown>>>();
  for (const a of attachments) {
    const rid = String(a.report_id || '');
    if (!rid) continue;
    const list = byReport.get(rid) || [];
    list.push(a);
    byReport.set(rid, list);
  }

  res.json({
    reports: reports.map((r) => ({ ...r, attachments: byReport.get(String(r.id)) || [] })),
    unlinkedAttachments: attachments.filter((a) => !a.report_id),
  });
});

const reportSchema = z.object({
  title: z.string().trim().min(2).max(160),
  task_id: z.string().uuid().nullable().optional(),
  summary: z.string().trim().min(5).max(3000),
  blockers: z.string().max(1500).optional(),
  challenges: z.string().max(1500).optional(),
  remaining_work: z.string().max(1500).optional(),
  lessons_learned: z.string().max(1500).optional(),
  personal_notes: z.string().max(1500).optional(),
  outcome: z.enum(['completed', 'partial', 'blocked', 'review']).optional(),
  time_spent_minutes: z.number().int().min(0).max(10000).optional(),
});

app.post('/api/reports', requireAuth, (req: AuthenticatedRequest, res) => {
  const parsed = reportSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid report data' });
    return;
  }
  const d = parsed.data;
  if (d.task_id) {
    const t = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(d.task_id, req.user!.id);
    if (!t) {
      res.status(400).json({ error: 'Selected task not found.' });
      return;
    }
  }
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO task_reports (id, user_id, task_id, title, summary, blockers, challenges, remaining_work, lessons_learned, personal_notes, outcome, time_spent_minutes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    req.user!.id,
    d.task_id || null,
    d.title,
    d.summary,
    d.blockers || '',
    d.challenges || '',
    d.remaining_work || '',
    d.lessons_learned || '',
    d.personal_notes || '',
    d.outcome || 'completed',
    d.time_spent_minutes || 0,
  );

  awardXp(req.user!.id, 'report', 25, `Submitted report: ${d.title}`);
  const report = db.prepare('SELECT * FROM task_reports WHERE id = ?').get(id);
  res.status(201).json({ report: { ...(report as Record<string, unknown>), attachments: [] }, user: getSafeUserById(req.user!.id) });
});

app.delete('/api/reports/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const atts = db
    .prepare('SELECT stored_name FROM attachments WHERE report_id = ? AND user_id = ?')
    .all(req.params.id, req.user!.id) as Array<{ stored_name: string }>;
  const result = db.prepare('DELETE FROM task_reports WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  if (result.changes === 0) {
    res.status(404).json({ error: 'Report not found' });
    return;
  }
  for (const a of atts) {
    const resolved = path.resolve(UPLOAD_DIR, path.basename(a.stored_name));
    if (resolved.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  }
  res.json({ ok: true });
});

app.post('/api/uploads', requireAuth, upload.single('file'), (req: AuthenticatedRequest, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please select a file to upload.' });
    return;
  }
  const reportId = typeof req.body?.report_id === 'string' && req.body.report_id ? req.body.report_id : null;
  const taskId = typeof req.body?.task_id === 'string' && req.body.task_id ? req.body.task_id : null;
  const projectId = typeof req.body?.project_id === 'string' && req.body.project_id ? req.body.project_id : null;

  if (reportId) {
    const r = db.prepare('SELECT id FROM task_reports WHERE id = ? AND user_id = ?').get(reportId, req.user!.id);
    if (!r) {
      fs.unlinkSync(req.file.path);
      res.status(400).json({ error: 'Target report not found.', code: 'TARGET_NOT_FOUND' });
      return;
    }
  }
  if (taskId) {
    const t = db.prepare('SELECT id FROM tasks WHERE id = ? AND user_id = ?').get(taskId, req.user!.id);
    if (!t) {
      fs.unlinkSync(req.file.path);
      res.status(400).json({ error: 'Target task not found.', code: 'TARGET_NOT_FOUND' });
      return;
    }
  }
  if (projectId) {
    const p = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(projectId, req.user!.id);
    if (!p) {
      fs.unlinkSync(req.file.path);
      res.status(400).json({ error: 'Target project not found.', code: 'TARGET_NOT_FOUND' });
      return;
    }
  }

  const ext = path.extname(req.file.originalname || '').toLowerCase();
  const mime = (req.file.mimetype || 'application/octet-stream').toLowerCase();
  const magic = validateMagicBytesFile(req.file.path, ext, mime);
  if (!magic.valid) {
    if (fs.existsSync(req.file.path)) fs.unlinkSync(req.file.path);
    res.status(400).json({ error: magic.error || 'File signature verification failed.', code: 'UPLOAD_SIGNATURE_INVALID' });
    return;
  }

  const id = crypto.randomUUID();
  const safeName = sanitizeFilename(req.file.originalname || 'attachment');
  const sha256Hash = computeFileSha256(req.file.path);
  const inlineAllowed = isSafeInlineMime(mime, safeName) ? 1 : 0;

  db.prepare(`
    INSERT INTO attachments (id, user_id, report_id, task_id, project_id, original_name, stored_name, mime_type, size_bytes)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user!.id, reportId, taskId, projectId, safeName, req.file.filename, mime, req.file.size);

  db.prepare(`
    INSERT INTO file_metadata (attachment_id, user_id, sanitized_name, detected_magic_type, magic_verified, sha256_hash, inline_allowed)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(id, req.user!.id, safeName, magic.detectedType, magic.valid ? 1 : 0, sha256Hash, inlineAllowed);

  if (projectId) {
    logActivity(req.user!.id, 'project', projectId, 'file_uploaded', `Uploaded file "${safeName}"`);
  }

  res.status(201).json({
    attachment: {
      id,
      report_id: reportId,
      task_id: taskId,
      project_id: projectId,
      original_name: safeName,
      mime_type: mime,
      size_bytes: req.file.size,
      sha256_hash: sha256Hash,
      inline_allowed: Boolean(inlineAllowed),
      created_at: new Date().toISOString(),
    },
  });
});

app.get('/api/uploads/:id/download', requireAuth, (req: AuthenticatedRequest, res) => {
  const row = db
    .prepare('SELECT original_name, stored_name, mime_type FROM attachments WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as { original_name: string; stored_name: string; mime_type: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Attachment not found' });
    return;
  }
  const resolved = path.resolve(UPLOAD_DIR, path.basename(row.stored_name));
  if (!resolved.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(resolved)) {
    res.status(404).json({ error: 'File unavailable on disk' });
    return;
  }
  const mime = row.mime_type || 'application/octet-stream';
  const safeName = sanitizeFilename(row.original_name);
  const wantsInline = req.query.inline === '1';
  const safeInline = isSafeInlineMime(mime, safeName);
  const disposition = wantsInline && safeInline ? 'inline' : 'attachment';
  res.setHeader('Content-Type', safeInline ? mime : 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `${disposition}; filename="${safeName.replace(/"/g, '')}"`);
  res.sendFile(resolved);
});

app.delete('/api/uploads/:id', requireAuth, (req: AuthenticatedRequest, res) => {
  const row = db
    .prepare('SELECT stored_name FROM attachments WHERE id = ? AND user_id = ?')
    .get(req.params.id, req.user!.id) as { stored_name: string } | undefined;
  if (!row) {
    res.status(404).json({ error: 'Attachment not found' });
    return;
  }
  db.prepare('DELETE FROM attachments WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  const resolved = path.resolve(UPLOAD_DIR, path.basename(row.stored_name));
  if (resolved.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(resolved)) {
    fs.unlinkSync(resolved);
  }
  res.json({ ok: true });
});

// =========================
// ANALYTICS & HEATMAP
// =========================
app.get('/api/analytics', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;

  // 26-week (182 days) heatmap
  const startHm = new Date();
  startHm.setUTCDate(startHm.getUTCDate() - 181);
  const startHmIso = startHm.toISOString().slice(0, 10);

  const timeByDay = db
    .prepare(`
      SELECT substr(started_at, 1, 10) as day,
             COALESCE(SUM(duration_seconds), 0) as total_sec,
             COUNT(*) as sessions
      FROM time_entries
      WHERE user_id = ? AND is_active = 0 AND substr(started_at, 1, 10) >= ?
      GROUP BY day
    `)
    .all(userId, startHmIso) as Array<{ day: string; total_sec: number; sessions: number }>;

  const tasksByDay = db
    .prepare(`
      SELECT substr(completed_at, 1, 10) as day, COUNT(*) as completed
      FROM tasks
      WHERE user_id = ? AND status = 'done' AND completed_at IS NOT NULL AND substr(completed_at, 1, 10) >= ?
      GROUP BY day
    `)
    .all(userId, startHmIso) as Array<{ day: string; completed: number }>;

  const dayTimeMap = new Map(timeByDay.map((r) => [r.day, r]));
  const dayTaskMap = new Map(tasksByDay.map((r) => [r.day, r.completed]));

  const heatmap = [];
  for (let i = 181; i >= 0; i--) {
    const d = new Date();
    d.setUTCDate(d.getUTCDate() - i);
    const iso = d.toISOString().slice(0, 10);
    const t = dayTimeMap.get(iso);
    const completed = dayTaskMap.get(iso) || 0;
    const minutes = Math.round((t?.total_sec || 0) / 60);
    heatmap.push({ date: iso, minutes, sessions: t?.sessions || 0, completed });
  }

  // Last 30 days trend
  const last30 = heatmap.slice(-30).map((d) => ({
    date: d.date.slice(5),
    minutes: d.minutes,
    completed: d.completed,
  }));

  // Time by project
  const projectBreakdown = db
    .prepare(`
      SELECT COALESCE(p.name, 'General') as name,
             COALESCE(p.color, '#64748B') as color,
             COALESCE(SUM(te.duration_seconds), 0) as total_sec
      FROM time_entries te
      LEFT JOIN projects p ON p.id = te.project_id
      WHERE te.user_id = ? AND te.is_active = 0
      GROUP BY COALESCE(p.id, 'general')
      ORDER BY total_sec DESC
    `)
    .all(userId) as Array<{ name: string; color: string; total_sec: number }>;

  // Task status & priority breakdown
  const priorityRows = db
    .prepare(`
      SELECT priority,
             COUNT(*) as total,
             SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) as done
      FROM tasks WHERE user_id = ?
      GROUP BY priority
    `)
    .all(userId);

  const modeRows = db
    .prepare(`
      SELECT mode, COUNT(*) as sessions, COALESCE(SUM(duration_seconds), 0) as total_sec
      FROM time_entries WHERE user_id = ? AND is_active = 0
      GROUP BY mode
    `)
    .all(userId) as Array<{ mode: string; sessions: number; total_sec: number }>;

  const totals = db
    .prepare(`
      SELECT
        COALESCE(SUM(duration_seconds), 0) as total_sec,
        COUNT(*) as sessions,
        COALESCE(AVG(duration_seconds), 0) as avg_sec
      FROM time_entries WHERE user_id = ? AND is_active = 0
    `)
    .get(userId) as { total_sec: number; sessions: number; avg_sec: number };

  const activeDays = heatmap.filter((h) => h.minutes > 0 || h.completed > 0).length;

  res.json({
    summary: {
      totalHours: Number((totals.total_sec / 3600).toFixed(1)),
      totalSessions: totals.sessions,
      avgSessionMinutes: Math.round(totals.avg_sec / 60),
      activeDays180: activeDays,
    },
    heatmap,
    last30,
    projectBreakdown: projectBreakdown.map((p) => ({
      name: p.name,
      color: p.color,
      minutes: Math.round(p.total_sec / 60),
      hours: Number((p.total_sec / 3600).toFixed(1)),
    })),
    priorityBreakdown: priorityRows,
    modeBreakdown: modeRows.map((m) => ({
      mode: m.mode.replace('_', ' '),
      sessions: m.sessions,
      minutes: Math.round(m.total_sec / 60),
    })),
  });
});

app.get('/api/analytics/export', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare(`
      SELECT te.started_at, te.ended_at, te.mode, te.duration_seconds, t.title as task, p.name as project, te.notes
      FROM time_entries te
      LEFT JOIN tasks t ON t.id = te.task_id
      LEFT JOIN projects p ON p.id = te.project_id
      WHERE te.user_id = ? AND te.is_active = 0
      ORDER BY te.started_at DESC
    `)
    .all(req.user!.id) as Array<Record<string, unknown>>;

  const esc = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const lines = [
    'Started At,Ended At,Mode,Duration Minutes,Task,Project,Notes',
    ...rows.map((r) =>
      [
        esc(r.started_at),
        esc(r.ended_at),
        esc(r.mode),
        Math.round(Number(r.duration_seconds || 0) / 60),
        esc(r.task),
        esc(r.project),
        esc(r.notes),
      ].join(','),
    ),
  ];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="devflow-focus-history.csv"');
  res.send(lines.join('\n'));
});

// =========================
// GAMIFICATION (XP, LEVELS, ACHIEVEMENTS)
// =========================
app.get('/api/gamification', requireAuth, (req: AuthenticatedRequest, res) => {
  const userId = req.user!.id;
  checkAndUnlockAchievements(userId);
  const user = getSafeUserById(userId)!;

  const progress = {
    tasks: (db.prepare("SELECT COUNT(*) as c FROM tasks WHERE user_id = ? AND status = 'done'").get(userId) as { c: number }).c,
    sessions: (db.prepare('SELECT COUNT(*) as c FROM time_entries WHERE user_id = ? AND is_active = 0 AND duration_seconds >= 60').get(userId) as { c: number }).c,
    minutes: Math.floor((db.prepare('SELECT COALESCE(SUM(duration_seconds), 0) as s FROM time_entries WHERE user_id = ? AND is_active = 0').get(userId) as { s: number }).s / 60),
    goals: (db.prepare("SELECT COUNT(*) as c FROM goals WHERE user_id = ? AND status = 'completed'").get(userId) as { c: number }).c,
    reports: (db.prepare('SELECT COUNT(*) as c FROM task_reports WHERE user_id = ?').get(userId) as { c: number }).c,
    projects: (db.prepare('SELECT COUNT(*) as c FROM projects WHERE user_id = ?').get(userId) as { c: number }).c,
    streak: user.streak_days,
  };

  const allAch = db.prepare('SELECT * FROM achievements ORDER BY category, threshold ASC').all() as Array<{
    code: string;
    title: string;
    description: string;
    category: string;
    xp_bonus: number;
    icon: string;
    threshold: number;
  }>;

  const unlocked = db
    .prepare('SELECT achievement_code, unlocked_at FROM user_achievements WHERE user_id = ?')
    .all(userId) as Array<{ achievement_code: string; unlocked_at: string }>;
  const unlockedMap = new Map(unlocked.map((u) => [u.achievement_code, u.unlocked_at]));

  const achievements = allAch.map((a) => {
    let current = 0;
    if (a.category === 'tasks') current = progress.tasks;
    else if (a.code === 'first_focus') current = progress.sessions;
    else if (a.category === 'focus') current = progress.minutes;
    else if (a.category === 'streak') current = progress.streak;
    else if (a.category === 'goals') current = progress.goals;
    else if (a.category === 'reports') current = progress.reports;
    else if (a.category === 'projects') current = progress.projects;
    return {
      ...a,
      current,
      unlocked: unlockedMap.has(a.code),
      unlocked_at: unlockedMap.get(a.code) || null,
    };
  });

  const xpEvents = db
    .prepare('SELECT * FROM xp_events WHERE user_id = ? ORDER BY created_at DESC LIMIT 25')
    .all(userId);

  res.json({
    user,
    levelInfo: calculateLevelFromXp(user.xp),
    achievements,
    xpEvents,
  });
});

// =========================
// NOTIFICATIONS & WEB PUSH
// =========================
app.get('/api/notifications', requireAuth, (req: AuthenticatedRequest, res) => {
  const notifications = db
    .prepare('SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 30')
    .all(req.user!.id);
  const subCount = (db
    .prepare('SELECT COUNT(*) as c FROM push_subscriptions WHERE user_id = ?')
    .get(req.user!.id) as { c: number }).c;

  res.json({
    notifications,
    pushConfigured: isPushConfigured(),
    subscriptionCount: subCount,
  });
});

app.post('/api/notifications/read-all', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare("UPDATE notifications SET read_at = datetime('now') WHERE user_id = ? AND read_at IS NULL").run(req.user!.id);
  res.json({ ok: true });
});

app.post('/api/notifications/test', requireAuth, (req: AuthenticatedRequest, res) => {
  const id = crypto.randomUUID();
  db.prepare(`
    INSERT INTO notifications (id, user_id, title, body, category)
    VALUES (?, ?, ?, ?, 'reminder')
  `).run(id, req.user!.id, 'DevFlow 3D Test Alert', 'Notifications are active for your focus sessions and scheduled blocks.');
  const notif = db.prepare('SELECT * FROM notifications WHERE id = ?').get(id);
  res.status(201).json({ notification: notif });
});

app.post('/api/notifications/test-push', requireAuth, async (req: AuthenticatedRequest, res) => {
  if (!isPushConfigured()) {
    res.status(503).json({
      ok: false,
      configured: false,
      error: 'Push not configured',
      code: 'PUSH_NOT_CONFIGURED',
    });
    return;
  }
  const isFa = req.user!.language === 'fa';
  const result = await sendWebPushToUser(req.user!.id, {
    title: isFa ? 'اعلان آزمایشی DevFlow 3D' : 'DevFlow 3D Test Push',
    body: isFa
      ? 'اعلان‌های Web Push پس‌زمینه روی این دستگاه فعال هستند.'
      : 'Background Web Push notifications are working on this device.',
    category: 'reminder',
    url: '/focus',
  });
  res.json({ ok: true, ...result });
});

app.post('/api/notifications/snooze', requireAuth, (req: AuthenticatedRequest, res) => {
  const taskId = typeof req.body?.taskId === 'string' ? req.body.taskId : null;
  const minutes = Math.max(1, Math.min(120, Number(req.body?.minutes) || 10));
  const title = typeof req.body?.title === 'string' ? req.body.title.slice(0, 120) : 'Task Reminder';
  const runAt = new Date(Date.now() + minutes * 60_000).toISOString();
  enqueueJob(
    req.user!.id,
    'snoozed_reminder',
    `snooze:${req.user!.id}:${taskId || 'general'}:${runAt.slice(0, 16)}`,
    runAt,
    { taskId, title },
  );
  res.json({ ok: true, snoozedUntil: runAt });
});

app.get('/api/notifications/vapid-public-key', requireAuth, (_req, res) => {
  res.json({ publicKey: process.env.VAPID_PUBLIC_KEY || null, configured: isPushConfigured() });
});

app.post('/api/notifications/subscribe', requireAuth, (req: AuthenticatedRequest, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
  const keys = req.body?.keys;
  if (!endpoint || !keys || typeof keys !== 'object') {
    res.status(400).json({ error: 'Invalid push subscription payload.' });
    return;
  }
  db.prepare(`
    INSERT INTO push_subscriptions (id, user_id, endpoint, keys_json)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, keys_json = excluded.keys_json
  `).run(crypto.randomUUID(), req.user!.id, endpoint, JSON.stringify(keys));
  res.status(201).json({ ok: true });
});

app.delete('/api/notifications/subscribe', requireAuth, (req: AuthenticatedRequest, res) => {
  const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
  if (endpoint) {
    db.prepare('DELETE FROM push_subscriptions WHERE user_id = ? AND endpoint = ?').run(req.user!.id, endpoint);
  }
  res.json({ ok: true });
});

// =========================
// AI PRODUCTIVITY ASSISTANT
// =========================
app.get('/api/ai/messages', requireAuth, (req: AuthenticatedRequest, res) => {
  const rows = db
    .prepare('SELECT id, role, content, suggestions_json, created_at FROM ai_messages WHERE user_id = ? ORDER BY created_at ASC LIMIT 60')
    .all(req.user!.id) as Array<Record<string, unknown>>;

  res.json({
    messages: rows.map((r) => {
      let suggestedTasks = [];
      try {
        suggestedTasks = JSON.parse(String(r.suggestions_json || '[]'));
      } catch {
        suggestedTasks = [];
      }
      return {
        id: r.id,
        role: r.role,
        content: r.content,
        suggestedTasks,
        created_at: r.created_at,
      };
    }),
  });
});

app.delete('/api/ai/messages', requireAuth, (req: AuthenticatedRequest, res) => {
  db.prepare('DELETE FROM ai_messages WHERE user_id = ?').run(req.user!.id);
  res.json({ ok: true });
});

app.post('/api/ai/chat', requireAuth, async (req: AuthenticatedRequest, res) => {
  const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
  if (!message || message.length > 2000) {
    res.status(400).json({ error: 'Please enter a message between 1 and 2000 characters.' });
    return;
  }

  const userId = req.user!.id;
  const history = db
    .prepare('SELECT role, content FROM ai_messages WHERE user_id = ? ORDER BY created_at DESC LIMIT 8')
    .all(userId) as Array<{ role: string; content: string }>;
  history.reverse();

  const userMsgId = crypto.randomUUID();
  db.prepare('INSERT INTO ai_messages (id, user_id, role, content) VALUES (?, ?, ?, ?)').run(
    userMsgId,
    userId,
    'user',
    message,
  );

  try {
    const lang = req.body?.language === 'fa' || req.body?.language === 'en' ? req.body.language : undefined;
    const result = await runProductivityAssistant(req.user!, message, history, lang);
    const assistantMsgId = crypto.randomUUID();
    db.prepare(`
      INSERT INTO ai_messages (id, user_id, role, content, suggestions_json, interaction_id)
      VALUES (?, ?, 'assistant', ?, ?, ?)
    `).run(assistantMsgId, userId, result.reply, JSON.stringify(result.suggestedTasks), result.interactionId);

    res.json({
      userMessage: { id: userMsgId, role: 'user', content: message, suggestedTasks: [], created_at: new Date().toISOString() },
      assistantMessage: {
        id: assistantMsgId,
        role: 'assistant',
        content: result.reply,
        suggestedTasks: result.suggestedTasks,
        created_at: new Date().toISOString(),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to reach AI assistant.';
    const code = msg.toLowerCase().includes('gemini api key') ? 'AI_NOT_CONFIGURED' : 'INTERNAL_ERROR';
    res.status(502).json({ error: msg, code });
  }
});

// Express error handler (for multer & unexpected errors)
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  if (err instanceof multer.MulterError) {
    res.status(400).json({
      error: err.code === 'LIMIT_FILE_SIZE' ? 'File exceeds the 20 MB limit.' : err.message,
      code: err.code === 'LIMIT_FILE_SIZE' ? 'VALIDATION_ERROR' : 'UPLOAD_UNSUPPORTED',
    });
    return;
  }
  const msg = err.message || 'Request failed';
  const code = msg.toLowerCase().includes('svg')
    ? 'UPLOAD_SVG_FORBIDDEN'
    : msg.toLowerCase().includes('unsupported file')
      ? 'UPLOAD_UNSUPPORTED'
      : 'INTERNAL_ERROR';
  res.status(400).json({ error: msg, code });
});

async function startServer() {
  if (!IS_PROD) {
    const hmrEnabled = process.env.ENABLE_HMR === 'true' && process.env.DISABLE_HMR !== 'true';
    if (!hmrEnabled) {
      app.get('/@vite/client', (_req, res) => {
        res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store');
        res.send(`
const sheetsMap = new Map();
export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  }
  if (style.textContent !== content) style.textContent = content;
}
export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
export function injectQuery(url, queryToInject) {
  if (!url || (url[0] !== '.' && url[0] !== '/')) return url;
  const idx = url.indexOf('?');
  if (idx === -1) return url + '?' + queryToInject;
  return url.slice(0, idx + 1) + queryToInject + '&' + url.slice(idx + 1);
}
export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
export class ErrorOverlay extends HTMLElement {}
`);
      });
    }
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: hmrEnabled,
        ws: hmrEnabled ? undefined : false,
        watch: hmrEnabled ? {} : null,
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API route not found' });
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`DevFlow 3D server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start DevFlow 3D server:', err);
  process.exit(1);
});
