import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Settings } from './types';

export const MICROS = 1_000_000; // 1 USD = 1,000,000 micro-units (demo ledger)

export const DEFAULT_SETTINGS: Settings = {
  rewards: {
    checkin: 50_000, // $0.05
    ad: 20_000, // $0.02
    referral: 500_000, // $0.50
    adDailyLimit: 10,
    adCooldownSeconds: 30,
    referralQualifyTasks: 1,
    adsEnabled: true,
  },
  withdrawals: {
    usdt_trc20: { min: 5 * MICROS, enabled: true },
    paypal: { min: 5 * MICROS, enabled: true },
    mobile_credit: { min: 2 * MICROS, enabled: true },
  },
  antiFraud: {
    duplicateProof: true,
    maxOpenWithdrawals: 1,
    requireApprovedTasksForWithdraw: 0,
    maxDemoAccountsPerDevice: 2,
  },
  ads: { providerName: '' },
};

function deepMerge<T>(base: T, patch: any): T {
  if (patch === null || typeof patch !== 'object' || Array.isArray(patch)) return (patch ?? base) as T;
  const out: any = Array.isArray(base) ? [...(base as any)] : { ...(base as any) };
  for (const key of Object.keys(patch)) {
    const cur = (out as any)[key];
    const val = patch[key];
    if (cur && typeof cur === 'object' && !Array.isArray(cur) && val && typeof val === 'object') {
      out[key] = deepMerge(cur, val);
    } else if (val !== undefined) {
      out[key] = val;
    }
  }
  return out as T;
}

export function openDb(dataDir: string): DatabaseSync {
  fs.mkdirSync(dataDir, { recursive: true });
  const db = new DatabaseSync(path.join(dataDir, 'novex.db'));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  migrate(db);
  seed(db);
  return db;
}

export function migrate(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      telegram_id TEXT UNIQUE,
      username TEXT,
      first_name TEXT,
      last_name TEXT,
      photo_url TEXT,
      lang TEXT NOT NULL DEFAULT 'ar',
      role TEXT NOT NULL DEFAULT 'user',
      status TEXT NOT NULL DEFAULT 'active',
      referral_code TEXT NOT NULL UNIQUE,
      referred_by INTEGER REFERENCES users(id),
      device TEXT,
      signup_ip TEXT,
      created_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER,
      scope TEXT NOT NULL DEFAULT 'user',
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      bucket TEXT NOT NULL,
      amount INTEGER NOT NULL,
      type TEXT NOT NULL,
      note TEXT,
      ref_type TEXT,
      ref_id TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_ledger_user_bucket ON ledger(user_id, bucket);
    CREATE INDEX IF NOT EXISTS idx_ledger_user_created ON ledger(user_id, created_at);
    CREATE TABLE IF NOT EXISTS checkins (
      user_id INTEGER NOT NULL REFERENCES users(id),
      day TEXT NOT NULL,
      amount INTEGER NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, day)
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      type TEXT NOT NULL DEFAULT 'social',
      title_ar TEXT NOT NULL,
      title_en TEXT NOT NULL DEFAULT '',
      desc_ar TEXT NOT NULL DEFAULT '',
      desc_en TEXT NOT NULL DEFAULT '',
      proof_hint_ar TEXT NOT NULL DEFAULT '',
      proof_hint_en TEXT NOT NULL DEFAULT '',
      reward INTEGER NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      is_demo INTEGER NOT NULL DEFAULT 1,
      sort INTEGER NOT NULL DEFAULT 100,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS submissions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES tasks(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      proof_text TEXT,
      proof_url TEXT,
      proof_hash TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      review_note TEXT,
      created_at TEXT NOT NULL,
      reviewed_at TEXT,
      reviewed_by INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_submissions_user ON submissions(user_id, status);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_submissions_active
      ON submissions(task_id, user_id) WHERE status IN ('pending', 'approved');
    CREATE TABLE IF NOT EXISTS withdrawals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      method TEXT NOT NULL,
      destination TEXT NOT NULL,
      amount INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      note TEXT,
      payout_ref TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      reviewed_by INTEGER
    );
    CREATE INDEX IF NOT EXISTS idx_withdrawals_user ON withdrawals(user_id, status);
    CREATE TABLE IF NOT EXISTS ad_sessions (
      id TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL,
      provider TEXT NOT NULL,
      reward INTEGER NOT NULL,
      token TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'created',
      created_at TEXT NOT NULL,
      verified_at TEXT,
      ip TEXT
    );
    CREATE TABLE IF NOT EXISTS ad_rewards (
      user_id INTEGER NOT NULL,
      day TEXT NOT NULL,
      count INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, day)
    );
    CREATE TABLE IF NOT EXISTS fraud_flags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      kind TEXT NOT NULL,
      detail TEXT,
      severity TEXT NOT NULL DEFAULT 'medium',
      created_at TEXT NOT NULL,
      resolved INTEGER NOT NULL DEFAULT 0
    );
  `);
}

export function seed(db: DatabaseSync) {
  const now = new Date().toISOString();
  const defaults = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
  for (const [key, value] of Object.entries(defaults)) {
    const existing = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!existing) {
      db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(key, JSON.stringify(value));
    }
  }

  const taskCount = (db.prepare('SELECT COUNT(*) AS c FROM tasks').get() as { c: number }).c;
  if (taskCount === 0) {
    const insert = db.prepare(
      `INSERT INTO tasks (type, title_ar, title_en, desc_ar, desc_en, proof_hint_ar, proof_hint_en, reward, active, is_demo, sort, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`,
    );
    const tasks: Array<[string, string, string, string, string, string, string, number, number]> = [
      ['social', 'متابعة قناة NOVEX الرسمية على تيليجرام', 'Follow the official NOVEX Telegram channel',
        'اشترك في قناة NOVEX الرسمية على تيليجرام وأبقِ الإشعارات مفعّلة.', 'Join the official NOVEX Telegram channel and keep notifications on.',
        'أرسل اسم المستخدم على تيليجرام (مثال: @novex_user).', 'Submit your Telegram username (e.g. @novex_user).', 50_000, 10],
      ['app', 'تثبيت تطبيق NOVEX Demo Wallet', 'Install the NOVEX Demo Wallet app',
        'حمّل التطبيق التجريبي، افتحه مرة واحدة، ثم أرسل اسم الحساب داخل التطبيق.', 'Download the demo app, open it once, then submit the account name inside the app.',
        'أرسل اسم الحساب داخل التطبيق + لقطة الشاشة عبر رابط (اختياري).', 'Submit the in-app account name + optional screenshot link.', 150_000, 20],
      ['social', 'مشاركة منشور NOVEX مع الجمهور', 'Share a NOVEX post publicly',
        'أعد نشر المنشور الأخير على حسابك العام لمدة 24 ساعة على الأقل.', 'Repost the latest post on your public account for at least 24 hours.',
        'أرسل رابط المنشور بعد إعادة النشر.', 'Submit the post link after reposting.', 60_000, 30],
      ['social', 'الانضمام إلى مجموعة النقاش', 'Join the discussion group',
        'انضم إلى مجموعة نقاش NOVEX وشارك في أول نقاش.', 'Join the NOVEX discussion group and take part in a first thread.',
        'أرسل اسم المستخدم في المجموعة.', 'Submit your username in the group.', 40_000, 40],
      ['app', 'تجربة تطبيق الألعاب التجريبي', 'Try the demo games app',
        'ثبّت التطبيق التجريبي ووصل إلى المستوى الثاني ثم أرسل الدليل.', 'Install the demo app, reach level 2, then submit proof.',
        'أرسل اسم اللاعب ورقم المستوى.', 'Submit the player name and level.', 120_000, 50],
      ['app', 'تقييم المنصة على المتجر', 'Rate the platform on the store',
        'قيّم التطبيق التجريبي بخمس نجوم واكتب مراجعة قصيرة.', 'Rate the demo app five stars and write a short review.',
        'أرسل رابط المراجعة أو لقطة شاشة للتقييم.', 'Submit the review link or a screenshot link.', 250_000, 60],
    ];
    for (const t of tasks) {
      insert.run(t[0], t[1], t[2], t[3], t[4], t[5], t[6], t[7], t[8], now);
    }
  }
}

export function getSettings(db: DatabaseSync): Settings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
  let out: any = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
  for (const row of rows) {
    try {
      out = deepMerge(out, JSON.parse(row.value));
    } catch {
      /* ignore malformed */
    }
  }
  return out as Settings;
}

export function patchSettings(db: DatabaseSync, patch: Partial<Settings>) {
  const current = getSettings(db);
  const groups = ['rewards', 'withdrawals', 'antiFraud', 'ads'] as const;
  for (const group of groups) {
    if (patch[group] !== undefined) {
      const merged = deepMerge((current as any)[group], (patch as any)[group]);
      db.prepare(
        'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
      ).run(group, JSON.stringify(merged));
    }
  }
  return getSettings(db);
}

export function tx<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
