import { Pause, Play, Timer } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useI18n } from '../context/I18nContext';
import { useTimer } from '../context/TimerContext';

export function MiniTimerBar() {
  const { active, isPaused, elapsedSeconds, remainingSeconds, progressPercent, pauseTimer, resumeTimer } = useTimer();
  const { t, formatDuration } = useI18n();
  const location = useLocation();
  const navigate = useNavigate();

  // Only show when a session is active and user is NOT already on the Focus page
  if (!active || location.pathname.startsWith('/focus')) return null;

  const readout = formatDuration(remainingSeconds !== null ? remainingSeconds : elapsedSeconds);

  return (
    <div
      className="md:hidden fixed inset-x-3 z-30 rounded-2xl border border-cyan-400/35 bg-[#091225]/95 backdrop-blur-xl shadow-2xl overflow-hidden"
      style={{ bottom: 'calc(4.5rem + env(safe-area-inset-bottom, 0px))' }}
    >
      {active.target_seconds > 0 && (
        <div className="h-0.5 w-full bg-white/[0.08]">
          <div
            className="h-full bg-gradient-to-r from-violet-500 to-cyan-400 transition-all duration-500"
            style={{ width: `${progressPercent}%` }}
          />
        </div>
      )}
      <div className="flex items-center gap-2 px-3 py-1.5 min-h-[52px]">
        <button
          type="button"
          onClick={() => navigate('/focus')}
          aria-label={t('miniTimer.openFocus')}
          className="flex-1 min-w-0 flex items-center gap-2.5 text-start min-h-[44px]"
        >
          <span
            className={`h-9 w-9 rounded-xl flex items-center justify-center shrink-0 ${
              isPaused ? 'bg-amber-500/20 text-amber-300' : 'bg-cyan-400/15 text-cyan-300'
            }`}
          >
            <Timer className={`h-4 w-4 ${isPaused ? '' : 'animate-pulse'}`} />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[14px] font-semibold text-white truncate leading-tight">
              {active.task_title || t('miniTimer.active')}
            </span>
            <span className="block text-xs text-slate-400 leading-tight mt-0.5">
              {isPaused ? t('miniTimer.paused') : t(`modes.${active.mode}`)}
            </span>
          </span>
          <span className="font-mono tabular-nums text-[15px] font-semibold text-cyan-300 shrink-0 px-1" dir="ltr">
            {readout}
          </span>
        </button>

        <button
          type="button"
          onClick={() => void (isPaused ? resumeTimer() : pauseTimer())}
          aria-label={isPaused ? t('miniTimer.resume') : t('miniTimer.pause')}
          className={`h-11 w-11 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
            isPaused
              ? 'bg-cyan-400/20 text-cyan-200 hover:bg-cyan-400/30'
              : 'bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
          }`}
        >
          {isPaused ? <Play className="h-5 w-5 rtl-flip" /> : <Pause className="h-5 w-5" />}
        </button>
      </div>
    </div>
  );
}
