import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = import.meta.dirname;
const modes = [
  { id: 'intro', difficulty: '入门', count: 8 },
  { id: 'easy', difficulty: '简单', count: 20 },
  { id: 'hard', difficulty: '困难', count: 40 },
  { id: 'expert', difficulty: '专家', count: 60 },
];
const readJson = async file => JSON.parse(await readFile(file, 'utf8'));
const entries = await readdir(path.join(root, 'maps'), { withFileTypes: true });
const hashes = new Set();
const maps = [];
for (const entry of entries.filter(entry => entry.isDirectory()).sort((a,b) => a.name.localeCompare(b.name))) {
  const id = entry.name;
  const match = /^(intro|easy|hard|expert)-(0[1-9]|[1-4][0-9]|50)$/.exec(id);
  assert.ok(match, 'Invalid map directory: ' + id);
  const mode = modes.find(mode => mode.id === match[1]);
  const folder = path.join(root, 'maps', id);
  const meta = await readJson(path.join(folder, 'level.json'));
  const review = await readJson(path.join(folder, 'review.json'));
  assert.equal(meta.id, id);
  assert.equal(review.id, id);
  assert.equal(meta.difficulty, mode.difficulty);
  assert.equal(meta.plannedCount, mode.count);
  assert.equal(meta.targets.length, mode.count);
  if (review.artworkReview !== 'visual_review_pass' || review.runtime?.completed !== true) continue;
  assert.equal(review.runtime.actualHits, mode.count);
  assert.equal(review.runtime.duplicateHitCounted, false);
  const artwork = await readFile(path.join(folder, 'player.jpg'));
  const contentHash = createHash('sha256').update(artwork).digest('hex');
  assert.ok(!hashes.has(contentHash), 'Duplicate scene: ' + id);
  hashes.add(contentHash);
  await Promise.all(['thumb.jpg','icons.png'].map(name => readFile(path.join(folder, name))));
  maps.push({ id, title: meta.title, tier: mode.id, targetCount: mode.count, metadata: 'maps/' + id + '/level.json',
    artworkSha256: contentHash });
}
const totals = modes.map(mode => {
  const accepted = maps.filter(map => map.tier === mode.id).length;
  return { ...mode, expected: 50, accepted, remaining: 50 - accepted };
});
const complete = totals.every(tier => tier.remaining === 0);
if (process.argv.includes('--require-complete')) assert.ok(complete, 'Release requires 50 reviewed maps in each tier');
await writeFile(path.join(root, 'catalog.json'), JSON.stringify({
  schemaVersion: 1, expectedMaps: 200, expectedTargets: 6400, complete, totals, maps,
}, null, 2) + '\n');
console.log(`${maps.length}/200 maps passed visual review and mobile browser runtime testing.`);
