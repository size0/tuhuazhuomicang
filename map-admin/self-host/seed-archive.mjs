import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { cosObjects } from '../cos-objects.mjs';
import { assetTypes, validatePackage } from '../validation.mjs';

const archivePath = process.argv[2];
const directory = process.env.MAP_ADMIN_DATA;
assert.ok(archivePath && directory);
const { recovered, expected, verifiedLive } = JSON.parse(await readFile(path.join(archivePath, 'recovery.json'), 'utf8'));
assert.equal(verifiedLive, false);
assert.ok(recovered.length > 0 && recovered.length <= expected);
assert.equal(new Set(recovered.map(row => row.id)).size, recovered.length);
const filename = path.join(directory, 'index.json');
await assert.rejects(readFile(filename), { code: 'ENOENT' });

const { PICTURE_COS_BUCKET: bucket, PICTURE_COS_REGION: region, PICTURE_COS_SECRET_ID: secretId,
  PICTURE_COS_SECRET_KEY: secretKey } = process.env;
const objects = cosObjects({ bucket, region, secretId, secretKey });
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const maps = [];
async function seed({ id, revision, level, hashes }) {
  assert.match(id, /^[a-z0-9][a-z0-9_-]{0,63}$/);
  assert.match(revision, /^[0-9a-f]{64}$/);
  assert.equal(level.id, id);
  const files = Object.fromEntries(await Promise.all(Object.keys(assetTypes).map(async name => {
    const bytes = await readFile(path.join(archivePath, 'assets', id, revision, name));
    assert.equal(sha(bytes), hashes[name]);
    return [name, bytes.toString('base64')];
  })));
  const pack = validatePackage({ level: { ...level, artwork: 'player.jpg', thumb: 'thumb.jpg', icons: 'icons.png' }, files });
  await Promise.all(Object.entries(pack.files).map(async ([name, file]) => {
    await objects.put(id, revision, name, file.bytes);
    assert.equal(sha(await objects.get(id, revision, name)), hashes[name]);
  }));
  const entry = { level: pack.level, revision };
  return { id, draft: entry, published: entry, releases: [revision], deletedAt: null };
}

maps.push(await seed(recovered[0]));
console.log('First archive map has three verified COS objects');
const prefix = recovered.slice(1).entries();
const result = [];
await Promise.all(Array.from({ length: 3 }, async () => {
  for (const [index, item] of prefix) result[index] = await seed(item);
}));
maps.push(...result);
await writeFile(filename, JSON.stringify({ schemaVersion: 1, maps }) + '\n', { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify({ maps: maps.length, objects: maps.length * 3, historicalCatalog: expected }));
