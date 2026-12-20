import assert from 'node:assert/strict';
import { launchBrowser } from '../../tools/browser.mjs';
import { openPlayer, button, waitScreen, waitFound, hit, completeTutorial, selectMode, blankPoint } from './play.mjs';

const url = 'http://127.0.0.1:4173/wechat-minigame/tests/preview.html?test=1';
const browser = await launchBrowser();
const errors = [];
try {
  const page = await openPlayer(browser, url, errors);
  const state = (fn, arg) => page.evaluate(fn, arg);
  await waitScreen(page, 'play');
  assert.ok(await state(() => window.test.state.selected.tutorial));
  assert.equal(await state(() => window.test.state.selected.id), 'tutorial_classroom');
  const available = () => state(() => window.test.frame.buttons.map(item => item.id));
  assert.ok(!(await available()).some(id => ['home', 'start', 'hint', 'friend'].includes(id)));
  await button(page, 'pause');
  await page.waitForFunction(() => window.test.state.overlay === 'pause');
  assert.ok(!(await available()).includes('home'));
  await button(page, 'view-reset');
  await hit(page, 1);
  await waitFound(page, 0);
  assert.equal(await state(() => window.test.state.tutorialGuide.target.id), 'apple_01');
  await page.waitForFunction(() => window.test.state.tutorialGuide?.hand?.width === 192);
  await hit(page, 0);
  await page.waitForFunction(() => window.test.state.tutorialGuide === null);
  await hit(page, 0);
  await waitFound(page, 1);
  assert.deepEqual(await state(() => window.test.playedAudio.filter(name => name.startsWith('find-'))), ['find-1.mp3']);

  await page.reload();
  await waitScreen(page, 'play');
  await waitFound(page, 1);
  assert.equal(await state(() => window.test.state.tutorialGuide), null);
  await completeTutorial(page, 1);
  assert.deepEqual(await state(() => window.test.playedAudio.slice(0, 4)),
    ['find-1.mp3', 'find-2.mp3', 'find-3.mp3', 'find-1.mp3']);
  assert.equal(await state(() => window.test.playedAudio.at(-1)), 'complete.mp3');
  assert.equal(await state(() => window.test.state.profile.clearedMaps.size), 0);
  assert.ok((await available()).every(id => ['start', 'album', 'ranking', 'help', 'settings'].includes(id)));

  await page.reload();
  await waitScreen(page, 'home');
  await button(page, 'settings');
  await button(page, 'sound');
  assert.equal(await state(() => localStorage.getItem('found-sound')), 'off');
  const silentCount = await state(() => window.test.playedAudio.length);
  await button(page, 'close-overlay');
  await button(page, 'start');
  await page.waitForFunction(() => window.test.state.overlay === 'difficulty');
  assert.equal(await state(() => window.test.playedAudio.length), silentCount);
  await button(page, 'close-overlay');
  await page.reload();
  await waitScreen(page, 'home');
  assert.equal(await state(() => window.test.state.feedback.sound), false);
  await button(page, 'settings');
  await button(page, 'sound');
  await page.waitForFunction(() => window.test.state.feedback.sound);
  await button(page, 'close-overlay');
  await button(page, 'start');
  await page.waitForFunction(() => window.test.state.overlay === 'difficulty');
  assert.equal(await state(() => window.test.playedAudio.at(-1)), 'page-open.mp3');
  assert.deepEqual((await available()).filter(id => id.startsWith('mode:')), ['mode:8', 'mode:20', 'mode:40']);
  const { rows, cancel } = await state(() => {
    const { buttons } = window.test.frame;
    return { rows: buttons.filter(button => button.id.startsWith('mode:')),
      cancel: buttons.find(button => button.id === 'close-overlay') };
  });
  for (const [index, row] of rows.entries()) {
    assert.equal(row.x, rows[0].x);
    assert.equal(row.width, rows[0].width);
    assert.ok(row.height >= 44 && row.y + row.height < (rows[index + 1] ?? cancel).y);
  }
  await button(page, 'close-overlay');
  await selectMode(page, 8);
  assert.notEqual(await state(() => window.test.state.selected.board.scene), 'tutorial_classroom');
  assert.equal(await state(() => window.test.state.round.timeLimit), 120);
  await button(page, 'pause');
  await button(page, 'home');

  await selectMode(page, 20);
  assert.equal(await state(() => window.test.state.round.timeLimit), 240);
  const board = await state(() => window.test.state.selected.board);
  const ids = await state(() => window.test.state.selected.targets.map(target => target.id));
  assert.deepEqual(await state(() => window.test.frame.trayIds), ids.slice(0, 8));
  await button(page, 'hint');
  await waitFound(page, 1);
  assert.equal(await state(() => window.test.playedAudio.at(-1)), 'hint.mp3');
  assert.equal(await state(() => window.test.state.profile.clearedMaps.size), 0);
  await page.waitForFunction(id => window.test.state.trayMotion?.id === id, ids[0]);
  await page.waitForFunction(() => !window.test.state.trayMotion);
  assert.deepEqual(await state(() => window.test.frame.trayIds), ids.slice(1, 9));
  assert.equal(await state(() => window.test.state.round.hints), 2);
  const timeOrigin = await state(() => window.test.state.round.started);
  await hit(page, 0);
  await waitFound(page, 1);
  assert.equal(await state(() => window.test.state.round.started), timeOrigin);
  await button(page, 'inventory');
  await page.waitForFunction(() => window.test.state.overlay === 'inventory');
  await button(page, 'close-overlay');

  await button(page, 'pause');
  await button(page, 'home');
  await page.reload();
  await waitScreen(page, 'home');
  await selectMode(page, 20);
  assert.deepEqual(await state(() => window.test.state.selected.board), board);
  await waitFound(page, 1);
  assert.deepEqual(await state(() => window.test.frame.trayIds), ids.slice(1, 9));
  assert.equal(await state(() => window.test.state.round.hints), 2);
  assert.ok(!(await available()).includes('mistake-pass'));
  for (const id of ['hint', 'friend', 'tolerance']) {
    await page.waitForFunction(id => window.test.frame?.skills?.some(item => item.id === id), id);
    const center = await state(id => {
      const { skills, viewport } = window.test.frame;
      const area = skills.find(item => item.id === id);
      return { x: viewport.x + (area.x + area.width / 2) * viewport.scale,
        y: (area.y + area.height / 2) * viewport.scale };
    }, id);
    await page.mouse.move(center.x, center.y);
    await page.mouse.down();
    await page.waitForFunction(id => window.test.state.skillHelp === id, id);
    assert.equal(await state(() => window.test.state.overlay), null);
    assert.ok(!(await available()).includes('close-overlay'));
    await page.mouse.up();
    await page.waitForFunction(() => window.test.state.skillHelp === null);
    assert.equal(await state(() => window.test.state.round.hints), 2);
    assert.equal(await state(() => window.test.state.coop.phase), 'idle');
  }
  const blank = await blankPoint(page);
  const started = await state(() => window.test.state.round.started);
  await state(point => {
    const { hooks } = window.test;
    const second = { ...point, clientX: point.clientX + 25 };
    hooks.TouchStart({ touches: [point] });
    hooks.TouchStart({ touches: [point, second] });
    hooks.TouchMove({ touches: [point, { ...second, clientX: second.clientX + 4 }] });
    hooks.TouchEnd({ touches: [point], changedTouches: [second] });
    hooks.TouchEnd({ touches: [], changedTouches: [point] });
  }, blank);
  assert.equal(await state(() => window.test.state.round.started), started);
  assert.equal(await state(() => window.test.state.round.mistakePasses), 2);
  await button(page, 'pause');
  await button(page, 'view-reset');
  await page.waitForFunction(() => !window.test.state.overlay && window.test.state.view.zoom === 1);
  const resumed = await state(() => window.test.state.round.started);
  await page.mouse.click(blank.clientX, blank.clientY);
  await page.waitForFunction(() => window.test.state.round.mistakePasses === 1
    && window.test.state.tapFeedback?.text === '已抵挡这次扣时');
  assert.equal(await state(() => window.test.state.round.started), resumed);
  assert.equal(await state(() => window.test.state.tapFeedback?.text), '已抵挡这次扣时');
  await page.mouse.move(blank.clientX, blank.clientY);
  await page.mouse.down();
  await page.waitForTimeout(500);
  await page.mouse.up();
  assert.equal(await state(() => window.test.state.round.started), resumed);
  await page.mouse.click(blank.clientX, blank.clientY);
  await page.waitForFunction(() => window.test.state.round.mistakePasses === 0);
  assert.equal(await state(() => window.test.state.round.started), resumed);
  await page.mouse.click(blank.clientX, blank.clientY);
  await page.waitForFunction(() => window.test.state.tapFeedback?.penalty);
  assert.equal(await state(() => window.test.playedAudio.at(-1)), 'mistake.mp3');
  assert.equal(await state(() => window.test.state.round.started), resumed - 10000);
  await page.reload();
  await waitScreen(page, 'home');
  await selectMode(page, 20);
  assert.equal(await state(() => window.test.state.round.mistakePasses), 0);
  await button(page, 'pause');
  await button(page, 'home');

  await selectMode(page, 40);
  assert.equal(await state(() => window.test.state.round.timeLimit), 480);
  const hardBoard = await state(() => window.test.state.selected.board);
  for (let index = 0; index < 40; index++) await hit(page, index);
  await waitFound(page, 40);
  assert.deepEqual(await state(() => [...window.test.state.profile.clearedMaps]), [hardBoard.scene]);
  await page.waitForFunction(() => window.test.state.finishProgress > 0);
  const endAt = await state(() => window.test.state.round.ended);
  assert.equal(await state(() => window.test.playedAudio.at(-1)), 'complete.mp3');
  assert.deepEqual(await available(), []);
  await waitScreen(page, 'result');
  assert.equal(await state(() => window.test.state.round.ended), endAt);
  assert.deepEqual(await available(), ['home', 'retry']);
  await button(page, 'retry');
  await page.waitForFunction(() => window.test.state.overlay === 'catalog-error');
  await button(page, 'home');
  await waitScreen(page, 'home');
  await button(page, 'start');
  await page.waitForFunction(() => window.test.frame.buttons.some(button => button.id === 'mode:8'));
  assert.ok(!(await available()).includes('mode:60'));
  await button(page, 'close-overlay');
  await button(page, 'album');
  await waitScreen(page, 'album');
  assert.equal(await state(() => window.test.state.profile.clearedMaps.size), 1);
  await page.reload();
  await waitScreen(page, 'home');
  await button(page, 'ranking');
  await waitScreen(page, 'ranking');
  assert.equal(await state(() => window.test.state.profile.clearedMaps.size), 1);

  const rainyBoard = await state(() => {
    const map = window.test.state.levels.find(level => level.id === 'level_0002');
    return { scene: map.id, version: 1, items: map.targets.slice(0, 8).map(target => target.id) };
  });
  await state(board => {
    const key = 'picture-profile-v1';
    const profile = JSON.parse(localStorage.getItem(key));
    profile.runs[8] = { board, status: 'playing', found: [], hints: 3, elapsedMs: 0 };
    localStorage.setItem(key, JSON.stringify(profile));
  }, rainyBoard);
  await page.reload();
  await waitScreen(page, 'home');
  await selectMode(page, 8);
  // A legacy partial board is replaced by an actual eight-target map.
  assert.notEqual(await state(() => window.test.state.selected.board.scene), rainyBoard.scene);
  const introStart = await state(() => window.test.state.round.started);
  const targetIndex = await state(() => window.test.state.selected.targets.findIndex(({ hint: [x, y] }) => (
    x > .22 && x < .78 && y > .2 && y < .8
  )));
  assert.ok(targetIndex >= 0);

  await state(index => {
    const { displayed, viewport } = window.test.frame;
    const [x, y] = window.test.state.selected.targets[index].hint;
    const centerX = viewport.x + (displayed.x + x * displayed.width) * viewport.scale;
    const centerY = (displayed.y + y * displayed.height) * viewport.scale;
    const pinch = offset => [{ clientX: centerX - offset, clientY: centerY }, { clientX: centerX + offset, clientY: centerY }];
    const [first, second] = pinch(15);
    const { TouchStart, TouchMove, TouchEnd } = window.test.hooks;
    TouchStart({ touches: [first] });
    TouchStart({ touches: [first, second] });
    TouchMove({ touches: pinch(30) });
    TouchEnd({ touches: [], changedTouches: pinch(30) });
  }, targetIndex);
  await page.waitForFunction(() => {
    const { displayed, board } = window.test.frame;
    return Math.abs(displayed.width / board.width - 2) < 1e-6;
  });
  const edge = await state(index => {
    const { displayed, viewport, board } = window.test.frame;
    const { points } = window.test.state.selected.targets[index];
    const nudge = 4 / viewport.scale;
    const extremes = [[0, -1], [0, 1], [1, -1], [1, 1]];
    for (const [axis, direction] of extremes) {
      const [x, y] = points.reduce((best, point) => direction * point[axis] > direction * best[axis] ? point : best);
      const px = displayed.x + x * displayed.width + (axis === 0 ? direction * nudge : 0);
      const py = displayed.y + y * displayed.height + (axis === 1 ? direction * nudge : 0);
      if (px >= board.x + 4 && px <= board.x + board.width - 4
        && py >= board.y + 4 && py <= board.y + board.height - 4) {
        return { x: viewport.x + px * viewport.scale, y: py * viewport.scale };
      }
    }
    return null;
  }, targetIndex);
  assert.ok(edge, 'The zoomed target must have a visible edge to tap');
  await page.mouse.click(edge.x, edge.y);
  await waitFound(page, 1);
  await page.mouse.click(edge.x, edge.y);
  assert.equal(await state(() => window.test.state.round.started), introStart);
  assert.equal(await state(() => window.test.state.round.mistakePasses), 1);

  await button(page, 'pause');
  await button(page, 'view-reset');
  await page.waitForFunction(() => !window.test.state.overlay && window.test.state.view.zoom === 1);
  const firstBoard = await state(() => window.test.state.selected.board);
  for (let index = 0; index < 8; index++) if (index !== targetIndex) await hit(page, index);
  await waitScreen(page, 'result');
  await button(page, 'retry');
  await waitScreen(page, 'play');
  assert.notEqual(await state(() => window.test.state.selected.board.scene), firstBoard.scene);
  await waitFound(page, 0);

  // A legacy unfinished save must not reopen a map already recorded in the album.
  await state(board => {
    const key = 'picture-profile-v1';
    const profile = JSON.parse(localStorage.getItem(key));
    profile.runs[8] = { board, found: [board.items[0]], status: 'playing', hints: 2, elapsedMs: 1000 };
    localStorage.setItem(key, JSON.stringify(profile));
  }, firstBoard);
  await page.reload();
  await waitScreen(page, 'home');
  await selectMode(page, 8);
  assert.notEqual(await state(() => window.test.state.selected.board.scene), firstBoard.scene);
  await waitFound(page, 0);
  assert.deepEqual(errors, []);
  console.log('PASS: tutorial, three active difficulties, results, random draws exclude cleared maps, gestures, tolerance and zoomed hits.');
} finally {
  await browser.close();
}

