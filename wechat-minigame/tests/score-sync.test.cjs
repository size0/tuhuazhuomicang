const test = require('node:test');
const assert = require('node:assert/strict');
const { createTelemetry } = require('../src/telemetry');
const { collectionRanking } = require('../src/ranking');

test('only a real start can recover a finish, duplicates never increase rank', async t => {
  const { mkdtempSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const { openAnalytics } = await import('../../map-admin/analytics.mjs');
  const { gameActions } = await import('../../map-admin/game-http.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'ranking-test-'));
  const store = { publicMaps: () => [] };
  const analytics = openAnalytics(dir, store);
  t.after(() => { analytics.close(); rmSync(dir, { recursive: true, force: true }); });
  const game = gameActions({ store, analytics, appId: 'wx123456789abcdef0',
    sessionKey: 'a'.repeat(64), exchange: async () => 'test-player-0001' });
  const events = [];
  const wx = {
    login: o => o.success({ code: 'local-test' }),
    request(o) {
      if (o.data.data) events.push(o.data.data.event);
      game(o.data, o.header.authorization)
        .then(data => o.success({ statusCode: data.status, data }),
          error => o.success({ statusCode: error.status, data: { status: error.status } }));
    },
    getStorageSync() {}, setStorageSync() {},
  };
  const config = { gameUrl: 'https://example.test' };
  const telemetry = createTelemetry(wx, config, 'local-player');
  const level = { board: { scene: 'intro-01', items: ['a', 'b'] }, modeCount: 8 };
  const round = { status: 'playing' };
  telemetry.start(level, round, undefined, Date.now());
  await new Promise(resolve => setImmediate(resolve));
  const rank = async () => (await collectionRanking(wx, null, {}, config)).profile.count;
  const run = { board: level.board, found: ['b', 'a'], status: 'completed', elapsedMs: 45000, telemetryId: round.telemetryId };
  const profile = { runs: { 8: run }, clearedMaps: new Set(['intro-01', 'intro-02']) };
  assert.equal(await rank(), 0);
  await telemetry.reconcile(profile);
  await telemetry.reconcile(profile);
  assert.equal(await rank(), 1);
  run.board = { ...run.board, scene: 'intro-02' };
  run.telemetryId = 'missing-original-run-1234567';
  assert.match(await telemetry.reconcile(profile), /1 局未核实/);
  run.found = ['a'];
  await telemetry.reconcile(profile);
  assert.equal(await rank(), 1);
  assert.deepEqual(events, ['start', 'complete', 'complete', 'complete']);
});
