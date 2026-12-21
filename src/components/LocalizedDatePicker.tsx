import { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, X } from 'lucide-react';
import { useI18n } from '../context/I18nContext';
import {
  PERSIAN_MONTHS,
  PERSIAN_WEEKDAYS_SHORT,
  getJalaliMonthLength,
  getSaturdayFirstDayIndex,
  gregorianToJalali,
  isoToJalali,
  jalaliToGregorian,
  jalaliToIso,
  localizeDigits,
} from '../lib/jalali';

interface LocalizedDatePickerProps {
  value: string;
  onChange: (isoDate: string) => void;
  className?: string;
  placeholder?: string;
  clearable?: boolean;
  disabled?: boolean;
  ariaLabel?: string;
  id?: string;
}

export function LocalizedDatePicker({
  value,
  onChange,
  className = '',
  placeholder,
  clearable = true,
  disabled = false,
  ariaLabel,
  id,
}: LocalizedDatePickerProps) {
  const { calendar, lang, formatDate, t } = useI18n();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);
  const todayJalali = useMemo(() => {
    const now = new Date();
    return gregorianToJalali(now.getFullYear(), now.getMonth() + 1, now.getDate());
  }, []);

  const [viewYear, setViewYear] = useState<number>(() => {
    const parsed = value ? isoToJalali(value) : null;
    return parsed ? parsed[0] : todayJalali[0];
  });
  const [viewMonth, setViewMonth] = useState<number>(() => {
    const parsed = value ? isoToJalali(value) : null;
    return parsed ? parsed[1] : todayJalali[1];
  });

  useEffect(() => {
    if (!open) return;
    const parsed = value ? isoToJalali(value) : null;
    if (parsed) {
      setViewYear(parsed[0]);
      setViewMonth(parsed[1]);
    }
  }, [open, value]);

  useEffect(() => {
    if (!open) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKey);
    };
  }, [open]);

  if (calendar !== 'jalali') {
    return (
      <input
        id={id}
        type="date"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        disabled={disabled}
        aria-label={ariaLabel}
        className={`rounded-xl bg-white/[0.04] border border-white/10 px-3 py-2 text-sm text-white focus-ring ${className}`}
      />
    );
  }

  const monthLen = getJalaliMonthLength(viewYear, viewMonth);
  const [firstGy, firstGm, firstGd] = jalaliToGregorian(viewYear, viewMonth, 1);
  const firstOffset = getSaturdayFirstDayIndex(new Date(Date.UTC(firstGy, firstGm - 1, firstGd)));

  const cells: Array<{ day: number; iso: string } | null> = [];
  for (let i = 0; i < firstOffset; i++) cells.push(null);
  for (let d = 1; d <= monthLen; d++) {
    cells.push({ day: d, iso: jalaliToIso(viewYear, viewMonth, d) });
  }

  const prevMonth = () => {
    if (viewMonth === 1) {
      setViewYear((y) => y - 1);
      setViewMonth(12);
    } else {
      setViewMonth((m) => m - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 12) {
      setViewYear((y) => y + 1);
      setViewMonth(1);
    } else {
      setViewMonth((m) => m + 1);
    }
  };

  return (
    <div ref={rootRef} className={`relative inline-block ${className}`}>
      <button
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel || t('common.selectDate')}
        onClick={() => setOpen((o) => !o)}
        className="w-full min-w-[140px] flex items-center justify-between gap-2 rounded-xl bg-white/[0.04] border border-white/10 px-3 py-2 text-sm text-white hover:border-white/25 transition-colors cursor-pointer focus-ring disabled:opacity-50"
      >
        <span className={value ? 'text-white tabular-nums truncate' : 'text-slate-500 truncate'}>
          {value ? formatDate(value) : placeholder || t('common.selectDate')}
        </span>
        <span className="flex items-center gap-1 shrink-0">
          {clearable && value && (
            <span
              role="button"
              tabIndex={0}
              aria-label={t('common.clear')}
              onClick={(e) => {
                e.stopPropagation();
                onChange('');
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.stopPropagation();
                  onChange('');
                }
              }}
              className="p-0.5 rounded hover:bg-white/10 text-slate-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </span>
          )}
          <CalendarIcon className="h-4 w-4 text-slate-400" />
        </span>
      </button>

      {open && (
        <div className="surface-solid absolute z-50 mt-2 end-0 w-72 rounded-2xl p-3 shadow-2xl border border-white/10">
          <div className="flex items-center justify-between mb-3">
            <button
              type="button"
              onClick={prevMonth}
              aria-label={t('schedule.prevDay')}
              className="h-8 w-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] flex items-center justify-center text-slate-200 cursor-pointer"
            >
              <ChevronLeft className="h-4 w-4 rtl-flip" />
            </button>
            <div className="text-sm font-semibold text-white">
              {PERSIAN_MONTHS[viewMonth - 1]} {localizeDigits(viewYear, lang)}
            </div>
            <button
              type="button"
              onClick={nextMonth}
              aria-label={t('schedule.nextDay')}
              className="h-8 w-8 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] flex items-center justify-center text-slate-200 cursor-pointer"
            >
              <ChevronRight className="h-4 w-4 rtl-flip" />
            </button>
          </div>

          <div className="grid grid-cols-7 gap-1 mb-1.5 text-center">
            {PERSIAN_WEEKDAYS_SHORT.map((wd) => (
              <span key={wd} className="text-[11px] font-medium text-slate-400 py-1">
                {wd}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-7 gap-1">
            {cells.map((cell, idx) => {
              if (!cell) return <span key={`empty-${idx}`} />;
              const isSelected = value && value.slice(0, 10) === cell.iso;
              const isToday = cell.iso === todayIso;
              return (
                <button
                  key={cell.iso}
                  type="button"
                  onClick={() => {
                    onChange(cell.iso);
                    setOpen(false);
                  }}
                  className={`h-8 w-full rounded-lg text-xs tabular-nums transition-colors cursor-pointer ${
                    isSelected
                      ? 'accent-btn text-white font-semibold'
                      : isToday
                        ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-400/40 font-semibold'
                        : 'text-slate-200 hover:bg-white/[0.08]'
                  }`}
                >
                  {localizeDigits(cell.day, lang)}
                </button>
              );
            })}
          </div>

          <div className="mt-3 pt-2 border-t border-white/10 flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => {
                onChange(todayIso);
                setOpen(false);
              }}
              className="text-cyan-300 hover:text-cyan-200 font-medium cursor-pointer"
            >
              {t('common.today')}
            </button>
            {clearable && (
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                {t('common.clear')}
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
