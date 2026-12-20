import assert from 'node:assert/strict';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import reviewedLevels from '../../wechat-minigame/assets/reviewed-levels.js';
import { createServer } from '../server.mjs';
import { cloudMaps } from '../cloud/maps.mjs';
import { validatePackage } from '../validation.mjs';
import { PNG } from 'pngjs';

async function bundledFixture(id) {
  const level = { ...reviewedLevels.find(map => map.id === id) };
  const files = Object.fromEntries(await Promise.all(['artwork', 'thumb', 'icons'].map(async key => {
    const file = level[key];
    const name = path.basename(file);
    level[key] = name;
    const bytes = await readFile(path.resolve(import.meta.dirname, '../../wechat-minigame', file));
    return [name, bytes.toString('base64')];
  })));
  return { level, files };
}

const fixture = await bundledFixture('intro-01');
const { level, files } = fixture;

test('cloud library reads only summary fields across pages and preserves map status', async () => {
  const projection = { 'draft.level.id': 1, 'draft.level.title': 1, 'draft.level.difficulty': 1,
    'draft.level.plannedCount': 1, 'draft.level.orientation': 1, 'draft.revision': 1, 'published.revision': 1, deletedAt: 1 };
  const revision = 'draft-revision';
  const { id, title, difficulty, plannedCount, orientation } = level;
  const draft = { level: { id, title, difficulty, plannedCount, orientation }, revision };
  const rows = Array.from({ length: 101 }, (_, index) => ({ draft: {
    ...draft, level: { ...draft.level, id: `map-${index}` },
  }, published: index === 0 ? { revision } : index === 1 ? { revision: 'previous-revision' } : {} }));
  rows[3].deletedAt = '2026-11-25T00:00:00.000Z';
  const offsets = [];
  const db = { collection: () => ({ aggregate: () => ({
    sort(order) {
      assert.deepEqual(order, { _id: 1 });
      return this;
    },
    skip(offset) {
      offsets.push(offset);
      return this;
    },
    limit(size) {
      assert.equal(size, 100);
      return this;
    },
    project(fields) {
      assert.deepEqual(fields, projection);
      return this;
    },
    async end() {
      const offset = offsets.at(-1);
      return { list: rows.slice(offset, offset + 100) };
    },
  }) }) };
  const store = cloudMaps({}, db, '/picture-admin', 'test-key');
  const maps = await store.summaries();
  assert.deepEqual(offsets, [0, 100]);
  assert.equal(maps.length, 100);
  assert.equal((await store.summaries({ includeDeleted: true })).length, 101);
  assert.deepEqual(maps.slice(0, 3).map(map => map.status), ['published', 'updated', 'draft']);
  assert.deepEqual(maps.at(-1), { id: 'map-100', title, difficulty, plannedCount, orientation,
    status: 'draft', thumb: '/picture-admin/api/admin/assets/map-100/draft-revision/thumb.jpg' });
});

test('deleting a published map checks its release and preserves history after restart', async t => {
  const app = await withStore(t);
  const draft = await (await app.post('/api/admin/import', fixture)).json();
  const route = '/api/admin/maps/' + level.id;
  const { revision } = draft.draft;
  assert.equal((await app.post(route + '/publish', { revision })).status, 200);
  assert.equal((await app.post(route + '/remove', { revision })).status, 422);
  assert.equal((await app.post(route + '/remove', { revision, publishedRevision: null })).status, 409);
  assert.equal((await app.get(route)).status, 200);
  assert.equal((await app.post(route + '/remove', { revision, publishedRevision: revision }, 'https://foreign.example')).status, 403);
  assert.deepEqual(await (await app.post(route + '/remove', { revision, publishedRevision: revision })).json(), { ok: true });
  assert.equal((await app.post(route + '/publish', { revision })).status, 404);
  await stop(app.server);
  const restarted = await start(app.directory);
  try {
    assert.deepEqual((await (await restarted.get('/api/admin/maps')).json()).maps, []);
    assert.deepEqual((await (await restarted.get('/api/public/maps')).json()).maps, []);
    assert.equal((await restarted.get(route)).status, 404);
    assert.equal((await restarted.get(draft.draft.artwork)).status, 404);
    const { maps: stats } = await (await restarted.get('/api/admin/map-stats')).json();
    assert.ok(stats.some(map => map.id === level.id && map.source === 'managed'));
    const restored = await (await restarted.post('/api/admin/import', fixture)).json();
    assert.equal(restored.status, 'draft');
    assert.equal(restored.draft.revision, revision);
    assert.equal((await restarted.get(draft.draft.artwork)).status, 200);
    assert.deepEqual((await (await restarted.get('/api/public/maps')).json()).maps, []);
  } finally {
    await stop(restarted.server);
  }
});

test('cloud bulk removal reads and uploads one atlas, keeps other files and only writes the draft', async () => {
  const validated = validatePackage(fixture);
  const original = { level: validated.level, revision: 'a'.repeat(64),
    ids: { 'icons.png': 'original-icons', 'player.jpg': 'original-player', 'thumb.jpg': 'original-thumb' } };
  let row = { id: level.id, draft: original, published: original, releases: [original.revision] };
  const db = {
    collection() {
      return { doc: () => ({ get: async () => ({ data: row }), set: async value => { row = value; } }) };
    },
    runTransaction: work => work(db),
  };
  const calls = [];
  const app = {
    downloadFile: async ({ fileID }) => {
      calls.push(['download', fileID]);
      return { fileContent: validated.files['icons.png'].bytes };
    },
    uploadFile: async ({ cloudPath, fileContent }) => {
      calls.push(['upload', cloudPath]);
      const { width, height } = PNG.sync.read(fileContent);
      assert.deepEqual([width, height], [6 * 96, 96]);
      return { fileID: 'updated-icons' };
    },
  };
  const store = cloudMaps(app, db, '', 'test-key');
  const removed = [level.targets[2].id, level.targets[4].id];
  const result = await store.removeTargets(level.id, original.revision, removed);
  assert.equal(result.plannedCount, 6);
  assert.deepEqual(result.draft.targets.map(target => target.id),
    level.targets.filter(target => !removed.includes(target.id)).map(target => target.id));
  assert.equal(result.publishedRevision, original.revision);
  assert.deepEqual(row.draft.ids, { ...original.ids, 'icons.png': 'updated-icons' });
  assert.deepEqual(calls.map(([action]) => action), ['download', 'upload']);
  await assert.rejects(store.removeTargets(level.id, original.revision, [level.targets[3].id]), { status: 409 });
  assert.equal(calls.length, 2);
  await assert.rejects(store.removeMap(level.id, result.draft.revision, null), { status: 409 });
  await store.removeMap(level.id, result.draft.revision, original.revision);
  assert.ok(row.deletedAt);
  assert.equal(row.published, null);
  assert.equal(row.draft.ids['icons.png'], 'updated-icons');
  await assert.rejects(store.detail(level.id), { status: 404 });
  await assert.rejects(store.gameDefinition(level.id, original.revision), { status: 404 });
  assert.equal(calls.length, 2);
});

async function start(directory) {
  const server = await createServer({ dataDirectory: directory });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  return {
    server, get: route => fetch(url + route),
    post: (route, payload, origin = url) => fetch(url + route, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify(payload),
    }),
  };
}

async function withStore(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'picture-admin-test-'));
  const app = await start(directory);
  t.after(async () => {
    await stop(app.server);
    await rm(directory, { recursive: true, force: true });
  });
  return { ...app, directory };
}

async function stop(server) {
  if (server.listening) await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
}

test('import, publication, draft isolation, stale revision, persistence and withdrawal', async t => {
  const app = await withStore(t);
  const publicMaps = '/api/public/maps';
  const adminMaps = '/api/admin/maps/' + level.id;
  const created = await app.post('/api/admin/import', fixture);
  assert.equal(created.status, 200);
  const draft = await created.json();
  assert.equal(draft.status, 'draft');
  assert.equal(draft.draft.targets.length, 8);
  assert.equal((await app.get(draft.draft.artwork)).status, 200);
  const unpublishedAsset = draft.draft.artwork.replace('/admin/', '/public/');
  assert.equal((await app.get(unpublishedAsset)).status, 404);
  assert.deepEqual((await (await app.get(publicMaps)).json()).maps, []);

  const publish = await app.post(adminMaps + '/publish', { revision: draft.draft.revision });
  assert.equal(publish.status, 200);
  const [released] = (await (await app.get(publicMaps)).json()).maps;
  assert.equal(released.title, level.title);
  const publicAsset = await app.get(released.artwork);
  assert.equal(publicAsset.headers.get('content-type'), 'image/jpeg');
  assert.equal(Buffer.from(await publicAsset.arrayBuffer()).toString('base64'), files['player.jpg']);
  assert.equal((await app.get(released.icons)).status, 200);
  assert.equal((await app.get(released.artwork.replace('player.jpg', 'answer.png'))).status, 404);

  const second = await app.post('/api/admin/import', { ...fixture, level: { ...level, title: '雨后小站新版' } });
  const update = await second.json();
  assert.equal(update.status, 'updated');
  assert.notEqual(update.draft.revision, draft.draft.revision);
  assert.equal((await app.post(adminMaps + '/publish', { revision: draft.draft.revision })).status, 409);
  assert.equal((await (await app.get(publicMaps)).json()).maps[0].title, level.title);
  assert.equal((await app.post(adminMaps + '/publish', { revision: update.draft.revision })).status, 200);
  assert.equal((await app.get(released.artwork)).status, 200);

  await stop(app.server);
  const restarted = await start(app.directory);
  try {
  const [persisted] = (await (await restarted.get(publicMaps)).json()).maps;
  assert.equal(persisted.title, '雨后小站新版');
  assert.equal((await restarted.post(adminMaps + '/withdraw', { revision: update.draft.revision })).status, 200);
  assert.deepEqual((await (await restarted.get(publicMaps)).json()).maps, []);
  assert.equal((await restarted.get(released.artwork)).status, 404);
  assert.equal((await restarted.get(update.draft.artwork)).status, 200);
  } finally { await stop(restarted.server); }
});

test('players and map stats use real recorded starts, deduplicate retries and retain ranking changes', async t => {
  const app = await withStore(t);
  const alice = randomUUID();
  const bob = randomUUID();
  const runs = [alice, alice, bob, bob].map(player => ({ player, run: randomUUID(), map: 'old_shop', difficulty: 60 }));
  runs[3] = { ...runs[3], map: 'level_0001', difficulty: 8 };
  const events = '/api/game/events';
  const data = async (service, route) => (await service.get('/api/admin/' + route)).json();
  assert.equal((await app.post(events, { ...runs[0], event: 'complete', elapsedMs: 12500 })).status, 409);
  assert.equal((await app.post(events, { ...runs[0], map: 'fake', event: 'start' })).status, 422);
  assert.equal((await app.post(events, { ...runs[0], difficulty: 20, event: 'start' })).status, 422);
  assert.equal((await app.post(events, { ...runs[0], event: 'start' }, 'https://bad.example')).status, 403);
  for (const record of runs) assert.equal((await app.post(events, { ...record, event: 'start' })).status, 200);
  assert.equal((await app.post(events, { ...runs[0], player: bob, event: 'complete', elapsedMs: 12500 })).status, 409);
  for (const [run, ms] of [[runs[0], 12500], [runs[0], 12500], [runs[1], 10000], [runs[3], 20000]]) {
    assert.equal((await app.post(events, { ...run, event: 'complete', elapsedMs: ms })).status, 200);
  }
  const { maps } = await data(app, 'map-stats');
  const records = maps.filter(map => map.id === 'old_shop');
  assert.equal(records.length, 1);
  const [expert] = records;
  assert.equal(expert.difficulty, 60);
  assert.deepEqual([expert.players, expert.clearedPlayers, expert.attempts, expert.clears, expert.avgMs, expert.bestMs],
    [2, 1, 3, 2, 10000, 10000]);
  assert.equal(maps.find(map => map.id === 'level_0001' && map.difficulty === 8).clearedPlayers, 1);
  assert.equal((await data(app, 'players')).total, 2);
  assert.equal((await data(app, 'leaderboard?map=old_shop')).rows[0].bestMs, 10000);
  assert.equal((await app.get('/api/admin/leaderboard?map=old_shop&difficulty=8')).status, 422);
  assert.equal((await app.post('/api/admin/players/' + alice, { alias: '内测备注', hidden: true })).status, 200);
  await stop(app.server);
  const restarted = await start(app.directory);
  try {
    assert.equal((await data(restarted, 'players?q=' + encodeURIComponent('内测备注'))).players[0].id, alice);
    assert.deepEqual((await data(restarted, 'leaderboard?map=old_shop')).rows, []);
    assert.deepEqual((await data(restarted, 'leaderboard')).rows.map(row => row.id), [bob]);
  } finally { await stop(restarted.server); }
});

test('rejects invalid difficulty, bad coordinates, false image types and foreign writes', async t => {
  const app = await withStore(t);
  const changed = { ...fixture, level: { ...level, difficulty: '未知' } };
  assert.equal((await app.post('/api/admin/import', changed)).status, 422);
  changed.level = structuredClone(level);
  changed.level.targets[0].hint = [0, 0];
  assert.equal((await app.post('/api/admin/import', changed)).status, 422);
  changed.level = level;
  changed.files = { ...files, 'player.jpg': Buffer.from('not a jpg').toString('base64') };
  assert.equal((await app.post('/api/admin/import', changed)).status, 422);
  assert.equal((await app.post('/api/admin/import', fixture, 'http://foreign.example')).status, 403);
  assert.deepEqual((await (await app.get('/api/admin/maps')).json()).maps, []);
});

test('removing a target creates a smaller draft in the same tier and leaves the published revision intact', async t => {
  const app = await withStore(t);
  const { level, files } = await bundledFixture('easy-01');
  const imported = await app.post('/api/admin/import', { level, files });
  assert.equal(imported.status, 200);
  const { draft } = await imported.json();
  assert.equal((await app.post('/api/admin/maps/' + level.id + '/publish', { revision: draft.revision })).status, 200);
  const { maps } = await (await app.get('/api/admin/map-stats')).json();
  assert.deepEqual(maps.filter(row => row.id === level.id).map(row => [row.difficulty, row.source]), [[20, 'managed']]);
  const round = { event: 'start', player: randomUUID(), run: randomUUID(), map: level.id };
  assert.equal((await app.post('/api/game/events', { ...round, difficulty: 8 })).status, 422);
  assert.equal((await app.post('/api/game/events', { ...round, difficulty: 20 })).status, 200);
  assert.equal((await app.post('/api/admin/import', { ...fixture, level: { ...fixture.level, id: level.id } })).status, 409);
  const route = '/api/admin/maps/' + level.id;
  const bulk = route + '/targets/remove';
  const ids = draft.targets.map(target => target.id);
  assert.equal((await app.post(bulk, { revision: draft.revision, targetIds: ids })).status, 422);
  assert.equal((await app.post(bulk, { revision: draft.revision, targetIds: [ids[0], ids[0]] })).status, 422);
  assert.equal((await app.post(bulk, { revision: draft.revision, targetIds: [ids[0], 'does-not-exist'] })).status, 404);
  assert.equal((await (await app.get(route)).json()).draft.revision, draft.revision);
  const remove = route + '/targets/' + level.targets.at(-1).id + '/remove';
  const edit = { revision: draft.revision };
  assert.equal((await app.post(remove, edit, 'http://foreign.example')).status, 403);
  assert.equal((await app.post(route + '/targets/does-not-exist/remove', edit)).status, 404);
  const changed = await app.post(remove, edit);
  assert.equal(changed.status, 200);
  const update = await changed.json();
  assert.equal(update.status, 'updated');
  assert.equal(update.difficulty, '简单');
  assert.equal(update.plannedCount, 19);
  assert.deepEqual(update.draft.targets, draft.targets.slice(0, -1));
  assert.equal((await app.post(remove, edit)).status, 409);
  assert.equal((await (await app.get('/api/public/maps')).json()).maps[0].plannedCount, 20);
  assert.equal((await app.post(route + '/publish', { revision: update.draft.revision })).status, 200);
  assert.equal((await (await app.get('/api/public/maps')).json()).maps[0].plannedCount, 19);
  assert.equal((await app.post('/api/game/events', { ...round, run: randomUUID(), difficulty: 20 })).status, 200);
  const editedImport = await app.post('/api/admin/import', { level: { ...level, targets: level.targets.slice(0, -1) }, files });
  assert.equal(editedImport.status, 200);
  assert.equal((await editedImport.json()).plannedCount, 19);
});
