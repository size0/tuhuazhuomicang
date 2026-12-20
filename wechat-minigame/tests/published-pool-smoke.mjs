import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { launchBrowser } from '../../tools/browser.mjs';
import { button, hit, selectMode, waitFound, waitScreen } from './play.mjs';

const require = createRequire(import.meta.url);
const bundled = [...require('../assets/levels'), ...require('../assets/reviewed-levels')];
const { activeCatalogFor, activeModes } = require('../src/rounds');
const { entries: atlas } = require('../assets/album-atlas');
const origin = process.env.PICTURE_MAPS_SOURCE
  ?? 'https://xdw0.cn/picture-admin';
const manifestResponse = await fetch(origin + '/api/public/maps');
assert.equal(manifestResponse.status, 200);
const manifest = await manifestResponse.json();
const published = new Map(manifest.maps.map(map => [map.id, map]));
const index = { status: 200, schemaVersion: 2, maps: manifest.maps.map(
  ({ id, title, difficulty, plannedCount, version, revision, width, height, iconColumns }) =>
    ({ id, title, difficulty, plannedCount, version, revision, width, height, iconColumns })) };
assert.ok(Buffer.byteLength(JSON.stringify(index)) < 1024 * 1024);
const visibleIds = maps => new Set(activeCatalogFor([
  ...bundled.filter(level => level.packageName !== 'reviewed-maps'), ...maps,
], new Set()).map(map => map.id));
const ids = visibleIds(index.maps);
const publishedActive = index.maps.filter(map => ids.has(map.id));
const savedManifest = { ...manifest, maps: manifest.maps.slice(0, 73) };
const atlasCoversScrollTest = publishedActive.length >= 42
  && publishedActive.every(map => atlas[map.id]?.[0] === map.revision);
const chunks = new Map();
const fields = { 'player.jpg': 'artwork', 'thumb.jpg': 'thumb', 'icons.png': 'icons' };
const browser = await launchBrowser();

function fetchAsset({ id, revision }, name) {
  const map = published.get(id);
  assert.equal(revision, map.revision);
  const key = map[fields[name]];
  if (!chunks.has(key)) chunks.set(key, fetch(new URL(key, origin)).then(async response => {
    assert.equal(response.status, 200);
    return Buffer.from(await response.arrayBuffer());
  }));
  return chunks.get(key);
}

function mocks() {
  const files = new Map();
  wx.env = { USER_DATA_PATH: '/game-files' };
  wx.getFileSystemManager = () => ({
    mkdirSync() {},
    statSync(name) { return { size: files.get(name).length }; },
    readdirSync() { return []; },
    writeFileSync(name, content) { files.set(name, atob(content)); },
    appendFileSync(name, content) { files.set(name, files.get(name) + atob(content)); },
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
    unlinkSync(name) { files.delete(name); },
  });
  wx.createImage = () => {
    const asset = new Image();
    const descriptor = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
    Object.defineProperty(asset, 'src', { get: () => descriptor.get.call(asset), set: src => {
      const data = files.get(src);
      const type = src.endsWith('.png') ? 'image/png' : 'image/jpeg';
      descriptor.set.call(asset, data ? 'data:' + type + ';base64,' + btoa(data) : new URL(src, base).href);
    } });
    return asset;
  };
  wx.request = ({ data, success, fail }) => {
    (debug.cloudRequests ??= []).push(data);
    window.gameCloud(data).then(result => success({ statusCode: result.status, data: result }), fail);
  };
  wx.getNetworkType = ({ success }) => success({ networkType: 'wifi' });
}

async function checkLandscapeViewport(page) {
  const readFrame = () => page.evaluate(() => {
    const { frame, state } = window.test;
    return {
      board: frame.board, image: frame.displayed, viewport: frame.viewport,
      overview: frame.buttons.find(item => item.id === 'map-overview'),
      progress: frame.buttons.find(item => item.id === 'inventory'),
      tray: frame.scrollAreas.find(item => item.id === 'tray'), ids: frame.trayIds,
      found: state.round.found.size, passes: state.round.mistakePasses, miss: state.round.lastMiss,
    };
  });
  const screenshots = process.env.EXPERT_VIEWPORT_SCREENSHOTS;
  const phone = await readFrame();
  assert.equal(phone.image.x, phone.board.x);
  assert.equal(phone.ids.length, 8);
  assert.ok(phone.progress.y + phone.progress.height < phone.overview.y);
  if (screenshots) await page.screenshot({ path: resolve(screenshots, 'phone-left.png') });

  const { x, scale } = phone.viewport;
  const drag = async (area, distance) => {
    const startX = x + (area.x + area.width / 2) * scale;
    const startY = (area.y + area.height / 2) * scale;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX - distance * scale, startY, { steps: 4 });
    await page.mouse.up();
  };
  await drag(phone.board, 60);
  await page.waitForFunction(left => window.test.frame.displayed.x < left, phone.image.x);
  if (phone.tray) {
    await drag(phone.tray, phone.tray.step * 3);
    await page.waitForFunction(ids => window.test.frame.trayIds[0] !== ids[0], phone.ids);
  }
  const { overview } = phone;
  await page.mouse.click(x + (overview.x + overview.width * .99) * scale,
    (overview.y + overview.height / 2) * scale);
  await page.waitForFunction(() => {
    const { board, displayed } = window.test.frame;
    return Math.abs(board.x + board.width - displayed.x - displayed.width) < .001;
  });
  const right = await readFrame();
  for (const key of ['board', 'tray', 'progress', 'passes', 'miss', 'found']) assert.deepEqual(right[key], phone[key]);
  if (screenshots) await page.screenshot({ path: resolve(screenshots, 'phone-right.png') });

  const continuedDrag = await page.evaluate(async () => {
    const { frame, hooks } = window.test;
    const { board, viewport } = frame;
    const centerX = viewport.x + (board.x + board.width / 2) * viewport.scale;
    const clientY = (board.y + board.height / 2) * viewport.scale;
    const touches = radius => [-radius, radius].map(dx => ({ clientX: centerX + dx, clientY }));
    const nextFrame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    hooks.TouchStart({ touches: touches(28) });
    hooks.TouchMove({ touches: touches(45) });
    await nextFrame();
    const zoomed = window.test.frame.displayed;
    const [left, right] = touches(45);
    hooks.TouchEnd({ touches: [left], changedTouches: [right] });
    const moved = { ...left, clientX: left.clientX + 50 * viewport.scale };
    hooks.TouchMove({ touches: [moved] });
    await nextFrame();
    const dragged = window.test.frame.displayed;
    hooks.TouchEnd({ touches: [], changedTouches: [moved] });
    return { zoomed, dragged };
  });
  assert.ok(continuedDrag.zoomed.width > right.image.width);
  assert.ok(continuedDrag.dragged.x > continuedDrag.zoomed.x + 25);
  assert.equal(continuedDrag.dragged.width, continuedDrag.zoomed.width);

  const beforeResize = await readFrame();
  const focus = ({ board, image }) => [(board.x + board.width / 2 - image.x) / image.width,
    (board.y + board.height / 2 - image.y) / image.height];
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.waitForFunction(width => window.test.frame.board.width * window.test.frame.viewport.scale > width,
    phone.board.width * scale);
  const tablet = await readFrame();
  focus(tablet).forEach((value, axis) => assert.ok(Math.abs(value - focus(beforeResize)[axis]) < .001));
  assert.ok(Math.abs(tablet.image.height / tablet.board.height - beforeResize.image.height / beforeResize.board.height) < .001);
  assert.ok(tablet.board.width / tablet.image.width > beforeResize.board.width / beforeResize.image.width);
  for (const key of ['ids', 'passes', 'miss', 'found']) assert.deepEqual(tablet[key], beforeResize[key]);
  assert.deepEqual([tablet.passes, tablet.miss, tablet.found], [phone.passes, phone.miss, phone.found]);
  if (screenshots) await page.screenshot({ path: resolve(screenshots, 'tablet-restored.png') });

  await button(page, 'pause');
  await button(page, 'view-reset');
  await page.waitForFunction(() => {
    const { state, frame } = window.test;
    return !state.overlay && frame.displayed?.width <= frame.board.width + .001;
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForFunction(width => window.test.frame.board?.width === width, phone.board.width);
  const restoredFull = await readFrame();
  assert.ok(restoredFull.image.width <= restoredFull.board.width + .001);
  assert.deepEqual(restoredFull.ids, beforeResize.ids);
  console.log('Landscape viewport · pinch-to-drag, resize retention and full-map view · PASS');
}

try {
  for (const { count, label } of activeModes) {
    const map = publishedActive.find(item => item.difficulty === label && item.plannedCount === count)
      ?? publishedActive.find(item => item.difficulty === label);
    assert.ok(map, 'Missing a published test map for ' + count);
    const { id } = map;
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const failures = [];
    let releaseManifest;
    const delayedManifest = new Promise(resolve => { releaseManifest = resolve; });
    let releaseIcons;
    const delayedIcons = new Promise(resolve => { releaseIcons = resolve; });
    page.on('pageerror', error => failures.push(error.message));
    await page.exposeFunction('gameCloud', async data => {
      if (data.action === 'publishedIndex') {
        if (count === 8) await delayedManifest;
        return index;
      }
      if (data.action === 'publishedDefinition') {
        const map = published.get(data.id);
        assert.equal(data.revision, map.revision);
        return { status: 200, schemaVersion: 1, maps: [map] };
      }
      if (data.action === 'publishedThumbnails') {
        const thumbnails = await Promise.all(data.maps.map(async map => {
          const file = await fetchAsset(map, 'thumb.jpg');
          return { ...map, bytes: file.length, content: file.toString('base64') };
        }));
        return { status: 200, thumbnails };
      }
      if (data.action !== 'publishedAssetChunk') return { status: 200 };
      if (count === 8 && data.id === id && data.name === 'icons.png') await delayedIcons;
      const bytes = await fetchAsset(data, data.name);
      const part = bytes.subarray(data.offset, data.offset + 640 * 1024);
      return { status: 200, size: bytes.length, bytes: part.length, content: part.toString('base64') };
    });
    await page.route('**/tests/browser-host.js', async route => {
      const response = await route.fetch();
      await route.fulfill({ response, body: (await response.text()).replace("load('/game');", '(' + mocks + ")();\nload('/game');") });
    });
    await page.addInitScript(({ clearedMaps, savedManifest }) => {
      if (!localStorage.getItem('picture-profile-v1')) {
        localStorage.setItem('picture-profile-v1', JSON.stringify({
          player: 'published-pool-checked-player', tutorialDone: true, clearedMaps,
        }));
        if (savedManifest) localStorage.setItem('picture-published-maps-v1', JSON.stringify(savedManifest));
      }
    }, { clearedMaps: [...ids].filter(other => other !== id),
      savedManifest: count === 8 ? savedManifest : null });
    await page.goto('http://127.0.0.1:4173/wechat-minigame/tests/preview.html?test=1');
    await waitScreen(page, 'home');
    try {
      if (count === 8) {
        await page.waitForFunction(() => window.test.cloudRequests?.some(request => request.action === 'publishedIndex'));
        await button(page, 'album');
        await waitScreen(page, 'album');
        assert.deepEqual(await page.evaluate(() => {
          const { catalogConfirmed, albumCatalogLoading, catalog } = window.test.state;
          return [catalogConfirmed, albumCatalogLoading, catalog.length];
        }), [false, true, visibleIds(savedManifest.maps).size]);
        releaseManifest();
        await page.waitForFunction(({ expected, verifyAtlas }) => {
          const { catalogConfirmed, catalog, albumPreview } = window.test.state;
          return catalogConfirmed && catalog.length === expected
            && (!verifyAtlas || catalog.filter(map => map.thumb.startsWith('published-maps/')).every(map => albumPreview(map.thumb)));
        }, { expected: ids.size, verifyAtlas: atlasCoversScrollTest });
        if (atlasCoversScrollTest) {
          const previewPaths = await page.evaluate(() => {
            const { frame, hooks, state } = window.test;
            const grid = frame.scrollAreas.find(area => area.id === 'album');
            const { x, scale } = frame.viewport;
            const start = { clientX: x + (grid.x + grid.width / 2) * scale, clientY: (grid.y + grid.height / 2) * scale };
            const maps = state.catalog.slice(36, 42);
            hooks.TouchStart({ touches: [start] });
            hooks.TouchMove({ touches: [{ ...start, clientY: start.clientY - grid.height * 3 * scale }] });
            return maps.map(map => map.thumb);
          });
          assert.ok(await page.evaluate(paths => paths.every(src => window.test.state.albumPreview(src)), previewPaths));
          await page.evaluate(() => window.test.hooks.TouchEnd({ touches: [], changedTouches: [] }));
          assert.ok(await page.evaluate(() => !window.test.cloudRequests.some(request =>
            request.action === 'publishedThumbnails' || request.name === 'thumb.jpg')));
        }
        await button(page, 'home');
        await waitScreen(page, 'home');
        await page.waitForFunction(id => window.test.cloudRequests.some(request =>
          request.id === id && request.name === 'player.jpg'), id);
        await button(page, 'start');
        await page.waitForFunction(() => window.test.frame.buttons.some(item => item.id === 'mode:8'), null, { timeout: 2000 });
        await button(page, 'mode:8');
        await page.waitForFunction(() => {
          const { state } = window.test;
          return state.screenName === 'loading' && state.picture(state.selected.artwork);
        });
        assert.equal(await page.evaluate(() => window.test.state.round), null);
        releaseIcons();
        await waitScreen(page, 'play');
        const playerRequests = await page.evaluate(id => window.test.cloudRequests.filter(request =>
          request.id === id && request.name === 'player.jpg' && request.offset === 0).length, id);
        assert.equal(playerRequests, 1);
      } else {
        await button(page, 'album');
        await waitScreen(page, 'album');
        await page.waitForFunction(expected => window.test.state.catalog?.length === expected, ids.size);
        await button(page, 'home');
        await waitScreen(page, 'home');
        await selectMode(page, count, map.plannedCount);
      }
    } catch (error) {
      const state = await page.evaluate(() => ({ screen: window.test?.state?.screenName, overlay: window.test?.state?.overlay,
        buttons: window.test?.frame?.buttons.map(item => item.id) }));
      throw new Error(id + ' ' + JSON.stringify({ state, failures }), { cause: error });
    } finally { releaseManifest(); releaseIcons(); }
    const board = await page.evaluate(() => ({
      id: window.test.state.selected.board.scene, count: window.test.state.selected.targets.length,
      orientation: window.test.state.selected.width > window.test.state.selected.height ? 'landscape' : 'portrait',
    }));
    assert.deepEqual(board, { id, count: map.plannedCount, orientation: map.width > map.height ? 'landscape' : 'portrait' });
    if (board.orientation === 'landscape') await checkLandscapeViewport(page);
    for (let index = 0; index < (count === 8 ? count : 1); index++) await hit(page, index);
    await waitFound(page, count === 8 ? 8 : 1);
    if (count === 20) {
      const saved = await page.evaluate(() => window.test.state.selected.board);
      await page.reload();
      await waitScreen(page, 'home');
      await selectMode(page, count, map.plannedCount);
      await waitFound(page, 1);
      assert.deepEqual(await page.evaluate(() => window.test.state.selected.board), saved);
    }
    if (count === 8) {
      await page.waitForFunction(() => window.test.state.completedMapPool && window.test.frame.displayed);
      assert.equal(await page.evaluate(() => window.test.state.overlay), null);
      await button(page, 'album');
      await waitScreen(page, 'album');
      assert.equal(await page.evaluate(() => window.test.state.profile.clearedMaps.size), ids.size);
      await button(page, 'home');
      await waitScreen(page, 'home');
      await button(page, 'start');
      await page.waitForFunction(() => window.test.state.overlay === 'all-maps');
      await page.evaluate(id => {
        const profile = JSON.parse(localStorage.getItem('picture-profile-v1'));
        profile.clearedMaps = [id];
        localStorage.setItem('picture-profile-v1', JSON.stringify(profile));
      }, id);
      await page.reload();
      await waitScreen(page, 'home');
      await button(page, 'album');
      await waitScreen(page, 'album');
      await page.waitForFunction(expected => window.test.state.catalog?.length === expected, ids.size);
      await page.evaluate(id => {
        const { frame, state, hooks } = window.test;
        const grid = frame.scrollAreas.find(area => area.id === 'album');
        const position = state.catalog.findIndex(map => map.id === id);
        const rowHeight = Math.round((grid.width - 14) / 3 * 1.25) + 7;
        const { x, scale } = frame.viewport;
        const from = { clientX: x + (grid.x + grid.width / 2) * scale, clientY: (grid.y + grid.height / 2) * scale };
        const to = { ...from, clientY: from.clientY - Math.floor(position / 3) * rowHeight * scale };
        hooks.TouchStart({ touches: [from] });
        hooks.TouchMove({ touches: [to] });
        hooks.TouchEnd({ touches: [], changedTouches: [to] });
      }, id);
      await button(page, 'album-map:' + id);
      await page.waitForFunction(() => window.test.state.albumDetail?.status === 'ready');
      assert.equal(await page.evaluate(() => window.test.state.albumDetail.found.size), 8);
    }
    assert.deepEqual(failures, []);
    await page.close();
    console.log(label + ' · ' + map.plannedCount + ' 件 · ' + id + ' · ' + ids.size + ' 张合并后地图 · PASS');
  }
  const offlinePage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  let catalogOnline = false;
  const changed = { ...publishedActive[0], revision: 'b'.repeat(64) };
  const withdrawnId = publishedActive.find(map => map.id !== changed.id && !bundled.some(local => local.id === map.id)).id;
  let withdrawn = false;
  let finishRefresh;
  const delayedRefresh = new Promise(resolve => { finishRefresh = resolve; });
  await offlinePage.exposeFunction('gameCloud', async request => {
    if (!catalogOnline) return { status: 503 };
    if (request.action === 'publishedIndex') {
      if (withdrawn) await delayedRefresh;
      const current = index.maps.map(map => map.id === changed.id ? changed : map)
        .filter(map => !withdrawn || map.id !== withdrawnId);
      return { ...index, maps: current };
    }
    if (request.action === 'publishedAssetChunk' && request.name === 'thumb.jpg' && request.id === changed.id) {
      assert.equal(request.revision, changed.revision);
      const file = await fetchAsset(published.get(changed.id), 'thumb.jpg');
      return { status: 200, size: file.length, bytes: file.length, content: file.toString('base64') };
    }
    return { status: 503 };
  });
  await offlinePage.route('**/tests/browser-host.js', async route => {
    const response = await route.fetch();
    await route.fulfill({ response, body: (await response.text()).replace("load('/game');", '(' + mocks + ")();\nload('/game');") });
  });
  const offlineCleared = new Set([...ids, ...activeCatalogFor(bundled, new Set()).map(map => map.id)]);
  offlineCleared.delete(withdrawnId);
  await offlinePage.addInitScript(clearedMaps => localStorage.setItem('picture-profile-v1', JSON.stringify({
    player: 'unverified-catalog-player', tutorialDone: true, clearedMaps,
  })), [...offlineCleared]);
  await offlinePage.goto('http://127.0.0.1:4173/wechat-minigame/tests/preview.html?test=1');
  await waitScreen(offlinePage, 'home');
  await button(offlinePage, 'start');
  await offlinePage.waitForFunction(() => window.test.state.overlay === 'catalog-error');
  assert.equal(await offlinePage.evaluate(() => window.test.state.catalogConfirmed), false);
  await button(offlinePage, 'home');
  await waitScreen(offlinePage, 'home');
  await button(offlinePage, 'album');
  await waitScreen(offlinePage, 'album');
  await offlinePage.waitForFunction(() => window.test.frame.buttons.some(button => button.id === 'album-refresh'));
  catalogOnline = true;
  await button(offlinePage, 'album-refresh');
  await offlinePage.waitForFunction(id => {
    const entry = window.test.state.catalog.find(map => map.id === id);
    return window.test.state.catalogConfirmed && Boolean(window.test.state.picture(entry?.thumb));
  }, changed.id);
  assert.equal(await offlinePage.evaluate(id => window.test.state.albumPreview(
    window.test.state.catalog.find(map => map.id === id).thumb), changed.id), undefined);
  console.log('Catalog retry and cloud thumbnail fallback for a new revision · PASS');
  const indexCalls = () => offlinePage.evaluate(() => window.test.cloudRequests
    .filter(request => request.action === 'publishedIndex').length);
  const previousCalls = await indexCalls();
  const pull = (distance, waitForRelease) => offlinePage.evaluate(({ distance, waitForRelease }) => {
    const { frame, hooks } = window.test;
    const grid = frame.scrollAreas.find(area => area.id === 'album');
    const { x, scale } = frame.viewport;
    const start = { clientX: x + (grid.x + grid.width / 2) * scale, clientY: (grid.y + 15) * scale };
    const end = { ...start, clientY: start.clientY + distance * scale };
    hooks.TouchStart({ touches: [start] });
    hooks.TouchMove({ touches: [end] });
    if (!waitForRelease) hooks.TouchEnd({ touches: [], changedTouches: [end] });
  }, { distance, waitForRelease });
  await pull(30, false);
  assert.equal(await indexCalls(), previousCalls);
  await pull(95, true);
  await offlinePage.waitForFunction(() => window.test.state.albumPullReady);
  assert.equal(await indexCalls(), previousCalls);
  await offlinePage.evaluate(() => window.test.hooks.TouchCancel());
  await offlinePage.waitForFunction(() => !window.test.state.albumPullReady);
  assert.equal(await indexCalls(), previousCalls);
  withdrawn = true;
  await pull(95, false);
  await offlinePage.waitForFunction(() => window.test.state.albumRefreshStatus === 'loading');
  assert.equal(await indexCalls(), previousCalls + 1);
  await pull(95, false);
  assert.equal(await indexCalls(), previousCalls + 1);
  finishRefresh();
  await offlinePage.waitForFunction(({ id, count }) => window.test.state.albumRefreshStatus === 'done'
    && window.test.state.catalog.length === count - 1 && !window.test.state.catalog.some(map => map.id === id),
  { id: withdrawnId, count: ids.size });
  console.log('Album pull-to-refresh bypasses the cache and removes a withdrawn map · PASS');
  console.log('Public catalog mapped to index · ' + Buffer.byteLength(JSON.stringify(index)) + ' bytes');
} finally { await browser.close(); }
