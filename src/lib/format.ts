export const MICROS = 1_000_000;

export type Lang = 'ar' | 'en';

const usdFmt = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const intFmt = new Intl.NumberFormat('en-US');

/** Formats micro-units (1 USD = 1,000,000) as "$12.34". Demo ledger values are USD-pegged demo credits. */
export function money(micros: number, opts: { sign?: boolean; decimals?: number } = {}) {
  const value = (Number(micros) || 0) / MICROS;
  const frac = opts.decimals ?? (Math.abs(value) >= 1000 ? 2 : 2);
  const abs = Math.abs(value);
  let num: string;
  if (frac === 2) num = usdFmt.format(abs);
  else num = abs.toFixed(frac);
  const sign = value < 0 ? '−' : opts.sign ? '+' : '';
  return `${sign}$${num}`;
}

/** Formats micro-units without the $ sign. */
export function moneyNum(micros: number) {
  return usdFmt.format(Math.abs(Number(micros) || 0) / MICROS);
}

/** Whole dollars+cents from a text input (e.g. "0.50") into micro-units. Returns null when invalid. */
export function parseUsd(text: string): number | null {
  const cleaned = String(text).replace(/[,\s$]/g, '');
  if (!/^\d+(\.\d{1,6})?$/.test(cleaned)) return null;
  const [whole, frac = ''] = cleaned.split('.');
  const fracPadded = (frac + '000000').slice(0, 6);
  return Number(whole) * MICROS + Number(fracPadded);
}

export function fmtInt(n: number) {
  return intFmt.format(Number(n) || 0);
}

export function fmtDate(iso: string | null | undefined, lang: Lang = 'ar') {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const locale = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(d);
}

export function fmtDay(iso: string | null | undefined, lang: Lang = 'ar') {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  const locale = lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
  return new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'long', year: 'numeric' }).format(d);
}

export function timeAgo(iso: string | null | undefined, lang: Lang = 'ar') {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const diff = Math.max(0, Date.now() - then);
  const mins = Math.floor(diff / 60_000);
  const hours = Math.floor(mins / 60);
  const days = Math.floor(hours / 24);
  if (lang === 'en') {
    if (mins < 1) return 'just now';
    if (mins < 60) return `${mins}m ago`;
    if (hours < 24) return `${hours}h ago`;
    return `${days}d ago`;
  }
  if (mins < 1) return 'الآن';
  if (mins < 60) return `قبل ${mins} د`;
  if (hours < 24) return `قبل ${hours} س`;
  return `قبل ${days} يوم`;
}

export function mmss(totalSeconds: number) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

export function hms(totalSeconds: number) {
  const s = Math.max(0, Math.ceil(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return mmss(s);
}

export function shortHash(str: string, head = 6, tail = 4) {
  if (!str) return '';
  if (str.length <= head + tail + 1) return str;
  return `${str.slice(0, head)}…${str.slice(-tail)}`;
}

export function pct(current: number, total: number) {
  if (!total) return 0;
  return Math.max(0, Math.min(100, Math.round((current / total) * 100)));
}
