import assert from 'node:assert/strict';
import { launchBrowser } from '../../tools/browser.mjs';
import { button, hit, selectMode, waitFound, waitScreen } from './play.mjs';

const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => localStorage.setItem('picture-profile-v1', JSON.stringify({
    player: 'tray-scroll-test-000000', tutorialDone: true, clearedMaps: [], runs: {},
  })));
  await page.goto('http://127.0.0.1:4173/wechat-minigame/tests/preview.html?test=1');
  await waitScreen(page, 'home');
  await selectMode(page, 40);
  const ids = await page.evaluate(() => window.test.state.selected.targets.map(item => item.id));
  const visible = () => page.evaluate(() => window.test.frame.trayIds);
  const started = await page.evaluate(() => window.test.state.round.started);
  assert.deepEqual(await visible(), ids.slice(0, 8));
  await button(page, 'tray:' + ids[0]);
  await page.waitForFunction(id => window.test.state.trayPreview === id, ids[0]);
  assert.equal(await page.evaluate(() => window.test.state.round.found.size), 0);

  const swipe = async direction => {
    const { left, right, y } = await page.evaluate(() => {
      const { frame } = window.test;
      const tray = frame.scrollAreas.find(item => item.id === 'tray');
      const { x, scale } = frame.viewport;
      return { left: x + (tray.x + tray.width * .2) * scale, right: x + (tray.x + tray.width * .8) * scale,
        y: (tray.y + tray.height / 2) * scale };
    });
    await page.mouse.move(direction === 'left' ? right : left, y);
    await page.mouse.down();
    await page.mouse.move(direction === 'left' ? left : right, y, { steps: 8 });
    await page.mouse.up();
  };
  await swipe('left');
  await page.waitForFunction(initial => window.test.frame.trayIds[0] !== initial, ids[0]);
  const scrolled = await visible();
  const first = ids.indexOf(scrolled[0]);
  assert.ok(first >= 1);
  assert.deepEqual(scrolled, ids.slice(first, first + 8));
  await page.waitForFunction(() => !window.test.state.trayPreview);
  await button(page, 'tray:' + scrolled[2]);
  await page.waitForFunction(id => window.test.state.trayPreview === id, scrolled[2]);
  await button(page, 'dismiss-tray-preview');
  await page.waitForFunction(() => !window.test.state.trayPreview);

  await hit(page, ids.indexOf(scrolled[2]));
  await waitFound(page, 1);
  await page.waitForFunction(() => !window.test.state.trayMotion);
  const after = ids.filter(id => id !== scrolled[2]);
  assert.deepEqual(await visible(), after.slice(first, first + 8));
  await swipe('right');
  await page.waitForFunction(initial => window.test.frame.trayIds[0] === initial, ids[0]);
  assert.deepEqual(await visible(), after.slice(0, 8));
  assert.equal(await page.evaluate(() => window.test.state.round.started), started);
  assert.equal(await page.evaluate(() => window.test.state.round.hints), 3);
  assert.deepEqual(errors, []);
  console.log('PASS: 40-item tray tap previews, swipe both ways, and found-item removal without penalties.');
} finally {
  await browser.close();
}
