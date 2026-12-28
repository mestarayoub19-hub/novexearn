import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  ExternalLink,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Timer,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useApp, useCountdown } from '../lib/ctx';
import { errMsg } from '../lib/errors';
import { fmtInt, hms, money, mmss, pct } from '../lib/format';
import { haptic, openExternal } from '../lib/telegram';
import { Badge, Button, Card, PageHead, ProgressBar, Section, Spinner, cx } from '../components/ui';

interface AdsStatus {
  providerConnected: boolean;
  providerName: string;
  adsEnabled: boolean;
  reward: number;
  dailyLimit: number;
  usedToday: number;
  remaining: number;
  cooldownSeconds: number;
  cooldownRemainingSeconds: number;
  nextResetAt: string;
  activeSession?: { id: string; createdAt?: string; created_at?: string; reward: number } | null;
}

interface ActiveSession {
  id: string;
  reward: number;
  expiresAt: string;
  offerUrl?: string;
}

export default function Ads() {
  const { t, lang, refreshMe, toast } = useApp();
  const [status, setStatus] = useState<AdsStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [session, setSession] = useState<ActiveSession | null>(null);
  const [verified, setVerified] = useState(false);
  const [tick, setTick] = useState(() => Date.now());
  const pollRef = useRef<number | null>(null);
  const resetIn = useCountdown(status?.nextResetAt);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const s = await api<AdsStatus>('/api/ads/status');
      setStatus({
        providerConnected: Boolean(s.providerConnected),
        providerName: s.providerName || '',
        adsEnabled: Boolean(s.adsEnabled),
        reward: Number(s.reward) || 0,
        dailyLimit: Number(s.dailyLimit) || 0,
        usedToday: Number(s.usedToday) || 0,
        remaining: s.remaining !== undefined ? Number(s.remaining) : Math.max(0, (Number(s.dailyLimit) || 0) - (Number(s.usedToday) || 0)),
        cooldownSeconds: Number(s.cooldownSeconds) || 0,
        cooldownRemainingSeconds: Number(s.cooldownRemainingSeconds) || 0,
        nextResetAt: s.nextResetAt,
        activeSession: s.activeSession || null,
      });
      // Resume a server-side pending session after refresh.
      const active = s.activeSession;
      if (active && active.id && !session) {
        const created = active.createdAt || active.created_at || new Date().toISOString();
        const expires = new Date(new Date(created).getTime() + 30 * 60_000).toISOString();
        setSession({ id: active.id, reward: Number(active.reward) || Number(s.reward) || 0, expiresAt: expires });
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return;
      toast('error', errMsg(e, lang));
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lang, toast]);

  useEffect(() => {
    load();
    return () => {
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 1s ticker for cooldowns / countdowns
  useEffect(() => {
    const id = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Poll the session while waiting for the postback verification.
  useEffect(() => {
    if (!session) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await api<{ id: string; status: string; verifiedAt: string | null; reward: number }>(
          `/api/ads/session/${encodeURIComponent(session.id)}`,
        );
        if (cancelled) return;
        if (res.status === 'verified') {
          window.clearInterval(pollRef.current!);
          setVerified(true);
          setSession(null);
          haptic('success');
          toast('success', t('ads.verifiedBody', { amount: money(Number(res.reward) || session.reward) }));
          load(true);
          refreshMe(true);
        } else if (res.status === 'expired') {
          window.clearInterval(pollRef.current!);
          setSession(null);
          toast('error', t('ads.sessionExpired'));
          load(true);
        }
      } catch {
        /* transient network errors keep polling */
      }
    };
    poll();
    pollRef.current = window.setInterval(poll, 3000);
    return () => {
      cancelled = true;
      if (pollRef.current) window.clearInterval(pollRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.id]);

  // Auto-expire the local countdown when the session window elapses
  const sessionLeft = session ? Math.max(0, Math.ceil((new Date(session.expiresAt).getTime() - tick) / 1000)) : 0;
  useEffect(() => {
    if (session && sessionLeft <= 0) {
      setSession(null);
      toast('error', t('ads.sessionExpired'));
      load(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionLeft]);

  async function start() {
    if (starting || session) return;
    setStarting(true);
    setVerified(false);
    try {
      const res = await api<{ sessionId: string; offerUrl?: string; reward: number; expiresAt: string }>('/api/ads/session', {
        method: 'POST',
        body: {},
      });
      haptic('light');
      setSession({ id: res.sessionId, reward: Number(res.reward) || 0, expiresAt: res.expiresAt, offerUrl: res.offerUrl });
      if (res.offerUrl) {
        openExternal(res.offerUrl);
      }
      setStatus((s) => (s ? { ...s, activeSession: { id: res.sessionId, reward: res.reward, createdAt: new Date().toISOString() } } : s));
    } catch (e) {
      haptic('error');
      toast('error', errMsg(e, lang));
      const data = e instanceof ApiError ? e.data : null;
      if (data?.retryAfterSeconds) {
        setStatus((s) => (s ? { ...s, cooldownRemainingSeconds: Number(data.retryAfterSeconds) } : s));
      }
      load(true);
    } finally {
      setStarting(false);
    }
  }

  function cancelSession() {
    if (pollRef.current) window.clearInterval(pollRef.current);
    setSession(null);
    load(true);
  }

  if (loading && !status) {
    return (
      <div className="space-y-4">
        <PageHead title={t('ads.title')} subtitle={t('ads.subtitle')} />
        <Spinner />
      </div>
    );
  }

  const st: AdsStatus = status || {
    providerConnected: false,
    providerName: '',
    adsEnabled: false,
    reward: 0,
    dailyLimit: 0,
    usedToday: 0,
    remaining: 0,
    cooldownSeconds: 0,
    cooldownRemainingSeconds: 0,
    nextResetAt: new Date().toISOString(),
  };

  // Recompute live cooldown using the client tick so it visibly counts down.
  const cooldownLeft = session
    ? 0
    : Math.max(0, st.cooldownRemainingSeconds - Math.floor((tick - (status ? lastFetchRef.current : tick)) / 1000));
  const limitReached = st.dailyLimit > 0 && st.usedToday >= st.dailyLimit;
  const blockedNoProvider = !st.providerConnected;
  const blockedDisabled = !blockedNoProvider && (!st.adsEnabled || st.reward <= 0);
  const blockedCooldown = !blockedNoProvider && !blockedDisabled && !limitReached && cooldownLeft > 0;
  const canStart = !blockedNoProvider && !blockedDisabled && !limitReached && !blockedCooldown && !session && !starting;

  const progress = st.dailyLimit > 0 ? pct(st.usedToday, st.dailyLimit) : 0;

  return (
    <div className="space-y-4">
      <PageHead
        title={t('ads.title')}
        subtitle={t('ads.subtitle')}
        right={
          <button
            type="button"
            onClick={() => load(true)}
            className="grid h-10 w-10 place-items-center rounded-2xl border border-electric-500/20 bg-navy-900/70 text-electric-300"
            aria-label={t('common.refresh')}
          >
            <RefreshCw className={cx('h-4 w-4', loading && 'animate-spin')} />
          </button>
        }
      />

      {/* Reward hero */}
      <div className="card relative overflow-hidden p-5">
        <div className="pointer-events-none absolute -end-10 -top-14 h-44 w-44 rounded-full bg-electric-600/40 blur-3xl animate-glow" />
        <div className="relative flex items-center gap-4">
          <div className="relative grid h-16 w-16 shrink-0 place-items-center rounded-3xl bg-gradient-to-br from-electric-600 via-electric-500 to-neon-500 shadow-[0_10px_30px_rgba(124,58,237,0.5)]">
            <PlayCircle className="h-8 w-8 text-white" strokeWidth={2.2} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold text-slate-300">{t('ads.reward')}</p>
            <p className="text-3xl font-black leading-tight text-white tabular-nums">
              {money(st.reward, { sign: true })}
            </p>
            <p className="mt-0.5 text-[11px] text-slate-400">
              {t('ads.usedOf', { used: fmtInt(st.usedToday), limit: fmtInt(st.dailyLimit) })}
            </p>
          </div>
        </div>

        <div className="relative mt-4 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] font-bold">
            <span className="text-slate-300">{t('ads.progressToday')}</span>
            <span className="text-electric-300 tabular-nums">
              {t('ads.remainingVal', { count: fmtInt(st.remaining) })}
            </span>
          </div>
          <ProgressBar value={progress} />
          <div className="flex items-center justify-between text-[10px] font-semibold text-slate-400">
            <span className="flex items-center gap-1 tabular-nums">
              <Clock className="h-3 w-3" />
              {t('ads.resetIn')} {hms(resetIn)}
            </span>
            <span>
              {t('ads.dailyLimit')}: {fmtInt(st.dailyLimit)}
            </span>
          </div>
        </div>
      </div>

      {/* Provider status */}
      <Card className={cx('space-y-2', blockedNoProvider && 'border-amber-400/35 bg-amber-400/[0.04]')}>
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-xs font-bold text-slate-300">
            <ShieldCheck className="h-4 w-4 text-electric-300" />
            {t('ads.provider')}
          </span>
          {blockedNoProvider ? (
            <Badge tone="red" icon={<XCircle className="h-3 w-3" />}>
              {t('ads.notActive')}
            </Badge>
          ) : (
            <Badge tone="green" icon={<CheckCircle2 className="h-3 w-3" />}>
              {st.providerName || t('ads.statusVerified')}
            </Badge>
          )}
        </div>
        <p className="text-[11px] leading-relaxed text-slate-400">{t('ads.noSimulation')}</p>
      </Card>

      {/* Not connected / disabled / limit / cooldown / start */}
      {blockedNoProvider ? (
        <Card className="space-y-2.5 border-amber-400/30">
          <div className="flex items-center gap-2 text-amber-300">
            <AlertTriangle className="h-5 w-5 shrink-0" />
            <p className="text-sm font-extrabold">{t('ads.notConnectedTitle')}</p>
          </div>
          <p className="text-xs leading-relaxed text-slate-300">{t('ads.notConnectedBody')}</p>
          <p className="rounded-2xl bg-white/[0.04] px-3 py-2 text-[11px] leading-relaxed text-slate-400">{t('ads.notConnectedHelp')}</p>
        </Card>
      ) : null}

      {blockedDisabled ? (
        <Card className="space-y-2.5 border-amber-400/30">
          <div className="flex items-center gap-2 text-amber-300">
            <XCircle className="h-5 w-5 shrink-0" />
            <p className="text-sm font-extrabold">{t('ads.disabledTitle')}</p>
          </div>
          <p className="text-xs leading-relaxed text-slate-300">{t('ads.disabledTitleBody')}</p>
        </Card>
      ) : null}

      {limitReached ? (
        <Card className="space-y-2.5">
          <div className="flex items-center gap-2 text-electric-300">
            <Timer className="h-5 w-5 shrink-0" />
            <p className="text-sm font-extrabold text-white">{t('ads.limitReached')}</p>
          </div>
          <p className="text-xs leading-relaxed text-slate-400">{t('ads.limitBody')}</p>
          <div className="flex items-center justify-center rounded-2xl bg-white/[0.04] py-3">
            <span className="text-2xl font-black tabular-nums text-gradient">{hms(resetIn)}</span>
          </div>
        </Card>
      ) : null}

      {verified && !session ? (
        <Card className="flex items-center gap-3 border-mint-400/35 bg-mint-500/[0.06] animate-pop">
          <CheckCircle2 className="h-6 w-6 shrink-0 text-mint-400" />
          <div>
            <p className="text-sm font-extrabold text-white">{t('ads.verifiedTitle')}</p>
            <p className="text-[11px] text-slate-300">{t('ads.verifiedBody', { amount: money(st.reward) })}</p>
          </div>
        </Card>
      ) : null}

      {session ? (
        <Card className="space-y-3 border-electric-400/40 glow-ring">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="relative flex h-3 w-3">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-electric-400 opacity-70" />
                <span className="relative inline-flex h-3 w-3 rounded-full bg-electric-500" />
              </span>
              <p className="text-sm font-extrabold text-white">{t('ads.watching')}</p>
            </div>
            <Badge tone="purple" icon={<Timer className="h-3 w-3" />}>
              {mmss(sessionLeft)}
            </Badge>
          </div>
          <div className="flex items-center justify-between rounded-2xl bg-white/[0.04] px-3 py-2.5 text-xs">
            <span className="font-bold text-slate-300">{t('ads.sessionId')}</span>
            <span className="font-mono text-[11px] text-electric-300">{session.id.slice(0, 10)}…</span>
          </div>
          <div className="flex items-center justify-between rounded-2xl bg-white/[0.04] px-3 py-2.5 text-xs">
            <span className="font-bold text-slate-300">{t('ads.reward')}</span>
            <span className="font-black text-mint-400">{money(session.reward, { sign: true })}</span>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-400">{t('ads.verificationNote')}</p>
          <div className="grid grid-cols-2 gap-2">
            {session.offerUrl ? (
              <Button variant="ghost" icon={<ExternalLink className="h-4 w-4" />} onClick={() => openExternal(session.offerUrl!)}>
                {t('ads.openOffer')}
              </Button>
            ) : null}
            <Button
              variant="ghost"
              icon={<RefreshCw className="h-4 w-4" />}
              onClick={() => {
                api(`/api/ads/session/${encodeURIComponent(session.id)}`)
                  .then((res: any) => {
                    if (res.status === 'verified') {
                      setVerified(true);
                      setSession(null);
                      toast('success', t('ads.verifiedBody', { amount: money(Number(res.reward) || session.reward) }));
                      load(true);
                      refreshMe(true);
                    } else {
                      toast('info', t('ads.waitingVerification'));
                    }
                  })
                  .catch((e) => toast('error', errMsg(e, lang)));
              }}
            >
              {t('ads.checkAgain')}
            </Button>
            <Button variant="ghost" onClick={cancelSession} className={session.offerUrl ? 'col-span-2' : ''}>
              {t('ads.closeSession')}
            </Button>
          </div>
          <p className="text-center text-[10px] font-bold text-electric-300">{t('ads.waitingVerification')}</p>
        </Card>
      ) : null}

      {!session ? (
        <Button
          full
          variant="primary"
          disabled={!canStart}
          loading={starting}
          onClick={start}
          icon={<PlayCircle className="h-5 w-5" />}
          className="py-4 text-base"
        >
          {blockedNoProvider || blockedDisabled
            ? t('ads.notActive')
            : limitReached
              ? t('ads.limitReached')
              : blockedCooldown
                ? `${t('ads.cooldown')} ${mmss(cooldownLeft)}`
                : t('ads.startBtn', { amount: money(st.reward) })}
        </Button>
      ) : null}

      <Section title={t('ads.howTitle')}>
        <Card className="space-y-3">
          {[t('ads.how1'), t('ads.how2'), t('ads.how3')].map((line, i) => (
            <div key={i} className="flex items-start gap-3">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-xl bg-electric-500/15 text-xs font-black text-electric-300">
                {fmtInt(i + 1)}
              </span>
              <p className="pt-1 text-xs leading-relaxed text-slate-300">{line}</p>
            </div>
          ))}
        </Card>
      </Section>

      <p className="pb-2 text-center text-[10px] leading-relaxed text-slate-500">
        {t('ads.notConnectedHelp')}{' '}
        <Link to="/profile" className="font-bold text-electric-300 underline decoration-dotted">
          {t('pf.support')}
        </Link>
      </p>
    </div>
  );
}

// Track when the last status fetch happened so cooldown values count down smoothly.
const lastFetchRef = { current: Date.now() };
