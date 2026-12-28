import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config';
import { openDb } from './db';
import { HttpError, json, matchRoute } from './routes';
import type { Ctx } from './routes';
import { routes } from './routes';
import * as A from './auth';

const db = openDb(config.dataDir);
const startedAt = Date.now();

/* ------------------------- rate limiting ------------------------- */
const buckets = new Map<string, { count: number; resetAt: number }>();
function rateLimit(key: string, limit: number, windowMs: number) {
  const now = Date.now();
  let bucket = buckets.get(key);
  if (!bucket || bucket.resetAt <= now) {
    bucket = { count: 0, resetAt: now + windowMs };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (buckets.size > 20_000) {
    for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
  }
  return bucket.count <= limit;
}

/* ------------------------- static files ------------------------- */
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

function securityHeaders(res: http.ServerResponse) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self' https://telegram.org",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https:",
      "connect-src 'self'",
      'frame-src https:',
      "base-uri 'self'",
      "form-action 'self'",
      "object-src 'none'",
    ].join('; '),
  );
}

function serveStatic(req: http.IncomingMessage, res: http.ServerResponse, pathname: string) {
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'HEAD') {
    json(res, 405, { error: 'method_not_allowed', message: 'Method not allowed' });
    return;
  }
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    json(res, 400, { error: 'bad_request', message: 'Malformed path' });
    return;
  }
  if (decoded.includes('\0')) {
    json(res, 400, { error: 'bad_request', message: 'Malformed path' });
    return;
  }
  const rel = decoded.replace(/^\/+/, '');
  const target = path.resolve(config.distDir, rel);
  const inside = target === config.distDir || target.startsWith(config.distDir + path.sep);
  const ext = path.extname(target).toLowerCase();
  const indexFile = path.join(config.distDir, 'index.html');

  if (inside && ext && fs.existsSync(target) && fs.statSync(target).isFile()) {
    const data = fs.readFileSync(target);
    const isHashed = rel.startsWith('assets/');
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': data.length,
      'Cache-Control': isHashed ? 'public, max-age=31536000, immutable' : 'public, max-age=300',
    });
    res.end(method === 'HEAD' ? undefined : data);
    return;
  }

  if (fs.existsSync(indexFile)) {
    const data = fs.readFileSync(indexFile);
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Length': data.length,
      'Cache-Control': 'no-cache',
    });
    res.end(method === 'HEAD' ? undefined : data);
    return;
  }

  res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end('NOVEX EARN client has not been built yet. Run "npm run build" first.');
}

/* ------------------------- API ------------------------- */
function readBody(req: http.IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > 100 * 1024) {
        reject(new HttpError(413, 'payload_too_large', 'Request body too large.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', (err) => reject(err));
  });
}

function isSameOrigin(req: http.IncomingMessage) {
  const origin = req.headers.origin;
  if (!origin) return true; // same-site fetch / Telegram webview may omit Origin on GETs
  try {
    const originHost = new URL(origin).host;
    const host = req.headers.host || '';
    if (originHost === host) return true;
    if (config.publicUrl && origin === config.publicUrl) return true;
    return false;
  } catch {
    return false;
  }
}

async function handleApi(req: http.IncomingMessage, res: http.ServerResponse, url: URL, secure: boolean) {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname.replace(/\/+$/, '') || '/';
  const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
  const host = req.headers.host || `localhost:${config.port}`;
  const origin = config.publicUrl || `${secure ? 'https' : 'http'}://${host}`;

  res.setHeader('Cache-Control', 'no-store');

  if (method !== 'GET' && method !== 'HEAD' && !isSameOrigin(req)) {
    json(res, 403, { error: 'bad_origin', message: 'Cross-origin request rejected.' });
    return;
  }
  if (!rateLimit(`api:${ip}`, 600, 60_000)) {
    json(res, 429, { error: 'rate_limited', message: 'Too many requests. Slow down.' });
    return;
  }
  if (pathname.startsWith('/api/auth/') && !rateLimit(`auth:${ip}`, 40, 60_000)) {
    json(res, 429, { error: 'rate_limited', message: 'Too many auth attempts. Slow down.' });
    return;
  }

  const matched = matchRoute(method, pathname);
  if (!matched) {
    json(res, 404, { error: 'not_found', message: 'Endpoint not found.' });
    return;
  }

  let body: any = null;
  if (method === 'POST' || method === 'PATCH' || method === 'PUT' || method === 'DELETE') {
    const raw = await readBody(req);
    if (raw.trim().length > 0) {
      try {
        body = JSON.parse(raw);
      } catch {
        throw new HttpError(400, 'invalid_json', 'Body must be valid JSON.');
      }
      if (body === null || typeof body !== 'object' || Array.isArray(body)) {
        throw new HttpError(400, 'invalid_body', 'Body must be a JSON object.');
      }
    } else {
      body = {};
    }
  }

  const cookies = A.parseCookies(req.headers.cookie);
  let user: ReturnType<typeof A.findUserById> = undefined;
  let adminUserId: number | null = null;

  if (matched.route.auth === 'user' || matched.route.auth === 'admin') {
    const uSession = A.resolveSession(db, cookies['nx_sid'] || '', 'user');
    if (uSession) {
      const candidate = A.findUserById(db, uSession.user_id);
      if (candidate && candidate.status === 'banned') {
        json(res, 403, { error: 'account_banned', message: 'This account is suspended.' });
        return;
      }
      user = candidate;
    }
  }
  if (matched.route.auth === 'user' && !user) {
    json(res, 401, { error: 'unauthorized', message: 'Please sign in to continue.' });
    return;
  }
  if (matched.route.auth === 'admin') {
    const aSession = A.resolveSession(db, cookies['nx_admin'] || '', 'admin');
    if (!aSession) {
      json(res, 401, { error: 'admin_unauthorized', message: 'Admin authentication required.' });
      return;
    }
    adminUserId = aSession.user_id;
    // An admin cookie must belong to a real admin account.
    const admin = A.findUserById(db, adminUserId);
    if (!admin || admin.role !== 'admin' || admin.status === 'banned') {
      json(res, 403, { error: 'admin_forbidden', message: 'Admin access denied.' });
      return;
    }
  }

  const ctx: Ctx = {
    db,
    req,
    res,
    url,
    params: matched.params,
    body,
    ip,
    origin,
    secure,
    user: user || null,
    adminUserId,
  };

  await matched.route.handler(ctx);
}

/* ------------------------- server ------------------------- */
const server = http.createServer(async (req, res) => {
  const secure = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  let url: URL;
  try {
    url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    json(res, 400, { error: 'bad_request', message: 'Malformed URL' });
    return;
  }
  securityHeaders(res);

  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    try {
      await handleApi(req, res, url, secure);
    } catch (err) {
      if (err instanceof HttpError) {
        json(res, err.status, { error: err.code, message: err.message, ...(err.extra || {}) });
      } else {
        console.error('[api-error]', err);
        if (!res.headersSent) json(res, 500, { error: 'internal_error', message: 'Unexpected server error.' });
        else res.end();
      }
    }
    return;
  }

  try {
    serveStatic(req, res, url.pathname);
  } catch (err) {
    console.error('[static-error]', err);
    if (!res.headersSent) json(res, 500, { error: 'internal_error', message: 'Unexpected server error.' });
  }
});

server.requestTimeout = 30_000;
server.headersTimeout = 35_000;
server.keepAliveTimeout = 65_000;

server.listen(config.port, '0.0.0.0', () => {
  console.log(`NOVEX EARN server listening on http://0.0.0.0:${config.port} (routes: ${routes.length})`);
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {
      /* noop */
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
process.on('unhandledRejection', (err) => console.error('[unhandledRejection]', err));
void startedAt;
