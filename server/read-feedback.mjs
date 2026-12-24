import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const path = process.env.PREPCOVE_DB_PATH || fileURLToPath(new URL('../data/prepcove.sqlite', import.meta.url));
const db = new DatabaseSync(path, { readOnly: true });
const arg = process.argv[2] || '';
const when = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
try {
  if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name='site_feedback'").get()) {
    console.log('No feedback yet.');
  } else if (/^[0-9a-f]{12}$/.test(arg)) {
    const row = db.prepare('SELECT f.*, u.handle FROM site_feedback f LEFT JOIN users u ON u.id=f.user_id WHERE f.id=?').get(arg);
    if (!row) { console.log('No feedback with that reference.'); process.exit(1); }
    console.log(`${when(row.created_at)} UTC  ${row.kind}  ${row.handle ? '@' + row.handle : 'signed out'}  ${row.email || 'no reply email'}`);
    console.log(`Page: ${row.page || 'unknown'}\nBrowser: ${row.agent || 'unknown'}\n\n${row.message}\n`);
    const files = db.prepare('SELECT name, bytes, data FROM site_feedback_files WHERE feedback_id=? ORDER BY position').all(arg);
    if (files.length) {
      const folder = join('/tmp/prepcove-feedback', arg);
      mkdirSync(folder, { recursive: true });
      for (const file of files) writeFileSync(join(folder, file.name), file.data);
      console.log(`${files.length} attachment${files.length === 1 ? '' : 's'} saved to ${folder}`);
    }
  } else {
    const limit = Math.min(Number(arg) || 20, 500);
    const rows = db.prepare(`SELECT f.id, f.created_at, f.kind, f.email, f.message, u.handle,
      (SELECT count(*) FROM site_feedback_files WHERE feedback_id=f.id) AS files
      FROM site_feedback f LEFT JOIN users u ON u.id=f.user_id ORDER BY f.created_at DESC LIMIT ?`).all(limit);
    console.table(rows.map((row) => ({
      Reference: row.id, Sent: when(row.created_at), Kind: row.kind, From: row.handle ? '@' + row.handle : 'signed out',
      Files: row.files, Message: row.message.replace(/\s+/g, ' ').slice(0, 70),
    })));
    console.log('Times are UTC. Add a reference to read one in full and save its files.');
  }
} finally { db.close(); }
