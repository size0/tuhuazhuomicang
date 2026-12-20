import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { PNG } from 'pngjs';
import { RequestError, assetTypes } from './validation.mjs';

export function withUrls(entry, prefix) {
  return {
    ...entry.level,
    revision: entry.revision,
    artwork: prefix + '/player.jpg',
    thumb: prefix + '/thumb.jpg',
    icons: prefix + '/icons.png',
  };
}

function draftUrls(entry, base = '') {
  return withUrls(entry, base + '/api/admin/assets/' + entry.level.id + '/' + entry.revision);
}

export function mapSummary(row, base = '') {
  const { id, title, difficulty, plannedCount, orientation } = row.draft.level;
  return { id, title, difficulty, plannedCount, orientation,
    status: !row.published?.revision ? 'draft' : row.published.revision === row.draft.revision ? 'published' : 'updated',
    thumb: draftUrls(row.draft, base).thumb };
}

export function mapDetail(row, base = '') {
  return { ...mapSummary(row, base), draft: draftUrls(row.draft, base),
    publishedRevision: row.published?.revision ?? null, publishedAt: row.publishedAt ?? null };
}

export function packageRevision({ level, files }) {
  const hash = createHash('sha256').update(JSON.stringify(level));
  for (const name of Object.keys(assetTypes)) hash.update(name).update(files[name].bytes);
  return hash.digest('hex');
}

export function assertMapDifficulty(row, level) {
  if (row && row.draft.level.difficulty !== level.difficulty) {
    throw new RequestError(409, '同一地图的难度已固定，导入更新时请保留原难度');
  }
}

export function removableTargets(row, revision, targetIds) {
  if (row.draft.revision !== revision) throw new RequestError(409, '草稿已被更新，请刷新后重试');
  if (!Array.isArray(targetIds) || !targetIds.length || targetIds.some(id => typeof id !== 'string')) {
    throw new RequestError(422, '请选择要删除的藏品');
  }
  const selected = new Set(targetIds);
  if (selected.size !== targetIds.length) throw new RequestError(422, '所选藏品重复，请重新选择');
  const { targets } = row.draft.level;
  const remaining = [];
  for (const [index, target] of targets.entries()) {
    if (!selected.has(target.id)) remaining.push(index);
  }
  if (targets.length - remaining.length !== selected.size) {
    throw new RequestError(404, selected.size === 1 ? '这件藏品不存在' : '部分所选藏品不存在，请刷新后重试');
  }
  if (!remaining.length) throw new RequestError(422, '地图至少需要一件藏品');
  return remaining;
}

export function withoutTargets(draft, remaining, bytes) {
  const { iconColumns: oldColumns, targets: oldTargets } = draft.level;
  const targets = remaining.map(index => oldTargets[index]);
  const iconColumns = Math.min(oldColumns, targets.length);
  const cell = 96;
  let source;
  try { source = PNG.sync.read(bytes); }
  catch { throw new RequestError(422, '这张地图的原图集无法读取，请检查原关卡包'); }
  if (source.width !== oldColumns * cell || source.height !== Math.ceil(oldTargets.length / oldColumns) * cell) {
    throw new RequestError(422, '这张地图的原图集与藏物清单不匹配');
  }
  const updated = new PNG({ width: iconColumns * cell, height: Math.ceil(targets.length / iconColumns) * cell, fill: true });
  remaining.forEach((previous, next) => {
    PNG.bitblt(source, updated, previous % oldColumns * cell, Math.floor(previous / oldColumns) * cell,
      cell, cell, next % iconColumns * cell, Math.floor(next / iconColumns) * cell);
  });
  const icons = PNG.sync.write(updated);
  const revision = createHash('sha256').update(draft.revision).update(JSON.stringify(remaining)).update(icons).digest('hex');
  return { revision, level: { ...draft.level, targets, iconColumns, plannedCount: targets.length }, icons };
}

export function publishedMap(row, base = '') {
  return withUrls(row.published, base + '/api/public/assets/' + row.id + '/' + row.published.revision);
}

export function releaseMap(row, revision, now = new Date().toISOString()) {
  if (row.draft.revision !== revision) throw new RequestError(409, '草稿已被更新，请刷新后检查最新版本');
  if (row.published?.revision === revision) return row;
  const releases = row.releases.includes(revision) ? row.releases : [...row.releases, revision];
  return { ...row, published: row.draft, publishedAt: now, releases };
}

export function withdrawMap(row, revision) {
  if (!row.published) return row;
  if (row.published.revision !== revision) throw new RequestError(409, '发布版本已变更，请刷新后重试');
  return { ...row, published: null, publishedAt: null };
}

export function markMapDeleted(row, revision, publishedRevision) {
  if (row.draft.revision !== revision || (row.published?.revision ?? null) !== publishedRevision) {
    throw new RequestError(409, '地图版本或发布状态已变更，请刷新后重试');
  }
  return { ...row, published: null, publishedAt: null, deletedAt: new Date().toISOString() };
}

export function canReadAsset(row, revision, name, isPublic) {
  const released = row.releases.includes(revision);
  const allowed = isPublic ? row.published && released : row.draft.revision === revision || released;
  return allowed && Object.hasOwn(assetTypes, name);
}

export async function openStore(directory, { objects, basePath = '' } = {}) {
  const assetRoot = path.join(directory, 'assets');
  await mkdir(assetRoot, { recursive: true });
  const indexFile = path.join(directory, 'index.json');
  const source = await readFile(indexFile, 'utf8').catch(error => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
  let rows = new Map(source ? JSON.parse(source).maps.map(row => [row.id, row]) : []);
  let previous = Promise.resolve();

  function serialize(work) {
    const next = previous.then(work);
    previous = next.catch(() => {});
    return next;
  }

  async function persist(row) {
    const updated = new Map(rows).set(row.id, row);
    const temporary = indexFile + '.' + randomUUID() + '.tmp';
    await writeFile(temporary, JSON.stringify({ schemaVersion: 1, maps: [...updated.values()] }) + '\n', { flag: 'wx' });
    try {
      await rename(temporary, indexFile);
    } catch (error) {
      await unlink(temporary).catch(cleanup => { if (cleanup.code !== 'ENOENT') throw cleanup; });
      throw error;
    }
    rows = updated;
    return mapDetail(row, basePath);
  }

  function getRow(id) {
    const row = rows.get(id);
    if (!row || row.deletedAt) throw new RequestError(404, '找不到这张地图');
    return row;
  }

  function detail(id) {
    return mapDetail(getRow(id), basePath);
  }

  async function saveDraft(existing, level, revision, files) {
    const filenames = Object.keys(assetTypes);
    if (existing?.draft.revision === revision) {
      return existing.deletedAt ? persist({ ...existing, deletedAt: null }) : detail(level.id);
    }
    if (objects) {
      await Promise.all(filenames.map(name => objects.put(level.id, revision, name, files[name].bytes)));
      return persist({ id: level.id, published: null, releases: [], ...existing, draft: { level, revision }, deletedAt: null });
    }
    const parent = path.join(assetRoot, level.id);
    const permanent = path.join(parent, revision);
    await mkdir(parent, { recursive: true });
    const present = await stat(permanent).then(value => value.isDirectory()).catch(error => {
      if (error.code === 'ENOENT') return false;
      throw error;
    });
    if (!present) {
      const stage = await mkdtemp(path.join(parent, '.incoming-'));
      try {
        for (const name of filenames) await writeFile(path.join(stage, name), files[name].bytes);
        await rename(stage, permanent);
      } catch (error) {
        for (const name of filenames) {
          await unlink(path.join(stage, name)).catch(cleanup => { if (cleanup.code !== 'ENOENT') throw cleanup; });
        }
        await rmdir(stage);
        throw error;
      }
    }
    return persist({ id: level.id, published: null, releases: [], ...existing, draft: { level, revision }, deletedAt: null });
  }

  function importMap({ level, files }) {
    const revision = packageRevision({ level, files });
    return serialize(() => {
      const existing = rows.get(level.id);
      assertMapDifficulty(existing, level);
      return saveDraft(existing, level, revision, files);
    });
  }

  function removeTargets(id, oldRevision, targetIds) {
    return serialize(async () => {
      const row = getRow(id);
      const remaining = removableTargets(row, oldRevision, targetIds);
      const [artwork, thumb, atlas] = await Promise.all(Object.keys(assetTypes).map(name => asset(id, oldRevision, name, false)));
      const { level, revision, icons } = withoutTargets(row.draft, remaining, atlas);
      return saveDraft(row, level, revision, {
        'player.jpg': { bytes: artwork }, 'thumb.jpg': { bytes: thumb }, 'icons.png': { bytes: icons },
      });
    });
  }

  function publish(id, revision) {
    return serialize(async () => {
      const row = getRow(id);
      const updated = releaseMap(row, revision);
      return row === updated ? detail(id) : persist(updated);
    });
  }

  function withdraw(id, revision) {
    return serialize(async () => {
      const row = getRow(id);
      const updated = withdrawMap(row, revision);
      return row === updated ? detail(id) : persist(updated);
    });
  }

  function publicMaps() {
    return [...rows.values()].filter(row => row.published).map(row => publishedMap(row, basePath));
  }

  function gameDefinition(id, revision) {
    const row = getRow(id);
    if (row.published?.revision !== revision) throw new RequestError(404, '找不到已发布的地图版本');
    return { ...row.published.level, revision };
  }

  function removeMap(id, revision, publishedRevision) {
    return serialize(async () => {
      const row = getRow(id);
      await persist(markMapDeleted(row, revision, publishedRevision));
    });
  }

  function asset(id, revision, name, isPublic) {
    const row = getRow(id);
    if (!canReadAsset(row, revision, name, isPublic)) throw new RequestError(404, '找不到这个文件');
    if (objects) return objects.get(id, revision, name);
    return readFile(path.join(assetRoot, id, revision, name));
  }

  const summaries = ({ includeDeleted = false } = {}) => [...rows.values()]
    .filter(row => includeDeleted || !row.deletedAt).map(row => mapSummary(row, basePath));
  return { summaries, detail, importMap, removeTargets, removeMap, publish, withdraw, publicMaps, gameDefinition, asset };
}
