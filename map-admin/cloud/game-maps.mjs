import { assetTypes, modeByDifficulty, RequestError } from '../validation.mjs';

const legacyChunkBytes = 1536 * 1024;
// Base64 plus the response envelope must fit inside the WeChat client limit.
const safeChunkBytes = 640 * 1024;
const mapId = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const revisionHash = /^[a-f0-9]{64}$/;
export const gameMapActions = new Set([
  'publishedMaps', 'publishedIndex', 'publishedDefinition', 'publishedAsset', 'publishedAssetChunk', 'publishedThumbnails',
]);
const validRevision = (id, revision) => typeof id === 'string' && mapId.test(id)
  && typeof revision === 'string' && revisionHash.test(revision);

async function publishedThumbnails(maps, store) {
  if (!Array.isArray(maps) || maps.length === 0 || maps.length > 4
    || maps.some(map => !validRevision(map?.id, map?.revision))
    || new Set(maps.map(({ id, revision }) => id + '/' + revision)).size !== maps.length) {
    throw new RequestError(422, '地图缩略图请求无效');
  }
  const results = await Promise.allSettled(maps.map(({ id, revision }) => store.asset(id, revision, 'thumb.jpg', true)));
  const thumbnails = [];
  let total = 0;
  results.forEach((result, index) => {
    const file = result.value;
    if (!Buffer.isBuffer(file) || !file.length || total + file.length > safeChunkBytes) return;
    total += file.length;
    const { id, revision } = maps[index];
    thumbnails.push({ id, revision, bytes: file.length, content: file.toString('base64') });
  });
  return { status: 200, thumbnails };
}

export async function gameMapAction(event, context, expectedAppId, store) {
  if (!expectedAppId || context?.APPID !== expectedAppId
    || typeof context.OPENID !== 'string' || !context.OPENID) return { status: 403 };
  if (event.action === 'publishedMaps' || event.action === 'publishedIndex') {
    const indexOnly = event.action === 'publishedIndex';
    const maps = indexOnly ? await store.publicMapIndex() : await store.publicMaps();
    const compatible = event.variableTargetCounts === true
      ? maps : maps.filter(map => modeByDifficulty[map.difficulty] === map.plannedCount);
    return { status: 200, schemaVersion: indexOnly ? 2 : 1, maps: compatible };
  }
  if (event.action === 'publishedThumbnails') return publishedThumbnails(event.maps, store);
  const { id, revision, name, offset } = event;
  if (!validRevision(id, revision)) {
    throw new RequestError(422, '地图版本请求无效');
  }
  if (event.action === 'publishedDefinition') {
    return { status: 200, schemaVersion: 1, maps: [await store.gameDefinition(id, revision)] };
  }
  const chunkBytes = event.action === 'publishedAssetChunk' ? safeChunkBytes : legacyChunkBytes;
  if (typeof name !== 'string' || !Object.hasOwn(assetTypes, name) || !Number.isSafeInteger(offset)
    || offset < 0 || offset >= 8 * 1024 * 1024 || offset % chunkBytes !== 0) {
    throw new RequestError(422, '地图素材请求无效');
  }
  const file = await store.asset(id, revision, name, true);
  if (!Buffer.isBuffer(file) || offset >= file.length || file.length > 8 * 1024 * 1024) {
    throw new RequestError(422, '地图素材大小无效');
  }
  const slice = file.subarray(offset, offset + chunkBytes);
  return { status: 200, bytes: slice.length, size: file.length, content: slice.toString('base64') };
}
