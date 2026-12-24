import { readFile } from 'node:fs/promises';
import { drawCard, previewFen } from './preview-image.mjs';

const escape = (text) => String(text).replace(/[&<>"']/g, (character) => `&#${character.charCodeAt(0)};`);
const MARKED = /<!-- page -->[\s\S]*?<!-- \/page -->/;
const CARDS_KEPT = 60;
const LISTED = "s.visibility='public' AND s.entries>0";
const sideText = { white: ' for White', black: ' for Black' };

const FIXED = {
  '/discover': { title: 'Free chess opening repertoires - PrepCove', description: 'Browse opening repertoires shared by other players. Read them on the board and train them with spaced repetition, free.' },
  '/privacy': { title: 'Privacy - PrepCove', description: 'What PrepCove stores, where, and how to remove it.' },
  '/terms': { title: 'Terms - PrepCove', description: 'The terms for using PrepCove.' },
};

function tags({ title, description, url, image, hidden }) {
  const meta = (kind, name, content) => `<meta ${kind}="${name}" content="${escape(content)}">`;
  return ['<!-- page -->',
    `<title>${escape(title)}</title>`,
    meta('name', 'description', description),
    ...(hidden ? [meta('name', 'robots', 'noindex')] : [`<link rel="canonical" href="${escape(url)}">`]),
    meta('property', 'og:site_name', 'PrepCove'),
    meta('property', 'og:type', 'website'),
    meta('property', 'og:title', title.replace(/ - PrepCove$/, '')),
    meta('property', 'og:description', description),
    meta('property', 'og:url', url),
    meta('property', 'og:image', image),
    meta('property', 'og:image:width', '1200'),
    meta('property', 'og:image:height', '630'),
    meta('name', 'twitter:card', 'summary_large_image'),
    '<!-- /page -->'].join('\n  ');
}

const html = (body, status = 200) => ({ status, type: 'text/html; charset=utf-8', cache: 'no-cache', body });

export function createPageRoutes(db, { template }) {
  const shared = db.prepare(`
    SELECT s.id,s.title,s.opening,s.side,s.entries,s.visibility,s.revision,s.cover,u.handle
    FROM shared_collections s JOIN users u ON u.id=s.owner WHERE s.id=? AND s.visibility IN ('public','unlisted')`);
  const payload = db.prepare('SELECT payload FROM shared_collections WHERE id=?');
  const person = db.prepare(`
    SELECT u.name,u.handle,(SELECT count(*) FROM shared_collections s WHERE s.owner=u.id AND ${LISTED}) AS listed
    FROM users u WHERE u.handle=? COLLATE NOCASE`);
  const listed = db.prepare(`
    SELECT s.id,s.updated_at,u.handle FROM shared_collections s JOIN users u ON u.id=s.owner
    WHERE ${LISTED} ORDER BY s.updated_at DESC LIMIT 20000`);
  const entriesOf = (row) => `${row.entries.toLocaleString('en')} ${row.entries === 1 ? 'entry' : 'entries'}${sideText[row.side] ?? ''}`;

  const cards = new Map();
  function card(row) {
    const key = JSON.stringify(row);
    const known = cards.get(key);
    cards.delete(key);
    const made = known ?? Promise.resolve().then(() => drawCard({
      title: row.title, cover: row.cover, black: row.side === 'black',
      fen: previewFen(JSON.parse(payload.get(row.id).payload).chapters),
      lines: [entriesOf(row), `by @${row.handle}`],
    }));
    cards.set(key, made);
    if (!known) made.catch(() => cards.delete(key));
    if (cards.size > CARDS_KEPT) cards.delete(cards.keys().next().value);
    return made;
  }

  async function page(details) {
    const source = await readFile(template, 'utf8');
    if (!MARKED.test(source)) throw new Error('The built page has no place for its title.');
    return html(source.replace(MARKED, () => tags(details)));
  }

  return async function pages(path, origin) {
    const site = origin.replace(/\/$/, '');
    const plainCard = `${site}/og.png`;

    if (path === '/sitemap.xml') {
      const rows = listed.all();
      const entry = (where, time) => `<url><loc>${escape(site + where)}</loc>${time ? `<lastmod>${new Date(time).toISOString()}</lastmod>` : ''}</url>`;
      return {
        status: 200, type: 'application/xml; charset=utf-8', cache: 'public, max-age=3600',
        body: ['<?xml version="1.0" encoding="UTF-8"?>', '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
          entry('/'), ...Object.keys(FIXED).map((where) => entry(where)),
          ...rows.map((row) => entry(`/shared/${row.id}`, row.updated_at)),
          ...[...new Set(rows.map((row) => row.handle))].map((handle) => entry(`/u/${encodeURIComponent(handle)}`)),
          '</urlset>'].join('\n'),
      };
    }

    if (FIXED[path]) return page({ ...FIXED[path], url: site + path, image: plainCard });

    const image = /^\/og\/([\w-]{16,64})\.png$/.exec(path);
    if (image) {
      const row = shared.get(image[1]);
      if (!row) return { status: 404, type: 'text/plain; charset=utf-8', cache: 'no-store', body: 'Not found.' };
      try {
        return { status: 200, type: 'image/png', cache: 'public, max-age=3600', body: await card(row) };
      } catch (error) {
        console.error('Could not draw a link preview:', error.message);
        return { status: 302, location: plainCard, cache: 'no-store', body: '' };
      }
    }

    const collection = /^\/shared\/([^/]+)\/?$/.exec(path);
    if (collection) {
      const row = shared.get(collection[1]);
      if (!row) return page({ title: 'Shared collection - PrepCove', description: 'A chess collection on PrepCove.', url: site + path, image: plainCard, hidden: true });
      return page({
        title: `${row.title} - PrepCove`,
        description: `${row.opening ? `${row.opening}. ` : ''}${entriesOf(row)}, by @${row.handle}. Read it on the board and train it with spaced repetition, free.`,
        url: `${site}/shared/${row.id}`, image: `${site}/og/${row.id}.png?v=${row.revision}`,
        hidden: row.visibility !== 'public' || !row.entries,
      });
    }

    const profile = /^\/u\/([\w-]{3,24})\/?$/.exec(path);
    if (profile) {
      const row = person.get(profile[1]);
      if (!row) return page({ title: 'Profile - PrepCove', description: 'A player on PrepCove.', url: site + path, image: plainCard, hidden: true });
      return page({
        title: `${row.name} - PrepCove`, description: `Chess repertoires shared by ${row.name} (@${row.handle}) on PrepCove.`,
        url: `${site}/u/${encodeURIComponent(row.handle)}`, image: plainCard, hidden: !row.listed,
      });
    }
    return null;
  };
}
