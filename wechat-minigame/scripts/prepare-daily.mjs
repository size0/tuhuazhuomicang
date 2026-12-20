import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchBrowser } from '../../tools/browser.mjs';
import { levels } from '../../game/levels.js';

const project = path.resolve(import.meta.dirname, '..');
const root = path.resolve(project, '..');
const source = path.join(root, 'levels/daily_old_shop/source');
const load = (file) => readFile(file).then(bytes => bytes.toString('base64'));
const [base, homeSkin, zones] = await Promise.all([
  load(path.join(source, 'scene_base.png')),
  load(path.join(project, 'assets/ui-reference.jpg')),
  readFile(path.join(source, 'slots.json'), 'utf8').then(JSON.parse),
]);

const slots = zones.flat();
if (zones.length !== 15 || zones.some(zone => zone.length !== 6)) throw new Error('Expected 15 zones with six candidate spots each.');
for (const [index, [x, y, size]] of slots.entries()) {
  const radius = size * .58;
  if (x - radius < 0 || y - radius < 0 || x + radius > 1086 || y + radius > 1448) {
    throw new Error('Spot is outside the scene: ' + index);
  }
  for (const [px, py, otherSize] of slots.slice(0, index)) {
    if (Math.hypot(px - x, py - y) < (size + otherSize) * .56) {
      throw new Error(`Candidate spots overlap near ${x}, ${y} and ${px}, ${py}`);
    }
  }
}

const exclusions = new Set(['glasses', 'teapot', 'cup']);
const objects = (await Promise.all(levels.map(async level => {
  const directory = path.join(root, 'levels', level.folder);
  const result = JSON.parse(await readFile(path.join(directory, 'data/level.json'), 'utf8'));
  return Promise.all(result.targets.filter(target => !exclusions.has(target.name)).map(async target => ({
    id: target.id, label: target.display_name, icon: await load(path.join(directory, target.icon)),
  })));
}))).flat();
if (objects.length !== 60 || new Set(objects.map(object => object.id)).size !== 60) throw new Error('Expected 60 distinct object drawings.');

const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  const result = await page.evaluate(async ({ base, homeSkin, objects }) => {
    const decode = async (type, data) => {
      const image = new Image();
      image.src = 'data:' + type + ';base64,' + data;
      await image.decode();
      return image;
    };
    const canvas = (width, height) => Object.assign(document.createElement('canvas'), { width, height });
    const jpeg = (image, quality = .88) => image.toDataURL('image/jpeg', quality).split(',')[1];
    const background = await decode('image/png', base);
    if (background.width !== 1086 || background.height !== 1448) throw new Error('Spots are calibrated to 1086 × 1448.');
    const scene = canvas(1536, 2048);
    const ctx = scene.getContext('2d');
    ctx.filter = 'grayscale(1)';
    ctx.drawImage(background, 0, 0, scene.width, scene.height);
    const thumb = canvas(300, 400);
    thumb.getContext('2d').drawImage(scene, 0, 0, 300, 400);

    const home = await decode('image/jpeg', homeSkin);
    const cover = canvas(557, 485);
    const coverCtx = cover.getContext('2d');
    coverCtx.drawImage(home, 0, 304, 557, 375, 0, 0, 557, 375);
    coverCtx.save();
    coverCtx.beginPath();
    [[26,90],[35,91],[202,61],[202,47],[196,23],[487,23],[531,64],
      [532,319],[486,368],[70,368],[26,315]].forEach(([x, y], index) => {
      if (index === 0) coverCtx.moveTo(x, y);
      else coverCtx.lineTo(x, y);
    });
    coverCtx.closePath();
    coverCtx.clip();
    // The clipping trace keeps the original stamp, tape and inked frame intact.
    coverCtx.drawImage(scene, 0, 456, scene.width, 1040, 25, 20, 510, 350);
    coverCtx.restore();
    coverCtx.drawImage(home, 0, 684, 537, 110, 0, 375, 537, 110);
    coverCtx.drawImage(cover, 278, 425, 183, 9, 278, 391, 183, 31);
    coverCtx.textBaseline = 'middle';
    coverCtx.font = 'bold 25px Microsoft YaHei, serif';
    coverCtx.fillStyle = '#b82a1b';
    coverCtx.fillText('老街杂货铺', 285, 408);
    coverCtx.drawImage(cover, 64, 465, 68, 7, 64, 437, 68, 26);
    coverCtx.font = 'bold 16px Microsoft YaHei, sans-serif';
    coverCtx.fillStyle = '#392317';
    coverCtx.fillText('每日一图', 65, 451);

    const cellSize = 96;
    const columns = 10;
    const rows = Math.ceil(objects.length / columns);
    const atlas = canvas(columns * cellSize, rows * cellSize * 2);
    const packed = atlas.getContext('2d');
    function alphaBounds(context, size) {
      const data = context.getImageData(0, 0, size, size).data;
      let left = size, top = size, right = -1, bottom = -1;
      for (let pixel = 0; pixel < size * size; pixel++) {
        if (data[pixel * 4 + 3] < 16) continue;
        const x = pixel % size;
        const y = Math.floor(pixel / size);
        left = Math.min(left, x); top = Math.min(top, y);
        right = Math.max(right, x); bottom = Math.max(bottom, y);
      }
      if (right < 0) throw new Error('Empty daily icon');
      return { x: Math.max(0, left - 1), y: Math.max(0, top - 1), width: right - left + 3, height: bottom - top + 3 };
    }
    function marking(legend) {
      const mark = canvas(cellSize, cellSize);
      const context = mark.getContext('2d');
      const data = legend.getContext('2d').getImageData(0, 0, cellSize, cellSize).data;
      const white = context.createImageData(cellSize, cellSize);
      const pixels = cellSize * cellSize;
      const blocked = new Uint8Array(pixels);
      // An opaque hairline clears crossings immediately around each ink stroke.
      for (let pixel = 0; pixel < pixels; pixel++) {
        if (data[pixel * 4 + 3] < 110) continue;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (dx * dx + dy * dy > 5) continue;
            blocked[pixel + dy * cellSize + dx] = 1;
          }
        }
      }
      const outside = new Uint8Array(pixels);
      const pending = [0];
      outside[0] = 1;
      for (let index = 0; index < pending.length; index++) {
        const pixel = pending[index];
        const neighbors = [pixel - cellSize, pixel + cellSize];
        if (pixel % cellSize > 0) neighbors.push(pixel - 1);
        if (pixel % cellSize < cellSize - 1) neighbors.push(pixel + 1);
        for (const next of neighbors) {
          if (next < 0 || next >= pixels || blocked[next] || outside[next]) continue;
          outside[next] = 1;
          pending.push(next);
        }
      }
      for (let pixel = 0; pixel < pixels; pixel++) {
        if (!outside[pixel]) white.data.set([255, 255, 255, 255], pixel * 4);
      }
      context.putImageData(white, 0, 0);
      context.drawImage(legend, 0, 0);
      return mark;
    }
    const glyphs = await Promise.all(objects.map(object => decode('image/svg+xml', object.icon)));
    const manifest = glyphs.map((glyph, index) => {
      const origin = canvas(160, 160);
      const originCtx = origin.getContext('2d');
      originCtx.drawImage(glyph, 0, 0, 160, 160);
      const rect = alphaBounds(originCtx, 160);
      const factor = 74 / Math.max(rect.width, rect.height);
      const width = rect.width * factor;
      const height = rect.height * factor;
      const x = (cellSize - width) / 2;
      const y = (cellSize - height) / 2;
      const legend = canvas(cellSize, cellSize);
      legend.getContext('2d').drawImage(origin, rect.x, rect.y, rect.width, rect.height, x, y, width, height);
      const atlasX = index % columns * cellSize;
      const atlasY = Math.floor(index / columns) * cellSize;
      packed.drawImage(legend, atlasX, atlasY);
      packed.drawImage(marking(legend), atlasX, atlasY + rows * cellSize);
      const left = Math.floor(x) - 2, right = Math.ceil(x + width) + 2;
      const top = Math.floor(y) - 2, bottom = Math.ceil(y + height) + 2;
      const cut = Math.min(7, Math.floor((right - left) / 4), Math.floor((bottom - top) / 4));
      return { id: objects[index].id, label: objects[index].label, hint: [48, 48],
        hit: [[left + cut, top], [right - cut, top], [right, top + cut], [right, bottom - cut],
          [right - cut, bottom], [left + cut, bottom], [left, bottom - cut], [left, top + cut]] };
    });
    return { scene: jpeg(scene), thumb: jpeg(thumb, .78), cover: jpeg(cover, .91),
      atlas: atlas.toDataURL('image/png').split(',')[1], manifest };
  }, { base, homeSkin, objects });
  const files = { 'daily/scene.jpg': result.scene, 'album-thumbs/daily-thumb.jpg': result.thumb,
    'assets/daily-cover.jpg': result.cover, 'daily/objects.png': result.atlas };
  await mkdir(path.join(project, 'album-thumbs'), { recursive: true });
  await mkdir(path.join(root, 'levels/daily_old_shop/data'), { recursive: true });
  const data = { sceneId: 'old_shop', version: 1, title: '老街杂货铺', zones, objects: result.manifest };
  await Promise.all([
    ...Object.entries(files).map(([file, contents]) => writeFile(path.join(project, file), Buffer.from(contents, 'base64'))),
    writeFile(path.join(project, 'assets/daily-layout.js'), '// Generated by scripts/prepare-daily.mjs\nmodule.exports = ' + JSON.stringify(data) + ';\n'),
    writeFile(path.join(root, 'levels/daily_old_shop/data/layout.json'), JSON.stringify(data, null, 2) + '\n'),
  ]);
  console.log('Built the daily scene, 90 candidate spots, 60 object drawings and the home preview.');
} finally {
  await browser.close();
}
