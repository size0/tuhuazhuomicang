import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { uploadPackage } from './public/upload.js';
import { validatePackage } from './validation.mjs';
import { packageRevision } from './store.mjs';

const port = Number(process.env.MAP_ADMIN_PORT ?? 4198);
const base = process.env.PICTURE_ADMIN_IMPORT_URL ?? 'http://127.0.0.1:' + port;
const origin = new URL(base).origin;
const authorization = process.env.PICTURE_ADMIN_IMPORT_AUTH;
const publish = process.argv.includes('--publish');
const headers = authorization ? { Authorization: authorization } : {};
const library = path.resolve(import.meta.dirname, '../levels/production-library');
const { maps } = JSON.parse(await readFile(path.join(library, 'catalog.json'), 'utf8'));
async function request(route, data) {
  const binary = data instanceof Uint8Array;
  const response = await fetch(base + route, data === undefined ? { headers, redirect: 'error', signal: AbortSignal.timeout(55000) } : {
    method: 'POST', redirect: 'error',
    headers: { ...headers, Origin: origin, 'Content-Type': binary ? 'application/octet-stream' : 'application/json' },
    body: binary ? data : JSON.stringify(data), signal: AbortSignal.timeout(55000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + (body.error || body.message || body.code || '后台请求失败'));
  return body;
}

const { maps: imported, chunkedImport } = await request('/api/admin/maps');
const existing = new Map(imported.map(map => [map.id, map]));
const errors = [];

async function sync(map) {
  if (!/^[a-z0-9][a-z0-9_-]{0,63}$/.test(map.id)) throw new Error('验收清单中的地图 ID 无效');
  const previous = existing.get(map.id);
  if (previous?.status === 'published' || (previous && !publish)) return;
  const dir = path.join(library, 'maps', map.id);
  const level = JSON.parse(await readFile(path.join(dir, 'level.json'), 'utf8'));
  const review = JSON.parse(await readFile(path.join(dir, 'review.json'), 'utf8'));
  const files = Object.fromEntries(await Promise.all(['player.jpg', 'thumb.jpg', 'icons.png'].map(async name =>
    [name, (await readFile(path.join(dir, name))).toString('base64')])));
  const assetHash = createHash('sha256').update(Buffer.from(files['player.jpg'], 'base64')).digest('hex');
  if (level.id !== map.id || review.id !== map.id || review.artworkReview !== 'visual_review_pass'
    || review.runtime?.completed !== true || review.runtime.actualHits !== level.plannedCount
    || review.runtime.duplicateHitCounted !== false || assetHash !== map.artworkSha256) {
    throw new Error('本地素材与验收清单不一致');
  }
  const payload = { level, files };
  const revision = packageRevision(validatePackage(payload));
  const route = '/api/admin/maps/' + map.id;
  const result = previous ? await request(route) : await uploadPackage(request, payload, chunkedImport);
  if (result.id !== map.id || result.draft?.revision !== revision) throw new Error('后台草稿与已验收素材不一致');
  if (publish) {
    const released = await request(route + '/publish', { revision });
    if (released.publishedRevision !== revision) throw new Error('后台未确认发布版本');
    console.log('已发布 ' + map.id + ' ' + map.title);
  } else console.log('已导入草稿 ' + map.title);
}

let next = 0;
await Promise.all(Array.from({ length: 3 }, async () => {
  while (next < maps.length) {
    const map = maps[next++];
    try { await sync(map); } catch (error) {
      errors.push(map.id);
      console.error(map.id + ' ' + error.message);
    }
  }
}));
const result = await request('/api/public/maps');
console.log('验收图 ' + maps.length + ' 张，后台已发布 ' + result.maps.length + ' 张');
if (errors.length) process.exitCode = 1;
