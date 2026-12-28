import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  Globe,
  Info,
  Languages,
  LifeBuoy,
  ListChecks,
  LogOut,
  Send,
  ShieldCheck,
  Sparkles,
  User as UserIcon,
  Users,
  Wallet as WalletIcon,
} from 'lucide-react';
import { useApp } from '../lib/ctx';
import { fmtDate } from '../lib/format';
import { haptic } from '../lib/telegram';
import { Badge, Button, Card, PageHead, Section, Segmented, cx } from '../components/ui';
import type { Lang } from '../lib/i18n';

export default function Profile() {
  const { t, lang, setLang, me, boot, signOut, toast } = useApp();
  const navigate = useNavigate();
  const [signingOut, setSigningOut] = useState(false);
  const user = me?.user;
  if (!user) return null;

  const isTelegram = Boolean(user.telegramId);
  const initial = (user.displayName || 'N').trim().charAt(0).toUpperCase();
  const Chevron = lang === 'ar' ? ChevronLeft : ChevronRight;

  const links = [
    { to: '/wallet', icon: WalletIcon, title: t('pf.transactions'), note: t('pf.transactionsNote') },
    { to: '/referrals', icon: Users, title: t('pf.referralsLink'), note: t('pf.referralsNote') },
    { to: '/tasks', icon: ListChecks, title: t('nav.tasks'), note: t('tasks.subtitle') },
    { to: '/admin', icon: ShieldCheck, title: t('pf.adminPanel'), note: t('pf.adminPanelNote') },
  ];

  async function doSignOut() {
    setSigningOut(true);
    try {
      await signOut();
      haptic('light');
      toast('info', t('pf.signOutToast'));
      navigate('/signin', { replace: true });
    } catch {
      setSigningOut(false);
    }
  }

  return (
    <div className="space-y-4">
      <PageHead title={t('pf.title')} subtitle={t('pf.subtitle')} />

      {/* Identity card */}
      <Card className="relative overflow-hidden p-5">
        <div className="pointer-events-none absolute -end-10 -top-16 h-44 w-44 rounded-full bg-neon-500/25 blur-3xl" />
        <div className="relative flex items-center gap-4">
          <div className="relative grid h-16 w-16 shrink-0 place-items-center overflow-hidden rounded-2xl bg-gradient-to-br from-electric-600 to-neon-500 text-2xl font-black text-white glow-ring">
            {user.photoUrl ? (
              <img src={user.photoUrl} alt="" className="h-full w-full object-cover" referrerPolicy="no-referrer" />
            ) : (
              initial
            )}
          </div>
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-lg font-extrabold text-white">{user.displayName}</h2>
            {user.username ? (
              <p className="truncate text-xs font-semibold text-electric-300" dir="ltr">
                @{user.username}
              </p>
            ) : null}
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {isTelegram ? (
                <Badge tone="cyan" icon={<BadgeCheck className="h-3 w-3" />}>
                  {t('pf.telegramAccount')}
                </Badge>
              ) : (
                <Badge tone="amber" icon={<Sparkles className="h-3 w-3" />}>
                  {t('pf.demoAccount')}
                </Badge>
              )}
              {user.createdAt ? (
                <span className="text-[10px] font-semibold text-slate-400">
                  {t('pf.memberSince', { date: fmtDate(user.createdAt, lang) })}
                </span>
              ) : null}
            </div>
          </div>
        </div>
      </Card>

      {/* Account */}
      <Section title={t('pf.account')} icon={<UserIcon className="h-4.5 w-4.5 text-electric-300" />}>
        <Card className="divide-y divide-white/5 p-0">
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="text-xs font-semibold text-slate-400">{t('pf.telegramId')}</span>
            <span className="text-xs font-bold text-slate-100" dir="ltr">
              {user.telegramId || t('pf.notSet')}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="text-xs font-semibold text-slate-400">{t('pf.referralCode')}</span>
            <span className="text-xs font-bold tracking-wider text-electric-300" dir="ltr">
              {user.referralCode || me?.referral.code || '—'}
            </span>
          </div>
          <div className="flex items-center justify-between gap-3 px-4 py-3">
            <span className="flex items-center gap-2 text-xs font-semibold text-slate-400">
              <Languages className="h-3.5 w-3.5" />
              {t('pf.language')}
            </span>
            <div className="w-[190px]">
              <Segmented<Lang>
                value={lang}
                onChange={(v) => setLang(v)}
                options={[
                  { value: 'ar', label: t('pf.langArabic') },
                  { value: 'en', label: t('pf.langEnglish') },
                ]}
              />
            </div>
          </div>
        </Card>
        <p className="px-1 text-[11px] leading-relaxed text-slate-400">{t('pf.langNote')}</p>
      </Section>

      {/* Settings / links */}
      <Section title={t('pf.settings')} icon={<Globe className="h-4.5 w-4.5 text-electric-300" />}>
        <Card className="divide-y divide-white/5 p-0">
          {links.map((l) => {
            const Icon = l.icon;
            return (
              <Link
                key={l.to}
                to={l.to}
                className={cx('flex items-center gap-3 px-4 py-3.5 transition hover:bg-white/[0.03]')}
              >
                <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-electric-500/12 text-electric-300">
                  <Icon className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-bold text-slate-100">{l.title}</p>
                  <p className="mt-0.5 truncate text-[11px] text-slate-400">{l.note}</p>
                </div>
                <Chevron className="h-4.5 w-4.5 shrink-0 text-slate-500" />
              </Link>
            );
          })}
        </Card>
      </Section>

      {/* Support */}
      <Section title={t('pf.support')} icon={<LifeBuoy className="h-4.5 w-4.5 text-electric-300" />}>
        <Card className="space-y-2.5">
          <p className="text-xs leading-relaxed text-slate-300">{t('pf.supportBody')}</p>
          <div className="flex items-start gap-2.5 rounded-2xl border border-amber-400/25 bg-amber-400/10 px-3.5 py-3">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <p className="text-[11px] leading-relaxed text-amber-200/90">{t('pf.supportNotConfigured')}</p>
          </div>
          <div className="flex items-center gap-3 opacity-60">
            <div className="grid h-9 w-9 place-items-center rounded-xl bg-white/5 text-electric-300">
              <Send className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-slate-200">{t('pf.supportTelegram')}</p>
              <p className="text-[10px] text-slate-500">{t('pf.notSet')}</p>
            </div>
          </div>
          <p className="text-[11px] leading-relaxed text-slate-400">{t('pf.supportNote')}</p>
        </Card>
      </Section>

      {/* About + privacy */}
      <Section title={t('pf.about')} icon={<ShieldCheck className="h-4.5 w-4.5 text-electric-300" />}>
        <Card className="space-y-3">
          <p className="text-xs leading-relaxed text-slate-300">{t('pf.aboutBody')}</p>
          <div className="rounded-2xl bg-white/[0.03] px-3.5 py-3">
            <p className="text-xs font-extrabold text-slate-100">{t('pf.privacy')}</p>
            <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{t('pf.privacyBody')}</p>
          </div>
          {boot?.demoMode ? (
            <p className="text-[11px] leading-relaxed text-amber-200/80">{t('common.demoBalanceNote')}</p>
          ) : null}
        </Card>
      </Section>

      <Button variant="danger" full loading={signingOut} onClick={doSignOut} icon={<LogOut className="h-4 w-4" />}>
        {t('pf.signOut')}
      </Button>
      <p className="pb-2 text-center text-[11px] leading-relaxed text-slate-500">{t('pf.signOutNote')}</p>
    </div>
  );
}
