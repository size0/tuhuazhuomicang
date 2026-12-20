const store = require('../assets/daily-layout');
const tutorialLevel = require('../assets/tutorial-classroom');
const { randomFor, shuffled, balancedSlots, placedTargets, slotCount } = require('./daily');
const { createRound } = require('./logic');
const { mapId } = require('./published-map-format');

const profileKey = 'picture-profile-v1';
const modes = [
  { count: 8, label: '入门', timeLimit: 120, previousTimeLimit: 300, mistakePasses: 1 },
  { count: 20, label: '简单', timeLimit: 240, previousTimeLimit: 300, mistakePasses: 2 },
  { count: 40, label: '困难', timeLimit: 480, previousTimeLimit: 600, mistakePasses: 2 },
  { count: 60, label: '专家', timeLimit: 900, mistakePasses: 3 },
];
const activeModes = modes.filter(mode => mode.count !== 60);
const sceneModeCount = scene => scene.revision
  ? modes.find(mode => mode.label === scene.difficulty)?.count
  : scene.targets?.length ?? scene.plannedCount;
const storeIds = store.objects.map(object => object.id);
const storeScene = {
  id: store.sceneId, title: store.title, version: store.version, layered: true,
  artwork: 'daily/scene.jpg', icons: 'daily/objects.png', thumb: 'album-thumbs/daily-thumb.jpg',
  iconColumns: 10, markRow: Math.ceil(storeIds.length / 10),
};

function tutorialGuideTarget(level, round) {
  if (!level.tutorial || round?.status !== 'playing' || round.found.has(level.guideTargetId)) return null;
  return level.targets.find(target => target.id === level.guideTargetId) || null;
}

function catalogFor(levels, includeLegacy = false, includeStore = true) {
  const current = includeLegacy ? levels : levels.filter(level => modes.some(mode => mode.count === sceneModeCount(level)));
  const scenes = includeStore ? [...current, storeScene] : current;
  return scenes.map(({ id, title, thumb }) => ({ id, title, thumb }));
}

function activeCatalogFor(levels, clearedMaps, includeStore = true) {
  const visible = levels.filter(level => activeModes.some(mode => mode.count === sceneModeCount(level))
    || clearedMaps.has(level.id));
  return catalogFor(visible, false, includeStore && clearedMaps.has(storeScene.id));
}

function recordClearedMap(profile, level, round) {
  if (level.tutorial || !level.board || round.status !== 'completed' || round.found?.size !== level.targets.length) return false;
  const id = level.board.scene;
  const added = !profile.clearedMaps.has(id);
  profile.clearedMaps.add(id);
  profile.albumBoards.set(id, level.board);
  return added;
}

function albumMap(levels, profile, id) {
  if (!profile.clearedMaps.has(id)) return null;
  const restored = levelFromBoard(levels, profile.albumBoards.get(id));
  if (restored) return { level: restored, found: new Set(restored.targets.map(target => target.id)) };
  const level = id === storeScene.id ? storeScene : levels.find(map => map.id === id);
  if (!level) return null;
  // Eight-slot fixed maps could only be cleared by finding every authored target.
  const fixedTargets = level.targets?.length === modes[0].count ? level.targets : [];
  return { level, found: new Set(fixedTargets.map(target => target.id)) };
}

function levelFromBoard(levels, board) {
  if (!board || !Array.isArray(board.items) || !board.items.length || new Set(board.items).size !== board.items.length) return null;
  const layered = board.scene === store.sceneId;
  const scene = layered ? storeScene : levels.find(level => level.id === board.scene
    && (level.version ?? 1) === board.version && level.revision === board.revision);
  if (!scene || (!layered && !Array.isArray(scene.targets))) return null;
  if (scene.revision && board.items.length !== scene.targets.length) return null;
  const mode = modes.find(item => item.count === (scene.revision ? sceneModeCount(scene) : board.items.length));
  if (!mode) return null;
  let targets;
  if (layered) {
    if (board.version !== store.version || board.revision !== undefined || !Array.isArray(board.slots) || board.slots.length !== mode.count
      || new Set(board.slots).size !== mode.count
      || !board.slots.every(index => Number.isInteger(index) && index >= 0 && index < slotCount)
      || !board.items.every(id => storeIds.includes(id))) return null;
    targets = placedTargets(board.items, board.slots);
  } else {
    if (board.slots !== undefined || board.version !== (scene.version ?? 1)) return null;
    targets = board.items.map(id => {
      const atlasIndex = scene.targets.findIndex(target => target.id === id);
      return atlasIndex < 0 ? null : { ...scene.targets[atlasIndex], atlasIndex };
    });
    if (targets.some(target => !target)) return null;
  }
  // Fixed artwork still shows authored objects outside this round's selected subset.
  const inactiveTargets = layered ? [] : scene.targets.filter(target => !board.items.includes(target.id));
  return { ...scene, id: 'random', board, difficulty: mode.label, modeCount: mode.count, timeLimit: mode.timeLimit, inactiveTargets,
    mapTargetCount: layered ? storeIds.length : scene.targets.length,
    plannedCount: targets.length, hintCount: 3, mistakePasses: mode.mistakePasses, targets, iconColumns: scene.iconColumns ?? scene.targets.length };
}

function unclearedScenes(levels, count, clearedMaps) {
  if (!modes.some(mode => mode.count === count)) return [];
  const candidates = levels.filter(level => sceneModeCount(level) === count);
  if (count === storeIds.length) candidates.push(storeScene);
  return candidates.filter(scene => !clearedMaps?.has(scene.id));
}

function resumableBoard(levels, count, profile) {
  const saved = profile.runs[count];
  if (saved?.status !== 'playing' || profile.clearedMaps.has(saved.board?.scene)) return null;
  if (!unclearedScenes(levels, count, profile.clearedMaps).some(scene => scene.id === saved.board?.scene)) return null;
  return saved.board;
}

function resumableLevel(levels, count, profile, definitions = levels) {
  const level = levelFromBoard(definitions, resumableBoard(levels, count, profile));
  return level?.modeCount === count && level.mapTargetCount === level.targets.length ? level : null;
}

function selectScene(levels, count, seed, previousScene, clearedMaps) {
  const candidates = unclearedScenes(levels, count, clearedMaps);
  const choices = candidates.filter(scene => scene.id !== previousScene);
  const pool = choices.length ? choices : candidates;
  if (!pool.length) return null;
  const random = randomFor(String(seed));
  return { scene: pool[Math.floor(random() * pool.length)], random };
}

function buildLevel(scene, count, random) {
  const items = shuffled(scene.layered ? storeIds : scene.targets.map(target => target.id), random);
  return levelFromBoard([scene], { scene: scene.id, items, version: scene.version ?? 1,
    ...(scene.revision ? { revision: scene.revision } : {}),
    ...(scene.layered ? { slots: balancedSlots(count, random) } : {}) });
}

function newLevel(levels, count, seed, previousScene, clearedMaps) {
  const choice = selectScene(levels, count, seed, previousScene, clearedMaps);
  return choice && buildLevel(choice.scene, count, choice.random);
}

function readProfile(wx, levels) {
  let data;
  try { data = JSON.parse(wx.getStorageSync(profileKey) || '{}'); } catch (_) {}
  const profile = {
    player: typeof data?.player === 'string' && /^[a-z0-9-]{20,64}$/.test(data.player)
      ? data.player : Date.now().toString(36) + '-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2),
    tutorialDone: data?.tutorialDone === true,
    clearedMaps: new Set(Array.isArray(data?.clearedMaps)
      ? data.clearedMaps.filter(id => typeof id === 'string' && mapId.test(id)) : []),
    albumBoards: new Map(),
    runs: {},
  };
  for (const key of ['tutorial', ...modes.map(mode => String(mode.count))]) {
    const run = data?.runs?.[key];
    if (run && typeof run === 'object') profile.runs[key] = run;
  }
  for (const [id, board] of Object.entries(data?.albumBoards ?? {})) {
    if (profile.clearedMaps.has(id) && board?.scene === id && (levelFromBoard(levels, board)
      || (typeof board.revision === 'string' && /^[a-f0-9]{64}$/.test(board.revision) && Array.isArray(board.items)
        && board.items.length > 0 && new Set(board.items).size === board.items.length))) profile.albumBoards.set(id, board);
  }
  // Old saves keep one run per difficulty. Only a complete, reconstructible board proves a map clear.
  for (const saved of Object.values(profile.runs)) {
    if (saved.status !== 'completed' || profile.albumBoards.has(saved.board?.scene)) continue;
    const level = levelFromBoard(levels, saved.board);
    if (level) recordClearedMap(profile, level, restoreRound(level, saved, 0));
  }
  return profile;
}

function saveProfile(wx, profile) {
  try {
    const albumBoards = Object.create(null);
    for (const [id, board] of profile.albumBoards) albumBoards[id] = board;
    wx.setStorageSync(profileKey, JSON.stringify({ ...profile, clearedMaps: [...profile.clearedMaps], albumBoards }));
  } catch (_) {}
}

function snapshot(level, round, at) {
  return {
    board: level.board,
    ...(round.telemetryId ? { telemetryId: round.telemetryId } : {}),
    ...(level.tutorial ? { tutorialId: level.id, tutorialVersion: level.version } : {}),
    found: [...round.found], hints: round.hints, mistakePasses: round.mistakePasses, timeLimit: round.timeLimit,
    elapsedMs: Math.max(0, (round.ended ?? at) - round.started),
    status: round.status,
  };
}

function compatibleTimeLimit(level, savedLimit) {
  const previous = level.board && modes.find(mode => mode.count === (level.modeCount ?? level.targets.length))?.previousTimeLimit;
  return previous && (savedLimit === undefined || savedLimit === previous) ? previous : level.timeLimit;
}

function restoreRound(level, saved, now) {
  const round = createRound(level, now);
  if (!saved || (level.tutorial && (saved.tutorialId !== level.id || saved.tutorialVersion !== level.version))) return round;
  round.timeLimit = compatibleTimeLimit(level, saved.timeLimit);
  if (typeof saved.telemetryId === 'string' && /^[a-z0-9-]{20,64}$/.test(saved.telemetryId)) round.telemetryId = saved.telemetryId;
  const ids = new Set(level.targets.map(target => target.id));
  if (Array.isArray(saved.found)) round.found = new Set(saved.found.filter(id => ids.has(id)));
  if (Number.isInteger(saved.hints)) round.hints = Math.max(0, Math.min(level.hintCount, saved.hints));
  if (Number.isInteger(saved.mistakePasses)) {
    round.mistakePasses = Math.max(0, Math.min(level.mistakePasses ?? 0, saved.mistakePasses));
  }
  if (Number.isFinite(saved.elapsedMs)) {
    round.started -= Math.max(0, Math.min(saved.elapsedMs, (round.timeLimit ?? Infinity) * 1000));
  }
  if (round.found.size === ids.size) round.status = 'completed';
  else if (round.timeLimit !== null && now - round.started >= round.timeLimit * 1000) round.status = 'timeout';
  if (round.status !== 'playing') round.ended = now;
  return round;
}

module.exports = { modes, activeModes, profileKey, tutorialLevel, tutorialGuideTarget, catalogFor, activeCatalogFor, albumMap, newLevel, levelFromBoard,
  selectScene, buildLevel, unclearedScenes, resumableBoard, resumableLevel, readProfile, saveProfile, recordClearedMap,
  snapshot, compatibleTimeLimit, restoreRound };
