import { createHash, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const configuredDatabase = process.env.PREPCOVE_DB_PATH;
const databasePath = configuredDatabase === ':memory:' ? configuredDatabase
  : resolve(configuredDatabase || resolve(root, 'data', 'prepcove.sqlite'));
const port = Number(process.env.PREPCOVE_AUTH_PORT || 8787);
const production = process.env.NODE_ENV === 'production';
const configuredOrigin = process.env.PREPCOVE_ORIGIN || '';
const sessionDays = 30;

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

const attempts = new Map();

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

function rateLimited(request, ledger = attempts, limit = 12) {
  const key = request.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const recent = (ledger.get(key) || []).filter((time) => now - time < 10 * 60_000);
  if (recent.length >= limit) return true;
  recent.push(now); ledger.set(key, recent);
  return false;
}

const server = createServer(async (request, response) => {
  const origin = String(request.headers.origin || '');
  if (!allowedOrigin(origin)) return send(response, 403, { message: 'Origin not allowed.' });
  if (request.method === 'OPTIONS') {
    response.writeHead(204, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', 'Access-Control-Allow-Headers': 'Content-Type, If-Match', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS' });
    return response.end();
  }
  database.prepare('DELETE FROM sessions WHERE expires_at<=?').run(Date.now());
  try {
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
