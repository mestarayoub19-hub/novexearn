import type { ReactNode } from 'react';
import { Link, NavLink, Navigate, useLocation } from 'react-router-dom';
import { Home, Languages, ListChecks, PlayCircle, User, Users, Wallet, Zap } from 'lucide-react';
import { useApp } from '../lib/ctx';
import { money } from '../lib/format';
import { cx, FullSpinner } from './ui';

const TABS = [
  { to: '/', key: 'nav.home', icon: Home, end: true },
  { to: '/ads', key: 'nav.ads', icon: PlayCircle, end: false },
  { to: '/tasks', key: 'nav.tasks', icon: ListChecks, end: false },
  { to: '/referrals', key: 'nav.referrals', icon: Users, end: false },
  { to: '/wallet', key: 'nav.wallet', icon: Wallet, end: false },
];

export function Logo({ compact }: { compact?: boolean }) {
  return (
    <Link to="/" className="flex items-center gap-2.5">
      <div className="relative grid h-10 w-10 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-electric-600 via-electric-500 to-neon-500 shadow-[0_6px_20px_rgba(124,58,237,0.55)]">
        <Zap className="h-5 w-5 text-white" strokeWidth={2.6} />
        <span className="absolute -inset-1 -z-10 rounded-2xl bg-electric-500/40 blur-lg animate-glow" />
      </div>
      {!compact ? (
        <div className="leading-tight">
          <p className="text-base font-black tracking-wide text-white">
            NOVEX <span className="text-gradient">EARN</span>
          </p>
          <p className="text-[10px] font-semibold text-slate-400">REWARDS PLATFORM</p>
        </div>
      ) : null}
    </Link>
  );
}

export default function Layout({ children }: { children: ReactNode }) {
  const { me, booting, t, lang, toggleLang, boot } = useApp();
  const location = useLocation();

  if (booting) return <FullSpinner label={t('common.loading')} />;
  if (!me) return <Navigate to="/signin" replace state={{ from: location.pathname }} />;

  const balance = me.balances.available;

  return (
    <div className="min-h-screen">
      {/* top header */}
      <header className="sticky top-0 z-40 pt-safe">
        <div className="mx-auto flex w-full max-w-[560px] items-center justify-between gap-2 px-4 py-3 md:max-w-[720px]">
          <div className="flex items-center gap-2 rounded-2xl border border-electric-500/15 bg-navy-900/70 px-2 py-1.5 shadow-lg backdrop-blur-xl">
            <Logo />
          </div>
          <div className="flex items-center gap-2">
            <Link
              to="/wallet"
              className="flex items-center gap-1.5 rounded-2xl border border-electric-500/20 bg-navy-900/70 px-3 py-2 text-sm font-extrabold text-white shadow-lg backdrop-blur-xl transition active:scale-95"
            >
              <span className="text-gradient-gold">{money(balance)}</span>
            </Link>
            <button
              type="button"
              onClick={toggleLang}
              aria-label={t('pf.language')}
              className="flex h-10 items-center gap-1 rounded-2xl border border-electric-500/20 bg-navy-900/70 px-2.5 text-xs font-bold text-slate-200 shadow-lg backdrop-blur-xl transition active:scale-95"
            >
              <Languages className="h-4 w-4 text-electric-300" />
              {lang === 'ar' ? 'EN' : 'ع'}
            </button>
            <Link
              to="/profile"
              aria-label={t('nav.profile')}
              className={cx(
                'grid h-10 w-10 place-items-center overflow-hidden rounded-2xl border shadow-lg backdrop-blur-xl transition active:scale-95',
                location.pathname === '/profile'
                  ? 'border-electric-400 bg-electric-500/25'
                  : 'border-electric-500/20 bg-navy-900/70',
              )}
            >
              {me.user.photoUrl ? (
                <img src={me.user.photoUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <User className="h-4.5 w-4.5 text-electric-300" />
              )}
            </Link>
          </div>
        </div>
        {boot?.demoMode ? (
          <div className="mx-auto w-full max-w-[560px] px-4 md:max-w-[720px]">
            <div className="mb-1 flex items-center justify-center gap-1.5 rounded-full border border-amber-400/25 bg-amber-400/10 px-3 py-1 text-[10px] font-bold text-amber-300">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-400 animate-glow" />
              {t('common.demoBalanceNote')}
            </div>
          </div>
        ) : null}
      </header>

      {/* page content */}
      <main key={location.pathname} className="mx-auto w-full max-w-[560px] px-4 pb-nav pt-3 md:max-w-[720px] animate-rise">
        {children}
      </main>

      {/* bottom navigation */}
      <nav className="fixed inset-x-0 bottom-0 z-40 safe-bottom">
        <div className="pointer-events-none absolute inset-x-0 -top-10 h-16 bg-gradient-to-t from-navy-950/95 to-transparent" />
        <div className="relative mx-auto w-full max-w-[560px] px-3 pb-2 md:max-w-[720px]">
          <div className="glass flex items-center justify-between gap-1 rounded-[1.6rem] px-1.5 py-1.5">
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const active = tab.end ? location.pathname === tab.to : location.pathname.startsWith(tab.to);
              return (
                <NavLink
                  key={tab.to}
                  to={tab.to}
                  className={cx(
                    'relative flex flex-1 flex-col items-center gap-0.5 rounded-2xl px-1 py-2 text-[10px] font-bold transition',
                    active ? 'text-white' : 'text-slate-400 hover:text-slate-200',
                  )}
                >
                  {active ? (
                    <span className="absolute inset-0 -z-10 rounded-2xl bg-gradient-to-br from-electric-600/90 to-electric-500/60 shadow-[0_8px_20px_rgba(124,58,237,0.45)]" />
                  ) : null}
                  <Icon className={cx('h-5 w-5 transition', active && 'drop-shadow-[0_0_8px_rgba(196,181,253,0.8)]')} strokeWidth={active ? 2.5 : 2} />
                  <span className="truncate">{t(tab.key)}</span>
                </NavLink>
              );
            })}
          </div>
        </div>
      </nav>
    </div>
  );
}
