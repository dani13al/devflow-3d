import { useEffect, useState } from 'react';
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
} from 'recharts';
import { Download, FileJson, Printer } from 'lucide-react';
import { apiFetch, getAuthToken } from '../lib/api';
import { HeatmapGrid } from '../components/HeatmapGrid';
import { useI18n } from '../context/I18nContext';
import type { PeriodReport } from '../types';

interface AnalyticsData {
  summary: {
    totalHours: number;
    totalSessions: number;
    avgSessionMinutes: number;
    activeDays180: number;
  };
  heatmap: Array<{ date: string; minutes: number; sessions: number; completed: number }>;
  last30: Array<{ date: string; minutes: number; completed: number }>;
  projectBreakdown: Array<{ name: string; color: string; minutes: number; hours: number }>;
  priorityBreakdown: Array<{ priority: string; total: number; done: number }>;
  modeBreakdown: Array<{ mode: string; sessions: number; minutes: number }>;
}

const MODE_COLORS = ['#7C5CFF', '#3B82F6', '#22D3EE', '#A78BFA'];

export function AnalyticsPage() {
  const { t, formatDate, formatDateShort, formatDigits, isRtl } = useI18n();
  const [data, setData] = useState<AnalyticsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [periodRange, setPeriodRange] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('weekly');
  const [period, setPeriod] = useState<PeriodReport | null>(null);
  const [heatmapDays, setHeatmapDays] = useState<30 | 90 | 180>(180);

  useEffect(() => {
    void apiFetch<AnalyticsData>('/api/analytics')
      .then(setData)
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    void apiFetch<PeriodReport>(`/api/reports/period?range=${periodRange}`).then(setPeriod);
  }, [periodRange]);

  const handleExportCsv = async () => {
    const token = getAuthToken();
    const res = await fetch('/api/analytics/export', {
      credentials: 'include',
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
    if (!res.ok) return;
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'devflow-focus-history.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportJson = () => {
    if (!data) return;
    const payload = {
      exportedAt: new Date().toISOString(),
      period,
      ...data,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'devflow-analytics.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (loading || !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-24 rounded-2xl bg-white/[0.04]" />
          ))}
        </div>
        <div className="h-64 rounded-2xl bg-white/[0.04]" />
      </div>
    );
  }

  const last30Chart = data.last30.map((item) => ({
    ...item,
    shortDate: formatDateShort(item.date),
  }));

  const modeChart = data.modeBreakdown.map((m) => ({
    ...m,
    label: t(`modes.${m.mode}`),
  }));

  const arrowSep = isRtl ? '←' : '→';

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">{t('analytics.title')}</h1>
          <p className="text-sm text-slate-400">{t('analytics.subtitle')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 no-print">
          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="focus-ring inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08] whitespace-nowrap"
          >
            <Download className="h-4 w-4" />
            <span>{t('analytics.exportCsv')}</span>
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="focus-ring inline-flex items-center gap-2 rounded-xl border border-white/[0.12] bg-white/[0.04] px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-white/[0.08] whitespace-nowrap"
          >
            <FileJson className="h-4 w-4" />
            <span>{t('analytics.exportJson')}</span>
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="focus-ring inline-flex items-center gap-2 rounded-xl border border-cyan-400/30 bg-cyan-400/10 px-3.5 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-400/20 whitespace-nowrap"
          >
            <Printer className="h-4 w-4" />
            <span>{t('analytics.printPdf')}</span>
          </button>
        </div>
      </div>

      {/* Period Summary (Daily / Weekly / Monthly / Yearly) */}
      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">{t('analytics.periodTitle')}</h2>
            <p className="text-xs text-slate-400">
              {period
                ? `${formatDate(period.startDate)} ${arrowSep} ${formatDate(period.endDate)}`
                : t('analytics.loadingPeriod')}
            </p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08] no-print">
            {(['daily', 'weekly', 'monthly', 'yearly'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => setPeriodRange(r)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                  periodRange === r ? 'bg-white/[0.14] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t(`timeframes.${r}`)}
              </button>
            ))}
          </div>
        </div>
        {period && (
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3.5">
              <p className="text-[11px] text-slate-400">{t('analytics.focusTime')}</p>
              <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-cyan-300">
                {formatDigits(period.focusHours)}
                {t('common.hourUnit')}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3.5">
              <p className="text-[11px] text-slate-400">{t('analytics.sessions')}</p>
              <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-white">
                {formatDigits(period.sessions)}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3.5">
              <p className="text-[11px] text-slate-400">{t('analytics.tasksDone')}</p>
              <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-white">
                {formatDigits(period.tasksCompleted)}/{formatDigits(period.tasksTotal)}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3.5">
              <p className="text-[11px] text-slate-400">{t('analytics.plannedVsActual')}</p>
              <p className="mt-1 font-mono tabular-nums text-sm font-semibold text-slate-200">
                {formatDigits(period.plannedMinutes)}
                {t('common.minUnit')} / {formatDigits(period.actualMinutes)}
                {t('common.minUnit')}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3.5">
              <p className="text-[11px] text-slate-400">{t('analytics.xpEarned')}</p>
              <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-violet-300">
                +{formatDigits(period.xpEarned)}
              </p>
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/[0.06] p-3.5">
              <p className="text-[11px] text-slate-400">{t('analytics.goalsAchieved')}</p>
              <p className="mt-1 font-mono tabular-nums text-lg font-semibold text-emerald-300">
                {formatDigits(period.goalsCompleted)}
              </p>
            </div>
          </div>
        )}
      </section>

      {/* KPIs */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel rounded-2xl p-5 space-y-1">
          <p className="text-xs text-slate-400">{t('analytics.totalFocusHours')}</p>
          <p className="font-mono tabular-nums text-3xl font-semibold text-white">
            {formatDigits(data.summary.totalHours)}
            {t('common.hourUnit')}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-5 space-y-1">
          <p className="text-xs text-slate-400">{t('analytics.completedSessions')}</p>
          <p className="font-mono tabular-nums text-3xl font-semibold text-white">
            {formatDigits(data.summary.totalSessions)}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-5 space-y-1">
          <p className="text-xs text-slate-400">{t('analytics.avgSession')}</p>
          <p className="font-mono tabular-nums text-3xl font-semibold text-cyan-300">
            {formatDigits(data.summary.avgSessionMinutes)}
            {t('common.minUnit')}
          </p>
        </div>
        <div className="glass-panel rounded-2xl p-5 space-y-1">
          <p className="text-xs text-slate-400">{t('analytics.activeDays180')}</p>
          <p className="font-mono tabular-nums text-3xl font-semibold text-white">
            {formatDigits(data.summary.activeDays180)}
          </p>
        </div>
      </section>

      {/* Productivity Heatmap with Range Filter */}
      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white">
              {t('analytics.heatmapHeading', { days: heatmapDays })}
            </h2>
            <p className="text-xs text-slate-400">{t('analytics.heatmapSubtitle')}</p>
          </div>
          <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-white/[0.04] border border-white/[0.08] no-print">
            {([30, 90, 180] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => setHeatmapDays(days)}
                className={`px-3 py-1 text-xs font-mono font-medium rounded-lg transition-colors ${
                  heatmapDays === days ? 'bg-white/[0.14] text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                {t('analytics.daysShort', { days })}
              </button>
            ))}
          </div>
        </div>
        <HeatmapGrid data={data.heatmap.slice(-heatmapDays)} />
      </section>

      {/* 30-day Focus Trend */}
      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-semibold text-white">{t('analytics.trend30')}</h2>
        <div className="h-64 w-full" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={last30Chart} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
              <defs>
                <linearGradient id="trendGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#7C5CFF" stopOpacity={0.4} />
                  <stop offset="95%" stopColor="#22D3EE" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="rgba(255,255,255,0.06)" vertical={false} />
              <XAxis dataKey="shortDate" stroke="#64748b" fontSize={11} tickLine={false} axisLine={false} />
              <YAxis
                stroke="#64748b"
                fontSize={11}
                tickLine={false}
                axisLine={false}
                tickFormatter={(v) => formatDigits(v)}
              />
              <Tooltip
                contentStyle={{
                  backgroundColor: '#0b1224',
                  border: '1px solid rgba(255,255,255,0.12)',
                  borderRadius: 10,
                  fontSize: 12,
                  color: '#f1f5f9',
                  direction: isRtl ? 'rtl' : 'ltr',
                }}
                labelFormatter={(_, payload) => {
                  const rawDate = payload?.[0]?.payload?.date as string | undefined;
                  return rawDate ? formatDate(rawDate) : '';
                }}
                formatter={(v: unknown) => [
                  `${formatDigits(String(v))} ${t('common.minWord')}`,
                  t('analytics.focusTime'),
                ]}
              />
              <Area type="monotone" dataKey="minutes" stroke="#8B5CF6" strokeWidth={2.2} fill="url(#trendGrad)" />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </section>

      {/* Project & Mode Breakdowns */}
      <div className="grid lg:grid-cols-12 gap-6">
        <section className="lg:col-span-7 glass-panel rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-white">{t('analytics.hoursByProject')}</h2>
          <div className="h-64 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.projectBreakdown} layout="vertical" margin={{ top: 4, right: 16, left: 20, bottom: 0 }}>
                <CartesianGrid stroke="rgba(255,255,255,0.05)" horizontal={false} />
                <XAxis
                  type="number"
                  stroke="#64748b"
                  fontSize={11}
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v) => formatDigits(v)}
                />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={130}
                  stroke="#94a3b8"
                  fontSize={12}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b1224',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 10,
                    fontSize: 12,
                    color: '#f1f5f9',
                    direction: isRtl ? 'rtl' : 'ltr',
                  }}
                  formatter={(v: unknown) => [
                    `${formatDigits(String(v))} ${t('common.hoursWord')}`,
                    t('analytics.loggedTooltip'),
                  ]}
                />
                <Bar dataKey="hours" radius={[0, 6, 6, 0]}>
                  {data.projectBreakdown.map((entry, idx) => (
                    <Cell key={idx} fill={entry.color || '#7C5CFF'} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>

        <section className="lg:col-span-5 glass-panel rounded-2xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-white">{t('analytics.sessionModes')}</h2>
          <div className="h-52 w-full" dir="ltr">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={modeChart}
                  dataKey="minutes"
                  nameKey="label"
                  innerRadius={52}
                  outerRadius={80}
                  paddingAngle={3}
                >
                  {modeChart.map((_, idx) => (
                    <Cell key={idx} fill={MODE_COLORS[idx % MODE_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0b1224',
                    border: '1px solid rgba(255,255,255,0.12)',
                    borderRadius: 10,
                    fontSize: 12,
                    color: '#f1f5f9',
                    direction: isRtl ? 'rtl' : 'ltr',
                  }}
                  formatter={(v: unknown) => [
                    `${formatDigits(String(v))} ${t('common.minWord')}`,
                    t('analytics.focusTime'),
                  ]}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-2 justify-center text-xs text-slate-300">
            {modeChart.map((m, idx) => (
              <span key={m.mode} className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm" style={{ backgroundColor: MODE_COLORS[idx % MODE_COLORS.length] }} />
                {m.label} ({formatDigits(m.sessions)})
              </span>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
