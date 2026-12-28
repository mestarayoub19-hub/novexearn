import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  BadgeCheck,
  Ban,
  Banknote,
  Check,
  FileCheck,
  Flag,
  Gauge,
  ListChecks,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { errMsg } from '../lib/errors';
import { useApp } from '../lib/ctx';
import { MICROS, fmtDate, money, parseUsd } from '../lib/format';
import type { Capabilities, MethodMeta, Rewards } from '../lib/ctx';
import { Logo } from '../components/Layout';
import { Badge, Button, Card, Empty, Field, FullSpinner, PageHead, ProgressBar, Section, Segmented, Sheet } from '../components/ui';

type TabId = 'overview' | 'users' | 'tasks' | 'submissions' | 'withdrawals' | 'fraud' | 'settings';

interface Balances { available: number; pending: number; withdrawn: number }

interface AdminUser {
  id: number; username: string | null; telegramId: number | null; displayName: string; referralCode: string;
  lang: string; status: string; createdAt: string; lastSeenAt: string | null; balances: Balances; flags: number;
}

interface TaskRow {
  id: number; type: 'social' | 'app'; titleAr: string; titleEn: string; descAr: string; descEn: string;
  proofHintAr: string; proofHintEn: string; reward: number; isDemo: boolean; active: boolean; sort: number;
}

interface SubRow {
  id: number; taskId: number; userId: number; status: string; proofText: string; proofUrl: string | null;
  reviewNote: string | null; createdAt: string; reviewedAt: string | null; userName: string; userStatus: string;
  taskTitleAr: string; taskTitleEn: string; taskType: string; reward: number; userFlags: number;
}

interface WdRow {
  id: number; userId: number; method: string; destination: string; amount: number; status: string;
  note: string | null; payoutRef: string | null; createdAt: string; updatedAt: string; userName: string; userStatus: string;
}

interface FraudFlag {
  id: number; userId: number | null; userName: string | null; kind: string; detail: string;
  severity: string; createdAt: string; resolved: boolean;
}

interface Overview {
  users: { total: number; banned: number; demo: number; today: number };
  pendingSubmissions: number; pendingWithdrawals: number;
  ledger: { available: number; pending: number; withdrawn: number; creditedToday: number };
  unresolvedFlags: number; activeTasks: number;
}

interface SettingsShape {
  rewards: Rewards & { adCooldownSeconds: number; referralQualifyTasks: number };
  withdrawals: Record<string, { min: number; enabled: boolean }>;
  antiFraud: { duplicateProof: boolean; maxOpenWithdrawals: number; requireApprovedTasksForWithdraw: number; maxDemoAccountsPerDevice: number };
  ads: { providerName: string };
}

interface AdminEnv {
  adsPostbackUrl: string; adsPostbackSignature: string; adProviderUrlConfigured: boolean; adProviderSecretConfigured: boolean;
  telegramBotTokenConfigured: boolean; paymentProvider: string | null; adminPasswordConfigured: boolean;
}

interface SettingsResp { settings: SettingsShape; capabilities: Capabilities; env: AdminEnv }

interface AdminSession { ok: boolean; demoPasscode?: string; capabilities?: Capabilities }

const usdStr = (micros: number) => String(Number((micros / MICROS).toFixed(4)));
const toMicros = (text: string): number | null => parseUsd(text);
const signedMicros = (text: string): number | null => {
  const s = text.trim();
  const neg = s.startsWith('-');
  const abs = toMicros(neg ? s.slice(1) : s.startsWith('+') ? s.slice(1) : s);
  if (abs === null) return null;
  if (neg) return abs === 0 ? null : -abs;
  return abs;
};

const TABS: { id: TabId; key: string; icon: typeof Gauge }[] = [
  { id: 'overview', key: 'admin.tabOverview', icon: Gauge },
  { id: 'users', key: 'admin.tabUsers', icon: Users },
  { id: 'tasks', key: 'admin.tabTasks', icon: ListChecks },
  { id: 'submissions', key: 'admin.tabSubmissions', icon: FileCheck },
  { id: 'withdrawals', key: 'admin.tabWithdrawals', icon: Banknote },
  { id: 'fraud', key: 'admin.tabFraud', icon: ShieldAlert },
  { id: 'settings', key: 'admin.tabSettings', icon: SlidersHorizontal },
];

const KIND_KEYS: Record<string, string> = {
  duplicate_proof: 'admin.fraudKind_duplicate_proof',
  multi_device: 'admin.fraudKind_multi_device',
  many_withdrawals: 'admin.fraudKind_many_withdrawals',
  shared_proof: 'admin.fraudKind_shared_proof',
  other: 'admin.fraudKind_other',
};

const METHOD_KEYS: Record<string, string> = {
  usdt_trc20: 'wd.mUsdt', paypal: 'wd.mPaypal', mobile_credit: 'wd.mMobile',
};

const WD_STATUS_KEYS: Record<string, string> = {
  pending: 'wd.stPending', approved: 'wd.stApproved', paid: 'wd.stPaid', rejected: 'wd.stRejected',
};

export default function Admin() {
  const { t, lang, loc, toast, boot } = useApp();

  const [session, setSession] = useState<'checking' | 'out' | 'in'>('checking');
  const [demoPasscode, setDemoPasscode] = useState<string>(boot?.demoAdminPasscode || '');
  const [caps, setCaps] = useState<Capabilities | null>(null);
  const [passcode, setPasscode] = useState('');
  const [loginErr, setLoginErr] = useState('');
  const [loggingIn, setLoggingIn] = useState(false);

  const [tab, setTab] = useState<TabId>('overview');
  const [loading, setLoading] = useState(false);

  const [ov, setOv] = useState<Overview | null>(null);
  const [settingsResp, setSettingsResp] = useState<SettingsResp | null>(null);
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [uq, setUq] = useState('');
  const [tasks, setTasks] = useState<TaskRow[] | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [subs, setSubs] = useState<SubRow[] | null>(null);
  const [subFilter, setSubFilter] = useState('pending');
  const [wds, setWds] = useState<WdRow[] | null>(null);
  const [wdFilter, setWdFilter] = useState('pending');
  const [wdCaps, setWdCaps] = useState<Capabilities | null>(null);
  const [flags, setFlags] = useState<FraudFlag[] | null>(null);

  const [taskForm, setTaskForm] = useState<TaskRow | null>(null);
  const [taskSheetOpen, setTaskSheetOpen] = useState(false);
  const [taskSaving, setTaskSaving] = useState(false);
  const [adjustUser, setAdjustUser] = useState<AdminUser | null>(null);
  const [adjAmount, setAdjAmount] = useState('');
  const [adjNote, setAdjNote] = useState('');
  const [adjSaving, setAdjSaving] = useState(false);
  const [reviewNotes, setReviewNotes] = useState<Record<number, string>>({});
  const [wdNotes, setWdNotes] = useState<Record<number, string>>({});
  const [wdRefs, setWdRefs] = useState<Record<number, string>>({});
  const [wdLive, setWdLive] = useState<Record<number, boolean>>({});
  const [busyId, setBusyId] = useState<string>('');

  const [sform, setSform] = useState<Record<string, string>>({});
  const [sbool, setSbool] = useState<Record<string, boolean>>({});
  const [sSaving, setSSaving] = useState(false);

  const handleAuthError = useCallback(
    (e: unknown) => {
      if (e instanceof ApiError && (e.status === 401 || e.status === 403)) {
        setSession('out');
        toast('error', t('admin.sessionExpired'));
        return true;
      }
      return false;
    },
    [t, toast],
  );

  /* ----------------------- session check ----------------------- */
  useEffect(() => {
    let alive = true;
    api<AdminSession>('/api/admin/session')
      .then((r) => {
        if (!alive) return;
        if (r.demoPasscode) setDemoPasscode(r.demoPasscode);
        if (r.capabilities) setCaps(r.capabilities);
        setSession('in');
      })
      .catch(() => alive && setSession('out'));
    return () => {
      alive = false;
    };
  }, []);

  async function doLogin(e: React.FormEvent) {
    e.preventDefault();
    if (!passcode.trim()) return;
    setLoggingIn(true);
    setLoginErr('');
    try {
      await api('/api/auth/admin', { method: 'POST', body: { passcode: passcode.trim() } });
      setPasscode('');
      setSession('in');
    } catch (err) {
      setLoginErr(errMsg(err, lang));
    } finally {
      setLoggingIn(false);
    }
  }

  async function doAdminLogout() {
    try {
      await api('/api/auth/signout', { method: 'POST', body: { scope: 'admin' } });
    } catch {
      /* ignore */
    }
    setSession('out');
  }

  /* ----------------------- loaders ----------------------- */
  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [o, s] = await Promise.all([api<Overview>('/api/admin/overview'), api<SettingsResp>('/api/admin/settings')]);
      setOv(o);
      setSettingsResp(s);
    } catch (e) {
      handleAuthError(e);
    } finally {
      setLoading(false);
    }
  }, [handleAuthError]);

  const loadUsers = useCallback(
    async (q: string) => {
      setLoading(true);
      try {
        const r = await api<{ users: AdminUser[] }>(`/api/admin/users?q=${encodeURIComponent(q)}`);
        setUsers(r.users);
      } catch (e) {
        handleAuthError(e);
      } finally {
        setLoading(false);
      }
    },
    [handleAuthError],
  );

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api<{ tasks: TaskRow[] }>('/api/admin/tasks');
      setTasks(r.tasks);
    } catch (e) {
      handleAuthError(e);
    } finally {
      setLoading(false);
    }
  }, [handleAuthError]);

  const loadSubs = useCallback(
    async (status: string) => {
      setLoading(true);
      try {
        const qs = status === 'all' ? '' : `?status=${status}`;
        const r = await api<{ submissions: SubRow[] }>(`/api/admin/submissions${qs}`);
        setSubs(r.submissions);
      } catch (e) {
        handleAuthError(e);
      } finally {
        setLoading(false);
      }
    },
    [handleAuthError],
  );

  const loadWds = useCallback(
    async (status: string) => {
      setLoading(true);
      try {
        const r = await api<{ withdrawals: WdRow[]; capabilities: Capabilities }>(`/api/admin/withdrawals?status=${status}`);
        setWds(r.withdrawals);
        setWdCaps(r.capabilities);
      } catch (e) {
        handleAuthError(e);
      } finally {
        setLoading(false);
      }
    },
    [handleAuthError],
  );

  const loadFraud = useCallback(async () => {
    setLoading(true);
    try {
      const r = await api<{ flags: FraudFlag[]; antiFraud: SettingsShape['antiFraud'] }>('/api/admin/fraud');
      setFlags(r.flags);
    } catch (e) {
      handleAuthError(e);
    } finally {
      setLoading(false);
    }
  }, [handleAuthError]);

  const reloadTab = useCallback(() => {
    if (tab === 'overview') void loadOverview();
    else if (tab === 'users') void loadUsers(uq);
    else if (tab === 'tasks') void loadTasks();
    else if (tab === 'submissions') void loadSubs(subFilter);
    else if (tab === 'withdrawals') void loadWds(wdFilter);
    else if (tab === 'fraud') void loadFraud();
    else if (tab === 'settings') void loadOverview();
  }, [tab, uq, subFilter, wdFilter, loadOverview, loadUsers, loadTasks, loadSubs, loadWds, loadFraud]);

  useEffect(() => {
    if (session !== 'in') return;
    reloadTab();
  }, [session, tab, subFilter, wdFilter, reloadTab]);

  /* users search debounce */
  useEffect(() => {
    if (session !== 'in' || tab !== 'users') return;
    const id = window.setTimeout(() => void loadUsers(uq), 350);
    return () => window.clearTimeout(id);
  }, [uq, session, tab, loadUsers]);

  /* initial settings form */
  useEffect(() => {
    if (!settingsResp) return;
    const s = settingsResp.settings;
    setSform({
      checkin: usdStr(s.rewards.checkin),
      ad: usdStr(s.rewards.ad),
      referral: usdStr(s.rewards.referral),
      adDailyLimit: String(s.rewards.adDailyLimit),
      adCooldownSeconds: String(s.rewards.adCooldownSeconds),
      referralQualifyTasks: String(s.rewards.referralQualifyTasks),
      minUsdt: usdStr(s.withdrawals.usdt_trc20?.min ?? 0),
      minPaypal: usdStr(s.withdrawals.paypal?.min ?? 0),
      minMobile: usdStr(s.withdrawals.mobile_credit?.min ?? 0),
      maxOpenWithdrawals: String(s.antiFraud.maxOpenWithdrawals),
      requireApprovedTasksForWithdraw: String(s.antiFraud.requireApprovedTasksForWithdraw),
      maxDemoAccountsPerDevice: String(s.antiFraud.maxDemoAccountsPerDevice),
      providerName: s.ads.providerName || '',
    });
    setSbool({
      adsEnabled: s.rewards.adsEnabled,
      enUsdt: s.withdrawals.usdt_trc20?.enabled ?? true,
      enPaypal: s.withdrawals.paypal?.enabled ?? true,
      enMobile: s.withdrawals.mobile_credit?.enabled ?? true,
      duplicateProof: s.antiFraud.duplicateProof,
    });
  }, [settingsResp]);

  /* ----------------------- actions ----------------------- */
  function openTaskSheet(task: TaskRow | null) {
    setTaskForm(
      task ?? {
        id: 0, type: 'social', titleAr: '', titleEn: '', descAr: '', descEn: '', proofHintAr: '', proofHintEn: '',
        reward: 10 * MICROS, isDemo: true, active: true, sort: 100,
      },
    );
    setTaskSheetOpen(true);
  }

  async function saveTask(e: React.FormEvent) {
    e.preventDefault();
    if (!taskForm) return;
    if (!taskForm.titleAr.trim() || !taskForm.titleEn.trim()) return;
    const reward = toMicros(String(taskForm.reward)) ?? 0;
    setTaskSaving(true);
    try {
      const body = {
        type: taskForm.type, titleAr: taskForm.titleAr, titleEn: taskForm.titleEn, descAr: taskForm.descAr,
        descEn: taskForm.descEn, proofHintAr: taskForm.proofHintAr, proofHintEn: taskForm.proofHintEn,
        reward, sort: Number(taskForm.sort) || 0, active: taskForm.active, isDemo: taskForm.isDemo,
      };
      if (taskForm.id) await api(`/api/admin/tasks/${taskForm.id}`, { method: 'PATCH', body });
      else await api('/api/admin/tasks', { method: 'POST', body });
      toast('success', t(taskForm.id ? 'admin.taskUpdated' : 'admin.taskCreated'));
      setTaskSheetOpen(false);
      void loadTasks();
    } catch (err) {
      if (!handleAuthError(err)) toast('error', errMsg(err, lang));
    } finally {
      setTaskSaving(false);
    }
  }

  async function toggleTaskActive(task: TaskRow) {
    setBusyId(`task:${task.id}`);
    try {
      await api(`/api/admin/tasks/${task.id}`, { method: 'PATCH', body: { active: !task.active } });
      toast('success', t(task.active ? 'admin.taskArchived' : 'admin.taskRestored'));
      void loadTasks();
    } catch (err) {
      if (!handleAuthError(err)) toast('error', errMsg(err, lang));
    } finally {
      setBusyId('');
    }
  }

  async function toggleBan(u: AdminUser) {
    setBusyId(`user:${u.id}`);
    try {
      const ban = u.status !== 'banned';
      await api(`/api/admin/users/${u.id}/${ban ? 'ban' : 'unban'}`, { method: 'POST', body: {} });
      toast('success', t(ban ? 'admin.banSuccess' : 'admin.unbanSuccess'));
      void loadUsers(uq);
    } catch (err) {
      if (!handleAuthError(err)) toast('error', errMsg(err, lang));
    } finally {
      setBusyId('');
    }
  }

  async function applyAdjust(e: React.FormEvent) {
    e.preventDefault();
    if (!adjustUser) return;
    const delta = signedMicros(adjAmount);
    if (delta === null || !adjNote.trim()) return;
    setAdjSaving(true);
    try {
      await api(`/api/admin/users/${adjustUser.id}/balance`, { method: 'POST', body: { delta, note: adjNote.trim() } });
      toast('success', t('admin.adjustSuccess'));
      setAdjustUser(null);
      setAdjAmount('');
      setAdjNote('');
      void loadUsers(uq);
    } catch (err) {
      if (!handleAuthError(err)) toast('error', errMsg(err, lang));
    } finally {
      setAdjSaving(false);
    }
  }

  async function reviewSub(sub: SubRow, action: 'approve' | 'reject') {
    const note = (reviewNotes[sub.id] || '').trim();
    if (action === 'reject' && !note) {
      toast('error', t('admin.reviewNotePh'));
      return;
    }
    setBusyId(`sub:${sub.id}`);
    try {
      const r = await api<{ credited: number }>(`/api/admin/submissions/${sub.id}/review`, {
        method: 'POST',
        body: { action, note },
      });
      toast('success', action === 'approve' ? t('admin.approveSuccess').replace('{amount}', money(r.credited || sub.reward)) : t('admin.rejectSuccess'));
      setReviewNotes((m) => ({ ...m, [sub.id]: '' }));
      void loadSubs(subFilter);
    } catch (err) {
      if (!handleAuthError(err)) toast('error', errMsg(err, lang));
    } finally {
      setBusyId('');
    }
  }

  async function reviewWd(wd: WdRow, action: 'approve' | 'reject' | 'paid') {
    const note = (wdNotes[wd.id] || '').trim();
    const payoutRef = (wdRefs[wd.id] || '').trim();
    if (action === 'reject' && !note) {
      toast('error', t('admin.wRejectNotePh'));
      return;
    }
    if (action === 'paid' && !payoutRef) {
      toast('error', t('admin.wPayoutRefPh'));
      return;
    }
    const live = daCapsLive(wdCaps) && wd.method === 'paypal' && Boolean(wdLive[wd.id]);
    setBusyId(`wd:${wd.id}`);
    try {
      const body: Record<string, unknown> = { action, note };
      if (action === 'paid') {
        body.payoutRef = payoutRef;
        body.executeLive = live;
      }
      await api(`/api/admin/withdrawals/${wd.id}`, { method: 'POST', body });
      toast(
        'success',
        action === 'reject'
          ? t('admin.wRejectSuccess')
          : action === 'approve'
            ? t('admin.wApproveSuccess')
            : live
              ? t('admin.wLiveSuccess')
              : t('admin.wPaidSuccess'),
      );
      void loadWds(wdFilter);
    } catch (err) {
      if (!handleAuthError(err)) toast('error', errMsg(err, lang));
    } finally {
      setBusyId('');
    }
  }

  async function resolveFlag(f: FraudFlag) {
    setBusyId(`flag:${f.id}`);
    try {
      await api(`/api/admin/fraud/${f.id}/resolve`, { method: 'POST', body: {} });
      toast('success', t('admin.fraudResolvedToast'));
      void loadFraud();
    } catch (err) {
      if (!handleAuthError(err)) toast('error', errMsg(err, lang));
    } finally {
      setBusyId('');
    }
  }

  async function saveSettings(e: React.FormEvent) {
    e.preventDefault();
    const num = (k: string) => Number(sform[k]);
    const checkin = toMicros(sform.checkin || '');
    const ad = toMicros(sform.ad || '');
    const referral = toMicros(sform.referral || '');
    const minUsdt = toMicros(sform.minUsdt || '');
    const minPaypal = toMicros(sform.minPaypal || '');
    const minMobile = toMicros(sform.minMobile || '');
    if (checkin === null || ad === null || referral === null || minUsdt === null || minPaypal === null || minMobile === null) {
      toast('error', t('common.invalidAmount'));
      return;
    }
    setSSaving(true);
    try {
      const body = {
        rewards: {
          checkin, ad, referral,
          adDailyLimit: num('adDailyLimit'),
          adCooldownSeconds: num('adCooldownSeconds'),
          referralQualifyTasks: num('referralQualifyTasks'),
          adsEnabled: Boolean(sbool.adsEnabled),
        },
        withdrawals: {
          usdt_trc20: { min: minUsdt, enabled: Boolean(sbool.enUsdt) },
          paypal: { min: minPaypal, enabled: Boolean(sbool.enPaypal) },
          mobile_credit: { min: minMobile, enabled: Boolean(sbool.enMobile) },
        },
        antiFraud: {
          duplicateProof: Boolean(sbool.duplicateProof),
          maxOpenWithdrawals: num('maxOpenWithdrawals'),
          requireApprovedTasksForWithdraw: num('requireApprovedTasksForWithdraw'),
          maxDemoAccountsPerDevice: num('maxDemoAccountsPerDevice'),
        },
        ads: { providerName: (sform.providerName || '').trim() },
      };
      const r = await api<SettingsResp>('/api/admin/settings', { method: 'PATCH', body });
      setSettingsResp((prev) => (prev ? { ...prev, settings: r.settings ?? r.settings } : prev));
      toast('success', t('admin.settingsSaved'));
      void loadOverview();
    } catch (err) {
      if (!handleAuthError(err)) toast('error', errMsg(err, lang));
    } finally {
      setSSaving(false);
    }
  }

  /* ----------------------- derived ----------------------- */
  const visibleTasks = useMemo(() => (tasks || []).filter((x) => (showArchived ? true : x.active)), [tasks, showArchived]);
  const connectedAds = Boolean(settingsResp?.capabilities.adsConnected);
  const postbackUrl = settingsResp?.env.adsPostbackUrl || `${window.location.origin}/api/ads/postback`;

  /* ----------------------- render: login ----------------------- */
  if (session === 'checking') return <FullSpinner label={t('common.loading')} />;

  if (session === 'out') {
    return (
      <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="relative mx-auto flex min-h-screen w-full max-w-md flex-col justify-center px-4 py-10">
        <div className="pointer-events-none absolute -top-24 start-1/2 h-72 w-72 -translate-x-1/2 rounded-full bg-[#8b5cf6]/25 blur-3xl" />
        <Card glow className="relative animate-slide-up p-6">
          <div className="mb-5 flex flex-col items-center gap-3 text-center">
            <Logo size="lg" />
            <h1 className="text-xl font-extrabold text-white">{t('admin.loginTitle')}</h1>
            <p className="text-sm leading-relaxed text-[#b9b6d6]">{t('admin.loginBody')}</p>
          </div>
          <form onSubmit={doLogin} className="space-y-4">
            <Field label={t('admin.passcode')}>
              <input
                className="nx-input text-center tracking-widest"
                type="password"
                autoComplete="current-password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="••••••••"
                dir="ltr"
              />
            </Field>
            {loginErr && <p className="rounded-xl border border-rose-400/30 bg-rose-500/10 px-3 py-2 text-sm text-rose-300">{loginErr}</p>}
            <Button type="submit" full size="lg" loading={loggingIn}>
              {loggingIn ? t('admin.loggingIn') : t('admin.loginBtn')}
            </Button>
          </form>
          <div className="mt-4 space-y-2 text-center text-xs leading-relaxed text-[#8f8caf]">
            {demoPasscode ? (
              <p className="rounded-xl border border-amber-400/25 bg-amber-400/10 px-3 py-2 text-amber-200">
                {t('admin.demoPasscodeNote')} <span dir="ltr" className="font-mono font-bold">{demoPasscode}</span>
              </p>
            ) : (
              <p>{t('admin.passwordNote')}</p>
            )}
            <Link to="/" className="inline-flex items-center gap-1 text-[#b7a6ff] hover:text-white">
              {t('admin.backToApp')}
            </Link>
          </div>
        </Card>
      </div>
    );
  }

  /* ----------------------- render: dashboard ----------------------- */
  const titleOfTask = (x: { taskTitleAr: string; taskTitleEn: string }) => loc(x.taskTitleAr, x.taskTitleEn);
  const statusBadge = (status: string, map: Record<string, string>) => {
    const tone = status === 'approved' || status === 'paid' ? 'green' : status === 'rejected' ? 'rose' : status === 'pending' ? 'amber' : 'slate';
    return <Badge tone={tone as 'green' | 'rose' | 'amber' | 'slate'}>{t(map[status] || status)}</Badge>;
  };

  return (
    <div dir={lang === 'ar' ? 'rtl' : 'ltr'} className="relative min-h-screen pb-16">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-64 bg-gradient-to-b from-[#8b5cf6]/20 to-transparent" />
      <div className="relative mx-auto w-full max-w-3xl px-4">
        <header className="flex items-center justify-between gap-3 pb-4 pt-6">
          <div className="flex items-center gap-3">
            <Logo size="sm" />
            <div>
              <h1 className="text-lg font-extrabold text-white">{t('admin.title')}</h1>
              <p className="text-xs text-[#8f8caf]">{t('admin.subtitle')}</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" onClick={reloadTab} className="nx-icon-btn" aria-label={t('admin.refresh')} title={t('admin.refresh')}>
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button type="button" onClick={doAdminLogout} className="nx-icon-btn text-rose-300" aria-label={t('admin.logout')} title={t('admin.logout')}>
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </header>

        <nav className="nx-tabs mb-5" role="tablist">
          {TABS.map((x) => {
            const Icon = x.icon;
            const active = tab === x.id;
            return (
              <button
                key={x.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(x.id)}
                className={`nx-tab ${active ? 'nx-tab-active' : ''}`}
              >
                <Icon className="h-4 w-4" />
                {t(x.key)}
              </button>
            );
          })}
        </nav>

        {/* ---------------- OVERVIEW ---------------- */}
        {tab === 'overview' && (
          <div className="space-y-5">
            {!ov ? (
              <FullSpinner />
            ) : (
              <>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <Card className="p-4">
                    <p className="text-xs text-[#8f8caf]">{t('admin.ovUsers')}</p>
                    <p className="mt-1 text-2xl font-extrabold text-white" dir="ltr">{ov.users.total}</p>
                    <p className="mt-1 text-[11px] text-[#8f8caf]">{t('admin.ovDemo')}: {ov.users.demo} · {t('admin.ovToday')}: {ov.users.today}</p>
                  </Card>
                  <Card className="p-4">
                    <p className="text-xs text-[#8f8caf]">{t('admin.ovPendingSubs')}</p>
                    <p className="mt-1 text-2xl font-extrabold text-amber-300" dir="ltr">{ov.pendingSubmissions}</p>
                    <p className="mt-1 text-[11px] text-[#8f8caf]">{t('admin.ovTasks')}: {ov.activeTasks}</p>
                  </Card>
                  <Card className="p-4">
                    <p className="text-xs text-[#8f8caf]">{t('admin.ovPendingWds')}</p>
                    <p className="mt-1 text-2xl font-extrabold text-amber-300" dir="ltr">{ov.pendingWithdrawals}</p>
                    <p className="mt-1 text-[11px] text-[#8f8caf]">{t('admin.ovBanned')}: {ov.users.banned}</p>
                  </Card>
                  <Card className="p-4">
                    <p className="text-xs text-[#8f8caf]">{t('admin.ovFlags')}</p>
                    <p className="mt-1 text-2xl font-extrabold text-rose-300" dir="ltr">{ov.unresolvedFlags}</p>
                    <p className="mt-1 text-[11px] text-[#8f8caf]">{t('admin.fraudTitle')}</p>
                  </Card>
                </div>

                <Section title={t('admin.sectionLedger')} icon={<Wallet className="h-4 w-4" />}>
                  <Card className="space-y-3 p-4">
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div><p className="text-[11px] text-[#8f8caf]">{t('wallet.available')}</p><p className="text-lg font-bold text-white" dir="ltr">{money(ov.ledger.available)}</p></div>
                      <div><p className="text-[11px] text-[#8f8caf]">{t('wallet.pending')}</p><p className="text-lg font-bold text-white" dir="ltr">{money(ov.ledger.pending)}</p></div>
                      <div><p className="text-[11px] text-[#8f8caf]">{t('admin.ovWithdrawn')}</p><p className="text-lg font-bold text-white" dir="ltr">{money(ov.ledger.withdrawn)}</p></div>
                      <div><p className="text-[11px] text-[#8f8caf]">{t('admin.ovCreditedToday')}</p><p className="text-lg font-bold text-white" dir="ltr">{money(ov.ledger.creditedToday)}</p></div>
                    </div>
                    <p className="text-[11px] leading-relaxed text-[#8f8caf]">{t('admin.ovLedgerNote')}</p>
                  </Card>
                </Section>

                <Section title={t('admin.sectionQueue')} icon={<ListChecks className="h-4 w-4" />}>
                  <div className="flex flex-wrap gap-2">
                    <Button variant="soft" size="sm" onClick={() => { setSubFilter('pending'); setTab('submissions'); }}>
                      <FileCheck className="h-4 w-4" /> {t('admin.tabSubmissions')} ({ov.pendingSubmissions})
                    </Button>
                    <Button variant="soft" size="sm" onClick={() => { setWdFilter('pending'); setTab('withdrawals'); }}>
                      <Banknote className="h-4 w-4" /> {t('admin.tabWithdrawals')} ({ov.pendingWithdrawals})
                    </Button>
                    <Button variant="soft" size="sm" onClick={() => setTab('fraud')}>
                      <ShieldAlert className="h-4 w-4" /> {t('admin.tabFraud')} ({ov.unresolvedFlags})
                    </Button>
                  </div>
                </Section>
              </>
            )}

            {settingsResp && (
              <>
                <Section title={t('admin.adsConnected') + ' / ' + t('admin.adsDisconnected')} icon={<BadgeCheck className="h-4 w-4" />}>
                  <Card className="space-y-3 p-4">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone={connectedAds ? 'green' : 'amber'}>
                        {connectedAds ? t('admin.adsConnected') : t('admin.adsDisconnected')}
                      </Badge>
                      <span className="text-xs text-[#8f8caf]">{t('admin.adsPostbackUrl')}:</span>
                    </div>
                    <code dir="ltr" className="block overflow-x-auto rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-[#c9c6e6]">{postbackUrl}</code>
                    <div className="text-xs leading-relaxed text-[#b9b6d6]">
                      <p className="mb-2 font-semibold text-white">{t('admin.adsConfigTitle')}</p>
                      <p className="mb-1"><span dir="ltr" className="font-mono text-[#b7a6ff]">{t('admin.adsEnvUrl')}</span> — {t('admin.adsEnvUrlDesc')}</p>
                      <p><span dir="ltr" className="font-mono text-[#b7a6ff]">{t('admin.adsEnvSecret')}</span> — {t('admin.adsEnvSecretDesc')}</p>
                    </div>
                    <p dir="ltr" className="overflow-x-auto rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-[11px] text-[#8f8caf]">{settingsResp.env.adsPostbackSignature}</p>
                  </Card>
                </Section>

                <Section title={t('admin.envTitle')} icon={<Flag className="h-4 w-4" />}>
                  <Card className="divide-y divide-white/5 p-2">
                    {[
                      [t('admin.envTelegram'), settingsResp.env.telegramBotTokenConfigured],
                      [t('admin.envPayments'), Boolean(settingsResp.env.paymentProvider)],
                      [t('admin.envAdmin'), settingsResp.env.adminPasswordConfigured],
                      [t('admin.envAdsUrl'), settingsResp.env.adProviderUrlConfigured],
                      [t('admin.envAdsSecret'), settingsResp.env.adProviderSecretConfigured],
                    ].map(([label, ok]) => (
                      <div key={String(label)} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                        <span className="text-[#d6d3f0]">{label}</span>
                        <Badge tone={ok ? 'green' : 'amber'}>{ok ? t('admin.configured') : t('admin.notConfigured')}</Badge>
                      </div>
                    ))}
                    <p className="px-3 py-2.5 text-[11px] leading-relaxed text-[#8f8caf]">{t('admin.envNote')}</p>
                  </Card>
                </Section>
              </>
            )}
          </div>
        )}

        {/* ---------------- USERS ---------------- */}
        {tab === 'users' && (
          <div className="space-y-4">
            <div className="relative">
              <Search className="pointer-events-none absolute start-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8f8caf]" />
              <input
                className="nx-input ps-10"
                value={uq}
                onChange={(e) => setUq(e.target.value)}
                placeholder={t('admin.usersSearch')}
              />
            </div>
            {!users ? (
              <FullSpinner />
            ) : users.length === 0 ? (
              <Empty icon={<Users className="h-5 w-5" />} title={t('admin.noUsers')} />
            ) : (
              <div className="space-y-3">
                {users.map((u) => (
                  <Card key={u.id} className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate font-bold text-white">{u.displayName}</p>
                          {u.telegramId && <Badge tone="violet">{t('admin.telegramTag')}</Badge>}
                          {!u.telegramId && <Badge tone="slate">{t('admin.demoTag')}</Badge>}
                          {u.status === 'banned' && <Badge tone="rose">{t('admin.banned')}</Badge>}
                          {u.flags > 0 && <Badge tone="amber">{t('admin.flagsCount').replace('{n}', String(u.flags))}</Badge>}
                        </div>
                        <p className="mt-1 text-xs text-[#8f8caf]">
                          #{u.id}{u.username ? ` · @${u.username}` : ''} · {u.referralCode}
                        </p>
                        <p className="mt-2 text-xs text-[#b9b6d6]" dir="ltr">
                          {money(u.balances.available)} / {money(u.balances.pending)} / {money(u.balances.withdrawn)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col gap-2">
                        <Button variant={u.status === 'banned' ? 'soft' : 'danger'} size="sm" loading={busyId === `user:${u.id}`} onClick={() => void toggleBan(u)}>
                          {u.status === 'banned' ? <Check className="h-4 w-4" /> : <Ban className="h-4 w-4" />}
                          {t(u.status === 'banned' ? 'admin.unban' : 'admin.ban')}
                        </Button>
                        <Button variant="soft" size="sm" onClick={() => { setAdjustUser(u); setAdjAmount(''); setAdjNote(''); }}>
                          <Wallet className="h-4 w-4" /> {t('admin.adjust')}
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ---------------- TASKS ---------------- */}
        {tab === 'tasks' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-sm text-[#b9b6d6]">
                <input type="checkbox" className="nx-check" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
                {t('admin.showArchived')}
              </label>
              <Button size="sm" onClick={() => openTaskSheet(null)}>
                <Plus className="h-4 w-4" /> {t('admin.newTask')}
              </Button>
            </div>
            {!tasks ? (
              <FullSpinner />
            ) : visibleTasks.length === 0 ? (
              <Empty icon={<ListChecks className="h-5 w-5" />} title={t('admin.noTasks')} />
            ) : (
              <div className="space-y-3">
                {visibleTasks.map((x) => (
                  <Card key={x.id} className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate font-bold text-white">{loc(x.titleAr, x.titleEn)}</p>
                          <Badge tone={x.type === 'app' ? 'violet' : 'sky'}>{t(x.type === 'app' ? 'tasks.typeApp' : 'tasks.typeSocial')}</Badge>
                          <Badge tone={x.active ? 'green' : 'slate'}>{t(x.active ? 'admin.activeTag' : 'admin.archivedTag')}</Badge>
                          {x.isDemo && <Badge tone="slate">{t('common.demo')}</Badge>}
                        </div>
                        <p className="mt-1 text-xs text-[#8f8caf]">{loc(x.descAr, x.descEn)}</p>
                        <p className="mt-2 text-sm font-bold text-emerald-300" dir="ltr">{money(x.reward)} · #{x.sort}</p>
                      </div>
                      <div className="flex shrink-0 flex-col gap-2">
                        <Button variant="soft" size="sm" onClick={() => openTaskSheet(x)}>
                          <Pencil className="h-4 w-4" /> {t('admin.editTask')}
                        </Button>
                        <Button variant="ghost" size="sm" loading={busyId === `task:${x.id}`} onClick={() => void toggleTaskActive(x)}>
                          {x.active ? <X className="h-4 w-4" /> : <RotateCcw className="h-4 w-4" />}
                          {t(x.active ? 'admin.taskArchive' : 'admin.taskRestore')}
                        </Button>
                      </div>
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ---------------- SUBMISSIONS ---------------- */}
        {tab === 'submissions' && (
          <div className="space-y-4">
            <Segmented
              value={subFilter}
              onChange={setSubFilter}
              options={[
                { value: 'pending', label: t('admin.stPending') },
                { value: 'approved', label: t('admin.stApproved') },
                { value: 'rejected', label: t('admin.stRejected') },
                { value: 'all', label: t('admin.stAll') },
              ]}
            />
            {!subs ? (
              <FullSpinner />
            ) : subs.length === 0 ? (
              <Empty icon={<FileCheck className="h-5 w-5" />} title={t('admin.noSubmissions')} />
            ) : (
              <div className="space-y-3">
                {subs.map((s) => (
                  <Card key={s.id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-bold text-white">{titleOfTask(s)}</p>
                        <p className="mt-1 text-xs text-[#8f8caf]">
                          #{s.id} · {t('admin.byUser').replace('{name}', s.userName)} · {fmtDate(s.createdAt, lang)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {statusBadge(s.status, { pending: 'admin.stPending', approved: 'admin.stApproved', rejected: 'admin.stRejected' })}
                        <span className="text-sm font-bold text-emerald-300" dir="ltr">{money(s.reward)}</span>
                      </div>
                    </div>
                    <div className="rounded-xl border border-white/10 bg-black/20 p-3">
                      <p className="mb-1 text-[11px] text-[#8f8caf]">{t('admin.proof')}</p>
                      {s.proofText && <p className="whitespace-pre-wrap break-words text-sm text-[#e6e4f7]">{s.proofText}</p>}
                      {s.proofUrl && (
                        <a href={s.proofUrl} target="_blank" rel="noreferrer noopener" className="mt-2 inline-flex break-all text-xs font-semibold text-[#b7a6ff] underline" dir="ltr">
                          {t('admin.proofLink')}: {s.proofUrl}
                        </a>
                      )}
                    </div>
                    {s.status === 'pending' ? (
                      <>
                        <Field label={t('admin.reviewNotePh')}>
                          <input
                            className="nx-input"
                            value={reviewNotes[s.id] || ''}
                            onChange={(e) => setReviewNotes((m) => ({ ...m, [s.id]: e.target.value }))}
                            maxLength={300}
                          />
                        </Field>
                        <div className="grid grid-cols-2 gap-2">
                          <Button size="sm" loading={busyId === `sub:${s.id}`} onClick={() => void reviewSub(s, 'approve')}>
                            <Check className="h-4 w-4" /> {t('admin.approve')}
                          </Button>
                          <Button variant="danger" size="sm" loading={busyId === `sub:${s.id}`} onClick={() => void reviewSub(s, 'reject')}>
                            <X className="h-4 w-4" /> {t('admin.reject')}
                          </Button>
                        </div>
                      </>
                    ) : (
                      s.reviewNote && (
                        <p className="text-xs text-[#8f8caf]">
                          {s.reviewNote} · {fmtDate(s.reviewedAt, lang)}
                        </p>
                      )
                    )}
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ---------------- WITHDRAWALS ---------------- */}
        {tab === 'withdrawals' && (
          <div className="space-y-4">
            <Segmented
              value={wdFilter}
              onChange={setWdFilter}
              options={[
                { value: 'pending', label: t('admin.wPending') },
                { value: 'approved', label: t('admin.wApproved') },
                { value: 'paid', label: t('admin.wPaid') },
                { value: 'rejected', label: t('admin.wRejected') },
                { value: 'all', label: t('admin.stAll') },
              ]}
            />
            {!daCapsLive(wdCaps) && (
              <Card className="border-amber-400/25 bg-amber-400/5 p-3 text-xs leading-relaxed text-amber-200">
                {t('admin.wIntegrationMissing')}
              </Card>
            )}
            {!wds ? (
              <FullSpinner />
            ) : wds.length === 0 ? (
              <Empty icon={<Banknote className="h-5 w-5" />} title={t('admin.noWithdrawals')} />
            ) : (
              <div className="space-y-3">
                {wds.map((w) => (
                  <Card key={w.id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="truncate font-bold text-white">{w.userName}</p>
                        <p className="mt-1 text-xs text-[#8f8caf]">
                          #{w.id} · {t(METHOD_KEYS[w.method] || 'wallet.title')} · {fmtDate(w.createdAt, lang)}
                        </p>
                        <p className="mt-2 break-all rounded-lg border border-white/10 bg-black/20 px-2 py-1 font-mono text-xs text-[#d6d3f0]" dir="ltr">{w.destination}</p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        {statusBadge(w.status, WD_STATUS_KEYS)}
                        <span className="text-base font-extrabold text-white" dir="ltr">{money(w.amount)}</span>
                      </div>
                    </div>
                    {(w.note || w.payoutRef) && (
                      <div className="space-y-1 text-xs text-[#8f8caf]">
                        {w.note && <p>{w.note}</p>}
                        {w.payoutRef && <p dir="ltr">ref: <span className="font-mono text-[#c9c6e6]">{w.payoutRef}</span></p>}
                      </div>
                    )}
                    {w.status === 'pending' && (
                      <>
                        <Field label={t('admin.wRejectNotePh')}>
                          <input
                            className="nx-input"
                            value={wdNotes[w.id] || ''}
                            onChange={(e) => setWdNotes((m) => ({ ...m, [w.id]: e.target.value }))}
                            maxLength={300}
                          />
                        </Field>
                        <div className="grid grid-cols-2 gap-2">
                          <Button size="sm" loading={busyId === `wd:${w.id}`} onClick={() => void reviewWd(w, 'approve')}>
                            <Check className="h-4 w-4" /> {t('admin.wApprove')}
                          </Button>
                          <Button variant="danger" size="sm" loading={busyId === `wd:${w.id}`} onClick={() => void reviewWd(w, 'reject')}>
                            <X className="h-4 w-4" /> {t('admin.wReject')}
                          </Button>
                        </div>
                      </>
                    )}
                    {w.status === 'approved' && (
                      <>
                        <Field label={t('admin.wPayoutRefPh')}>
                          <input
                            className="nx-input"
                            value={wdRefs[w.id] || ''}
                            onChange={(e) => setWdRefs((m) => ({ ...m, [w.id]: e.target.value }))}
                            maxLength={120}
                            dir="ltr"
                          />
                        </Field>
                        {daCapsLive(wdCaps) && w.method === 'paypal' && (
                          <label className="flex items-start gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3 text-xs leading-relaxed text-[#b9b6d6]">
                            <input
                              type="checkbox"
                              className="nx-check mt-0.5"
                              checked={Boolean(wdLive[w.id])}
                              onChange={(e) => setWdLive((m) => ({ ...m, [w.id]: e.target.checked }))}
                            />
                            <span>
                              <span className="block font-semibold text-white">{t('admin.wLive')}</span>
                              {t('admin.wLiveHint')}
                            </span>
                          </label>
                        )}
                        <Button size="sm" full loading={busyId === `wd:${w.id}`} onClick={() => void reviewWd(w, 'paid')}>
                          <Banknote className="h-4 w-4" /> {t('admin.wMarkPaid')}
                        </Button>
                      </>
                    )}
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ---------------- FRAUD ---------------- */}
        {tab === 'fraud' && (
          <div className="space-y-4">
            <p className="text-xs leading-relaxed text-[#8f8caf]">{t('admin.fraudRulesNote')}</p>
            {!flags ? (
              <FullSpinner />
            ) : flags.length === 0 ? (
              <Empty icon={<ShieldAlert className="h-5 w-5" />} title={t('admin.fraudNone')} />
            ) : (
              <div className="space-y-3">
                {flags.map((f) => (
                  <Card key={f.id} className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-bold text-white">{t(KIND_KEYS[f.kind] || 'admin.fraudKind_other')}</p>
                          <Badge tone={f.severity === 'high' ? 'rose' : f.severity === 'medium' ? 'amber' : 'slate'}>
                            {t(`admin.sev_${f.severity}`)}
                          </Badge>
                          <Badge tone={f.resolved ? 'green' : 'violet'}>{t(f.resolved ? 'admin.fraudResolvedTag' : 'admin.fraudOpenTag')}</Badge>
                        </div>
                        <p className="mt-1 text-xs text-[#8f8caf]">
                          {f.userName ? `${t('admin.user')}: ${f.userName} · ` : ''}{fmtDate(f.createdAt, lang)}
                        </p>
                        <p className="mt-2 break-words text-sm text-[#d6d3f0]">{f.detail}</p>
                      </div>
                      {!f.resolved && (
                        <Button variant="soft" size="sm" loading={busyId === `flag:${f.id}`} onClick={() => void resolveFlag(f)}>
                          <Check className="h-4 w-4" /> {t('admin.fraudResolve')}
                        </Button>
                      )}
                    </div>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ---------------- SETTINGS ---------------- */}
        {tab === 'settings' && (
          settingsResp ? (
            <form onSubmit={saveSettings} className="space-y-5">
              <Section title={t('admin.stRewards')} icon={<Wallet className="h-4 w-4" />}>
                <Card className="space-y-4 p-4">
                  <div className="grid grid-cols-2 gap-3">
                    <Field label={t('admin.stCheckin')}>
                      <input className="nx-input" dir="ltr" inputMode="decimal" value={sform.checkin || ''} onChange={(e) => setSform((f) => ({ ...f, checkin: e.target.value }))} />
                    </Field>
                    <Field label={t('admin.stAd')}>
                      <input className="nx-input" dir="ltr" inputMode="decimal" value={sform.ad || ''} onChange={(e) => setSform((f) => ({ ...f, ad: e.target.value }))} />
                    </Field>
                    <Field label={t('admin.stReferral')}>
                      <input className="nx-input" dir="ltr" inputMode="decimal" value={sform.referral || ''} onChange={(e) => setSform((f) => ({ ...f, referral: e.target.value }))} />
                    </Field>
                    <Field label={t('admin.stAdLimit')}>
                      <input className="nx-input" dir="ltr" inputMode="numeric" value={sform.adDailyLimit || ''} onChange={(e) => setSform((f) => ({ ...f, adDailyLimit: e.target.value }))} />
                    </Field>
                    <Field label={t('admin.stAdCooldown')}>
                      <input className="nx-input" dir="ltr" inputMode="numeric" value={sform.adCooldownSeconds || ''} onChange={(e) => setSform((f) => ({ ...f, adCooldownSeconds: e.target.value }))} />
                    </Field>
                    <Field label={t('admin.stReferralTasks')}>
                      <input className="nx-input" dir="ltr" inputMode="numeric" value={sform.referralQualifyTasks || ''} onChange={(e) => setSform((f) => ({ ...f, referralQualifyTasks: e.target.value }))} />
                    </Field>
                  </div>
                  <label className="flex items-center gap-2 text-sm text-[#d6d3f0]">
                    <input type="checkbox" className="nx-check" checked={Boolean(sbool.adsEnabled)} onChange={(e) => setSbool((b) => ({ ...b, adsEnabled: e.target.checked }))} />
                    {t('admin.stAdsEnabled')}
                  </label>
                </Card>
              </Section>

              <Section title={t('admin.stWithdrawals')} icon={<Banknote className="h-4 w-4" />}>
                <Card className="space-y-4 p-4">
                  {([
                    ['minUsdt', 'enUsdt', 'admin.stMinUsdt', 'wd.mUsdt'],
                    ['minPaypal', 'enPaypal', 'admin.stMinPaypal', 'wd.mPaypal'],
                    ['minMobile', 'enMobile', 'admin.stMinMobile', 'wd.mMobile'],
                  ] as const).map(([k, b, label, name]) => (
                    <div key={k} className="grid grid-cols-[1fr_auto] items-end gap-3">
                      <Field label={`${t(label)} · ${t(name)}`}>
                        <input className="nx-input" dir="ltr" inputMode="decimal" value={sform[k] || ''} onChange={(e) => setSform((f) => ({ ...f, [k]: e.target.value }))} />
                      </Field>
                      <label className="flex items-center gap-2 pb-2 text-xs text-[#b9b6d6]">
                        <input type="checkbox" className="nx-check" checked={Boolean(sbool[b])} onChange={(e) => setSbool((prev) => ({ ...prev, [b]: e.target.checked }))} />
                        {t('admin.stMethodEnabled')}
                      </label>
                    </div>
                  ))}
                </Card>
              </Section>

              <Section title={t('admin.stAntiFraud')} icon={<ShieldAlert className="h-4 w-4" />}>
                <Card className="space-y-4 p-4">
                  <label className="flex items-center gap-2 text-sm text-[#d6d3f0]">
                    <input type="checkbox" className="nx-check" checked={Boolean(sbool.duplicateProof)} onChange={(e) => setSbool((b) => ({ ...b, duplicateProof: e.target.checked }))} />
                    {t('admin.stDuplicateProof')}
                  </label>
                  <div className="grid grid-cols-3 gap-3">
                    <Field label={t('admin.stMaxOpen')}>
                      <input className="nx-input" dir="ltr" inputMode="numeric" value={sform.maxOpenWithdrawals || ''} onChange={(e) => setSform((f) => ({ ...f, maxOpenWithdrawals: e.target.value }))} />
                    </Field>
                    <Field label={t('admin.stRequireTasks')}>
                      <input className="nx-input" dir="ltr" inputMode="numeric" value={sform.requireApprovedTasksForWithdraw || ''} onChange={(e) => setSform((f) => ({ ...f, requireApprovedTasksForWithdraw: e.target.value }))} />
                    </Field>
                    <Field label={t('admin.stMaxDemoPerDevice')}>
                      <input className="nx-input" dir="ltr" inputMode="numeric" value={sform.maxDemoAccountsPerDevice || ''} onChange={(e) => setSform((f) => ({ ...f, maxDemoAccountsPerDevice: e.target.value }))} />
                    </Field>
                  </div>
                </Card>
              </Section>

              <Section title={t('admin.adsConnected') + ' / ' + t('admin.adsDisconnected')} icon={<BadgeCheck className="h-4 w-4" />}>
                <Card className="space-y-4 p-4">
                  <Field label={t('admin.stAdsName')}>
                    <input className="nx-input" value={sform.providerName || ''} onChange={(e) => setSform((f) => ({ ...f, providerName: e.target.value }))} maxLength={60} />
                  </Field>
                  <div className="flex items-center gap-2">
                    <Badge tone={connectedAds ? 'green' : 'amber'}>{connectedAds ? t('admin.adsConnected') : t('admin.adsDisconnected')}</Badge>
                  </div>
                  <code dir="ltr" className="block overflow-x-auto rounded-xl border border-white/10 bg-black/30 px-3 py-2 text-xs text-[#c9c6e6]">{settingsResp.env.adsPostbackUrl}</code>
                </Card>
              </Section>

              <Button type="submit" full size="lg" loading={sSaving}>
                {t('admin.saveSettings')}
              </Button>
            </form>
          ) : (
            <FullSpinner />
          )
        )}
      </div>

      {/* ---------------- task sheet ---------------- */}
      <Sheet open={taskSheetOpen} onClose={() => setTaskSheetOpen(false)} title={taskForm?.id ? t('admin.editTask') : t('admin.newTask')}>
        {taskForm && (
          <form onSubmit={saveTask} className="space-y-4">
            <Field label={t('admin.taskType')}>
              <Segmented
                value={taskForm.type}
                onChange={(v) => setTaskForm({ ...taskForm, type: v as 'social' | 'app' })}
                options={[
                  { value: 'social', label: t('tasks.typeSocial') },
                  { value: 'app', label: t('tasks.typeApp') },
                ]}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('admin.taskTitleAr')}>
                <input className="nx-input" dir="rtl" value={taskForm.titleAr} onChange={(e) => setTaskForm({ ...taskForm, titleAr: e.target.value })} maxLength={120} required />
              </Field>
              <Field label={t('admin.taskTitleEn')}>
                <input className="nx-input" dir="ltr" value={taskForm.titleEn} onChange={(e) => setTaskForm({ ...taskForm, titleEn: e.target.value })} maxLength={120} required />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('admin.taskDescAr')}>
                <textarea className="nx-input min-h-[72px]" dir="rtl" value={taskForm.descAr} onChange={(e) => setTaskForm({ ...taskForm, descAr: e.target.value })} maxLength={500} />
              </Field>
              <Field label={t('admin.taskDescEn')}>
                <textarea className="nx-input min-h-[72px]" dir="ltr" value={taskForm.descEn} onChange={(e) => setTaskForm({ ...taskForm, descEn: e.target.value })} maxLength={500} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('admin.taskHintAr')}>
                <input className="nx-input" dir="rtl" value={taskForm.proofHintAr} onChange={(e) => setTaskForm({ ...taskForm, proofHintAr: e.target.value })} maxLength={200} />
              </Field>
              <Field label={t('admin.taskHintEn')}>
                <input className="nx-input" dir="ltr" value={taskForm.proofHintEn} onChange={(e) => setTaskForm({ ...taskForm, proofHintEn: e.target.value })} maxLength={200} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Field label={t('admin.taskReward')}>
                <input className="nx-input" dir="ltr" inputMode="decimal" value={usdStr(taskForm.reward)} onChange={(e) => setTaskForm({ ...taskForm, reward: toMicros(e.target.value) ?? 0 })} />
              </Field>
              <Field label={t('admin.taskSort')}>
                <input className="nx-input" dir="ltr" inputMode="numeric" value={String(taskForm.sort)} onChange={(e) => setTaskForm({ ...taskForm, sort: Number(e.target.value) || 0 })} />
              </Field>
            </div>
            <label className="flex items-center gap-2 text-sm text-[#d6d3f0]">
              <input type="checkbox" className="nx-check" checked={taskForm.active} onChange={(e) => setTaskForm({ ...taskForm, active: e.target.checked })} />
              {t('admin.taskActive')}
            </label>
            <label className="flex items-center gap-2 text-sm text-[#d6d3f0]">
              <input type="checkbox" className="nx-check" checked={taskForm.isDemo} onChange={(e) => setTaskForm({ ...taskForm, isDemo: e.target.checked })} />
              {t('admin.taskDemo')}
            </label>
            <p className="text-[11px] leading-relaxed text-[#8f8caf]">{t('admin.taskRewardHint')}</p>
            <Button type="submit" full loading={taskSaving}>
              {t('admin.taskSave')}
            </Button>
          </form>
        )}
      </Sheet>

      {/* ---------------- adjust sheet ---------------- */}
      <Sheet open={Boolean(adjustUser)} onClose={() => setAdjustUser(null)} title={t('admin.adjustTitle').replace('{name}', adjustUser?.displayName || '')}>
        <form onSubmit={applyAdjust} className="space-y-4">
          <Field label={t('admin.adjustDelta')}>
            <input className="nx-input" dir="ltr" inputMode="decimal" value={adjAmount} onChange={(e) => setAdjAmount(e.target.value)} placeholder="1.00" />
          </Field>
          <Field label={t('admin.adjustNote')}>
            <input className="nx-input" value={adjNote} onChange={(e) => setAdjNote(e.target.value)} placeholder={t('admin.adjustNotePh')} maxLength={200} required />
          </Field>
          <Button type="submit" full loading={adjSaving} disabled={signedMicros(adjAmount) === null || !adjNote.trim()}>
            {t('admin.adjustBtn')}
          </Button>
        </form>
      </Sheet>
    </div>
  );
}

function daCapsLive(caps: Capabilities | null): boolean {
  return Boolean(caps && caps.paymentIntegration);
}

// keep unused imports referenced for type-only helpers
void [ProgressBar, PageHead, METHOD_KEYS && BadgeCheck];
