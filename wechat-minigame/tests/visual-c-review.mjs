import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { launchBrowser } from '../../tools/browser.mjs';
import { button, waitScreen, waitFound, hit, selectMode } from './play.mjs';

const require = createRequire(import.meta.url);
const levels = require('../assets/levels');
const uiPacks = require('../assets/ui-packs');
const artPaths = pack => Object.keys(uiPacks[pack]).map(id => pack + '/' + id + '.png');
const homeArtPaths = artPaths('home-art');
const out = path.resolve(import.meta.dirname, '../../output/c-edition-wechat/adaptive-review');
const port = process.env.PICTURE_COOP_TEST_PORT || '4194';
const preview = 'http://127.0.0.1:4173/wechat-minigame/tests/preview.html?test=1&coopPort=' + port;
const devices = [
  { name: 'phone', width: 390, height: 844, dpr: 2 },
  { name: 'tablet', width: 768, height: 1024, dpr: 2 },
  { name: 'wide', width: 1024, height: 768, dpr: 1 },
];

await mkdir(out, { recursive: true });
const browser = await launchBrowser();
try {
  await Promise.all(devices.map(async ({ name, width, height, dpr }) => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: dpr });
    const errors = [];
    const requestedPackages = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('request', request => {
      const file = new URL(request.url()).pathname;
      if (/\/wechat-minigame\/[^/]+\/game\.js$/.test(file)) requestedPackages.push(file);
    });
    const capture = screen => page.locator('canvas').screenshot({
      path: path.join(out, name + '-' + screen + '.png'), scale: 'css',
    });
    const waitArt = paths => page.waitForFunction(files => files.every(file => window.test.state.picture(file)), paths ?? homeArtPaths);
    const waitOverlay = label => page.waitForFunction(label => window.test.state.overlay === label, label);
    const waitOpening = id => page.waitForFunction(id => window.test.state.openingArt?.id === id
      && window.test.frame.buttons.some(button => button.id === 'cancel-opening'), id);
    const holdImage = async src => {
      let release;
      const pending = new Promise(resolve => { release = resolve; });
      await page.route('**/' + src, async route => { await pending; await route.continue(); });
      return release;
    };

    await page.route('**/tutorial/tutorial_classroom.jpg', route => route.abort(), { times: 1 });
    await page.goto(preview);
    await waitScreen(page, 'load-error');
    await capture('load');
    await button(page, 'retry');
    await waitScreen(page, 'play');
    assert.deepEqual(requestedPackages, []);

    const actual = await page.evaluate(() => {
      const { viewport, board, trayIds } = window.test.frame;
      const { selected, picture } = window.test.state;
      const tutorial = picture(selected.artwork);
      return { x: viewport.x + board.x * viewport.scale, w: board.width * viewport.scale,
        h: board.height * viewport.scale, count: trayIds.length, imageSize: [tutorial.width, tutorial.height] };
    });
    assert.equal(actual.count, 8);
    assert.deepEqual(actual.imageSize, [1086, 1448]);
    assert.ok(Math.abs(actual.w / actual.h - .75) < 1e-8);
    assert.ok(Math.abs(actual.x * 2 + actual.w - width) < 1e-8);

    await page.waitForFunction(() => window.test.state.tutorialGuide?.first && window.test.state.tutorialGuide.hand);
    await hit(page, 0);
    await waitFound(page, 1);
    await page.waitForFunction(() => window.test.state.tutorialGuide === null);
    await page.waitForFunction(() => window.test.state.tutorialGuide?.first === false && window.test.state.tutorialGuide.hand,
      null, { timeout: 16000 });
    assert.ok(await page.evaluate(() => window.test.state.tutorialGuide.target === window.test.state.selected.targets[1]));
    await capture('tutorial');
    await hit(page, 3);
    await waitFound(page, 2);
    await page.waitForFunction(() => window.test.state.tutorialGuide === null);
    for (const index of [1, 2, 4, 5, 6, 7]) await hit(page, index);
    await waitScreen(page, 'home');
    const artwork = await page.evaluate(() => {
      const { homeArtwork, picture } = window.test.state;
      const home = picture(homeArtwork.design);
      return [home.width, home.height];
    });
    assert.deepEqual(artwork, [831, 1708]);
    await capture('home');

    for (const overlay of ['difficulty', 'help', 'settings']) {
      await button(page, overlay === 'difficulty' ? 'start' : overlay);
      await waitOverlay(overlay);
      if (overlay === 'difficulty') {
        assert.ok(await page.evaluate(files => files.every(file => window.test.state.picture(file)), artPaths('difficulty-art')));
      } else if (overlay === 'help') {
        assert.ok(await page.evaluate(files => files.every(file => window.test.state.picture(file)), artPaths('help-art')));
      }
      await capture(overlay);
      await button(page, 'close-overlay');
    }
    for (const name of ['album', 'ranking']) {
      const release = await holdImage(name === 'album' ? 'decor/album-title.png' : 'ranking-art/rank-masthead.png');
      await button(page, name);
      await waitOpening(name);
      assert.equal(await page.evaluate(() => window.test.state.screenName), 'home');
      release();
      await waitScreen(page, name);
      if (name === 'ranking') {
        assert.ok(await page.evaluate(files => files.every(file => window.test.state.picture(file)), artPaths('ranking-art')));
        await page.waitForFunction(() => window.test.state.ranking?.loading === undefined);
      }
      if (name === 'album') assert.ok(await page.evaluate(() => window.test.state.picture('decor/album-title.png')));
      await capture(name === 'ranking' ? 'rank' : name);
      await button(page, 'home');
    }

    const [picnic] = levels;
    await page.addInitScript(board => {
      const key = 'picture-profile-v1';
      const profile = JSON.parse(localStorage.getItem(key));
      profile.runs[8] = { board, found: [], hints: 3, elapsedMs: 0, status: 'playing' };
      localStorage.setItem(key, JSON.stringify(profile));
    }, { scene: picnic.id, version: 1, items: picnic.targets.map(target => target.id) });
    const releasePause = await holdImage('decor/rabbit.png');
    const releaseInventory = await holdImage('decor/inventory-friends.png');
    await page.reload();
    await waitScreen(page, 'home');
    await waitArt();
    await selectMode(page, 8);
    assert.ok(await page.evaluate(() => window.test.state.picture('home-art/play-plaque.png')));
    assert.ok(await page.evaluate(id => window.test.state.selected.board.scene === id, picnic.id));
    assert.ok(await page.evaluate(() => {
      const { board } = window.test.frame;
      return Math.abs(board.width / board.height - .75) < 1e-8;
    }));
    await capture('play');
    for (const index of [0, 1]) await hit(page, index);
    await waitFound(page, 2);
    for (const [overlay, release] of [['pause', releasePause], ['inventory', releaseInventory]]) {
      await button(page, overlay);
      await waitOpening(overlay);
      assert.equal(await page.evaluate(() => window.test.state.overlay), null);
      if (overlay === 'pause') {
        const pausedAt = await page.evaluate(() => window.test.state.now);
        await page.waitForTimeout(200);
        assert.equal(await page.evaluate(() => window.test.state.now), pausedAt);
        await button(page, 'cancel-opening');
        await page.waitForFunction(at => window.test.state.now > at && !window.test.state.openingArt, pausedAt);
        await button(page, 'pause');
        await waitOpening('pause');
      }
      release();
      await waitOverlay(overlay);
      await capture(overlay);
      await button(page, 'close-overlay');
    }
    for (let index = 2; index < 8; index++) await hit(page, index);
    await waitFound(page, 8);
    await page.waitForFunction(() => window.test.state.finishProgress >= .56);
    await capture('finish');
    await waitScreen(page, 'result');
    await capture('result');
    assert.deepEqual(errors, []);
    console.log(name, width + '×' + height, '12 screens', JSON.stringify(actual));
    await page.close();
  }));
} finally {
  await browser.close();
}

