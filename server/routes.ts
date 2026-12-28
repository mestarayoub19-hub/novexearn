import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { config, capabilities } from './config';
import { getSettings, patchSettings, tx, MICROS } from './db';
import * as A from './auth';
import * as L from './ledger';
import { sendPaypalPayout } from './paypal';
import type { UserRow, TaskRow, SubmissionRow, WithdrawalRow, LedgerRow } from './types';

export class HttpError extends Error {
  status: number;
  code: string;
  extra?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export interface Ctx {
  db: DatabaseSync;
  req: IncomingMessage;
  res: ServerResponse;
  url: URL;
  params: Record<string, string>;
  body: any;
  ip: string;
  origin: string;
  secure: boolean;
  user: UserRow | null;
  adminUserId: number | null;
}

export type Handler = (ctx: Ctx) => Promise<void> | void;

export interface Route {
  method: string;
  pattern: string;
  auth: 'public' | 'user' | 'admin';
  handler: Handler;
}

export function json(res: ServerResponse, status: number, body: unknown) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
}

const iso = () => new Date().toISOString();
const str = (v: unknown, max = 200) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const int = (v: unknown, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
};
const bool = (v: unknown) => v === true || v === 'true' || v === 1 || v === '1';

function baseUrl(ctx: Ctx) {
  return config.publicUrl || ctx.origin;
}

function ledgerPublic(row: LedgerRow) {
  return {
    id: row.id,
    type: row.type,
    bucket: row.bucket,
    amount: Number(row.amount),
    note: row.note,
    refType: row.ref_type,
    refId: row.ref_id,
    createdAt: row.created_at,
  };
}

function taskPublic(row: TaskRow) {
  return {
    id: row.id,
    type: row.type,
    titleAr: row.title_ar,
    titleEn: row.title_en,
    descAr: row.desc_ar,
    descEn: row.desc_en,
    proofHintAr: row.proof_hint_ar,
    proofHintEn: row.proof_hint_en,
    reward: Number(row.reward),
    isDemo: Boolean(row.is_demo),
    active: Boolean(row.active),
    sort: Number(row.sort),
  };
}

function submissionPublic(row: SubmissionRow) {
  return {
    id: row.id,
    taskId: row.task_id,
    userId: row.user_id,
    status: row.status,
    proofText: row.proof_text,
    proofUrl: row.proof_url,
    reviewNote: row.review_note,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
  };
}

function withdrawalPublic(row: WithdrawalRow) {
  return {
    id: row.id,
    userId: row.user_id,
    method: row.method,
    destination: row.destination,
    amount: Number(row.amount),
    status: row.status,
    note: row.note,
    payoutRef: row.payout_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function methodMeta(settings: ReturnType<typeof getSettings>) {
  return [
    { id: 'usdt_trc20', min: settings.withdrawals.usdt_trc20?.min ?? 5 * MICROS, enabled: settings.withdrawals.usdt_trc20?.enabled ?? true },
    { id: 'paypal', min: settings.withdrawals.paypal?.min ?? 5 * MICROS, enabled: settings.withdrawals.paypal?.enabled ?? true },
    { id: 'mobile_credit', min: settings.withdrawals.mobile_credit?.min ?? 2 * MICROS, enabled: settings.withdrawals.mobile_credit?.enabled ?? true },
  ];
}

function validateDestination(method: string, destination: string) {
  if (method === 'usdt_trc20') return /^T[1-9A-HJ-NP-Za-km-z]{33}$/.test(destination);
  if (method === 'paypal') return /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(destination);
  if (method === 'mobile_credit') return /^\+?[0-9]{8,15}$/.test(destination.replace(/[\s-]/g, ''));
  return false;
}

function referralLink(ctx: Ctx, code: string) {
  return `${baseUrl(ctx)}/r/${code}`;
}

function openWithdrawalCount(db: DatabaseSync, userId: number) {
  const row = db
    .prepare("SELECT COUNT(*) AS c FROM withdrawals WHERE user_id = ? AND status IN ('pending', 'approved', 'processing')")
    .get(userId) as { c: number };
  return Number(row.c);
}

function pendingSubmissionCount(db: DatabaseSync, userId: number) {
  const row = db.prepare("SELECT COUNT(*) AS c FROM submissions WHERE user_id = ? AND status = 'pending'").get(userId) as {
    c: number;
  };
  return Number(row.c);
}

function flagUser(db: DatabaseSync, userId: number | null, kind: string, detail: string, severity: 'low' | 'medium' | 'high') {
  db.prepare('INSERT INTO fraud_flags (user_id, kind, detail, severity, created_at) VALUES (?, ?, ?, ?, ?)').run(
    userId,
    kind,
    detail.slice(0, 400),
    severity,
    iso(),
  );
}

const adminFailures = new Map<string, { count: number; resetAt: number }>();

export const routes: Route[] = [];

/* ------------------------------------------------------------------ */
/* Public                                                              */
/* ------------------------------------------------------------------ */

routes.push({
  method: 'GET',
  pattern: '/api/health',
  auth: 'public',
  handler: ({ res }) => json(res, 200, { ok: true, app: 'NOVEX EARN', time: iso() }),
});

routes.push({
  method: 'GET',
  pattern: '/api/bootstrap',
  auth: 'public',
  handler: (ctx) => {
    const settings = getSettings(ctx.db);
    const caps = capabilities();
    json(ctx.res, 200, {
      app: 'NOVEX EARN',
      demoMode: true,
      capabilities: caps,
      rewards: settings.rewards,
      withdrawals: methodMeta(settings),
      adProviderLabel: settings.ads.providerName || caps.adProviderName || '',
      demoAdminPasscode: caps.adminPasswordConfigured ? null : config.demoAdminPasscode,
    });
  },
});

/* ------------------------------------------------------------------ */
/* Auth                                                                */
/* ------------------------------------------------------------------ */

routes.push({
  method: 'POST',
  pattern: '/api/auth/demo',
  auth: 'public',
  handler: (ctx) => {
    const body = ctx.body || {};
    const refCode = A.normalizeRefCode(body.ref);
    const lang = body.lang === 'en' ? 'en' : 'ar';
    const device = str(body.device, 64) || null;

    const recent = ctx.db
      .prepare('SELECT COUNT(*) AS c FROM users WHERE signup_ip = ? AND created_at >= ?')
      .get(ctx.ip, new Date(Date.now() - 3600_000).toISOString()) as { c: number };
    if (Number(recent.c) >= 15) {
      throw new HttpError(429, 'rate_limited', 'Too many accounts created from this network. Try again later.');
    }

    let referredBy: number | null = null;
    if (refCode) {
      const ref = ctx.db.prepare('SELECT id FROM users WHERE referral_code = ?').get(refCode) as { id: number } | undefined;
      if (ref) referredBy = ref.id;
    }

    const now = iso();
    const username = 'demo_' + A.randomId(3);
    const info = ctx.db
      .prepare(
        `INSERT INTO users (username, first_name, lang, referral_code, referred_by, device, signup_ip, created_at, last_seen_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(username, 'ضيف تجريبي', lang, A.generateReferralCode(ctx.db), referredBy, device, ctx.ip, now, now);
    const userId = Number(info.lastInsertRowid);

    if (device) {
      const settings = getSettings(ctx.db);
      const count = ctx.db.prepare('SELECT COUNT(*) AS c FROM users WHERE device = ?').get(device) as { c: number };
      if (Number(count.c) > Math.max(1, settings.antiFraud.maxDemoAccountsPerDevice)) {
        flagUser(ctx.db, userId, 'multi_account_device', `Device fingerprint used by ${count.c} accounts`, 'low');
      }
    }

    const session = A.createSession(ctx.db, userId, 'user');
    ctx.res.setHeader('Set-Cookie', A.sessionCookie('nx_sid', session.id, session.maxAge, ctx.secure));
    json(ctx.res, 200, { user: A.userPublic(A.findUserById(ctx.db, userId)!) });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/auth/telegram',
  auth: 'public',
  handler: (ctx) => {
    if (!config.telegramBotToken) {
      throw new HttpError(503, 'telegram_not_configured', 'Telegram bot token is not configured on the server.');
    }
    const initData = str(ctx.body?.initData, 8000);
    const verified = A.verifyTelegramInitData(initData, config.telegramBotToken, config.telegramAuthMaxAgeSeconds);
    if (!verified.ok) {
      throw new HttpError(401, 'invalid_init_data', `Telegram initData verification failed (${verified.reason}).`);
    }
    const tg = verified.user;
    const now = iso();
    let row = ctx.db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(String(tg.id)) as UserRow | undefined;
    if (!row) {
      let referredBy: number | null = null;
      const refCode = A.normalizeRefCode(ctx.body?.ref || verified.startParam);
      if (refCode) {
        const ref = ctx.db.prepare('SELECT id FROM users WHERE referral_code = ?').get(refCode) as { id: number } | undefined;
        if (ref) referredBy = ref.id;
      }
      const info = ctx.db
        .prepare(
          `INSERT INTO users (telegram_id, username, first_name, last_name, photo_url, lang, referral_code, referred_by, device, signup_ip, created_at, last_seen_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          String(tg.id),
          tg.username || null,
          tg.first_name || null,
          tg.last_name || null,
          tg.photo_url || null,
          tg.language_code === 'en' ? 'en' : 'ar',
          A.generateReferralCode(ctx.db),
          referredBy,
          str(ctx.body?.device, 64) || null,
          ctx.ip,
          now,
          now,
        );
      row = A.findUserById(ctx.db, Number(info.lastInsertRowid))!;
    } else {
      ctx.db
        .prepare(
          `UPDATE users SET username = ?, first_name = ?, last_name = ?, photo_url = ?, last_seen_at = ? WHERE id = ?`,
        )
        .run(tg.username || null, tg.first_name || null, tg.last_name || null, tg.photo_url || null, now, row.id);
      if (row.status === 'banned') throw new HttpError(403, 'account_banned', 'This account is suspended.');
      row = A.findUserById(ctx.db, row.id)!;
    }
    const session = A.createSession(ctx.db, row.id, 'user');
    ctx.res.setHeader('Set-Cookie', A.sessionCookie('nx_sid', session.id, session.maxAge, ctx.secure));
    json(ctx.res, 200, { user: A.userPublic(row) });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/auth/admin',
  auth: 'public',
  handler: (ctx) => {
    const failure = adminFailures.get(ctx.ip);
    if (failure && failure.resetAt > Date.now() && failure.count >= 8) {
      throw new HttpError(429, 'rate_limited', 'Too many failed attempts. Try again later.');
    }
    const expected = config.adminPassword || config.demoAdminPasscode;
    const given = str(ctx.body?.passcode, 200);
    if (!given || !A.safeEqual(given, expected)) {
      const next = failure && failure.resetAt > Date.now() ? failure : { count: 0, resetAt: Date.now() + 600_000 };
      next.count += 1;
      adminFailures.set(ctx.ip, next);
      throw new HttpError(401, 'invalid_passcode', 'Incorrect admin passcode.');
    }
    adminFailures.delete(ctx.ip);
    let admin = ctx.db.prepare("SELECT * FROM users WHERE username = 'admin' AND role = 'admin'").get() as UserRow | undefined;
    if (!admin) {
      const now = iso();
      const info = ctx.db
        .prepare(
          `INSERT INTO users (username, first_name, lang, role, referral_code, signup_ip, created_at, last_seen_at)
           VALUES ('admin', 'Administrator', 'ar', 'admin', ?, ?, ?, ?)`,
        )
        .run(A.generateReferralCode(ctx.db), ctx.ip, now, now);
      admin = A.findUserById(ctx.db, Number(info.lastInsertRowid))!;
    }
    const session = A.createSession(ctx.db, admin.id, 'admin');
    ctx.res.setHeader('Set-Cookie', A.sessionCookie('nx_admin', session.id, session.maxAge, ctx.secure));
    json(ctx.res, 200, { ok: true, demoPasscode: !config.adminPassword });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/auth/logout',
  auth: 'public',
  handler: (ctx) => {
    const scope = str(ctx.body?.scope, 10) || 'user';
    const { userSessionId, adminSessionId } = A.readSession(ctx.db, ctx.req);
    if (scope !== 'admin' && userSessionId) ctx.db.prepare('DELETE FROM sessions WHERE id = ?').run(userSessionId);
    if (scope !== 'user' && adminSessionId) ctx.db.prepare('DELETE FROM sessions WHERE id = ?').run(adminSessionId);
    const cookies: string[] = [];
    if (scope !== 'admin') cookies.push(A.clearCookie('nx_sid'));
    if (scope !== 'user') cookies.push(A.clearCookie('nx_admin'));
    ctx.res.setHeader('Set-Cookie', cookies);
    json(ctx.res, 200, { ok: true });
  },
});

/* ------------------------------------------------------------------ */
/* User                                                                */
/* ------------------------------------------------------------------ */

routes.push({
  method: 'GET',
  pattern: '/api/me',
  auth: 'user',
  handler: (ctx) => {
    const user = ctx.user!;
    const settings = getSettings(ctx.db);
    const caps = capabilities();
    ctx.db.prepare('UPDATE users SET last_seen_at = ? WHERE id = ?').run(iso(), user.id);
    const today = L.dayKey();
    const checkedToday = Boolean(
      ctx.db.prepare('SELECT 1 AS x FROM checkins WHERE user_id = ? AND day = ?').get(user.id, today),
    );
    json(ctx.res, 200, {
      user: A.userPublic(user),
      balances: L.balances(ctx.db, user.id),
      todayEarned: L.todayEarned(ctx.db, user.id),
      streak: L.checkinStreak(ctx.db, user.id),
      checkedToday,
      nextResetAt: new Date(L.nextResetMs()).toISOString(),
      totalCompletedTasks: L.approvedTaskCount(ctx.db, user.id),
      pendingSubmissions: pendingSubmissionCount(ctx.db, user.id),
      openWithdrawals: openWithdrawalCount(ctx.db, user.id),
      recent: L.recentLedger(ctx.db, user.id, 6).map(ledgerPublic),
      capabilities: caps,
      rewards: settings.rewards,
      referral: { code: user.referral_code, link: referralLink(ctx, user.referral_code) },
      withdrawals: methodMeta(settings),
    });
  },
});

routes.push({
  method: 'PATCH',
  pattern: '/api/me',
  auth: 'user',
  handler: (ctx) => {
    const user = ctx.user!;
    const lang = ctx.body?.lang;
    if (lang !== 'ar' && lang !== 'en') throw new HttpError(400, 'invalid_lang', 'Unsupported language.');
    ctx.db.prepare('UPDATE users SET lang = ? WHERE id = ?').run(lang, user.id);
    json(ctx.res, 200, { user: A.userPublic(A.findUserById(ctx.db, user.id)!) });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/checkin',
  auth: 'user',
  handler: (ctx) => {
    const user = ctx.user!;
    const settings = getSettings(ctx.db);
    const amount = Math.round(settings.rewards.checkin);
    if (amount <= 0) throw new HttpError(409, 'checkin_disabled', 'Daily check-in is disabled by the administrator.');
    const today = L.dayKey();
    tx(ctx.db, () => {
      const exists = ctx.db.prepare('SELECT 1 AS x FROM checkins WHERE user_id = ? AND day = ?').get(user.id, today);
      if (exists) {
        throw new HttpError(409, 'already_checked_in', 'You already checked in today.', {
          nextResetAt: new Date(L.nextResetMs()).toISOString(),
        });
      }
      ctx.db.prepare('INSERT INTO checkins (user_id, day, amount, created_at) VALUES (?, ?, ?, ?)').run(
        user.id,
        today,
        amount,
        iso(),
      );
      L.addLedger(ctx.db, {
        userId: user.id,
        bucket: 'available',
        amount,
        type: 'checkin',
        note: `Daily check-in ${today}`,
        refType: 'checkin_day',
        refId: today,
      });
    });
    json(ctx.res, 200, {
      credited: amount,
      balances: L.balances(ctx.db, user.id),
      streak: L.checkinStreak(ctx.db, user.id),
      checkedToday: true,
    });
  },
});

/* ------------------------------------------------------------------ */
/* Rewarded ads                                                        */
/* ------------------------------------------------------------------ */

routes.push({
  method: 'GET',
  pattern: '/api/ads/status',
  auth: 'user',
  handler: (ctx) => {
    const user = ctx.user!;
    const settings = getSettings(ctx.db);
    const caps = capabilities();
    const dailyLimit = Math.max(0, Math.round(settings.rewards.adDailyLimit));
    const usedToday = L.todayAdCount(ctx.db, user.id);
    const last = ctx.db
      .prepare("SELECT verified_at FROM ad_sessions WHERE user_id = ? AND status = 'verified' ORDER BY verified_at DESC LIMIT 1")
      .get(user.id) as { verified_at: string } | undefined;
    let cooldownRemainingSeconds = 0;
    if (last) {
      const elapsed = (Date.now() - new Date(last.verified_at).getTime()) / 1000;
      cooldownRemainingSeconds = Math.max(0, Math.ceil(Math.max(0, settings.rewards.adCooldownSeconds) - elapsed));
    }
    const activeSession = ctx.db
      .prepare(
        "SELECT id, created_at, reward FROM ad_sessions WHERE user_id = ? AND status = 'created' AND created_at >= ? ORDER BY created_at DESC LIMIT 1",
      )
      .get(user.id, new Date(Date.now() - 30 * 60_000).toISOString()) as
      | { id: string; created_at: string; reward: number }
      | undefined;
    json(ctx.res, 200, {
      providerConnected: caps.adsProviderConnected,
      providerName: settings.ads.providerName || caps.adProviderName || '',
      adsEnabled: Boolean(settings.rewards.adsEnabled),
      reward: Math.round(settings.rewards.ad),
      dailyLimit,
      usedToday: usedToday,
      remaining: Math.max(0, dailyLimit - usedToday),
      cooldownRemainingSeconds,
      cooldownSeconds: Math.max(0, settings.rewards.adCooldownSeconds),
      nextResetAt: new Date(L.nextResetMs()).toISOString(),
      activeSession: activeSession ? { id: activeSession.id, createdAt: activeSession.created_at } : null,
    });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/ads/session',
  auth: 'user',
  handler: (ctx) => {
    const user = ctx.user!;
    const settings = getSettings(ctx.db);
    const caps = capabilities();
    if (!caps.adsProviderConnected) {
      throw new HttpError(
        409,
        'ad_provider_not_connected',
        'The rewarded ad provider is not connected. No rewards can be credited.',
      );
    }
    if (!settings.rewards.adsEnabled) throw new HttpError(409, 'ads_disabled', 'Rewarded ads are disabled.');
    const reward = Math.round(settings.rewards.ad);
    if (reward <= 0) throw new HttpError(409, 'ads_disabled', 'Ad reward is disabled.');

    const dailyLimit = Math.max(0, Math.round(settings.rewards.adDailyLimit));
    if (L.todayAdCount(ctx.db, user.id) >= dailyLimit) {
      throw new HttpError(409, 'daily_limit_reached', 'Daily ad limit reached.', {
        nextResetAt: new Date(L.nextResetMs()).toISOString(),
      });
    }
    const last = ctx.db
      .prepare("SELECT verified_at FROM ad_sessions WHERE user_id = ? AND status = 'verified' ORDER BY verified_at DESC LIMIT 1")
      .get(user.id) as { verified_at: string } | undefined;
    if (last) {
      const elapsed = (Date.now() - new Date(last.verified_at).getTime()) / 1000;
      const remaining = Math.ceil(Math.max(0, settings.rewards.adCooldownSeconds) - elapsed);
      if (remaining > 0) {
        throw new HttpError(429, 'cooldown_active', 'Cooldown active.', { retryAfterSeconds: remaining });
      }
    }

    const sessionId = A.randomId(16);
    const token = A.randomId(16);
    const startSig = crypto
      .createHmac('sha256', config.adProvider.postbackSecret)
      .update(`offer:${sessionId}:${user.id}`)
      .digest('hex');
    const sep = config.adProvider.url.includes('?') ? '&' : '?';
    const offerUrl =
      `${config.adProvider.url}${sep}` +
      new URLSearchParams({ sid: sessionId, uid: String(user.id), token, sig: startSig }).toString();

    ctx.db
      .prepare('INSERT INTO ad_sessions (id, user_id, provider, reward, token, status, created_at, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(sessionId, user.id, settings.ads.providerName || caps.adProviderName || 'provider', reward, token, 'created', iso(), ctx.ip);

    json(ctx.res, 200, {
      sessionId,
      offerUrl,
      reward,
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
      verifyPostbackUrl: `${baseUrl(ctx)}/api/ads/postback`,
    });
  },
});

routes.push({
  method: 'GET',
  pattern: '/api/ads/session/:id',
  auth: 'user',
  handler: (ctx) => {
    const row = ctx.db
      .prepare('SELECT id, status, verified_at, reward FROM ad_sessions WHERE id = ? AND user_id = ?')
      .get(ctx.params.id, ctx.user!.id) as { id: string; status: string; verified_at: string | null; reward: number } | undefined;
    if (!row) throw new HttpError(404, 'not_found', 'Session not found.');
    json(ctx.res, 200, { id: row.id, status: row.status, verifiedAt: row.verified_at, reward: Number(row.reward) });
  },
});

/**
 * Provider server-to-server postback. This is the ONLY place where an ad reward
 * is credited; the client cannot credit itself.
 * Signature = HMAC_SHA256(AD_PROVIDER_POSTBACK_SECRET, `${sid}:${uid}`) as hex.
 */
routes.push({
  method: 'POST',
  pattern: '/api/ads/postback',
  auth: 'public',
  handler: (ctx) => {
    const secret = config.adProvider.postbackSecret;
    if (!secret) throw new HttpError(503, 'ad_provider_not_connected', 'Ad provider is not configured.');
    const sid = str(ctx.url.searchParams.get('sid'), 64);
    const uid = str(ctx.url.searchParams.get('uid'), 32);
    const sig = str(ctx.url.searchParams.get('sig'), 128);
    const expected = crypto.createHmac('sha256', secret).update(`${sid}:${uid}`).digest('hex');
    if (!sid || !uid || !A.safeEqualHex(expected, sig)) {
      throw new HttpError(401, 'invalid_signature', 'Invalid postback signature.');
    }
    const session = ctx.db.prepare('SELECT * FROM ad_sessions WHERE id = ?').get(sid) as
      | { id: string; user_id: number; provider: string; reward: number; status: string; created_at: string; verified_at: string | null }
      | undefined;
    if (!session) throw new HttpError(404, 'not_found', 'Unknown ad session.');
    if (String(session.user_id) !== uid) throw new HttpError(400, 'user_mismatch', 'Session does not belong to this user.');
    if (session.status === 'verified') {
      json(ctx.res, 200, { ok: true, alreadyVerified: true });
      return;
    }
    if (session.status !== 'created') throw new HttpError(409, 'invalid_state', 'Ad session is not active.');
    if (Date.now() - new Date(session.created_at).getTime() > 30 * 60_000) {
      ctx.db.prepare("UPDATE ad_sessions SET status = 'expired' WHERE id = ?").run(sid);
      throw new HttpError(410, 'session_expired', 'Ad session expired.');
    }
    const settings = getSettings(ctx.db);
    const day = L.dayKey();
    tx(ctx.db, () => {
      const row = ctx.db.prepare('SELECT count FROM ad_rewards WHERE user_id = ? AND day = ?').get(session.user_id, day) as
        | { count: number }
        | undefined;
      const used = row ? Number(row.count) : 0;
      if (used >= Math.max(0, Math.round(settings.rewards.adDailyLimit))) {
        throw new HttpError(409, 'daily_limit_reached', 'Daily ad limit reached.');
      }
      ctx.db
        .prepare(
          `INSERT INTO ad_rewards (user_id, day, count) VALUES (?, ?, 1)
           ON CONFLICT(user_id, day) DO UPDATE SET count = count + 1`,
        )
        .run(session.user_id, day);
      L.addLedger(ctx.db, {
        userId: session.user_id,
        bucket: 'available',
        amount: Number(session.reward),
        type: 'ad',
        note: `Rewarded ad verified (${session.provider})`,
        refType: 'ad_session',
        refId: session.id,
      });
      ctx.db.prepare("UPDATE ad_sessions SET status = 'verified', verified_at = ? WHERE id = ?").run(iso(), session.id);
    });
    json(ctx.res, 200, { ok: true, credited: Number(session.reward) });
  },
});

/* ------------------------------------------------------------------ */
/* Tasks                                                               */
/* ------------------------------------------------------------------ */

routes.push({
  method: 'GET',
  pattern: '/api/tasks',
  auth: 'user',
  handler: (ctx) => {
    const tasks = ctx.db.prepare('SELECT * FROM tasks WHERE active = 1 ORDER BY sort ASC, id ASC').all() as unknown as TaskRow[];
    const subs = ctx.db
      .prepare('SELECT * FROM submissions WHERE user_id = ? ORDER BY id DESC')
      .all(ctx.user!.id) as unknown as SubmissionRow[];
    const byTask = new Map<number, SubmissionRow>();
    for (const s of subs) if (!byTask.has(s.task_id)) byTask.set(s.task_id, s);
    json(ctx.res, 200, {
      tasks: tasks.map((t) => ({
        ...taskPublic(t),
        submission: byTask.get(t.id) ? submissionPublic(byTask.get(t.id)!) : null,
      })),
    });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/tasks/:id/submit',
  auth: 'user',
  handler: (ctx) => {
    const user = ctx.user!;
    const taskId = Number(ctx.params.id);
    if (!Number.isInteger(taskId)) throw new HttpError(400, 'invalid_task', 'Invalid task id.');
    const task = ctx.db.prepare('SELECT * FROM tasks WHERE id = ? AND active = 1').get(taskId) as TaskRow | undefined;
    if (!task) throw new HttpError(404, 'task_not_found', 'Task not available.');

    const proofText = str(ctx.body?.proofText, 1000);
    const proofUrl = str(ctx.body?.proofUrl, 500);
    if (!proofText && !proofUrl) throw new HttpError(400, 'proof_required', 'Proof of completion is required.');
    if (proofUrl && !/^https?:\/\/[^\s]+$/i.test(proofUrl)) throw new HttpError(400, 'invalid_url', 'Proof link must be a valid URL.');
    if (proofText.length > 0 && proofText.length < 4) throw new HttpError(400, 'proof_too_short', 'Proof is too short.');

    const existing = ctx.db
      .prepare("SELECT id, status FROM submissions WHERE task_id = ? AND user_id = ? AND status IN ('pending', 'approved')")
      .get(taskId, user.id) as { id: number; status: string } | undefined;
    if (existing) {
      throw new HttpError(409, 'already_submitted', 'You already submitted this task.', { status: existing.status });
    }

    const hash = L.proofHash(proofText, proofUrl);
    const settings = getSettings(ctx.db);
    const info = ctx.db
      .prepare(
        `INSERT INTO submissions (task_id, user_id, proof_text, proof_url, proof_hash, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(taskId, user.id, proofText || null, proofUrl || null, hash, iso());
    const submissionId = Number(info.lastInsertRowid);

    if (settings.antiFraud.duplicateProof) {
      const other = ctx.db
        .prepare(
          "SELECT user_id FROM submissions WHERE proof_hash = ? AND user_id <> ? AND status IN ('pending', 'approved') LIMIT 1",
        )
        .get(hash, user.id) as { user_id: number } | undefined;
      if (other) {
        flagUser(ctx.db, user.id, 'duplicate_proof', `Proof hash matches submission from user #${other.user_id}`, 'high');
      }
    }

    const row = ctx.db.prepare('SELECT * FROM submissions WHERE id = ?').get(submissionId) as unknown as SubmissionRow;
    json(ctx.res, 200, { submission: submissionPublic(row) });
  },
});

routes.push({
  method: 'GET',
  pattern: '/api/submissions',
  auth: 'user',
  handler: (ctx) => {
    const rows = ctx.db
      .prepare(
        `SELECT s.*, t.title_ar, t.title_en, t.type AS task_type, t.reward AS task_reward
         FROM submissions s JOIN tasks t ON t.id = s.task_id
         WHERE s.user_id = ? ORDER BY s.id DESC LIMIT 100`,
      )
      .all(ctx.user!.id) as unknown as Array<SubmissionRow & { title_ar: string; title_en: string; task_type: string; task_reward: number }>;
    json(ctx.res, 200, {
      submissions: rows.map((r) => ({
        ...submissionPublic(r),
        taskTitleAr: r.title_ar,
        taskTitleEn: r.title_en,
        taskType: r.task_type,
        reward: Number(r.task_reward),
      })),
    });
  },
});

/* ------------------------------------------------------------------ */
/* Wallet & referrals                                                  */
/* ------------------------------------------------------------------ */

routes.push({
  method: 'GET',
  pattern: '/api/wallet',
  auth: 'user',
  handler: (ctx) => {
    const user = ctx.user!;
    const transactions = ctx.db
      .prepare('SELECT * FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT 100')
      .all(user.id) as unknown as LedgerRow[];
    json(ctx.res, 200, {
      balances: L.balances(ctx.db, user.id),
      transactions: transactions.map(ledgerPublic),
    });
  },
});

routes.push({
  method: 'GET',
  pattern: '/api/referrals',
  auth: 'user',
  handler: (ctx) => {
    const user = ctx.user!;
    const settings = getSettings(ctx.db);
    const needed = Math.max(1, Number(settings.rewards.referralQualifyTasks) || 1);
    const invited = ctx.db
      .prepare('SELECT id, first_name, username, created_at, status FROM users WHERE referred_by = ? ORDER BY id DESC LIMIT 100')
      .all(user.id) as Array<{ id: number; first_name: string | null; username: string | null; created_at: string; status: string }>;
    const earnedRow = ctx.db
      .prepare("SELECT COALESCE(SUM(amount), 0) AS total FROM ledger WHERE user_id = ? AND type = 'referral'")
      .get(user.id) as { total: number };
    const list = invited.map((u) => {
      const approved = L.approvedTaskCount(ctx.db, u.id);
      return {
        id: u.id,
        name: u.first_name || u.username || `User ${u.id}`,
        joinedAt: u.created_at,
        approvedTasks: approved,
        qualified: approved >= needed,
        status: u.status,
      };
    });
    json(ctx.res, 200, {
      code: user.referral_code,
      link: referralLink(ctx, user.referral_code),
      reward: Math.round(settings.rewards.referral),
      qualifyTasks: needed,
      stats: {
        invited: list.length,
        qualified: list.filter((l) => l.qualified).length,
        earned: Number(earnedRow.total),
      },
      list,
    });
  },
});

/* ------------------------------------------------------------------ */
/* Withdrawals                                                         */
/* ------------------------------------------------------------------ */

routes.push({
  method: 'GET',
  pattern: '/api/withdrawals',
  auth: 'user',
  handler: (ctx) => {
    const user = ctx.user!;
    const settings = getSettings(ctx.db);
    const caps = capabilities();
    const requests = ctx.db
      .prepare('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY id DESC LIMIT 50')
      .all(user.id) as unknown as WithdrawalRow[];
    json(ctx.res, 200, {
      methods: methodMeta(settings),
      requests: requests.map(withdrawalPublic),
      balances: L.balances(ctx.db, user.id),
      paymentIntegration: caps.paymentIntegration,
      paymentProvider: caps.paymentProvider,
      openRequests: openWithdrawalCount(ctx.db, user.id),
      maxOpenRequests: settings.antiFraud.maxOpenWithdrawals,
      requiredTasks: settings.antiFraud.requireApprovedTasksForWithdraw,
      approvedTasks: L.approvedTaskCount(ctx.db, user.id),
    });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/withdrawals',
  auth: 'user',
  handler: (ctx) => {
    const user = ctx.user!;
    const settings = getSettings(ctx.db);
    const method = str(ctx.body?.method, 30);
    const meta = methodMeta(settings).find((m) => m.id === method);
    if (!meta || !meta.enabled) throw new HttpError(400, 'method_unavailable', 'Withdrawal method unavailable.');
    const destination = str(ctx.body?.destination, 200);
    if (!validateDestination(method, destination)) {
      throw new HttpError(400, 'invalid_destination', 'Invalid destination for the selected method.');
    }
    const amount = Number(ctx.body?.amount);
    if (!Number.isInteger(amount) || amount <= 0) throw new HttpError(400, 'invalid_amount', 'Invalid amount.');
    if (amount < meta.min) {
      throw new HttpError(400, 'below_minimum', 'Amount is below the method minimum.', { min: meta.min });
    }
    const requiredTasks = settings.antiFraud.requireApprovedTasksForWithdraw || 0;
    if (requiredTasks > 0 && L.approvedTaskCount(ctx.db, user.id) < requiredTasks) {
      throw new HttpError(403, 'tasks_required', 'Complete the required approved tasks before withdrawing.', {
        required: requiredTasks,
      });
    }
    const maxOpen = Math.max(1, settings.antiFraud.maxOpenWithdrawals);
    if (openWithdrawalCount(ctx.db, user.id) >= maxOpen) {
      throw new HttpError(409, 'open_request_exists', 'You already have an open withdrawal request.', { maxOpen });
    }
    const available = L.balances(ctx.db, user.id).available;
    if (amount > available) {
      throw new HttpError(400, 'insufficient_balance', 'Insufficient available balance.', { available });
    }

    const request = tx(ctx.db, () => {
      const now = iso();
      const info = ctx.db
        .prepare(
          `INSERT INTO withdrawals (user_id, method, destination, amount, status, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'pending', ?, ?)`,
        )
        .run(user.id, method, destination, amount, now, now);
      const id = Number(info.lastInsertRowid);
      L.addLedger(ctx.db, {
        userId: user.id,
        bucket: 'available',
        amount: -amount,
        type: 'withdrawal_hold',
        note: `Withdrawal request #${id} (${method})`,
        refType: 'withdrawal',
        refId: String(id),
      });
      L.addLedger(ctx.db, {
        userId: user.id,
        bucket: 'pending',
        amount,
        type: 'withdrawal_hold',
        note: `Pending payout for request #${id}`,
        refType: 'withdrawal',
        refId: String(id),
      });
      return ctx.db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as unknown as WithdrawalRow;
    });

    json(ctx.res, 200, {
      request: withdrawalPublic(request),
      balances: L.balances(ctx.db, user.id),
    });
  },
});

/* ------------------------------------------------------------------ */
/* Admin                                                               */
/* ------------------------------------------------------------------ */

routes.push({
  method: 'GET',
  pattern: '/api/admin/session',
  auth: 'admin',
  handler: (ctx) => {
    json(ctx.res, 200, {
      authenticated: true,
      demoPasscode: !config.adminPassword,
      capabilities: capabilities(),
    });
  },
});

routes.push({
  method: 'GET',
  pattern: '/api/admin/overview',
  auth: 'admin',
  handler: (ctx) => {
    const one = <T>(sql: string, ...params: any[]) => ctx.db.prepare(sql).get(...params) as T;
    const users = one<{ total: number; banned: number; demo: number; today: number }>(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN status = 'banned' THEN 1 ELSE 0 END) AS banned,
              SUM(CASE WHEN telegram_id IS NULL THEN 1 ELSE 0 END) AS demo,
              SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END) AS today
       FROM users WHERE role = 'user'`,
      new Date(L.dayStartMs()).toISOString(),
    );
    const pendingSubmissions = one<{ c: number }>("SELECT COUNT(*) AS c FROM submissions WHERE status = 'pending'").c;
    const pendingWithdrawals = one<{ c: number }>("SELECT COUNT(*) AS c FROM withdrawals WHERE status IN ('pending', 'approved')").c;
    const totals = one<{ available: number; pending: number; withdrawn: number }>(
      `SELECT COALESCE(SUM(CASE WHEN bucket = 'available' THEN amount ELSE 0 END), 0) AS available,
              COALESCE(SUM(CASE WHEN bucket = 'pending' THEN amount ELSE 0 END), 0) AS pending,
              COALESCE(SUM(CASE WHEN bucket = 'withdrawn' THEN amount ELSE 0 END), 0) AS withdrawn
       FROM ledger`,
    );
    const creditedToday = one<{ total: number }>(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM ledger
       WHERE bucket = 'available' AND amount > 0 AND created_at >= ? AND type IN ('checkin', 'ad', 'task', 'referral')`,
      new Date(L.dayStartMs()).toISOString(),
    ).total;
    const flags = one<{ c: number }>('SELECT COUNT(*) AS c FROM fraud_flags WHERE resolved = 0').c;
    const tasks = one<{ c: number }>('SELECT COUNT(*) AS c FROM tasks WHERE active = 1').c;
    json(ctx.res, 200, {
      users: {
        total: Number(users.total || 0),
        banned: Number(users.banned || 0),
        demo: Number(users.demo || 0),
        today: Number(users.today || 0),
      },
      pendingSubmissions: Number(pendingSubmissions),
      pendingWithdrawals: Number(pendingWithdrawals),
      ledger: {
        available: Number(totals.available || 0),
        pending: Number(totals.pending || 0),
        withdrawn: Number(totals.withdrawn || 0),
        creditedToday: Number(creditedToday || 0),
      },
      unresolvedFlags: Number(flags),
      activeTasks: Number(tasks),
    });
  },
});

routes.push({
  method: 'GET',
  pattern: '/api/admin/users',
  auth: 'admin',
  handler: (ctx) => {
    const q = str(ctx.url.searchParams.get('q'), 80).toLowerCase();
    const users = ctx.db.prepare("SELECT * FROM users WHERE role = 'user' ORDER BY id DESC LIMIT 300").all() as unknown as UserRow[];
    const totals = new Map<number, L.Balances>();
    const sums = ctx.db
      .prepare(
        `SELECT user_id,
                COALESCE(SUM(CASE WHEN bucket = 'available' THEN amount ELSE 0 END), 0) AS available,
                COALESCE(SUM(CASE WHEN bucket = 'pending' THEN amount ELSE 0 END), 0) AS pending,
                COALESCE(SUM(CASE WHEN bucket = 'withdrawn' THEN amount ELSE 0 END), 0) AS withdrawn
         FROM ledger GROUP BY user_id`,
      )
      .all() as Array<{ user_id: number; available: number; pending: number; withdrawn: number }>;
    for (const s of sums) totals.set(Number(s.user_id), { available: Number(s.available), pending: Number(s.pending), withdrawn: Number(s.withdrawn) });
    const flagRows = ctx.db.prepare('SELECT user_id, COUNT(*) AS c FROM fraud_flags WHERE resolved = 0 GROUP BY user_id').all() as Array<{ user_id: number; c: number }>;
    const flags = new Map(flagRows.map((f) => [Number(f.user_id), Number(f.c)]));
    const list = users
      .filter((u) => {
        if (!q) return true;
        return [u.username, u.telegram_id, u.first_name, u.last_name, u.referral_code].some((v) => (v || '').toLowerCase().includes(q));
      })
      .map((u) => ({
        id: u.id,
        username: u.username,
        telegramId: u.telegram_id,
        displayName: [u.first_name, u.last_name].filter(Boolean).join(' ') || u.username || `User ${u.id}`,
        referralCode: u.referral_code,
        lang: u.lang,
        status: u.status,
        createdAt: u.created_at,
        lastSeenAt: u.last_seen_at,
        balances: totals.get(u.id) || { available: 0, pending: 0, withdrawn: 0 },
        flags: flags.get(u.id) || 0,
      }));
    json(ctx.res, 200, { users: list });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/admin/users/:id/status',
  auth: 'admin',
  handler: (ctx) => {
    const id = Number(ctx.params.id);
    const status = str(ctx.body?.status, 12);
    if (!['active', 'banned'].includes(status)) throw new HttpError(400, 'invalid_status', 'Invalid status.');
    const user = A.findUserById(ctx.db, id);
    if (!user || user.role !== 'user') throw new HttpError(404, 'not_found', 'User not found.');
    ctx.db.prepare('UPDATE users SET status = ? WHERE id = ?').run(status, id);
    if (status === 'banned') ctx.db.prepare("DELETE FROM sessions WHERE user_id = ? AND scope = 'user'").run(id);
    json(ctx.res, 200, { ok: true, status });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/admin/users/:id/balance',
  auth: 'admin',
  handler: (ctx) => {
    const id = Number(ctx.params.id);
    const user = A.findUserById(ctx.db, id);
    if (!user || user.role !== 'user') throw new HttpError(404, 'not_found', 'User not found.');
    const delta = Number(ctx.body?.delta);
    const note = str(ctx.body?.note, 200);
    if (!Number.isInteger(delta) || delta === 0) throw new HttpError(400, 'invalid_amount', 'Adjustment must be a non-zero integer.');
    if (Math.abs(delta) > 10_000 * MICROS) throw new HttpError(400, 'invalid_amount', 'Adjustment is too large.');
    if (!note) throw new HttpError(400, 'note_required', 'Reason is required.');
    tx(ctx.db, () => {
      if (delta < 0 && L.balances(ctx.db, id).available + delta < 0) {
        throw new HttpError(400, 'insufficient_balance', 'Adjustment exceeds available balance.');
      }
      L.addLedger(ctx.db, {
        userId: id,
        bucket: 'available',
        amount: delta,
        type: delta > 0 ? 'admin_credit' : 'admin_debit',
        note,
        refType: 'admin',
        refId: String(ctx.adminUserId ?? ''),
      });
    });
    json(ctx.res, 200, { balances: L.balances(ctx.db, id) });
  },
});

routes.push({
  method: 'GET',
  pattern: '/api/admin/tasks',
  auth: 'admin',
  handler: (ctx) => {
    const tasks = ctx.db.prepare('SELECT * FROM tasks ORDER BY sort ASC, id ASC').all() as unknown as TaskRow[];
    json(ctx.res, 200, { tasks: tasks.map(taskPublic) });
  },
});

function taskPayload(body: any) {
  const reward = Number(body?.reward);
  if (!Number.isInteger(reward) || reward < 0 || reward > 100 * MICROS) throw new HttpError(400, 'invalid_reward', 'Invalid reward.');
  const titleAr = str(body?.titleAr, 160);
  if (titleAr.length < 3) throw new HttpError(400, 'title_required', 'Arabic title is required.');
  return {
    type: ['app', 'social'].includes(body?.type) ? body.type : 'social',
    titleAr,
    titleEn: str(body?.titleEn, 160),
    descAr: str(body?.descAr, 600),
    descEn: str(body?.descEn, 600),
    proofHintAr: str(body?.proofHintAr, 300),
    proofHintEn: str(body?.proofHintEn, 300),
    reward,
    active: body?.active === undefined ? 1 : bool(body.active) ? 1 : 0,
    isDemo: bool(body?.isDemo) ? 1 : 0,
    sort: int(body?.sort, 100),
  };
}

routes.push({
  method: 'POST',
  pattern: '/api/admin/tasks',
  auth: 'admin',
  handler: (ctx) => {
    const p = taskPayload(ctx.body);
    const info = ctx.db
      .prepare(
        `INSERT INTO tasks (type, title_ar, title_en, desc_ar, desc_en, proof_hint_ar, proof_hint_en, reward, active, is_demo, sort, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(p.type, p.titleAr, p.titleEn, p.descAr, p.descEn, p.proofHintAr, p.proofHintEn, p.reward, p.active, p.isDemo, p.sort, iso());
    const row = ctx.db.prepare('SELECT * FROM tasks WHERE id = ?').get(Number(info.lastInsertRowid)) as unknown as TaskRow;
    json(ctx.res, 200, { task: taskPublic(row) });
  },
});

routes.push({
  method: 'PATCH',
  pattern: '/api/admin/tasks/:id',
  auth: 'admin',
  handler: (ctx) => {
    const id = Number(ctx.params.id);
    const existing = ctx.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as TaskRow | undefined;
    if (!existing) throw new HttpError(404, 'not_found', 'Task not found.');
    const merged = {
      type: ctx.body?.type ?? existing.type,
      titleAr: ctx.body?.titleAr ?? existing.title_ar,
      titleEn: ctx.body?.titleEn ?? existing.title_en,
      descAr: ctx.body?.descAr ?? existing.desc_ar,
      descEn: ctx.body?.descEn ?? existing.desc_en,
      proofHintAr: ctx.body?.proofHintAr ?? existing.proof_hint_ar,
      proofHintEn: ctx.body?.proofHintEn ?? existing.proof_hint_en,
      reward: ctx.body?.reward ?? existing.reward,
      active: ctx.body?.active === undefined ? Boolean(existing.active) : bool(ctx.body.active),
      isDemo: ctx.body?.isDemo === undefined ? Boolean(existing.is_demo) : bool(ctx.body.isDemo),
      sort: ctx.body?.sort ?? existing.sort,
    };
    const p = taskPayload(merged);
    ctx.db
      .prepare(
        `UPDATE tasks SET type = ?, title_ar = ?, title_en = ?, desc_ar = ?, desc_en = ?, proof_hint_ar = ?, proof_hint_en = ?,
         reward = ?, active = ?, is_demo = ?, sort = ? WHERE id = ?`,
      )
      .run(p.type, p.titleAr, p.titleEn, p.descAr, p.descEn, p.proofHintAr, p.proofHintEn, p.reward, p.active, p.isDemo, p.sort, id);
    const row = ctx.db.prepare('SELECT * FROM tasks WHERE id = ?').get(id) as unknown as TaskRow;
    json(ctx.res, 200, { task: taskPublic(row) });
  },
});

routes.push({
  method: 'DELETE',
  pattern: '/api/admin/tasks/:id',
  auth: 'admin',
  handler: (ctx) => {
    const id = Number(ctx.params.id);
    const used = ctx.db.prepare('SELECT COUNT(*) AS c FROM submissions WHERE task_id = ?').get(id) as { c: number };
    if (Number(used.c) > 0) {
      ctx.db.prepare('UPDATE tasks SET active = 0 WHERE id = ?').run(id);
      json(ctx.res, 200, { ok: true, archived: true });
      return;
    }
    ctx.db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
    json(ctx.res, 200, { ok: true, archived: false });
  },
});

routes.push({
  method: 'GET',
  pattern: '/api/admin/submissions',
  auth: 'admin',
  handler: (ctx) => {
    const status = str(ctx.url.searchParams.get('status'), 20) || 'pending';
    const allowed = ['pending', 'approved', 'rejected', 'all'];
    const filter = allowed.includes(status) ? status : 'pending';
    const rows = ctx.db
      .prepare(
        `SELECT s.*, u.username, u.first_name, u.status AS user_status, t.title_ar, t.title_en, t.reward, t.type AS task_type,
                (SELECT COUNT(*) FROM fraud_flags f WHERE f.user_id = s.user_id AND f.resolved = 0) AS user_flags
         FROM submissions s
         JOIN users u ON u.id = s.user_id
         JOIN tasks t ON t.id = s.task_id
         WHERE (? = 'all' OR s.status = ?)
         ORDER BY CASE WHEN ? = 'pending' THEN s.id END ASC, s.id DESC LIMIT 200`,
      )
      .all(filter, filter, filter) as unknown as Array<SubmissionRow & { username: string | null; first_name: string | null; user_status: string; title_ar: string; title_en: string; reward: number; task_type: string; user_flags: number }>;
    json(ctx.res, 200, {
      submissions: rows.map((r) => ({
        ...submissionPublic(r),
        userName: [r.first_name, r.username].filter(Boolean).join(' • ') || `User ${r.user_id}`,
        userStatus: r.user_status,
        taskTitleAr: r.title_ar,
        taskTitleEn: r.title_en,
        taskType: r.task_type,
        reward: Number(r.reward),
        userFlags: Number(r.user_flags),
      })),
    });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/admin/submissions/:id/review',
  auth: 'admin',
  handler: (ctx) => {
    const id = Number(ctx.params.id);
    const action = str(ctx.body?.action, 12);
    const note = str(ctx.body?.note, 300);
    if (!['approve', 'reject'].includes(action)) throw new HttpError(400, 'invalid_action', 'Invalid action.');
    const result = tx(ctx.db, () => {
      const sub = ctx.db.prepare('SELECT * FROM submissions WHERE id = ?').get(id) as SubmissionRow | undefined;
      if (!sub) throw new HttpError(404, 'not_found', 'Submission not found.');
      if (sub.status !== 'pending') throw new HttpError(409, 'already_reviewed', 'Submission already reviewed.');
      const now = iso();
      if (action === 'reject') {
        if (!note) throw new HttpError(400, 'note_required', 'A rejection reason is required.');
        ctx.db
          .prepare("UPDATE submissions SET status = 'rejected', review_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?")
          .run(note, now, ctx.adminUserId, id);
        return { credited: 0, referralCredited: 0 };
      }
      const task = ctx.db.prepare('SELECT * FROM tasks WHERE id = ?').get(sub.task_id) as unknown as TaskRow;
      ctx.db
        .prepare("UPDATE submissions SET status = 'approved', review_note = ?, reviewed_at = ?, reviewed_by = ? WHERE id = ?")
        .run(note || null, now, ctx.adminUserId, id);
      const reward = Number(task.reward);
      if (reward > 0) {
        L.addLedger(ctx.db, {
          userId: sub.user_id,
          bucket: 'available',
          amount: reward,
          type: 'task',
          note: `Task #${task.id} approved`,
          refType: 'submission',
          refId: String(sub.id),
        });
      }
      const user = A.findUserById(ctx.db, sub.user_id)!;
      const referralCredited = L.maybeCreditReferral(ctx.db, user);
      return { credited: reward, referralCredited };
    });
    const row = ctx.db.prepare('SELECT * FROM submissions WHERE id = ?').get(id) as unknown as SubmissionRow;
    json(ctx.res, 200, { submission: submissionPublic(row), ...result });
  },
});

routes.push({
  method: 'GET',
  pattern: '/api/admin/withdrawals',
  auth: 'admin',
  handler: (ctx) => {
    const status = str(ctx.url.searchParams.get('status'), 20) || 'all';
    const allowed = ['pending', 'approved', 'paid', 'rejected', 'all'];
    const filter = allowed.includes(status) ? status : 'all';
    const rows = ctx.db
      .prepare(
        `SELECT w.*, u.username, u.first_name, u.status AS user_status
         FROM withdrawals w JOIN users u ON u.id = w.user_id
         WHERE (? = 'all' OR w.status = ?)
         ORDER BY w.id DESC LIMIT 200`,
      )
      .all(filter, filter) as unknown as Array<WithdrawalRow & { username: string | null; first_name: string | null; user_status: string }>;
    json(ctx.res, 200, {
      withdrawals: rows.map((r) => ({
        ...withdrawalPublic(r),
        userName: [r.first_name, r.username].filter(Boolean).join(' • ') || `User ${r.user_id}`,
        userStatus: r.user_status,
      })),
      capabilities: capabilities(),
    });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/admin/withdrawals/:id/review',
  auth: 'admin',
  handler: async (ctx) => {
    const id = Number(ctx.params.id);
    const action = str(ctx.body?.action, 12);
    const note = str(ctx.body?.note, 300);
    let payoutRef = str(ctx.body?.payoutRef, 120);
    const executeLive = bool(ctx.body?.executeLive);
    if (!['approve', 'reject', 'paid'].includes(action)) throw new HttpError(400, 'invalid_action', 'Invalid action.');
    const caps = capabilities();
    let livePayout: { batchId: string; status: string } | null = null;

    if (action === 'paid') {
      const pre = ctx.db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as WithdrawalRow | undefined;
      if (!pre) throw new HttpError(404, 'not_found', 'Withdrawal not found.');
      if (pre.status !== 'approved') throw new HttpError(409, 'invalid_state', 'Request must be approved first.');
      if (!caps.paymentIntegration) {
        throw new HttpError(
          409,
          'payment_integration_required',
          'No payment integration is configured. Configure PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET (or PAYMENT_PROVIDER) before recording payouts.',
        );
      }
      if (executeLive) {
        if (!caps.paypalConfigured || pre.method !== 'paypal') {
          throw new HttpError(409, 'live_payout_unavailable', 'Live payout execution is only available for PayPal requests with PayPal credentials configured.');
        }
        try {
          livePayout = await sendPaypalPayout({
            email: pre.destination,
            amountMicros: Number(pre.amount),
            note: `NOVEX EARN withdrawal #${id}`,
            requestId: `NXWD${id}${Date.now().toString(36).toUpperCase()}`,
          });
        } catch (err) {
          throw new HttpError(502, 'paypal_payout_failed', err instanceof Error ? err.message : 'PayPal payout failed.');
        }
        if (!livePayout.batchId) throw new HttpError(502, 'paypal_payout_failed', 'PayPal did not return a payout batch id.');
        payoutRef = livePayout.batchId;
      }
      if (payoutRef.length < 4) throw new HttpError(400, 'payout_ref_required', 'A payout reference is required.');
    }

    tx(ctx.db, () => {
      const w = ctx.db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as WithdrawalRow | undefined;
      if (!w) throw new HttpError(404, 'not_found', 'Withdrawal not found.');
      const now = iso();
      const amount = Number(w.amount);

      if (action === 'approve') {
        if (w.status !== 'pending') throw new HttpError(409, 'invalid_state', 'Only pending requests can be approved.');
        ctx.db
          .prepare("UPDATE withdrawals SET status = 'approved', note = ?, updated_at = ?, reviewed_by = ? WHERE id = ?")
          .run(note || w.note, now, ctx.adminUserId, id);
        return;
      }

      if (action === 'reject') {
        if (w.status !== 'pending' && w.status !== 'approved') {
          throw new HttpError(409, 'invalid_state', 'This request can no longer be rejected.');
        }
        ctx.db
          .prepare("UPDATE withdrawals SET status = 'rejected', note = ?, updated_at = ?, reviewed_by = ? WHERE id = ?")
          .run(note || 'Rejected', now, ctx.adminUserId, id);
        L.addLedger(ctx.db, {
          userId: w.user_id,
          bucket: 'pending',
          amount: -amount,
          type: 'withdrawal_refund',
          note: `Withdrawal #${id} rejected — hold released`,
          refType: 'withdrawal',
          refId: String(id),
        });
        L.addLedger(ctx.db, {
          userId: w.user_id,
          bucket: 'available',
          amount,
          type: 'withdrawal_refund',
          note: `Refund for rejected withdrawal #${id}`,
          refType: 'withdrawal',
          refId: String(id),
        });
        return;
      }

      // action === 'paid'
      if (w.status !== 'approved') throw new HttpError(409, 'invalid_state', 'Request must be approved first.');
      if (!caps.paymentIntegration) {
        throw new HttpError(
          409,
          'payment_integration_required',
          'No payment integration is configured. Configure PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET (or PAYMENT_PROVIDER) before recording payouts.',
        );
      }
      if (payoutRef.length < 4 || payoutRef === '________') throw new HttpError(400, 'payout_ref_required', 'A payout reference is required.');
      ctx.db
        .prepare("UPDATE withdrawals SET status = 'paid', payout_ref = ?, note = ?, updated_at = ?, reviewed_by = ? WHERE id = ?")
        .run(payoutRef, note || w.note, now, ctx.adminUserId, id);
      L.addLedger(ctx.db, {
        userId: w.user_id,
        bucket: 'pending',
        amount: -amount,
        type: 'withdrawal_paid',
        note: `Withdrawal #${id} paid (${caps.paymentProvider || 'manual'})`,
        refType: 'withdrawal',
        refId: String(id),
      });
      L.addLedger(ctx.db, {
        userId: w.user_id,
        bucket: 'withdrawn',
        amount,
        type: 'withdrawal_paid',
        note: `Paid out ref ${payoutRef}`,
        refType: 'withdrawal',
        refId: String(id),
      });
    });

    const row = ctx.db.prepare('SELECT * FROM withdrawals WHERE id = ?').get(id) as unknown as WithdrawalRow;
    json(ctx.res, 200, { request: withdrawalPublic(row), livePayout });
  },
});

routes.push({
  method: 'GET',
  pattern: '/api/admin/settings',
  auth: 'admin',
  handler: (ctx) => {
    const settings = getSettings(ctx.db);
    json(ctx.res, 200, {
      settings,
      capabilities: capabilities(),
      env: {
        adsPostbackUrl: `${baseUrl(ctx)}/api/ads/postback`,
        adsPostbackSignature: 'HMAC_SHA256(AD_PROVIDER_POSTBACK_SECRET, "<sid>:<uid>") hex, query params sid, uid, sig',
        adProviderUrlConfigured: Boolean(config.adProvider.url),
        adProviderSecretConfigured: Boolean(config.adProvider.postbackSecret),
        telegramBotTokenConfigured: Boolean(config.telegramBotToken),
        paymentProvider: capabilities().paymentProvider,
        adminPasswordConfigured: Boolean(config.adminPassword),
      },
    });
  },
});

routes.push({
  method: 'PATCH',
  pattern: '/api/admin/settings',
  auth: 'admin',
  handler: (ctx) => {
    const body = ctx.body || {};
    const patch: any = {};
    const clampInt = (v: unknown, min: number, max: number, label: string) => {
      const n = Number(v);
      if (!Number.isFinite(n)) throw new HttpError(400, 'invalid_setting', `${label} must be a number.`);
      return Math.min(max, Math.max(min, Math.round(n)));
    };
    if (body.rewards) {
      const r = body.rewards;
      patch.rewards = {
        checkin: clampInt(r.checkin, 0, 50 * MICROS, 'checkin'),
        ad: clampInt(r.ad, 0, 50 * MICROS, 'ad'),
        referral: clampInt(r.referral, 0, 200 * MICROS, 'referral'),
        adDailyLimit: clampInt(r.adDailyLimit, 0, 200, 'adDailyLimit'),
        adCooldownSeconds: clampInt(r.adCooldownSeconds, 0, 3600, 'adCooldownSeconds'),
        referralQualifyTasks: clampInt(r.referralQualifyTasks, 1, 50, 'referralQualifyTasks'),
        adsEnabled: bool(r.adsEnabled),
      };
    }
    if (body.withdrawals) {
      patch.withdrawals = {};
      for (const key of ['usdt_trc20', 'paypal', 'mobile_credit']) {
        const m = body.withdrawals[key];
        if (!m) continue;
        patch.withdrawals[key] = {
          min: clampInt(m.min, MICROS / 4, 10_000 * MICROS, `${key}.min`),
          enabled: bool(m.enabled),
        };
      }
    }
    if (body.antiFraud) {
      const a = body.antiFraud;
      patch.antiFraud = {
        duplicateProof: bool(a.duplicateProof),
        maxOpenWithdrawals: clampInt(a.maxOpenWithdrawals, 1, 5, 'maxOpenWithdrawals'),
        requireApprovedTasksForWithdraw: clampInt(a.requireApprovedTasksForWithdraw, 0, 50, 'requireApprovedTasksForWithdraw'),
        maxDemoAccountsPerDevice: clampInt(a.maxDemoAccountsPerDevice, 1, 20, 'maxDemoAccountsPerDevice'),
      };
    }
    if (body.ads) {
      patch.ads = { providerName: str(body.ads.providerName, 60) };
    }
    const settings = patchSettings(ctx.db, patch);
    json(ctx.res, 200, { settings });
  },
});

routes.push({
  method: 'GET',
  pattern: '/api/admin/fraud',
  auth: 'admin',
  handler: (ctx) => {
    const rows = ctx.db
      .prepare(
        `SELECT f.*, u.username, u.first_name
         FROM fraud_flags f LEFT JOIN users u ON u.id = f.user_id
         ORDER BY f.resolved ASC, f.id DESC LIMIT 150`,
      )
      .all() as Array<{ id: number; user_id: number | null; kind: string; detail: string; severity: string; created_at: string; resolved: number; username: string | null; first_name: string | null }>;
    const settings = getSettings(ctx.db);
    json(ctx.res, 200, {
      flags: rows.map((r) => ({
        id: r.id,
        userId: r.user_id,
        userName: [r.first_name, r.username].filter(Boolean).join(' • ') || (r.user_id ? `User ${r.user_id}` : 'system'),
        kind: r.kind,
        detail: r.detail,
        severity: r.severity,
        createdAt: r.created_at,
        resolved: Boolean(r.resolved),
      })),
      antiFraud: settings.antiFraud,
    });
  },
});

routes.push({
  method: 'POST',
  pattern: '/api/admin/fraud/:id/resolve',
  auth: 'admin',
  handler: (ctx) => {
    const id = Number(ctx.params.id);
    ctx.db.prepare('UPDATE fraud_flags SET resolved = 1 WHERE id = ?').run(id);
    json(ctx.res, 200, { ok: true });
  },
});

export function matchRoute(method: string, pathname: string): { route: Route; params: Record<string, string> } | null {
  for (const route of routes) {
    if (route.method !== method) continue;
    const routeParts = route.pattern.split('/');
    const pathParts = pathname.split('/');
    if (routeParts.length !== pathParts.length) continue;
    const params: Record<string, string> = {};
    let matched = true;
    for (let i = 0; i < routeParts.length; i++) {
      const rp = routeParts[i];
      if (rp.startsWith(':')) params[rp.slice(1)] = decodeURIComponent(pathParts[i]);
      else if (rp !== pathParts[i]) {
        matched = false;
        break;
      }
    }
    if (matched) return { route, params };
  }
  return null;
}
