import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import {
  computeFileSha256,
  detectMagicType,
  isSafeInlineMime,
  sanitizeFilename,
  validateMagicBytesBuffer,
} from '../server/file-security.ts';

const unitTmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-unit-'));
process.env.DATABASE_PATH = path.join(unitTmpDir, 'unit.db');
process.env.UPLOAD_DIR = path.join(unitTmpDir, 'uploads');

const { NO_XP_REASON, computeNextDueDate, getRequiredFocusSecondsForXp } = await import('../server/domain-rules.ts');

after(() => {
  if (fs.existsSync(unitTmpDir)) {
    fs.rmSync(unitTmpDir, { recursive: true, force: true });
  }
});

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close((err) => (err ? reject(err) : resolve(port)));
    });
    srv.on('error', reject);
  });
}

async function waitForServer(baseUrl: string, timeoutMs = 15_000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return;
    } catch {
      // retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Server at ${baseUrl} did not start within ${timeoutMs}ms`);
}

function startAppServer(env: Record<string, string>): ChildProcess {
  return spawn(process.execPath, ['--import', 'tsx', 'server.ts'], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      ...env,
      NODE_ENV: 'production',
      VAPID_PUBLIC_KEY: '',
      VAPID_PRIVATE_KEY: '',
      GEMINI_API_KEY: '',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

// =========================================================
// 1. PURE UNIT TESTS: Upload Security, Magic Bytes, XP & Recurrence Math
// =========================================================
describe('File Security & Magic Bytes', () => {
  it('detects PNG, JPEG, GIF, PDF, ZIP, and MP4 signatures', () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]);
    const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const gif = Buffer.from('GIF89a\x01\x00', 'binary');
    const pdf = Buffer.from('%PDF-1.7\n', 'ascii');
    const zip = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    const mp4 = Buffer.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);

    assert.equal(detectMagicType(png), 'png');
    assert.equal(detectMagicType(jpg), 'jpg');
    assert.equal(detectMagicType(gif), 'gif');
    assert.equal(detectMagicType(pdf), 'pdf');
    assert.equal(detectMagicType(zip), 'zip');
    assert.equal(detectMagicType(mp4), 'mp4');
  });

  it('rejects spoofed PNG, PDF, and DOCX headers', () => {
    const fakeText = Buffer.from('not really a binary file');
    assert.equal(validateMagicBytesBuffer(fakeText, '.png', 'image/png').valid, false);
    assert.equal(validateMagicBytesBuffer(fakeText, '.pdf', 'application/pdf').valid, false);
    assert.equal(validateMagicBytesBuffer(fakeText, '.docx', 'application/zip').valid, false);
  });

  it('rejects SVG extensions and MIME types', () => {
    const svg = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
    assert.equal(validateMagicBytesBuffer(svg, '.svg', 'image/svg+xml').valid, false);
    assert.equal(validateMagicBytesBuffer(svg, '.txt', 'image/svg+xml').valid, false);
  });

  it('sanitizes filenames against path traversal and control characters', () => {
    assert.equal(sanitizeFilename('../../etc/passwd'), 'passwd');
    assert.equal(sanitizeFilename('..\\secret\\file.pdf'), 'file.pdf');
    assert.equal(sanitizeFilename('..hidden"file<1>.png'), 'hidden_file_1_.png');
    assert.equal(sanitizeFilename('   '), 'attachment');
  });

  it('disallows inline SVG and HTML while allowing PNG, PDF, and TXT', () => {
    assert.equal(isSafeInlineMime('image/svg+xml', 'diagram.svg'), false);
    assert.equal(isSafeInlineMime('text/html', 'index.html'), false);
    assert.equal(isSafeInlineMime('application/octet-stream', 'bad.htm'), false);
    assert.equal(isSafeInlineMime('image/png', 'shot.png'), true);
    assert.equal(isSafeInlineMime('application/pdf', 'spec.pdf'), true);
    assert.equal(isSafeInlineMime('text/plain', 'notes.txt'), true);
  });

  it('computes deterministic SHA-256 checksum for files', () => {
    const tmpFile = path.join(os.tmpdir(), `devflow-sha-${Date.now()}.txt`);
    fs.writeFileSync(tmpFile, 'devflow');
    try {
      const hash = computeFileSha256(tmpFile);
      assert.equal(hash.length, 64);
      assert.equal(hash, computeFileSha256(tmpFile));
    } finally {
      fs.unlinkSync(tmpFile);
    }
  });
});

describe('Domain Rules: XP Threshold & Recurrence Math', () => {
  it('calculates minimum required focus seconds as min(5m, 50% of estimate)', () => {
    assert.equal(getRequiredFocusSecondsForXp(4), 120); // 50% of 4m = 2m
    assert.equal(getRequiredFocusSecondsForXp(10), 300); // 50% of 10m = 5m
    assert.equal(getRequiredFocusSecondsForXp(60), 300); // capped at 5m (300s)
  });

  it('computes next due date for daily recurrence', () => {
    assert.equal(computeNextDueDate('daily', '2026-03-10'), '2026-03-11');
  });

  it('computes next due date for weekly recurrence', () => {
    assert.equal(computeNextDueDate('weekly', '2026-03-10'), '2026-03-17');
  });

  it('computes next due date for monthly and yearly recurrence', () => {
    assert.equal(computeNextDueDate('monthly', '2026-03-10'), '2026-04-10');
    assert.equal(computeNextDueDate('yearly', '2026-03-10'), '2027-03-10');
  });

  it('computes next due date for custom weekdays including week wrap-around', () => {
    // 2026-03-13 is Friday (UTC day 5). Next in [1=Mon, 3=Wed, 5=Fri] is Monday 2026-03-16.
    assert.equal(computeNextDueDate('custom', '2026-03-13', [1, 3, 5]), '2026-03-16');
    // 2026-03-15 is Sunday (UTC day 0). Next in [0=Sun] is next Sunday 2026-03-22.
    assert.equal(computeNextDueDate('custom', '2026-03-15', [0]), '2026-03-22');
    assert.equal(computeNextDueDate('custom', '2026-03-15', []), null);
  });
});

// =========================================================
// 2. END-TO-END HTTP + SQLITE INTEGRATION TESTS
// =========================================================
describe('DevFlow 3D Full-Stack API Integration', () => {
  let tmpDir = '';
  let dbPath = '';
  let uploadDir = '';
  let baseUrl = '';
  let serverProc: ChildProcess;

  let userAToken = '';
  let userBToken = '';
  let userAId = '';
  let userAProjectId = '';
  let userATaskId = '';
  let userAUploadId = '';
  let userAReportId = '';

  const api = async (
    urlPath: string,
    opts: { method?: string; token?: string; body?: unknown; headers?: Record<string, string> } = {},
  ) => {
    const headers: Record<string, string> = { ...(opts.headers || {}) };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    let body: BodyInit | undefined;
    if (opts.body instanceof FormData) {
      body = opts.body;
    } else if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.body);
    }
    const res = await fetch(`${baseUrl}${urlPath}`, {
      method: opts.method || 'GET',
      headers,
      body,
    });
    const text = await res.text();
    let json: Record<string, unknown> | null = null;
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = null;
    }
    return { res, text, json };
  };

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-test-'));
    dbPath = path.join(tmpDir, 'devflow.db');
    uploadDir = path.join(tmpDir, 'uploads');
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    serverProc = startAppServer({
      PORT: String(port),
      DATABASE_PATH: dbPath,
      UPLOAD_DIR: uploadDir,
      API_RATE_LIMIT_MAX: '300',
    });
    await waitForServer(baseUrl);
  });

  after(async () => {
    if (serverProc && !serverProc.killed) {
      serverProc.kill('SIGTERM');
      await new Promise((resolve) => serverProc.once('close', resolve));
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('serves Helmet CSP, nosniff, rate-limit headers, and /api/v1 alias', async () => {
    const { res, json } = await api('/api/v1/health');
    assert.equal(res.status, 200);
    assert.equal(json?.ok, true);
    assert.ok(res.headers.get('content-security-policy'), 'CSP header must be set');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('x-ratelimit-limit'), '300');
  });

  it('registers User A cleanly with zero fake focus history, XP, or streak', async () => {
    const { res, json } = await api('/api/v1/auth/register', {
      method: 'POST',
      body: { name: 'Alice Dev', email: 'alice@example.com', password: 'StrongPassword123!' },
    });
    assert.equal(res.status, 201);
    userAToken = String(json?.token || '');
    const user = json?.user as Record<string, unknown>;
    userAId = String(user.id);
    assert.ok(userAToken.length > 10);
    assert.equal(user.xp, 0);
    assert.equal(user.streak_days, 0);

    const checkDb = new DatabaseSync(dbPath);
    try {
      const timeCount = (checkDb.prepare('SELECT COUNT(*) as c FROM time_entries WHERE user_id = ?').get(userAId) as { c: number }).c;
      const settingsRow = checkDb.prepare('SELECT user_id FROM user_settings WHERE user_id = ?').get(userAId);
      assert.equal(timeCount, 0);
      assert.ok(settingsRow, 'user_settings row must be synced on register');
    } finally {
      checkDb.close();
    }
  });

  it('rejects duplicate email registration with 409', async () => {
    const { res } = await api('/api/auth/register', {
      method: 'POST',
      body: { name: 'Alice Clone', email: 'alice@example.com', password: 'StrongPassword123!' },
    });
    assert.equal(res.status, 409);
  });

  it('rejects invalid login password with 401 and accepts valid login', async () => {
    const bad = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'WrongPassword!' },
    });
    assert.equal(bad.res.status, 401);

    const good = await api('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'StrongPassword123!' },
    });
    assert.equal(good.res.status, 200);
    assert.ok(good.json?.token);
  });

  it('rejects unauthenticated or bogus token access to /api/auth/me', async () => {
    const noTok = await api('/api/auth/me');
    assert.equal(noTok.res.status, 401);
    const badTok = await api('/api/auth/me', { token: 'invalid-token-value' });
    assert.equal(badTok.res.status, 401);
  });

  it('registers User B with minimal seedStarter=true and confirms zero fake focus history', async () => {
    const { res, json } = await api('/api/auth/register', {
      method: 'POST',
      body: { name: 'Bob Dev', email: 'bob@example.com', password: 'StrongPassword123!', seedStarter: true },
    });
    assert.equal(res.status, 201);
    userBToken = String(json?.token || '');
    const userBId = String((json?.user as Record<string, unknown>).id);
    assert.equal((json?.user as Record<string, unknown>).xp, 0);

    const checkDb = new DatabaseSync(dbPath);
    try {
      const timeCount = (checkDb.prepare('SELECT COUNT(*) as c FROM time_entries WHERE user_id = ?').get(userBId) as { c: number }).c;
      assert.equal(timeCount, 0, 'seedStarter must not fabricate focus history');
    } finally {
      checkDb.close();
    }
  });

  it('reports push not configured cleanly when VAPID keys are absent', async () => {
    const keyRes = await api('/api/v1/notifications/vapid-public-key', { token: userAToken });
    assert.equal(keyRes.res.status, 200);
    assert.equal(keyRes.json?.configured, false);

    const testPush = await api('/api/v1/notifications/test-push', { method: 'POST', token: userAToken });
    assert.equal(testPush.res.status, 503);
    assert.match(String(testPush.json?.error || ''), /Push not configured/i);
  });

  it('enforces XP anti-cheat when creating a task already set to done', async () => {
    const { res, json } = await api('/api/tasks', {
      method: 'POST',
      token: userAToken,
      body: { title: 'Instant done cheat', status: 'done', priority: 'urgent', estimated_minutes: 60 },
    });
    assert.equal(res.status, 201);
    assert.equal(json?.awardedXp, 0);
    assert.equal(json?.xpBlockedReason, NO_XP_REASON);
  });

  it('enforces XP anti-cheat on PATCH to done with no focus session or report', async () => {
    const pRes = await api('/api/projects', {
      method: 'POST',
      token: userAToken,
      body: { name: 'Core API', color: '#22D3EE' },
    });
    assert.equal(pRes.res.status, 201);
    userAProjectId = String((pRes.json?.project as Record<string, unknown>).id);

    const tRes = await api('/api/tasks', {
      method: 'POST',
      token: userAToken,
      body: {
        title: 'Write auth middleware',
        project_id: userAProjectId,
        priority: 'high',
        estimated_minutes: 30,
      },
    });
    assert.equal(tRes.res.status, 201);
    userATaskId = String((tRes.json?.task as Record<string, unknown>).id);

    const doneRes = await api(`/api/tasks/${userATaskId}`, {
      method: 'PATCH',
      token: userAToken,
      body: { status: 'done' },
    });
    assert.equal(doneRes.res.status, 200);
    assert.equal(doneRes.json?.awardedXp, 0);
    assert.equal(doneRes.json?.xpBlockedReason, NO_XP_REASON);

    // Move back to todo for subsequent XP verification
    await api(`/api/tasks/${userATaskId}`, {
      method: 'PATCH',
      token: userAToken,
      body: { status: 'todo' },
    });
  });

  it('denies XP for report summary < 20 chars, grants XP for >= 20 chars, and never double-awards', async () => {
    const shortRepTask = await api('/api/tasks', {
      method: 'POST',
      token: userAToken,
      body: { title: 'Short report check', priority: 'medium', estimated_minutes: 30 },
    });
    const shortTaskId = String((shortRepTask.json?.task as Record<string, unknown>).id);

    await api('/api/reports', {
      method: 'POST',
      token: userAToken,
      body: { task_id: shortTaskId, title: 'Tiny note', summary: 'too short text' },
    });

    const denyRes = await api(`/api/tasks/${shortTaskId}`, {
      method: 'PATCH',
      token: userAToken,
      body: { status: 'done' },
    });
    assert.equal(denyRes.json?.awardedXp, 0);
    assert.equal(denyRes.json?.xpBlockedReason, NO_XP_REASON);

    // Now add a qualifying >= 20 char report
    const repRes = await api('/api/reports', {
      method: 'POST',
      token: userAToken,
      body: {
        task_id: userATaskId,
        title: 'Middleware Complete',
        summary: 'Implemented token validation, session lookup, and strict error handling.',
      },
    });
    assert.equal(repRes.res.status, 201);
    userAReportId = String((repRes.json?.report as Record<string, unknown>).id);

    const firstAward = await api(`/api/tasks/${userATaskId}`, {
      method: 'PATCH',
      token: userAToken,
      body: { status: 'done' },
    });
    assert.ok(Number(firstAward.json?.awardedXp || 0) > 0, 'Should grant XP once qualifying report exists');

    // Done -> Todo -> Done must NOT re-award XP
    await api(`/api/tasks/${userATaskId}`, {
      method: 'PATCH',
      token: userAToken,
      body: { status: 'todo' },
    });
    const secondDone = await api(`/api/tasks/${userATaskId}`, {
      method: 'PATCH',
      token: userAToken,
      body: { status: 'done' },
    });
    assert.equal(secondDone.json?.awardedXp, 0, 'Must never award XP twice for the same task');
  });

  it('tracks timer start/pause/resume/distraction/stop in focus_sessions and focus_breaks', async () => {
    const tRes = await api('/api/tasks', {
      method: 'POST',
      token: userAToken,
      body: { title: 'Deep timer test', priority: 'medium', estimated_minutes: 15 },
    });
    assert.equal(tRes.res.status, 201);
    const taskId = String((tRes.json?.task as Record<string, unknown>).id);

    const start = await api('/api/timer/start', {
      method: 'POST',
      token: userAToken,
      body: { task_id: taskId, mode: 'deep_work', target_seconds: 1500 },
    });
    assert.equal(start.res.status, 201);
    const entryId = String((start.json?.active as Record<string, unknown>).id);

    const pause = await api('/api/timer/pause', { method: 'POST', token: userAToken });
    assert.equal(pause.res.status, 200);
    assert.equal((pause.json?.active as Record<string, unknown>).status, 'paused');

    await new Promise((r) => setTimeout(r, 250));
    const resume = await api('/api/timer/resume', { method: 'POST', token: userAToken });
    assert.equal(resume.res.status, 200);
    assert.equal((resume.json?.active as Record<string, unknown>).status, 'running');

    const dist = await api('/api/timer/distraction', { method: 'POST', token: userAToken });
    assert.equal(dist.res.status, 200);
    assert.equal(dist.json?.distractions, 1);

    const stop = await api('/api/timer/stop', {
      method: 'POST',
      token: userAToken,
      body: { notes: 'Finished verifying timer lifecycle' },
    });
    assert.equal(stop.res.status, 200);

    const checkDb = new DatabaseSync(dbPath);
    try {
      const fsRow = checkDb.prepare('SELECT status, distractions FROM focus_sessions WHERE time_entry_id = ?').get(entryId) as {
        status: string;
        distractions: number;
      };
      const fbCount = (checkDb.prepare('SELECT COUNT(*) as c FROM focus_breaks WHERE time_entry_id = ?').get(entryId) as { c: number }).c;
      const shCount = (checkDb.prepare('SELECT COUNT(*) as c FROM streak_history WHERE user_id = ?').get(userAId) as { c: number }).c;
      assert.equal(fsRow.status, 'completed');
      assert.equal(fsRow.distractions, 1);
      assert.ok(fbCount >= 1, 'Pause/resume must create focus_breaks record');
      assert.ok(shCount >= 1, 'XP award must record streak_history row');
    } finally {
      checkDb.close();
    }
  });

  it('spawns next recurring custom-day task once, clones subtasks unchecked, and prevents duplicates', async () => {
    const create = await api('/api/tasks', {
      method: 'POST',
      token: userAToken,
      body: {
        title: 'Standup Prep',
        due_date: '2026-04-03', // Friday (5)
        recurrence: 'custom',
        recurrence_days: [1, 3, 5],
      },
    });
    assert.equal(create.res.status, 201);
    const parentId = String((create.json?.task as Record<string, unknown>).id);

    const sub = await api(`/api/tasks/${parentId}/subtasks`, {
      method: 'POST',
      token: userAToken,
      body: { title: 'Review yesterday PRs' },
    });
    assert.equal(sub.res.status, 201);
    const subId = String((sub.json?.subtask as Record<string, unknown>).id);
    await api(`/api/subtasks/${subId}`, {
      method: 'PATCH',
      token: userAToken,
      body: { is_done: true },
    });

    await api(`/api/tasks/${parentId}`, { method: 'PATCH', token: userAToken, body: { status: 'done' } });
    // Toggle back & done again — dedupe_key must prevent duplicate occurrence
    await api(`/api/tasks/${parentId}`, { method: 'PATCH', token: userAToken, body: { status: 'todo' } });
    await api(`/api/tasks/${parentId}`, { method: 'PATCH', token: userAToken, body: { status: 'done' } });

    const checkDb = new DatabaseSync(dbPath);
    try {
      const children = checkDb
        .prepare('SELECT id, due_date, status, xp_awarded FROM tasks WHERE recurrence_parent_id = ?')
        .all(parentId) as Array<{ id: string; due_date: string; status: string; xp_awarded: number }>;
      assert.equal(children.length, 1, 'Must spawn exactly one next occurrence');
      assert.equal(children[0].due_date, '2026-04-06'); // Next Monday
      assert.equal(children[0].status, 'todo');
      assert.equal(children[0].xp_awarded, 0);

      const childSubs = checkDb
        .prepare('SELECT is_done FROM task_subtasks WHERE task_id = ?')
        .all(children[0].id) as Array<{ is_done: number }>;
      assert.equal(childSubs.length, 1);
      assert.equal(childSubs[0].is_done, 0, 'Cloned subtask must start unchecked');
    } finally {
      checkDb.close();
    }
  });

  it('validates Magic Bytes on upload, stores file_metadata, and blocks SVG/HTML/spoofed files', async () => {
    // 1. Valid minimal PNG header
    const validPng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]);
    const formGood = new FormData();
    formGood.append('file', new Blob([validPng], { type: 'image/png' }), '../../safe shot.png');
    formGood.append('report_id', userAReportId);
    const upGood = await api('/api/uploads', { method: 'POST', token: userAToken, body: formGood });
    assert.equal(upGood.res.status, 201);
    const att = upGood.json?.attachment as Record<string, unknown>;
    userAUploadId = String(att.id);
    assert.equal(att.original_name, 'safe shot.png');
    assert.ok(String(att.sha256_hash || '').length === 64);

    const checkDb = new DatabaseSync(dbPath);
    try {
      const meta = checkDb.prepare('SELECT magic_verified, inline_allowed, detected_magic_type FROM file_metadata WHERE attachment_id = ?').get(userAUploadId) as {
        magic_verified: number;
        inline_allowed: number;
        detected_magic_type: string;
      };
      assert.equal(meta.magic_verified, 1);
      assert.equal(meta.inline_allowed, 1);
      assert.equal(meta.detected_magic_type, 'png');
    } finally {
      checkDb.close();
    }

    // 2. Spoofed PDF containing plain text
    const formSpoof = new FormData();
    formSpoof.append('file', new Blob(['fake pdf bytes'], { type: 'application/pdf' }), 'spoof.pdf');
    const upSpoof = await api('/api/uploads', { method: 'POST', token: userAToken, body: formSpoof });
    assert.equal(upSpoof.res.status, 400);

    // 3. Disallowed SVG
    const formSvg = new FormData();
    formSvg.append('file', new Blob(['<svg></svg>'], { type: 'image/svg+xml' }), 'xss.svg');
    const upSvg = await api('/api/uploads', { method: 'POST', token: userAToken, body: formSvg });
    assert.equal(upSvg.res.status, 400);

    // 4. Disallowed HTML
    const formHtml = new FormData();
    formHtml.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'bad.html');
    const upHtml = await api('/api/uploads', { method: 'POST', token: userAToken, body: formHtml });
    assert.equal(upHtml.res.status, 400);
  });

  it('enforces strict data ownership isolation between User A and User B', async () => {
    const taskListB = await api('/api/tasks', { token: userBToken });
    const idsB = ((taskListB.json?.tasks || []) as Array<{ id: string }>).map((t) => t.id);
    assert.ok(!idsB.includes(userATaskId), 'User B must not see User A tasks');

    const patchTaskB = await api(`/api/tasks/${userATaskId}`, {
      method: 'PATCH',
      token: userBToken,
      body: { title: 'Hijacked' },
    });
    assert.equal(patchTaskB.res.status, 404);

    const delProjectB = await api(`/api/projects/${userAProjectId}`, {
      method: 'DELETE',
      token: userBToken,
    });
    assert.equal(delProjectB.res.status, 404);

    const dlUploadB = await api(`/api/uploads/${userAUploadId}/download`, { token: userBToken });
    assert.equal(dlUploadB.res.status, 404);

    const delReportB = await api(`/api/reports/${userAReportId}`, {
      method: 'DELETE',
      token: userBToken,
    });
    assert.equal(delReportB.res.status, 404);
  });

  it('returns 200 on inline download for safe PNG with nosniff', async () => {
    const dl = await fetch(`${baseUrl}/api/uploads/${userAUploadId}/download?inline=1`, {
      headers: { Authorization: `Bearer ${userAToken}` },
    });
    assert.equal(dl.status, 200);
    assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
    assert.match(dl.headers.get('content-disposition') || '', /^inline;/i);
  });

  it('denies task XP when focus session is below threshold and grants XP when meeting threshold', async () => {
    const shortTask = await api('/api/tasks', {
      method: 'POST',
      token: userAToken,
      body: { title: 'Short focus denied', estimated_minutes: 30 },
    });
    const shortId = String((shortTask.json?.task as Record<string, unknown>).id);
    const qualTask = await api('/api/tasks', {
      method: 'POST',
      token: userAToken,
      body: { title: 'Qualified focus granted', estimated_minutes: 30 },
    });
    const qualId = String((qualTask.json?.task as Record<string, unknown>).id);

    const checkDb = new DatabaseSync(dbPath);
    try {
      // 120s < required 300s (5 min)
      checkDb
        .prepare(
          "INSERT INTO time_entries (id, user_id, task_id, mode, started_at, ended_at, duration_seconds, target_seconds, is_active, status) VALUES (?, ?, ?, 'deep_work', datetime('now'), datetime('now'), 120, 1800, 0, 'completed')",
        )
        .run('te-short-xp-test', userAId, shortId);
      // 300s >= required 300s (5 min)
      checkDb
        .prepare(
          "INSERT INTO time_entries (id, user_id, task_id, mode, started_at, ended_at, duration_seconds, target_seconds, is_active, status) VALUES (?, ?, ?, 'deep_work', datetime('now'), datetime('now'), 300, 1800, 0, 'completed')",
        )
        .run('te-qual-xp-test', userAId, qualId);
    } finally {
      checkDb.close();
    }

    const denyDone = await api(`/api/tasks/${shortId}`, {
      method: 'PATCH',
      token: userAToken,
      body: { status: 'done' },
    });
    assert.equal(denyDone.json?.awardedXp, 0);
    assert.equal(denyDone.json?.xpBlockedReason, NO_XP_REASON);

    const allowDone = await api(`/api/tasks/${qualId}`, {
      method: 'PATCH',
      token: userAToken,
      body: { status: 'done' },
    });
    assert.ok(Number(allowDone.json?.awardedXp || 0) > 0);
  });

  it('queues a snoozed notification job via POST /api/v1/notifications/snooze', async () => {
    const res = await api('/api/v1/notifications/snooze', {
      method: 'POST',
      token: userAToken,
      body: { title: 'Focus Sprint', taskId: userATaskId, minutes: 10 },
    });
    assert.equal(res.res.status, 200);
    assert.equal(res.json?.ok, true);
  });
});

// =========================================================
// 3. DEDICATED RATE LIMITING TEST (HTTP 429)
// =========================================================
describe('Global /api Rate Limiting', () => {
  let tmpDir = '';
  let baseUrl = '';
  let proc: ChildProcess;

  before(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'devflow-rl-'));
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    proc = startAppServer({
      PORT: String(port),
      DATABASE_PATH: path.join(tmpDir, 'rl.db'),
      UPLOAD_DIR: path.join(tmpDir, 'uploads'),
      API_RATE_LIMIT_MAX: '4',
    });
    await waitForServer(baseUrl);
  });

  after(async () => {
    if (proc && !proc.killed) {
      proc.kill('SIGTERM');
      await new Promise((resolve) => proc.once('close', resolve));
    }
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('returns HTTP 429 once API_RATE_LIMIT_MAX requests per minute are exceeded', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await fetch(`${baseUrl}/api/v1/health`);
      statuses.push(res.status);
    }
    assert.ok(statuses.includes(429), `Expected 429 in statuses: ${JSON.stringify(statuses)}`);
  });
});
