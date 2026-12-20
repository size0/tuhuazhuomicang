import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { launchBrowser } from '../../tools/browser.mjs';
import { levels } from '../../game/levels.js';

const output = path.resolve(import.meta.dirname, '../assets');
const classic = path.resolve(import.meta.dirname, '../classic-maps');
const album = path.resolve(import.meta.dirname, '../album-thumbs');
const source = path.resolve(import.meta.dirname, '../../levels');
const targetCounts = [8, 15, 40];
await mkdir(output, { recursive: true });
await mkdir(classic, { recursive: true });
await mkdir(album, { recursive: true });
const browser = await launchBrowser();
const manifest = [];
try {
  const page = await browser.newPage({ viewport: { width: 1536, height: 2048 }, deviceScaleFactor: 1 });
  for (const [index, level] of levels.entries()) {
    const dir = path.join(source, level.folder);
    const data = JSON.parse(await readFile(path.join(dir, 'data/level.json'), 'utf8'));
    const targets = data.targets.slice(0, targetCounts[index]);
    let artwork = await readFile(path.join(dir, data.image.player));
    if (targets.length < data.targets.length) {
      const used = new Set(targets.map(target => target.id));
      const hidden = data.targets.filter(target => !used.has(target.id)).map(target => `[data-target="${target.id}"]`);
      const svg = await readFile(path.join(dir, 'source/scene_master.svg'), 'utf8');
      await page.setContent('<style>html,body{margin:0;background:white}</style>' +
        svg.replace('</svg>', `<style>${hidden.join(',')}{display:none}</style></svg>`));
      await page.locator('image').evaluateAll(els => Promise.all(els.map(el => {
        const image = new Image();
        image.src = el.getAttribute('xlink:href') || el.getAttribute('href');
        return image.decode();
      })));
      artwork = await page.locator('svg').screenshot();
    }
    const icons = await Promise.all(targets.map(async target => {
      const svg = await readFile(path.join(dir, target.icon));
      return svg.toString('base64');
    }));
    const encoded = await page.evaluate(async ({ sourceImage, icons }) => {
      async function decode(type, data) {
        const image = new Image();
        image.src = 'data:' + type + ';base64,' + data;
        await image.decode();
        return image;
      }
      const scene = await decode('image/png', sourceImage);
      const canvas = document.createElement('canvas');
      function renderImage(width, height, quality) {
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(scene, 0, 0, width, height);
        return canvas.toDataURL('image/jpeg', quality).split(',')[1];
      }
      const player = renderImage(1536, 2048, .86);
      const thumb = renderImage(360, 480, .82);
      const preview = renderImage(768, 1024, .79);
      canvas.width = icons.length * 96;
      canvas.height = 96;
      const iconImages = await Promise.all(icons.map(icon => decode('image/svg+xml', icon)));
      iconImages.forEach((image, index) => canvas.getContext('2d').drawImage(image, index * 96, 0, 96, 96));
      return { player, thumb, preview, icons: canvas.toDataURL('image/png').split(',')[1] };
    }, { sourceImage: artwork.toString('base64'), icons });
    const files = { player: level.id + '.jpg', thumb: level.id + '-thumb.jpg', icons: level.id + '-icons.png' };
    await Promise.all(Object.entries(files).map(([key, filename]) =>
      writeFile(path.join(key === 'thumb' ? album : classic, filename), Buffer.from(encoded[key], 'base64'))));
    if (index === 0) await writeFile(path.join(output, 'home-preview.jpg'), Buffer.from(encoded.preview, 'base64'));
    manifest.push({
      id: level.id, title: level.name, difficulty: ['简单', '中等', '困难'][index],
      plannedCount: targetCounts[index], timeLimit: data.time_limit_sec, hintCount: data.hint_count,
      artwork: 'classic-maps/' + files.player, thumb: 'album-thumbs/' + files.thumb, icons: 'classic-maps/' + files.icons,
      packageName: 'classic-maps',
      targets: targets.map(({ id, display_name, points, hint_point }) => ({ id, label: display_name, points, hint: hint_point })),
    });
    console.log(`${level.id}: ${targets.length}/${targetCounts[index]} targets, ${Math.round(Buffer.from(encoded.player, 'base64').length / 1024)} KB scene`);
  }
} finally {
  await browser.close();
}

const sampleRate = 44100;
const frames = Math.round(sampleRate * .24);
const pcm = Buffer.alloc(frames * 2);
for (let i = 0; i < frames; i++) {
  const time = i / sampleRate;
  let value = 0;
  for (const [frequency, offset, duration] of [[740, 0, .12], [988, .055, .16]]) {
    const t = time - offset;
    if (t >= 0 && t < duration) {
      const envelope = Math.min(1, t / .012) * Math.pow(1 - t / duration, 2);
      value += Math.sin(t * 2 * Math.PI * frequency) * envelope * .18;
    }
  }
  pcm.writeInt16LE(Math.round(value * 32767), i * 2);
}
const encoder = spawnSync('ffmpeg', [
  '-hide_banner', '-loglevel', 'error', '-y', '-f', 's16le', '-ar', String(sampleRate), '-ac', '1',
  '-i', 'pipe:0', '-c:a', 'libmp3lame', '-b:a', '64k', path.join(output, 'found.mp3'),
], { input: pcm, encoding: 'utf8' });
if (encoder.error) throw encoder.error;
if (encoder.status !== 0) throw new Error(encoder.stderr);
await writeFile(path.join(output, 'levels.js'), '// Generated by scripts/prepare-assets.mjs\nmodule.exports = ' + JSON.stringify(manifest, null, 2) + ';\n');

