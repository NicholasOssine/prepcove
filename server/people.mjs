const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

export const RATING_KINDS = ['fide', 'national',
  'lichess_classical', 'lichess_rapid', 'lichess_blitz', 'lichess_bullet',
  'chesscom_rapid', 'chesscom_blitz', 'chesscom_bullet'];
const LEGACY_RATINGS = { lichess: 'lichess_blitz', chesscom: 'chesscom_blitz' };
const ratingsOf = (stored) => Object.fromEntries(Object.entries(stored).map(([kind, value]) => [LEGACY_RATINGS[kind] ?? kind, value])
  .filter(([kind, value], index, all) => RATING_KINDS.includes(kind) && all.findIndex(([other]) => other === kind) === index && Number.isInteger(value)));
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

const parse = (text) => { try { return JSON.parse(text || '{}'); } catch { return {}; } };
const card = (row) => ({ handle: row.handle, name: row.name, avatar: row.avatar, location: row.location });

export function profileOf(row) {
  return {
    handle: row.handle, name: row.name, bio: row.bio, location: row.location, avatar: row.avatar,
    ratings: ratingsOf(parse(row.ratings)), links: parse(row.links),
  };
}

export function createPeopleRoutes(db) {
  const byHandle = db.prepare('SELECT * FROM users WHERE handle=? COLLATE NOCASE');
  const relation = (me, them) => {
    if (!me) return 'none';
    if (me === them) return 'self';
    const row = db.prepare('SELECT requester, accepted FROM friendships WHERE (requester=? AND addressee=?) OR (requester=? AND addressee=?)').get(me, them, them, me);
    if (!row) return 'none';
    if (row.accepted) return 'friends';
    return row.requester === me ? 'requested' : 'incoming';
  };
  const friendsOf = (id) => db.prepare(`
    SELECT u.handle,u.name,u.avatar,u.location FROM friendships f JOIN users u
      ON u.id = CASE WHEN f.requester=? THEN f.addressee ELSE f.requester END
    WHERE (f.requester=? OR f.addressee=?) AND f.accepted=1 ORDER BY u.name COLLATE NOCASE
  `).all(id, id, id).map(card);

  return async function people(method, path, url, user, read) {
    const match = path.match(/^\/api\/people\/([^/]+)(\/friend)?$/);
    if (!match) return undefined;
    const them = byHandle.get(decodeURIComponent(match[1]));
    if (!them) fail(404, 'No one has that username.');
    if (method !== 'GET' || match[2]) fail(404, 'Not found.');
    const rel = relation(user?.id, them.id);
    const shown = ['public'];
    const collections = db.prepare(`
      SELECT s.id,s.cover,s.title,s.opening,s.side,s.purpose,s.entries,s.visibility,s.revision,s.allow_copy,s.live,s.updated_at,
             u.name AS author, u.handle AS author_handle,
             EXISTS (SELECT 1 FROM collection_saves b WHERE b.collection_id=s.id AND b.user_id=?) AS saved
      FROM shared_collections s JOIN users u ON u.id=s.owner
      WHERE s.owner=? AND s.visibility IN (${shown.map(() => '?').join(',')})
      ORDER BY s.updated_at DESC LIMIT 100`).all(user?.id ?? '', them.id, ...shown).map((row) => ({
      id: row.id, title: row.title, author: row.author, authorHandle: row.author_handle, opening: row.opening, side: row.side,
      purpose: row.purpose, entries: row.entries, visibility: row.visibility, revision: row.revision,
      allowCopy: Boolean(row.allow_copy), live: Boolean(row.live), updatedAt: row.updated_at, saved: Boolean(row.saved),
      ...(row.cover >= 0 ? { coverColour: row.cover } : {}),
    }));
    return { profile: profileOf(them), relation: rel, friends: friendsOf(them.id), collections };
  };
}
