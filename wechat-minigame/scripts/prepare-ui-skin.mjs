import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchBrowser } from '../../tools/browser.mjs';

const [homePath, playPath] = process.argv.slice(2);
if (!homePath || !playPath) throw new Error('Usage: node scripts/prepare-ui-skin.mjs <approved home.png> <approved play.png>');
const dir = path.resolve(import.meta.dirname, '../assets');
const browser = await launchBrowser();
try {
  const page = await browser.newPage();
  const inputs = await Promise.all([homePath, playPath].map(async file => (await readFile(file)).toString('base64')));
  const { jpg, sprites } = await page.evaluate(async inputs => {
    const [home, play] = await Promise.all(inputs.map(async base => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + base;
      await image.decode();
      return image;
    }));
    if (home.naturalWidth !== 1254 || home.naturalHeight !== 1254
      || play.naturalWidth !== 941 || play.naturalHeight !== 1672) {
      throw new Error('UI sprite regions are calibrated to the two approved reference sizes.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = 1048;
    canvas.height = 1224;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f9edd3';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    const sprites = {};
    function piece(name, source, sx, sy, w, h, x, y) {
      ctx.drawImage(source, sx, sy, w, h, x, y, w, h);
      sprites[name] = { x, y, width: w, height: h };
    }
    function removeRed(x, y, w, h) {
      const strip = ctx.getImageData(x, y, w, h);
      const source = strip.data.slice();
      const mask = new Uint8Array(w * h);
      for (let row = 0; row < h; row++) {
        for (let col = 0; col < w; col++) {
          const i = (row * w + col) * 4;
          if (source[i] < 120 || source[i] - source[i + 1] <= 42) continue;
          // The annotations have a white keyline outside their red centers.
          for (let dy = -4; dy <= 4; dy++) {
            if (row + dy < 0 || row + dy >= h) continue;
            const start = (row + dy) * w + Math.max(0, col - 4);
            const end = (row + dy) * w + Math.min(w, col + 5);
            mask.fill(1, start, end);
          }
        }
      }
      for (let row = 0; row < h; row++) {
        for (let col = 0; col < w; col++) {
          const i = (row * w + col) * 4;
          if (!mask[row * w + col]) continue;
          let above = row - 1;
          let below = row + 1;
          while (above >= 0 && mask[above * w + col]) above--;
          while (below < h && mask[below * w + col]) below++;
          if (above < 0) above = below;
          if (below >= h) below = above;
          if (above < 0 || below >= h) continue;
          const blend = above === below ? 0 : (row - above) / (below - above);
          for (let c = 0; c < 3; c++) {
            strip.data[i + c] = source[(above * w + col) * 4 + c] * (1 - blend)
              + source[(below * w + col) * 4 + c] * blend;
          }
        }
      }
      ctx.putImageData(strip, x, y);
    }
    piece('masthead', home, 36, 74, 557, 287, 0, 0);
    // The real WeChat capsule and screen chrome are drawn by the host.
    ctx.drawImage(home, 299, 80, 144, 48, 416, 0, 141, 55);
    removeRed(541, 153, 16, 27);
    removeRed(482, 244, 75, 33);
    piece('challenge', home, 36, 361, 557, 375, 0, 304);
    removeRed(519, 456, 38, 54);
    piece('challengeInfo', home, 48, 733, 537, 110, 0, 684);
    removeRed(521, 704, 16, 26);
    piece('start', home, 88, 848, 457, 112, 0, 799);
    piece('resume', home, 964, 465, 236, 63, 564, 0);
    piece('replay', home, 968, 780, 230, 58, 814, 0);
    piece('homeTools', home, 50, 1012, 532, 101, 0, 916);
    ctx.drawImage(home, 568, 1030, 14, 7, 518, 945, 14, 21);
    piece('meadow', home, 42, 1121, 546, 89, 0, 1027);
    piece('paper', home, 287, 81, 153, 44, 566, 127);
    piece('playPaper', play, 752, 4, 182, 117, 824, 90);
    piece('pause', play, 23, 21, 74, 73, 566, 174);
    piece('laurelLeft', play, 210, 12, 48, 53, 650, 174);
    piece('laurelRight', play, 690, 11, 48, 54, 712, 174);
    piece('playTools', play, 40, 1579, 866, 83, 0, 1141);
    return { jpg: canvas.toDataURL('image/jpeg', .88).split(',')[1], sprites };
  }, inputs);
  await writeFile(path.join(dir, 'ui-reference.jpg'), Buffer.from(jpg, 'base64'));
  await writeFile(path.join(dir, 'ui-reference.js'), '// Generated from the approved reference drawings.\nmodule.exports = ' + JSON.stringify(sprites, null, 2) + ';\n');
} finally {
  await browser.close();
}

