const keyPattern = /^[a-zA-Z0-9_-]{16,64}$/;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };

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

  return async function sharing(method, url, user, read) {
    const [, , , id, action] = url.pathname.split('/');

    if (!keyPattern.test(id || '')) fail(404, 'Collection not available.');

    fail(404, 'Not found.');
  };
}
