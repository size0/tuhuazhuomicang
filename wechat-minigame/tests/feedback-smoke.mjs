import assert from 'node:assert/strict';
import { launchBrowser } from '../../tools/browser.mjs';
import { button, waitScreen, waitFound, hit, selectMode } from './play.mjs';

async function volumePoint(page, id, value) {
  await page.waitForFunction(id => window.test?.frame?.sliders?.some(slider => slider.id === id), id);
  return page.evaluate(({ id, value }) => {
    const { sliders, viewport } = window.test.frame;
    const slider = sliders.find(slider => slider.id === id);
    return { x: viewport.x + (slider.start + slider.span * value / 100) * viewport.scale,
      y: (slider.y + slider.height / 2) * viewport.scale };
  }, { id, value });
}

const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  const requests = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.push(new URL(request.url()).pathname));
  await page.addInitScript(() => {
    const id = 'picture-profile-v1';
    if (!localStorage.getItem(id)) {
      localStorage.setItem(id, JSON.stringify({ player: 'test-feedback-000000000', tutorialDone: true, clearedMaps: [], runs: {} }));
    }
  });

  let unblock;
  const blocked = new Promise(resolve => { unblock = resolve; });
  let releaseDifficulty;
  const waitingForArt = new Promise(resolve => { releaseDifficulty = resolve; });
  let releaseHelp;
  const waitingForHelp = new Promise(resolve => { releaseHelp = resolve; });
  const defer = async route => { await blocked; await route.continue(); };
  await page.route('**/difficulty-art/difficulty-heading.png', async route => { await waitingForArt; await route.continue(); });
  await page.route('**/help-art/help-heading.png', async route => { await waitingForHelp; await route.continue(); });
  const helpPreload = page.waitForRequest('**/help-art/help-heading.png');
  await page.route('**/home-art/home-reference.jpg', defer, { times: 1 });
  await page.goto('http://127.0.0.1:4173/wechat-minigame/tests/preview.html?test=1', { waitUntil: 'domcontentloaded' });
  await waitScreen(page, 'home-loading');
  assert.deepEqual(await page.evaluate(() => window.test.frame.buttons), []);
  assert.equal(await page.evaluate(() => {
    const { picture, homeArtwork } = window.test.state;
    return Boolean(picture(homeArtwork.design));
  }), false);
  unblock();
  await waitScreen(page, 'home');
  assert.ok(await page.evaluate(() => {
    const { picture, homeArtwork } = window.test.state;
    return picture('home-art/meadow.png') && picture(homeArtwork.design)?.width === 831;
  }));
  assert.ok(!requests.includes('/wechat-minigame/assets/home-preview.jpg'));
  assert.ok(!requests.some(request => /\/wechat-minigame\/[^/]+\/game\.js$/.test(request)));
  await helpPreload;
  await button(page, 'help');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => window.test.state.overlay), null);
  assert.ok(!requests.includes('/wechat-minigame/help-art/game.js'));
  releaseHelp();
  await page.waitForFunction(() => window.test.state.overlay === 'help');
  assert.ok(await page.evaluate(() => window.test.state.picture('help-art/help-heading.png')));
  await button(page, 'close-overlay');
  await page.waitForFunction(() => window.test.state.overlay === null);
  await button(page, 'start');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(() => window.test.state.overlay), null);
  releaseDifficulty();
  await page.waitForFunction(() => window.test.frame.buttons.some(item => item.id === 'mode:8'), null, { timeout: 2000 });
  assert.ok(await page.evaluate(() => window.test.state.picture('difficulty-art/difficulty-heading.png')));
  assert.ok(!requests.includes('/wechat-minigame/difficulty-art/game.js'));
  await button(page, 'close-overlay');
  await button(page, 'album');
  await waitScreen(page, 'album');
  await page.waitForFunction(() => window.test.state.picture('album-thumbs/level_0001-thumb.jpg'));
  assert.ok(requests.includes('/wechat-minigame/album-thumbs/game.js'));
  assert.ok(!requests.includes('/wechat-minigame/classic-maps/game.js'));
  await button(page, 'home');
  await waitScreen(page, 'home');

  const feedback = () => page.evaluate(() => window.test.state.feedback);
  const countMusic = () => page.evaluate(() => window.test.playedAudio.filter(file => file === 'storybook.mp3').length);
  assert.deepEqual(await feedback(), { sound: true, music: false, vibration: false });
  await button(page, 'settings');
  await button(page, 'music');
  await page.waitForFunction(() => window.test.playedAudio.includes('storybook.mp3'));
  assert.equal(await page.evaluate(() => window.test.audio.volume), .45);
  const musicKnob = await volumePoint(page, 'music', 45);
  const louder = await volumePoint(page, 'music', 80);
  await page.mouse.move(musicKnob.x, musicKnob.y);
  await page.mouse.down();
  await page.mouse.move(louder.x, louder.y, { steps: 5 });
  assert.equal(await page.evaluate(() => window.test.audio.volume), .8);
  await page.mouse.up();
  const sound70 = await volumePoint(page, 'sound', 70);
  await page.mouse.click(sound70.x, sound70.y);
  assert.deepEqual(await page.evaluate(() => window.test.state.volumes), { music: 80, sound: 70 });
  await button(page, 'vibration');
  assert.deepEqual(await page.evaluate(() => window.test.vibrations), ['medium']);
  await button(page, 'sound');
  assert.deepEqual(await feedback(), { sound: false, music: true, vibration: true });
  assert.equal(await countMusic(), 1);
  await page.evaluate(() => window.test.hooks.Hide());
  assert.ok(await page.evaluate(() => window.test.pausedAudio.includes('storybook.mp3')));
  await page.evaluate(() => window.test.hooks.Show({}));
  assert.equal(await countMusic(), 2);

  await page.reload();
  await waitScreen(page, 'home');
  assert.deepEqual(await feedback(), { sound: false, music: true, vibration: true });
  assert.deepEqual(await page.evaluate(() => window.test.state.volumes), { music: 80, sound: 70 });
  assert.equal(await countMusic(), 0);
  await selectMode(page, 8);
  assert.equal(await countMusic(), 1);
  await hit(page, 0);
  await waitFound(page, 1);
  await hit(page, 0);
  assert.deepEqual(await page.evaluate(() => window.test.vibrations), ['light']);
  assert.deepEqual(await page.evaluate(() => window.test.playedAudio), ['storybook.mp3']);

  await button(page, 'pause');
  await page.waitForFunction(() => window.test.state.overlay === 'pause');
  assert.deepEqual(await page.evaluate(() => window.test.frame.buttons.slice(-3).map(({ id }) => id)),
    ['music', 'sound', 'vibration']);
  await button(page, 'music');
  await button(page, 'vibration');
  await button(page, 'sound');
  const silent = await volumePoint(page, 'music', 0);
  const sound75 = await volumePoint(page, 'sound', 75);
  await page.mouse.click(silent.x, silent.y);
  await page.mouse.click(sound75.x, sound75.y);
  assert.deepEqual(await feedback(), { sound: true, music: false, vibration: false });
  assert.ok(await page.evaluate(() => window.test.pausedAudio.includes('storybook.mp3')));
  await page.waitForFunction(() => window.test.state.overlay === 'pause');
  await waitFound(page, 1);
  await button(page, 'close-overlay');
  await page.waitForFunction(() => window.test.state.overlay === null);
  await hit(page, 1);
  await waitFound(page, 2);
  assert.deepEqual(await page.evaluate(() => window.test.vibrations), ['light']);
  assert.equal(await page.evaluate(() => window.test.playedVolumes[window.test.playedAudio.indexOf('find-1.mp3')]), .75);

  await button(page, 'pause');
  await button(page, 'home');
  await waitScreen(page, 'home');
  await button(page, 'settings');
  await page.waitForFunction(() => window.test.state.overlay === 'settings');
  assert.deepEqual(await feedback(), { sound: true, music: false, vibration: false });
  assert.deepEqual(await page.evaluate(() => window.test.state.volumes), { music: 0, sound: 75 });
  const saved = await page.evaluate(() => ['background-music', 'found-sound', 'hit-vibration']
    .map(key => localStorage.getItem(key)));
  assert.deepEqual(saved, ['off', 'on', 'off']);

  await page.evaluate(() => { window.test.vibrationMediumError = 'system error'; });
  await button(page, 'vibration');
  await page.waitForFunction(() => window.test.vibrations.length === 2 && window.test.vibrations.at(-1) === 'light');
  assert.deepEqual(await page.evaluate(() => window.test.vibrations), ['light', 'light']);
  assert.equal(await page.locator('#notice').textContent(), '');
  await button(page, 'vibration');
  await page.evaluate(() => { window.test.vibrationUnavailable = true; });
  await button(page, 'vibration');
  await page.waitForFunction(() => document.querySelector('#notice').textContent === '短震动未能触发，已测试长震动');
  assert.deepEqual(await page.evaluate(() => window.test.vibrations), ['light', 'light', 'long']);
  assert.equal((await feedback()).vibration, false);
  await page.evaluate(() => { window.test.longVibrationUnavailable = true; });
  await button(page, 'vibration');
  await page.waitForFunction(() => window.test.modals.at(-1)?.title === '微信未能触发震动');
  const failure = await page.evaluate(() => window.test.modals.at(-1).content);
  assert.match(failure, /短震动（中档）：vibrateShort:fail unavailable \(10008\)/);
  assert.match(failure, /短震动（轻档）：vibrateShort:fail unavailable \(10008\)/);
  assert.match(failure, /长震动：vibrateLong:fail unavailable/);
  assert.deepEqual(await page.evaluate(() => window.test.vibrations), ['light', 'light', 'long']);
  assert.equal((await feedback()).vibration, false);
  assert.deepEqual(errors, []);
  console.log('PASS: feedback switches, volume, short vibration fallback, manual long test and full failure.');
} finally {
  await browser.close();
}
