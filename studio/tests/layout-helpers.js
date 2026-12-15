import assert from 'node:assert/strict';

const KEY = 'taas.studio.layout.v1';

async function measure(page) {
  return page.evaluate(() => {
    const rect = id => document.querySelector(id).getBoundingClientRect();
    const round = n => Math.round(n);
    return {
      right: round(rect('.right-pane').width), stage: round(rect('.stage-card').height),
      tree: round(rect('.inspect-card').height), canvas: round(rect('#stage-canvas').width),
      field: round(rect('#blockly-div').width), fieldHeight: round(rect('#blockly-div').height),
      svg: round(rect('#blockly-div .blocklySvg').width),
      code: round(rect('#panel-code').height), output: round(rect('#panel-output').height),
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
}

async function settle(page) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}
const state = page => page.evaluate(() => ({
  workspace: Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()),
  draft: localStorage.getItem('taas.studio.draft.v1'),
}));

export async function verifyLayout(browser, url) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const el = selector => page.locator(selector);
  const preference = () => page.evaluate(key => JSON.parse(localStorage.getItem(key)), KEY);
  async function ready() {
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('түргэн = 170'));
    await el('#layout-sidebar').waitFor();
    await settle(page);
  }
  async function drag(grip, dx, dy, cancel = false) {
    const box = await grip.boundingBox();
    assert.ok(box);
    const x = box.x + box.width / 2, y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + dx, y + dy, { steps: 6 });
    await settle(page);
    if (cancel) await page.keyboard.press('Escape');
    await page.mouse.up();
    await settle(page);
  }
  await ready();
  const original = await state(page);
  const base = await measure(page);
  const side = el('#layout-sidebar'), stage = el('#layout-stage');
  assert.equal(await side.getAttribute('aria-orientation'), 'vertical');
  assert.equal(await stage.getAttribute('aria-orientation'), 'horizontal');
  assert.equal(await preference(), null);

  await drag(side, -72, 0);
  let current = await measure(page);
  assert.ok(current.right >= base.right + 68 && current.field <= base.field - 68, JSON.stringify(current));
  assert.equal(current.field, current.svg);
  assert.equal((await preference()).sidebar, current.right);
  assert.ok(!current.overflow);
  const wider = current.right;
  await drag(side, 49, 0, true);
  assert.equal((await measure(page)).right, wider);
  assert.equal((await preference()).sidebar, wider);
  await side.press('ArrowRight');
  await settle(page);
  current = await measure(page);
  assert.equal(current.right, wider - 16);
  await side.press('End');
  await settle(page);
  assert.equal(String((await measure(page)).right), await side.getAttribute('aria-valuemax'));
  assert.ok((await measure(page)).field >= 510);
  await side.press('Home');
  await settle(page);
  assert.equal((await measure(page)).right, 300);

  // Resize the shared stage/tree gap in both directions. The actual Canvas
  // follows the stage's pixel budget, rather than disappearing below a crop.
  await stage.press('ArrowDown');
  await settle(page);
  const raised = await measure(page);
  await drag(stage, 0, -72);
  const lowered = await measure(page);
  assert.ok(lowered.stage + 68 <= raised.stage, JSON.stringify({ raised, lowered }));
  assert.ok(lowered.tree >= raised.tree + 68);
  assert.ok(lowered.canvas < raised.canvas);
  assert.equal((await preference()).stage, lowered.stage);
  assert.ok(lowered.tree >= 144 && !lowered.overflow);

  await el('#dock-code').click();
  const codeGrip = el('#layout-dock-code');
  await codeGrip.waitFor();
  const code0 = (await measure(page)).code;
  await drag(codeGrip, 0, -64);
  const code1 = (await measure(page)).code;
  assert.ok(code1 >= code0 + 60);
  assert.equal((await preference()).dock, code1);
  await el('#dock-output').click();
  const outputGrip = el('#layout-dock-output');
  await outputGrip.waitFor();
  assert.ok(await codeGrip.isHidden());
  assert.equal((await measure(page)).output, code1);
  await outputGrip.press('ArrowDown');
  await settle(page);
  assert.equal((await measure(page)).output, code1 - 16);
  await outputGrip.press('Escape');
  await outputGrip.waitFor({ state: 'hidden' });
  assert.equal(await el('#workspace-dock').getAttribute('data-mode'), 'closed');
  assert.deepEqual(await state(page), original);

  const saved = await preference();
  await ready();
  // An unmodified preset gets fresh IDs on a full page load.
  const reopened = await state(page);
  current = await measure(page);
  assert.equal(current.right, saved.sidebar);
  assert.equal(current.stage, saved.stage);
  await el('#dock-code').click();
  assert.equal((await measure(page)).code, saved.dock);
  await el('#btn-lang').click();
  assert.equal(await side.getAttribute('aria-label'), 'Ширина правой панели');

  await page.setViewportSize({ width: 1024, height: 768 });
  await settle(page);
  current = await measure(page);
  assert.ok(current.field >= 510 && !current.overflow);
  await page.setViewportSize({ width: 390, height: 844 });
  await settle(page);
  for (const handle of [side, stage, codeGrip, outputGrip, el('#layout-reset')]) assert.ok(await handle.isHidden());
  assert.ok(!(await measure(page)).overflow);
  assert.deepEqual(await preference(), saved);
  await page.setViewportSize({ width: 1280, height: 720 });
  await settle(page);
  assert.equal((await measure(page)).right, saved.sidebar);
  assert.equal((await measure(page)).stage, saved.stage);

  await el('#layout-reset').click();
  await settle(page);
  assert.equal(await preference(), null);
  assert.equal((await measure(page)).right, base.right);
  assert.equal((await measure(page)).stage, base.stage);
  assert.equal((await measure(page)).code, code0);
  assert.deepEqual(await state(page), reopened);
  assert.deepEqual(errors, []);
  await page.close();
}
