import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { launchBrowser } from '../../tools/browser.mjs';
import { hit, selectMode, waitFound, waitScreen } from '../../wechat-minigame/tests/play.mjs';
import { createServer } from '../server.mjs';
import reviewedLevels from '../../wechat-minigame/assets/reviewed-levels.js';

const directory = await mkdtemp(path.join(os.tmpdir(), 'picture-map-admin-browser-'));
const preview = process.env.MAP_GAME_PREVIEW_ORIGIN || 'http://127.0.0.1:4173';
const server = await createServer({ dataDirectory: directory, telemetryOrigin: preview });
const browser = await launchBrowser();
try {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const sample = { ...reviewedLevels.find(level => level.id === 'intro-01') };
  const files = await Promise.all(['artwork', 'thumb', 'icons'].map(async key => {
    const file = sample[key];
    const name = path.basename(file);
    sample[key] = name;
    return { name, mimeType: name.endsWith('.png') ? 'image/png' : 'image/jpeg',
      buffer: await readFile(path.resolve(import.meta.dirname, '../../wechat-minigame', file)) };
  }));
  const page = await browser.newPage({ viewport: { width: 1320, height: 900 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  let resumeLibrary;
  const pendingLibrary = new Promise(resolve => { resumeLibrary = resolve; });
  await page.route('**/api/admin/maps', async route => {
    await pendingLibrary;
    await route.continue();
  }, { times: 1 });
  await page.goto(origin);
  await page.getByText('正在加载关卡库…', { exact: true }).waitFor();
  resumeLibrary();
  await page.getByText('暂无地图', { exact: true }).waitFor();
  await page.getByRole('button', { name: '导入关卡包' }).click();
  await page.locator('#files').setInputFiles([...files,
    { name: 'level.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(sample)) }]);
  await page.locator('#map-title').filter({ hasText: '雨后小站' }).waitFor();
  assert.equal(await page.locator('#total').innerText(), '1 张');
  await page.getByLabel('按难度筛选').selectOption({ label: '简单' });
  assert.equal(await page.locator('#total').innerText(), '0 张');
  await page.getByLabel('按难度筛选').selectOption({ label: '入门' });
  assert.equal(await page.locator('#total').innerText(), '1 张');
  const search = page.getByRole('searchbox', { name: '搜索地图' });
  await search.fill('不存在的地图');
  assert.equal(await page.locator('#total').innerText(), '0 张');
  await search.fill('小站');
  assert.equal(await page.locator('#total').innerText(), '1 张');
  await search.clear();
  await page.getByLabel('按难度筛选').selectOption('');
  assert.equal(await page.locator('#total').innerText(), '1 张');
  const selectedMap = page.locator('.map-card');
  await selectedMap.evaluate(button => { button.dataset.testPreserved = 'true'; });
  await page.locator('#show-all').uncheck();
  await selectedMap.click();
  await page.waitForFunction(() => document.querySelector('#show-all').checked);
  await page.waitForFunction(() => {
    const image = document.querySelector('#artwork');
    return image.complete && image.naturalWidth === 1086;
  });
  assert.equal(await selectedMap.getAttribute('data-test-preserved'), 'true');
  assert.equal(await page.locator('#marks polygon').count(), 8);
  await page.locator('#show-all').uncheck();
  assert.equal(await page.locator('#marks polygon').count(), 0);
  await page.getByRole('button', { name: /茶杯/ }).click();
  assert.equal(await page.locator('#marks .selected polygon').count(), 1);
  await page.getByRole('button', { name: '放大', exact: true }).click();
  assert.equal(await page.locator('#fit').innerText(), '150%');
  assert.deepEqual((await (await page.request.get(origin + '/api/public/maps')).json()).maps, []);
  await page.getByRole('button', { name: '发布地图' }).click();
  await page.getByText('地图已发布，可以在发布清单中查看。').waitFor();
  const [published] = (await (await page.request.get(origin + '/api/public/maps')).json()).maps;
  assert.equal(published.id, 'intro-01');
  const removed = [published.targets[2], published.targets[4]];
  for (const target of removed) await page.getByRole('checkbox', { name: '勾选' + target.label, exact: true }).check();
  page.once('dialog', confirmation => confirmation.accept());
  const deletion = page.waitForRequest(request => request.url().endsWith('/remove') && request.method() === 'POST');
  await page.getByRole('button', { name: '批量删除（2 件）' }).click();
  await page.getByText('已删除选中的 2 件藏品，草稿剩余 6 件藏品。').waitFor();
  const targetIds = removed.map(target => target.id);
  assert.deepEqual((await deletion).postDataJSON(), { revision: published.revision, targetIds });
  assert.equal(await page.locator('#marks polygon').count(), 6);
  assert.equal(await page.locator('#target-list button').count(), 6);
  const { draft } = await (await page.request.get(origin + '/api/admin/maps/' + published.id)).json();
  assert.equal(draft.targets.some(target => targetIds.includes(target.id)), false);
  const iconMatches = await page.evaluate(async ([previous, updated]) => {
    async function tile(url, index) {
      const img = await createImageBitmap(await (await fetch(url)).blob());
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 96;
      canvas.getContext('2d').drawImage(img, index * 96, 0, 96, 96, 0, 0, 96, 96);
      img.close();
      return canvas.toDataURL();
    }
    return await tile(previous, 3) === await tile(updated, 2)
      && await tile(previous, 5) === await tile(updated, 3);
  }, [published.icons, draft.icons]);
  assert.equal(iconMatches, true);
  assert.equal((await (await page.request.get(origin + '/api/public/maps')).json()).maps[0].plannedCount, 8);
  await page.getByRole('button', { name: '发布更新', exact: true }).click();
  await page.getByText('地图已发布，可以在发布清单中查看。').waitFor();
  const [map] = (await (await page.request.get(origin + '/api/public/maps')).json()).maps;
  assert.equal(map.plannedCount, 6);

  const mini = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  mini.on('pageerror', error => errors.push(error.message));
  const entry = Object.fromEntries(Object.entries(map).map(([key, value]) =>
    [key, ['artwork', 'thumb', 'icons'].includes(key) ? new URL(value, origin).href : value]));
  await mini.route('**/wechat-minigame/assets/levels.js', route => route.fulfill({
    contentType: 'application/javascript', body: 'module.exports = ' + JSON.stringify([entry]) + ';',
  }));
  await mini.addInitScript(level => localStorage.setItem('picture-profile-v1', JSON.stringify({
    player: 'map-admin-browser-playtest', tutorialDone: true, clearedMaps: [],
    runs: { 8: { status: 'playing', found: [], hints: 3, elapsedMs: 0,
      telemetryId: 'map-admin-browser-fixture-run',
      board: { scene: level.id, version: level.version, revision: level.revision, items: level.targets.map(target => target.id) } } },
  })), entry);
  await mini.goto(preview + '/wechat-minigame/tests/preview.html?test=1&statsPort=' + server.address().port);
  await waitScreen(mini, 'home');
  await selectMode(mini, 8, 6);
  await mini.waitForFunction(level => window.test.state.selected.board.scene === level.id
    && window.test.state.picture(level.artwork) && window.test.state.picture(level.icons), entry);
  const finish = mini.waitForResponse(response => response.url().endsWith('/api/game/events')
    && response.request().method() === 'POST' && response.request().postDataJSON().event === 'complete');
  for (let i = 0; i < map.plannedCount; i++) await hit(mini, i);
  await waitFound(mini, 6);
  assert.equal(await mini.evaluate(() => window.test.state.round.status), 'completed');
  assert.equal((await finish).status(), 200);

  await page.getByRole('button', { name: '地图数据' }).click();
  const played = page.getByRole('row').filter({ hasText: '雨后小站' });
  await played.getByText('100.0%').waitFor();
  assert.equal(await page.locator('#analytics-body tr').count(), 1);
  assert.match(await played.innerText(), /\d\d:\d\d\.\d{3}/);
  await page.getByLabel('地图来源').selectOption('built-in');
  const builtIn = page.getByRole('row').filter({ hasText: '老街杂货铺' });
  await builtIn.getByText('专家', { exact: true }).waitFor();
  assert.equal(await builtIn.count(), 1);
  await page.getByRole('button', { name: '排行榜' }).click();
  await page.getByText('map-admin-browser-playtest', { exact: true }).waitFor();
  await page.getByLabel('筛选地图').selectOption('intro-01');
  await page.getByRole('columnheader', { name: '最快用时' }).waitFor();
  await page.getByRole('button', { name: '用户管理' }).click();
  await page.getByRole('button', { name: '编辑', exact: true }).click();
  await page.getByLabel('后台备注').fill('浏览器验收玩家');
  await page.getByLabel('从排行榜隐藏').check();
  await page.getByRole('button', { name: '保存', exact: true }).click();
  await page.getByText('浏览器验收玩家', { exact: true }).waitFor();
  await page.getByRole('button', { name: '排行榜' }).click();
  await page.getByText('暂无上榜成绩').waitFor();
  await page.getByRole('button', { name: '地图管理' }).click();

  page.once('dialog', confirmation => confirmation.accept());
  await page.getByRole('button', { name: '撤下', exact: true }).click();
  await page.getByText('地图已从发布清单撤下，素材保留在关卡库。').waitFor();
  assert.deepEqual((await (await page.request.get(origin + '/api/public/maps')).json()).maps, []);
  assert.equal((await page.request.get(entry.artwork)).status(), 404);

  const removeMap = page.getByRole('button', { name: '删除地图', exact: true });
  page.once('dialog', confirmation => confirmation.dismiss());
  await removeMap.click();
  assert.equal(await page.locator('#total').innerText(), '1 张');
  page.once('dialog', confirmation => confirmation.accept());
  await removeMap.click();
  await page.getByText('已删除地图「雨后小站」。', { exact: true }).waitFor();
  assert.equal(await page.locator('#total').innerText(), '0 张');
  assert.equal(await page.locator('#editor').isHidden(), true);
  await page.reload();
  await page.getByText('暂无地图', { exact: true }).waitFor();

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
  console.log('PASS: 导入 · 预览 · 批量删除藏品 · 核对图集 · 发布 · 游戏通关与统计 · 撤下 · 删除地图');
} finally {
  await browser.close();
  await new Promise(resolve => server.close(resolve));
  await rm(directory, { recursive: true, force: true });
}
