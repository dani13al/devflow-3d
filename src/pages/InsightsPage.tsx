import { useCallback, useEffect, useState } from 'react';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { ArrowDown, ArrowUp, Calendar, Clock, Flame, Sparkles, TrendingUp, Minus } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useI18n } from '../context/I18nContext';
import { HeatmapGrid } from '../components/HeatmapGrid';
import { ProgressRing } from '../components/ProgressRing';

interface InsightsPayload {
  hasEnoughData: boolean;
  activeDays: number;
  minDaysRequired: number;
  today: {
    tasksTotal: number;
    tasksDone: number;
    completionPct: number;
    focusMinutes: number;
    focusHours: number;
    plannedMinutes: number;
    plannedHours: number;
    targetMinutes: number;
    targetHours: number;
    focusEfficiencyPct: number;
    usingDailyGoalFallback: boolean;
  };
  estimationAccuracy: { ratio: number; samples: number } | null;
  weekComparison: {
    thisWeek: { focusMinutes: number; focusHours: number; tasksDone: number; tasksTotal: number; completionPct: number };
    lastWeek: { focusMinutes: number; focusHours: number; tasksDone: number; tasksTotal: number; completionPct: number };
    delta: { focusPct: number; tasksPct: number; completionDelta: number };
  };
  bestFocusHour: number | null;
  bestFocusHourMinutes: number;
  bestWeekday: number | null;
  worstWeekday: number | null;
  last7Days: Array<{ date: string; focusMinutes: number; tasksDone: number }>;
  heatmap30: Array<{ date: string; minutes: number; sessions: number; completed: number }>;
  streaks: { current: number; best: number };
  weeklyReviewFallback: {
    focusHours: number;
    tasksDone: number;
    completionPct: number;
    focusDeltaPct: number;
    tasksDeltaPct: number;
    streakDays: number;
  };
}

function DeltaBadge({ value, unit = '%' }: { value: number; unit?: string }) {
  const { formatDigits } = useI18n();
  if (value > 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-emerald-300 font-mono tabular-nums">
        <ArrowUp className="h-3.5 w-3.5" />+{formatDigits(value)}
        {unit}
      </span>
    );
  }
  if (value < 0) {
    return (
      <span className="inline-flex items-center gap-0.5 text-xs font-semibold text-rose-300 font-mono tabular-nums">
        <ArrowDown className="h-3.5 w-3.5" />
        {formatDigits(value)}
        {unit}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-0.5 text-xs font-medium text-slate-400 font-mono tabular-nums">
      <Minus className="h-3.5 w-3.5" />
      {formatDigits(0)}
      {unit}
    </span>
  );
}

export function InsightsPage() {
  const { t, lang, formatDate, formatDateShort, formatDigits, formatMinutes, isRtl } = useI18n();
  const [data, setData] = useState<InsightsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [reviewLoading, setReviewLoading] = useState(false);
  const [reviewText, setReviewText] = useState<string | null>(null);
  const [reviewIsFallback, setReviewIsFallback] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<InsightsPayload>('/api/insights');
      setData(res);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleWeeklyReview = async () => {
    if (!data || reviewLoading) return;
    setReviewLoading(true);
    setReviewIsFallback(false);
    try {
      const res = await apiFetch<{ reply: string }>('/api/ai/weekly-review', {
        method: 'POST',
        body: JSON.stringify({ language: lang }),
      });
      setReviewText(res.reply);
    } catch {
      const fb = data.weeklyReviewFallback;
      const lines = [
        t('insights.weeklyReviewLine1', { hours: fb.focusHours, delta: fb.focusDeltaPct }),
        t('insights.weeklyReviewLine2', { tasks: fb.tasksDone, delta: fb.tasksDeltaPct }),
        t('insights.weeklyReviewLine3', { pct: fb.completionPct, streak: fb.streakDays }),
      ];
      setReviewText(lines.join('\n'));
      setReviewIsFallback(true);
    } finally {
      setReviewLoading(false);
    }
  };

  if (loading || !data) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-36 rounded-2xl bg-white/[0.04]" />
        <div className="grid grid-cols-2 gap-3">
          <div className="h-28 rounded-2xl bg-white/[0.04]" />
          <div className="h-28 rounded-2xl bg-white/[0.04]" />
        </div>
        <div className="h-56 rounded-2xl bg-white/[0.04]" />
      </div>
    );
  }

  const barData = data.last7Days.map((d) => ({
    ...d,
    label: formatDateShort(d.date),
  }));

  const formatHour = (h: number) => `${formatDigits(String(h).padStart(2, '0'))}:${formatDigits('00')}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white flex items-center gap-2">
            <TrendingUp className="h-5 w-5 text-cyan-300 shrink-0" />
            <span>{t('insights.title')}</span>
          </h1>
          <p className="text-[14px] text-slate-400 mt-0.5">{t('insights.subtitle')}</p>
        </div>

        <button
          type="button"
          disabled={reviewLoading}
          onClick={() => void handleWeeklyReview()}
          className="focus-ring accent-btn inline-flex items-center justify-center gap-2 rounded-xl px-4 min-h-[44px] text-[14px] font-semibold text-white disabled:opacity-60 self-start sm:self-auto shrink-0 cursor-pointer"
        >
          <Sparkles className="h-4 w-4" />
          <span>{reviewLoading ? t('insights.weeklyReviewLoading') : t('insights.weeklyReviewBtn')}</span>
        </button>
      </div>

      {/* Weekly Review Output */}
      {reviewText && (
        <section className="glass-panel rounded-2xl p-5 border-cyan-400/30 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[15px] font-semibold text-cyan-200">{t('insights.weeklyReviewTitle')}</h2>
            {reviewIsFallback && (
              <span className="text-xs text-slate-400">{t('insights.weeklyReviewFallbackNote')}</span>
            )}
          </div>
          <div className="space-y-1.5 text-[14px] text-slate-200 leading-relaxed whitespace-pre-line">
            {reviewText}
          </div>
        </section>
      )}

      {/* Not Enough Data Notice (never fabricate trend numbers!) */}
      {!data.hasEnoughData && (
        <section className="glass-panel rounded-2xl p-5 border-amber-400/30 bg-amber-500/[0.06] space-y-1.5">
          <h2 className="text-[15px] font-semibold text-amber-200">{t('insights.notEnoughTitle')}</h2>
          <p className="text-[14px] text-slate-200 leading-relaxed">
            {t('insights.notEnoughDesc', {
              min: data.minDaysRequired,
              current: data.activeDays,
            })}
          </p>
        </section>
      )}

      {/* Today Efficiency & Streaks */}
      <div className="grid md:grid-cols-12 gap-4">
        <section className="md:col-span-7 glass-panel rounded-2xl p-5 flex items-center gap-5">
          <ProgressRing
            percent={data.today.focusEfficiencyPct}
            size={92}
            strokeWidth={8}
            label={`${formatDigits(Math.min(999, data.today.focusEfficiencyPct))}%`}
          />
          <div className="min-w-0 flex-1 space-y-1.5">
            <h2 className="text-[15px] font-semibold text-white">{t('insights.todayEfficiency')}</h2>
            <p className="text-[14px] text-slate-200">
              {t('insights.tasksRatio', {
                done: data.today.tasksDone,
                total: data.today.tasksTotal,
              })}{' '}
              ({formatDigits(data.today.completionPct)}%)
            </p>
            <p className="text-[14px] font-mono tabular-nums text-cyan-300">
              {t('insights.focusVsPlan', {
                actual: data.today.focusHours,
                target: data.today.targetHours,
                pct: data.today.focusEfficiencyPct,
              })}
            </p>
            {data.today.usingDailyGoalFallback && (
              <p className="text-xs text-slate-400">{t('insights.usingDailyGoal')}</p>
            )}
          </div>
        </section>

        <section className="md:col-span-5 glass-panel rounded-2xl p-5 grid grid-cols-2 gap-4 items-center">
          <div className="space-y-1">
            <p className="text-xs text-slate-400 flex items-center gap-1">
              <Flame className="h-3.5 w-3.5 text-amber-400" />
              <span>{t('insights.currentStreak')}</span>
            </p>
            <p className="font-mono tabular-nums text-3xl font-bold text-white">
              {formatDigits(data.streaks.current)}
              <span className="text-base font-normal text-slate-400 ms-1">{t('common.dayUnit')}</span>
            </p>
          </div>
          <div className="space-y-1 border-s border-white/[0.08] ps-4">
            <p className="text-xs text-slate-400">{t('insights.bestStreak')}</p>
            <p className="font-mono tabular-nums text-3xl font-bold text-cyan-300">
              {formatDigits(data.streaks.best)}
              <span className="text-base font-normal text-slate-400 ms-1">{t('common.dayUnit')}</span>
            </p>
          </div>
        </section>
      </div>

      {/* Full Trends (only rendered when >= 3 active days so we never show misleading stats) */}
      {data.hasEnoughData && (
        <>
          {/* Week Comparison */}
          <section className="glass-panel rounded-2xl p-5 space-y-4">
            <h2 className="text-[15px] font-semibold text-white">{t('insights.weekComparison')}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] text-slate-400">{t('insights.focusHours')}</span>
                  <DeltaBadge value={data.weekComparison.delta.focusPct} />
                </div>
                <p className="font-mono tabular-nums text-2xl font-bold text-white">
                  {formatDigits(data.weekComparison.thisWeek.focusHours)}
                  {t('common.hourUnit')}
                </p>
                <p className="text-xs text-slate-400">
                  {t('insights.lastWeekValue', {
                    val: `${formatDigits(data.weekComparison.lastWeek.focusHours)}${t('common.hourUnit')}`,
                  })}
                </p>
              </div>

              <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] text-slate-400">{t('insights.tasksCompleted')}</span>
                  <DeltaBadge value={data.weekComparison.delta.tasksPct} />
                </div>
                <p className="font-mono tabular-nums text-2xl font-bold text-white">
                  {formatDigits(data.weekComparison.thisWeek.tasksDone)}
                </p>
                <p className="text-xs text-slate-400">
                  {t('insights.lastWeekValue', {
                    val: formatDigits(data.weekComparison.lastWeek.tasksDone),
                  })}
                </p>
              </div>

              <div className="rounded-xl bg-white/[0.03] border border-white/[0.07] p-4 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[14px] text-slate-400">{t('insights.completionRate')}</span>
                  <DeltaBadge value={data.weekComparison.delta.completionDelta} unit="pt" />
                </div>
                <p className="font-mono tabular-nums text-2xl font-bold text-cyan-300">
                  {formatDigits(data.weekComparison.thisWeek.completionPct)}%
                </p>
                <p className="text-xs text-slate-400">
                  {t('insights.lastWeekValue', {
                    val: `${formatDigits(data.weekComparison.lastWeek.completionPct)}%`,
                  })}
                </p>
              </div>
            </div>
          </section>

          {/* Estimation Accuracy & Peak Focus Patterns */}
          <div className="grid md:grid-cols-12 gap-4">
            <section className="md:col-span-5 glass-panel rounded-2xl p-5 space-y-2">
              <h2 className="text-[15px] font-semibold text-white flex items-center gap-2">
                <Clock className="h-4 w-4 text-violet-400" />
                <span>{t('insights.estimationAccuracy')}</span>
              </h2>
              {data.estimationAccuracy ? (
                <>
                  <p className="font-mono tabular-nums text-3xl font-bold text-white">
                    {formatDigits(data.estimationAccuracy.ratio)}×
                  </p>
                  <p className="text-[14px] text-slate-300 leading-relaxed">
                    {Math.abs(data.estimationAccuracy.ratio - 1) <= 0.15
                      ? t('insights.estimationSpotOn', { ratio: data.estimationAccuracy.ratio })
                      : t('insights.estimationRatio', { ratio: data.estimationAccuracy.ratio })}
                  </p>
                  <p className="text-xs text-slate-400">
                    {t('insights.estimationSamples', { count: data.estimationAccuracy.samples })}
                  </p>
                </>
              ) : (
                <p className="text-[14px] text-slate-400 leading-relaxed">{t('insights.estimationNoData')}</p>
              )}
            </section>

            <section className="md:col-span-7 glass-panel rounded-2xl p-5 space-y-3">
              <h2 className="text-[15px] font-semibold text-white flex items-center gap-2">
                <Calendar className="h-4 w-4 text-cyan-300" />
                <span>{t('insights.bestPatterns')}</span>
              </h2>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3.5">
                  <p className="text-xs text-slate-400">{t('insights.bestHour')}</p>
                  <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-cyan-300" dir="ltr">
                    {data.bestFocusHour !== null ? formatHour(data.bestFocusHour) : '—'}
                  </p>
                </div>
                <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3.5">
                  <p className="text-xs text-slate-400">{t('insights.bestWeekday')}</p>
                  <p className="mt-1 text-lg font-semibold text-emerald-300">
                    {data.bestWeekday !== null ? t(`weekdays.${data.bestWeekday}`) : t('insights.noPatternYet')}
                  </p>
                </div>
                <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3.5">
                  <p className="text-xs text-slate-400">{t('insights.worstWeekday')}</p>
                  <p className="mt-1 text-lg font-semibold text-slate-200">
                    {data.worstWeekday !== null ? t(`weekdays.${data.worstWeekday}`) : '—'}
                  </p>
                </div>
              </div>
            </section>
          </div>

          {/* 7-Day Focus Bar Chart (scrollable horizontally on very narrow phones) */}
          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <h2 className="text-[15px] font-semibold text-white">{t('insights.last7Chart')}</h2>
            <div className="overflow-x-auto pb-1">
              <div className="h-56 min-w-[340px] w-full" dir="ltr">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={barData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="label" stroke="#94a3b8" fontSize={12} tickLine={false} axisLine={false} />
                    <YAxis
                      stroke="#94a3b8"
                      fontSize={12}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v) => formatDigits(v)}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#0b1224',
                        border: '1px solid rgba(255,255,255,0.14)',
                        borderRadius: 10,
                        fontSize: 13,
                        color: '#f1f5f9',
                        direction: isRtl ? 'rtl' : 'ltr',
                      }}
                      labelFormatter={(_, payload) => {
                        const raw = payload?.[0]?.payload?.date as string | undefined;
                        return raw ? formatDate(raw) : '';
                      }}
                      formatter={(v: unknown) => [formatMinutes(Number(v)), t('analytics.focusTime')]}
                    />
                    <Bar dataKey="focusMinutes" fill="#22d3ee" radius={[6, 6, 0, 0]} maxBarSize={42} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>

          {/* 30-Day Activity Heatmap (scrollable horizontally on mobile) */}
          <section className="glass-panel rounded-2xl p-5 space-y-3">
            <h2 className="text-[15px] font-semibold text-white">{t('insights.heatmap30')}</h2>
            <div className="overflow-x-auto">
              <HeatmapGrid data={data.heatmap30} />
            </div>
          </section>
        </>
      )}
    </div>
  );
}
