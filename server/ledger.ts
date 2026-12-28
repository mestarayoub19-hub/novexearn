import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { LedgerRow, UserRow } from './types';
import { getSettings } from './db';

export const TZ_OFFSET_MINUTES = 180; // UTC+3 (Arabia Standard Time)

export function dayKey(ts: number = Date.now()) {
  return new Date(ts + TZ_OFFSET_MINUTES * 60_000).toISOString().slice(0, 10);
}

export function dayStartMs(ts: number = Date.now()) {
  const shifted = ts + TZ_OFFSET_MINUTES * 60_000;
  const start = Math.floor(shifted / 86_400_000) * 86_400_000;
  return start - TZ_OFFSET_MINUTES * 60_000;
}

export function nextResetMs(ts: number = Date.now()) {
  return dayStartMs(ts) + 86_400_000;
}

export type Balances = { available: number; pending: number; withdrawn: number };

export function balances(db: DatabaseSync, userId: number): Balances {
  const rows = db
    .prepare('SELECT bucket, COALESCE(SUM(amount), 0) AS total FROM ledger WHERE user_id = ? GROUP BY bucket')
    .all(userId) as Array<{ bucket: string; total: number }>;
  const out: Balances = { available: 0, pending: 0, withdrawn: 0 };
  for (const row of rows) {
    if (row.bucket === 'available') out.available = Number(row.total);
    if (row.bucket === 'pending') out.pending = Number(row.total);
    if (row.bucket === 'withdrawn') out.withdrawn = Number(row.total);
  }
  return out;
}

export function addLedger(
  db: DatabaseSync,
  entry: {
    userId: number;
    bucket: 'available' | 'pending' | 'withdrawn';
    amount: number;
    type: string;
    note?: string | null;
    refType?: string | null;
    refId?: string | null;
    createdAt?: string;
  },
) {
  if (!Number.isInteger(entry.amount) || entry.amount === 0) throw new Error('Invalid ledger amount');
  const info = db
    .prepare(
      'INSERT INTO ledger (user_id, bucket, amount, type, note, ref_type, ref_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      entry.userId,
      entry.bucket,
      entry.amount,
      entry.type,
      entry.note ?? null,
      entry.refType ?? null,
      entry.refId ?? null,
      entry.createdAt ?? new Date().toISOString(),
    );
  return Number(info.lastInsertRowid);
}

export function todayEarned(db: DatabaseSync, userId: number) {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) AS total FROM ledger
       WHERE user_id = ? AND bucket = 'available' AND amount > 0 AND created_at >= ?
         AND type IN ('checkin', 'ad', 'task', 'referral')`,
    )
    .get(userId, new Date(dayStartMs()).toISOString()) as { total: number };
  return Number(row.total);
}

export function todayAdCount(db: DatabaseSync, userId: number) {
  const row = db.prepare('SELECT count FROM ad_rewards WHERE user_id = ? AND day = ?').get(userId, dayKey()) as
    | { count: number }
    | undefined;
  return row ? Number(row.count) : 0;
}

export function checkinStreak(db: DatabaseSync, userId: number) {
  const rows = db
    .prepare('SELECT day FROM checkins WHERE user_id = ? ORDER BY day DESC LIMIT 400')
    .all(userId) as Array<{ day: string }>;
  const days = new Set(rows.map((r) => r.day));
  let streak = 0;
  let cursor = dayStartMs();
  if (!days.has(dayKey(cursor))) cursor -= 86_400_000;
  while (days.has(dayKey(cursor))) {
    streak += 1;
    cursor -= 86_400_000;
  }
  return streak;
}

export function approvedTaskCount(db: DatabaseSync, userId: number) {
  const row = db.prepare("SELECT COUNT(*) AS c FROM submissions WHERE user_id = ? AND status = 'approved'").get(userId) as {
    c: number;
  };
  return Number(row.c);
}

export function proofHash(proofText: string | null, proofUrl: string | null) {
  const normalize = (s: string | null) => (s || '').trim().toLowerCase().replace(/\s+/g, ' ').replace(/\/+$/, '');
  return crypto.createHash('sha256').update(`${normalize(proofUrl)}|${normalize(proofText)}`).digest('hex');
}

/**
 * Credits the referrer once the referred user satisfies the verified condition
 * (a configurable number of approved task submissions).
 * Returns the credited amount in micro-units (0 when nothing was credited).
 */
export function maybeCreditReferral(db: DatabaseSync, referredUser: UserRow) {
  if (!referredUser.referred_by) return 0;
  const settings = getSettings(db);
  const needed = Math.max(1, Number(settings.rewards.referralQualifyTasks) || 1);
  if (approvedTaskCount(db, referredUser.id) < needed) return 0;

  const existing = db
    .prepare("SELECT id FROM ledger WHERE user_id = ? AND type = 'referral' AND ref_type = 'referred_user' AND ref_id = ?")
    .get(referredUser.referred_by, String(referredUser.id)) as { id: number } | undefined;
  if (existing) return 0;
  if (settings.rewards.referral <= 0) return 0;

  const referrer = db.prepare('SELECT id, status FROM users WHERE id = ?').get(referredUser.referred_by) as
    | { id: number; status: string }
    | undefined;
  if (!referrer) return 0;

  addLedger(db, {
    userId: referrer.id,
    bucket: 'available',
    amount: Math.round(settings.rewards.referral),
    type: 'referral',
    note: `Referral reward — qualified referral #${referredUser.id}`,
    refType: 'referred_user',
    refId: String(referredUser.id),
  });
  return Math.round(settings.rewards.referral);
}

export function recentLedger(db: DatabaseSync, userId: number, limit = 8): LedgerRow[] {
  return db.prepare('SELECT * FROM ledger WHERE user_id = ? ORDER BY id DESC LIMIT ?').all(userId, limit) as unknown as LedgerRow[];
}
