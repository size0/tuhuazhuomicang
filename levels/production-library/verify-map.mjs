import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { launchBrowser } from '../../tools/browser.mjs';
import { hit, selectMode, waitFound, waitScreen } from '../../wechat-minigame/tests/play.mjs';

const id = process.argv[2];
assert.match(id ?? '', /^(intro|easy|hard|expert)-(0[1-9]|[1-4][0-9]|50)$/);
const directory = path.join(import.meta.dirname, 'maps', id);
const meta = JSON.parse(await readFile(path.join(directory, 'level.json'), 'utf8'));
const prefix = '../levels/production-library/maps/' + id + '/';
const fixture = {
  ...meta,
  artwork: prefix + meta.artwork,
  icons: prefix + meta.icons,
  thumb: prefix + meta.thumb,
};
const profile = {
  player: 'production-map-verification-player',
  tutorialDone: true,
  clearedMaps: [],
  runs: {
    [meta.plannedCount]: {
      board: { scene: meta.id, items: meta.targets.map(target => target.id), version: meta.version },
      status: 'playing', found: [], hints: 3, elapsedMs: 0,
    },
  },
};
const origin = process.env.PRODUCTION_MAP_PREVIEW_ORIGIN || 'http://127.0.0.1:4173';
const viewport = meta.width > meta.height ? { width: 844, height: 390 } : { width: 390, height: 844 };
const landscape = viewport.width > viewport.height;
const browser = await launchBrowser();
const errors = [];

async function magnify(page) {
  await page.evaluate(() => {
    const { frame, hooks } = window.test;
    const { board, viewport } = frame;
    const x = viewport.x + (board.x + board.width / 2) * viewport.scale;
    const y = (board.y + board.height / 2) * viewport.scale;
    const pinch = offset => [{ clientX: x - offset, clientY: y }, { clientX: x + offset, clientY: y }];
    hooks.TouchStart({ touches: pinch(12).slice(0, 1) });
    hooks.TouchStart({ touches: pinch(12) });
    hooks.TouchMove({ touches: pinch(42) });
    hooks.TouchEnd({ touches: [], changedTouches: pinch(42) });
  });
  await page.waitForFunction(() => window.test.state.view.zoom > 3);
}

async function aimAt(page, index) {
  await page.evaluate(index => {
    const { frame, state, hooks } = window.test;
    const { board, displayed, viewport } = frame;
    const [x, y] = state.selected.targets[index].hint;
    const centerX = board.x + board.width / 2;
    const centerY = board.y + board.height / 2;
    const dx = centerX - (displayed.x + x * displayed.width);
    const dy = centerY - (displayed.y + y * displayed.height);
    if (Math.hypot(dx, dy) < 9) return;
    const start = { clientX: viewport.x + centerX * viewport.scale, clientY: centerY * viewport.scale };
    const end = { clientX: start.clientX + dx * viewport.scale, clientY: start.clientY + dy * viewport.scale };
    hooks.TouchStart({ touches: [start] });
    hooks.TouchMove({ touches: [end] });
    hooks.TouchEnd({ touches: [], changedTouches: [end] });
    return new Promise(resolve => requestAnimationFrame(resolve));
  }, index);
}
try {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 2 });
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(saved => localStorage.setItem('picture-profile-v1', JSON.stringify(saved)), profile);
  await page.route('**/wechat-minigame/assets/levels.js', route => route.fulfill({
    contentType: 'application/javascript',
    body: 'module.exports = ' + JSON.stringify([fixture]) + ';',
  }));
  await page.goto(origin + '/wechat-minigame/tests/preview.html?test=1');
  await waitScreen(page, 'home');
  await selectMode(page, meta.plannedCount);
  await page.waitForFunction(level => window.test.state.selected.board.scene === level.id
    && window.test.state.picture(level.artwork) && window.test.state.picture(level.icons), fixture);
  const reachable = await page.evaluate(() => {
    const { state, frame, fitImage } = window.test;
    const map = fitImage(frame.board);
    const bounds = frame.board;
    return state.selected.targets.every(target => {
      const [x, y] = target.hint;
      const xOnScreen = map.x + state.view.x + x * map.width * state.view.zoom;
      const yOnScreen = map.y + state.view.y + y * map.height * state.view.zoom;
      return xOnScreen >= bounds.x && xOnScreen <= bounds.x + bounds.width
        && yOnScreen >= bounds.y && yOnScreen <= bounds.y + bounds.height;
    });
  });
  assert.ok(reachable, 'At least one target is outside the initial mobile view');
  if (landscape) { await magnify(page); await aimAt(page, 0); }
  await hit(page, 0);
  await waitFound(page, 1);
  assert.equal(await page.evaluate(() => window.test.state.round.found.has(window.test.state.selected.targets[0].id)), true);
  await hit(page, 0);
  await waitFound(page, 1);
  for (let i = 1; i < meta.targets.length; i++) {
    if (landscape) await aimAt(page, i);
    await hit(page, i);
    const found = await page.evaluate(id => window.test.state.round.found.has(id), meta.targets[i].id);
    assert.ok(found, 'Expected target ' + (i + 1) + ' ' + meta.targets[i].id);
    await waitFound(page, i + 1);
  }
  assert.equal(await page.evaluate(() => window.test.state.round.status), 'completed');
  await waitScreen(page, 'result');
  assert.deepEqual(errors, []);
  const reviewFile = path.join(directory, 'review.json');
  const review = JSON.parse(await readFile(reviewFile, 'utf8'));
  review.runtime = { browser: 'wechat-minigame canvas runtime', viewport: [viewport.width, viewport.height],
    actualHits: meta.targets.length, zoomAndPan: landscape, duplicateHitCounted: false, completed: true };
  await writeFile(reviewFile, JSON.stringify(review, null, 2) + '\n');
  console.log(`${id}: ${meta.targets.length}/${meta.targets.length} runtime taps passed`);
} finally {
  await browser.close();
}
