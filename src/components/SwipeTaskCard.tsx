import React, { useRef, useState } from 'react';
import { CalendarArrowUp, Check, Play } from 'lucide-react';
import { useI18n } from '../context/I18nContext';
import type { Task } from '../types';

interface SwipeTaskCardProps {
  task: Task;
  onComplete: (task: Task) => void;
  onMoveTomorrow: (task: Task) => void;
  onStart: (task: Task) => void;
}

const SWIPE_THRESHOLD = 76;

export function SwipeTaskCard({ task, onComplete, onMoveTomorrow, onStart }: SwipeTaskCardProps) {
  const { t, formatMinutes, formatDigits } = useI18n();
  const [dx, setDx] = useState(0);
  const [dragging, setDragging] = useState(false);
  const startXRef = useRef(0);
  const startYRef = useRef(0);
  const axisRef = useRef<'x' | 'y' | null>(null);

  const onTouchStart = (e: React.TouchEvent) => {
    const touch = e.touches[0];
    startXRef.current = touch.clientX;
    startYRef.current = touch.clientY;
    axisRef.current = null;
    setDragging(true);
  };

  const onTouchMove = (e: React.TouchEvent) => {
    if (!dragging) return;
    const touch = e.touches[0];
    const diffX = touch.clientX - startXRef.current;
    const diffY = touch.clientY - startYRef.current;

    if (!axisRef.current) {
      if (Math.abs(diffX) > 10 || Math.abs(diffY) > 10) {
        axisRef.current = Math.abs(diffX) > Math.abs(diffY) ? 'x' : 'y';
      }
      return;
    }

    if (axisRef.current !== 'x') return;
    // Clamp horizontal travel visually
    const clamped = Math.max(-130, Math.min(130, diffX));
    setDx(clamped);
  };

  const onTouchEnd = () => {
    if (!dragging) return;
    const finalDx = dx;
    setDragging(false);
    setDx(0);
    axisRef.current = null;

    if (task.status === 'done') return;

    // Physical swipe right = Done, physical swipe left = Move to Tomorrow
    if (finalDx >= SWIPE_THRESHOLD) {
      onComplete(task);
    } else if (finalDx <= -SWIPE_THRESHOLD) {
      onMoveTomorrow(task);
    }
  };

  const priorityColor =
    task.priority === 'urgent'
      ? 'bg-rose-400'
      : task.priority === 'high'
        ? 'bg-amber-400'
        : task.priority === 'medium'
          ? 'bg-cyan-400'
          : 'bg-slate-400';

  const isDone = task.status === 'done';
  const showRightDone = dx > 16;
  const showLeftTomorrow = dx < -16;

  return (
    <div className="relative overflow-hidden rounded-2xl">
      {/* Background reveal layers */}
      <div
        className={`absolute inset-0 flex items-center justify-between px-5 transition-colors ${
          showRightDone
            ? 'bg-emerald-600/85'
            : showLeftTomorrow
              ? 'bg-violet-600/85'
              : 'bg-transparent'
        }`}
        aria-hidden="true"
      >
        <div
          className={`flex items-center gap-1.5 text-sm font-semibold text-white transition-opacity ${
            showRightDone ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <Check className="h-5 w-5" />
          <span>{t('today.swipeDone')}</span>
        </div>
        <div
          className={`flex items-center gap-1.5 text-sm font-semibold text-white transition-opacity ${
            showLeftTomorrow ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span>{t('today.swipeTomorrow')}</span>
          <CalendarArrowUp className="h-5 w-5" />
        </div>
      </div>

      {/* Foreground interactive card */}
      <div
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchEnd}
        style={{
          transform: `translateX(${dx}px)`,
          transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.16, 1, 0.3, 1)',
        }}
        className={`relative glass-panel rounded-2xl px-3.5 py-3 flex items-center gap-3 min-h-[60px] ${
          isDone ? 'opacity-60' : ''
        }`}
      >
        <button
          type="button"
          onClick={() => !isDone && onComplete(task)}
          aria-label={t('tasks.toggleCompletionAria', { title: task.title })}
          className={`h-11 w-11 -ms-1 rounded-xl flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
            isDone ? 'text-emerald-400' : 'text-slate-400 hover:text-emerald-300'
          }`}
        >
          <span
            className={`h-6 w-6 rounded-full border-2 flex items-center justify-center ${
              isDone ? 'border-emerald-400 bg-emerald-400/20' : 'border-slate-500'
            }`}
          >
            {isDone && <Check className="h-3.5 w-3.5 text-emerald-300" />}
          </span>
        </button>

        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-2 min-w-0">
            <span className={`h-2 w-2 rounded-full shrink-0 ${priorityColor}`} />
            <p className={`text-[14px] font-semibold truncate ${isDone ? 'line-through text-slate-400' : 'text-white'}`}>
              {task.title}
            </p>
          </div>
          <p className="text-[13px] text-slate-400 flex items-center gap-1.5 flex-wrap leading-tight">
            {task.project_name && <span className="truncate max-w-[140px]">{task.project_name}</span>}
            {task.project_name && <span aria-hidden="true">·</span>}
            <span className="font-mono tabular-nums">{formatMinutes(task.estimated_minutes)}</span>
            {task.scheduled_start && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums" dir="ltr">
                  {formatDigits(task.scheduled_start.slice(11, 16))}
                </span>
              </>
            )}
          </p>
        </div>

        {!isDone && (
          <button
            type="button"
            onClick={() => onStart(task)}
            aria-label={t('dashboard.startFocusAria', { title: task.title })}
            className="h-11 px-3 rounded-xl bg-cyan-400/15 border border-cyan-400/30 text-cyan-200 hover:bg-cyan-400/25 inline-flex items-center gap-1.5 text-[14px] font-semibold shrink-0 cursor-pointer"
          >
            <Play className="h-4 w-4 rtl-flip" />
            <span>{t('today.startBtn')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
