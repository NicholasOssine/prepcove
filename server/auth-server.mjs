import { createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createSharingRoutes, SHARE_BODY_LIMIT } from './sharing.mjs';
import { createPeopleRoutes, freeHandle, HANDLE, migrateUsers } from './people.mjs';
import { mailConfigured, sendMail } from './mail.mjs';
import { createFeedback, FEEDBACK_BODY_LIMIT } from './feedback.mjs';
import { createPageRoutes } from './pages.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const configuredDatabase = process.env.PREPCOVE_DB_PATH;
const databasePath = configuredDatabase === ':memory:' ? configuredDatabase
  : resolve(configuredDatabase || resolve(root, 'data', 'prepcove.sqlite'));
const port = Number(process.env.PREPCOVE_AUTH_PORT || 8787);
const production = process.env.NODE_ENV === 'production';
const configuredOrigin = process.env.PREPCOVE_ORIGIN || '';
const sessionDays = 30;
const googleClient = process.env.PREPCOVE_GOOGLE_CLIENT_ID || '';
const googleSecret = process.env.PREPCOVE_GOOGLE_CLIENT_SECRET || '';
const lichessApi = (process.env.PREPCOVE_LICHESS_API || 'https://lichess.org').replace(/\/$/, '');

if (databasePath !== ':memory:') mkdirSync(dirname(databasePath), { recursive: true });
const database = new DatabaseSync(databasePath);
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
  CREATE TABLE IF NOT EXISTS library_backups (
    owner TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    updated_at INTEGER NOT NULL, archive BLOB NOT NULL
  );
  CREATE TABLE IF NOT EXISTS recovery_codes (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL, expires_at INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS support_reports (
    id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, email TEXT NOT NULL, report TEXT NOT NULL
  );
`);

migrateUsers(database);

const attempts = new Map();
const recoveryAttempts = new Map();
const RECOVERY_MINUTES = 15;
const reportAttempts = new Map();
const feedbackAttempts = new Map();
const loginFailures = new Map();
const signups = new Map();
setInterval(() => {
  for (const ledger of [attempts, recoveryAttempts, reportAttempts, feedbackAttempts, loginFailures, signups]) {
    for (const [key, times] of ledger) if (Date.now() - times.at(-1) > 60 * 60_000) ledger.delete(key);
  }
}, 10 * 60_000).unref();

function overLimit(ledger, key, limit, windowMs = 10 * 60_000) {
  const now = Date.now();
  const recent = (ledger.get(key) || []).filter((time) => now - time < windowMs);
  ledger.set(key, recent);
  return recent.length >= limit;
}
function remember(ledger, key) {
  ledger.set(key, [...(ledger.get(key) || []), Date.now()]);
}

function allowedOrigin(origin) {
  if (!origin) return true;
  if (configuredOrigin) return origin === configuredOrigin;
  try {
    const url = new URL(origin);
    return !production && (url.hostname === 'localhost' || url.hostname === '127.0.0.1');
  } catch { return false; }
}

function send(response, status, data, origin = '') {
  const body = JSON.stringify(data);
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...(origin && allowedOrigin(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' } : {}),
  });
  response.end(body);
}

function parseCookies(value = '') {
  return Object.fromEntries(value.split(';').map((part) => part.trim().split('=')).filter(([key, item]) => key && item));
}

function readBytes(request, limit) {
  return new Promise((resolveBody, reject) => {
    let size = 0;
    const chunks = [];
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        chunks.length = 0;
        reject(Object.assign(new Error('Request too large.'), { status: 413 }));
      } else chunks.push(chunk);
    });
    request.on('end', () => {
      if (size > limit) return;
      resolveBody(Buffer.concat(chunks));
    });
    request.on('error', reject);
  });
}

async function readBody(request, limit = 32_768) {
  const bytes = await readBytes(request, limit);
  try { return bytes.length ? JSON.parse(bytes.toString('utf8')) : {}; }
  catch { throw Object.assign(new Error('Invalid JSON.'), { status: 400 }); }
}

function passwordHash(password, salt = randomBytes(16).toString('hex')) {
  return `${salt}:${scryptSync(password, salt, 64).toString('hex')}`;
}

function passwordMatches(password, stored) {
  const [salt, digest] = String(stored).split(':');
  if (!salt || !digest) return false;
  const actual = scryptSync(password, salt, 64);
  const expected = Buffer.from(digest, 'hex');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function tokenHash(token) { return createHash('sha256').update(token).digest('hex'); }

const realEmail = (email) => email.endsWith('.invalid') ? '' : email;
function publicUser(user) { return { id: user.id, name: user.name, email: realEmail(user.email), handle: user.handle, avatar: user.avatar ?? '' }; }

function createSession(response, userId) {
  const token = randomBytes(32).toString('base64url');
  const maxAge = sessionDays * 86_400;
  database.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)').run(tokenHash(token), userId, Date.now() + maxAge * 1000);
  response.setHeader('Set-Cookie', `prepcove_session=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${production ? '; Secure' : ''}`);
}

function currentUser(request) {
  const token = parseCookies(request.headers.cookie).prepcove_session;
  if (!token) return undefined;
  return database.prepare('SELECT users.id,users.name,users.email,users.handle,users.avatar FROM sessions JOIN users ON users.id=sessions.user_id WHERE sessions.token_hash=? AND sessions.expires_at>?').get(tokenHash(token), Date.now());
}

const share = createSharingRoutes(database);
const people = createPeopleRoutes(database);
const feedback = createFeedback(database, { sendMail, mailConfigured, to: process.env.PREPCOVE_FEEDBACK_EMAIL || '' });
const pages = createPageRoutes(database, { template: resolve(root, 'dist', 'index.html') });

function importLichess(id, lichess, rated) {
  const row = database.prepare('SELECT ratings, links FROM users WHERE id=?').get(id);
  const parse = (text) => { try { return JSON.parse(text || '{}'); } catch { return {}; } };
  const ratings = Object.fromEntries(Object.entries(parse(row.ratings)).filter(([kind]) => kind !== 'lichess' && !kind.startsWith('lichess_')));
  const links = parse(row.links);
  if (!links.lichess) links.lichess = lichess.username;
  database.prepare('UPDATE users SET ratings=?, links=? WHERE id=?').run(JSON.stringify({ ...ratings, ...rated }), JSON.stringify(links), id);
}

function providerUser(column, subject, { email = '', name, handle, links = {}, ratings = {} }) {
  let found = database.prepare(`SELECT id FROM users WHERE ${column}=?`).get(subject);
  if (!found && email) {
    found = database.prepare('SELECT id FROM users WHERE email=?').get(email);
    if (found) database.prepare(`UPDATE users SET ${column}=? WHERE id=?`).run(subject, found.id);
  }
  if (found) return found.id;
  const id = randomBytes(16).toString('hex');
  database.prepare(`INSERT INTO users(id,name,email,password_hash,created_at,handle,links,ratings,${column}) VALUES(?,?,?,?,?,?,?,?,?)`).run(
    id, name.slice(0, 80) || 'Player', email || `${column}-${subject}@users.invalid`, '', Date.now(),
    freeHandle(database, handle || name), JSON.stringify(links), JSON.stringify(ratings), subject);
  return id;
}

function deleteAccount(id) {
  const user = database.prepare('SELECT email FROM users WHERE id=?').get(id);
  if (!user) return;
  database.exec('BEGIN');
  try {
    for (const sql of [
      'DELETE FROM collection_feedback WHERE author=?',
      'DELETE FROM collection_members WHERE user_id=?',
      'DELETE FROM collection_saves WHERE user_id=?',
      'DELETE FROM shared_collections WHERE owner=?',
    ]) database.prepare(sql).run(id);
    database.prepare('DELETE FROM support_reports WHERE email=?').run(user.email);
    database.prepare('DELETE FROM site_feedback WHERE user_id=? OR (email<>\'\' AND email=?)').run(id, user.email);
    database.prepare('DELETE FROM users WHERE id=?').run(id);
    database.exec('COMMIT');
  } catch (error) { database.exec('ROLLBACK'); throw error; }
}

function userByLogin(login) {
  const value = String(login || '').trim();
  if (!value) return undefined;
  return value.includes('@')
    ? database.prepare('SELECT id,name,email,handle,avatar,password_hash FROM users WHERE email=?').get(value.toLowerCase())
    : database.prepare('SELECT id,name,email,handle,avatar,password_hash FROM users WHERE handle=? COLLATE NOCASE').get(value);
}

const codeHash = (userId, code) => tokenHash(userId + ':' + code);

async function sendRecoveryCode(user) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  database.prepare('INSERT OR REPLACE INTO recovery_codes(user_id,code_hash,expires_at,tries) VALUES(?,?,?,0)')
    .run(user.id, codeHash(user.id, code), Date.now() + RECOVERY_MINUTES * 60_000);
  await sendMail({
    to: user.email,
    subject: `${code} is your PrepCove code`,
    text: `${code} is your PrepCove code.\n\nEnter it to choose a new password. It expires in ${RECOVERY_MINUTES} minutes.\n\nIf you didn't ask for this, ignore this email. Your password won't change.\n\nPrepCove · ${configuredOrigin || 'http://localhost:5173'}`,
    html: recoveryHtml(code, user.handle),
  });
}

function recoveryHtml(code, handle) {
  const site = (configuredOrigin || 'http://localhost:5173').replace(/\/$/, '');
  return `<!doctype html><html><body style="margin:0;padding:0;background:#f4f4f5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f5;padding:32px 12px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:440px;background:#fff;border-radius:16px;padding:32px">
<tr><td style="font-size:17px;font-weight:700;padding-bottom:24px">PrepCove</td></tr>
<tr><td style="font-size:15px;line-height:1.5;padding-bottom:16px">Hi @${escapeHtml(handle)}, here is your code to reset your password:</td></tr>
<tr><td align="center" style="padding:8px 0 20px"><div style="display:inline-block;padding:14px 22px;border-radius:12px;background:#f4f4f5;font-size:32px;font-weight:700;letter-spacing:8px;font-family:'SF Mono',Menlo,Consolas,monospace;user-select:all">${code}</div></td></tr>
<tr><td style="font-size:14px;line-height:1.5;color:#555">It expires in ${RECOVERY_MINUTES} minutes. If you didn't ask for it, ignore this email. Your password won't change.</td></tr>
<tr><td style="font-size:12px;color:#888;padding-top:28px;border-top:1px solid #eee;margin-top:24px"><a href="${site}" style="color:#888">${site.replace(/^https?:\/\//, '')}</a></td></tr>
</table></td></tr></table></body></html>`;
}

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);

const userById = (id) => database.prepare('SELECT id,name,email,handle,avatar FROM users WHERE id=?').get(id);
const siteOrigin = (request) => configuredOrigin || `http://${request.headers['x-forwarded-host'] || request.headers.host}`;
const safeNext = (value) => typeof value === 'string' && /^\/(?!\/)[\w\-./?=&#%]*$/.test(value) ? value : '/library';
function redirect(response, location, cookie) {
  response.writeHead(302, { Location: location, 'Cache-Control': 'no-store', ...(cookie ? { 'Set-Cookie': cookie } : {}) });
  response.end();
}

function clientAddress(request) {
  const direct = request.socket.remoteAddress || 'unknown';
  if (!/^(?:::1|(?:::ffff:)?127\.)/.test(direct)) return direct;
  return String(request.headers['x-forwarded-for'] || '').split(',').at(-1).trim() || direct;
}

function rateLimited(request, ledger = attempts, limit = 12) {
  const key = clientAddress(request);
  const now = Date.now();
  const recent = (ledger.get(key) || []).filter((time) => now - time < 10 * 60_000);
  if (recent.length >= limit) return true;
  recent.push(now); ledger.set(key, recent);
  return false;
}

const backupLimit = 128 * 1024 * 1024;

const server = createServer(async (request, response) => {
  const origin = String(request.headers.origin || '');
  if (!allowedOrigin(origin)) return send(response, 403, { message: 'Origin not allowed.' });
  if (request.method === 'OPTIONS') {
    response.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'Content-Type, If-Match', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
    return response.end();
  }
  const path = new URL(request.url || '/', 'http://localhost').pathname;
  if (!path.startsWith('/api/') && (request.method === 'GET' || request.method === 'HEAD')) {
    try {
      const page = await pages(path, siteOrigin(request));
      if (page) {
        response.writeHead(page.status, {
          'Cache-Control': page.cache, 'Content-Length': Buffer.byteLength(page.body),
          ...(page.type ? { 'Content-Type': page.type } : {}), ...(page.location ? { Location: page.location } : {}),
        });
        return response.end(page.body);
      }
    } catch (error) {
      console.error('Could not serve a page:', error.message);
      return request.socket.destroy();
    }
  }
  database.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now());
  try {
    if (path === '/api/backup' || path === '/api/backup/status' || path === '/api/backup/delete') {
      const user = currentUser(request);
      if (!user) return send(response, 401, { message: 'Log in to access private backups.' }, origin);
      if (request.method === 'GET' && path.endsWith('/status')) {
        const row = database.prepare('SELECT updated_at AS updatedAt FROM library_backups WHERE owner=?').get(user.id);
        return send(response, 200, row || { updatedAt: null }, origin);
      }
      if (request.method === 'POST' && path.endsWith('/delete')) {
        if (request.headers['content-type'] !== 'application/json') return send(response, 415, { message: 'JSON is required.' }, origin);
        const { updatedAt } = await readBody(request) ?? {};
        if (!Number.isSafeInteger(updatedAt)) return send(response, 400, { message: 'A backup version is required.' }, origin);
        const result = database.prepare('DELETE FROM library_backups WHERE owner=? AND updated_at=?').run(user.id, updatedAt);
        return result.changes ? send(response, 200, { updatedAt: null }, origin)
          : send(response, 409, { message: 'The private backup changed. Reopen Settings and try again.' }, origin);
      }
      if (request.method === 'GET' && path === '/api/backup') {
        const row = database.prepare('SELECT archive FROM library_backups WHERE owner=?').get(user.id);
        if (!row) return send(response, 404, { message: 'No private backup yet.' }, origin);
        response.writeHead(200, {
          'Content-Type': 'application/octet-stream', 'Content-Length': row.archive.length, 'Cache-Control': 'no-store',
          ...(origin ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' } : {}),
        });
        return response.end(row.archive);
      }
      if (request.method === 'POST' && path === '/api/backup') {
        if (request.headers['content-type'] !== 'application/octet-stream') return send(response, 415, { message: 'A PrepCove archive is required.' }, origin);
        if (Number(request.headers['content-length']) > backupLimit) return send(response, 413, { message: 'Private backups are limited to 128 MiB.' }, origin);
        const archive = await readBytes(request, backupLimit);
        if (archive.length < 5) return send(response, 400, { message: 'Invalid backup.' }, origin);
        const size = archive.readUInt32BE(0);
        if (size < 1 || size > 64 * 1024 * 1024 || size + 4 > archive.length) return send(response, 400, { message: 'Invalid backup.' }, origin);
        let header;
        try { header = JSON.parse(archive.toString('utf8', 4, 4 + size)); } catch {}
        if (header?.format !== 'PrepCove Library' || header.version !== 1 || !header.workspaces?.length ||
            !Array.isArray(header.workspaces) || !Array.isArray(header.sources) ||
            header.sources.some((source) => !Number.isSafeInteger(source?.size) || source.size < 0) ||
            header.sources.reduce((total, source) => total + source.size, size + 4) !== archive.length) {
          return send(response, 400, { message: 'Invalid backup.' }, origin);
        }
        const row = database.prepare('SELECT updated_at FROM library_backups WHERE owner=?').get(user.id);
        if (request.headers['if-match'] !== String(row?.updated_at ?? 0)) {
          return send(response, 409, { message: 'The private backup changed. Reopen Settings and try again.' }, origin);
        }
        const updatedAt = Math.max(Date.now(), (row?.updated_at ?? 0) + 1);
        database.prepare(`INSERT INTO library_backups VALUES (?,?,?)
          ON CONFLICT(owner) DO UPDATE SET updated_at=excluded.updated_at, archive=excluded.archive`).run(user.id, updatedAt, archive);
        return send(response, 200, { updatedAt }, origin);
      }
    }
    if (path === '/api/support/feedback' && request.method === 'POST') {
      if (request.headers['content-type']?.split(';')[0] !== 'application/json') return send(response, 415, { message: 'JSON is required.' }, origin);
      if (rateLimited(request, feedbackAttempts, 8)) return send(response, 429, { message: 'You’ve sent a lot of feedback just now. Try again in a few minutes.' }, origin);
      const body = await readBody(request, FEEDBACK_BODY_LIMIT);
      const id = feedback.submit(body, { user: currentUser(request), agent: request.headers['user-agent'] });
      return send(response, 201, { id }, origin);
    }
    if (path === '/api/support/report' && request.method === 'POST') {
      if (request.headers['content-type'] !== 'application/json') return send(response, 415, { message: 'JSON is required.' }, origin);
      if (rateLimited(request, reportAttempts, 6)) return send(response, 429, { message: 'Please wait before submitting another report.' }, origin);
      const body = await readBody(request);
      const filter = (key, max) => typeof body?.[key] === 'string' ? body[key].trim().slice(0, max) : '';
      const report = { actual: filter('actual', 3000), expected: filter('expected', 3000), steps: filter('steps', 4000), diagnostics: filter('diagnostics', 500) };
      const email = filter('email', 254);
      if (!report.actual || !report.steps || (email && !/^\S+@\S+\.\S+$/.test(email))) {
        return send(response, 400, { message: 'Add what happened and how to reproduce it. Enter a valid reply email if you want a response.' }, origin);
      }
      const id = randomBytes(9).toString('hex');
      database.prepare('INSERT INTO support_reports VALUES (?,?,?,?)').run(id, Date.now(), email, JSON.stringify(report));
      return send(response, 201, { id }, origin);
    }
    if (path.startsWith('/api/collections/')) {
      const url = new URL(request.url, 'http://localhost');
      const user = currentUser(request);
      const read = () => {
        if (request.headers['content-type']?.split(';')[0] !== 'application/json') {
          throw Object.assign(new Error('JSON is required.'), { status: 415 });
        }
        return readBody(request, path === '/api/collections/publish' || path.endsWith('/patch') ? SHARE_BODY_LIMIT : undefined);
      };
      const result = await share(request.method, url, user, read);
      return send(response, 200, result, origin);
    }
    if (path === '/api/profile' || path === '/api/friends' || path.startsWith('/api/people')) {
      const url = new URL(request.url, 'http://localhost');
      const read = () => {
        if (request.headers['content-type']?.split(';')[0] !== 'application/json') throw Object.assign(new Error('JSON is required.'), { status: 415 });
        return readBody(request, 400_000);
      };
      const result = await people(request.method, path, url, currentUser(request), read);
      if (result) return send(response, 200, result, origin);
    }
    if (request.method === 'GET' && path === '/api/auth/providers') {
      return send(response, 200, { google: Boolean(googleClient && googleSecret), lichess: true, recovery: mailConfigured() }, origin);
    }
    if (request.method === 'GET' && path === '/api/auth/handle') {
      const handle = String(new URL(request.url, 'http://localhost').searchParams.get('handle') || '');
      const valid = HANDLE.test(handle);
      return send(response, 200, { valid, free: valid && !database.prepare('SELECT 1 FROM users WHERE handle=? COLLATE NOCASE').get(handle) }, origin);
    }
    if (request.method === 'GET' && path === '/api/auth/google/start') {
      const next = safeNext(new URL(request.url, 'http://localhost').searchParams.get('next'));
      if (!googleClient || !googleSecret) return redirect(response, '/login#error=google');
      const state = randomBytes(18).toString('base64url');
      return redirect(response, 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
        client_id: googleClient, redirect_uri: siteOrigin(request) + '/api/auth/google/callback', response_type: 'code',
        scope: 'openid email profile', state, prompt: 'select_account',
      }), `prepcove_oauth=${state}.${encodeURIComponent(next)}; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=600${production ? '; Secure' : ''}`);
    }
    if (request.method === 'GET' && path === '/api/auth/google/callback') {
      const query = new URL(request.url, 'http://localhost').searchParams;
      const [state, next] = String(parseCookies(request.headers.cookie).prepcove_oauth || '').split('.');
      const clear = `prepcove_oauth=; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=0${production ? '; Secure' : ''}`;
      if (!googleClient || !state || query.get('state') !== state || !query.get('code')) return redirect(response, '/login#error=google', clear);
      try {
        const token = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
          code: query.get('code'), client_id: googleClient, client_secret: googleSecret,
          redirect_uri: siteOrigin(request) + '/api/auth/google/callback', grant_type: 'authorization_code',
        }) }).then((reply) => reply.json());
        const claims = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(token.id_token)).then((reply) => reply.json());
        if (claims.aud !== googleClient || !claims.sub || claims.email_verified !== 'true') throw new Error('Unverified.');
        const id = providerUser('google_sub', claims.sub, { email: String(claims.email).toLowerCase(), name: claims.name || claims.email.split('@')[0] });
        createSession(response, id);
        response.appendHeader('Set-Cookie', clear);
        response.writeHead(302, { Location: safeNext(decodeURIComponent(next || '')), 'Cache-Control': 'no-store' });
        return response.end();
      } catch { return redirect(response, '/login#error=google', clear); }
    }
    if (request.method === 'POST' && (path === '/api/auth/lichess' || path === '/api/auth/lichess/connect')) {
      if (rateLimited(request)) return send(response, 429, { message: 'Too many attempts. Try again in a few minutes.' }, origin);
      const connecting = path.endsWith('/connect');
      const signedIn = connecting ? currentUser(request) : null;
      if (connecting && !signedIn) return send(response, 401, { message: 'Log in first.' }, origin);
      const { token } = await readBody(request);
      if (typeof token !== 'string' || !/^[\w-]{8,200}$/.test(token)) return send(response, 400, { message: 'Lichess did not send a sign-in.' }, origin);
      const ask = (route) => fetch(lichessApi + route, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
      const reply = await ask('/api/account').catch(() => null);
      if (!reply?.ok) return send(response, 401, { message: 'Lichess did not confirm who you are. Try again.' }, origin);
      const lichess = await reply.json();
      if (!lichess?.id || !lichess.username) return send(response, 401, { message: 'Lichess did not confirm who you are. Try again.' }, origin);
      const rated = Object.fromEntries(['classical', 'rapid', 'blitz', 'bullet']
        .filter((kind) => lichess.perfs?.[kind]?.rating && (lichess.perfs[kind].games ?? 1) > 0)
        .map((kind) => ['lichess_' + kind, Math.round(lichess.perfs[kind].rating)]));
      let id = signedIn?.id;
      if (!id) {
        const email = await ask('/api/account/email').then((answer) => answer.ok ? answer.json() : {}).then((data) => String(data.email || '').toLowerCase()).catch(() => '');
        id = providerUser('lichess_id', String(lichess.id), { email, name: lichess.username, handle: lichess.username });
        createSession(response, id);
      }
      importLichess(id, lichess, rated);
      return send(response, 200, { user: publicUser(userById(id)) }, origin);
    }
    if (request.method === 'GET' && path === '/api/auth/me') {
      const user = currentUser(request);
      return user ? send(response, 200, { user: publicUser(user) }, origin) : send(response, 401, { message: 'Not signed in.' }, origin);
    }
    if (request.method === 'POST' && path === '/api/auth/delete') {
      const user = currentUser(request);
      if (!user) return send(response, 401, { message: 'Not signed in.' }, origin);
      const body = await readBody(request);
      if (String(body.handle || '').trim().replace(/^@/, '').toLowerCase() !== String(user.handle).toLowerCase()) {
        return send(response, 400, { message: 'Type your username exactly to confirm.' }, origin);
      }
      deleteAccount(user.id);
      response.setHeader('Set-Cookie', `prepcove_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${production ? '; Secure' : ''}`);
      return send(response, 200, { ok: true }, origin);
    }
    if (request.method === 'POST' && path === '/api/auth/logout') {
      const token = parseCookies(request.headers.cookie).prepcove_session;
      if (token) database.prepare('DELETE FROM sessions WHERE token_hash=?').run(tokenHash(token));
      response.setHeader('Set-Cookie', `prepcove_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${production ? '; Secure' : ''}`);
      return send(response, 200, { ok: true }, origin);
    }
    if (request.method === 'POST' && path === '/api/auth/recover/start') {
      if (rateLimited(request, recoveryAttempts, 6)) return send(response, 429, { message: 'Too many attempts. Try again in a few minutes.' }, origin);
      if (!mailConfigured()) return send(response, 503, { message: 'Email isn’t set up on this server yet, so codes can’t be sent.' }, origin);
      const body = await readBody(request);
      const user = userByLogin(body.login);
      if (user && realEmail(user.email)) {
        try { await sendRecoveryCode(user); }
        catch (error) { console.error('Recovery email failed:', error.message); return send(response, 502, { message: 'The email could not be sent. Try again in a minute.' }, origin); }
      }
      return send(response, 200, { ok: true }, origin);
    }
    if (request.method === 'POST' && (path === '/api/auth/recover/finish' || path === '/api/auth/recover/verify')) {
      if (rateLimited(request, recoveryAttempts, 20)) return send(response, 429, { message: 'Too many attempts. Try again in a few minutes.' }, origin);
      const body = await readBody(request);
      const checking = path.endsWith('/verify');
      const password = String(body.password || '');
      if (!checking && (password.length < 8 || password.length > 256)) return send(response, 400, { message: 'Password must be between 8 and 256 characters.' }, origin);
      const user = userByLogin(body.login);
      const row = user && database.prepare('SELECT code_hash,expires_at,tries FROM recovery_codes WHERE user_id=?').get(user.id);
      const code = String(body.code || '').replace(/\s+/g, '');
      const wrong = () => send(response, 400, { message: 'That code didn’t work. Check it, or send a new one.' }, origin);
      if (!row || row.expires_at < Date.now() || row.tries >= 5) return wrong();
      if (!/^\d{6}$/.test(code) || !timingSafeEqual(Buffer.from(codeHash(user.id, code)), Buffer.from(row.code_hash))) {
        database.prepare('UPDATE recovery_codes SET tries=tries+1 WHERE user_id=?').run(user.id);
        return wrong();
      }
      if (checking) return send(response, 200, { ok: true }, origin);
      database.prepare('DELETE FROM recovery_codes WHERE user_id=?').run(user.id);
      database.prepare('UPDATE users SET password_hash=? WHERE id=?').run(passwordHash(password), user.id);
      database.prepare('DELETE FROM sessions WHERE user_id=?').run(user.id);
      createSession(response, user.id);
      return send(response, 200, { user: publicUser(userById(user.id)) }, origin);
    }
    if (request.method === 'POST' && (path === '/api/auth/signup' || path === '/api/auth/login')) {
      const address = clientAddress(request);
      if (path.endsWith('/signup') && (rateLimited(request, attempts, 60) || overLimit(signups, address, 30, 60 * 60_000))) {
        return send(response, 429, { message: 'Too many new accounts from here. Try again in an hour.' }, origin);
      }
      if (path.endsWith('/login') && overLimit(loginFailures, address, 40)) {
        return send(response, 429, { message: 'Too many wrong passwords. Try again in a few minutes, or reset your password.' }, origin);
      }
      const body = await readBody(request);
      const password = String(body.password || '');
      if (password.length < 8 || password.length > 256) return send(response, 400, { message: 'Password must be between 8 and 256 characters.' }, origin);
      if (path.endsWith('/signup')) {
        const email = String(body.email || '').trim().toLowerCase();
        if (!/^\S+@\S+\.\S+$/.test(email)) return send(response, 400, { message: 'Enter a valid email address.' }, origin);
        const handle = String(body.handle ?? '').trim() || (body.name ? freeHandle(database, String(body.name)) : '');
        const name = (String(body.name || '').trim() || handle).slice(0, 80);
        if (!HANDLE.test(handle)) return send(response, 400, { message: 'A username has 3 to 24 letters, digits, dashes or underscores.' }, origin);
        if (database.prepare('SELECT 1 FROM users WHERE handle=? COLLATE NOCASE').get(handle)) return send(response, 409, { message: 'That username is taken.' }, origin);
        if (database.prepare('SELECT 1 FROM users WHERE email=?').get(email)) return send(response, 409, { message: 'An account with that email already exists. Log in, or reset your password.' }, origin);
        const user = { id: randomBytes(16).toString('hex'), name, email, handle, avatar: '' };
        database.prepare('INSERT INTO users(id,name,email,password_hash,created_at,handle) VALUES(?,?,?,?,?,?)').run(user.id, user.name, user.email, passwordHash(password), Date.now(), user.handle);
        remember(signups, address);
        createSession(response, user.id);
        return send(response, 201, { user: publicUser(user) }, origin);
      }
      const login = String(body.login ?? body.email ?? '').trim().toLowerCase();
      if (overLimit(loginFailures, 'account:' + login, 10)) {
        return send(response, 429, { message: 'Too many wrong passwords for this account. Try again in a few minutes, or reset your password.' }, origin);
      }
      const user = userByLogin(body.login ?? body.email);
      if (!user || !passwordMatches(password, user.password_hash)) {
        remember(loginFailures, address);
        remember(loginFailures, 'account:' + login);
        return send(response, 401, { message: 'That username or email and password don’t match.' }, origin);
      }
      createSession(response, user.id);
      return send(response, 200, { user: publicUser(user) }, origin);
    }
    return send(response, 404, { message: 'Not found.' }, origin);
  } catch (error) {
    const status = Number(error?.status) || 500;
    return send(response, status, { message: status === 500 ? 'The account service could not complete that request.' : error.message }, origin);
  }
});

server.listen(port, '127.0.0.1', () => console.log(`PrepCove account service listening on http://127.0.0.1:${port}`));

function shutdown() {
  server.closeAllConnections();
  server.close(() => { database.close(); process.exit(0); });
  setTimeout(() => process.exit(0), 1_000).unref();
}
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, shutdown);
