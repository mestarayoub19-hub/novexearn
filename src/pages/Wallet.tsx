import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Banknote,
  Clock,
  Gift,
  History,
  ListChecks,
  PlayCircle,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Wallet as WalletIcon,
} from 'lucide-react';
import { api } from '../lib/api';
import { useApp, type Balances, type LedgerTx } from '../lib/ctx';
import { errMsg } from '../lib/errors';
import { fmtDate, money } from '../lib/format';
import { Badge, Button, Card, Empty, PageHead, Section, Segmented, Spinner, cx } from '../components/ui';

type Filter = 'all' | 'in' | 'out';

const IN_TYPES = new Set(['checkin', 'ad', 'task', 'referral', 'admin_credit', 'withdrawal_refund']);

function txIcon(type: string) {
  switch (type) {
    case 'checkin':
      return <Gift className="h-4 w-4" />;
    case 'ad':
      return <PlayCircle className="h-4 w-4" />;
    case 'task':
      return <ListChecks className="h-4 w-4" />;
    case 'referral':
      return <ShieldCheck className="h-4 w-4" />;
    case 'withdrawal_hold':
      return <ArrowUpRight className="h-4 w-4" />;
    case 'withdrawal_refund':
      return <RotateCcw className="h-4 w-4" />;
    case 'withdrawal_paid':
      return <Banknote className="h-4 w-4" />;
    case 'admin_credit':
      return <SlidersHorizontal className="h-4 w-4" />;
    case 'admin_debit':
      return <SlidersHorizontal className="h-4 w-4" />;
    default:
      return <Clock className="h-4 w-4" />;
  }
}

export default function Wallet() {
  const { t, lang, me, refreshMe, toast } = useApp();
  const [balances, setBalances] = useState<Balances | null>(me?.balances || null);
  const [txs, setTxs] = useState<LedgerTx[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');

  const load = useCallback(async () => {
    try {
      const res = await api<{ balances: Balances; transactions: LedgerTx[] }>('/api/wallet');
      setBalances(res.balances);
      setTxs(Array.isArray(res.transactions) ? res.transactions : []);
    } catch (e) {
      toast('error', errMsg(e, lang));
    } finally {
      setLoading(false);
    }
  }, [lang, toast]);

  useEffect(() => {
    load();
    refreshMe(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const filtered = useMemo(() => {
    if (filter === 'all') return txs;
    if (filter === 'in') return txs.filter((x) => IN_TYPES.has(x.type));
    return txs.filter((x) => !IN_TYPES.has(x.type));
  }, [txs, filter]);

  const bal = balances || me?.balances || { available: 0, pending: 0, withdrawn: 0 };

  return (
    <div className="space-y-4">
      <PageHead title={t('wallet.title')} subtitle={t('wallet.subtitle')} />

      {/* Available hero */}
      <Card className="relative overflow-hidden p-5">
        <div className="pointer-events-none absolute -end-10 -top-14 h-44 w-44 rounded-full bg-electric-600/40 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-16 -start-10 h-40 w-40 rounded-full bg-neon-500/25 blur-3xl" />
        <div className="relative">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-300">
            <WalletIcon className="h-4 w-4 text-electric-300" />
            {t('wallet.available')}
          </div>
          <p className="mt-2 text-4xl font-black tracking-tight text-gradient tabular-nums">{money(bal.available)}</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Badge tone="amber">{t('wallet.demoNote')}</Badge>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2">
            <div className="rounded-2xl bg-white/[0.04] px-3 py-2.5">
              <p className="text-[10px] font-bold text-slate-400">{t('wallet.available')}</p>
              <p className="mt-0.5 text-sm font-extrabold text-white tabular-nums">{money(bal.available)}</p>
            </div>
            <div className="rounded-2xl bg-white/[0.04] px-3 py-2.5">
              <p className="text-[10px] font-bold text-slate-400">{t('wallet.pending')}</p>
              <p className="mt-0.5 text-sm font-extrabold text-amber-300 tabular-nums">{money(bal.pending)}</p>
            </div>
            <div className="rounded-2xl bg-white/[0.04] px-3 py-2.5">
              <p className="text-[10px] font-bold text-slate-400">{t('wallet.withdrawn')}</p>
              <p className="mt-0.5 text-sm font-extrabold text-mint-400 tabular-nums">{money(bal.withdrawn)}</p>
            </div>
          </div>
          <p className="mt-3 text-[11px] leading-relaxed text-slate-400">{t('wallet.pendingNote')}</p>
          <Link to="/withdraw" className="mt-4 block">
            <Button full icon={<ArrowUpRight className="h-4 w-4" />}>
              {t('wallet.withdrawCta')}
            </Button>
          </Link>
        </div>
      </Card>

      <Section title={t('wallet.transactions')} icon={<History className="h-4.5 w-4.5 text-electric-300" />}>
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: t('wallet.filterAll') },
            { value: 'in', label: t('wallet.filterIn') },
            { value: 'out', label: t('wallet.filterOut') },
          ]}
        />
        {loading && txs.length === 0 ? (
          <Spinner />
        ) : txs.length === 0 ? (
          <Empty icon={<History className="h-5 w-5" />} title={t('wallet.noTransactions')} text={t('wallet.noTransactionsHint')} />
        ) : filtered.length === 0 ? (
          <Empty icon={<History className="h-5 w-5" />} title={t('wallet.noTxMatch')} />
        ) : (
          <div className="space-y-2">
            {filtered.map((tx) => {
              const positive = tx.amount > 0;
              const isOut = !IN_TYPES.has(tx.type);
              return (
                <div key={tx.id} className="flex items-center gap-3 rounded-2xl bg-white/[0.025] px-3 py-2.5">
                  <div
                    className={cx(
                      'grid h-10 w-10 shrink-0 place-items-center rounded-xl',
                      isOut ? 'bg-amber-400/12 text-amber-300' : 'bg-mint-500/12 text-mint-400',
                    )}
                  >
                    {txIcon(tx.type)}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13px] font-bold text-slate-100">{t(`ledger.${tx.type}`)}</p>
                    <p className="mt-0.5 truncate text-[10px] text-slate-400" dir="auto">
                      {[tx.note, fmtDate(tx.createdAt || tx.created_at, lang)].filter(Boolean).join(' • ')}
                    </p>
                  </div>
                  <div className="shrink-0 text-end">
                    <p
                      className={cx(
                        'text-sm font-extrabold tabular-nums',
                        positive ? 'text-mint-400' : 'text-rose-400',
                      )}
                    >
                      {positive ? '+' : '−'}
                      {money(Math.abs(tx.amount))}
                    </p>
                    <p className="mt-0.5 text-[10px] font-semibold text-slate-400">{t(`bucket.${tx.bucket}`)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <div className="flex items-start gap-2 rounded-2xl border border-white/8 bg-white/[0.02] px-3.5 py-3">
        <ArrowDownLeft className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
        <p className="text-[11px] leading-relaxed text-slate-400">{t('wallet.demoNote')}</p>
      </div>
    </div>
  );
}
