import assert from 'node:assert/strict';

export async function openPlayer(browser, url, errors, init) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  if (init) await context.addInitScript(init);
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url);
  await page.waitForFunction(() => window.test?.frame);
  return page;
}

export async function button(page, id) {
  await page.waitForFunction(id => window.test?.frame?.buttons.some(button => button.id === id), id);
  const rect = await page.evaluate(id => window.test.frame.buttons.find(button => button.id === id), id);
  const { x, scale } = await page.evaluate(() => window.test.frame.viewport);
  await page.mouse.click(x + (rect.x + rect.width / 2) * scale, (rect.y + rect.height / 2) * scale);
}

export const waitScreen = (page, name) => page.waitForFunction(name => window.test?.state?.screenName === name, name);
export const waitFound = (page, count) => page.waitForFunction(count => window.test?.state?.round?.found.size === count, count);

export async function blankPoint(page) {
  return page.evaluate(() => {
    const { frame, state } = window.test;
    const image = frame.displayed;
    const targets = [...state.selected.targets, ...state.selected.inactiveTargets];
    for (let y = .1; y < .9; y += .05) for (let x = .1; x < .9; x += .05) {
      if (targets.some(({ points }) => x + .03 >= Math.min(...points.map(p => p[0]))
        && x - .03 <= Math.max(...points.map(p => p[0])) && y + .03 >= Math.min(...points.map(p => p[1]))
        && y - .03 <= Math.max(...points.map(p => p[1])))) continue;
      return { clientX: frame.viewport.x + (image.x + x * image.width) * frame.viewport.scale,
        clientY: (image.y + y * image.height) * frame.viewport.scale };
    }
    throw new Error('No non-target point');
  });
}

export async function hit(page, index) {
  const { x, y } = await page.evaluate(index => {
    const { frame, state } = window.test;
    const [x, y] = state.selected.targets[index].hint;
    const image = frame.displayed;
    return { x: frame.viewport.x + (image.x + x * image.width) * frame.viewport.scale,
      y: (image.y + y * image.height) * frame.viewport.scale };
  }, index);
  await page.mouse.click(x, y);
  await page.waitForTimeout(30);
}

export async function completeTutorial(page, from = 0, destination = 'home') {
  await page.waitForFunction(() => window.test?.state?.selected.tutorial && window.test.state.screenName === 'play');
  assert.equal(await page.evaluate(() => window.test.state.selected.targets.length), 8);
  for (let index = from; index < 8; index++) await hit(page, index);
  await page.waitForFunction(name => window.test.state?.screenName === name
    && window.test.state.profile.tutorialDone && (name !== 'play' || window.test.state.guest), destination);
}

export async function selectMode(page, count, expectedTargets = count) {
  await button(page, 'start');
  await button(page, 'mode:' + count);
  await waitScreen(page, 'play');
  assert.equal(await page.evaluate(() => window.test.state.selected.targets.length), expectedTargets);
}
