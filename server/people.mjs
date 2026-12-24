const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const trim = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

export const RATING_KINDS = ['fide', 'national',
  'lichess_classical', 'lichess_rapid', 'lichess_blitz', 'lichess_bullet',
  'chesscom_rapid', 'chesscom_blitz', 'chesscom_bullet'];
const LEGACY_RATINGS = { lichess: 'lichess_blitz', chesscom: 'chesscom_blitz' };
const ratingsOf = (stored) => Object.fromEntries(Object.entries(stored).map(([kind, value]) => [LEGACY_RATINGS[kind] ?? kind, value])
  .filter(([kind, value], index, all) => RATING_KINDS.includes(kind) && all.findIndex(([other]) => other === kind) === index && Number.isInteger(value)));
export const LINK_KINDS = ['lichess', 'chesscom', 'fide', 'website', 'youtube', 'twitch', 'x'];
export const HANDLE = /^[a-zA-Z0-9_-]{3,24}$/;
const AVATAR_LIMIT = 300_000;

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

function cleanProfile(db, userId, body) {
  const name = trim(body?.name, 80);
  if (!name) fail(400, 'Enter a name.');
  const handle = trim(body?.handle, 24);
  if (!HANDLE.test(handle)) fail(400, 'A username has 3 to 24 letters, digits, dashes or underscores.');
  if (db.prepare('SELECT 1 FROM users WHERE handle=? COLLATE NOCASE AND id<>?').get(handle, userId)) fail(409, 'That username is taken.');
  const ratings = {};
  for (const kind of RATING_KINDS) {
    const value = body?.ratings?.[kind];
    if (value === undefined || value === null || value === '') continue;
    const number = Number(value);
    if (!Number.isInteger(number) || number < 100 || number > 3500) fail(400, 'Ratings are whole numbers between 100 and 3500.');
    ratings[kind] = number;
  }
  const links = {};
  for (const kind of LINK_KINDS) {
    const value = trim(body?.links?.[kind], 200);
    if (!value) continue;
    if (['website', 'youtube'].includes(kind)) {
      let url;
      try { url = new URL(value); } catch { fail(400, 'Links must be full web addresses, starting with https://.'); }
      if (url.protocol !== 'https:' && url.protocol !== 'http:') fail(400, 'Links must be web addresses.');
      links[kind] = url.href;
    } else if (!/^[\w.-]{1,40}$/.test(value.replace(/^@/, ''))) fail(400, 'Account names use letters, digits, dots, dashes and underscores.');
    else links[kind] = value.replace(/^@/, '');
  }
  let avatar = body?.avatar ?? null;
  if (avatar !== null && avatar !== '') {
    if (typeof avatar !== 'string' || !/^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(avatar) || avatar.length > AVATAR_LIMIT) {
      fail(400, 'Choose a JPEG, PNG or WebP picture under 200 KB.');
    }
  }
  return { name, handle, bio: trim(body?.bio, 600), location: trim(body?.location, 80), ratings, links, avatar };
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
    if (path === '/api/profile') {
      if (!user) fail(401, 'Log in to edit your profile.');
      if (method === 'GET') return { profile: profileOf(db.prepare('SELECT * FROM users WHERE id=?').get(user.id)) };
      if (method === 'POST') {
        const next = cleanProfile(db, user.id, await read());
        const current = db.prepare('SELECT avatar FROM users WHERE id=?').get(user.id);
        db.prepare('UPDATE users SET name=?,handle=?,bio=?,location=?,ratings=?,links=?,avatar=? WHERE id=?').run(
          next.name, next.handle, next.bio, next.location, JSON.stringify(next.ratings), JSON.stringify(next.links),
          next.avatar === null ? current.avatar : next.avatar, user.id);
        return { profile: profileOf(db.prepare('SELECT * FROM users WHERE id=?').get(user.id)) };
      }
    }
    if (path === '/api/friends' && method === 'GET') {
      if (!user) fail(401, 'Log in to see your friends.');
      const pending = (column, other) => db.prepare(`
        SELECT u.handle,u.name,u.avatar,u.location FROM friendships f JOIN users u ON u.id=f.${other}
        WHERE f.${column}=? AND f.accepted=0 ORDER BY f.created_at DESC`).all(user.id).map(card);
      return { friends: friendsOf(user.id), incoming: pending('addressee', 'requester'), outgoing: pending('requester', 'addressee') };
    }
    if (path === '/api/people' && method === 'GET') {
      const q = trim(url.searchParams.get('q'), 60).replace(/^@/, '');
      if (q.length < 2) return { people: [] };
      return { people: db.prepare(`
        SELECT handle,name,avatar,location FROM users
        WHERE instr(lower(name),lower(?))>0 OR instr(lower(handle),lower(?))>0
        ORDER BY (lower(handle)=lower(?)) DESC, name COLLATE NOCASE LIMIT 12`).all(q, q, q).map(card) };
    }
    const match = path.match(/^\/api\/people\/([^/]+)(\/friend)?$/);
    if (!match) return undefined;
    const them = byHandle.get(decodeURIComponent(match[1]));
    if (!them) fail(404, 'No one has that username.');
    if (match[2] && method === 'POST') {
      if (!user) fail(401, 'Log in to add friends.');
      if (them.id === user.id) fail(400, 'That is you.');
      const { action } = await read() ?? {};
      const now = relation(user.id, them.id);
      if (action === 'add' && now === 'none') {
        db.prepare('INSERT INTO friendships VALUES (?,?,0,?)').run(user.id, them.id, Date.now());
      } else if (action === 'add' && now === 'incoming') {
        db.prepare('UPDATE friendships SET accepted=1 WHERE requester=? AND addressee=?').run(them.id, user.id);
      } else if (action === 'remove') {
        db.prepare('DELETE FROM friendships WHERE (requester=? AND addressee=?) OR (requester=? AND addressee=?)').run(user.id, them.id, them.id, user.id);
      } else if (action !== 'add') fail(400, 'Choose add or remove.');
      return { relation: relation(user.id, them.id) };
    }
    if (method !== 'GET' || match[2]) fail(404, 'Not found.');
    const rel = relation(user?.id, them.id);
    const shown = ['public'];
    const labelsOf = (text) => {
      try {
        const { tags = [], openings = [] } = JSON.parse(text || '{}');
        return { ...(tags.length ? { tags } : {}), ...(openings.length ? { openings } : {}) };
      } catch { return {}; }
    };
    const collections = db.prepare(`
      SELECT s.id,s.cover,s.tags,s.lines,s.title,s.opening,s.side,s.purpose,s.entries,s.visibility,s.revision,s.allow_copy,s.live,s.updated_at,
             u.name AS author, u.handle AS author_handle,
             (SELECT count(*) FROM collection_saves c WHERE c.collection_id=s.id AND c.user_id<>s.owner) AS favourites,
             EXISTS (SELECT 1 FROM collection_saves b WHERE b.collection_id=s.id AND b.user_id=?) AS saved
      FROM shared_collections s JOIN users u ON u.id=s.owner
      WHERE s.owner=? AND s.visibility IN (${shown.map(() => '?').join(',')})
      ORDER BY s.updated_at DESC LIMIT 100`).all(user?.id ?? '', them.id, ...shown).map((row) => ({
      id: row.id, title: row.title, author: row.author, authorHandle: row.author_handle, opening: row.opening, side: row.side,
      purpose: row.purpose, entries: row.entries, visibility: row.visibility, revision: row.revision,
      allowCopy: Boolean(row.allow_copy), live: Boolean(row.live), updatedAt: row.updated_at, saved: Boolean(row.saved), favourites: row.favourites,
      ...(row.cover >= 0 ? { coverColour: row.cover } : {}),
      ...labelsOf(row.tags), ...(row.lines >= 0 ? { lines: row.lines } : {}),
    }));
    return { profile: profileOf(them), relation: rel, friends: friendsOf(them.id), collections };
  };
}
