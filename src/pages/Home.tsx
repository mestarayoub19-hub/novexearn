import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  CalendarCheck,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flame,
  Gift,
  ListChecks,
  PlayCircle,
  Sparkles,
  UserPlus,
  Wallet,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp, useCountdown, type LedgerTx } from '../lib/ctx';
import { errMsg } from '../lib/errors';
import { fmtInt, hms, money, timeAgo } from '../lib/format';
import { haptic } from '../lib/telegram';
import { Badge, Button, Card, Empty, PageHead, Section, cx } from '../components/ui';

const TX_ICON: Record<string, typeof Gift> = {
  checkin: CalendarCheck,
  ad: PlayCircle,
  task: ListChecks,
  referral: UserPlus,
  withdrawal_hold: Banknote,
  withdrawal_refund: Banknote,
  withdrawal_paid: Banknote,
  admin_credit: Sparkles,
  admin_debit: Sparkles,
};

export function txTitle(type: string, t: (k: string) => string) {
  const key = `ledger.${type}`;
  const out = t(key);
  return out === key ? type : out;
}

export function TxRow({ tx, lang, t }: { tx: LedgerTx; lang: 'ar' | 'en'; t: (k: string) => string }) {
  const Icon = TX_ICON[tx.type] || Sparkles;
  const positive = tx.amount >= 0;
  const when = tx.createdAt || tx.created_at;
  return (
    <div className="flex items-center gap-3 rounded-2xl bg-white/[0.025] px-3 py-2.5">
      <div
        className={cx(
          'grid h-10 w-10 shrink-0 place-items-center rounded-xl',
          positive ? 'bg-mint-500/12 text-mint-400' : 'bg-rose-400/12 text-rose-400',
        )}
      >
        <Icon className="h-4.5 w-4.5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-bold text-slate-100">{txTitle(tx.type, t)}</p>
        <p className="truncate text-[11px] text-slate-400">{when ? timeAgo(when, lang) : ''}</p>
      </div>
      <div className="text-end">
        <p className={cx('text-sm font-extrabold tabular-nums', positive ? 'text-mint-400' : 'text-rose-400')}>
          {positive ? '+' : '−'}
          {money(Math.abs(tx.amount))}
        </p>
        <p className="text-[10px] font-semibold text-slate-500">{t(`bucket.${tx.bucket}`)}</p>
      </div>
    </div>
  );
}

export default function Home() {
  const { me, lang, t, refreshMe, toast, dir } = useApp();
  const [busy, setBusy] = useState(false);
  const resetIn = useCountdown(me?.nextResetAt);
  const navigate = useNavigate();
  if (!me) return null;

  const Chevron = dir === 'rtl' ? ChevronLeft : ChevronRight;
  const Arrow = dir === 'rtl' ? ArrowLeft : ArrowRight;
  const { balances, rewards, capabilities } = me;

  async function handleCheckin() {
    if (busy || me?.checkedToday) return;
    setBusy(true);
    try {
      const res = await api<{ credited: number; streak?: number; nextResetAt?: string }>('/api/checkin', { method: 'POST', body: {} });
      haptic('success');
      toast('success', t('home.checkinSuccess', { amount: money(res.credited), streak: res.streak ?? (me?.streak ?? 0) + 1 }));
      await refreshMe(true);
    } catch (e) {
      haptic('error');
      toast('error', errMsg(e, lang));
    } finally {
      setBusy(false);
    }
  }

  const quick = [
    { to: '/ads', icon: PlayCircle, label: t('home.qaAds'), tone: 'from-electric-600 to-electric-400' },
    { to: '/tasks', icon: ListChecks, label: t('home.qaTasks'), tone: 'from-neon-500 to-electric-500' },
    { to: '/referrals', icon: UserPlus, label: t('home.qaInvite'), tone: 'from-amber-400 to-rose-400' },
    { to: '/withdrawals', icon: Banknote, label: t('home.qaWithdraw'), tone: 'from-mint-500 to-neon-500' },
  ];

  return (
    <div className="space-y-4">
      <PageHead
        title={t('home.title')}
        subtitle={t('home.greeting')}
        right={
          <Badge tone="amber" icon={<Sparkles className="h-3 w-3" />}>
            {t('common.demoBadge')}
          </Badge>
        }
      />

      {/* Balance hero */}
      <div className="card relative overflow-hidden p-5">
        <div className="pointer-events-none absolute -end-10 -top-16 h-44 w-44 rounded-full bg-electric-600/40 blur-3xl animate-glow" />
        <div className="pointer-events-none absolute -bottom-20 -start-8 h-40 w-40 rounded-full bg-neon-500/20 blur-3xl" />
        <div className="relative">
          <div className="flex items-center justify-between">
            <p className="flex items-center gap-1.5 text-xs font-bold text-slate-300">
              <Wallet className="h-3.5 w-3.5 text-electric-300" />
              {t('home.balance')}
            </p>
            <Badge tone="purple">{t('common.demoTag')}</Badge>
          </div>
          <p className="mt-2 text-[2.6rem] font-black leading-none tracking-tight text-white tabular-nums">
            {money(balances.available)}
          </p>
          <p className="mt-2 text-[11px] leading-relaxed text-slate-400">{t('common.demoBalanceNote')}</p>

          <div className="mt-4 grid grid-cols-3 gap-2">
            <div className="rounded-2xl bg-white/[0.04] px-2.5 py-2.5">
              <p className="text-[10px] font-bold text-slate-400">{t('home.todayEarned')}</p>
              <p className="mt-0.5 text-sm font-extrabold text-mint-400 tabular-nums">{money(me.todayEarned)}</p>
            </div>
            <div className="rounded-2xl bg-white/[0.04] px-2.5 py-2.5">
              <p className="text-[10px] font-bold text-slate-400">{t('home.totalTasks')}</p>
              <p className="mt-0.5 text-sm font-extrabold text-white tabular-nums">{fmtInt(me.totalCompletedTasks)}</p>
            </div>
            <div className="rounded-2xl bg-white/[0.04] px-2.5 py-2.5">
              <p className="text-[10px] font-bold text-slate-400">{t('home.streak')}</p>
              <p className="mt-0.5 flex items-center gap-1 text-sm font-extrabold text-amber-400 tabular-nums">
                <Flame className="h-3.5 w-3.5" />
                {fmtInt(me.streak)} <span className="text-[10px] font-bold text-slate-400">{t('home.daysUnit')}</span>
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Daily check-in */}
      <Card className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="section-title">
            <CalendarCheck className="h-4.5 w-4.5 text-electric-300" />
            {t('home.checkinTitle')}
          </h2>
          {me.checkedToday ? (
            <Badge tone="green">{t('home.checkinDone')}</Badge>
          ) : (
            <Badge tone="amber" icon={<Gift className="h-3 w-3" />}>
              {money(rewards.checkin, { sign: true })}
            </Badge>
          )}
        </div>
        <p className="text-xs leading-relaxed text-slate-400">
          {t('home.streakLine', { streak: me.streak })}
        </p>
        <Button
          full
          variant={me.checkedToday ? 'ghost' : 'primary'}
          disabled={me.checkedToday || rewards.checkin <= 0}
          loading={busy}
          onClick={handleCheckin}
          icon={me.checkedToday ? <CalendarCheck className="h-4 w-4" /> : <Gift className="h-4 w-4" />}
        >
          {me.checkedToday ? t('home.checkinDone') : t('home.checkinBtn', { amount: money(rewards.checkin) })}
        </Button>
        <div className="flex items-center justify-between text-[11px] font-semibold text-slate-400">
          <span>{me.checkedToday ? t('home.checkinDoneSub') : t('home.checkinReward', { amount: money(rewards.checkin) })}</span>
          <span className="flex items-center gap-1 tabular-nums">
            <Clock className="h-3.5 w-3.5 text-electric-300" />
            {t('home.resetIn', { time: hms(resetIn) })}
          </span>
        </div>
      </Card>

      {/* Ads banner state */}
      {!rewards.adsEnabled || !capabilities.adsProviderConnected ? (
        <Link to="/ads" className="card card-hover block border-amber-400/25 p-4">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-amber-400/12 text-amber-400">
              <PlayCircle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-extrabold text-white">{t('ads.notConnectedTitle')}</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{t('home.adsOffBanner')}</p>
            </div>
            <Chevron className="h-4 w-4 shrink-0 text-slate-500" />
          </div>
        </Link>
      ) : (
        <Link to="/ads" className="card card-hover block p-4">
          <div className="flex items-center gap-3">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-electric-600 to-neon-500 text-white">
              <PlayCircle className="h-5 w-5" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-extrabold text-white">{t('home.adsBanner', { amount: money(rewards.ad) })}</p>
              <p className="mt-0.5 text-[11px] text-slate-400">{t('nav.ads')}</p>
            </div>
            <Chevron className="h-4 w-4 shrink-0 text-slate-500" />
          </div>
        </Link>
      )}

      {/* Quick actions */}
      <Section title={t('home.quickActions')}>
        <div className="grid grid-cols-4 gap-2.5">
          {quick.map((q) => {
            const Icon = q.icon;
            return (
              <Link
                key={q.to}
                to={q.to}
                className="glass-soft card-hover flex flex-col items-center gap-2 rounded-2xl px-1.5 py-3 text-center"
              >
                <div className={cx('grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br text-white shadow-lg', q.tone)}>
                  <Icon className="h-5 w-5" />
                </div>
                <span className="text-[11px] font-bold leading-tight text-slate-200">{q.label}</span>
              </Link>
            );
          })}
        </div>
      </Section>

      {/* Referral banner */}
      <Link to="/referrals" className="card card-hover relative block overflow-hidden p-4">
        <div className="pointer-events-none absolute -end-6 -top-8 h-28 w-28 rounded-full bg-electric-500/30 blur-2xl" />
        <div className="relative flex items-center gap-3">
          <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl bg-electric-500/15 text-electric-300">
            <Gift className="h-5 w-5" />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-extrabold text-white">{t('home.referralBanner', { amount: money(rewards.referral) })}</p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {t('ref.conditionBody', { tasks: rewards.referralQualifyTasks })}
            </p>
          </div>
          <Arrow className="h-4 w-4 shrink-0 text-electric-300" />
        </div>
      </Link>

      {/* Pending indicators */}
      {me.pendingSubmissions > 0 || me.openWithdrawals > 0 ? (
        <div className="grid grid-cols-2 gap-2.5">
          {me.pendingSubmissions > 0 ? (
            <button
              type="button"
              onClick={() => navigate('/tasks')}
              className="glass-soft rounded-2xl p-3 text-start"
            >
              <p className="text-[11px] font-bold text-amber-300">{t('home.pendingSubs')}</p>
              <p className="mt-1 text-xl font-black text-white tabular-nums">{fmtInt(me.pendingSubmissions)}</p>
            </button>
          ) : null}
          {me.openWithdrawals > 0 ? (
            <button
              type="button"
              onClick={() => navigate('/withdrawals')}
              className="glass-soft rounded-2xl p-3 text-start"
            >
              <p className="text-[11px] font-bold text-electric-300">{t('home.openWithdrawals')}</p>
              <p className="mt-1 text-xl font-black text-white tabular-nums">{fmtInt(me.openWithdrawals)}</p>
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Recent activity */}
      <Section
        title={t('home.recent')}
        action={
          <Link to="/wallet" className="flex items-center gap-1 text-xs font-bold text-electric-300">
            {t('home.viewAll')}
            <Chevron className="h-3.5 w-3.5" />
          </Link>
        }
      >
        {me.recent.length === 0 ? (
          <Empty icon={<Wallet className="h-5 w-5" />} title={t('home.noActivity')} text={t('home.noActivityHint')} />
        ) : (
          <div className="space-y-1.5">
            {me.recent.slice(0, 6).map((tx) => (
              <TxRow key={tx.id} tx={tx} lang={lang} t={t} />
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}
