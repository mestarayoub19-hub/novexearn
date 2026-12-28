import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Bitcoin,
  Clock,
  Info,
  Landmark,
  ListChecks,
  Smartphone,
  Wallet as WalletIcon,
} from 'lucide-react';
import { api } from '../lib/api';
import { useApp, type Balances, type MethodMeta } from '../lib/ctx';
import { errMsg } from '../lib/errors';
import { fmtDate, MICROS, money, parseUsd } from '../lib/format';
import { haptic } from '../lib/telegram';
import { Badge, Button, Card, Empty, Field, PageHead, Section, Spinner, cx } from '../components/ui';

interface WdRequest {
  id: number;
  method: string;
  destination: string;
  amount: number;
  status: 'pending' | 'approved' | 'paid' | 'rejected' | string;
  note: string | null;
  payoutRef: string | null;
  createdAt: string;
  updatedAt: string;
}

interface WdData {
  methods: MethodMeta[];
  requests: WdRequest[];
  balances: Balances;
  paymentIntegration: boolean;
  paymentProvider: string;
  openRequests: number;
  maxOpenRequests: number;
  requiredTasks: number;
  approvedTasks: number;
}

const METHODS = [
  { id: 'usdt_trc20', icon: Bitcoin, titleKey: 'wd.usdt', descKey: 'wd.usdtDesc', phKey: 'wd.destUsdt' },
  { id: 'paypal', icon: Landmark, titleKey: 'wd.paypal', descKey: 'wd.paypalDesc', phKey: 'wd.destPaypal' },
  { id: 'mobile_credit', icon: Smartphone, titleKey: 'wd.mobile', descKey: 'wd.mobileDesc', phKey: 'wd.destMobile' },
] as const;

const STATUS_TONE: Record<string, 'amber' | 'cyan' | 'green' | 'red'> = {
  pending: 'amber',
  approved: 'cyan',
  paid: 'green',
  rejected: 'red',
};

function statusKey(status: string) {
  switch (status) {
    case 'pending':
      return 'wd.statusPending';
    case 'approved':
      return 'wd.statusApproved';
    case 'paid':
      return 'wd.statusPaid';
    case 'rejected':
      return 'wd.statusRejected';
    default:
      return 'wd.statusPending';
  }
}

function methodInfo(id: string) {
  return METHODS.find((m) => m.id === id) || { id, icon: Banknote, titleKey: 'wd.method', descKey: 'wd.subtitle', phKey: 'wd.destination' };
}

function validateDestination(method: string, raw: string): boolean {
  const v = raw.trim();
  if (!v) return false;
  if (method === 'usdt_trc20') return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(v);
  if (method === 'paypal') return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);
  if (method === 'mobile_credit') return /^\+?[0-9]{8,15}$/.test(v.replace(/[\s-]/g, ''));
  return v.length >= 3;
}

export default function Withdrawals() {
  const { t, lang, refreshMe, toast } = useApp();
  const [data, setData] = useState<WdData | null>(null);
  const [loading, setLoading] = useState(true);
  const [method, setMethod] = useState('usdt_trc20');
  const [amount, setAmount] = useState('');
  const [destination, setDestination] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [touched, setTouched] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await api<WdData>('/api/withdrawals');
      setData(res);
      setMethod((cur) => {
        const curMeta = res.methods.find((m) => m.id === cur);
        if (curMeta && curMeta.enabled) return cur;
        const first = res.methods.find((m) => m.enabled);
        return first ? first.id : cur;
      });
    } catch (e) {
      toast('error', errMsg(e, lang));
    } finally {
      setLoading(false);
    }
  }, [lang, toast]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const meta = useMemo(() => data?.methods.find((m) => m.id === method) || null, [data, method]);
  const available = data?.balances.available ?? 0;
  const min = meta?.min ?? 0;
  const amountMicros = parseUsd(amount);
  const destOk = validateDestination(method, destination);
  const enabled = Boolean(meta?.enabled);
  const tasksOk = !data || data.approvedTasks >= data.requiredTasks;
  const openOk = !data || data.openRequests < data.maxOpenRequests;
  const belowMin = amountMicros !== null && amountMicros < min;
  const overBalance = amountMicros !== null && amountMicros > available;
  const canSubmit =
    enabled &&
    amountMicros !== null &&
    amountMicros >= min &&
    amountMicros > 0 &&
    amountMicros <= available &&
    destOk &&
    tasksOk &&
    openOk &&
    !submitting;

  async function submit() {
    setTouched(true);
    if (!canSubmit || amountMicros === null) return;
    setSubmitting(true);
    try {
      await api('/api/withdrawals', {
        method: 'POST',
        body: { method, destination: destination.trim(), amount: amountMicros },
      });
      haptic('success');
      toast('success', t('wd.success'));
      setAmount('');
      setDestination('');
      setTouched(false);
      await Promise.all([load(), refreshMe(true)]);
    } catch (e) {
      haptic('error');
      toast('error', errMsg(e, lang));
      load();
    } finally {
      setSubmitting(false);
    }
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <PageHead title={t('wd.title')} subtitle={t('wd.subtitle')} />
        <Spinner />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHead title={t('wd.title')} subtitle={t('wd.subtitle')} />

      {/* Available summary */}
      <Card className="relative overflow-hidden p-5">
        <div className="pointer-events-none absolute -end-12 -top-14 h-44 w-44 rounded-full bg-electric-600/35 blur-3xl" />
        <div className="relative flex items-end justify-between gap-3">
          <div>
            <div className="flex items-center gap-2 text-xs font-bold text-slate-300">
              <WalletIcon className="h-4 w-4 text-electric-300" />
              {t('wd.available')}
            </div>
            <p className="mt-1.5 text-3xl font-black tracking-tight text-gradient tabular-nums">{money(available)}</p>
          </div>
          <Badge tone="amber">{t('wallet.demoNote')}</Badge>
        </div>
      </Card>

      {/* Integration status */}
      {data && !data.paymentIntegration ? (
        <div className="flex items-start gap-2.5 rounded-2xl border border-amber-400/30 bg-amber-400/10 px-3.5 py-3">
          <AlertTriangle className="mt-0.5 h-4.5 w-4.5 shrink-0 text-amber-300" />
          <div className="min-w-0">
            <p className="text-[12px] font-extrabold text-amber-200">{t('wd.integrationOffTitle')}</p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-amber-200/80">{t('wallet.demoNote')}</p>
          </div>
        </div>
      ) : null}
      {data?.paymentIntegration ? (
        <div className="flex items-start gap-2.5 rounded-2xl border border-mint-500/25 bg-mint-500/10 px-3.5 py-3">
          <Info className="mt-0.5 h-4.5 w-4.5 shrink-0 text-mint-400" />
          <p className="text-[11px] leading-relaxed text-mint-400">{t('wd.integrationOnBody', { provider: data.paymentProvider || '—' })}</p>
        </div>
      ) : null}

      {/* Gates */}
      {data && !tasksOk ? (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-3">
          <ListChecks className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-400" />
          <p className="text-[11px] leading-relaxed text-rose-300">
            {t('wd.requiredTasks', { n: data.requiredTasks, done: data.approvedTasks })}
          </p>
        </div>
      ) : null}
      {data && !openOk ? (
        <div className="flex items-start gap-2.5 rounded-2xl border border-rose-400/30 bg-rose-500/10 px-3.5 py-3">
          <Clock className="mt-0.5 h-4.5 w-4.5 shrink-0 text-rose-400" />
          <p className="text-[11px] leading-relaxed text-rose-300">
            {t('wd.openRequestNote', { n: data.openRequests, max: data.maxOpenRequests })}
          </p>
        </div>
      ) : null}

      {/* Form */}
      <Card className="space-y-4">
        <div>
          <p className="label">{t('wd.method')}</p>
          <div className="mt-1.5 grid gap-2">
            {METHODS.map((m) => {
              const mm = data?.methods.find((x) => x.id === m.id);
              const Icon = m.icon;
              const on = method === m.id;
              const dis = !mm?.enabled;
              return (
                <button
                  key={m.id}
                  type="button"
                  disabled={dis}
                  onClick={() => {
                    setMethod(m.id);
                    setTouched(false);
                  }}
                  className={cx(
                    'flex w-full items-center gap-3 rounded-2xl border px-3.5 py-3 text-start transition',
                    on
                      ? 'border-electric-400/70 bg-electric-500/15 shadow-[0_0_0_1px_rgba(139,92,246,0.3),0_8px_24px_rgba(124,58,237,0.25)]'
                      : 'border-white/8 bg-white/[0.02] hover:border-electric-500/30',
                    dis && 'cursor-not-allowed opacity-45',
                  )}
                >
                  <div
                    className={cx(
                      'grid h-10 w-10 shrink-0 place-items-center rounded-xl',
                      on ? 'bg-gradient-to-br from-electric-500 to-neon-500 text-white' : 'bg-white/5 text-electric-300',
                    )}
                  >
                    <Icon className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-extrabold text-white">{t(m.titleKey)}</p>
                    <p className="mt-0.5 truncate text-[11px] text-slate-400">{t(m.descKey)}</p>
                  </div>
                  <div className="shrink-0 text-end">
                    {dis ? (
                      <Badge tone="gray">{t('wd.unavailable')}</Badge>
                    ) : (
                      <p className="text-[11px] font-bold text-electric-300">
                        {t('wd.min', { amount: money(mm?.min ?? 0) })}
                      </p>
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <Field
          label={t('wd.destination')}
          hint={
            touched && !destOk
              ? method === 'usdt_trc20'
                ? t('wd.usdtFormat')
                : t('wd.destRequired')
              : t('wd.destNote')
          }
        >
          <input
            className={cx('input', touched && !destOk && 'border-rose-400/60')}
            value={destination}
            onChange={(e) => setDestination(e.target.value)}
            placeholder={t(methodInfo(method).phKey)}
            dir={method === 'paypal' || method === 'usdt_trc20' ? 'ltr' : 'auto'}
            autoComplete="off"
            spellCheck={false}
            inputMode={method === 'mobile_credit' ? 'tel' : 'text'}
          />
        </Field>

        <Field
          label={t('wd.amount')}
          hint={
            belowMin
              ? t('wd.needMore', { amount: money(Math.max(0, min - (amountMicros ?? 0))) })
              : overBalance
                ? t('wd.availableShort', { amount: money(available) })
                : t('wd.holdNote')
          }
        >
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                className={cx(
                  'input pe-14 tabular-nums',
                  touched && (amountMicros === null || belowMin || overBalance) && 'border-rose-400/60',
                )}
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                placeholder={t('wd.amountPh')}
                inputMode="decimal"
                dir="ltr"
                autoComplete="off"
              />
              <span className="pointer-events-none absolute inset-y-0 end-3.5 grid place-items-center text-xs font-bold text-slate-400">
                USD
              </span>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setAmount(String(Math.floor((available / MICROS) * 100) / 100))}
              disabled={available <= 0}
            >
              {t('common.all')}
            </Button>
          </div>
        </Field>

        <Button full size="md" loading={submitting} disabled={!canSubmit} onClick={submit} icon={<Banknote className="h-4 w-4" />}>
          {submitting ? t('wd.submitting') : t('wd.requestBtn')}
        </Button>
        <p className="text-center text-[11px] text-slate-400">
          {t('wd.availableShort', { amount: money(available) })}
        </p>
      </Card>

      {/* Requests */}
      <Section title={t('wd.requests')} icon={<Clock className="h-4.5 w-4.5 text-electric-300" />}>
        {!data || data.requests.length === 0 ? (
          <Empty icon={<Banknote className="h-5 w-5" />} title={t('wd.noRequests')} text={t('wd.noRequestsHint')} />
        ) : (
          <div className="space-y-2">
            {data.requests.map((r) => {
              const info = methodInfo(r.method);
              const Icon = info.icon;
              return (
                <div key={r.id} className="rounded-2xl bg-white/[0.025] px-3.5 py-3">
                  <div className="flex items-center gap-3">
                    <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/5 text-electric-300">
                      <Icon className="h-4.5 w-4.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] font-bold text-slate-100">{t(info.titleKey)}</p>
                      <p className="mt-0.5 truncate text-[10px] text-slate-400" dir="ltr">
                        {t('wd.requestNo', { id: r.id })} • {fmtDate(r.createdAt, lang)}
                      </p>
                    </div>
                    <div className="shrink-0 text-end">
                      <p className="text-sm font-extrabold text-white tabular-nums">{money(r.amount)}</p>
                    </div>
                  </div>
                  <div className="mt-2.5 flex flex-wrap items-center gap-2">
                    <Badge tone={STATUS_TONE[r.status] || 'gray'}>{t(statusKey(r.status))}</Badge>
                    <span className="min-w-0 flex-1 truncate text-[10px] text-slate-400" dir="ltr">
                      {t('wd.destinationShort', { dest: r.destination })}
                    </span>
                  </div>
                  {r.status === 'rejected' && r.note ? (
                    <p className="mt-2 rounded-xl bg-rose-500/10 px-3 py-2 text-[11px] leading-relaxed text-rose-300">
                      <span className="font-bold">{t('wd.reasonLabel')}: </span>
                      {r.note}
                    </p>
                  ) : null}
                  {r.payoutRef ? (
                    <p className="mt-2 break-all rounded-xl bg-mint-500/10 px-3 py-2 text-[11px] text-mint-400" dir="ltr">
                      <span className="font-bold">{t('wd.payoutRef')}: </span>
                      {r.payoutRef}
                    </p>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </Section>
    </div>
  );
}
