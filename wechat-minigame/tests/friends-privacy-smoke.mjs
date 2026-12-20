import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { launchBrowser } from '../../tools/browser.mjs';
import { button, completeTutorial, waitScreen } from './play.mjs';

const browser = await launchBrowser();
try {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(6000);
  const origin = 'http://127.0.0.1:4173';
  await page.route('**/*', route => route.request().url().startsWith(origin + '/') ? route.continue() : route.abort());
  await page.goto(origin + '/wechat-minigame/tests/preview.html?test=1');
  await completeTutorial(page);
  await page.evaluate(source => {
    const canvas = document.createElement('canvas');
    let receive;
    const calls = test.calls = [];
    new Function('wx', source)({
      getSharedCanvas: () => canvas,
      onMessage: handler => { receive = handler; },
      getFriendCloudStorage: o => { calls.push('read'); o.success({ data: [] }); },
    });
    Object.assign(test.wx, {
      openPrivacyContract: () => { calls.push('unexpected guide'); },
      requirePrivacyAuthorize: o => { calls.push('auth'); test.request = o; },
      getOpenDataContext: () => ({ canvas, postMessage: message => receive(message) }),
    });
  }, await readFile(new URL('../open-data/index.js', import.meta.url), 'utf8'));
  const click = id => button(page, id);
  const status = value => page.waitForFunction(expected => test.state.friendRankStatus === expected, value);
  const calls = () => page.evaluate(() => test.calls);
  const ids = () => page.evaluate(() => test.frame.buttons.map(b => b.id));
  await click('ranking');
  await waitScreen(page, 'ranking');
  await click('ranking-friends');
  await status('loading');
  assert.ok(!(await ids()).some(id => id.startsWith('privacy-')));
  assert.deepEqual(await calls(), ['auth']);
  await page.evaluate(() => test.request.fail());
  await status('denied');
  await click('ranking-friends');
  await status('loading');
  await click('ranking-national');
  await status('idle');
  await page.evaluate(() => test.request.success());
  assert.deepEqual(await calls(), ['auth', 'auth']);
  await click('ranking-friends');
  await status('loading');
  await page.evaluate(() => test.request.success());
  await status('ready');
  assert.deepEqual(await calls(), ['auth', 'auth', 'auth', 'read']);
  await click('home');
  await waitScreen(page, 'home');
  assert.deepEqual(errors, []);
  console.log('Friends privacy smoke passed');
} finally {
  await browser.close();
}
