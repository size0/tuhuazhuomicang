const counts = { 入门: 8, 简单: 20, 困难: 40, 专家: 60 };
const mapId = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const revisionHash = /^[a-f0-9]{64}$/;
const assetNames = { artwork: 'player.jpg', thumb: 'thumb.jpg', icons: 'icons.png' };
const assetPattern = /^published-maps\/([a-z0-9][a-z0-9_-]{0,63})\/([a-f0-9]{64})\/(player\.jpg|thumb\.jpg|icons\.png)$/;
const point = value => Array.isArray(value) && value.length === 2
  && value.every(n => Number.isFinite(n) && n >= 0 && n <= 1);
const publishedPaths = (id, revision) => Object.fromEntries(Object.entries(assetNames).map(([key, name]) =>
  [key, 'published-maps/' + id + '/' + revision + '/' + name]));

function parseMaps(value, indexOnly) {
  if (value?.schemaVersion !== (indexOnly ? 2 : 1) || !Array.isArray(value.maps) || value.maps.length > 500) {
    throw new Error('地图清单格式无效');
  }
  const ids = new Set();
  return value.maps.map(row => {
    const { id, title, difficulty, plannedCount, version, revision, width, height, iconColumns, targets } = row ?? {};
    if (typeof id !== 'string' || !mapId.test(id) || ids.has(id)
      || typeof title !== 'string' || !title.trim() || title.length > 80
      || !Object.hasOwn(counts, difficulty) || !Number.isSafeInteger(plannedCount) || plannedCount < 1
      || !Number.isSafeInteger(version) || version < 1 || typeof revision !== 'string' || !revisionHash.test(revision)
      || ![width, height].every(size => Number.isSafeInteger(size) && size >= 320 && size <= 8192)
      || width * height > 24000000 || !Number.isSafeInteger(iconColumns) || iconColumns < 1 || iconColumns > plannedCount
      || (!indexOnly && (!Array.isArray(targets) || targets.length !== plannedCount))) {
      throw new Error('地图版本或难度无效');
    }
    ids.add(id);
    const header = { id, title, difficulty, plannedCount, version, revision, width, height, iconColumns,
      ...publishedPaths(id, revision) };
    if (indexOnly) return header;
    const targetIds = new Set();
    const entries = targets.map(({ id: targetId, label, points, hint } = {}) => {
      if (typeof targetId !== 'string' || !mapId.test(targetId) || targetIds.has(targetId)
        || typeof label !== 'string' || !label || label.length > 48
        || !point(hint) || !Array.isArray(points) || points.length < 3 || points.length > 96 || !points.every(point)) {
        throw new Error('地图藏点无效');
      }
      targetIds.add(targetId);
      return { id: targetId, label, points, hint };
    });
    return { ...header, targets: entries };
  });
}

function mapAsset(path) {
  const match = typeof path === 'string' && assetPattern.exec(path);
  return match ? { id: match[1], revision: match[2], name: match[3] } : null;
}

const publishedMaps = value => parseMaps(value, false);
const publishedIndex = value => parseMaps(value, true);

module.exports = { publishedMaps, publishedIndex, publishedPaths, mapAsset, mapId, revisionHash };
