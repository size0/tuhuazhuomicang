const assert = require('node:assert/strict');
const test = require('node:test');
const { createPublishedMaps, createMapAssets } = require('../src/published-maps');
const { newLevel, levelFromBoard, unclearedScenes, readProfile } = require('../src/rounds');
const bundled = [...require('../assets/levels'), ...require('../assets/reviewed-levels')];
const updatedIntro = bundled.find(level => level.id === 'intro-01');
const publishedIntro = { ...updatedIntro, id: 'intro-27', title: '旧码头' };
const config = { env: 'env', name: 'maps' };
const revision = hex => hex.repeat(64);

test('a published revision replaces a bundled duplicate, keeps referenced boards and removes withdrawn maps from the draw', async () => {
  const existing = { ...publishedIntro, width: 1086, height: 1448, revision: revision('a') };
  const duplicate = { ...updatedIntro, width: 1086, height: 1448, revision: revision('b') };
  const latest = { ...existing, revision: revision('c'), plannedCount: 7, iconColumns: 7, targets: existing.targets.slice(1) };
  const { targets, ...header } = latest;
  const state = new Map([['picture-published-maps-v1', JSON.stringify({ schemaVersion: 1, maps: [existing, duplicate] })]]);
  const requests = [];
  const wx = {
    getStorageSync: key => state.get(key),
    setStorageSync: (key, value) => state.set(key, value),
    cloud: { callFunction(request) {
      requests.push(request.data);
      if (request.data.action === 'publishedIndex') {
        request.success({ result: { status: 200, schemaVersion: 2, maps: [header] } });
      } else {
        request.success({ result: { status: 200, schemaVersion: 1, maps: [latest] } });
      }
    } },
  };
  const library = createPublishedMaps(wx, config, bundled);
  const onlyOld = library.definitions().filter(item => item.id === existing.id);
  const board = newLevel(onlyOld, 8, 'test').board;
  assert.equal(library.canConfirmCompletion, false);
  assert.equal(board.revision, existing.revision);
  assert.equal(library.levels().filter(item => item.id === duplicate.id).length, 1);
  assert.equal(library.levels().find(item => item.id === duplicate.id).revision, duplicate.revision);
  assert.equal(await library.refresh(() => [board]), true);
  assert.equal(library.canConfirmCompletion, true);
  assert.equal(library.levels().find(item => item.id === duplicate.id), undefined);
  assert.equal(library.levels().find(item => item.id === existing.id).revision, latest.revision);
  assert.equal(library.levels().find(item => item.id === existing.id).targets, undefined);
  assert.equal(levelFromBoard(library.definitions(), board).revision, existing.revision);
  assert.ok(!unclearedScenes(library.levels(), 8, new Set([existing.id])).some(item => item.id === existing.id));
  const firstLoad = library.definition(latest.id, latest.revision);
  assert.equal(library.definition(latest.id, latest.revision), firstLoad);
  assert.equal((await firstLoad).targets.length, targets.length);
  const edited = await firstLoad;
  assert.ok(!unclearedScenes([edited], 20).length);
  const editedRound = newLevel([edited], 8, 'variable');
  assert.equal(editedRound.targets.length, 7);
  assert.equal(editedRound.modeCount, 8);
  assert.deepEqual(levelFromBoard([edited], editedRound.board), editedRound);
  assert.equal(levelFromBoard([edited], { ...editedRound.board, items: editedRound.board.items.slice(1) }), null);
  assert.deepEqual(requests, [{ action: 'publishedIndex', variableTargetCounts: true },
    { action: 'publishedDefinition', id: latest.id, revision: latest.revision }]);
  await assert.rejects(library.definition(latest.id, revision('e')), /版本不匹配/);
  wx.cloud.callFunction = request => request.fail(new Error('offline'));
  assert.equal(await library.refresh(() => [board], true), false);
  assert.equal(library.canConfirmCompletion, false);
  assert.equal(library.levels().find(item => item.id === latest.id).revision, latest.revision);
  const offline = createPublishedMaps({ ...wx, cloud: undefined }, config, bundled);
  assert.equal(levelFromBoard(offline.definitions(), board).revision, existing.revision);
  assert.equal((await offline.definition(latest.id, latest.revision)).targets.length, targets.length);
  state.set('picture-profile-v1', JSON.stringify({ clearedMaps: [existing.id] }));
  assert.equal(readProfile(wx, bundled).clearedMaps.has(existing.id), true);
});

test('map assets download once per revision and are written as a complete local file', async () => {
  const files = new Map();
  const file = Buffer.alloc(1600000, 42);
  const chunk = 640 * 1024;
  const seen = [];
  const wx = {
    env: { USER_DATA_PATH: '/map-test' },
    getFileSystemManager: () => ({
      mkdirSync() {},
      readdirSync: () => [],
      statSync: path => ({ size: files.get(path).length }),
      writeFileSync: (path, content) => { files.set(path, Buffer.from(content, 'base64')); },
      appendFileSync: (path, content) => { files.set(path, Buffer.concat([files.get(path), Buffer.from(content, 'base64')])); },
      renameSync: (source, target) => { files.set(target, files.get(source)); files.delete(source); },
      unlinkSync: path => files.delete(path),
    }),
    cloud: { callFunction(request) {
      assert.equal(request.data.action, 'publishedAssetChunk');
      const { offset } = request.data;
      seen.push(offset);
      const part = file.subarray(offset, offset + chunk);
      request.success({ result: { status: 200, size: file.length, bytes: part.length, content: part.toString('base64') } });
    } },
  };
  const assets = createMapAssets(wx, config);
  const key = 'published-maps/intro-27/' + revision('a') + '/player.jpg';
  const first = await assets.source(key);
  assert.ok(files.get(first).equals(file));
  assert.equal(await assets.source(key), first);
  assert.deepEqual(seen, [0, chunk, chunk * 2]);

  const delayed = [];
  wx.cloud.callFunction = request => delayed.push(request);
  const asset = (id, name) => 'published-maps/' + id + '/' + revision('b') + '/' + name;
  const thumb = assets.source(asset('intro-27', 'thumb.jpg'));
  const otherThumb = assets.source(asset('intro-01', 'thumb.jpg'));
  const player = assets.source(asset('intro-03', 'player.jpg'), true);
  assert.deepEqual(delayed.map(({ data }) => data.name), ['thumb.jpg', 'thumb.jpg']);
  assert.equal(assets.source(asset('intro-03', 'player.jpg')), player);
  const icons = assets.source(asset('intro-03', 'icons.png'));
  assert.deepEqual(delayed.map(({ data }) => data.name), ['thumb.jpg', 'thumb.jpg', 'player.jpg', 'icons.png']);
  const finish = request => request.success({ result: { status: 200, size: 1, bytes: 1, content: 'Kg==' } });
  finish(delayed[2]);
  await player;
  finish(delayed[3]);
  finish(delayed[1]);
  finish(delayed[0]);
  await Promise.all([thumb, otherThumb, icons]);

  delayed.length = 0;
  const nextMap = assets.source(asset('intro-04', 'player.jpg'), true);
  const nextIcons = assets.source(asset('intro-04', 'icons.png'), true);
  const visibleThumb = assets.source(asset('intro-04', 'thumb.jpg'));
  assert.deepEqual(delayed.map(({ data }) => data.name), ['player.jpg', 'thumb.jpg']);
  finish(delayed[0]);
  await nextMap;
  assert.equal(delayed[2].data.name, 'icons.png');
  finish(delayed[1]);
  finish(delayed[2]);
  await Promise.all([nextIcons, visibleThumb]);

  delayed.length = 0;
  const priorityThumb = asset('intro-05', 'thumb.jpg');
  const fallbackThumb = asset('intro-06', 'thumb.jpg');
  assets.prepareThumbnails([priorityThumb, fallbackThumb]);
  const priority = assets.source(priorityThumb);
  const fallback = assets.source(fallbackThumb);
  assert.deepEqual(delayed.map(({ data }) => data.action), ['publishedThumbnails']);
  delayed[0].success({ result: { status: 200, thumbnails: [
    { id: 'intro-05', revision: revision('b'), bytes: 1, content: 'Kg==' },
  ] } });
  assert.equal(files.get(await priority).toString('base64'), 'Kg==');
  assert.equal(delayed[1].data.id, 'intro-06');
  assert.equal(delayed[1].data.action, 'publishedAssetChunk');
  finish(delayed[1]);
  assert.equal(files.get(await fallback).toString('base64'), 'Kg==');

  const directCalls = [];
  const cloudOffsets = [];
  const fastAssets = createMapAssets({ ...wx,
    downloadFile(request) {
      directCalls.push(request.url);
      if (request.url.endsWith('/icons.png')) {
        request.fail({ errMsg: 'downloadFile:fail url not in domain list' });
        return;
      }
      files.set(request.filePath, file);
      request.success({ statusCode: 200 });
    },
    cloud: { callFunction(request) {
      const { offset } = request.data;
      cloudOffsets.push(offset);
      const part = file.subarray(offset, offset + chunk);
      request.success({ result: { status: 200, size: file.length, bytes: part.length, content: part.toString('base64') } });
    } },
  }, { ...config, assetOrigin: 'https://maps.example.test/picture-admin' });
  const current = asset('intro-07', 'player.jpg');
  const local = await fastAssets.source(current);
  assert.equal(await fastAssets.source(current), local);
  assert.deepEqual(directCalls, ['https://maps.example.test/picture-admin/api/public/assets/intro-07/' + revision('b') + '/player.jpg']);
  assert.ok(files.get(local).equals(file));
  assert.deepEqual(cloudOffsets, []);

  const fallbackIcons = await fastAssets.source(asset('intro-07', 'icons.png'));
  assert.ok(files.get(fallbackIcons).equals(file));
  assert.deepEqual(cloudOffsets, [0, chunk, chunk * 2]);
  await fastAssets.source(asset('intro-08', 'player.jpg'));
  assert.equal(directCalls.length, 2);
  assert.deepEqual(cloudOffsets, [0, chunk, chunk * 2, 0, chunk, chunk * 2]);
  assert.ok(![...files.keys()].some(path => path.endsWith('.http') || path.endsWith('.part')));
});
