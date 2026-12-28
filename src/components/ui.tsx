import type { ButtonHTMLAttributes, ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { useApp } from '../lib/ctx';

export function cx(...parts: Array<string | false | null | undefined>) {
  return parts.filter(Boolean).join(' ');
}

/* ------------------------------- Button ------------------------------- */

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'neon' | 'ghost' | 'soft' | 'danger' | 'success';
  size?: 'lg' | 'md' | 'sm';
  loading?: boolean;
  icon?: ReactNode;
  full?: boolean;
};

const BTN_VARIANT: Record<string, string> = {
  primary: 'btn-primary',
  neon: 'btn-neon',
  ghost: 'btn-ghost',
  soft: 'btn-ghost border border-electric-500/25',
  danger: 'btn-danger',
  success: 'btn-success',
};

export function Button({ variant = 'primary', size = 'md', loading, icon, full, className, children, disabled, ...rest }: BtnProps) {
  return (
    <button
      type="button"
      className={cx(
        'btn',
        BTN_VARIANT[variant],
        size === 'sm' && 'btn-sm',
        size === 'lg' && 'min-h-[52px] text-base',
        full && 'w-full',
        className,
      )}
      disabled={Boolean(disabled) || Boolean(loading)}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 shrink-0 animate-spin" /> : icon}
      {children}
    </button>
  );
}

/* -------------------------------- Card -------------------------------- */

export function Card({
  children,
  className,
  onClick,
  glow,
}: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
  glow?: boolean;
}) {
  return (
    <div className={cx('card p-4', glow && 'glow-ring', className)} onClick={onClick}>
      {children}
    </div>
  );
}

/* ------------------------------- Badge -------------------------------- */

const BADGE_TONE: Record<string, string> = {
  purple: 'chip-purple',
  cyan: 'chip-cyan',
  green: 'chip-green',
  red: 'chip-red',
  amber: 'chip-amber',
  gray: 'chip-gray',
  violet: 'chip-purple',
  sky: 'chip-cyan',
  slate: 'chip-gray',
  rose: 'chip-red',
  emerald: 'chip-green',
};

export function Badge({
  children,
  tone = 'purple',
  icon,
  className,
}: {
  children: ReactNode;
  tone?: keyof typeof BADGE_TONE;
  icon?: ReactNode;
  className?: string;
}) {
  return (
    <span className={cx('chip', BADGE_TONE[tone] || BADGE_TONE.purple, className)}>
      {icon}
      {children}
    </span>
  );
}

/* ------------------------------- Section ------------------------------ */

export function Section({
  title,
  icon,
  action,
  children,
  className,
}: {
  title: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cx('space-y-3', className)}>
      <div className="flex items-center justify-between gap-2">
        <h2 className="section-title">
          {icon}
          {title}
        </h2>
        {action}
      </div>
      {children}
    </section>
  );
}

/* ------------------------------- Spinner ------------------------------ */

export function Spinner({ className }: { className?: string }) {
  return (
    <div className={cx('flex w-full items-center justify-center py-10', className)}>
      <Loader2 className="h-6 w-6 animate-spin text-electric-400" />
    </div>
  );
}

export function FullSpinner({ label }: { label?: string }) {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3">
      <div className="relative grid h-16 w-16 place-items-center rounded-2xl bg-gradient-to-br from-electric-600 to-neon-500 glow-ring animate-glow">
        <span className="text-2xl font-black text-white">N</span>
      </div>
      {label ? <p className="text-sm text-slate-300">{label}</p> : null}
      <Loader2 className="h-5 w-5 animate-spin text-electric-400" />
    </div>
  );
}

/* -------------------------------- Empty ------------------------------- */

export function Empty({ icon, title, text, action }: { icon?: ReactNode; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-electric-500/25 bg-navy-900/40 px-5 py-8 text-center">
      {icon ? <div className="grid h-12 w-12 place-items-center rounded-2xl bg-electric-500/12 text-electric-300">{icon}</div> : null}
      <p className="text-sm font-bold text-slate-100">{title}</p>
      {text ? <p className="max-w-xs text-xs leading-relaxed text-slate-400">{text}</p> : null}
      {action ? <div className="pt-2">{action}</div> : null}
    </div>
  );
}

/* -------------------------------- Sheet ------------------------------- */

export function Sheet({
  open,
  onClose,
  title,
  children,
  footer,
}: {
  open: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" role="dialog" aria-modal="true">
      <div className="absolute inset-0 bg-navy-950/75 backdrop-blur-sm" onClick={onClose} />
      <div className="card relative z-10 max-h-[88vh] w-full max-w-[520px] overflow-y-auto rounded-b-none rounded-t-3xl p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] animate-rise sm:rounded-3xl">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h3 className="text-base font-extrabold text-white">{title}</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="close"
            className="grid h-9 w-9 place-items-center rounded-xl bg-white/5 text-slate-300 transition hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        {children}
        {footer ? <div className="mt-4">{footer}</div> : null}
      </div>
    </div>
  );
}

/* -------------------------------- Field ------------------------------- */

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint ? <span className="mt-1.5 block text-[11px] leading-relaxed text-slate-400">{hint}</span> : null}
    </label>
  );
}

/* ------------------------------ Segmented ----------------------------- */

export function Segmented<T extends string>({
  value,
  onChange,
  options,
  className,
}: {
  value: T;
  onChange: (v: T) => void;
  options: Array<{ value: T; label: string }>;
  className?: string;
}) {
  return (
    <div className={cx('flex gap-1 rounded-2xl border border-electric-500/20 bg-navy-900/60 p-1', className)}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cx(
            'flex-1 whitespace-nowrap rounded-xl px-2 py-2 text-xs font-bold transition',
            value === o.value
              ? 'bg-gradient-to-br from-electric-600 to-electric-400 text-white shadow-[0_6px_18px_rgba(124,58,237,0.4)]'
              : 'text-slate-400 hover:text-slate-200',
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/* ----------------------------- ProgressBar ---------------------------- */

export function ProgressBar({ value, className }: { value: number; className?: string }) {
  const v = Math.max(0, Math.min(100, value));
  return (
    <div className={cx('h-2 w-full overflow-hidden rounded-full bg-white/8', className)}>
      <div
        className="h-full rounded-full bg-gradient-to-r from-electric-500 via-electric-400 to-neon-400 transition-[width] duration-500"
        style={{ width: `${v}%` }}
      />
    </div>
  );
}

/* ------------------------------ PageHead ------------------------------ */

export function PageHead({ title, subtitle, right }: { title: string; subtitle?: string; right?: ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-3 pb-1">
      <div className="min-w-0">
        <h1 className="text-xl font-black tracking-tight text-white">{title}</h1>
        {subtitle ? <p className="mt-1 text-xs leading-relaxed text-slate-400">{subtitle}</p> : null}
      </div>
      {right ? <div className="shrink-0">{right}</div> : null}
    </div>
  );
}

/* ------------------------------- Toasts ------------------------------- */

export function ToastHost() {
  const { toasts, dismissToast } = useApp();
  if (!toasts.length) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-3 z-[70] flex flex-col items-center gap-2 px-4">
      {toasts.map((item) => (
        <button
          key={item.id}
          type="button"
          onClick={() => dismissToast(item.id)}
          className={cx(
            'pointer-events-auto flex w-full max-w-sm items-center gap-2.5 rounded-2xl border px-4 py-3 text-start text-sm font-semibold shadow-2xl backdrop-blur-xl animate-pop',
            item.kind === 'success' && 'border-mint-400/40 bg-[#062b22]/95 text-mint-400',
            item.kind === 'error' && 'border-rose-400/40 bg-[#2b0712]/95 text-rose-400',
            item.kind === 'info' && 'border-electric-400/40 bg-navy-800/95 text-electric-300',
          )}
        >
          {item.kind === 'success' ? <CheckCircle2 className="h-5 w-5 shrink-0" /> : null}
          {item.kind === 'error' ? <AlertCircle className="h-5 w-5 shrink-0" /> : null}
          {item.kind === 'info' ? <Info className="h-5 w-5 shrink-0" /> : null}
          <span className="min-w-0 flex-1 leading-snug">{item.message}</span>
        </button>
      ))}
    </div>
  );
}
