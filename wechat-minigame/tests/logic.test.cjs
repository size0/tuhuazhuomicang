const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const levels = require('../assets/levels');
const { pointInPolygon, resolveTargetTap, createRound, remaining, applyMiss } = require('../src/logic');
const { makeRenderer, layoutFor, fitImage, minimumZoom, clampView, centerMapView } = require('../src/draw');

test('bundled targets match the native images and planned counts', () => {
  assert.deepEqual(levels.map(level => [level.targets.length, level.plannedCount]), [[8, 8], [15, 15], [40, 40]]);
  for (const level of levels) {
    for (const asset of [level.artwork, level.thumb, level.icons]) {
      assert.ok(fs.statSync(path.resolve(__dirname, '..', asset)).size > 0);
    }
    for (const target of level.targets) {
      assert.equal(pointInPolygon(...target.hint, target.points), true);
    }
  }
  assert.equal(new Set(levels.flatMap(level => level.targets.map(target => target.id))).size, 63);
});

test('fit keeps the source aspect ratio and clamping never exposes a gap when enlarged', () => {
  for (const board of [{ x: 14, y: 106, width: 362, height: 550 }, { x: 14, y: 106, width: 292, height: 350 }]) {
    const image = fitImage(board);
    assert.equal(image.width / image.height, .75);
    for (const direction of [-1, 1]) {
      const view = clampView({ zoom: 3, x: direction * 10000, y: direction * 10000 }, board);
      assert.ok(image.x + view.x <= board.x);
      assert.ok(image.x + view.x + image.width * view.zoom >= board.x + board.width);
      assert.ok(image.y + view.y <= board.y);
      assert.ok(image.y + view.y + image.height * view.zoom >= board.y + board.height);
    }
  }
});

test('round countdown stops at zero and freezes at the recorded end time', () => {
  const round = createRound(levels[0], 10000);
  assert.equal(remaining(round, 10000 + 7000), 293);
  assert.equal(remaining(round, 10000 + 400000), 0);
  round.ended = 17000;
  assert.equal(remaining(round, 10000 + 400000), 293);
});

test('the play header shows remaining time and leaves the tutorial untimed', () => {
  const labels = [];
  const ctx = new Proxy({}, { get: (_, key) => key === 'fillText' ? value => labels.push(value) : () => {} });
  const render = makeRenderer(ctx);
  const level = levels[0];
  const state = { width: 390, height: 844, top: 28, headerHeight: 36, bottom: 20, screenName: 'play',
    levels, selected: level, round: createRound(level, 10000), view: { zoom: 1, x: 0, y: 0 }, offsets: {}, picture: () => null };
  for (const [now, label] of [[10000, '剩余 05:00'], [17000, '剩余 04:53'], [310000, '剩余 00:00']]) {
    labels.length = 0;
    render({ ...state, now });
    assert.ok(labels.includes(label));
  }
  labels.length = 0;
  const tutorial = { ...level, tutorial: true, timeLimit: null };
  render({ ...state, selected: tutorial, round: createRound(tutorial, 10000), now: 10000 });
  assert.ok(labels.includes('不限时'));
});

test('the full image is reachable when zooming out from the picture-fill layout', () => {
  const board = { x: 56, y: 110, width: 328, height: 590 };
  const fitted = fitImage(board);
  const zoom = minimumZoom(board);
  assert.ok(zoom < 1);
  const view = clampView({ zoom, x: 0, y: 0 }, board);
  assert.ok(Math.abs(fitted.x + view.x - board.x) < 1e-8);
  assert.ok(fitted.height * view.zoom < board.height);
});

test('map headings fit between the laurels even when the banner art is limited by height', () => {
  const titles = [];
  const canvas = {
    measureText(label) {
      const size = Number.parseFloat(this.font.split(' ')[1]);
      const glyphWidth = Math.round(size / 1.1) * 1.1;
      return { width: Array.from(label).reduce((sum, character) => sum + (/[\u4e00-\u9fff]/.test(character) ? 1 : .35), 0) * glyphWidth };
    },
    fillText(label, x, y, maxWidth) {
      if (/^(专家|旧机库风筝|特别长的地图)/.test(label)) {
        titles.push({ label, font: this.font, maxWidth, measured: this.measureText(label).width, y });
      }
    },
  };
  const render = makeRenderer(new Proxy(canvas, { get: (target, key) => target[key] ?? (() => {}) }));
  for (const width of [320, 390, 520]) {
    const height = width === 320 ? 568 : 844;
    const bannerHeight = Math.min(height < 740 ? 44 : 51, width * .124);
    const drawnWidth = Math.min(width * .68, bannerHeight * 677 / 139);
    const titleCase = (title, withArt = true) => {
      const selected = { ...levels[0], title, difficulty: '专家' };
      render({ width, height, top: 28, headerHeight: 36, bottom: 20, screenName: 'play',
        levels, selected, round: createRound(selected, 2000), view: { zoom: 1, x: 0, y: 0 }, offsets: {}, now: 2000,
        picture: path => withArt && path === 'home-art/play-plaque.png' ? { width: 692, height: 224 } : null });
      return titles.splice(0);
    };
    const [short] = titleCase('林间');
    assert.equal(short.label, '专家 · 林间');
    assert.equal(parseFloat(short.font.split(' ')[1]), Math.min(23, bannerHeight * .46));
    const longTitle = '旧机库风筝与风力工坊';
    const lines = titleCase(longTitle);
    const long = lines.at(-1);
    assert.equal(long.label, lines.length === 1 ? '专家 · ' + longTitle : longTitle);
    assert.ok(long.maxWidth < drawnWidth * .70);
    assert.ok(long.measured <= long.maxWidth);
    assert.ok(parseFloat(long.font.split(' ')[1]) < parseFloat(short.font.split(' ')[1]));
    const [difficulty, overflow] = titleCase('特别长的地图名称'.repeat(9));
    assert.equal(difficulty.label, '专家');
    assert.ok(difficulty.y < overflow.y);
    assert.match(overflow.label, /…$/);
    assert.ok(overflow.measured <= overflow.maxWidth);
    assert.equal(parseFloat(overflow.font.split(' ')[1]), 13);
    assert.match(titleCase('特别长的地图名称'.repeat(9), false)[0].label, /…$/);
  }
});

test('eight inline targets keep the centered, undistorted board and play tools reachable on a small screen', () => {
  const ctx = new Proxy({}, { get: () => () => {} });
  const render = makeRenderer(ctx);
  for (const count of [8, 20, 40, 60]) {
    const selected = { ...levels[0], mistakePasses: 2, targets: Array.from({ length: count }, (_, i) => ({ id: String(i), label: String(i) })) };
    const state = { width: 320, height: 568, top: 32, headerHeight: 36, bottom: 20, screenName: 'play',
      levels: [selected], selected, round: createRound(selected, 2000), view: { zoom: 1, x: 0, y: 0 },
      offsets: { catalog: 0 }, picture: () => null, now: 2000 };
    const { board, buttons, scrollAreas, trayIds, skills } = render(state);
    assert.deepEqual(trayIds, selected.targets.slice(0, 8).map(target => target.id));
    assert.ok(Math.abs(board.x * 2 + board.width - state.width) < 1e-8);
    assert.equal(board.width / board.height, .75);
    assert.deepEqual(scrollAreas.map(area => area.id), count > 8 ? ['tray'] : []);
    if (count > 8) assert.ok(scrollAreas[0].maxOffset > 0);
    assert.ok(trayIds.every(id => buttons.some(button => button.id === 'tray:' + id)));
    const tools = buttons.filter(button => ['hint', 'friend', 'mistake-pass'].includes(button.id));
    assert.deepEqual(tools.map(button => button.id), ['hint', 'friend']);
    const shield = skills.find(item => item.id === 'tolerance');
    assert.deepEqual(skills.map(item => item.id), ['hint', 'friend', 'tolerance']);
    assert.equal(shield.y, tools[0].y);
    assert.ok(shield.x > tools[1].x + tools[1].width && shield.x + shield.width <= state.width);
    assert.ok(!buttons.some(button => button.id === 'tolerance'));
    const checklist = buttons.find(button => button.id === 'inventory');
    assert.ok(checklist.y + checklist.height <= board.y);
    assert.ok(board.height > 200);
    assert.ok(tools.every(button => button.y >= board.y + board.height + 45 && button.y + button.height <= state.height - state.bottom));
    const list = render({ ...state, overlay: 'inventory' });
    assert.equal(list.scrollAreas[0].id, 'catalog');
    if (count >= 40) assert.ok(list.scrollAreas[0].maxOffset > 0);
  }
});

test('a landscape expert scene fills the play area, starts at the left and shows more on a tablet', () => {
  const ctx = new Proxy({}, { get: () => () => {} });
  const render = makeRenderer(ctx);
  const selected = {
    ...levels[0], width: 1914, height: 822,
    targets: Array.from({ length: 60 }, (_, i) => ({ id: String(i), label: String(i) })),
  };
  const state = { screenName: 'play', levels: [selected], selected, round: createRound(selected, 2000),
    now: 2000, view: { zoom: 1, x: 0, y: 0 }, offsets: {}, initializeMapView: true,
    picture: path => path === selected.artwork ? selected : null };
  const shares = [];
  for (const [width, height] of [[390, 844], [820, 1180]]) {
    const layout = layoutFor({ width, height, top: 28, headerHeight: 38, bottom: 28, homeTop: 66 });
    const { board, buttons, displayed, initialMapView, scrollAreas, trayIds } = render({ ...state, ...layout });
    assert.ok(board.height > layout.height * .5);
    assert.ok(Math.abs(board.x - displayed.x) < 1e-8);
    assert.ok(Math.abs(board.height - displayed.height) < 1e-8);
    assert.ok(Math.abs(displayed.width / displayed.height - 1914 / 822) < 1e-8);
    const overview = buttons.find(button => button.id === 'map-overview');
    assert.ok(overview.y + overview.height < board.y);
    assert.ok(Math.abs(overview.x + overview.width - board.x - board.width) < 1e-8);
    const tray = scrollAreas.find(area => area.id === 'tray');
    assert.ok(tray.y > board.y + board.height && tray.maxOffset > 0);
    assert.equal(trayIds.length, 8);
    const right = centerMapView(board, initialMapView.zoom, 1, .5);
    const base = fitImage(board);
    assert.ok(Math.abs(base.x + right.x + displayed.width - board.x - board.width) < 1e-8);
    shares.push(board.width / displayed.width);
  }
  assert.ok(shares[0] > .27 && shares[0] < .38);
  assert.ok(shares[1] > shares[0] + .1);
});

test('a zoomed expert map skips offscreen outlines and reuses the small panorama', () => {
  const scene = { width: 1914, height: 822 };
  const sources = [];
  let outlines = 0;
  let preparations = 0;
  const ctx = new Proxy({
    drawImage(image) { sources.push(image); },
    stroke() { if (this.strokeStyle === '#075ee8') outlines++; },
  }, { get: (target, key) => target[key] ?? (() => {}) });
  const render = makeRenderer(ctx, () => ({
    getContext: () => ({ drawImage: () => preparations++ }),
  }));
  const selected = { ...levels[0], ...scene, targets: Array.from({ length: 60 }, (_, i) => {
    const x = i < 8 ? .1 : .85;
    return { id: String(i), label: String(i), points: [[x, .45], [x + .02, .45], [x, .47]] };
  }) };
  const round = createRound(selected, 2000);
  for (const target of selected.targets.slice(0, 45)) round.found.add(target.id);
  const state = { width: 390, height: 844, top: 28, headerHeight: 38, bottom: 28, homeTop: 66,
    screenName: 'play', levels: [selected], selected, round, now: 2000, offsets: {},
    view: { zoom: 1, x: 0, y: 0 }, initializeMapView: true, displayDensity: 2,
    picture: path => path === selected.artwork ? scene : null };
  const first = render(state);
  const overview = first.buttons.find(button => button.id === 'map-overview');
  const thumbnail = sources[1];
  assert.equal(outlines, 8);
  assert.equal(preparations, 1);
  assert.deepEqual(sources, [scene, thumbnail]);
  assert.notEqual(thumbnail, scene);
  assert.equal(thumbnail.width, Math.round(overview.width * 2));
  assert.equal(thumbnail.height, Math.round(overview.height * 2));

  const rightView = centerMapView(first.board, first.initialMapView.zoom, 1, .5);
  sources.length = 0;
  outlines = 0;
  const panned = { ...state, initializeMapView: false, view: rightView };
  render(panned);
  assert.equal(outlines, 37);
  assert.equal(preparations, 1);
  assert.deepEqual(sources, [scene, thumbnail]);
  render({ ...panned, displayDensity: 3 });
  assert.equal(preparations, 2);
  assert.notEqual(sources.at(-1), thumbnail);

  let rejectedCanvasDraws = 0;
  const fallback = makeRenderer(new Proxy({
    drawImage(image) {
      if (image === scene) return;
      rejectedCanvasDraws++;
      throw new Error('Canvas sources unsupported');
    },
  }, { get: (target, key) => target[key] ?? (() => {}) }), () => ({
    getContext: () => ({ drawImage() {} }),
  }));
  for (let i = 0; i < 2; i++) {
    assert.ok(fallback(state).buttons.some(button => button.id === 'map-overview'));
  }
  assert.equal(rejectedCanvasDraws, 1);
});

test('a misclick automatically spends one remaining pass before costing ten seconds', () => {
  const level = { ...levels[0], mistakePasses: 2 };
  const round = createRound(level, 10000);
  assert.equal(applyMiss(round, 10000), 'protected');
  assert.equal(round.mistakePasses, 1);
  assert.equal(applyMiss(round, 10000), 'protected');
  assert.equal(round.mistakePasses, 0);
  assert.equal(remaining(round, 10000), level.timeLimit);
  assert.equal(applyMiss(round, 10000), 'penalty');
  assert.equal(remaining(round, 10000), level.timeLimit - 10);
  assert.equal(round.mistakePasses, 0);
  const tutorial = createRound({ ...level, timeLimit: null }, 10000);
  assert.equal(applyMiss(tutorial, 10000), null);
  assert.equal(tutorial.mistakePasses, 2);
});

test('tap tolerance stays in screen pixels, protects nearby repeats and does not guess between objects', () => {
  const rectangle = (id, left) => ({ id, points: [[left, .3], [left + .04, .3], [left + .04, .36], [left, .36]] });
  const first = rectangle('first', .3);
  const second = rectangle('second', .37);
  const inactive = [rectangle('unused', .7)];
  const phone = { width: 360, height: 480 };
  const found = new Set();
  const tap = (x, size = phone) => resolveTargetTap(x, .33, [first, second], found, inactive, size);
  assert.deepEqual(tap(.29), { kind: 'hit', target: first, snapped: true });
  assert.equal(tap(.29, { width: 720, height: 960 }).kind, 'miss');
  assert.equal(tap(.355).kind, 'ignore');
  assert.deepEqual(tap(.377), { kind: 'hit', target: second });
  assert.equal(tap(.72).kind, 'inactive');
  assert.equal(tap(.692).kind, 'inactive');
  assert.equal(tap(.5).kind, 'miss');
  found.add(first.id);
  assert.equal(tap(.29).kind, 'ignore');
  assert.equal(tap(.32).kind, 'ignore');
});
