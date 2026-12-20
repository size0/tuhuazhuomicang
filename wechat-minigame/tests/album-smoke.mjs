import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { launchBrowser } from '../../tools/browser.mjs';
import { openPlayer, button, waitScreen, waitFound, hit, completeTutorial, selectMode } from './play.mjs';

const browser = await launchBrowser();
const errors = [];
try {
  const page = await openPlayer(browser, 'http://127.0.0.1:4173/wechat-minigame/tests/preview.html?test=1', errors);
  await page.addInitScript(() => {
    const original = CanvasRenderingContext2D.prototype.drawImage;
    const stroke = CanvasRenderingContext2D.prototype.stroke;
    CanvasRenderingContext2D.prototype.stroke = function (...args) {
      const game = window.test;
      if (game?.state?.screenName === 'result' && this.strokeStyle === '#075ee8') game.resultMarks++;
      return stroke.apply(this, args);
    };
    CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
      if (image instanceof HTMLImageElement && window.test?.state) {
        const { screenName, albumDetail, selected } = window.test.state;
        const path = new URL(image.src).pathname;
        if (screenName === 'result' && path.endsWith('/' + selected.artwork)) {
          window.test.resultMarks = 0;
          window.test.resultDraw = args;
        }
        if (screenName === 'result' || (screenName === 'album-detail' && albumDetail?.status === 'loading')) {
          (window.test.sceneDraws ??= new Set()).add(path);
        }
      }
      return original.call(this, image, ...args);
    };
  });
  await page.reload();
  await completeTutorial(page);
  await selectMode(page, 8);
  for (let index = 0; index < 7; index++) await hit(page, index);
  await waitFound(page, 7);
  await button(page, 'hint');
  await waitFound(page, 8);
  const finish = await page.evaluate(() => window.test.state.round.ended);
  await page.waitForTimeout(500);
  assert.deepEqual(await page.evaluate(() => [window.test.state.screenName, window.test.state.finishProgress]), ['play', null]);
  await page.waitForFunction(() => window.test.state.finishProgress !== null);
  assert.ok(await page.evaluate(ended => Date.now() - ended >= 1000, finish));
  await waitScreen(page, 'result');
  assert.equal(await page.evaluate(() => window.test.state.round.ended), finish);
  const checkResultMarks = async count => {
    const result = await page.evaluate(() => {
      const { state, frame, resultMarks, resultDraw } = window.test;
      const art = state.picture(state.selected.artwork);
      return { marks: resultMarks, dimensions: resultDraw.length, artRatio: art.width / art.height,
        resultRatio: frame.displayed.width / frame.displayed.height };
    });
    assert.equal(result.marks, count);
    assert.equal(result.dimensions, 4);
    assert.ok(Math.abs(result.artRatio - result.resultRatio) < 1e-8);
  };
  await checkResultMarks(8);
  const output = 'output/c-edition-wechat/album-map';
  await mkdir(output, { recursive: true });
  await page.screenshot({ path: `${output}/结算-全部找齐.png` });
  const board = await page.evaluate(() => window.test.state.selected.board);
  const paths = await page.evaluate(() => {
    const { selected, picture } = window.test.state;
    return { artwork: selected.artwork, thumb: selected.thumb, thumbLoaded: Boolean(picture(selected.thumb)),
      drawn: [...(window.test.sceneDraws ?? [])] };
  });
  assert.equal(paths.thumbLoaded, false);
  assert.ok(paths.drawn.includes('/wechat-minigame/' + paths.artwork));

  let thumbnailRequests = 0;
  await page.route('**/' + paths.thumb, route => ++thumbnailRequests === 1 ? route.abort() : route.continue());
  let releaseArtwork;
  const delayed = new Promise(resolve => { releaseArtwork = resolve; });
  await page.route('**/' + paths.artwork, async route => { await delayed; await route.continue(); });
  await page.reload();
  await waitScreen(page, 'home');
  await button(page, 'album');
  await waitScreen(page, 'album');
  assert.deepEqual(await page.evaluate(() => window.test.frame.buttons.filter(item => item.id.startsWith('album-map:'))
    .map(item => item.id)), ['album-map:' + board.scene]);
  await page.waitForFunction(path => window.test.state.picture(path), paths.thumb, { timeout: 6000 });
  assert.equal(thumbnailRequests, 2);
  await button(page, 'album-map:' + board.scene);
  await page.waitForFunction(path => window.test.state.albumDetail?.status === 'loading'
    && window.test.sceneDraws?.has('/wechat-minigame/' + path), paths.thumb);
  releaseArtwork();
  await page.waitForFunction(() => window.test.state.albumDetail?.status === 'ready' && window.test.frame.displayed);
  const detail = await page.evaluate(() => ({ board: window.test.state.albumDetail.level.board,
    found: [...window.test.state.albumDetail.found] }));
  assert.deepEqual(detail, { board, found: board.items });
  assert.deepEqual(await page.evaluate(() => window.test.frame.buttons.map(item => item.id)), ['album-back', 'album-replay']);
  const zooms = await page.evaluate(() => {
    const { board, viewport } = window.test.frame;
    const x = viewport.x + (board.x + board.width / 2) * viewport.scale;
    const y = (board.y + board.height / 2) * viewport.scale;
    const fingers = gap => [{ clientX: x - gap, clientY: y }, { clientX: x + gap, clientY: y }];
    const { TouchStart, TouchMove, TouchEnd } = window.test.hooks;
    const [first] = fingers(20);
    TouchStart({ touches: [first] });
    TouchStart({ touches: fingers(20) });
    TouchMove({ touches: fingers(50) });
    return new Promise(resolve => requestAnimationFrame(() => {
      const enlarged = window.test.state.view.zoom;
      TouchMove({ touches: fingers(20) });
      TouchEnd({ touches: [], changedTouches: fingers(20) });
      requestAnimationFrame(() => resolve([enlarged, window.test.state.view.zoom]));
    }));
  });
  assert.deepEqual(zooms, [2.5, 1]);

  for (const [device, viewport] of [['手机', { width: 390, height: 844 }], ['平板', { width: 820, height: 1180 }]]) {
    await page.setViewportSize(viewport);
    await page.waitForFunction(({ width }) => window.test.frame.viewport.x > 0 || width < 500, viewport);
    await page.screenshot({ path: `${output}/地图图鉴-重新挑战-${device}.png` });
  }
  const previous = await page.evaluate(() => JSON.stringify(test.state.profile.runs));
  await button(page, 'album-replay');
  await waitScreen(page, 'play');
  assert.equal(await page.evaluate(() => test.state.round.found.size), 0);
  for (let index = 0; index < 8; index++) await hit(page, index);
  await waitScreen(page, 'result');
  assert.equal(await page.evaluate(() => JSON.stringify(test.state.profile.runs)), previous);
  assert.equal(await page.evaluate(() => test.state.profile.clearedMaps.size), 1);
  await button(page, 'home');
  await waitScreen(page, 'home');
  await button(page, 'album');
  await waitScreen(page, 'album');
  await button(page, 'album-map:' + board.scene);
  await waitScreen(page, 'album-detail');
  await button(page, 'album-back');
  await waitScreen(page, 'album');
  await page.setViewportSize({ width: 390, height: 844 });
  await button(page, 'home');
  await waitScreen(page, 'home');
  await selectMode(page, 8);
  await hit(page, 0);
  await hit(page, 1);
  await waitFound(page, 2);
  await page.evaluate(() => {
    const { round } = window.test.state;
    round.started -= (round.timeLimit + 1) * 1000;
  });
  await waitScreen(page, 'result');
  await checkResultMarks(2);
  assert.equal(await page.evaluate(() => window.test.state.profile.clearedMaps.size), 1);
  await page.screenshot({ path: `${output}/结算-时间到.png` });
  assert.deepEqual(errors, []);
  console.log('PASS: win and timeout show only found objects on the uncropped map; album thumbnail retry and full-map zoom.');
} finally {
  await browser.close();
}
