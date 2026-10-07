import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const path = process.env.PREPCOVE_DB_PATH || fileURLToPath(new URL('../data/prepcove.sqlite', import.meta.url));
const db = new DatabaseSync(path, { readOnly: true });
try {
  const rows = db.prepare('SELECT id, created_at, email, report FROM support_reports ORDER BY created_at DESC LIMIT 100').all();
  process.stdout.write(JSON.stringify(rows.map((row) => ({
    id: row.id, createdAt: new Date(row.created_at).toISOString(), replyEmail: row.email || null, ...JSON.parse(row.report),
  })), null, 2) + '\n');
} finally { db.close(); }
