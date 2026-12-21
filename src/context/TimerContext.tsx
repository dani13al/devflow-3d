import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../lib/api';
import { focusAudio } from '../lib/audio';
import { useAuth } from './AuthContext';
import type { TimeEntry, User } from '../types';

interface TimerContextValue {
  active: TimeEntry | null;
  isPaused: boolean;
  elapsedSeconds: number;
  remainingSeconds: number | null;
  progressPercent: number;
  startTimer: (opts: {
    task_id?: string | null;
    project_id?: string | null;
    mode?: 'pomodoro' | 'deep_work' | 'custom' | 'stopwatch';
    target_seconds?: number;
    notes?: string;
  }) => Promise<void>;
  pauseTimer: () => Promise<void>;
  resumeTimer: () => Promise<void>;
  logDistraction: () => Promise<void>;
  stopTimer: (notes?: string) => Promise<{ awardedXp: number; entry: TimeEntry | null }>;
  cancelTimer: () => Promise<void>;
  syncActive: () => Promise<void>;
  lastAwardBanner: string | null;
  clearAwardBanner: () => void;
}

const TimerContext = createContext<TimerContextValue | null>(null);

function calcActiveElapsed(entry: TimeEntry): number {
  const raw = Math.max(0, Math.floor((Date.now() - new Date(entry.started_at).getTime()) / 1000));
  const storedPaused = Number(entry.paused_total_seconds || 0);
  const ongoingPaused = entry.paused_at
    ? Math.max(0, Math.floor((Date.now() - new Date(entry.paused_at).getTime()) / 1000))
    : 0;
  return Math.max(0, raw - storedPaused - ongoingPaused);
}

export function TimerProvider({ children }: { children: React.ReactNode }) {
  const { user, updateLocalUser } = useAuth();
  const [active, setActive] = useState<TimeEntry | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [lastAwardBanner, setLastAwardBanner] = useState<string | null>(null);
  const notifiedRef = useRef<string | null>(null);

  const isPaused = Boolean(active?.paused_at);

  const syncActive = useCallback(async () => {
    if (!user) {
      setActive(null);
      setElapsedSeconds(0);
      return;
    }
    try {
      const data = await apiFetch<{ active: TimeEntry | null }>('/api/timer/active');
      setActive(data.active);
      setElapsedSeconds(data.active ? calcActiveElapsed(data.active) : 0);
    } catch {
      // keep current state on transient error
    }
  }, [user]);

  useEffect(() => {
    void syncActive();
  }, [syncActive]);

  useEffect(() => {
    if (!active) return;
    const tick = () => {
      const diff = calcActiveElapsed(active);
      setElapsedSeconds(diff);

      if (
        !active.paused_at &&
        active.target_seconds > 0 &&
        diff >= active.target_seconds &&
        notifiedRef.current !== active.id
      ) {
        notifiedRef.current = active.id;
        if (user?.sound_enabled) {
          focusAudio.playChime();
        }
        if (typeof Notification !== 'undefined' && Notification.permission === 'granted' && user?.notifications_enabled) {
          try {
            new Notification('DevFlow 3D — Focus Block Complete', {
              body: active.task_title ? `Time is up for: ${active.task_title}` : 'Great work! Save your session to claim XP.',
              icon: '/pwa-192x192.png',
            });
          } catch {
            // Ignore in restricted iframe contexts
          }
        }
      }
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [active, user]);

  const startTimer = useCallback(
    async (opts: {
      task_id?: string | null;
      project_id?: string | null;
      mode?: 'pomodoro' | 'deep_work' | 'custom' | 'stopwatch';
      target_seconds?: number;
      notes?: string;
    }) => {
      const data = await apiFetch<{ active: TimeEntry }>('/api/timer/start', {
        method: 'POST',
        body: JSON.stringify(opts),
      });
      notifiedRef.current = null;
      setActive(data.active);
      setElapsedSeconds(0);
    },
    [],
  );

  const pauseTimer = useCallback(async () => {
    if (!active) return;
    const data = await apiFetch<{ active: TimeEntry }>('/api/timer/pause', { method: 'POST' });
    setActive(data.active);
    setElapsedSeconds(calcActiveElapsed(data.active));
  }, [active]);

  const resumeTimer = useCallback(async () => {
    if (!active) return;
    const data = await apiFetch<{ active: TimeEntry }>('/api/timer/resume', { method: 'POST' });
    setActive(data.active);
    setElapsedSeconds(calcActiveElapsed(data.active));
  }, [active]);

  const logDistraction = useCallback(async () => {
    if (!active) return;
    const data = await apiFetch<{ distractions: number }>('/api/timer/distraction', { method: 'POST' });
    setActive((prev) => (prev ? { ...prev, distractions: data.distractions } : prev));
  }, [active]);

  const stopTimer = useCallback(
    async (notes?: string) => {
      if (!active) return { awardedXp: 0, entry: null };
      const data = await apiFetch<{ entry: TimeEntry; awardedXp: number; user?: User }>('/api/timer/stop', {
        method: 'POST',
        body: JSON.stringify({ id: active.id, notes }),
      });
      setActive(null);
      setElapsedSeconds(0);
      if (data.user) {
        updateLocalUser(data.user);
      }
      if (data.awardedXp > 0) {
        setLastAwardBanner(`Session saved · +${data.awardedXp} XP earned`);
      }
      return { awardedXp: data.awardedXp, entry: data.entry };
    },
    [active, updateLocalUser],
  );

  const cancelTimer = useCallback(async () => {
    await apiFetch('/api/timer/cancel', { method: 'POST' });
    setActive(null);
    setElapsedSeconds(0);
  }, []);

  const remainingSeconds =
    active && active.target_seconds > 0 ? Math.max(0, active.target_seconds - elapsedSeconds) : null;
  const progressPercent =
    active && active.target_seconds > 0
      ? Math.min(100, Math.round((elapsedSeconds / active.target_seconds) * 100))
      : 0;

  return (
    <TimerContext.Provider
      value={{
        active,
        isPaused,
        elapsedSeconds,
        remainingSeconds,
        progressPercent,
        startTimer,
        pauseTimer,
        resumeTimer,
        logDistraction,
        stopTimer,
        cancelTimer,
        syncActive,
        lastAwardBanner,
        clearAwardBanner: () => setLastAwardBanner(null),
      }}
    >
      {children}
    </TimerContext.Provider>
  );
}

export function useTimer() {
  const ctx = useContext(TimerContext);
  if (!ctx) throw new Error('useTimer must be used inside TimerProvider');
  return ctx;
}
