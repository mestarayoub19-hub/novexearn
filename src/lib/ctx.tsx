import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError } from './api';
import { translate, type Lang } from './i18n';
import { getTelegram, initTelegram, isTelegramEnvironment } from './telegram';

/* ----------------------------- API types ----------------------------- */

export interface LedgerTx {
  id: number;
  type: 'checkin' | 'ad' | 'task' | 'referral' | 'withdrawal_hold' | 'withdrawal_refund' | 'withdrawal_paid' | 'admin_credit' | 'admin_debit' | string;
  bucket: 'available' | 'pending' | 'withdrawn' | string;
  amount: number;
  note: string | null;
  createdAt?: string;
  created_at?: string;
}

export interface Balances {
  available: number;
  pending: number;
  withdrawn: number;
}

export interface Rewards {
  checkin: number;
  ad: number;
  referral: number;
  adDailyLimit: number;
  adCooldownSeconds: number;
  referralQualifyTasks: number;
  adsEnabled: boolean;
}

export interface MethodMeta {
  id: 'usdt_trc20' | 'paypal' | 'mobile_credit' | string;
  min: number;
  enabled: boolean;
}

export interface Capabilities {
  adsProviderConnected: boolean;
  adProviderName: string;
  paymentIntegration: boolean;
  paymentProvider: string;
  paypalConfigured: boolean;
  adminPasswordConfigured: boolean;
  telegramConfigured?: boolean;
}

export interface PublicUser {
  id: number;
  username: string | null;
  firstName: string | null;
  lastName: string | null;
  displayName: string;
  photoUrl: string | null;
  lang: Lang;
  status: string;
  referralCode?: string;
  referral_code?: string;
  createdAt?: string;
  telegramId?: string | null;
}

export interface MeData {
  user: PublicUser;
  balances: Balances;
  todayEarned: number;
  streak: number;
  checkedToday: boolean;
  nextResetAt: string;
  totalCompletedTasks: number;
  pendingSubmissions: number;
  openWithdrawals: number;
  recent: LedgerTx[];
  capabilities: Capabilities;
  rewards: Rewards;
  referral: { code: string; link: string };
  withdrawals: MethodMeta[];
}

export interface BootData {
  app: string;
  demoMode: boolean;
  capabilities: Capabilities;
  rewards: Rewards;
  withdrawals: MethodMeta[];
  adProviderLabel: string;
  demoAdminPasscode: string | null;
}

export type ToastKind = 'success' | 'error' | 'info';
export interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface AppContextValue {
  booting: boolean;
  boot: BootData | null;
  me: MeData | null;
  meLoading: boolean;
  lang: Lang;
  dir: 'rtl' | 'ltr';
  setLang: (lang: Lang) => void;
  toggleLang: () => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
  /** Pick the localized variant of an API text pair (e.g. titleAr / titleEn). */
  loc: (ar: string | null | undefined, en: string | null | undefined) => string;
  refreshMe: (silent?: boolean) => Promise<MeData | null>;
  signInDemo: () => Promise<void>;
  signOut: () => Promise<void>;
  tgMode: boolean;
  authError: string | null;
  clearAuthError: () => void;
  toasts: ToastItem[];
  toast: (kind: ToastKind, message: string) => void;
  dismissToast: (id: number) => void;
  pendingRef: string | null;
  clearPendingRef: () => void;
  applyReferralFromUrl: () => void;
}

const AppContext = createContext<AppContextValue | null>(null);

const LANG_KEY = 'novex.lang';
const REF_KEY = 'novex.ref';
const DEVICE_KEY = 'novex.device';

function readStoredLang(): Lang {
  try {
    const v = localStorage.getItem(LANG_KEY);
    if (v === 'en' || v === 'ar') return v;
  } catch {
    /* storage blocked */
  }
  return 'ar';
}

function normalizeRef(raw: string | null | undefined) {
  if (!raw) return null;
  const v = String(raw).trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
  return v.length >= 4 && v.length <= 16 ? v : null;
}

function deviceId() {
  try {
    let v = localStorage.getItem(DEVICE_KEY);
    if (!v) {
      v = 'd' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem(DEVICE_KEY, v);
    }
    return v;
  } catch {
    return null;
  }
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [boot, setBoot] = useState<BootData | null>(null);
  const [me, setMe] = useState<MeData | null>(null);
  const [booting, setBooting] = useState(true);
  const [meLoading, setMeLoading] = useState(false);
  const [lang, setLangState] = useState<Lang>(readStoredLang);
  const [authError, setAuthError] = useState<string | null>(null);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [pendingRef, setPendingRef] = useState<string | null>(() => {
    try {
      return normalizeRef(localStorage.getItem(REF_KEY));
    } catch {
      return null;
    }
  });
  const toastSeq = useRef(1);
  const tgInitTried = useRef(false);
  const tgMode = useMemo(() => isTelegramEnvironment(), []);

  /* ---- language + document direction ---- */
  useEffect(() => {
    const dir: 'rtl' | 'ltr' = lang === 'ar' ? 'rtl' : 'ltr';
    document.documentElement.lang = lang;
    document.documentElement.dir = dir;
    try {
      localStorage.setItem(LANG_KEY, lang);
    } catch {
      /* ignore */
    }
  }, [lang]);

  const setLang = useCallback((next: Lang) => {
    setLangState(next);
    if (me) {
      api('/api/me', { method: 'PATCH', body: { lang: next } }).catch(() => {});
    }
  }, [me]);

  const toggleLang = useCallback(() => setLang(lang === 'ar' ? 'en' : 'ar'), [lang, setLang]);

  /* ---- toasts ---- */
  const dismissToast = useCallback((id: number) => {
    setToasts((list) => list.filter((x) => x.id !== id));
  }, []);

  const toast = useCallback((kind: ToastKind, message: string) => {
    const id = toastSeq.current++;
    setToasts((list) => [...list.slice(-2), { id, kind, message }]);
    window.setTimeout(() => {
      setToasts((list) => list.filter((x) => x.id !== id));
    }, 3600);
  }, []);

  /* ---- translator ---- */
  const t = useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(lang, key, vars),
    [lang],
  );

  const loc = useCallback(
    (ar: string | null | undefined, en: string | null | undefined) => {
      if (lang === 'ar') return ar || en || '';
      return en || ar || '';
    },
    [lang],
  );

  /* ---- referral capture ---- */
  const captureRef = useCallback((codeRaw: string | null) => {
    const code = normalizeRef(codeRaw);
    if (!code) return;
    try {
      localStorage.setItem(REF_KEY, code);
    } catch {
      /* ignore */
    }
    setPendingRef(code);
  }, []);

  const applyReferralFromUrl = useCallback(() => {
    try {
      const path = window.location.pathname;
      const m = path.match(/^\/r\/([A-Za-z0-9_-]+)/);
      if (m) {
        captureRef(m[1]);
        return;
      }
      const q = new URLSearchParams(window.location.search).get('ref') || new URLSearchParams(window.location.search).get('start');
      if (q) captureRef(q);
    } catch {
      /* ignore */
    }
  }, [captureRef]);

  const clearPendingRef = useCallback(() => {
    try {
      localStorage.removeItem(REF_KEY);
    } catch {
      /* ignore */
    }
    setPendingRef(null);
  }, []);

  /* ---- data loading ---- */
  const refreshMe = useCallback(async (silent = false): Promise<MeData | null> => {
    if (!silent) setMeLoading(true);
    try {
      const data = await api<MeData>('/api/me');
      setMe(data);
      setAuthError(null);
      // Adopt the account language on first load only when the user has no local preference yet.
      if (!me) {
        let local: string | null = null;
        try {
          local = localStorage.getItem(LANG_KEY);
        } catch {
          /* ignore */
        }
        if (!local && data.user?.lang) setLangState(data.user.lang);
      }
      return data;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setMe(null);
        return null;
      }
      if (err instanceof ApiError && err.code === 'account_banned') {
        setMe(null);
        setAuthError(t('common.error'));
        return null;
      }
      return null;
    } finally {
      setMeLoading(false);
    }
  }, [me, t]);

  const signInDemo = useCallback(async () => {
    applyReferralFromUrl();
    let ref: string | null = pendingRef;
    if (!ref) {
      try {
        ref = normalizeRef(localStorage.getItem(REF_KEY));
      } catch {
        ref = null;
      }
    }
    await api('/api/auth/demo', {
      method: 'POST',
      body: { lang, ref: ref || undefined, device: deviceId() || undefined },
    });
    clearPendingRef();
    const data = await refreshMe();
    if (data) {
      try {
        localStorage.removeItem(LANG_KEY);
      } catch {
        /* ignore */
      }
    }
  }, [applyReferralFromUrl, pendingRef, clearPendingRef, lang, refreshMe]);

  const signOut = useCallback(async () => {
    try {
      await api('/api/auth/logout', { method: 'POST', body: { scope: 'user' } });
    } catch {
      /* ignore */
    }
    setMe(null);
  }, []);

  /* ---- boot sequence ---- */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      initTelegram();
      applyReferralFromUrl();
      try {
        const b = await api<BootData>('/api/bootstrap');
        if (!cancelled) setBoot(b);
      } catch {
        /* keep null; screens still work with fallbacks */
      }
      let data: MeData | null = null;
      try {
        data = await api<MeData>('/api/me');
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          // Try Telegram silent sign-in when inside the Telegram client.
          const tg = getTelegram();
          if (tg?.initData && !tgInitTried.current) {
            tgInitTried.current = true;
            try {
              await api('/api/auth/telegram', { method: 'POST', body: { initData: tg.initData } });
              data = await api<MeData>('/api/me');
            } catch (e2) {
              if (e2 instanceof ApiError && e2.code === 'account_banned') setAuthError(t('common.error'));
              data = null;
            }
          }
        } else if (err instanceof ApiError && err.code === 'account_banned') {
          setAuthError(t('common.error'));
        }
      }
      if (cancelled) return;
      if (data) {
        setMe(data);
        let local: string | null = null;
        try {
          local = localStorage.getItem(LANG_KEY);
        } catch {
          /* ignore */
        }
        if (!local && data.user?.lang) setLangState(data.user.lang);
      }
      setBooting(false);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      booting,
      boot,
      me,
      meLoading,
      lang,
      dir: lang === 'ar' ? 'rtl' : 'ltr',
      setLang,
      toggleLang,
      t,
      loc,
      refreshMe,
      signInDemo,
      signOut,
      tgMode,
      authError,
      clearAuthError: () => setAuthError(null),
      toasts,
      toast,
      dismissToast,
      pendingRef,
      clearPendingRef,
      applyReferralFromUrl,
    }),
    [booting, boot, me, meLoading, lang, setLang, toggleLang, t, loc, refreshMe, signInDemo, signOut, tgMode, authError, toasts, toast, dismissToast, pendingRef, clearPendingRef, applyReferralFromUrl],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}

/** Time left until the daily reset timestamp, refreshed every second. */
export function useCountdown(targetIso: string | null | undefined) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [targetIso]);
  if (!targetIso) return 0;
  const until = new Date(targetIso).getTime();
  if (Number.isNaN(until)) return 0;
  return Math.max(0, Math.floor((until - now) / 1000));
}
