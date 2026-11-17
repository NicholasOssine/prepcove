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
