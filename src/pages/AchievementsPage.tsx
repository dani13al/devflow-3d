import React, { useCallback, useEffect, useState } from 'react';
import { Award, CheckCircle2, Flame, Gift, Plus, Shield, Target, Timer, Trash2, Trophy, X, Zap } from 'lucide-react';
import { apiFetch } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { useI18n } from '../context/I18nContext';
import { getAchievementDesc, getAchievementTitle, getCategoryLabel } from '../lib/i18n';
import type { Achievement, LevelInfo, Reward, RewardRedemption, User, XpEvent } from '../types';

interface GamificationPayload {
  user: User;
  levelInfo: LevelInfo;
  achievements: Achievement[];
  xpEvents: XpEvent[];
}

function renderIcon(icon: string, unlocked: boolean) {
  const cls = `h-5 w-5 ${unlocked ? 'text-cyan-300' : 'text-slate-500'}`;
  switch (icon) {
    case 'flame':
    case 'trending':
      return <Flame className={cls} />;
    case 'timer':
    case 'clock':
      return <Timer className={cls} />;
    case 'target':
      return <Target className={cls} />;
    case 'shield':
      return <Shield className={cls} />;
    case 'award':
      return <Award className={cls} />;
    case 'zap':
      return <Zap className={cls} />;
    default:
      return <Trophy className={cls} />;
  }
}

export function AchievementsPage() {
  const { updateLocalUser } = useAuth();
  const { t, lang, formatDate, formatDigits, translateError } = useI18n();
  const [data, setData] = useState<GamificationPayload | null>(null);
  const [rewards, setRewards] = useState<Reward[]>([]);
  const [redemptions, setRedemptions] = useState<RewardRedemption[]>([]);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [rewardTitle, setRewardTitle] = useState('');
  const [rewardDesc, setRewardDesc] = useState('');
  const [rewardCost, setRewardCost] = useState(250);

  const loadAll = useCallback(async () => {
    try {
      const [gData, rData] = await Promise.all([
        apiFetch<GamificationPayload>('/api/gamification'),
        apiFetch<{ rewards: Reward[]; redemptions: RewardRedemption[] }>('/api/rewards'),
      ]);
      setData(gData);
      setRewards(rData.rewards);
      setRedemptions(rData.redemptions);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleCreateReward = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/rewards', {
        method: 'POST',
        body: JSON.stringify({
          title: rewardTitle,
          description: rewardDesc,
          xp_cost: Number(rewardCost) || 100,
        }),
      });
      setRewardTitle('');
      setRewardDesc('');
      setRewardCost(250);
      setNotice(t('achievements.rewardAdded'));
      await loadAll();
    } catch (err) {
      setError(translateError(err) || t('achievements.rewardAddFailed'));
    }
  };

  const handleRedeem = async (reward: Reward) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ ok: boolean; user?: User }>(`/api/rewards/${reward.id}/redeem`, {
        method: 'POST',
      });
      if (res.user) updateLocalUser(res.user);
      setNotice(t('achievements.rewardRedeemed', { title: reward.title, cost: reward.xp_cost }));
      await loadAll();
    } catch (err) {
      setError(translateError(err) || t('achievements.redeemFailed'));
    }
  };

  const handleDeleteReward = async (id: string) => {
    await apiFetch(`/api/rewards/${id}`, { method: 'DELETE' });
    await loadAll();
  };

  if (loading || !data) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-44 rounded-2xl bg-white/[0.04]" />
        <div className="grid md:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-white/[0.04]" />
          ))}
        </div>
      </div>
    );
  }

  const unlockedCount = data.achievements.filter((a) => a.unlocked).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">{t('achievements.title')}</h1>
        <p className="text-sm text-slate-400">{t('achievements.subtitle')}</p>
      </div>

      {/* Level Banner */}
      <section className="glass-panel rounded-2xl p-6 sm:p-8 grid md:grid-cols-12 gap-6 items-center">
        <div className="md:col-span-8 space-y-4">
          <div className="flex flex-wrap items-baseline gap-3">
            <span className="text-4xl font-bold text-white font-mono tabular-nums">
              {t('common.levelLabel', { level: data.levelInfo.level })}
            </span>
            <span className="text-sm text-cyan-300 font-mono tabular-nums">
              {t('achievements.totalXp', { xp: data.user.xp })}
            </span>
          </div>
          <div className="space-y-2 max-w-xl">
            <div className="flex justify-between text-xs text-slate-400">
              <span>{t('achievements.progressTo', { level: data.levelInfo.level + 1 })}</span>
              <span className="font-mono tabular-nums">
                {formatDigits(data.levelInfo.currentLevelXp)} / {formatDigits(data.levelInfo.nextLevelXp)}{' '}
                {t('app.xp')} ({formatDigits(data.levelInfo.progressPercent)}%)
              </span>
            </div>
            <div className="h-2.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-violet-500 via-blue-500 to-cyan-400 transition-all duration-500"
                style={{ width: `${data.levelInfo.progressPercent}%` }}
              />
            </div>
          </div>
        </div>

        <div className="md:col-span-4 grid grid-cols-2 gap-4 md:border-s md:border-white/[0.07] md:ps-6">
          <div>
            <p className="text-xs text-slate-400">{t('achievements.currentStreak')}</p>
            <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-white">
              {formatDigits(data.user.streak_days)}
              {t('common.dayUnit')}
            </p>
          </div>
          <div>
            <p className="text-xs text-slate-400">{t('achievements.unlocked')}</p>
            <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-cyan-300">
              {formatDigits(unlockedCount)}/{formatDigits(data.achievements.length)}
            </p>
          </div>
        </div>
      </section>

      {/* Achievement Grid */}
      <section className="space-y-4">
        <h2 className="text-base font-semibold text-white">{t('achievements.heading')}</h2>
        <div className="grid sm:grid-cols-2 xl:grid-cols-3 gap-4">
          {data.achievements.map((a) => {
            const pct = Math.min(100, Math.round((a.current / Math.max(1, a.threshold)) * 100));
            const title = getAchievementTitle(a.code, a.title, lang);
            const description = getAchievementDesc(a.code, a.description, lang);
            return (
              <div
                key={a.code}
                className={`glass-panel rounded-2xl p-5 space-y-3 ${a.unlocked ? 'border-cyan-400/25' : 'opacity-80'}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3">
                    <div
                      className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${
                        a.unlocked ? 'bg-cyan-400/15' : 'bg-white/[0.05]'
                      }`}
                    >
                      {renderIcon(a.icon, a.unlocked)}
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-white">{title}</h3>
                      <p className="text-xs text-slate-400">
                        {getCategoryLabel(a.category, lang)} · {t('common.xpBadge', { amount: a.xp_bonus })}
                      </p>
                    </div>
                  </div>
                  {a.unlocked && <CheckCircle2 className="h-4 w-4 text-cyan-300 shrink-0" />}
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{description}</p>
                <div className="space-y-1">
                  <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
                    <span>
                      {formatDigits(Math.min(a.current, a.threshold))} / {formatDigits(a.threshold)}
                    </span>
                    <span>{formatDigits(pct)}%</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-violet-500 to-cyan-400"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Personal Rewards Store */}
      <section className="glass-panel rounded-2xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <Gift className="h-4 w-4 text-violet-400" />
              <span>{t('achievements.rewardsStore')}</span>
            </h2>
            <p className="text-xs text-slate-400">{t('achievements.rewardsSubtitle')}</p>
          </div>
          <span className="font-mono tabular-nums text-xs font-semibold text-cyan-300">
            {t('achievements.balance', { xp: data.user.xp })}
          </span>
        </div>

        {notice && (
          <div className="flex items-center justify-between rounded-xl border border-cyan-400/25 bg-cyan-400/10 px-4 py-2 text-xs text-cyan-200">
            <span>{notice}</span>
            <button type="button" onClick={() => setNotice(null)} aria-label={t('common.dismiss')}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs text-rose-200">
            {error}
          </div>
        )}

        <form onSubmit={handleCreateReward} className="grid sm:grid-cols-12 gap-2.5">
          <input
            type="text"
            required
            value={rewardTitle}
            onChange={(e) => setRewardTitle(e.target.value)}
            placeholder={t('achievements.rewardTitlePlaceholder')}
            className="sm:col-span-5 rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-xs text-white"
          />
          <input
            type="text"
            value={rewardDesc}
            onChange={(e) => setRewardDesc(e.target.value)}
            placeholder={t('achievements.rewardDescPlaceholder')}
            className="sm:col-span-3 rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-xs text-white"
          />
          <input
            type="number"
            min={25}
            max={50000}
            required
            value={rewardCost}
            onChange={(e) => setRewardCost(Number(e.target.value))}
            aria-label={t('achievements.xpCostAria')}
            className="sm:col-span-2 rounded-xl bg-white/[0.04] border border-white/[0.1] px-3 py-2 text-xs font-mono text-white"
          />
          <button
            type="submit"
            className="sm:col-span-2 accent-btn inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{t('common.add')}</span>
          </button>
        </form>

        {rewards.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">{t('achievements.noRewards')}</p>
        ) : (
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {rewards.map((r) => {
              const canAfford = data.user.xp >= r.xp_cost;
              return (
                <div
                  key={r.id}
                  className={`rounded-xl border p-4 space-y-3 ${
                    r.is_redeemed ? 'border-emerald-400/20 bg-emerald-400/[0.04]' : 'border-white/[0.08] bg-white/[0.03]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-semibold text-white truncate">{r.title}</h3>
                      {r.description && <p className="text-xs text-slate-400 mt-0.5">{r.description}</p>}
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteReward(r.id)}
                      aria-label={`${t('common.delete')} ${r.title}`}
                      className="p-1 text-slate-500 hover:text-rose-300 shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-mono tabular-nums text-xs font-semibold text-violet-300">
                      {t('common.xpTotal', { amount: r.xp_cost })}
                    </span>
                    {r.is_redeemed ? (
                      <span className="text-xs text-emerald-300 font-medium">{t('achievements.redeemed')}</span>
                    ) : (
                      <button
                        type="button"
                        disabled={!canAfford}
                        onClick={() => void handleRedeem(r)}
                        className="rounded-lg bg-violet-500/20 border border-violet-400/30 px-3 py-1 text-xs font-medium text-violet-200 hover:bg-violet-500/30 disabled:opacity-45"
                      >
                        {t('achievements.redeem')}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {redemptions.length > 0 && (
          <div className="pt-3 border-t border-white/[0.06] space-y-2">
            <h3 className="text-xs font-semibold text-slate-300">{t('achievements.redemptionHistory')}</h3>
            <div className="divide-y divide-white/[0.05]">
              {redemptions.map((rd) => (
                <div key={rd.id} className="py-2 flex items-center justify-between gap-3 text-xs">
                  <span className="text-slate-200 truncate">{rd.title}</span>
                  <span className="font-mono tabular-nums text-slate-400 shrink-0">
                    -{formatDigits(rd.xp_spent)} {t('app.xp')} · {formatDate(rd.redeemed_at.slice(0, 10))}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}
      </section>

      {/* XP Ledger */}
      <section className="glass-panel rounded-2xl p-6 space-y-4">
        <h2 className="text-base font-semibold text-white">{t('achievements.xpLedger')}</h2>
        {data.xpEvents.length === 0 ? (
          <p className="py-6 text-sm text-slate-400">{t('achievements.emptyLedger')}</p>
        ) : (
          <div className="divide-y divide-white/[0.06]">
            {data.xpEvents.map((ev) => (
              <div key={ev.id} className="py-3 flex items-center justify-between gap-4 text-sm">
                <div className="min-w-0">
                  <p className="text-slate-100 truncate">{ev.description}</p>
                  <p className="text-xs text-slate-500">
                    {getCategoryLabel(ev.source, lang)} · {formatDate(ev.created_at.slice(0, 10))}
                  </p>
                </div>
                <span
                  className={`font-mono tabular-nums text-xs font-semibold shrink-0 ${
                    ev.amount >= 0 ? 'text-cyan-300' : 'text-violet-300'
                  }`}
                >
                  {ev.amount >= 0 ? `+${formatDigits(ev.amount)}` : formatDigits(ev.amount)} {t('app.xp')}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
