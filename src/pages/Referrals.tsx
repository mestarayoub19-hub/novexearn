import { useCallback, useEffect, useState } from 'react';
import { Check, Copy, Gift, Link2, Send, Share2, UserPlus, Users } from 'lucide-react';
import { api } from '../lib/api';
import { useApp } from '../lib/ctx';
import { errMsg } from '../lib/errors';
import { fmtDate, fmtInt, money } from '../lib/format';
import { copyText, haptic, tgShare } from '../lib/telegram';
import { Badge, Button, Card, Empty, PageHead, Section, Spinner, cx } from '../components/ui';

interface ReferralData {
  code: string;
  link: string;
  reward: number;
  qualifyTasks: number;
  stats: { invited: number; qualified: number; earned: number };
  list: Array<{
    id: number;
    name: string;
    joinedAt: string;
    approvedTasks: number;
    qualified: boolean;
    status: string;
  }>;
}

export default function Referrals() {
  const { t, lang, toast, refreshMe } = useApp();
  const [data, setData] = useState<ReferralData | null>(null);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState<'code' | 'link' | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await api<ReferralData>('/api/referrals');
      setData(res);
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

  async function copy(kind: 'code' | 'link') {
    if (!data) return;
    const ok = await copyText(kind === 'code' ? data.code : data.link);
    if (ok) {
      haptic('light');
      setCopied(kind);
      toast('success', kind === 'code' ? t('ref.copyCodeToast') : t('ref.copyLinkToast'));
      window.setTimeout(() => setCopied((c) => (c === kind ? null : c)), 1800);
    } else {
      toast('error', t('ref.copyFailed'));
    }
  }

  function shareText() {
    if (!data) return '';
    return t('ref.shareText', { code: data.code, link: data.link });
  }

  function shareTelegram() {
    tgShare(data?.link || '');
  }

  function shareWhatsApp() {
    if (!data) return;
    const text = shareText();
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
  }

  async function shareNative() {
    if (!data) return;
    const text = shareText();
    if (navigator.share) {
      try {
        await navigator.share({ title: 'NOVEX EARN', text, url: data.link });
        return;
      } catch {
        /* user cancelled */
      }
    }
    const ok = await copyText(text);
    toast(ok ? 'success' : 'error', ok ? t('ref.copyLinkToast') : t('ref.copyFailed'));
  }

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <PageHead title={t('ref.title')} subtitle={t('ref.subtitle')} />
        <Spinner />
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-4">
      <PageHead title={t('ref.title')} subtitle={t('ref.subtitle')} />

      {/* Stats trio */}
      <div className="grid grid-cols-3 gap-2.5">
        <Card className="p-3 text-center">
          <Users className="mx-auto h-5 w-5 text-electric-300" />
          <p className="mt-1.5 text-xl font-black text-white tabular-nums">{fmtInt(data.stats.invited)}</p>
          <p className="text-[10px] font-bold text-slate-400">{t('ref.statsInvited')}</p>
        </Card>
        <Card className="p-3 text-center">
          <UserPlus className="mx-auto h-5 w-5 text-neon-400" />
          <p className="mt-1.5 text-xl font-black text-white tabular-nums">{fmtInt(data.stats.qualified)}</p>
          <p className="text-[10px] font-bold text-slate-400">{t('ref.statsQualified')}</p>
        </Card>
        <Card className="p-3 text-center border-amber-400/25">
          <Gift className="mx-auto h-5 w-5 text-amber-400" />
          <p className="mt-1.5 text-xl font-black text-gradient-gold tabular-nums">{money(data.stats.earned)}</p>
          <p className="text-[10px] font-bold text-slate-400">{t('ref.statsEarned')}</p>
        </Card>
      </div>

      {/* Code + link */}
      <Card className="relative overflow-hidden space-y-3 p-4">
        <div className="pointer-events-none absolute -end-8 -top-10 h-36 w-36 rounded-full bg-electric-600/35 blur-3xl" />
        <div className="relative space-y-2">
          <p className="text-xs font-bold text-slate-300">{t('ref.codeLabel')}</p>
          <div className="flex items-center gap-2">
            <div className="flex-1 rounded-2xl border border-electric-500/30 bg-navy-950/60 px-4 py-3 text-center">
              <span className="font-mono text-2xl font-black tracking-[0.18em] text-gradient" dir="ltr">
                {data.code}
              </span>
            </div>
            <button
              type="button"
              onClick={() => copy('code')}
              aria-label={t('ref.copyCode')}
              className={cx(
                'grid h-12 w-12 shrink-0 place-items-center rounded-2xl border transition active:scale-95',
                copied === 'code'
                  ? 'border-mint-400/50 bg-mint-500/15 text-mint-400'
                  : 'border-electric-500/25 bg-electric-500/12 text-electric-300',
              )}
            >
              {copied === 'code' ? <Check className="h-5 w-5" /> : <Copy className="h-5 w-5" />}
            </button>
          </div>

          <p className="pt-1 text-xs font-bold text-slate-300">{t('ref.linkLabel')}</p>
          <div className="flex items-center gap-2">
            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-2xl border border-white/8 bg-white/[0.03] px-3 py-2.5">
              <Link2 className="h-4 w-4 shrink-0 text-slate-400" />
              <span className="truncate text-[11px] font-medium text-slate-300" dir="ltr">
                {data.link}
              </span>
            </div>
            <button
              type="button"
              onClick={() => copy('link')}
              aria-label={t('ref.copyLink')}
              className={cx(
                'grid h-11 w-11 shrink-0 place-items-center rounded-2xl border transition active:scale-95',
                copied === 'link'
                  ? 'border-mint-400/50 bg-mint-500/15 text-mint-400'
                  : 'border-electric-500/25 bg-electric-500/12 text-electric-300',
              )}
            >
              {copied === 'link' ? <Check className="h-4.5 w-4.5" /> : <Copy className="h-4.5 w-4.5" />}
            </button>
          </div>
        </div>

        <div className="relative grid grid-cols-3 gap-2 pt-1">
          <Button variant="ghost" size="sm" onClick={shareTelegram} icon={<Send className="h-4 w-4" />}>
            {t('ref.shareTelegram')}
          </Button>
          <Button variant="ghost" size="sm" onClick={shareWhatsApp} icon={<Share2 className="h-4 w-4" />}>
            {t('ref.shareWhatsApp')}
          </Button>
          <Button variant="ghost" size="sm" onClick={shareNative} icon={<Share2 className="h-4 w-4" />}>
            {t('ref.shareNative')}
          </Button>
        </div>
      </Card>

      {/* Reward condition */}
      <Card className="space-y-2 border-mint-400/25">
        <div className="flex items-center gap-2">
          <Gift className="h-5 w-5 text-mint-400" />
          <p className="text-sm font-extrabold text-white">{t('ref.rewardPer', { amount: money(data.reward) })}</p>
        </div>
        <p className="text-xs leading-relaxed text-slate-300">{t('ref.conditionBody', { n: data.qualifyTasks })}</p>
        <p className="text-[10px] leading-relaxed text-slate-500">{t('ref.serverNote')}</p>
      </Card>

      {/* Invited list */}
      <Section title={t('ref.invitedList')} icon={<Users className="h-4.5 w-4.5 text-electric-300" />}>
        {data.list.length === 0 ? (
          <Empty icon={<UserPlus className="h-5 w-5" />} title={t('ref.noInvited')} text={t('ref.noInvitedHint')} />
        ) : (
          <div className="space-y-2">
            {data.list.map((u) => (
              <div key={u.id} className="flex items-center gap-3 rounded-2xl bg-white/[0.025] px-3 py-2.5">
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-electric-500/12 text-sm font-black text-electric-300">
                  {(u.name || 'U').slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13px] font-bold text-slate-100">{u.name}</p>
                  <p className="text-[10px] text-slate-400">
                    {t('ref.joined', { date: fmtDate(u.joinedAt, lang) })}
                  </p>
                </div>
                <div className="shrink-0 text-end">
                  {u.qualified ? (
                    <Badge tone="green" icon={<Check className="h-3 w-3" />}>
                      {t('ref.qualified')}
                    </Badge>
                  ) : (
                    <Badge tone="gray">{t('ref.notQualified')}</Badge>
                  )}
                  <p className="mt-1 text-[10px] font-semibold text-slate-400 tabular-nums">
                    {t('ref.tasksDone', { done: fmtInt(u.approvedTasks), need: fmtInt(data.qualifyTasks) })}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}
      </Section>
    </div>
  );
}
