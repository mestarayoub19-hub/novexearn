import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Gift, Languages, LineChart, Rocket, ShieldCheck, Sparkles, Zap } from 'lucide-react';
import { useApp } from '../lib/ctx';
import { errMsg } from '../lib/errors';
import { Button, FullSpinner } from '../components/ui';
import { haptic } from '../lib/telegram';

export default function SignIn() {
  const { me, booting, t, lang, toggleLang, signInDemo, pendingRef, toast, tgMode } = useApp();
  const [busy, setBusy] = useState(false);
  const navigate = useNavigate();
  const location = useLocation();
  const from = (location.state as { from?: string } | null)?.from || '/';

  if (booting) return <FullSpinner label={t('common.loading')} />;
  if (me) return <Navigate to="/" replace />;

  async function handleDemo() {
    if (busy) return;
    setBusy(true);
    try {
      await signInDemo();
      haptic('success');
      navigate(from, { replace: true });
    } catch (e) {
      haptic('error');
      toast('error', errMsg(e, lang));
      setBusy(false);
    }
  }

  const features = [
    { icon: <Gift className="h-4.5 w-4.5" />, title: t('signin.f1'), desc: t('signin.f1d') },
    { icon: <LineChart className="h-4.5 w-4.5" />, title: t('signin.f2'), desc: t('signin.f2d') },
    { icon: <ShieldCheck className="h-4.5 w-4.5" />, title: t('signin.f3'), desc: t('signin.f3d') },
    { icon: <Rocket className="h-4.5 w-4.5" />, title: t('signin.f4'), desc: t('signin.f4d') },
  ];

  return (
    <div className="relative flex min-h-screen flex-col overflow-hidden px-4 pt-safe">
      {/* decorative glow */}
      <div className="pointer-events-none absolute -top-28 start-1/2 h-72 w-72 -translate-x-1/2 rounded-full bg-electric-600/35 blur-[90px]" />
      <div className="pointer-events-none absolute bottom-10 end-0 h-56 w-56 rounded-full bg-neon-500/15 blur-[80px]" />

      <div className="relative z-10 mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center gap-6 py-8">
        <div className="flex items-center justify-between">
          <span className="chip chip-amber">
            <Sparkles className="h-3 w-3" />
            {t('common.demoBadge')}
          </span>
          <button
            type="button"
            onClick={toggleLang}
            className="flex items-center gap-1 rounded-full border border-electric-500/25 bg-navy-900/70 px-3 py-1.5 text-xs font-bold text-slate-200"
          >
            <Languages className="h-3.5 w-3.5 text-electric-300" />
            {lang === 'ar' ? 'English' : 'العربية'}
          </button>
        </div>

        {/* brand */}
        <div className="flex flex-col items-center text-center">
          <div className="relative mb-4 grid h-20 w-20 place-items-center rounded-[1.6rem] bg-gradient-to-br from-electric-600 via-electric-500 to-neon-500 shadow-[0_16px_44px_rgba(124,58,237,0.6)] animate-float">
            <Zap className="h-10 w-10 text-white" strokeWidth={2.5} />
            <span className="absolute -inset-2 -z-10 rounded-[2rem] bg-electric-500/40 blur-2xl animate-glow" />
          </div>
          <h1 className="text-3xl font-black tracking-wide text-white">
            NOVEX <span className="text-gradient">EARN</span>
          </h1>
          <p className="mt-1.5 text-sm font-semibold text-electric-300">{t('app.tagline')}</p>
        </div>

        {/* card */}
        <div className="card space-y-4 p-5">
          <div className="text-center">
            <h2 className="text-lg font-extrabold text-white">{t('signin.title')}</h2>
            <p className="mt-1 text-xs leading-relaxed text-slate-400">{t('signin.subtitle')}</p>
          </div>

          {pendingRef ? (
            <div className="flex items-center justify-center gap-1.5 rounded-2xl border border-mint-400/30 bg-mint-500/10 px-3 py-2 text-xs font-bold text-mint-400">
              <Gift className="h-4 w-4" />
              {t('signin.refApplied', { code: pendingRef })}
            </div>
          ) : null}

          <Button full loading={busy} onClick={handleDemo} icon={lang === 'ar' ? <ArrowLeft className="h-4 w-4" /> : <ArrowRight className="h-4 w-4" />}>
            {t('signin.demoBtn')}
          </Button>

          {tgMode ? (
            <p className="rounded-2xl bg-electric-500/10 px-3 py-2 text-center text-[11px] font-semibold text-electric-300">
              {t('signin.telegramAuto')}
            </p>
          ) : null}

          <p className="text-center text-[11px] leading-relaxed text-slate-500">{t('signin.demoNote')}</p>
        </div>

        {/* features */}
        <div className="grid grid-cols-2 gap-2.5">
          {features.map((f) => (
            <div key={f.title} className="glass-soft rounded-2xl p-3">
              <div className="mb-1.5 grid h-9 w-9 place-items-center rounded-xl bg-electric-500/15 text-electric-300">{f.icon}</div>
              <p className="text-[13px] font-extrabold text-white">{f.title}</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">{f.desc}</p>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-center gap-1.5 text-[11px] font-semibold text-slate-500">
          <ShieldCheck className="h-3.5 w-3.5 text-mint-400" />
          {t('signin.secured')}
        </div>
        <p className="text-center text-[10px] leading-relaxed text-slate-600">{t('signin.termsNote')}</p>
      </div>
    </div>
  );
}
