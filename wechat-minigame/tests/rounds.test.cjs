const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const levels = [...require('../assets/levels'), ...require('../assets/reviewed-levels')];
const { pointInPolygon, remaining } = require('../src/logic');
const { modes, activeModes, activeCatalogFor, profileKey, tutorialLevel, tutorialGuideTarget, catalogFor, albumMap, newLevel, levelFromBoard,
  resumableLevel, readProfile, saveProfile, recordClearedMap, snapshot, restoreRound } = require('../src/rounds');

test('supported current and historical rounds keep the requested counts and valid atlas indices', () => {
  const byScene = new Map();
  for (const { count } of modes) {
    const layouts = new Set();
    for (let seed = 0; seed < 16; seed++) {
      const level = newLevel(levels, count, seed);
      assert.equal(level.targets.length, count);
      assert.equal(byScene.get(level.board.scene) ?? count, count);
      byScene.set(level.board.scene, count);
      assert.deepEqual(levelFromBoard(levels, level.board), level);
      layouts.add(JSON.stringify(level.board));
      for (const target of level.targets) {
        assert.ok(pointInPolygon(...target.hint, target.points));
        assert.ok(target.atlasIndex < count);
      }
    }
    assert.ok(layouts.size > 1);
  }
  assert.equal(newLevel(levels, 15, 'unsupported'), null);
  assert.equal(byScene.size, 7);
});

test('random draw excludes cleared map IDs, even when the current pool is exhausted', () => {
  const intro = levels.filter(level => level.targets.length === 8);
  const [onlyNew, ...cleared] = intro;
  const clearedMaps = new Set(cleared.map(level => level.id));
  for (let seed = 0; seed < 16; seed++) {
    assert.equal(newLevel(levels, 8, seed, onlyNew.id, clearedMaps).board.scene, onlyNew.id);
  }
  const active = newLevel(levels, 8, 'resume', onlyNew.id, clearedMaps);
  const profile = { clearedMaps, runs: { 8: { status: 'playing', board: active.board } } };
  assert.deepEqual(resumableLevel(levels, 8, profile), active);

  clearedMaps.add(onlyNew.id);
  assert.equal(resumableLevel(levels, 8, profile), null);
  assert.equal(newLevel(levels, 8, 'none', onlyNew.id, clearedMaps), null);
  const expert = newLevel(levels, 60, 'expert');
  clearedMaps.add(expert.board.scene);
  assert.equal(newLevel(levels, 60, 'none', undefined, clearedMaps), null);
  assert.ok(newLevel(levels, 20, 'other-difficulty', undefined, clearedMaps));
});

test('new rounds use 2, 4 and 8 minutes while existing runs retain their original budget', () => {
  const now = 900000;
  for (const [count, limit, previous] of [[8, 120, 300], [20, 240, 300], [40, 480, 600]]) {
    const level = newLevel(levels, count, 'time-limit');
    const fresh = restoreRound(level, null, now);
    assert.equal(remaining(fresh, now), limit);
    assert.equal(remaining(fresh, now + limit * 1000), 0);
    const paused = snapshot(level, fresh, now + 10000);
    assert.equal(remaining(restoreRound(level, paused, now), now), limit - 10);

    const legacy = restoreRound(level, { status: 'playing', elapsedMs: (previous - 20) * 1000,
      found: [level.targets[0].id] }, now);
    assert.equal(legacy.status, 'playing');
    assert.equal(legacy.found.size, 1);
    assert.equal(remaining(legacy, now), 20);
    assert.equal(remaining(restoreRound(level, snapshot(level, legacy, now), now), now), 20);
  }
});

test('random archived boards reject unknown targets, duplicate or out-of-range slots, and stale content', () => {
  const { board } = newLevel(levels, 60, 'validation');
  assert.equal(levelFromBoard(levels, { ...board, version: 99 }), null);
  for (const change of [
    { items: [...board.items.slice(0, -1), 'unknown'] },
    { slots: [...board.slots.slice(0, -1), board.slots[0]] },
    { slots: [...board.slots.slice(0, -1), 90] },
  ]) {
    assert.equal(levelFromBoard(levels, { ...board, ...change }), null);
  }
});

test('the classroom tutorial retains authored geometry, guides the apple and guards old saves', () => {
  const level = tutorialLevel;
  const source = require('../../levels/tutorial_classroom/wechat/level.json');
  const geometry = ({points, hint}) => ({points, hint});
  assert.deepEqual(level.targets.map(geometry), source.targets.map(geometry));
  assert.ok(fs.statSync(path.resolve(__dirname, '..', level.artwork)).size > 0);
  for (const target of level.targets) assert.ok(pointInPolygon(...target.hint, target.points));
  const old = restoreRound(level, { found: ['apple_01'], elapsedMs: 1000 }, 5000);
  assert.equal(tutorialGuideTarget(level, old).id, 'apple_01');
  assert.equal(old.found.size, 0);
  const saved = { tutorialId: level.id, tutorialVersion: level.version, found: ['apple_01', 'unknown'], elapsedMs: 1000 };
  const round = restoreRound(level, saved, 5000);
  assert.equal(remaining(round, 100000), Infinity);
  assert.deepEqual([...round.found], [level.targets[0].id]);
  assert.equal(tutorialGuideTarget(level, round), null);
  const resumed = restoreRound(level, snapshot(level, round, 5000), 50000);
  assert.equal(resumed.started, 49000);
});

test('each completed map only counts once across modes and layouts; tutorial and partial rounds do not count', () => {
  const storage = {};
  const wx = { getStorageSync: key => storage[key], setStorageSync: (key, value) => { storage[key] = value; } };
  const catalog = catalogFor(levels);
  assert.equal(catalog.length, 7);
  assert.ok(catalog.every(entry => entry.thumb && entry.id !== tutorialLevel.id));
  const profile = readProfile(wx, levels);
  const expert = newLevel([], 60, 'expert');
  const easy = levelFromBoard([], { ...expert.board, items: expert.board.items.slice(0, 8), slots: expert.board.slots.slice(0, 8) });
  assert.equal(easy.board.scene, expert.board.scene);
  assert.notDeepEqual(expert.board, easy.board);
  assert.equal(recordClearedMap(profile, tutorialLevel, { status: 'completed' }), false);
  assert.equal(recordClearedMap(profile, easy, { status: 'timeout' }), false);
  assert.equal(recordClearedMap(profile, expert, { status: 'playing' }), false);
  assert.equal(albumMap(levels, profile, easy.board.scene), null);
  assert.equal(recordClearedMap(profile, easy, { status: 'completed', found: new Set(easy.board.items) }), true);
  assert.deepEqual(albumMap(levels, profile, easy.board.scene).level.targets, easy.targets);
  assert.equal(recordClearedMap(profile, expert, { status: 'completed', found: new Set(expert.board.items) }), false);
  assert.deepEqual(albumMap(levels, profile, expert.board.scene), { level: expert, found: new Set(expert.board.items) });
  assert.deepEqual([...profile.clearedMaps], [easy.board.scene]);
  profile.tutorialDone = true;
  for (const { count } of modes) {
    const level = newLevel(levels, count, 'persistence');
    profile.runs[count] = snapshot(level, restoreRound(level, null, 0), 5000);
  }
  saveProfile(wx, profile);
  assert.deepEqual(readProfile(wx, levels), profile);
});

test('legacy profile migration only credits former rounds with all targets and preserves identity and progress', () => {
  const cleared = newLevel(levels, 60, 'cleared');
  const incomplete = newLevel(levels, 8, 'partial', cleared.board.scene);
  const old = {
    player: 'test-player-aaaaaaa-aaaa', tutorialDone: true, collected: [...cleared.board.items],
    runs: {
      60: { status: 'completed', board: cleared.board, found: cleared.board.items },
      8: { status: 'completed', board: incomplete.board, found: incomplete.board.items.slice(1) },
    },
  };
  const wx = { getStorageSync: key => key === profileKey && JSON.stringify(old) };
  const upgraded = readProfile(wx, levels);
  assert.equal(upgraded.player, old.player);
  assert.equal(upgraded.tutorialDone, true);
  assert.deepEqual(upgraded.runs, old.runs);
  assert.deepEqual([...upgraded.clearedMaps], [cleared.board.scene]);
  assert.deepEqual(albumMap(levels, upgraded, cleared.board.scene), { level: cleared, found: new Set(cleared.board.items) });
});

test('the current catalog hides unplayed expert maps but retains completed expert entries', () => {
  assert.deepEqual(activeModes.map(mode => mode.count), [8, 20, 40]);
  const oldRound = newLevel(levels, 60, 'saved');
  const publishedExpert = { id: 'expert-legacy', title: '旧工坊', plannedCount: 60, thumb: 'thumb.jpg' };
  const catalog = cleared => activeCatalogFor([...levels, publishedExpert], new Set(cleared)).map(map => map.id);
  assert.ok(!catalog([]).includes(oldRound.board.scene));
  assert.ok(!catalog([]).includes(publishedExpert.id));
  assert.ok(catalog([oldRound.board.scene]).includes(oldRound.board.scene));
  assert.ok(catalog([publishedExpert.id]).includes(publishedExpert.id));
});
