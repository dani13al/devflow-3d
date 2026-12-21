import { useMemo, useState } from 'react';
import { useI18n } from '../context/I18nContext';

interface HeatmapDatum {
  date: string;
  minutes: number;
  sessions?: number;
  completed?: number;
}

function levelClass(minutes: number): string {
  if (minutes <= 0) return 'bg-white/[0.045]';
  if (minutes < 35) return 'bg-indigo-500/35';
  if (minutes < 75) return 'bg-indigo-400/60';
  if (minutes < 130) return 'bg-blue-400/80';
  return 'bg-cyan-300';
}

export function HeatmapGrid({
  data,
  compact = false,
}: {
  data: HeatmapDatum[];
  compact?: boolean;
}) {
  const { t, formatDate, formatNumber } = useI18n();
  const [hovered, setHovered] = useState<HeatmapDatum | null>(null);

  const columns = useMemo(() => {
    const weeks: HeatmapDatum[][] = [];
    for (let i = 0; i < data.length; i += 7) {
      weeks.push(data.slice(i, i + 7));
    }
    return weeks;
  }, [data]);

  const cellSize = compact ? 'h-3 w-3 rounded-[3px]' : 'h-3.5 w-3.5 rounded-[4px]';

  return (
    <div className="space-y-3">
      <div className="overflow-x-auto pb-1">
        <div className="inline-flex gap-1.5" role="grid" aria-label={t('heatmap.ariaLabel')}>
          {columns.map((week, wIdx) => (
            <div key={wIdx} className="flex flex-col gap-1.5">
              {week.map((day) => {
                const label = t('heatmap.hoverDetail', {
                  date: formatDate(day.date),
                  minutes: formatNumber(day.minutes),
                });
                return (
                  <button
                    key={day.date}
                    type="button"
                    onMouseEnter={() => setHovered(day)}
                    onMouseLeave={() => setHovered(null)}
                    onFocus={() => setHovered(day)}
                    onBlur={() => setHovered(null)}
                    aria-label={label}
                    className={`${cellSize} ${levelClass(day.minutes)} transition-transform duration-150 hover:scale-125 focus-ring`}
                  />
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
        <span className="tabular-nums min-h-[1rem]">
          {hovered
            ? `${t('heatmap.hoverDetail', {
                date: formatDate(hovered.date),
                minutes: formatNumber(hovered.minutes),
              })}${
                hovered.completed !== undefined
                  ? t('heatmap.hoverCompleted', { completed: formatNumber(hovered.completed) })
                  : ''
              }`
            : t('heatmap.hoverHint')}
        </span>
        <div className="flex items-center gap-1.5">
          <span>{t('heatmap.less')}</span>
          <span className="h-2.5 w-2.5 rounded-[2px] bg-white/[0.045]" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-indigo-500/35" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-indigo-400/60" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-blue-400/80" />
          <span className="h-2.5 w-2.5 rounded-[2px] bg-cyan-300" />
          <span>{t('heatmap.more')}</span>
        </div>
      </div>
    </div>
  );
}
