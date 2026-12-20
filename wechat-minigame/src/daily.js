const data = require('../assets/daily-layout');
const { createRound } = require('./logic');

const playerStorageKey = 'daily-player-v1';
const roundStorageKey = 'daily-round-v1';
const width = 1086;
const height = 1448;
const iconSize = 96;
const availableSlots = [].concat(...data.zones);

function chinaDay(now) {
  return new Date(now + 8 * 3600000).toISOString().slice(0, 10);
}

function randomFor(key) {
  let state = 2166136261;
  for (let index = 0; index < key.length; index++) state = Math.imul(state ^ key.charCodeAt(index), 16777619);
  return function random() {
    state = (state + 0x6D2B79F5) | 0;
    let value = Math.imul(state ^ (state >>> 15), state | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(values, random) {
  const result = values.slice();
  for (let index = result.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [result[index], result[swap]] = [result[swap], result[index]];
  }
  return result;
}

function placedTargets(ids, slots) {
  return ids.map((id, index) => {
    const atlasIndex = data.objects.findIndex(object => object.id === id);
    const object = data.objects[atlasIndex];
    const [x, y, size, angle] = availableSlots[slots[index]];
    const radians = angle * Math.PI / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    function project([px, py]) {
      const dx = (px / iconSize - .5) * size;
      const dy = (py / iconSize - .5) * size;
      return [(x + dx * cos - dy * sin) / width, (y + dx * sin + dy * cos) / height];
    }
    return { id: object.id, label: object.label, points: object.hit.map(project), hint: project(object.hint), atlasIndex,
      mark: { x: x / width, y: y / height, width: size / width, angle: radians } };
  });
}

function balancedSlots(count, random) {
  const zones = shuffled(data.zones.map(zone => shuffled(zone, random)), random);
  const picked = [];
  for (let row = 0; picked.length < count; row++) {
    for (const zone of zones) {
      if (picked.length === count) break;
      picked.push(availableSlots.indexOf(zone[row]));
    }
  }
  return shuffled(picked, random);
}

function createDailyLevel(player, day, sharedSlots) {
  const random = randomFor(`${data.sceneId}:${data.version}:${day}:${player}`);
  const slotIndices = sharedSlots || shuffled([].concat(...data.zones.map(zone => shuffled(zone, random).slice(0, 4))), random)
    .map(slot => availableSlots.indexOf(slot));
  const targets = placedTargets(data.objects.map(object => object.id), slotIndices);
  return {
    id: 'daily', daily: true, player, day, version: data.version, title: data.title, difficulty: '每日挑战',
    timeLimit: 900, hintCount: 3, plannedCount: targets.length, iconColumns: 10,
    artwork: 'daily/scene.jpg', icons: 'daily/objects.png', thumb: 'album-thumbs/daily-thumb.jpg', targets,
    slotIndices,
  };
}

function dailySnapshot(level, round, at) {
  return { day: level.day, version: level.version, player: level.player,
    elapsedMs: Math.max(0, Math.min(round.timeLimit * 1000, (round.ended ?? at) - round.started)),
    found: [...round.found], hints: round.hints };
}

function restoreDaily(level, saved, now) {
  const round = createRound(level, now);
  if (!saved || saved.day !== level.day || saved.version !== level.version || saved.player !== level.player) return round;
  const ids = new Set(level.targets.map(target => target.id));
  if (Array.isArray(saved.found)) round.found = new Set(saved.found.filter(id => ids.has(id)));
  if (Number.isInteger(saved.hints)) round.hints = Math.min(level.hintCount, Math.max(0, saved.hints));
  if (Number.isFinite(saved.elapsedMs)) round.started -= Math.max(0, Math.min(level.timeLimit * 1000, saved.elapsedMs));
  if (round.found.size === ids.size) round.status = 'completed';
  else if (now - round.started >= level.timeLimit * 1000) round.status = 'timeout';
  if (round.status !== 'playing') round.ended = now;
  return round;
}

module.exports = {
  chinaDay, createDailyLevel, dailySnapshot, restoreDaily, playerStorageKey, roundStorageKey,
  randomFor, shuffled, balancedSlots, placedTargets, slotCount: availableSlots.length,
};
