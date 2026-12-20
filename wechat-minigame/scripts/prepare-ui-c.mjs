import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchBrowser } from '../../tools/browser.mjs';

const [specFile, group = 'decor'] = process.argv.slice(2);
const manifests = { decor: 'ui-elements.js', 'home-art': 'ui-home-art.js',
  'difficulty-art': 'ui-difficulty-art.js', 'help-art': 'ui-help-art.js' };
if (!specFile || !Object.hasOwn(manifests, group)) {
  throw new Error('Usage: node scripts/prepare-ui-c.mjs <imagegen-elements.json> [decor|home-art|difficulty-art|help-art]');
}
const items = JSON.parse(await readFile(specFile, 'utf8'));
const root = path.resolve(import.meta.dirname, '..');
const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  const manifest = {};
  for (const { id, source, width } of items) {
    if (!/^[a-z][a-z-]+$/.test(id) || !Number.isInteger(width)) throw new Error('Invalid UI element ' + id);
    const original = (await readFile(source)).toString('base64');
    const prepared = await page.evaluate(async ({ original, width }) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + original;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(image, 0, 0);

      function measure() {
        const { width: w, height: h } = canvas;
        const data = ctx.getImageData(0, 0, w, h).data;
        let left = w, top = h, right = -1, bottom = -1, clear = 0;
        for (let y = 0, i = 3; y < h; y++) {
          for (let x = 0; x < w; x++, i += 4) {
            const alpha = data[i];
            if (alpha === 0) clear++;
            if (alpha < 22) continue;
            left = Math.min(left, x); top = Math.min(top, y);
            right = Math.max(right, x); bottom = Math.max(bottom, y);
          }
        }
        if (right < 0 || clear < w * h * .035) throw new Error('The element must have a real transparent background.');
        return { x: left, y: top, width: right + 1 - left, height: bottom + 1 - top };
      }

      const originalBounds = measure();
      const scale = Math.min(1, width / originalBounds.width);
      canvas.width = Math.round(image.naturalWidth * scale);
      canvas.height = Math.round(image.naturalHeight * scale);
      ctx.imageSmoothingQuality = 'high';
      // Resize the whole independently-generated image, including its alpha channel.
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      const bounds = measure();
      return { bounds, png: canvas.toDataURL('image/png').split(',')[1] };
    }, { original, width });
    manifest[id] = { bounds: prepared.bounds };
    const png = Buffer.from(prepared.png, 'base64');
    await writeFile(path.join(root, group, id + '.png'), png);
    console.log(id, prepared.bounds.width + '×' + prepared.bounds.height, png.length + ' B');
  }
  await writeFile(path.join(root, 'assets', manifests[group]),
    '// Independently generated RGBA UI elements and their visible bounds.\nmodule.exports = '
      + JSON.stringify(manifest, null, 2) + ';\n');
} finally {
  await browser.close();
}

