import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';
import { config } from './config';
import type { UserRow } from './types';

export function randomId(bytes = 24) {
  return crypto.randomBytes(bytes).toString('hex');
}

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

export function sessionCookie(name: string, value: string, maxAgeSeconds: number, secure: boolean) {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookie(name: string) {
  return `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
}

export function createSession(db: DatabaseSync, userId: number, scope: 'user' | 'admin') {
  const id = randomId(32);
  const now = new Date();
  const expires = new Date(now.getTime() + config.sessionTtlDays * 24 * 3600 * 1000);
  db.prepare('INSERT INTO sessions (id, user_id, scope, created_at, expires_at) VALUES (?, ?, ?, ?, ?)').run(
    id,
    userId,
    scope,
    now.toISOString(),
    expires.toISOString(),
  );
  return { id, maxAge: config.sessionTtlDays * 24 * 3600 };
}

export function readSession(db: DatabaseSync, req: IncomingMessage) {
  const cookies = parseCookies(req.headers.cookie);
  return {
    userSessionId: cookies['nx_sid'] || '',
    adminSessionId: cookies['nx_admin'] || '',
  };
}

export function resolveSession(db: DatabaseSync, id: string, scope: 'user' | 'admin') {
  if (!id || id.length !== 64 || !/^[a-f0-9]+$/.test(id)) return null;
  const row = db
    .prepare('SELECT id, user_id, scope, expires_at FROM sessions WHERE id = ? AND scope = ?')
    .get(id, scope) as { id: string; user_id: number; scope: string; expires_at: string } | undefined;
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE id = ?').run(id);
    return null;
  }
  return row;
}

export function safeEqual(a: string, b: string) {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function safeEqualHex(a: string, b: string) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (!/^[a-f0-9]+$/i.test(a) || !/^[a-f0-9]+$/i.test(b)) return false;
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length === 0 || bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export type TelegramUser = {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  language_code?: string;
  photo_url?: string;
};

export function verifyTelegramInitData(initData: string, botToken: string, maxAgeSeconds = 86400) {
  if (!initData || typeof initData !== 'string') return { ok: false as const, reason: 'empty' };
  if (!botToken) return { ok: false as const, reason: 'not_configured' };
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return { ok: false as const, reason: 'missing_hash' };
  params.delete('hash');
  const pairs: Array<[string, string]> = [];
  for (const [k, v] of params.entries()) pairs.push([k, v]);
  const dataCheckString = pairs
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computed = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  if (!safeEqualHex(computed, hash)) return { ok: false as const, reason: 'bad_signature' };

  const authDate = Number(params.get('auth_date') || 0);
  if (!authDate || !Number.isFinite(authDate)) return { ok: false as const, reason: 'missing_auth_date' };
  const ageSeconds = Math.abs(Date.now() / 1000 - authDate);
  if (ageSeconds > maxAgeSeconds) return { ok: false as const, reason: 'expired' };

  let user: TelegramUser;
  try {
    user = JSON.parse(params.get('user') || '') as TelegramUser;
  } catch {
    return { ok: false as const, reason: 'bad_user' };
  }
  if (!user || typeof user.id !== 'number') return { ok: false as const, reason: 'bad_user' };

  return {
    ok: true as const,
    user,
    authDate,
    startParam: params.get('start_param') || '',
  };
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateReferralCode(db: DatabaseSync) {
  for (let attempt = 0; attempt < 20; attempt++) {
    let code = 'NX';
    const bytes = crypto.randomBytes(6);
    for (let i = 0; i < 6; i++) code += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
    const existing = db.prepare('SELECT id FROM users WHERE referral_code = ?').get(code) as { id: number } | undefined;
    if (!existing) return code;
  }
  return 'NX' + randomId(4).toUpperCase();
}

export function normalizeRefCode(raw: string | null | undefined) {
  if (!raw) return '';
  const cleaned = String(raw).trim().toUpperCase().replace(/^REF[_:-]?/, '');
  return /^[A-Z0-9]{4,16}$/.test(cleaned) ? cleaned : '';
}

export function findUserById(db: DatabaseSync, id: number) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined;
}

export function userPublic(user: UserRow) {
  const display = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || `مستخدم ${user.id}`;
  return {
    id: user.id,
    username: user.username,
    firstName: user.first_name,
    lastName: user.last_name,
    displayName: display,
    photoUrl: user.photo_url,
    lang: user.lang,
    status: user.status,
    referralCode: user.referral_code,
    telegramLinked: Boolean(user.telegram_id),
    isDemo: !user.telegram_id,
    createdAt: user.created_at,
  };
}
