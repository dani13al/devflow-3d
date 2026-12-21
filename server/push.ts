import * as webpush from 'web-push';
import { db } from './db.ts';

export interface PushPayload {
  title: string;
  body: string;
  category?: string;
  taskId?: string | null;
  url?: string;
}

export function isPushConfigured(): boolean {
  return Boolean(process.env.VAPID_PUBLIC_KEY?.trim() && process.env.VAPID_PRIVATE_KEY?.trim());
}

function configureVapid() {
  const publicKey = process.env.VAPID_PUBLIC_KEY?.trim();
  const privateKey = process.env.VAPID_PRIVATE_KEY?.trim();
  const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:admin@devflow.local';
  if (!publicKey || !privateKey) return false;
  webpush.setVapidDetails(subject, publicKey, privateKey);
  return true;
}

export interface PushSendResult {
  configured: boolean;
  sent: number;
  removed: number;
  failed: number;
  errors: string[];
}

/**
 * Sends a real Web Push message to all subscriptions belonging to a user.
 * Automatically deletes subscriptions returning HTTP 404 or 410 (Gone/Expired).
 */
export async function sendWebPushToUser(userId: string, payload: PushPayload): Promise<PushSendResult> {
  if (!configureVapid()) {
    return { configured: false, sent: 0, removed: 0, failed: 0, errors: [] };
  }

  const subs = db
    .prepare('SELECT id, endpoint, keys_json FROM push_subscriptions WHERE user_id = ?')
    .all(userId) as Array<{ id: string; endpoint: string; keys_json: string }>;

  let sent = 0;
  let removed = 0;
  let failed = 0;
  const errors: string[] = [];

  const bodyStr = JSON.stringify({
    title: payload.title,
    body: payload.body,
    category: payload.category || 'reminder',
    taskId: payload.taskId || null,
    url: payload.url || (payload.taskId ? `/focus?taskId=${encodeURIComponent(payload.taskId)}` : '/'),
  });

  for (const sub of subs) {
    try {
      const keys = JSON.parse(sub.keys_json || '{}') as { p256dh?: string; auth?: string };
      if (!keys.p256dh || !keys.auth) {
        db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
        removed += 1;
        continue;
      }
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: { p256dh: keys.p256dh, auth: keys.auth },
        },
        bodyStr,
        { TTL: 3600 },
      );
      sent += 1;
    } catch (err) {
      const statusCode = (err as { statusCode?: number })?.statusCode;
      if (statusCode === 404 || statusCode === 410) {
        db.prepare('DELETE FROM push_subscriptions WHERE id = ?').run(sub.id);
        removed += 1;
      } else {
        failed += 1;
        errors.push(err instanceof Error ? err.message : 'Push delivery failed');
      }
    }
  }

  return { configured: true, sent, removed, failed, errors };
}
