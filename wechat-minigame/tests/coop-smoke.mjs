import assert from 'node:assert/strict';
import { launchBrowser } from '../../tools/browser.mjs';
import { openPlayer, button, waitScreen, waitFound, hit, completeTutorial, selectMode, blankPoint } from './play.mjs';

const port = process.env.PICTURE_COOP_TEST_PORT || '4194';
const endpoint = process.env.PICTURE_COOP_TEST_URL;
const url = new URL('http://127.0.0.1:4173/wechat-minigame/tests/preview.html?test=1&coopPort=' + port);
const health = new URL(process.env.PICTURE_COOP_TEST_HEALTH_URL
  ?? new URL('/health', endpoint?.replace(/^wss:/, 'https:') || 'http://127.0.0.1:' + port));
if (endpoint) url.searchParams.set('coopUrl', endpoint);
assert.deepEqual(await (await fetch(health)).json(), { ok: true });
const browser = await launchBrowser();
const errors = [];
const enableVibration = () => localStorage.setItem('hit-vibration', 'on');
const pulses = page => page.evaluate(() => window.test.vibrations);
try {
  const host = await openPlayer(browser, url.href, errors, enableVibration);
  await completeTutorial(host);
  await selectMode(host, 40);
  await hit(host, 0);
  await waitFound(host, 1);
  await button(host, 'friend');
  await host.waitForFunction(() => window.test.invite);
  assert.equal(await host.evaluate(() => window.test.state.overlay), null);
  const share = await host.evaluate(() => window.test.share);
  assert.equal(share.imageUrl, 'decor/coop-share.jpg');
  assert.match(share.query, /^coop=[A-Za-z0-9_-]{24}$/);
  await button(host, 'friend');
  assert.equal(await host.evaluate(() => window.test.share.query), share.query);
  const guest = await openPlayer(browser, await host.evaluate(() => window.test.invite), errors, enableVibration);
  await waitScreen(guest, 'play');
  assert.equal(await guest.evaluate(() => window.test.state.guest), false);
  await completeTutorial(guest, 0, 'play');
  await guest.waitForFunction(() => window.test.state.guest);
  await waitFound(guest, 1);
  const layout = page => page.evaluate(() => window.test.state.selected.board);
  assert.deepEqual(await layout(host), await layout(guest));
  for (const player of [host, guest]) assert.equal(await player.evaluate(() => window.test.state.round.timeLimit), 480);
  await host.waitForFunction(() => window.test.state.coopToast === '好友 01 来协助了');

  const hostBefore = await pulses(host);
  const guestBefore = await pulses(guest);
  await hit(guest, 1);
  await Promise.all([waitFound(host, 2), waitFound(guest, 2)]);
  assert.deepEqual(await pulses(host), hostBefore);
  assert.deepEqual(await pulses(guest), [...guestBefore, 'light']);
  for (const peer of [host, guest]) assert.equal(await peer.evaluate(() => window.test.playedAudio.at(-1)), 'friend.mp3');
  for (const player of [host, guest]) assert.equal(await player.evaluate(() => window.test.state.profile.clearedMaps.size), 0);
  const beforeHint = await host.evaluate(() => window.test.state.view);
  await button(host, 'hint');
  await Promise.all([waitFound(host, 3), waitFound(guest, 3)]);
  assert.deepEqual(await host.evaluate(() => window.test.state.view), beforeHint);

  const hostBlank = await blankPoint(host);
  const guestBlank = await blankPoint(guest);
  const started = await host.evaluate(() => window.test.state.round.started);
  await guest.waitForTimeout(320);
  for (const [player, point, passes] of [[guest, guestBlank, 1], [host, hostBlank, 0]]) {
    await player.mouse.click(point.clientX, point.clientY);
    await Promise.all([host, guest].map(page => page.waitForFunction(count => (
      window.test.state.round.mistakePasses === count && window.test.state.tapFeedback?.text === '已抵挡这次扣时'
    ), passes)));
    await player.waitForTimeout(320);
  }
  assert.equal(await host.evaluate(() => window.test.state.round.started), started);
  assert.deepEqual(await pulses(host), hostBefore);
  assert.deepEqual(await pulses(guest), [...guestBefore, 'light']);
  await host.mouse.click(hostBlank.clientX, hostBlank.clientY);
  await Promise.all([host, guest].map(page => page.waitForFunction(() => window.test.state.tapFeedback?.penalty)));
  assert.equal(await host.evaluate(() => window.test.state.round.started), started - 10000);
  assert.deepEqual(await pulses(host), [...hostBefore, 'medium']);
  assert.deepEqual(await pulses(guest), [...guestBefore, 'light']);

  await button(host, 'pause');
  await host.waitForFunction(() => window.test.frame.buttons.some(item => item.id === 'coop-leave'));
  await button(host, 'view-reset');
  await host.waitForFunction(() => window.test.state.overlay === null);
  for (let index = 3; index < 39; index++) {
    await hit(host, index);
    if (endpoint) await host.waitForTimeout(55);
  }
  await waitFound(guest, 39);
  const hostBeforeFinish = await pulses(host);
  await hit(guest, 39);
  try {
    await Promise.all([waitFound(host, 40), waitFound(guest, 40)]);
  } catch (error) {
    const progress = await Promise.all([host, guest].map(page => page.evaluate(() => {
      const { screenName, round, coop } = window.test.state;
      return { screenName, found: round?.found.size, phase: coop.phase, message: coop.message };
    })));
    throw new Error('Coop completion did not synchronize: ' + JSON.stringify(progress), { cause: error });
  }
  assert.deepEqual(await pulses(host), hostBeforeFinish);
  assert.deepEqual(await pulses(guest), [...guestBefore, 'light', 'medium']);
  for (const player of [host, guest]) assert.equal(await player.evaluate(() => window.test.state.profile.clearedMaps.size), 1);
  await Promise.all([waitScreen(host, 'result'), waitScreen(guest, 'result')]);
  const seconds = page => page.evaluate(() => {
    const { ended, started } = window.test.state.round;
    return Math.floor((ended - started) / 1000);
  });
  assert.equal(await seconds(host), await seconds(guest));
  await button(host, 'home');
  await waitScreen(host, 'home');
  await guest.waitForFunction(() => window.test.state.coop.phase === 'ended');
  assert.equal(await guest.evaluate(() => window.test.state.screenName), 'result');
  assert.deepEqual(await guest.evaluate(() => window.test.frame.buttons.map(button => button.id)), ['home', 'retry']);
  await button(guest, 'home');
  await waitScreen(guest, 'home');
  assert.equal(await guest.evaluate(() => window.test.state.guest), false);
  await button(guest, 'start');
  await guest.waitForFunction(() => window.test.frame.buttons.some(button => button.id === 'mode:8'));
  assert.ok(!(await guest.evaluate(() => window.test.frame.buttons.map(button => button.id))).includes('mode:60'));
  await button(guest, 'close-overlay');
  if (process.env.PICTURE_COOP_TEST_RANKING === '1') {
    await button(guest, 'ranking');
    await guest.waitForFunction(() => window.test.state.ranking?.rows?.length);
    const guestScore = await guest.evaluate(() => window.test.state.ranking.rows.find(row => row.self));
    await button(host, 'ranking');
    await host.waitForFunction(() => window.test.state.ranking?.rows?.length >= 2);
    const rows = await host.evaluate(() => window.test.state.ranking.rows);
    assert.equal(rows.find(row => row.self).count, guestScore.count);
    assert.equal(rows.find(row => row.self).rank, rows.find(row => row.name === guestScore.name).rank);
    assert.ok(rows.every((row, index) => index === 0 || rows[index - 1].count >= row.count));
  }
  assert.deepEqual(errors, []);
  console.log('PASS: invitation waits for tutorial, shared layout and finds, shared tolerance and penalties, hints and results.'
    + (process.env.PICTURE_COOP_TEST_RANKING === '1' ? ' Local ranking verified.' : ''));
} finally {
  await browser.close();
}
