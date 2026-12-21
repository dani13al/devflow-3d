import { apiFetch } from './api';
import type { DashboardPayload, Task } from '../types';

const TODAY_CACHE_KEY = 'devflow_cache_today_v1';
const TASKS_CACHE_KEY = 'devflow_cache_tasks_v1';
const QUEUE_KEY = 'devflow_offline_task_queue_v1';

export interface OfflineTaskDraft {
  localId: string;
  createdAt: string;
  payload: {
    title: string;
    description?: string;
    project_id?: string | null;
    category_id?: string | null;
    priority: 'low' | 'medium' | 'high' | 'urgent';
    status: 'todo' | 'in_progress' | 'review' | 'done';
    estimated_minutes: number;
    due_date: string;
    scheduled_start?: string | null;
    scheduled_end?: string | null;
    recurrence?: 'none' | 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';
  };
}

export function cacheTodaySnapshot(data: DashboardPayload): void {
  try {
    localStorage.setItem(TODAY_CACHE_KEY, JSON.stringify({ savedAt: new Date().toISOString(), data }));
  } catch {
    // ignore quota errors
  }
}

export function getCachedTodaySnapshot(): DashboardPayload | null {
  try {
    const raw = localStorage.getItem(TODAY_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: DashboardPayload };
    return parsed?.data ?? null;
  } catch {
    return null;
  }
}

export function cacheTasksSnapshot(tasks: Task[]): void {
  try {
    localStorage.setItem(TASKS_CACHE_KEY, JSON.stringify({ savedAt: new Date().toISOString(), tasks }));
  } catch {
    // ignore quota errors
  }
}

export function getCachedTasksSnapshot(): Task[] {
  try {
    const raw = localStorage.getItem(TASKS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as { tasks?: Task[] };
    return Array.isArray(parsed?.tasks) ? parsed.tasks : [];
  } catch {
    return [];
  }
}

export function getOfflineQueue(): OfflineTaskDraft[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineTaskDraft[]) : [];
  } catch {
    return [];
  }
}

function saveOfflineQueue(items: OfflineTaskDraft[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items));
    window.dispatchEvent(new CustomEvent('devflow:offline-queue-changed', { detail: { count: items.length } }));
  } catch {
    // ignore quota errors
  }
}

export function enqueueOfflineTask(payload: OfflineTaskDraft['payload']): OfflineTaskDraft {
  const item: OfflineTaskDraft = {
    localId: `offline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    createdAt: new Date().toISOString(),
    payload,
  };
  const queue = getOfflineQueue();
  queue.push(item);
  saveOfflineQueue(queue);
  return item;
}

export function removeOfflineTask(localId: string): void {
  const next = getOfflineQueue().filter((item) => item.localId !== localId);
  saveOfflineQueue(next);
}

let syncing = false;

export async function syncOfflineTasks(): Promise<{ synced: number; remaining: number }> {
  if (syncing || (typeof navigator !== 'undefined' && !navigator.onLine)) {
    return { synced: 0, remaining: getOfflineQueue().length };
  }
  const queue = getOfflineQueue();
  if (queue.length === 0) return { synced: 0, remaining: 0 };

  syncing = true;
  let synced = 0;
  const remaining: OfflineTaskDraft[] = [];

  try {
    for (const item of queue) {
      try {
        await apiFetch('/api/tasks', {
          method: 'POST',
          body: JSON.stringify(item.payload),
        });
        synced += 1;
      } catch (err) {
        // Keep network/5xx failures in queue; drop 4xx validation errors so queue doesn't jam
        const status = (err as { status?: number })?.status;
        if (!status || status >= 500) {
          remaining.push(item);
        }
      }
    }
    saveOfflineQueue(remaining);
    if (synced > 0) {
      window.dispatchEvent(new CustomEvent('devflow:offline-synced', { detail: { synced, remaining: remaining.length } }));
      window.dispatchEvent(new CustomEvent('devflow:tasks-changed'));
    }
    return { synced, remaining: remaining.length };
  } finally {
    syncing = false;
  }
}

export function isOfflineTaskError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (err instanceof TypeError) return true; // fetch network error
  const msg = err instanceof Error ? err.message.toLowerCase() : '';
  return msg.includes('failed to fetch') || msg.includes('networkerror');
}
