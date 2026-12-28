// Focused API integration tests for NOVEX EARN.
// Spawns the real bundled server on a random port with a temporary data directory
// and exercises the actual HTTP contract (server-side ledger, auth, capabilities).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TEST_ADMIN_PASSCODE = 'novex-admin-test';
const CHECKIN_REWARD = 50_000; // DEFAULT_SETTINGS.rewards.checkin
const USDT_MIN = 5_000_000; // 5 USD in micro-units

let server;
let serverLog = '';
let baseUrl = '';
let dataDir = '';

const state = {
  userCookie: null,
  user: null,
  referralCode: '',
  taskId: 0,
  adminCookie: null,
  secondUserId: 0,
};

function ensureServerBundle() {
  const out = path.join(root, 'dist-server', 'index.js');
  const serverDir = path.join(root, 'server');
  const newestSource = Math.max(
    ...fs
      .readdirSync(serverDir)
      .filter((f) => f.endsWith('.ts'))
      .map((f) => fs.statSync(path.join(serverDir, f)).mtimeMs),
  );
  if (!fs.existsSync(out) || fs.statSync(out).mtimeMs < newestSource) {
    execFileSync(process.execPath, [path.join(root, 'scripts', 'build-server.mjs')], { cwd: root, stdio: 'pipe' });
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function setCookieHeader(res) {
  if (typeof res.headers.getSetCookie === 'function') return res.headers.getSetCookie();
  const raw = res.headers.get('set-cookie');
  return raw ? [raw] : [];
}

function cookiePair(res, name) {
  for (const raw of setCookieHeader(res)) {
    const pair = raw.split(';')[0].trim();
    if (pair.startsWith(`${name}=`)) return pair;
  }
  return null;
}

async function api(pathname, { method = 'GET', body, cookie, origin } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  if (origin) headers.Origin = origin;
  const res = await fetch(`${baseUrl}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* non-JSON response */
  }
  return { res, json, text };
}

before(async () => {
  ensureServerBundle();
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'novex-earn-test-'));
  const port = await getFreePort();
  baseUrl = `http://127.0.0.1:${port}`;

  const env = { ...process.env };
  for (const key of [
    'ADMIN_PASSWORD',
    'TELEGRAM_BOT_TOKEN',
    'AD_PROVIDER_NAME',
    'AD_PROVIDER_URL',
    'AD_PROVIDER_POSTBACK_SECRET',
    'PAYMENT_PROVIDER',
    'PAYPAL_CLIENT_ID',
    'PAYPAL_CLIENT_SECRET',
    'PUBLIC_URL',
  ]) {
    delete env[key];
  }
  env.PORT = String(port);
  env.DATA_DIR = dataDir;
  env.DEMO_ADMIN_PASSCODE = TEST_ADMIN_PASSCODE;

  server = spawn(process.execPath, [path.join(root, 'dist-server', 'index.js')], {
    cwd: root,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  server.stdout.on('data', (chunk) => {
    serverLog += chunk.toString();
  });
  server.stderr.on('data', (chunk) => {
    serverLog += chunk.toString();
  });

  const deadline = Date.now() + 15_000;
  let ready = false;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) break;
    try {
      const { res } = await api('/api/health');
      if (res.status === 200) {
        ready = true;
        break;
      }
    } catch {
      /* not accepting connections yet */
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  assert.ok(ready, `server did not become ready on ${baseUrl}\n${serverLog}`);
});

after(async () => {
  if (server && server.exitCode === null) {
    server.kill('SIGTERM');
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (server.exitCode === null) server.kill('SIGKILL');
        resolve();
      }, 3000);
      timer.unref();
      server.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

test('public contract: health and bootstrap report capabilities honestly', async () => {
  const health = await api('/api/health');
  assert.equal(health.res.status, 200);
  assert.equal(health.json.ok, true);
  assert.equal(health.json.app, 'NOVEX EARN');

  const boot = await api('/api/bootstrap');
  assert.equal(boot.res.status, 200);
  assert.equal(boot.json.app, 'NOVEX EARN');
  assert.equal(boot.json.demoMode, true);
  assert.equal(boot.json.capabilities.telegram, false);
  assert.equal(boot.json.capabilities.adsProviderConnected, false);
  assert.equal(boot.json.capabilities.paymentIntegration, false);
  assert.equal(boot.json.capabilities.paypalConfigured, false);
  assert.equal(boot.json.capabilities.adminPasswordConfigured, false);
  assert.equal(boot.json.capabilities.ledgerMode, 'demo');
  assert.equal(boot.json.demoAdminPasscode, TEST_ADMIN_PASSCODE);
  assert.deepEqual(
    boot.json.withdrawals.map((w) => w.id),
    ['usdt_trc20', 'paypal', 'mobile_credit'],
  );
  assert.equal(boot.json.rewards.checkin, CHECKIN_REWARD);
  assert.equal(typeof boot.json.rewards.adDailyLimit, 'number');
});

test('unknown API routes return 404 JSON and protected routes require auth', async () => {
  const unknown = await api('/api/not-a-real-route');
  assert.equal(unknown.res.status, 404);
  assert.equal(unknown.json.error, 'not_found');

  const me = await api('/api/me');
  assert.equal(me.res.status, 401);
  assert.equal(me.json.error, 'unauthorized');

  const admin = await api('/api/admin/overview');
  assert.equal(admin.res.status, 401);
  assert.equal(admin.json.error, 'admin_unauthorized');
});

test('demo sign-in, profile, daily check-in and wallet stay server-side', async () => {
  const signIn = await api('/api/auth/demo', { method: 'POST', body: { lang: 'ar' } });
  assert.equal(signIn.res.status, 200);
  assert.equal(typeof signIn.json.user.id, 'number');
  assert.equal(signIn.json.user.isDemo, true);
  assert.match(signIn.json.user.referralCode, /^[A-Za-z0-9_-]{4,}$/);
  const cookie = cookiePair(signIn.res, 'nx_sid');
  assert.ok(cookie, 'demo sign-in must set an nx_sid session cookie');
  for (const raw of setCookieHeader(signIn.res)) {
    if (raw.startsWith('nx_sid=')) {
      assert.match(raw, /HttpOnly/);
      assert.match(raw, /SameSite=Lax/);
    }
  }
  state.userCookie = cookie;
  state.user = signIn.json.user;
  state.referralCode = signIn.json.user.referralCode;

  const me = await api('/api/me', { cookie });
  assert.equal(me.res.status, 200);
  assert.equal(me.json.user.id, state.user.id);
  assert.equal(me.json.balances.available, 0);
  assert.equal(me.json.checkedToday, false);
  assert.equal(me.json.referral.code, state.referralCode);
  assert.equal(me.json.referral.link, `${baseUrl}/r/${state.referralCode}`);
  assert.equal(me.json.withdrawals.length, 3);

  const first = await api('/api/checkin', { method: 'POST', body: {}, cookie });
  assert.equal(first.res.status, 200);
  assert.equal(first.json.credited, CHECKIN_REWARD);
  assert.equal(first.json.checkedToday, true);
  assert.equal(first.json.balances.available, CHECKIN_REWARD);
  assert.equal(first.json.streak, 1);

  const again = await api('/api/checkin', { method: 'POST', body: {}, cookie });
  assert.equal(again.res.status, 409);
  assert.equal(again.json.error, 'already_checked_in');

  const wallet = await api('/api/wallet', { cookie });
  assert.equal(wallet.res.status, 200);
  assert.equal(wallet.json.balances.available, CHECKIN_REWARD);
  const checkins = wallet.json.transactions.filter((t) => t.type === 'checkin');
  assert.equal(checkins.length, 1);
  assert.equal(checkins[0].amount, CHECKIN_REWARD);
  assert.equal(checkins[0].bucket, 'available');
});

test('rewarded ads never simulate rewards without a configured provider', async () => {
  const status = await api('/api/ads/status', { cookie: state.userCookie });
  assert.equal(status.res.status, 200);
  assert.equal(status.json.providerConnected, false);
  assert.equal(status.json.usedToday, 0);
  assert.equal(status.json.remaining, status.json.dailyLimit);
  assert.equal(typeof status.json.reward, 'number');

  const session = await api('/api/ads/session', { method: 'POST', body: {}, cookie: state.userCookie });
  assert.equal(session.res.status, 409);
  assert.equal(session.json.error, 'ad_provider_not_connected');

  // The server-to-server postback is the only credit path; without a configured
  // secret it must refuse rather than fall back to crediting.
  const postback = await api('/api/ads/postback?sid=abc&uid=1&sig=deadbeef', { method: 'POST', body: {} });
  assert.equal(postback.res.status, 503);
  assert.equal(postback.json.error, 'ad_provider_not_connected');

  const me = await api('/api/me', { cookie: state.userCookie });
  assert.equal(me.json.balances.available, CHECKIN_REWARD, 'ads must not change the balance');
  assert.equal(me.json.recent.filter((t) => t.type === 'ad').length, 0);
});

test('tasks: demo tasks listed, proof required, submission stays pending until review', async () => {
  const list = await api('/api/tasks', { cookie: state.userCookie });
  assert.equal(list.res.status, 200);
  assert.ok(list.json.tasks.length > 0, 'seeded demo tasks expected');
  for (const task of list.json.tasks) {
    assert.equal(task.isDemo, true);
    assert.ok(task.reward > 0);
    assert.equal(task.active, true);
  }
  const task = list.json.tasks[0];
  state.taskId = task.id;

  const noProof = await api(`/api/tasks/${task.id}/submit`, { method: 'POST', body: {}, cookie: state.userCookie });
  assert.equal(noProof.res.status, 400);
  assert.equal(noProof.json.error, 'proof_required');

  const badUrl = await api(`/api/tasks/${task.id}/submit`, {
    method: 'POST',
    body: { proofUrl: 'not-a-url' },
    cookie: state.userCookie,
  });
  assert.equal(badUrl.res.status, 400);
  assert.equal(badUrl.json.error, 'invalid_url');

  const submitted = await api(`/api/tasks/${task.id}/submit`, {
    method: 'POST',
    body: { proofText: 'proof screenshot submitted by test user' },
    cookie: state.userCookie,
  });
  assert.equal(submitted.res.status, 200);
  assert.equal(submitted.json.submission.status, 'pending');
  assert.equal(submitted.json.submission.taskId, task.id);

  const duplicate = await api(`/api/tasks/${task.id}/submit`, {
    method: 'POST',
    body: { proofText: 'second attempt for same task' },
    cookie: state.userCookie,
  });
  assert.equal(duplicate.res.status, 409);
  assert.equal(duplicate.json.error, 'already_submitted');

  const subs = await api('/api/submissions', { cookie: state.userCookie });
  assert.equal(subs.res.status, 200);
  assert.equal(subs.json.submissions.length, 1);
  assert.equal(subs.json.submissions[0].id, submitted.json.submission.id);

  // Pending submissions must not move balances or count as completed tasks.
  const me = await api('/api/me', { cookie: state.userCookie });
  assert.equal(me.json.pendingSubmissions, 1);
  assert.equal(me.json.totalCompletedTasks, 0);
  assert.equal(me.json.balances.available, CHECKIN_REWARD);
});

test('withdrawals enforce destination, minimum and balance rules', async () => {
  const validTrc20 = `T${'Abcdefghijkmnpqrstuvwxyz12345678'.slice(0, 33)}`;
  assert.match(validTrc20, /^T[1-9A-HJ-NP-Za-km-z]{33}$/);

  const badDest = await api('/api/withdrawals', {
    method: 'POST',
    body: { method: 'usdt_trc20', destination: 'bad-address', amount: USDT_MIN },
    cookie: state.userCookie,
  });
  assert.equal(badDest.res.status, 400);
  assert.equal(badDest.json.error, 'invalid_destination');

  const belowMin = await api('/api/withdrawals', {
    method: 'POST',
    body: { method: 'usdt_trc20', destination: validTrc20, amount: 1 },
    cookie: state.userCookie,
  });
  assert.equal(belowMin.res.status, 400);
  assert.equal(belowMin.json.error, 'below_minimum');

  const insufficient = await api('/api/withdrawals', {
    method: 'POST',
    body: { method: 'usdt_trc20', destination: validTrc20, amount: USDT_MIN },
    cookie: state.userCookie,
  });
  assert.equal(insufficient.res.status, 400);
  assert.equal(insufficient.json.error, 'insufficient_balance');

  const overview = await api('/api/withdrawals', { cookie: state.userCookie });
  assert.equal(overview.res.status, 200);
  assert.equal(overview.json.paymentIntegration, false);
  assert.equal(overview.json.paymentProvider, '');
  assert.equal(overview.json.requests.length, 0);
  assert.equal(overview.json.balances.available, CHECKIN_REWARD);
});

test('referral sign-in links the invitee and rewards stay uncredited until qualified', async () => {
  const invitee = await api('/api/auth/demo', { method: 'POST', body: { ref: state.referralCode, lang: 'ar' } });
  assert.equal(invitee.res.status, 200);
  assert.notEqual(invitee.json.user.id, state.user.id);
  state.secondUserId = invitee.json.user.id;

  const refs = await api('/api/referrals', { cookie: state.userCookie });
  assert.equal(refs.res.status, 200);
  assert.equal(refs.json.code, state.referralCode);
  assert.equal(refs.json.link, `${baseUrl}/r/${state.referralCode}`);
  assert.equal(refs.json.stats.invited, 1);
  assert.equal(refs.json.stats.qualified, 0);
  assert.equal(refs.json.stats.earned, 0);
  assert.equal(refs.json.list[0].id, state.secondUserId);
  assert.equal(refs.json.list[0].qualified, false);

  const me = await api('/api/me', { cookie: state.userCookie });
  assert.equal(me.json.balances.available, CHECKIN_REWARD, 'no referral reward before qualification');
});

test('admin auth guards admin routes and overview reflects the real ledger', async () => {
  const wrong = await api('/api/auth/admin', { method: 'POST', body: { passcode: 'wrong-passcode' } });
  assert.equal(wrong.res.status, 401);
  assert.equal(wrong.json.error, 'invalid_passcode');

  const login = await api('/api/auth/admin', { method: 'POST', body: { passcode: TEST_ADMIN_PASSCODE } });
  assert.equal(login.res.status, 200);
  assert.equal(login.json.ok, true);
  assert.equal(login.json.demoPasscode, true);
  const adminCookie = cookiePair(login.res, 'nx_admin');
  assert.ok(adminCookie, 'admin login must set an nx_admin session cookie');
  state.adminCookie = adminCookie;

  // A user session cookie must not grant admin access.
  const asUser = await api('/api/admin/overview', { cookie: state.userCookie });
  assert.equal(asUser.res.status, 401);
  assert.equal(asUser.json.error, 'admin_unauthorized');

  const session = await api('/api/admin/session', { cookie: adminCookie });
  assert.equal(session.res.status, 200);
  assert.equal(session.json.authenticated, true);

  const overview = await api('/api/admin/overview', { cookie: adminCookie });
  assert.equal(overview.res.status, 200);
  assert.equal(overview.json.users.total, 2);
  assert.equal(overview.json.pendingSubmissions, 1);
  assert.equal(overview.json.activeTasks, 6);
  assert.equal(overview.json.ledger.available, CHECKIN_REWARD);
  assert.equal(overview.json.ledger.creditedToday, CHECKIN_REWARD);

  const settings = await api('/api/admin/settings', { cookie: adminCookie });
  assert.equal(settings.res.status, 200);
  assert.equal(settings.json.env.adProviderUrlConfigured, false);
  assert.equal(settings.json.env.adProviderSecretConfigured, false);
  assert.equal(settings.json.env.telegramBotTokenConfigured, false);
  assert.equal(settings.json.env.adminPasswordConfigured, false);
  assert.ok(settings.json.env.adsPostbackUrl.endsWith('/api/ads/postback'));
});

test('cross-origin state-changing requests are rejected', async () => {
  const evil = await api('/api/checkin', {
    method: 'POST',
    body: {},
    cookie: state.userCookie,
    origin: 'https://evil.example',
  });
  assert.equal(evil.res.status, 403);
  assert.equal(evil.json.error, 'bad_origin');

  const me = await api('/api/me', { cookie: state.userCookie });
  assert.equal(me.json.balances.available, CHECKIN_REWARD);
});
