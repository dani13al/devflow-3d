import crypto from 'node:crypto';
import type { Request, Response, NextFunction } from 'express';
import { db } from './db.ts';

export const SESSION_COOKIE_NAME = 'devflow_session';
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface SafeUser {
  id: string;
  email: string;
  name: string;
  role: string;
  bio: string;
  avatar_url: string;
  xp: number;
  level: number;
  streak_days: number;
  best_streak: number;
  last_active_date: string | null;
  daily_focus_goal_min: number;
  work_start_hour: number;
  work_end_hour: number;
  timezone: string;
  pomodoro_work_min: number;
  pomodoro_break_min: number;
  notifications_enabled: number;
  sound_enabled: number;
  username: string;
  phone: string;
  country: string;
  language: string;
  theme: string;
  calendar_system: string;
  week_start_day: number;
  date_format: string;
  time_format: string;
  default_break_min: number;
  notif_prefs_json: string;
  created_at: string;
}

export interface AuthenticatedRequest extends Request {
  user?: SafeUser;
  sessionTokenHash?: string;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(tokenHash, userId, expiresAt);
  return { token, expiresAt };
}

export function destroySession(tokenHash: string) {
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function setSessionCookie(res: Response, token: string, expiresAt: string) {
  const maxAge = Math.floor((new Date(expiresAt).getTime() - Date.now()) / 1000);
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=${maxAge}`,
  );
}

export function clearSessionCookie(res: Response) {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=None; Partitioned; Max-Age=0`,
  );
}

function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

export function getSafeUserById(userId: string): SafeUser | undefined {
  return db
    .prepare(`
      SELECT id, email, name, role, bio, avatar_url, xp, level, streak_days, best_streak,
             last_active_date, daily_focus_goal_min, work_start_hour, work_end_hour,
             timezone, pomodoro_work_min, pomodoro_break_min, notifications_enabled,
             sound_enabled, username, phone, country, language, theme, calendar_system,
             week_start_day, date_format, time_format, default_break_min, notif_prefs_json,
             created_at
      FROM users WHERE id = ?
    `)
    .get(userId) as SafeUser | undefined;
}

export function extractToken(req: Request): { token: string | null; viaCookie: boolean } {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return { token: bearer, viaCookie: false };
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies[SESSION_COOKIE_NAME]) {
    return { token: cookies[SESSION_COOKIE_NAME], viaCookie: true };
  }
  return { token: null, viaCookie: false };
}

export function requireAuth(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  const { token, viaCookie } = extractToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required', code: 'UNAUTHORIZED' });
    return;
  }

  // CSRF check for cookie-authenticated mutations
  if (viaCookie && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const xrw = req.headers['x-requested-with'];
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] as string | undefined) || req.headers.host;
    let originOk = false;
    if (origin && host) {
      try {
        originOk = new URL(origin).host === host.split(',')[0].trim();
      } catch {
        originOk = false;
      }
    }
    if (!originOk && xrw !== 'DevFlow3D') {
      res.status(403).json({ error: 'Invalid request origin', code: 'FORBIDDEN' });
      return;
    }
  }

  const tokenHash = hashToken(token);
  const session = db
    .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as { user_id: string; expires_at: string } | undefined;

  if (!session) {
    res.status(401).json({ error: 'Session not found or expired', code: 'UNAUTHORIZED' });
    return;
  }

  if (new Date(session.expires_at).getTime() <= Date.now()) {
    destroySession(tokenHash);
    res.status(401).json({ error: 'Session expired', code: 'UNAUTHORIZED' });
    return;
  }

  const user = getSafeUserById(session.user_id);
  if (!user) {
    destroySession(tokenHash);
    res.status(401).json({ error: 'User account not found', code: 'UNAUTHORIZED' });
    return;
  }

  req.user = user;
  req.sessionTokenHash = tokenHash;
  next();
}
