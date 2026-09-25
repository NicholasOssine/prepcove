export const HANDLE = /^[a-zA-Z0-9_-]{3,24}$/;

export function migrateUsers(db) {
  const columns = db.prepare('PRAGMA table_info(users)').all().map((column) => column.name);
  for (const [name, type] of [['handle', 'TEXT'], ['bio', "TEXT NOT NULL DEFAULT ''"], ['location', "TEXT NOT NULL DEFAULT ''"],
    ['ratings', "TEXT NOT NULL DEFAULT '{}'"], ['links', "TEXT NOT NULL DEFAULT '{}'"], ['avatar', "TEXT NOT NULL DEFAULT ''"],
    ['lichess_id', 'TEXT'], ['google_sub', 'TEXT']]) {
    if (!columns.includes(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${type}`);
  }
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS users_handle ON users(handle COLLATE NOCASE);
    CREATE UNIQUE INDEX IF NOT EXISTS users_lichess ON users(lichess_id);
    CREATE UNIQUE INDEX IF NOT EXISTS users_google ON users(google_sub);
    CREATE TABLE IF NOT EXISTS friendships (
      requester TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      addressee TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      accepted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL,
      PRIMARY KEY (requester, addressee)
    );
    CREATE INDEX IF NOT EXISTS friendships_addressee ON friendships(addressee);
  `);
  for (const user of db.prepare('SELECT id, name, email FROM users WHERE handle IS NULL').all()) {
    db.prepare('UPDATE users SET handle=? WHERE id=?').run(freeHandle(db, user.name || user.email.split('@')[0]), user.id);
  }
}

export function freeHandle(db, wanted) {
  const base = (String(wanted).normalize('NFKD').replace(/[^\w-]+/g, '').replace(/_+/g, '_') || 'player').slice(0, 20).padEnd(3, '0');
  const taken = db.prepare('SELECT 1 FROM users WHERE handle=? COLLATE NOCASE');
  if (!taken.get(base)) return base;
  for (let n = 2; ; n++) if (!taken.get(base + n)) return base + n;
}
