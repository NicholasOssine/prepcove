import { randomBytes } from 'node:crypto';

export const FEEDBACK_KINDS = { idea: 'Idea', confusing: 'Something confusing', like: 'Something I like', other: 'Other' };
export const MAX_FILES = 5;
export const MAX_FILE_BYTES = 8 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 20 * 1024 * 1024;
const TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', heic: 'image/heic',
  pdf: 'application/pdf', txt: 'text/plain', pgn: 'application/x-chess-pgn', log: 'text/plain', json: 'application/json', csv: 'text/csv',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
};
export const FEEDBACK_EXTENSIONS = Object.keys(TYPES);
export const FEEDBACK_BODY_LIMIT = Math.ceil(MAX_TOTAL_BYTES * 1.4) + 64_000;

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const escapeHtml = (text) => String(text).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
const size = (bytes) => bytes < 1024 ? `${bytes} B` : bytes < 1_048_576 ? `${(bytes / 1024).toFixed(1)} KB` : `${(bytes / 1_048_576).toFixed(1)} MB`;

export function createFeedback(db, { sendMail, mailConfigured, to = '' }) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS site_feedback (
      id TEXT PRIMARY KEY, created_at INTEGER NOT NULL, user_id TEXT REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL, kind TEXT NOT NULL, message TEXT NOT NULL, page TEXT NOT NULL, agent TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS site_feedback_files (
      feedback_id TEXT NOT NULL REFERENCES site_feedback(id) ON DELETE CASCADE,
      position INTEGER NOT NULL, name TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL, data BLOB NOT NULL,
      PRIMARY KEY (feedback_id, position)
    );
  `);
  const addFeedback = db.prepare('INSERT INTO site_feedback VALUES (?,?,?,?,?,?,?,?)');
  const addFile = db.prepare('INSERT INTO site_feedback_files VALUES (?,?,?,?,?,?)');

  function parse(body) {
    const text = (key, max) => typeof body?.[key] === 'string' ? body[key].trim().slice(0, max) : '';
    const kind = Object.hasOwn(FEEDBACK_KINDS, body?.kind) ? body.kind : 'other';
    const message = text('message', 5000);
    const email = text('email', 254);
    if (!message) throw fail('Write a few words before sending.');
    if (email && !/^\S+@\S+\.\S+$/.test(email)) throw fail('That reply email doesn’t look right. Fix it, or leave it empty.');
    const list = Array.isArray(body?.files) ? body.files : [];
    if (list.length > MAX_FILES) throw fail(`Attach up to ${MAX_FILES} files.`);
    let total = 0;
    const files = list.map((file) => {
      const name = String(file?.name || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(-120) || 'file';
      const extension = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
      if (!TYPES[extension]) throw fail(`${name} can’t be attached. Use pictures, PDFs, PGN or text files, or short videos.`);
      const data = Buffer.from(String(file?.data || ''), 'base64');
      if (!data.length) throw fail(`${name} is empty.`);
      if (data.length > MAX_FILE_BYTES) throw fail(`${name} is over ${size(MAX_FILE_BYTES)}.`);
      total += data.length;
      return { name, type: TYPES[extension], data };
    });
    if (total > MAX_TOTAL_BYTES) throw fail(`Attachments add up to over ${size(MAX_TOTAL_BYTES)}. Leave some out.`);
    return { kind, message, email, page: text('page', 300), files };
  }

  function notify(id, entry, user) {
    if (!to || !mailConfigured()) return;
    const facts = [
      ['Kind', FEEDBACK_KINDS[entry.kind]],
      ['From', user ? `@${user.handle}` : 'Signed out'],
      ['Reply to', entry.email || 'No email given'],
      ['Page', entry.page || 'Unknown'],
      ['Browser', entry.agent || 'Unknown'],
      ['Attachments', entry.files.length ? entry.files.map((file) => `${file.name} (${size(file.data.length)})`).join(', ') : 'None'],
      ['Reference', id],
    ];
    const subject = `PrepCove feedback: ${FEEDBACK_KINDS[entry.kind]}${user ? ` from @${user.handle}` : ''}`;
    void sendMail({
      to, subject,
      replyTo: entry.email || undefined,
      text: `${entry.message}\n\n${facts.map(([label, value]) => `${label}: ${value}`).join('\n')}`,
      html: `<!doctype html><html><body style="margin:0;padding:32px 12px;background:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#111">
<table role="presentation" align="center" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px;padding:28px 32px">
<tr><td colspan="2" style="font-size:13px;font-weight:600;color:#666;padding-bottom:6px">${escapeHtml(FEEDBACK_KINDS[entry.kind])}</td></tr>
<tr><td colspan="2" style="font-size:15px;line-height:1.55;padding-bottom:20px;white-space:pre-wrap">${escapeHtml(entry.message)}</td></tr>
${facts.slice(1).map(([label, value]) => `<tr><td style="padding:5px 16px 5px 0;font-size:13px;color:#666;white-space:nowrap;vertical-align:top">${label}</td><td style="padding:5px 0;font-size:13px;word-break:break-word">${escapeHtml(value)}</td></tr>`).join('\n')}
</table></body></html>`,
      attachments: entry.files.map((file) => ({ filename: file.name, content: file.data.toString('base64') })),
    }).catch((error) => console.error('Feedback email not sent:', error.message));
  }

  return {
    submit(body, { user, agent = '' }) {
      const entry = { ...parse(body), agent: String(agent).slice(0, 300) };
      const id = randomBytes(6).toString('hex');
      db.exec('BEGIN');
      try {
        addFeedback.run(id, Date.now(), user?.id ?? null, entry.email, entry.kind, entry.message, entry.page, entry.agent);
        entry.files.forEach((file, position) => addFile.run(id, position, file.name, file.type, file.data.length, file.data));
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      notify(id, entry, user);
      return id;
    },
  };
}
