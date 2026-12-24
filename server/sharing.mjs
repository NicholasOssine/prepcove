import { createHash, randomBytes } from 'node:crypto';
import { INDEX_VERSION, indexCollection, plain, searchRows } from './search.mjs';
import { cleanOpenings, cleanTags, linesIn, tagsMatch, tagWords } from './tags.mjs';

export const SHARE_BODY_LIMIT = 24 * 1024 * 1024;
const MAX_OWNER_BYTES = 96 * 1024 * 1024;
const visibilityOptions = ['private', 'unlisted', 'public'];
const MAX_COLLABORATORS = 50;
const sideOptions = ['white', 'black', 'both'];
const purposeOptions = ['repertoire', 'study', 'coaching'];
const keyPattern = /^[a-zA-Z0-9_-]{16,64}$/;
const key = () => randomBytes(18).toString('base64url');
const digest = (value) => createHash('sha256').update(value).digest('hex');
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const trim = (value, max) => typeof value === 'string' ? value.trim().slice(0, max) : '';

const sideOf = (value) => value === 'white' || value === 'black' ? { side: value } : {};

function liveState(body) {
  const square = (value) => typeof value === 'string' && /^[a-h][1-8]$/.test(value);
  if (!Number.isInteger(body?.entry) || body.entry < 0 || body.entry >= 10000 ||
      !Array.isArray(body.moves) || body.moves.length > 800 ||
      body.moves.some((move) => typeof move !== 'string' || !/^(?:0000|[a-h][1-8][a-h][1-8][qrbn]?)$/.test(move)) ||
      !Array.isArray(body.shapes) || body.shapes.length > 80 ||
      body.shapes.some((shape) => !square(shape?.orig) || (shape.dest !== undefined && !square(shape.dest)) ||
        typeof shape.brush !== 'string' || !/^[a-zA-Z]{1,16}$/.test(shape.brush))) fail(400, 'Invalid position.');
  return {
    entry: body.entry, moves: body.moves,
    shapes: body.shapes.map(({ orig, dest, brush }) => ({ orig, dest, brush })),
  };
}

const uidPattern = /^[a-zA-Z0-9-]{8,64}$/;
const newUid = () => randomBytes(12).toString('base64url').replace(/_/g, '-');

function chapterOf(entry, rev, seen) {
  if (typeof entry?.pgn !== 'string' || !entry.pgn.trim()) fail(400, 'An entry is missing its PGN.');
  let uid = typeof entry.uid === 'string' && uidPattern.test(entry.uid) ? entry.uid : newUid();
  while (seen.has(uid)) uid = newUid();
  seen.add(uid);
  return { uid, rev, title: trim(entry.title, 300), subtitle: trim(entry.subtitle, 300), group: trim(entry.group, 160), pgn: entry.pgn, ...sideOf(entry.side) };
}

function tagsOf(value, previous) {
  const tags = cleanTags(Array.isArray(value?.tags) ? value.tags : previous?.tags);
  const openings = cleanOpenings(Array.isArray(value?.openings) ? value.openings : previous?.openings);
  return { ...(tags.length ? { tags } : {}), ...(openings.length ? { openings } : {}) };
}
const linesOf = (data) => data.chapters.reduce((sum, chapter) => sum + linesIn(chapter.pgn), 0);
const labelsOf = (data) => JSON.stringify({ tags: data.tags ?? [], openings: data.openings ?? [] });

function meta(value, previous) {
  return {
    name: trim(value?.name, 160) || previous?.name || 'Untitled collection',
    groups: Array.isArray(value?.groups) ? value.groups.slice(0, 10000).map((name) => trim(name, 160)).filter(Boolean) : previous?.groups ?? [],
    coverColour: Math.min(7, Math.max(0, Number.isInteger(value?.coverColour) ? value.coverColour : previous?.coverColour ?? 0)),
    ...sideOf(value?.side ?? previous?.side),
    ...tagsOf(value, previous),
  };
}

function withIds(data) {
  if (data.chapters.every((chapter) => chapter.uid)) return false;
  const seen = new Set();
  data.chapters = data.chapters.map((chapter) => chapterOf(chapter, chapter.rev ?? 0, seen));
  return true;
}

function snapshot(value, rev = 0) {
  if (!Array.isArray(value?.chapters)) fail(400, 'Invalid collection.');
  if (value.chapters.length > 10000) fail(400, 'A collection can hold up to 10,000 entries.');
  const seen = new Set();
  return { ...meta(value), chapters: value.chapters.map((entry) => chapterOf(entry, rev, seen)) };
}

export function createSharingRoutes(db, { liveWait = 25000 } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS shared_collections (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id),
      local_id TEXT NOT NULL, visibility TEXT NOT NULL, allow_copy INTEGER NOT NULL,
      presence INTEGER NOT NULL, title TEXT NOT NULL, opening TEXT NOT NULL,
      side TEXT NOT NULL, purpose TEXT NOT NULL, entries INTEGER NOT NULL,
      revision INTEGER NOT NULL, payload TEXT NOT NULL, bytes INTEGER NOT NULL,
      updated_at INTEGER NOT NULL, UNIQUE(owner, local_id)
    );
    CREATE INDEX IF NOT EXISTS shared_public ON shared_collections(visibility, updated_at DESC);
    CREATE TABLE IF NOT EXISTS collection_members (
      collection_id TEXT NOT NULL REFERENCES shared_collections(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id), PRIMARY KEY (collection_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS collection_saves (
      collection_id TEXT NOT NULL REFERENCES shared_collections(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id), PRIMARY KEY (collection_id, user_id)
    );
    CREATE TABLE IF NOT EXISTS collection_invites (
      token TEXT PRIMARY KEY, collection_id TEXT NOT NULL REFERENCES shared_collections(id) ON DELETE CASCADE,
      expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS collection_feedback (
      id INTEGER PRIMARY KEY, collection_id TEXT NOT NULL REFERENCES shared_collections(id) ON DELETE CASCADE,
      author TEXT NOT NULL REFERENCES users(id), revision INTEGER NOT NULL, entry INTEGER NOT NULL,
      move_path TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS collection_feedback_position ON collection_feedback(collection_id, revision, entry, move_path);
    -- Who was looking at what is not kept any more.
    DROP TABLE IF EXISTS collection_presence;
    DROP TABLE IF EXISTS collection_viewers;
    CREATE TABLE IF NOT EXISTS sharing_migrations (id TEXT PRIMARY KEY);
    -- What each public collection's moves and entry names say it is about, for search.
    CREATE TABLE IF NOT EXISTS collection_index (
      collection_id TEXT PRIMARY KEY REFERENCES shared_collections(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, version INTEGER NOT NULL, body TEXT NOT NULL
    );
  `);
  db.exec(`
    BEGIN;
    UPDATE shared_collections SET visibility='invited' WHERE visibility='private'
      AND NOT EXISTS (SELECT 1 FROM sharing_migrations WHERE id='owner-only-private');
    INSERT OR IGNORE INTO sharing_migrations VALUES ('owner-only-private');
    -- Invitations became collaborators: who may open a collection no longer depends on them.
    UPDATE shared_collections SET visibility='private' WHERE visibility='invited';
    DELETE FROM collection_invites;
    COMMIT;
  `);

  const columns = db.prepare('PRAGMA table_info(shared_collections)').all().map((column) => column.name);
  if (!columns.includes('live')) db.exec('ALTER TABLE shared_collections ADD COLUMN live INTEGER NOT NULL DEFAULT 0');
  if (!columns.includes('updated_by')) db.exec("ALTER TABLE shared_collections ADD COLUMN updated_by TEXT NOT NULL DEFAULT ''");
  if (!columns.includes('invite_key')) db.exec("ALTER TABLE shared_collections ADD COLUMN invite_key TEXT NOT NULL DEFAULT ''");
  if (!columns.includes('cover')) {
    db.exec('ALTER TABLE shared_collections ADD COLUMN cover INTEGER NOT NULL DEFAULT -1');
    db.exec("UPDATE shared_collections SET cover=coalesce(json_extract(payload,'$.coverColour'),-1)");
  }
  if (!columns.includes('tags')) db.exec("ALTER TABLE shared_collections ADD COLUMN tags TEXT NOT NULL DEFAULT ''");
  if (!columns.includes('lines')) db.exec('ALTER TABLE shared_collections ADD COLUMN lines INTEGER NOT NULL DEFAULT -1');
  for (const { id, payload } of db.prepare("SELECT id, payload FROM shared_collections WHERE lines<0 OR tags=''").all()) {
    const data = JSON.parse(payload);
    db.prepare('UPDATE shared_collections SET lines=?, tags=? WHERE id=?').run(linesOf(data), labelsOf(data), id);
  }

  const indexes = new Map(db.prepare('SELECT collection_id, body FROM collection_index WHERE version=?').all(INDEX_VERSION)
    .map((row) => [row.collection_id, JSON.parse(row.body)]));
  const outdated = db.prepare(`
    SELECT s.id, s.revision FROM shared_collections s LEFT JOIN collection_index i ON i.collection_id=s.id
    WHERE s.visibility='public' AND s.entries>0 AND (i.revision IS NULL OR i.revision<>s.revision OR i.version<>?)
    ORDER BY i.revision IS NOT NULL, s.updated_at DESC LIMIT 1`);
  let indexing;
  async function catchUp() {
    for (let next = outdated.get(INDEX_VERSION); next; next = outdated.get(INDEX_VERSION)) {
      const { payload } = db.prepare('SELECT payload FROM shared_collections WHERE id=?').get(next.id);
      const body = await indexCollection(JSON.parse(payload)).catch((error) => {
        console.error('Could not read a collection for search:', error.message);
        return { openings: {}, positions: {}, sans: {}, names: [], entries: 0 };
      });
      if (!db.prepare('SELECT 1 FROM shared_collections WHERE id=?').get(next.id)) { indexes.delete(next.id); continue; }
      db.prepare('INSERT OR REPLACE INTO collection_index VALUES (?,?,?,?)').run(next.id, next.revision, INDEX_VERSION, JSON.stringify(body));
      indexes.set(next.id, body);
    }
  }
  const refreshIndex = () => indexing ??= catchUp()
    .catch((error) => { if (db.isOpen !== false) console.error('Search could not be brought up to date:', error.message); })
    .finally(() => { indexing = undefined; });
  void refreshIndex();

  const rooms = new Map();
  const wake = (id) => { for (const go of [...(rooms.get(id)?.waiters ?? [])]) go(); };
  function room(id) {
    let found = rooms.get(id);
    if (!found) rooms.set(id, found = { seq: 0, state: null, by: '', waiters: new Set() });
    return found;
  }
  function closeRoom(id) { wake(id); rooms.delete(id); }
  const watchers = new Map();
  const changed = (id) => { for (const go of [...(watchers.get(id) ?? [])]) go(); };
  const payloadOf = (id) => {
    const data = JSON.parse(db.prepare('SELECT payload FROM shared_collections WHERE id=?').get(id).payload);
    if (withIds(data)) db.prepare('UPDATE shared_collections SET payload=? WHERE id=?').run(JSON.stringify(data), id);
    return data;
  };
  const changesSince = (id, since) => {
    const row = get.get(id);
    const data = payloadOf(id);
    const from = since > row.revision ? 0 : since;
    return {
      revision: row.revision, updatedAt: row.updated_at, editor: row.editor ?? '',
      meta: { name: data.name, groups: data.groups, coverColour: data.coverColour, ...sideOf(data.side), ...tagsOf(data) },
      order: data.chapters.map((chapter) => chapter.uid),
      chapters: data.chapters.filter((chapter) => (chapter.rev ?? 0) > from || from === 0),
    };
  };
  const coverOf = (data) => Number.isInteger(data.coverColour) && data.coverColour >= 0 && data.coverColour < 8 ? data.coverColour : -1;
  const store = (row, data, user) => {
    const payload = JSON.stringify(data);
    const bytes = Buffer.byteLength(payload);
    const used = db.prepare('SELECT coalesce(sum(bytes),0) AS bytes FROM shared_collections WHERE owner=? AND id<>?').get(row.owner, row.id).bytes;
    if (used + bytes > MAX_OWNER_BYTES) fail(413, 'The owner’s shared storage is full.');
    const mixed = data.chapters.some((chapter) => chapter.side);
    const named = (openings) => JSON.stringify(openings ?? []);
    const opening = named(data.openings) === named(labelsFrom(row.tags).openings) ? row.opening : data.openings?.[0] ?? '';
    const done = db.prepare(`UPDATE shared_collections SET payload=?,bytes=?,title=?,entries=?,side=?,revision=revision+1,updated_at=?,updated_by=?,cover=?,tags=?,lines=?,opening=?
                WHERE id=? AND revision=?`).run(payload, bytes, data.name, data.chapters.length,
      mixed ? 'both' : data.side ?? row.side, Date.now(), user.id, coverOf(data), labelsOf(data), linesOf(data), opening, row.id, row.revision);
    if (!done.changes) fail(409, 'Someone else changed it at the same moment. Try again.');
    changed(row.id);
  };

  const FAVOURITES = '(SELECT count(*) FROM collection_saves b WHERE b.collection_id=s.id AND b.user_id<>s.owner) AS favourites';
  const get = db.prepare(`
    SELECT s.id,s.owner,s.cover,s.tags,s.lines,s.title,s.opening,s.side,s.purpose,s.entries,s.visibility,s.revision,
           s.allow_copy,s.live,s.updated_at,u.name AS author,u.handle AS author_handle,
           (SELECT name FROM users e WHERE e.id=s.updated_by) AS editor,
           (SELECT count(*) FROM collection_members m WHERE m.collection_id=s.id) AS collaborators,
           ${FAVOURITES}
    FROM shared_collections s JOIN users u ON u.id=s.owner WHERE s.id=?
  `);
  const getMine = db.prepare(`
    SELECT s.id,s.cover,s.tags,s.lines,s.title,s.opening,s.side,s.purpose,s.entries,s.visibility,s.revision,s.allow_copy,s.live,s.updated_at,s.bytes,
           u.name AS author,u.handle AS author_handle,(SELECT name FROM users e WHERE e.id=s.updated_by) AS editor,
           (SELECT count(*) FROM collection_members m WHERE m.collection_id=s.id) AS collaborators
    FROM shared_collections s JOIN users u ON u.id=s.owner WHERE s.owner=? AND s.local_id=?
  `);
  const member = db.prepare('SELECT 1 FROM collection_members WHERE collection_id=? AND user_id=?');
  const labelsFrom = (text) => {
    try {
      const { tags = [], openings = [] } = JSON.parse(text || '{}');
      return { ...(tags.length ? { tags } : {}), ...(openings.length ? { openings } : {}) };
    } catch { return {}; }
  };
  const summary = (row) => ({
    id: row.id, title: row.title, author: row.author, opening: row.opening, side: row.side,
    purpose: row.purpose, entries: row.entries, visibility: row.visibility, revision: row.revision,
    allowCopy: Boolean(row.allow_copy), live: Boolean(row.live), updatedAt: row.updated_at,
    ...(row.cover >= 0 ? { coverColour: row.cover } : {}),
    ...(row.labels ? labelsFrom(JSON.stringify(row.labels)) : labelsFrom(row.tags)),
    ...(row.lines >= 0 ? { lines: row.lines } : {}),
    ...(row.favourites !== undefined ? { favourites: row.favourites } : {}),
    ...(row.author_handle ? { authorHandle: row.author_handle } : {}),
    ...(row.editor ? { editor: row.editor } : {}),
    ...(row.collaborators !== undefined ? { collaborators: row.collaborators } : {}),
  });
  const markSaved = (user) => {
    const saved = user ? new Set(db.prepare('SELECT collection_id FROM collection_saves WHERE user_id=?').all(user.id).map((row) => row.collection_id)) : new Set();
    return (row) => ({ ...summary(row), saved: saved.has(row.id) });
  };
  const LIST = `SELECT s.id,s.owner,s.cover,s.tags,s.lines,s.title,s.opening,s.side,s.purpose,s.entries,s.visibility,s.revision,
           s.allow_copy,s.live,s.updated_at,u.name AS author,u.handle AS author_handle,${FAVOURITES}
    FROM shared_collections s JOIN users u ON s.owner=u.id`;
  const membersOf = (id) => db.prepare(`
    SELECT u.id, u.name, u.handle, u.avatar FROM collection_members m JOIN users u ON u.id=m.user_id
    WHERE m.collection_id=? ORDER BY u.name COLLATE NOCASE
  `).all(id);
  const requireUser = (user) => user || fail(401, 'Log in to continue.');
  const requireOwner = (row, user) => {
    requireUser(user);
    if (row.owner !== user.id) fail(403, 'Only the owner can manage this collection.');
  };

  const tokens = (text) => plain(text).split(/[^a-z0-9]+/).filter((word) => word.length > 2 &&
    !['the', 'and', 'for', 'with', 'variation', 'defence', 'defense', 'opening', 'repertoire', 'lines', 'line', 'collection', 'course'].includes(word));
  const tasteOf = (user) => {
    if (!user) return new Map();
    const taste = new Map();
    for (const row of db.prepare(`
      SELECT s.title, s.opening FROM shared_collections s
      WHERE s.owner=? OR EXISTS (SELECT 1 FROM collection_saves b WHERE b.collection_id=s.id AND b.user_id=?)
        OR EXISTS (SELECT 1 FROM collection_members m WHERE m.collection_id=s.id AND m.user_id=?)
      LIMIT 200`).all(user.id, user.id, user.id)) {
      for (const word of new Set(tokens(`${row.title} ${row.opening}`))) taste.set(word, (taste.get(word) ?? 0) + 1);
    }
    return taste;
  };
  function rank(found, searching, user, lean, sort) {
    const taste = tasteOf(user);
    const now = Date.now();
    const scored = found.map(({ row, match }) => {
      const quality = Math.log1p(row.favourites) * 3 + Math.log1p(row.entries) - (row.entries < 3 ? 3 : 0);
      const affinity = Math.min(3, tokens(`${row.title} ${row.opening}`).reduce((sum, word) => sum + (taste.has(word) ? 1 : 0), 0)) * 1.5 +
        (lean && (row.side === lean || row.side === 'both') ? 1.5 : 0);
      const fresh = 1.5 * Math.exp(-(now - row.updated_at) / (60 * 86400000));
      const own = user && row.owner === user.id ? -2 : 0;
      return { row, score: searching ? match * 4 + quality / 3 + affinity / 3 + fresh / 3 : quality + affinity + fresh + own };
    });
    const by = {
      popular: (a, b) => b.row.favourites - a.row.favourites || b.score - a.score,
      entries: (a, b) => b.row.entries - a.row.entries || b.score - a.score,
    }[sort || (searching ? '' : 'popular')] ?? ((a, b) => b.score - a.score);
    return scored.sort(by).map(({ row }) => row);
  }

  return async function sharing(method, url, user, read) {
    const [, , , id, action] = url.pathname.split('/');
    if (method === 'GET' && id === 'discover') {
      const search = trim(url.searchParams.get('q'), 120);
      const side = trim(url.searchParams.get('side'), 12);
      const purpose = trim(url.searchParams.get('purpose'), 20);
      const sort = trim(url.searchParams.get('sort'), 12);
      const lean = trim(url.searchParams.get('lean'), 8);
      const wanted = trim(url.searchParams.get('tags'), 400).split(',').filter(Boolean);
      const rows = db.prepare(`
        SELECT s.id,s.owner,s.cover,s.tags,s.lines,s.title,s.opening,s.side,s.purpose,s.entries,s.visibility,s.revision,
               s.allow_copy,s.live,s.updated_at,u.name AS author,u.handle AS author_handle,
               ${FAVOURITES}
        FROM shared_collections s JOIN users u ON s.owner=u.id
        WHERE s.visibility='public' AND s.entries>0 AND (?='' OR s.side=? OR s.side='both') AND (?='' OR s.purpose=?)
        ORDER BY s.updated_at DESC LIMIT 2000
      `).all(side, side, purpose, purpose);
      if (search) await Promise.race([refreshIndex(), new Promise((go) => { setTimeout(go, 1500).unref?.(); })]);
      for (const row of rows) { const { tags, openings } = labelsFrom(row.tags); row.tags = tagWords(tags, openings); row.labels = { tags, openings }; }
      const found = searchRows(search, rows.filter((row) => tagsMatch(row.labels.tags, wanted)), (key) => indexes.get(key));
      return { collections: rank(found, Boolean(search), user, lean, sort).slice(0, 60).map(markSaved(user)), total: found.length };
    }

    if (method === 'GET' && id === 'mine') {
      requireUser(user);
      const localId = trim(url.searchParams.get('local'), 80);
      const onlineId = trim(url.searchParams.get('online'), 64);
      if (localId) {
        const mine = getMine.get(user.id, localId);
        if (mine) return { collection: summary(mine), role: 'owner', visibilityOptions };
        const linked = keyPattern.test(onlineId) ? get.get(onlineId) : null;
        if (linked && (linked.owner === user.id || member.get(onlineId, user.id))) {
          return { collection: summary(linked), role: linked.owner === user.id ? 'owner' : 'collaborator', visibilityOptions };
        }
        return { collection: null, role: 'owner', visibilityOptions };
      }
      return {
        collections: db.prepare(`${LIST}
          WHERE s.owner=? OR EXISTS (SELECT 1 FROM collection_members m WHERE m.collection_id=s.id AND m.user_id=?)
            OR (s.visibility IN ('public','unlisted') AND EXISTS (SELECT 1 FROM collection_saves b WHERE b.collection_id=s.id AND b.user_id=?))
          ORDER BY s.updated_at DESC LIMIT 200
        `).all(user.id, user.id, user.id).map((row) => ({
          ...markSaved(user)(row),
          role: row.owner === user.id ? 'owner' : member.get(row.id, user.id) ? 'collaborator' : 'favourite',
        })),
      };
    }

    if (method === 'POST' && id === 'publish') {
      requireUser(user);
      const body = await read();
      const localId = trim(body?.localId, 80);
      if (!localId || !visibilityOptions.includes(body.visibility) ||
          !sideOptions.includes(body.side) || (body.purpose !== undefined && !purposeOptions.includes(body.purpose))) fail(400, 'Choose valid sharing settings.');
      const current = getMine.get(user.id, localId);
      const data = snapshot(body.snapshot, (current?.revision ?? 0) + 1);
      const opening = trim(body.opening, 120) || data.openings?.[0] || '';
      const payload = JSON.stringify(data);
      const bytes = Buffer.byteLength(payload);
      const used = db.prepare('SELECT coalesce(sum(bytes),0) AS bytes FROM shared_collections WHERE owner=?').get(user.id).bytes;
      if (used - (current?.bytes ?? 0) + bytes > MAX_OWNER_BYTES) fail(413, 'Your shared storage is full. Remove an online copy or use a smaller collection.');
      if (Number(body.revision || 0) !== (current?.revision ?? 0)) fail(409, 'Someone else updated the online copy. Get the latest version first.');
      const shareId = current?.id || key();
      db.prepare(`
        INSERT INTO shared_collections (id,owner,local_id,visibility,allow_copy,presence,live,title,opening,side,purpose,entries,revision,payload,bytes,updated_at,cover,tags,lines)
        VALUES (?,?,?,?,?,1,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(owner,local_id) DO UPDATE SET
          visibility=excluded.visibility,allow_copy=excluded.allow_copy,live=excluded.live,title=excluded.title,
          opening=excluded.opening,side=excluded.side,purpose=excluded.purpose,entries=excluded.entries,
          revision=excluded.revision,payload=excluded.payload,bytes=excluded.bytes,updated_at=excluded.updated_at,
          updated_by=excluded.owner,cover=excluded.cover,tags=excluded.tags,lines=excluded.lines
      `).run(shareId, user.id, localId, body.visibility, Number(body.allowCopy === true), Number(body.live === true),
        data.name, opening, body.side, body.purpose ?? current?.purpose ?? 'repertoire', data.chapters.length,
        (current?.revision ?? 0) + 1, payload, bytes, Date.now(), coverOf(data), labelsOf(data), linesOf(data));
      changed(shareId);
      return { collection: summary(get.get(shareId)) };
    }

    if (!keyPattern.test(id || '')) fail(404, 'Collection not available.');
    const actionBody = method === 'POST' ? await read() : undefined;
    const row = get.get(id);
    if (!row) fail(404, 'Collection not available.');
    const owner = Boolean(user && row.owner === user.id);
    const invited = Boolean(user && member.get(id, user.id));
    const canComment = owner || invited;
    const discoverableByLink = row.visibility === 'public' || row.visibility === 'unlisted';

    if (method === 'GET' && action === 'members') {
      if (!canComment) fail(discoverableByLink ? 403 : 404, discoverableByLink ? 'Only the owner and collaborators can see who has access.' : 'Collection not available.');
      return { members: membersOf(id) };
    }
    if (method === 'POST' && action === 'add-member') {
      requireOwner(row, user);
      const who = trim(actionBody?.who, 254).replace(/^@/, '');
      if (!who) fail(400, 'Enter an email address or username.');
      const person = db.prepare('SELECT id FROM users WHERE email=? COLLATE NOCASE OR handle=? COLLATE NOCASE').get(who, who);
      if (!person) fail(404, 'No PrepCove account has that email address or username.');
      if (person.id === user.id) fail(400, 'You already own this collection.');
      const total = db.prepare('SELECT count(*) AS total FROM collection_members WHERE collection_id=?').get(id).total;
      if (total >= MAX_COLLABORATORS) fail(429, `A collection can have up to ${MAX_COLLABORATORS} collaborators.`);
      db.prepare('INSERT OR IGNORE INTO collection_members VALUES (?,?)').run(id, person.id);
      return { members: membersOf(id) };
    }
    if (method === 'POST' && action === 'invite-link') {
      requireOwner(row, user);
      let { invite_key: invite } = db.prepare('SELECT invite_key FROM shared_collections WHERE id=?').get(id);
      if (!invite || actionBody?.reset === true) {
        invite = key();
        db.prepare('UPDATE shared_collections SET invite_key=? WHERE id=?').run(invite, id);
      }
      return { invite };
    }
    if (method === 'POST' && action === 'join') {
      requireUser(user);
      const { invite_key: invite } = db.prepare('SELECT invite_key FROM shared_collections WHERE id=?').get(id);
      const given = typeof actionBody?.invite === 'string' ? actionBody.invite : '';
      if (!invite || given.length !== invite.length || digest(given) !== digest(invite)) fail(404, 'This invite link no longer works. Ask the owner for a new one.');
      if (!owner && !invited) {
        const total = db.prepare('SELECT count(*) AS total FROM collection_members WHERE collection_id=?').get(id).total;
        if (total >= MAX_COLLABORATORS) fail(429, `A collection can have up to ${MAX_COLLABORATORS} collaborators.`);
        db.prepare('INSERT OR IGNORE INTO collection_members VALUES (?,?)').run(id, user.id);
        wake(id); changed(id);
      }
      return { ok: true };
    }
    if (method === 'POST' && action === 'leave') {
      requireUser(user);
      db.prepare('DELETE FROM collection_members WHERE collection_id=? AND user_id=?').run(id, user.id);
      wake(id); changed(id);
      return { ok: true };
    }
    if (method === 'POST' && action === 'update') {
      if (!canComment) fail(discoverableByLink ? 403 : 404, discoverableByLink ? 'Only the owner and collaborators can change this collection.' : 'Collection not available.');
      if (Number(actionBody?.revision) !== row.revision) fail(409, 'Someone else updated the online copy. Get the latest version first.');
      store(row, snapshot(actionBody?.snapshot, row.revision + 1), user);
      return { collection: summary(get.get(id)) };
    }
    if (method === 'POST' && action === 'cover') {
      if (!canComment) fail(discoverableByLink ? 403 : 404, discoverableByLink ? 'Only the owner and collaborators can change this collection.' : 'Collection not available.');
      const colour = actionBody?.coverColour;
      if (!Number.isInteger(colour) || colour < 0 || colour > 7) fail(400, 'Choose a cover.');
      const data = payloadOf(id);
      if (data.coverColour !== colour) store(row, { ...data, coverColour: colour }, user);
      return { collection: summary(get.get(id)) };
    }
    if (method === 'POST' && action === 'patch') {
      if (!canComment) fail(discoverableByLink ? 403 : 404, discoverableByLink ? 'Only the owner and collaborators can change this collection.' : 'Collection not available.');
      const since = Number(actionBody?.since);
      const order = actionBody?.order;
      const upserts = actionBody?.upsert ?? [];
      if (!Number.isInteger(since) || since < 0 || since > row.revision || (order !== undefined && !Array.isArray(order)) || order?.length > 10000 ||
          order?.some((uid) => typeof uid !== 'string' || !uidPattern.test(uid)) || !Array.isArray(upserts) || upserts.length > 10000 ||
          upserts.some((entry) => typeof entry?.uid !== 'string' || !uidPattern.test(entry.uid))) fail(400, 'Invalid change.');
      const data = payloadOf(id);
      const rev = row.revision + 1;
      const byUid = new Map(data.chapters.map((chapter) => [chapter.uid, chapter]));
      let different = false;
      const rejected = [];
      for (const entry of upserts) {
        const next = chapterOf(entry, rev, new Set());
        const was = byUid.get(next.uid);
        if (was && was.title === next.title && was.subtitle === next.subtitle && was.group === next.group &&
            was.pgn === next.pgn && was.side === next.side) continue;
        if (was && (was.rev ?? 0) > since) { rejected.push(next.uid); continue; }
        byUid.set(next.uid, next);
        different = true;
      }
      const wanted = [...new Set(order ?? data.chapters.map((chapter) => chapter.uid))].filter((uid) => byUid.has(uid));
      const placed = new Set(wanted);
      const result = [...wanted];
      data.chapters.forEach((chapter, index) => {
        if (placed.has(chapter.uid) || (chapter.rev ?? 0) <= since && byUid.get(chapter.uid) === chapter) return;
        const before = data.chapters.slice(0, index).reverse().find((other) => placed.has(other.uid));
        result.splice(before ? result.indexOf(before.uid) + 1 : 0, 0, chapter.uid);
        placed.add(chapter.uid);
      });
      for (const uid of byUid.keys()) if (!placed.has(uid) && upserts.some((entry) => entry.uid === uid)) result.push(uid);
      const chapters = result.map((uid) => byUid.get(uid));
      if (chapters.length > 10000) fail(400, 'A collection can hold up to 10,000 entries.');
      if (chapters.length !== data.chapters.length || chapters.some((chapter, index) => chapter !== data.chapters[index])) different = true;
      let details = { name: data.name, groups: data.groups, coverColour: data.coverColour, ...sideOf(data.side), ...tagsOf(data) };
      if (actionBody.meta) {
        const next = meta(actionBody.meta, details);
        if (JSON.stringify(next) !== JSON.stringify(details)) { details = next; different = true; }
      }
      if (different) store(row, { ...details, chapters }, user);
      return { ...changesSince(id, since), rejected };
    }
    if (method === 'GET' && action === 'changes') {
      if (!discoverableByLink && !canComment) fail(404, 'Collection not available.');
      const since = Number(url.searchParams.get('since') ?? '0');
      if (!Number.isInteger(since) || since < 0) fail(400, 'Invalid revision.');
      if (since === row.revision && url.searchParams.get('wait')) {
        const waiting = watchers.get(id) ?? new Set();
        if (waiting.size >= 500) fail(503, 'Too many people are following this collection.');
        watchers.set(id, waiting);
        await new Promise((resolve) => {
          const go = () => { clearTimeout(timer); waiting.delete(go); if (!waiting.size) watchers.delete(id); resolve(); };
          const timer = setTimeout(go, liveWait);
          timer.unref?.();
          waiting.add(go);
        });
        const now = get.get(id);
        const open = now && (now.visibility === 'public' || now.visibility === 'unlisted' || (user && (now.owner === user.id || member.get(id, user.id))));
        if (!open) fail(404, 'Collection not available.');
        if (now.revision === since) return { revision: since };
      }
      return changesSince(id, since);
    }
    if (method === 'POST' && action === 'settings') {
      requireOwner(row, user);
      const { visibility = row.visibility, allowCopy = Boolean(row.allow_copy), live = Boolean(row.live), opening = row.opening } = actionBody ?? {};
      if (!visibilityOptions.includes(visibility)) fail(400, 'Choose a visibility.');
      if (typeof allowCopy !== 'boolean' || typeof live !== 'boolean') fail(400, 'Choose valid settings.');
      db.prepare('UPDATE shared_collections SET visibility=?,allow_copy=?,live=?,opening=? WHERE id=?')
        .run(visibility, Number(allowCopy), Number(live), trim(opening, 120), id);
      wake(id); changed(id);
      return { collection: summary(get.get(id)) };
    }
    if (method === 'POST' && action === 'revoke') {
      requireOwner(row, user);
      const { memberId } = actionBody ?? {};
      if (typeof memberId !== 'string') fail(400, 'Select an invitee.');
      db.prepare('DELETE FROM collection_members WHERE collection_id=? AND user_id=?').run(id, memberId);
      wake(id); changed(id);
      return { ok: true };
    }
    if (method === 'POST' && action === 'unshare') {
      requireOwner(row, user);
      db.prepare('DELETE FROM shared_collections WHERE id=? AND owner=?').run(id, user.id);
      closeRoom(id); changed(id);
      return { ok: true };
    }

    if (!discoverableByLink && !canComment) fail(404, 'Collection not available.');
    if (method === 'GET' && !action) {
      const saved = Boolean(user && db.prepare('SELECT 1 FROM collection_saves WHERE collection_id=? AND user_id=?').get(id, user.id));
      const localId = owner ? db.prepare('SELECT local_id FROM shared_collections WHERE id=?').get(id).local_id : undefined;
      return { collection: summary(row), snapshot: payloadOf(id), owner, canComment, canEdit: canComment, saved, ...(owner ? { localId } : {}) };
    }
    if (method === 'POST' && action === 'save') {
      requireUser(user);
      if (!discoverableByLink) fail(403, 'Only public or unlisted links can be saved.');
      const { saved } = actionBody ?? {};
      if (typeof saved !== 'boolean') fail(400, 'Choose whether to save this collection.');
      if (saved) db.prepare('INSERT OR IGNORE INTO collection_saves VALUES(?,?)').run(id, user.id);
      else db.prepare('DELETE FROM collection_saves WHERE collection_id=? AND user_id=?').run(id, user.id);
      return { saved, favourites: get.get(id).favourites };
    }
    if (action === 'live') {
      if (!row.live) return { live: false };
      if (method === 'POST') {
        if (!canComment) fail(403, 'Only the owner and collaborators can move the board.');
        const state = liveState(actionBody);
        if (state.entry >= row.entries) fail(400, 'Invalid position.');
        const here = room(id);
        here.seq += 1;
        here.state = state;
        here.by = trim(actionBody.by, 64);
        wake(id);
        return { seq: here.seq };
      }
      if (method === 'GET') {
        const since = Number(url.searchParams.get('since') ?? '0');
        const here = room(id);
        if (here.seq === since) {
          if (here.waiters.size >= 500) fail(503, 'Too many people are following this collection.');
          await new Promise((resolve) => {
            const go = () => { clearTimeout(timer); here.waiters.delete(go); resolve(); };
            const timer = setTimeout(go, liveWait);
            timer.unref?.();
            here.waiters.add(go);
          });
          const now = get.get(id);
          const open = now && (now.visibility === 'public' || now.visibility === 'unlisted' || (user && (now.owner === user.id ||
            member.get(id, user.id))));
          if (!open) fail(404, 'Collection not available.');
          if (!now.live) return { live: false };
        }
        if (!here.waiters.size && !here.state) rooms.delete(id);
        return { live: true, revision: row.revision, seq: here.seq, state: here.state, by: here.by };
      }
    }
    if (action === 'feedback') {
      if (!canComment) fail(403, 'Only the owner and collaborators can access feedback.');
      if (method === 'GET') {
        const entry = Number(url.searchParams.get('entry') ?? '-1');
        const path = url.searchParams.get('path') ?? '';
        return { feedback: db.prepare(`
          SELECT f.id, f.kind, f.body, f.created_at AS createdAt, u.name AS author,
                 f.entry, f.move_path AS path, (f.author=? OR ?=1) AS canRemove
          FROM collection_feedback f JOIN users u ON f.author=u.id
          WHERE f.collection_id=? AND (?=-1 OR (f.entry=? AND f.move_path=?))
          ORDER BY f.created_at DESC LIMIT 100
        `).all(user.id, Number(owner), id, entry, entry, path) };
      }
      if (method === 'POST') {
        const body = actionBody;
        if (!Number.isInteger(body.entry) || body.entry < 0 || body.entry >= row.entries ||
            typeof body.path !== 'string' || !/^(?:\d{1,5}(?:\.\d{1,5})*)?$/.test(body.path) || body.path.length > 2048) {
          fail(400, 'Select a valid move or starting position.');
        }
        const message = trim(body.message, 2000);
        if (!message || !['comment', 'suggestion'].includes(body.kind)) fail(400, 'Enter a comment or suggestion.');
        const count = db.prepare('SELECT count(*) AS total FROM collection_feedback WHERE collection_id=? AND author=? AND created_at>?')
          .get(id, user.id, Date.now() - 60000).total;
        if (count >= 10) fail(429, 'Wait a moment before posting again.');
        db.prepare(`INSERT INTO collection_feedback (collection_id,author,revision,entry,move_path,kind,body,created_at)
                    VALUES (?,?,?,?,?,?,?,?)`).run(id, user.id, row.revision, body.entry, body.path, body.kind, message, Date.now());
        return { ok: true };
      }
    }
    if (method === 'POST' && action === 'remove-feedback') {
      if (!canComment) fail(403, 'Only collaborators can remove feedback.');
      const { feedbackId } = actionBody ?? {};
      if (!Number.isSafeInteger(feedbackId)) fail(400, 'Select a feedback item.');
      db.prepare('DELETE FROM collection_feedback WHERE collection_id=? AND id=? AND (author=? OR ?=1)')
        .run(id, feedbackId, user.id, Number(owner));
      return { ok: true };
    }
    fail(404, 'Not found.');
  };
}
