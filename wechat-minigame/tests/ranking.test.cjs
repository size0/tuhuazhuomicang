const assert = require('node:assert/strict');
const fs = require('node:fs');
const test = require('node:test');
const vm = require('node:vm');
const { collectionRanking } = require('../src/ranking');
const { createFriendsRanking } = require('../src/ranking-friends');

const tag = 'a'.repeat(40);
const collection = { tag, count: 3, hidden: false, rank: 57 };

test('online rank uses only WeChat cloud identity and accepts a position outside the displayed rows', async () => {
  const wx = { cloud: { callFunction(request) {
    assert.deepEqual(request.data, { action: 'collectionRanking' });
    assert.deepEqual(request.config, { env: 'env' });
    request.success({ result: { status: 200, rows: [], profile: collection } });
  } } };
  const config = { env: 'env', name: 'picture-admin' };
  assert.deepEqual(await collectionRanking(wx, 'wss://example.com/coop', { clearedMaps: new Set(['local']) }, config),
    { rows: [], profile: collection });
  wx.cloud.callFunction = request => request.success({ result: { status: 403 } });
  assert.deepEqual(await collectionRanking(wx, null, null, config), { error: true });
});

test('friend data stays on a shared canvas and only publishes after privacy authorisation', () => {
  const messages = [];
  const writes = [];
  const canvas = {};
  let allow;
  const wx = {
    openPrivacyContract(o) { o.success(); },
    requirePrivacyAuthorize: request => { allow = request.success; },
    getOpenDataContext: () => ({ canvas, postMessage: message => messages.push(message) }),
    setUserCloudStorage(request) { writes.push(...request.KVDataList); request.success(); },
  };
  const controller = createFriendsRanking(wx, () => {});
  try {
    controller.update(collection);
    controller.open();
    assert.equal(controller.status, 'loading');
    assert.equal(writes.length, 0);
    allow();
    assert.equal(controller.status, 'ready');
    assert.deepEqual(writes.map(item => item.key), ['mapcount']);
    const sent = JSON.parse(writes[0].value);
    assert.equal(sent.wxgame.score, 3);
    assert.ok(Math.abs(sent.wxgame.update_time - Math.floor(Date.now() / 1000)) <= 1);
    assert.equal(sent.tag, tag);
    controller.update({ ...collection, count: 2 });
    assert.equal(writes.length, 2);
    const list = { x: 20, y: 100, width: 300, height: 200 };
    const mine = { y: 310, height: 40 };
    const ctx = { drawImage(...args) { assert.deepEqual(args, [canvas, 20, 100, 300, 250]); } };
    assert.equal(controller.draw(ctx, list, mine, 40, 2), true);
    assert.equal(canvas.width, 600);
    controller.draw(ctx, list, mine, 40, 2);
    assert.equal(messages.filter(message => message.type === 'open').length, 1);
    controller.scroll(20);
    assert.deepEqual(messages.at(-1), { type: 'scroll', delta: 20 });
    controller.update({ ...collection, hidden: true });
    assert.equal(JSON.parse(writes.at(-1).value).wxgame.score, 0);
  } finally {
    controller.close();
  }
  assert.equal(messages.at(-1).type, 'close');
});

test('subsequent runs only sync without opening the board while saved consent is still valid', () => {
  let needAuthorization = true;
  const writes = [];
  const wx = {
    getStorageSync: key => key === 'picture-friends-ranking-consent-v3' ? tag : undefined,
    requirePrivacyAuthorize() {},
    openPrivacyContract() {},
    getPrivacySetting(request) {
      request.success({ needAuthorization });
      request.complete();
    },
    setUserCloudStorage(request) { writes.push(...request.KVDataList); request.success(); },
  };
  const controller = createFriendsRanking(wx, () => {});
  controller.update(collection);
  assert.equal(writes.length, 0);
  needAuthorization = false;
  controller.update({ ...collection, count: 4 });
  controller.update({ ...collection, count: 4 });
  assert.deepEqual(writes.map(({ key, value }) => [key, JSON.parse(value).wxgame.score]), [['mapcount', 4]]);
});

test('only the WeChat prompt runs, and refusal, timeout and late responses never unlock data', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const requests = [];
  const calls = [];
  const wx = {
    requirePrivacyAuthorize(o) { requests.push(o); },
    getOpenDataContext() { calls.push('context'); return { canvas: {}, postMessage() {} }; },
    setUserCloudStorage(o) { calls.push('write'); o.success(); },
  };
  const board = createFriendsRanking(wx, () => {});
  try {
    board.update(collection);
    board.open();
    board.open();
    assert.equal(requests.length, 1);
    requests[0].fail();
    assert.equal(board.status, 'denied');
    board.open();
    board.close();
    requests[1].success();
    assert.equal(board.status, 'idle');
    board.open();
    t.mock.timers.tick(60001);
    requests[2].success();
    assert.equal(board.status, 'denied');
    assert.deepEqual(calls, []);
    board.open();
    requests[3].success();
    assert.deepEqual(calls, ['context', 'write']);
    board.close();
    wx.getPrivacySetting = o => o.success({ needAuthorization: true });
    board.open(true);
    assert.equal(board.status, 'denied');
    assert.equal(requests.length, 4);
  } finally { board.close(); }
});

test('missing or throwing native authorisation API blocks the friend context', () => {
  for (const api of [undefined, () => { throw Error('offline'); }]) {
    let reads = 0;
    const board = createFriendsRanking({
      requirePrivacyAuthorize: api, getOpenDataContext() { reads++; },
    }, () => {});
    board.open();
    assert.equal(board.status, api ? 'denied' : 'unavailable');
    assert.equal(reads, 0);
    board.close();
  }
});

test('a delayed background consent check cannot override the native refusal', () => {
  const checks = [];
  const writes = [];
  const wx = {
    getStorageSync: () => tag,
    getPrivacySetting: o => checks.push(o),
    requirePrivacyAuthorize: o => o.fail(),
    getOpenDataContext() {},
    setUserCloudStorage: o => writes.push(o),
  };
  const board = createFriendsRanking(wx, () => {});
  board.update(collection);
  checks.shift().success({ needAuthorization: false });
  board.update({ ...collection, count: 4 });
  board.open();
  writes[0].success();
  checks.shift().success({ needAuthorization: false });
  assert.equal(board.status, 'denied');
  board.close();
  board.update({ ...collection, count: 5 });
  assert.equal(checks.length, 0);
  assert.equal(writes.length, 1);
});

test('the open data domain distinguishes an undeclared scope from a player refusal', () => {
  const texts = [];
  const ctx = new Proxy({ fillText: value => texts.push(value) }, {
    get: (target, property) => target[property] ?? (() => {}),
  });
  let receive;
  let error = { errno: 1026, errMsg: 'getFriendCloudStorage:fail please go to mp to announce your privacy usage' };
  const wx = {
    getSharedCanvas: () => ({ getContext: () => ctx }),
    onMessage: callback => { receive = callback; },
    getFriendCloudStorage: options => options.fail(error),
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../open-data/index.js'), 'utf8'), { wx });
  const view = { debug: true, width: 300, height: 250, listHeight: 200, mineY: 210, mineHeight: 40, rowHeight: 40, scale: 2 };
  receive({ type: 'open', view, profile: collection });
  assert.ok(texts.includes('微信 1026 · 需核对后台隐私声明'));
  texts.length = 0;
  receive({ type: 'open', view: { ...view, debug: false }, profile: collection });
  assert.ok(texts.includes('好友榜暂未开放，请先查看全国榜'));
  assert.ok(!texts.some(text => text.includes('1026')));
  error = { errno: 104 };
  receive({ type: 'open', view, profile: collection });
  assert.ok(texts.includes('未获得微信授权，点击好友榜重试'));
});

test('open data context preserves old scores, renders tied ranks and ignores an old read after closing', () => {
  const texts = [];
  const ctx = new Proxy({ fillText: (text, x, y) => texts.push({ text, x, y }) }, {
    get: (target, property) => target[property] ?? (() => {}),
  });
  let dispatch;
  let read;
  const wx = {
    getSharedCanvas: () => ({ width: 600, height: 500, getContext: () => ctx }),
    getFriendCloudStorage: request => {
      assert.deepEqual(Array.from(request.keyList), ['mapcount', 'picture_maps_v1']);
      read = request.success;
    },
    onMessage: listener => { dispatch = listener; },
  };
  vm.runInNewContext(fs.readFileSync(require.resolve('../open-data/index.js'), 'utf8'), { wx });
  const view = { width: 300, height: 250, listHeight: 200, mineY: 210, mineHeight: 40, rowHeight: 40, scale: 2 };
  dispatch({ type: 'open', view, profile: { ...collection, count: 4 } });
  const user = (nickname, tag, count) => ({ nickname, KVDataList: [{ key: 'picture_maps_v1', value: JSON.stringify({ tag, count }) }] });
  const both = user('微信好友乙', 'c'.repeat(40), 5);
  both.KVDataList.push({ key: 'mapcount', value: JSON.stringify({ wxgame: { score: 4 }, tag: 'c'.repeat(40) }) });
  const hidden = user('已隐藏好友', 'd'.repeat(40), 8);
  hidden.KVDataList.push({ key: 'mapcount', value: JSON.stringify({ wxgame: { score: 0 }, tag: 'd'.repeat(40) }) });
  const data = [user('微信好友甲', 'b'.repeat(40), 5), both, hidden, user('本人成绩旧记录', tag, 3)];
  read({ data });
  assert.deepEqual(texts.filter(({ x, y }) => x === 31.5 && y <= 100).map(({ text }) => text), ['1', '2', '2']);
  assert.ok(texts.some(({ text }) => text === '微信好友甲'));
  assert.ok(!texts.some(({ text }) => text === '已隐藏好友'));
  dispatch({ type: 'close' });
  const drawn = texts.length;
  read({ data });
  assert.equal(texts.length, drawn);
});
