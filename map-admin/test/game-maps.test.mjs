import assert from 'node:assert/strict';
import test from 'node:test';
import { gameMapAction } from '../cloud/game-maps.mjs';

test('only the game account can read the live manifest and assets of an authorised published revision', async () => {
  const map = { id: 'intro-27', revision: 'a'.repeat(64), difficulty: '入门', plannedCount: 8 };
  const context = { APPID: 'app', OPENID: 'player' };
  const data = Buffer.alloc(1600000, 42);
  const calls = [];
  const store = {
    publicMaps: async () => [map],
    asset: async (...args) => { calls.push(args); return data; },
  };
  assert.deepEqual(await gameMapAction({ action: 'publishedMaps' }, { APPID: 'app' }, 'app', store), { status: 403 });
  assert.deepEqual(await gameMapAction({ action: 'publishedMaps' }, context, 'app', store), {
    status: 200, schemaVersion: 1, maps: [map],
  });
  const asset = { ...map, action: 'publishedAsset', name: 'player.jpg', offset: 0 };
  await assert.rejects(() => gameMapAction({ ...asset, name: '../admin' }, context, 'app', store), { status: 422 });
  await assert.rejects(() => gameMapAction({ ...asset, offset: 1 }, context, 'app', store), { status: 422 });
  const first = await gameMapAction(asset, context, 'app', store);
  const last = await gameMapAction({ ...asset, offset: first.bytes }, context, 'app', store);
  assert.equal(first.size, data.length);
  assert.ok(Buffer.concat([Buffer.from(first.content, 'base64'), Buffer.from(last.content, 'base64')]).equals(data));
  assert.deepEqual(calls, [[map.id, map.revision, 'player.jpg', true], [map.id, map.revision, 'player.jpg', true]]);
});

test('the lightweight catalog and revision-specific map downloads fit the client response limit', async () => {
  const revision = 'a'.repeat(64);
  const index = Array.from({ length: 201 }, (_, position) => ({
    id: 'intro-' + (position + 1), title: '测试地图', revision,
    difficulty: '入门', plannedCount: 8, version: 1, width: 1086, height: 1448, iconColumns: 8,
  }));
  const map = { ...index[0], targets: [{ id: 'bell', label: '铃铛' }] };
  const variable = { ...index[0], id: 'custom', plannedCount: 7, iconColumns: 7 };
  const context = { APPID: 'app', OPENID: 'player' };
  const original = Buffer.alloc(1600000, 42);
  const responseLimit = 1024 * 1024;
  const store = {
    publicMapIndex: async () => [...index, variable],
    gameDefinition: async (id, requestedRevision) => {
      assert.equal(id, map.id);
      assert.equal(requestedRevision, revision);
      return map;
    },
    asset: async (id, requestedRevision, name, publicOnly) => {
      assert.deepEqual([id, requestedRevision, name, publicOnly], [map.id, revision, 'player.jpg', true]);
      return original;
    },
  };
  const invoke = data => gameMapAction(data, context, 'app', store);
  const result = await invoke({ action: 'publishedIndex' });
  assert.deepEqual(result, { status: 200, schemaVersion: 2, maps: index });
  assert.deepEqual((await invoke({ action: 'publishedIndex', variableTargetCounts: true })).maps.at(-1), variable);
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < responseLimit);
  assert.deepEqual(await invoke({ action: 'publishedDefinition', id: map.id, revision }), {
    status: 200, schemaVersion: 1, maps: [map],
  });
  const asset = { action: 'publishedAssetChunk', id: map.id, revision, name: 'player.jpg' };
  const parts = [];
  for (let offset = 0; offset < original.length;) {
    const part = await invoke({ ...asset, offset });
    assert.ok(Buffer.byteLength(JSON.stringify(part)) < responseLimit);
    parts.push(Buffer.from(part.content, 'base64'));
    offset += part.bytes;
  }
  assert.equal(parts.length, 3);
  assert.ok(Buffer.concat(parts).equals(original));
});

test('a thumbnail batch only serves released previews and stays under the client size limit', async () => {
  const maps = ['intro-01', 'intro-02', 'intro-03', 'intro-04'].map(id => ({ id, revision: 'a'.repeat(64) }));
  const calls = [];
  const store = { asset: async (...args) => {
    calls.push(args);
    return Buffer.alloc(200 * 1024, 42);
  } };
  const event = { action: 'publishedThumbnails', maps };
  const context = { APPID: 'game', OPENID: 'player' };
  assert.deepEqual(await gameMapAction(event, { APPID: 'other' }, 'game', store), { status: 403 });
  const result = await gameMapAction(event, context, 'game', store);
  assert.equal(result.thumbnails.length, 3);
  assert.deepEqual(calls, maps.map(({ id, revision }) => [id, revision, 'thumb.jpg', true]));
  assert.ok(Buffer.byteLength(JSON.stringify(result)) < 1024 * 1024);
  await assert.rejects(gameMapAction({ ...event, maps: [...maps, maps[0]] }, context, 'game', store), { status: 422 });
});
