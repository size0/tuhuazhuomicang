import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { contains, hit } from '../../game/geometry.js';
import { launchBrowser } from '../../tools/browser.mjs';

const tiers = {
  intro: { label: '入门', count: 8, time: 300 },
  easy: { label: '简单', count: 20, time: 300 },
  hard: { label: '困难', count: 40, time: 600 },
  expert: { label: '专家', count: 60, time: 900 },
};
const filename = process.argv[2];
if (!filename) throw new Error('Usage: node levels/production-library/build-map.mjs <review.json>');
const design = JSON.parse(await readFile(filename, 'utf8'));
const tier = tiers[design.tier];
assert.ok(tier, 'Unknown difficulty');
assert.ok(Number.isInteger(design.number) && design.number >= 1 && design.number <= 50);
assert.equal(design.targets.length, tier.count, 'Incorrect number of visually reviewed targets');
assert.ok(design.targets.every(target => target.id && target.label && target.carrier && target.icon));
assert.equal(new Set(design.targets.map(target => target.id)).size, tier.count);
assert.equal(new Set(design.targets.map(target => target.label)).size, tier.count);

const id = `${design.tier}-${String(design.number).padStart(2, '0')}`;
const directory = path.join(import.meta.dirname, 'maps', id);
const source = await readFile(path.resolve(path.dirname(filename), design.source));
const sourceHash = createHash('sha256').update(source).digest('hex');
const { width, height } = design;
assert.ok(Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0);
assert.ok(design.tier === 'expert' ? width > height : height === width * 4 / 3,
  design.tier === 'expert' ? 'Expected a landscape raster' : 'Expected a 3:4 raster');
function normalize(point) {
  assert.equal(point.length, 2);
  const [x, y] = point;
  assert.ok(Number.isFinite(x) && Number.isFinite(y) && x >= 0 && y >= 0 && x <= width && y <= height);
  return [Number((x / width).toFixed(7)), Number((y / height).toFixed(7))];
}
const targets = design.targets.map(target => {
  assert.ok(target.points.length >= 3 && target.points.length === new Set(target.points.map(String)).size);
  return {
    id: target.id, label: target.label, points: target.points.map(normalize), hint: normalize(target.hint),
  };
});
for (const target of targets) {
  assert.equal(targets.filter(other => contains(target.hint, other.points)).length, 1, target.id);
  assert.equal(hit(target.hint, targets)?.id, target.id);
  assert.equal(hit(target.hint, targets, new Set([target.id])), null);
}

const iconColumns = Math.min(design.targets.length, 10);
const metadata = {
  id, title: design.title, difficulty: tier.label, plannedCount: tier.count, version: 1,
  timeLimit: tier.time, hintCount: 3, artwork: 'player.jpg', thumb: 'thumb.jpg', icons: 'icons.png',
  iconColumns, width, height, targets,
};
const paths = design.targets.map(target => target.icon === 'source-outline' ? null
  : `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 100 100"><g fill="none" stroke="#171717" stroke-width="4" stroke-linecap="round" stroke-linejoin="round">${target.icon}</g></svg>`);
const browser = await launchBrowser();
let assets;
try {
  const page = await browser.newPage();
  assets = await page.evaluate(async ({ source, width, height, paths, iconColumns, objects }) => {
    async function decode(url) {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    }
    function surface(w, h) {
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      return canvas;
    }
    const art = await decode('data:image/png;base64,' + source);
    if (art.width !== width || art.height !== height) throw new Error('Incorrect source dimensions');
    const canvas = surface(width, height);
    const ctx = canvas.getContext('2d');
    ctx.filter = 'grayscale(1)';
    ctx.drawImage(art, 0, 0);
    ctx.filter = 'none';
    const player = canvas.toDataURL('image/jpeg', .89);
    const thumbScale = 400 / Math.max(width, height);
    const thumb = surface(Math.round(width * thumbScale), Math.round(height * thumbScale));
    thumb.getContext('2d').drawImage(canvas, 0, 0, thumb.width, thumb.height);
    const icons = surface(iconColumns * 96, Math.ceil(objects.length / iconColumns) * 96);
    const iconCtx = icons.getContext('2d');
    const images = await Promise.all(paths.map(svg => svg && decode('data:image/svg+xml,' + encodeURIComponent(svg))));
    for (const [index, image] of images.entries()) {
      const left = (index % iconColumns) * 96;
      const top = Math.floor(index / iconColumns) * 96;
      if (image) {
        iconCtx.drawImage(image, left, top);
        continue;
      }
      const points = objects[index].points;
      const xs = points.map(([x]) => x);
      const ys = points.map(([, y]) => y);
      const x = Math.min(...xs), y = Math.min(...ys);
      const w = Math.max(...xs) - x, h = Math.max(...ys) - y;
      const scale = 80 / Math.max(w, h);
      iconCtx.save();
      iconCtx.translate(left + (96 - w * scale) / 2, top + (96 - h * scale) / 2);
      iconCtx.scale(scale, scale);
      iconCtx.translate(-x, -y);
      iconCtx.beginPath();
      for (const [px, py] of points) iconCtx.lineTo(px, py);
      iconCtx.closePath();
      iconCtx.clip();
      iconCtx.drawImage(canvas, 0, 0);
      iconCtx.restore();
    }
    const atlas = icons.toDataURL('image/png');
    for (const [index, object] of objects.entries()) {
      const [x, y] = object.hint;
      ctx.beginPath();
      object.points.forEach(([px, py]) => ctx.lineTo(px, py));
      ctx.closePath();
      ctx.strokeStyle = '#fff';
      ctx.lineWidth = 10;
      ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.strokeStyle = '#b52b2a';
      ctx.lineWidth = 4;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 16, 0, Math.PI * 2);
      ctx.fillStyle = '#fff';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.fillStyle = '#982221';
      ctx.font = '700 19px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(index + 1), x, y);
    }
    return { player, thumb: thumb.toDataURL('image/jpeg', .85), atlas, answer: canvas.toDataURL('image/png') };
  }, { source: source.toString('base64'), width, height, paths, iconColumns, objects: design.targets });
} finally {
  await browser.close();
}

await mkdir(directory, { recursive: true });
const asBytes = url => Buffer.from(url.split(',')[1], 'base64');
const writes = {
  'player.jpg': asBytes(assets.player), 'thumb.jpg': asBytes(assets.thumb), 'icons.png': asBytes(assets.atlas),
  'answer.png': asBytes(assets.answer), 'level.json': JSON.stringify(metadata, null, 2) + '\n',
  'review.json': JSON.stringify({
    id, sourceHash, sourceSize: [width, height], artworkReview: 'visual_review_pass',
    geometryReview: 'all_hint_points_unique_and_clickable',
    targets: design.targets.map(({ id, label, carrier }, index) => ({ number: index + 1, id, label, carrier })),
  }, null, 2) + '\n',
};
await Promise.all(Object.entries(writes).map(([name, data]) => writeFile(path.join(directory, name), data)));
console.log(`${id} ${design.title}: ${targets.length} targets; ${Math.round(writes['player.jpg'].length / 1024)} KiB player art`);
