const assert = require('node:assert/strict');
const test = require('node:test');
const { chinaDay, createDailyLevel, restoreDaily, dailySnapshot } = require('../src/daily');
const { pointInPolygon } = require('../src/logic');

test('daily placement is stable for a player and changes across players and Beijing dates', () => {
  const day = '2026-11-19';
  const first = createDailyLevel('player-one', day);
  assert.deepEqual(createDailyLevel('player-one', day).targets, first.targets);
  for (const level of [createDailyLevel('player-two', day), createDailyLevel('player-one', '2026-11-20')]) {
    assert.equal(level.artwork, first.artwork);
    assert.deepEqual(level.targets.map(target => target.id), first.targets.map(target => target.id));
    assert.notDeepEqual(level.targets.map(target => target.mark), first.targets.map(target => target.mark));
  }
  const boundary = Date.UTC(2026, 10, 19, 16);
  assert.equal(chinaDay(boundary - 1), '2026-11-19');
  assert.equal(chinaDay(boundary), '2026-11-20');
});

test('every generated daily layout has sixty distinct and reachable targets', () => {
  for (let player = 0; player < 24; player++) {
    const { targets } = createDailyLevel(String(player), '2026-11-19');
    assert.equal(new Set(targets.map(target => target.id)).size, 60);
    assert.equal(new Set(targets.map(({ mark }) => `${mark.x},${mark.y}`)).size, 60);
    for (const target of targets) {
      assert.ok(target.points.flat().every(value => value >= 0 && value <= 1));
      const hit = targets.filter(candidate => pointInPolygon(...target.hint, candidate.points));
      assert.deepEqual(hit.map(candidate => candidate.id), [target.id]);
    }
  }
});

test('daily resume restores progress without counting time away and discards previous dates', () => {
  const level = createDailyLevel('player-one', '2026-11-19');
  const initial = restoreDaily(level, null, 1000);
  initial.found.add(level.targets[0].id);
  initial.hints--;
  const record = dailySnapshot(level, initial, 5620);
  assert.equal(record.elapsedMs, 4620);
  const resumed = restoreDaily(level, record, 20000);
  assert.equal(resumed.started, 15380);
  assert.equal(resumed.hints, 2);
  assert.deepEqual([...resumed.found], record.found);
  assert.equal(restoreDaily(createDailyLevel(level.player, '2026-11-20'), record, 20000).found.size, 0);
  assert.equal(restoreDaily(createDailyLevel('player-two', level.day), record, 20000).found.size, 0);
});
