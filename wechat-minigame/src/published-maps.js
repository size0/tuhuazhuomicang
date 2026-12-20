const { publishedMaps, publishedIndex, mapAsset, mapId, revisionHash } = require('./published-map-format');
const { sceneId: storeSceneId } = require('../assets/daily-layout');
const { canRequestGame, requestGame } = require('./game-transport');

const legacyKey = 'picture-published-maps-v1';
const storageKey = 'picture-published-index-v2';
const refreshInterval = 30000;
const retryInterval = 8000;
const fileBudget = 24 * 1024 * 1024;
const maxFileBytes = 8 * 1024 * 1024;
const chunkBytes = 640 * 1024;
const mapKey = ({ id, revision }) => id + '/' + revision;

function invoke(wx, config, payload, timeout = 8000) {
  if (canRequestGame(wx, config)) return requestGame(wx, config, payload, timeout).then(result => {
    if (result.status !== 200) throw new Error('地图服务暂不可用');
    return result;
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('地图服务请求超时')), timeout);
    const fail = error => { clearTimeout(timer); reject(error); };
    try {
      wx.cloud.callFunction({
        name: config.name, config: { env: config.env }, data: payload,
        success: ({ result }) => {
          clearTimeout(timer);
          if (result?.status === 200) resolve(result);
          else reject(new Error('地图服务暂不可用'));
        },
        fail,
      });
    } catch (error) { fail(error); }
  });
}

function decodeArchive(value, parse, schemaVersion) {
  if (!Array.isArray(value)) return [];
  return value.flatMap(entry => {
    try { return parse({ schemaVersion, maps: [entry] }); } catch (_) { return []; }
  });
}

function createPublishedMaps(wx, config, bundled) {
  const expectsCloud = Boolean(config?.gameUrl || (config?.env && config?.name));
  const available = canRequestGame(wx, config) || (expectsCloud && typeof wx.cloud?.callFunction === 'function');
  const base = new Map(bundled.map(level => [level.id, level]));
  const known = new Map();
  const definitionRequests = new Map();
  let current = null;
  let archived = [];
  let pending;
  let verified = false;
  let nextCheck = 0;
  try {
    const old = expectsCloud && JSON.parse(wx.getStorageSync(legacyKey) || 'null');
    if (old) {
      const previous = publishedMaps(old);
      const previousArchive = decodeArchive(old.archived, publishedMaps, 1);
      for (const level of [...previous, ...previousArchive]) known.set(mapKey(level), level);
      current = publishedIndex({ schemaVersion: 2, maps: previous });
      archived = decodeArchive(previousArchive, publishedIndex, 2);
    }
  } catch (_) { /* The bundled maps remain playable when an older cache is invalid. */ }
  try {
    const cache = expectsCloud && JSON.parse(wx.getStorageSync(storageKey) || 'null');
    if (cache) {
      current = publishedIndex(cache);
      archived = decodeArchive(cache.archived, publishedIndex, 2);
    }
  } catch (_) { /* Keep a valid older cache if the index cannot be read. */ }

  function levels() {
    if (!current) return bundled;
    const merged = new Map(bundled.filter(level => level.packageName !== 'reviewed-maps').map(level => [level.id, level]));
    for (const map of current) {
      const original = base.get(map.id);
      if (map.id !== storeSceneId && (!original || original.targets.length === map.plannedCount
        || (original.packageName === 'reviewed-maps' && original.difficulty === map.difficulty))) merged.set(map.id, map);
    }
    return [...merged.values()];
  }

  function definitions() {
    return [...bundled, ...known.values()];
  }

  function definition(id, revision) {
    if (typeof id !== 'string' || !mapId.test(id) || typeof revision !== 'string' || !revisionHash.test(revision)) {
      return Promise.reject(new Error('无效的地图版本'));
    }
    const key = mapKey({ id, revision });
    if (known.has(key)) return Promise.resolve(known.get(key));
    if (definitionRequests.has(key)) return definitionRequests.get(key);
    const storage = 'picture-map-definition-v2:' + key;
    const read = result => {
      const [level, ...rest] = publishedMaps(result);
      if (rest.length || level?.id !== id || level.revision !== revision) throw new Error('地图版本不匹配');
      known.set(key, level);
      return level;
    };
    try {
      const cached = wx.getStorageSync(storage);
      if (cached) return Promise.resolve(read(JSON.parse(cached)));
    } catch (_) { /* An incomplete cache can be downloaded again. */ }
    if (!available) return Promise.reject(new Error('地图服务暂不可用'));
    const request = invoke(wx, config, { action: 'publishedDefinition', id, revision }).then(result => {
      const level = read(result);
      try { wx.setStorageSync(storage, JSON.stringify({ schemaVersion: 1, maps: [level] })); } catch (_) {}
      return level;
    }).finally(() => { definitionRequests.delete(key); });
    definitionRequests.set(key, request);
    return request;
  }

  function refresh(referencedBoards, force = false) {
    if (pending) return pending;
    if (!available || (!force && nextCheck > Date.now())) return Promise.resolve(false);
    pending = invoke(wx, config, { action: 'publishedIndex', variableTargetCounts: true }).then(result => {
      const maps = publishedIndex(result);
      const released = new Set(maps.map(mapKey));
      const referenced = new Set(referencedBoards().filter(board => board?.revision)
        .map(board => mapKey({ id: board.scene, revision: board.revision })));
      archived = [...new Map([...(current ?? []), ...archived]
        .filter(map => !released.has(mapKey(map)) && referenced.has(mapKey(map)))
        .map(map => [mapKey(map), map])).values()];
      current = maps;
      verified = true;
      nextCheck = Date.now() + refreshInterval;
      try { wx.setStorageSync(storageKey, JSON.stringify({ schemaVersion: 2, maps, archived })); } catch (_) { /* session still has the new catalog */ }
      return true;
    }).catch(() => {
      verified = false;
      nextCheck = Date.now() + retryInterval;
      return false;
    }).finally(() => { pending = undefined; });
    return pending;
  }

  return {
    get canConfirmCompletion() { return verified || !expectsCloud; },
    levels, definitions, definition, archived: () => archived, refresh,
  };
}

function createMapAssets(wx, config) {
  const fs = wx.getFileSystemManager?.();
  const root = wx.env?.USER_DATA_PATH && wx.env.USER_DATA_PATH + '/picture-maps';
  const active = new Set();
  const recent = new Set();
  const pending = new Map();
  const thumbnailBatches = new Map();
  let pruneTimer;
  let batchRetryAt = 0;
  let transfers = 0;
  let backgroundTransfers = 0;
  let mapPrefetches = 0;
  let directRetryAt = 0;
  const queue = [];

  function drain() {
    while (transfers < 4 && queue.length) {
      queue.sort((a, b) => a.priority - b.priority);
      // Leave room for both the player image and its icon sheet when background transfers are busy.
      const index = queue.findIndex(({ priority }) => priority === 0
        || (backgroundTransfers < 2 && (priority === 2 || mapPrefetches === 0)));
      if (index < 0) return;
      const [entry] = queue.splice(index, 1);
      const background = entry.priority > 0;
      const prefetch = entry.priority === 1;
      transfers++;
      if (background) backgroundTransfers++;
      if (prefetch) mapPrefetches++;
      void download(entry.asset, entry.destination).finally(() => {
        pending.delete(entry.key);
        transfers--;
        if (background) backgroundTransfers--;
        if (prefetch) mapPrefetches--;
        drain();
      }).then(entry.resolve, entry.reject);
    }
  }

  function cachedFile(filename) {
    const path = root + '/' + filename;
    try {
      if (fs?.statSync(path).size > 0) {
        recent.add(filename);
        return path;
      }
    } catch (_) {}
  }

  async function prune() {
    pruneTimer = undefined;
    const keep = new Set(recent);
    recent.clear();
    try {
      const files = await new Promise((resolve, reject) => {
        if (!fs.stat) {
          resolve(fs.readdirSync(root).filter(name => !active.has(name)).map(name => ({
            name, stat: fs.statSync(root + '/' + name),
          })));
          return;
        }
        fs.stat({ path: root, recursive: true, success: ({ stats }) => {
          const entries = Array.isArray(stats) ? stats.map(file => [file.path, file.stats]) : Object.entries(stats ?? {});
          resolve(entries.map(([path, stat]) => ({ name: path.replace(/^\//, ''), stat }))
            .filter(({ name, stat }) => name && !name.includes('/') && stat?.isFile?.()));
        }, fail: reject });
      });
      files.sort((a, b) => (a.stat.lastModifiedTime ?? 0) - (b.stat.lastModifiedTime ?? 0));
      let bytes = files.reduce((sum, item) => sum + item.stat.size, 0);
      for (const file of files) {
        if (bytes <= fileBudget) break;
        if (keep.has(file.name) || recent.has(file.name) || active.has(file.name)) continue;
        const filePath = root + '/' + file.name;
        if (fs.unlink) fs.unlink({ filePath });
        else fs.unlinkSync(filePath);
        bytes -= file.stat.size;
      }
    } catch (_) { /* a stale cache entry will be retried on the next download */ }
  }

  function markCached(filename) {
    recent.add(filename);
    pruneTimer ??= setTimeout(prune, 3000);
  }

  const assetFilename = ({ id, revision, name }) => id + '-' + revision + '-' + name;
  const hasCached = path => {
    const asset = mapAsset(path);
    return Boolean(asset && root && cachedFile(assetFilename(asset)));
  };

  async function saveThumbnail(filename, { content, bytes }) {
    const path = root + '/' + filename;
    const temp = path + '.part';
    active.add(filename);
    active.add(filename + '.part');
    try {
      if (fs.writeFile) await new Promise((resolve, reject) =>
        fs.writeFile({ filePath: temp, data: content, encoding: 'base64', success: resolve, fail: reject }));
      else fs.writeFileSync(temp, content, 'base64');
      if (fs.statSync(temp).size !== bytes) throw new Error('缩略图存储不完整');
      fs.renameSync(temp, path);
      markCached(filename);
      return path;
    } catch (_) {
      try { fs.unlinkSync(temp); } catch (_) {}
    } finally {
      active.delete(filename);
      active.delete(filename + '.part');
    }
  }

  function prepareThumbnails(paths) {
    if (!fs || !root || (!canRequestGame(wx, config) && typeof wx.cloud?.callFunction !== 'function')
      || Date.now() < batchRetryAt) return;
    const entries = [...new Set(paths)].flatMap(path => {
      const asset = mapAsset(path);
      if (asset?.name !== 'thumb.jpg' || pending.has(path) || thumbnailBatches.has(path)) return [];
      const filename = assetFilename(asset);
      return cachedFile(filename) ? [] : [{ ...asset, path, filename }];
    }).slice(0, 4);
    if (entries.length < 2) return;
    try { fs.mkdirSync(root, true); } catch (_) {}
    const maps = entries.map(({ id, revision }) => ({ id, revision }));
    const batch = invoke(wx, config, { action: 'publishedThumbnails', maps }, 5000).then(async ({ thumbnails }) => {
      if (!Array.isArray(thumbnails) || thumbnails.length > entries.length) throw new Error('缩略图响应无效');
      const files = new Map();
      await Promise.all(entries.map(async entry => {
        const image = thumbnails.find(item => item?.id === entry.id && item.revision === entry.revision);
        if (!Number.isSafeInteger(image?.bytes) || image.bytes <= 0 || image.bytes > chunkBytes
          || typeof image.content !== 'string' || image.content.length !== Math.ceil(image.bytes / 3) * 4) return;
        const path = await saveThumbnail(entry.filename, image);
        if (path) files.set(entry.path, path);
      }));
      return files;
    }).catch(() => {
      batchRetryAt = Date.now() + retryInterval;
      return new Map();
    }).finally(() => {
      for (const { path } of entries) thumbnailBatches.delete(path);
    });
    for (const { path } of entries) thumbnailBatches.set(path, batch.then(files => files.get(path)));
  }

  async function downloadDirect(asset, path) {
    const temp = path + '.http';
    active.add(assetFilename(asset) + '.http');
    try {
      const url = config.assetOrigin + '/api/public/assets/' + mapKey(asset) + '/' + asset.name;
      await new Promise((resolve, reject) => {
        wx.downloadFile({
          url, filePath: temp, timeout: 2500,
          success: ({ statusCode }) => statusCode === 200 ? resolve() : reject(new Error('地图素材 HTTP ' + statusCode)),
          fail: reject,
        });
      });
      const { size } = fs.statSync(temp);
      if (!Number.isSafeInteger(size) || size <= 0 || size > maxFileBytes) throw new Error('地图素材大小无效');
      fs.renameSync(temp, path);
      return true;
    } catch (error) {
      directRetryAt = /domain list|合法域名/i.test(error?.errMsg ?? error?.message ?? '')
        ? Infinity : Date.now() + retryInterval;
      return false;
    } finally {
      active.delete(assetFilename(asset) + '.http');
      try { fs.unlinkSync(temp); } catch (_) {}
    }
  }

  async function download(asset, path) {
    if (!fs || !root) throw new Error('地图素材缓存不可用');
    try { fs.mkdirSync(root, true); } catch (_) { /* the directory may already exist */ }
    const filename = assetFilename(asset);
    const temp = path + '.part';
    active.add(filename);
    active.add(filename + '.part');
    try {
      if (asset.name !== 'thumb.jpg' && config?.assetOrigin && typeof wx.downloadFile === 'function'
        && Date.now() >= directRetryAt && await downloadDirect(asset, path)) {
        markCached(filename);
        return path;
      }
      let offset = 0;
      let size;
      do {
        const result = await invoke(wx, config, { action: 'publishedAssetChunk', ...asset, offset }, 12000);
        if (size !== undefined && result.size !== size) throw new Error('地图素材版本已变化');
        size = result.size;
        const expected = Math.min(chunkBytes, size - offset);
        if (!Number.isSafeInteger(size) || size <= 0 || size > maxFileBytes || expected <= 0
          || result.bytes !== expected || typeof result.content !== 'string'
          || result.content.length !== Math.ceil(expected / 3) * 4) throw new Error('地图素材不完整');
        if (offset === 0) fs.writeFileSync(temp, result.content, 'base64');
        else fs.appendFileSync(temp, result.content, 'base64');
        offset += expected;
      } while (offset < size);
      if (fs.statSync(temp).size !== size) throw new Error('地图素材存储不完整');
      fs.renameSync(temp, path);
      markCached(filename);
      return path;
    } finally {
      active.delete(filename);
      active.delete(filename + '.part');
      try { fs.unlinkSync(temp); } catch (_) { /* rename removes the temporary file */ }
    }
  }

  function source(path, prefetch = false) {
    const asset = mapAsset(path);
    if (!asset) return Promise.resolve(path);
    const priority = asset.name === 'thumb.jpg' ? 2 : prefetch ? 1 : 0;
    const filename = assetFilename(asset);
    const destination = root + '/' + filename;
    const cached = cachedFile(filename);
    if (cached) return Promise.resolve(cached);
    const batched = thumbnailBatches.get(path);
    if (batched) return batched.then(file => file || source(path, prefetch));
    const existing = pending.get(path);
    if (existing) {
      existing.priority = Math.min(priority, existing.priority);
      drain();
      return existing.promise;
    }
    const entry = { key: path, asset, destination, priority };
    entry.promise = new Promise((resolve, reject) => Object.assign(entry, { resolve, reject }));
    pending.set(path, entry);
    queue.push(entry);
    drain();
    return entry.promise;
  }

  return {
    source, hasCached, prepareThumbnails,
    discard(path) {
      const asset = mapAsset(path);
      if (!fs || !root || !asset) return;
      try { fs.unlinkSync(root + '/' + asset.id + '-' + asset.revision + '-' + asset.name); } catch (_) { /* already absent */ }
    },
  };
}

module.exports = { createPublishedMaps, createMapAssets };
