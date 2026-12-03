import assert from 'node:assert/strict';
import { test } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import { createSharingRoutes } from './sharing.mjs';
import { migrateUsers } from './people.mjs';

test('sharing preserves access, attribution, revision and feedback boundaries', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY, name TEXT, email TEXT);
    INSERT INTO users VALUES
      ('owner','Owner','owner@example.test'),
      ('invitee','Invitee','invitee@example.test'),
      ('other','Other','other@example.test');
  `);
  migrateUsers(db);
  try {
    const route = createSharingRoutes(db);
    const owner = { id: 'owner' }, invitee = { id: 'invitee' }, other = { id: 'other' };
    const get = (path, user) => route('GET', new URL('/api/collections/' + path, 'http://localhost'), user);
    const post = (path, user, body) => route('POST', new URL('/api/collections/' + path, 'http://localhost'), user, async () => body);
    const snapshot = {
      name: 'My Najdorf', groups: ['Main lines'], coverColour: 3,
      chapters: [{ title: 'Test', group: 'Main lines', pgn: '[Event "Test"]\n\n1. e4 c5 *' }],
    };
    const settings = { localId: 'local', visibility: 'private', side: 'black', purpose: 'coaching', opening: 'Sicilian', snapshot };
    await assert.rejects(post('publish', undefined, settings), { status: 401 });
    const { collection } = await post('publish', owner, settings);
    const { id } = collection;
    assert.equal(collection.revision, 1);
    await assert.rejects(post(id + '/settings', other, { visibility: 'public' }), { status: 403 });
    await assert.rejects(post(id + '/settings', owner, { visibility: 'everyone' }), { status: 400 });
    assert.equal((await get(id, owner)).snapshot.chapters[0].pgn, snapshot.chapters[0].pgn);
    await assert.rejects(get(id, other), { status: 404 });
    assert.deepEqual((await get('discover')).collections, []);
    await assert.rejects(post(id + '/add-member', invitee, { who: 'invitee@example.test' }), { status: 403 });
    await assert.rejects(post(id + '/add-member', owner, { who: 'nobody@example.test' }), { status: 404 });
    await assert.rejects(post(id + '/add-member', owner, { who: 'owner@example.test' }), { status: 400 });
    assert.deepEqual((await post(id + '/add-member', owner, { who: 'INVITEE@example.test' })).members.map((m) => m.handle), ['Invitee']);
    assert.equal((await get(id, invitee)).canComment, true);
    assert.equal((await get(id, invitee)).canEdit, true);
    assert.equal((await get('mine', invitee)).collections[0].id, id);
    await assert.rejects(post('publish', owner, { ...settings, visibility: 'invited', revision: 1 }), { status: 400 });
    const feedback = { entry: 0, path: '0.0', kind: 'suggestion', message: 'Try this line', revision: 1 };
    await post(id + '/feedback', invitee, feedback);
    assert.equal((await get(id + '/feedback?entry=0&path=0.0', owner)).feedback[0].body, 'Try this line');
    const { collection: madePublic } = await post(id + '/settings', owner, { visibility: 'public' });
    assert.equal(madePublic.revision, 1);
    assert.equal((await get(id)).collection.visibility, 'public');
    await post(id + '/settings', owner, { visibility: 'private' });
    await assert.rejects(get(id), { status: 404 });
    await assert.rejects(get(id, other), { status: 404 });
    assert.equal((await get(id, invitee)).canEdit, true);
    assert.equal((await get('mine', invitee)).collections[0].id, id);
    assert.equal((await get(id + '/feedback', owner)).feedback.length, 1);
    assert.equal((await get(id + '/feedback?entry=0&path=0', owner)).feedback.length, 0);
    const changed = { ...snapshot, name: 'Our Najdorf' };
    await assert.rejects(post(id + '/update', invitee, { snapshot: changed, revision: 0 }), { status: 409 });
    await assert.rejects(post(id + '/update', other, { snapshot: changed, revision: 1 }), { status: 404 });
    const { collection: edited } = await post(id + '/update', invitee, { snapshot: changed, revision: 1 });
    assert.equal(edited.revision, 2);
    assert.equal(edited.title, 'Our Najdorf');
    assert.equal(edited.editor, 'Invitee');
    await assert.rejects(post('publish', owner, { ...settings, revision: 1 }), { status: 409 });
    await post(id + '/revoke', owner, { memberId: invitee.id });
    await assert.rejects(get(id, invitee), { status: 404 });

    await post('publish', owner, { ...settings, visibility: 'public', allowCopy: true, revision: 2 });
    assert.equal((await get(id)).collection.author, 'Owner');
    assert.equal((await get(id)).collection.allowCopy, true);
    assert.equal((await get('discover?q=sicil&side=black&purpose=coaching')).collections[0].id, id);
    assert.deepEqual((await get('discover?side=white')).collections, []);
    assert.equal((await get(id + '/feedback', owner)).feedback.length, 1);
    await assert.rejects(get(id + '/feedback', other), { status: 403 });
    await post(id + '/save', other, { saved: true });
    assert.equal((await get(id, other)).saved, true);
    assert.equal((await get('mine', other)).collections.length, 1);
    await post('publish', owner, { ...settings, visibility: 'unlisted', revision: 3 });
    assert.equal((await get(id)).collection.visibility, 'unlisted');
    assert.deepEqual((await get('discover')).collections, []);
    await post('publish', owner, { ...settings, revision: 4 });
    assert.deepEqual((await get('mine', other)).collections, []);
    await assert.rejects(post('publish', owner, { ...settings, revision: 4 }), { status: 409 });
    await post(id + '/unshare', owner, {});
    await assert.rejects(get(id, owner), { status: 404 });
  } finally {
    db.close();
  }
});

test('live position reaches followers, and only collaborators may move the board', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY, name TEXT, email TEXT);
    INSERT INTO users VALUES ('owner','Owner','o@example.test'), ('guest','Guest','g@example.test');
  `);
  migrateUsers(db);
  try {
    const route = createSharingRoutes(db, { liveWait: 40 });
    const owner = { id: 'owner' }, guest = { id: 'guest' };
    const get = (path, user) => route('GET', new URL('/api/collections/' + path, 'http://localhost'), user);
    const post = (path, user, body) => route('POST', new URL('/api/collections/' + path, 'http://localhost'), user, async () => body);
    const snapshot = { name: 'Live', side: 'black', chapters: [{ title: 'One', side: 'white', pgn: '[Event "One"]\n\n1. e4 *' }, { title: 'Two', side: 'up', pgn: '[Event "Two"]\n\n1. d4 *' }] };
    const base = { localId: 'local', visibility: 'unlisted', side: 'both', snapshot };
    const { collection: { id } } = await post('publish', owner, base);
    const stored = (await get(id)).snapshot;
    assert.equal(stored.side, 'black');
    assert.deepEqual(stored.chapters.map((chapter) => chapter.side), ['white', undefined]);

    const state = { revision: 1, entry: 1, moves: ['d2d4', 'd7d5'], shapes: [{ orig: 'c2', dest: 'c4', brush: 'green' }], by: 'tab-a' };
    assert.deepEqual(await get(id + '/live?since=0'), { live: false });
    const { collection } = await post(id + '/settings', owner, { live: true });
    assert.equal(collection.live, true);
    assert.equal(collection.visibility, 'unlisted');

    assert.equal((await get(id + '/live?since=-1')).seq, 0);
    const following = get(id + '/live?since=0');
    await post(id + '/live', owner, state);
    const seen = await following;
    assert.deepEqual(seen.state.moves, ['d2d4', 'd7d5']);
    assert.equal(seen.by, 'tab-a');
    assert.equal((await get(id + '/live?since=0')).seq, 1);
    assert.equal((await get(id + '/live?since=1')).seq, 1);

    await assert.rejects(post(id + '/live', guest, state), { status: 403 });
    await assert.rejects(post(id + '/live', undefined, state), { status: 403 });
    await assert.rejects(post(id + '/live', owner, { ...state, moves: ['<script>'] }), { status: 400 });
    await assert.rejects(post(id + '/live', owner, { ...state, entry: 2 }), { status: 400 });

    const cut = get(id + '/live?since=1');
    await post(id + '/settings', owner, { visibility: 'private' });
    await assert.rejects(cut, { status: 404 });
    await post(id + '/settings', owner, { visibility: 'unlisted' });
    await post('publish', owner, { ...base, live: true, revision: 1 });
    assert.deepEqual((await get(id + '/live?since=0')).state.moves, ['d2d4', 'd7d5']);
  } finally { db.close(); }
});

test('live editing merges entries by id and tells everyone watching', async () => {
  const db = new DatabaseSync(':memory:');
  db.exec(`
    PRAGMA foreign_keys=ON;
    CREATE TABLE users(id TEXT PRIMARY KEY, name TEXT, email TEXT);
    INSERT INTO users VALUES ('coach','Coach','c@example.test'), ('student','Student','s@example.test'), ('other','Other','x@example.test');
  `);
  migrateUsers(db);
  try {
    const route = createSharingRoutes(db, { liveWait: 200 });
    const coach = { id: 'coach' }, student = { id: 'student' }, other = { id: 'other' };
    const get = (path, user) => route('GET', new URL('/api/collections/' + path, 'http://localhost'), user);
    const post = (path, user, body) => route('POST', new URL('/api/collections/' + path, 'http://localhost'), user, async () => body);
    const entry = (uid, moves) => ({ uid, title: uid, subtitle: '', group: '', pgn: `[Event "${uid}"]\n\n${moves} *` });
    const snapshot = { name: 'Najdorf', chapters: [entry('aaaaaaaa', '1. e4'), entry('bbbbbbbb', '1. d4'), entry('cccccccc', '1. c4')] };
    const { collection: { id } } = await post('publish', coach, { localId: 'l', visibility: 'private', side: 'black', snapshot });
    await post(id + '/add-member', coach, { who: 's@example.test' });
    const order = ['aaaaaaaa', 'bbbbbbbb', 'cccccccc'];

    await assert.rejects(post(id + '/patch', other, { since: 1, order, upsert: [] }), { status: 404 });
    await assert.rejects(post(id + '/patch', student, { since: 1, order: ['<x>'], upsert: [] }), { status: 400 });
    assert.equal((await post(id + '/patch', student, { since: 1, order, upsert: [] })).revision, 1);

    const waiting = get(id + '/changes?since=1&wait=1', coach);
    const sent = await post(id + '/patch', student, { since: 1, order, upsert: [entry('bbbbbbbb', '1. d4 d5')] });
    assert.equal(sent.revision, 2);
    const heard = await waiting;
    assert.equal(heard.revision, 2);
    assert.deepEqual(heard.chapters.map((chapter) => chapter.uid), ['bbbbbbbb']);
    assert.equal(heard.editor, 'Student');
    assert.deepEqual((await get(id + '/changes?since=2&wait=1', coach)).revision, 2, 'times out with nothing new');

    const both = await post(id + '/patch', coach, {
      since: 1, order: ['aaaaaaaa', 'dddddddd', 'bbbbbbbb', 'cccccccc'], upsert: [entry('aaaaaaaa', '1. e4 c5'), entry('dddddddd', '1. Nf3')],
    });
    assert.equal(both.revision, 3);
    assert.deepEqual(both.order, ['aaaaaaaa', 'dddddddd', 'bbbbbbbb', 'cccccccc']);
    const all = (await get(id, coach)).snapshot.chapters;
    assert.match(all.find((chapter) => chapter.uid === 'bbbbbbbb').pgn, /d5/);
    assert.match(all.find((chapter) => chapter.uid === 'aaaaaaaa').pgn, /c5/);

    const clash = await post(id + '/patch', coach, { since: 1, order: both.order, upsert: [entry('bbbbbbbb', '1. d4 Nf6')] });
    assert.deepEqual(clash.rejected, ['bbbbbbbb']);
    assert.equal(clash.revision, 3);
    assert.match(clash.chapters.find((chapter) => chapter.uid === 'bbbbbbbb').pgn, /d5/);

    const removal = await post(id + '/patch', coach, { since: 1, order: ['aaaaaaaa', 'dddddddd', 'cccccccc'], upsert: [] });
    assert.ok(removal.order.includes('bbbbbbbb'));
    const gone = await post(id + '/patch', student, { since: 3, order: ['aaaaaaaa', 'dddddddd', 'bbbbbbbb'], upsert: [] });
    assert.deepEqual(gone.order, ['aaaaaaaa', 'dddddddd', 'bbbbbbbb']);
    assert.deepEqual((await post(id + '/patch', student, { since: 4, order: [], upsert: [] })).order, []);
    await post(id + '/patch', student, { since: 5, order: gone.order, upsert: ['aaaaaaaa', 'dddddddd', 'bbbbbbbb'].map((uid) => entry(uid, '1. e4')) });

    const renamed = await post(id + '/patch', student, { since: 6, order: gone.order, upsert: [], meta: { name: 'Our Najdorf' } });
    assert.equal(renamed.meta.name, 'Our Najdorf');
    assert.deepEqual(renamed.chapters, []);
    assert.equal((await get(id, coach)).collection.title, 'Our Najdorf');
    await assert.rejects(get(id + '/changes?since=0', other), { status: 404 });
    await post(id + '/settings', coach, { visibility: 'unlisted' });
    assert.equal((await get(id + '/changes?since=0', other)).chapters.length, 3);
    await assert.rejects(post(id + '/patch', other, { since: 7, order: gone.order, upsert: [] }), { status: 403 });

    await assert.rejects(post(id + '/invite-link', student, {}), { status: 403 });
    const { invite } = await post(id + '/invite-link', coach, {});
    assert.equal((await post(id + '/invite-link', coach, {})).invite, invite);
    await assert.rejects(post(id + '/join', other, { invite: 'x'.repeat(invite.length) }), { status: 404 });
    await assert.rejects(post(id + '/join', undefined, { invite }), { status: 401 });
    await post(id + '/join', other, { invite });
    assert.equal((await get(id, other)).canEdit, true);
    const { invite: fresh } = await post(id + '/invite-link', coach, { reset: true });
    assert.notEqual(fresh, invite);
    await post(id + '/revoke', coach, { memberId: 'other' });
    await assert.rejects(post(id + '/join', other, { invite }), { status: 404 });

    await post(id + '/cover', student, { coverColour: 4 });
    assert.equal((await get(id, coach)).collection.coverColour, 4);
    await assert.rejects(post(id + '/cover', coach, { coverColour: 9 }), { status: 400 });
    await assert.rejects(post(id + '/cover', other, { coverColour: 1 }), { status: 403 });

    const { collection: blank } = await post('publish', coach, { localId: 'empty', visibility: 'private', side: 'white', snapshot: { name: 'Empty', chapters: [] } });
    assert.equal(blank.entries, 0);
    await assert.rejects(post(blank.id + '/settings', coach, { visibility: 'public' }), { status: 400 });
    await post(blank.id + '/settings', coach, { visibility: 'public', opening: 'London System' });
    assert.ok(!(await get('discover')).collections.some((collection) => collection.id === blank.id));
  } finally { db.close(); }
});
