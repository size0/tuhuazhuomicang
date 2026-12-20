import { createHmac } from 'node:crypto';
import { RequestError, assetTypes } from '../validation.mjs';
import { assertMapDifficulty, canReadAsset, mapDetail, mapSummary, markMapDeleted, packageRevision, publishedMap, releaseMap, removableTargets, withdrawMap, withoutTargets } from '../store.mjs';
import { allPages, document, tables } from './collections.mjs';

const indexFields = ['id', 'title', 'difficulty', 'plannedCount', 'version', 'width', 'height', 'iconColumns'];
const indexProjection = Object.fromEntries(indexFields.map(key => ['published.level.' + key, 1]));
indexProjection['published.revision'] = 1;

const summaryProjection = {
  'draft.level.id': 1, 'draft.level.title': 1, 'draft.level.difficulty': 1,
  'draft.level.plannedCount': 1, 'draft.level.orientation': 1,
  'draft.revision': 1, 'published.revision': 1, deletedAt: 1,
};

export function cloudMaps(app, db, basePath, assetKey) {
  const name = tables.maps;
  const collection = db.collection(name);
  const list = () => allPages((offset, size) => collection.orderBy('_id', 'asc').skip(offset).limit(size).get());
  const listProjected = projection => allPages((offset, size) => collection.aggregate().sort({ _id: 1 })
    .skip(offset).limit(size).project(projection).end().then(result => ({ data: result.data ?? result.list })));

  async function requireMap(scope, id) {
    const row = await document(scope, name, id);
    if (!row || row.deletedAt) throw new RequestError(404, '找不到这张地图');
    return row;
  }

  async function save(scope, row, old) {
    const { _id, ...data } = row;
    if (old !== row) await scope.collection(name).doc(row.id).set(data);
  }

  async function mutate(id, revision, change) {
    await db.runTransaction(async scope => {
      const row = await requireMap(scope, id);
      await save(scope, change(row, revision), row);
    });
    return mapDetail(await requireMap(db, id), basePath);
  }

  function withDraft(id, row, draft) {
    return {
      id, published: null, releases: [], ...row, draft, deletedAt: null,
      releasedAssets: { ...row?.releasedAssets, ...(row?.published ? { [row.published.revision]: row.published.ids } : {}) },
    };
  }

  async function upload(id, revision, name, bytes) {
    const directory = createHmac('sha256', assetKey).update(id + '/' + revision).digest('hex');
    return (await app.uploadFile({ cloudPath: 'picture-admin/' + directory + '/' + name, fileContent: bytes })).fileID;
  }

  async function importMap({ level, files }) {
    const id = level.id;
    const revision = packageRevision({ level, files });
    const existing = await document(db, name, id);
    assertMapDifficulty(existing, level);
    if (existing?.draft.revision === revision && !existing.deletedAt) return mapDetail(existing, basePath);
    const ids = existing?.draft.revision === revision ? existing.draft.ids
      : Object.fromEntries(await Promise.all(Object.keys(assetTypes).map(async filename => [
      filename, await upload(id, revision, filename, files[filename].bytes),
    ])));
    await db.runTransaction(async scope => {
      const row = await document(scope, name, id);
      assertMapDifficulty(row, level);
      if (row?.draft.revision === revision && !row.deletedAt) return;
      await save(scope, withDraft(id, row, { level, revision, ids }), row);
    });
    return mapDetail(await requireMap(db, id), basePath);
  }

  async function removeTargets(id, oldRevision, targetIds) {
    const row = await requireMap(db, id);
    const remaining = removableTargets(row, oldRevision, targetIds);
    const { fileContent } = await app.downloadFile({ fileID: row.draft.ids['icons.png'] });
    const { level, revision, icons } = withoutTargets(row.draft, remaining, fileContent);
    const iconId = await upload(id, revision, 'icons.png', icons);
    return mutate(id, oldRevision, (latest, expected) => {
      if (latest.draft.revision !== expected) throw new RequestError(409, '草稿已被更新，请刷新后重试');
      const ids = { ...latest.draft.ids, 'icons.png': iconId };
      return withDraft(id, latest, { level, revision, ids });
    });
  }

  async function asset(id, revision, filename, isPublic) {
    const row = await requireMap(db, id);
    if (!canReadAsset(row, revision, filename, isPublic)) throw new RequestError(404, '找不到这个文件');
    const ids = row.draft.revision === revision ? row.draft.ids
      : row.published?.revision === revision ? row.published.ids : row.releasedAssets?.[revision];
    if (!ids?.[filename]) throw new RequestError(404, '找不到这个文件');
    return (await app.downloadFile({ fileID: ids[filename] })).fileContent;
  }

  async function removeMap(id, revision, publishedRevision) {
    await db.runTransaction(async scope => {
      const row = await requireMap(scope, id);
      await save(scope, markMapDeleted(row, revision, publishedRevision), row);
    });
  }

  return {
    summaries: async ({ includeDeleted = false } = {}) => (await listProjected(summaryProjection))
      .filter(row => includeDeleted || !row.deletedAt).map(row => mapSummary(row, basePath)),
    publicMaps: async () => (await list()).filter(row => row.published).map(row => publishedMap(row, basePath)),
    publicMapIndex: async () => {
      const rows = await listProjected(indexProjection);
      return rows.filter(row => row.published?.revision).map(({ published }) => ({
        ...Object.fromEntries(indexFields.map(key => [key, published.level[key]])),
        revision: published.revision,
      }));
    },
    gameDefinition: async (id, revision) => {
      const row = await requireMap(db, id);
      if (row.published?.revision !== revision) throw new RequestError(404, '找不到已发布的地图版本');
      return { ...row.published.level, revision };
    },
    publicDefinition: async id => (await document(db, name, id))?.published?.level,
    detail: async id => mapDetail(await requireMap(db, id), basePath),
    importMap, removeTargets, removeMap, asset,
    publish: (id, revision) => mutate(id, revision, releaseMap),
    withdraw: (id, revision) => mutate(id, revision, withdrawMap),
  };
}
