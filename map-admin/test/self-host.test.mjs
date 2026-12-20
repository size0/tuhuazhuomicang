import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import reviewedLevels from '../../wechat-minigame/assets/reviewed-levels.js';
import { cosObjects } from '../cos-objects.mjs';
import { createSelfHostedServer } from '../server.mjs';

test('self-hosted game reads published COS assets and binds run identity to the WeChat session', async t => {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'picture-self-host-'));
  const blobs = new Map();
  const cos = {
    putObject({ Key, Body, ACL, Bucket, Region }, callback) {
      assert.equal(Bucket, 'game-100000');
      assert.equal(Region, 'ap-guangzhou');
      assert.equal(ACL, 'private');
      assert.match(Key, /^picture-hide-and-seek\/maps\//);
      blobs.set(Key, Body);
      callback(null, {});
    },
    getObject({ Key }, callback) { callback(null, { Body: blobs.get(Key) }); },
  };
  const auth = 'Basic ' + Buffer.from('admin:test-only').toString('base64');
  const digest = createHash('sha256').update(auth).digest('hex');
  const origin = 'https://example.test';
  const objects = cosObjects({ bucket: 'game-100000', region: 'ap-guangzhou', client: cos });
  const server = await createSelfHostedServer({ dataDirectory: directory, origin, adminDigest: digest, objects,
    appId: 'wx1234567890abcdef', sessionKey: '1'.repeat(64),
    exchange: async code => { assert.equal(code, 'test-valid-code'); return 'test_wechat_open_id'; } });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(directory, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  function request(url, { body, authorization, origin: referer, beforePrefix = false } = {}) {
    return new Promise((resolve, reject) => {
      const req = http.request(base + (beforePrefix ? '' : '/picture-admin') + url, {
      headers: { host: 'example.test', ...(referer ? { origin: referer } : {}), ...(authorization ? { authorization } : {}),
        ...(body ? { 'content-type': 'application/json' } : {}) }, ...(body ? { method: 'POST', body: JSON.stringify(body) } : {}),
      }, async res => {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve(new Response(Buffer.concat(chunks), { status: res.statusCode }));
      });
      req.on('error', reject);
      req.end(body ? JSON.stringify(body) : undefined);
    });
  }
  const submit = (url, body) => request(url, { body, authorization: auth, origin });
  const game = (body, token) => request('/api/game', { body, authorization: token && 'Bearer ' + token });
  assert.equal((await request('/api/admin/maps')).status, 401);
  const level = { ...reviewedLevels.find(item => item.id === 'intro-01'), id: 'migrated-game-map' };
  const files = Object.fromEntries(await Promise.all(['artwork', 'thumb', 'icons'].map(async key => {
    const local = level[key];
    const name = level[key] = path.basename(local);
    return [name, (await readFile(path.resolve(import.meta.dirname, '../../wechat-minigame', local))).toString('base64')];
  })));
  const imported = await submit('/api/admin/import', { level, files });
  assert.equal(imported.status, 200);
  const { draft: { revision } } = await imported.json();
  assert.equal(blobs.size, 3);
  const url = '/picture-admin/api/public/assets/' + level.id + '/' + revision + '/player.jpg';
  assert.equal((await request(url, { beforePrefix: true })).status, 404);
  assert.equal((await submit('/api/admin/maps/' + level.id + '/publish', { revision })).status, 200);
  assert.deepEqual(Buffer.from(await (await request(url, { beforePrefix: true })).arrayBuffer()), Buffer.from(files['player.jpg'], 'base64'));
  const index = await (await game({ action: 'publishedIndex', variableTargetCounts: true })).json();
  assert.equal(index.maps[0].revision, revision);
  assert.equal(index.maps[0].targets, undefined);
  assert.equal((await game({ action: 'collectionRanking' })).status, 401);
  const { token } = await (await game({ action: 'login', code: 'test-valid-code' })).json();
  assert.equal((await game({ action: 'collectionRanking' }, '0' + token.slice(1))).status, 401);
  const run = { run: 'self-host-test-run-001', map: level.id, difficulty: 8, player: 'ignored-client-supplied-player' };
  assert.equal((await game({ action: 'recordRun', data: { ...run, event: 'start' } }, token)).status, 200);
  const played = await (await game({ action: 'recordRun', data: { ...run, event: 'complete', elapsedMs: 13000 } }, token)).json();
  assert.equal(played.profile.count, 1);
  assert.equal((await (await game({ action: 'collectionRanking' }, token)).json()).rows[0].self, true);
});
