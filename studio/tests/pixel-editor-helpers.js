import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chooseExample } from './menu-helpers.js';
import { DRAFT_KEY } from '../src/project/session.js';
import { readArt } from '../src/pixel/codec.js';

const projectState = page => page.evaluate(key => ({
  workspace: Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()),
  draft: localStorage.getItem(key),
}), DRAFT_KEY);
const canvas = page => page.locator('#pixel-canvas');
const point = async (page, x, y) => canvas(page).evaluate((el, [x, y]) => {
  const box = el.getBoundingClientRect();
  return [box.left + (x + .5) * box.width / el.width, box.top + (y + .5) * box.height / el.height];
}, [x, y]);
const pixel = (page, x, y, id = '#pixel-canvas') => page.locator(id).evaluate((el, [x, y]) =>
  [...el.getContext('2d').getImageData(x, y, 1, 1).data], [x, y]);
const draw = async (page, tool, a, b = a) => {
  await page.locator('[data-pixel-tool="' + tool + '"]').click();
  const from = await point(page, ...a), to = await point(page, ...b);
  await page.mouse.move(...from);
  await page.mouse.down();
  await page.mouse.move(...to, { steps: 4 });
  await page.mouse.up();
};
async function download(page, action, extension) {
  const event = page.waitForEvent('download');
  await action();
  const item = await event;
  assert.ok(item.suggestedFilename().endsWith(extension));
  return { name: item.suggestedFilename(), buffer: await readFile(await item.path()),
    mimeType: extension === '.png' ? 'image/png' : 'application/json' };
}
async function drag(page, selector, dx, dy) {
  const r = await page.locator(selector).boundingBox();
  const x = r.x + r.width / 2, y = r.y + r.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 4 }); await page.mouse.up();
}
const waitNodes = (page, count) => page.waitForFunction(count =>
  (Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()).scene?.nodes?.length ?? 0) === count, count);

export async function verifyPixelEditor(browser, url, native = false) {
  const errors = [];
  async function fresh(width, height, touch) {
    const page = await browser.newPage({ viewport: { width, height }, hasTouch: touch, isMobile: touch,
      reducedMotion: 'reduce', serviceWorkers: 'block' });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', request => {
      const u = new URL(request.url());
      if (u.protocol.startsWith('http') && (u.origin !== url || !native && u.pathname.startsWith('/api'))) {
        errors.push(u.href);
      }
    });
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('түргэн = 170'));
    await page.locator('#btn-lang').click();
    return page;
  }
  const page = await fresh(1280, 720, false);
  const el = s => page.locator(s);
  const click = s => el(s).click();
  const key = s => page.keyboard.press(s);
  const field = (s, n) => el('#px-' + s).fill(String(n));
  const openNew = async () => {
    await click('#asset-object-menu > summary');
    await click('#asset-object-draw');
    await canvas(page).waitFor();
  };
  await chooseExample(page, 'empty');
  await waitNodes(page, 0);
  await openNew();
  const initial = await projectState(page);
  const bounds = () => el('.px-window').boundingBox();
  const before = await bounds();
  assert.ok(before.width >= 900 && before.height >= 540);
  await drag(page, '#px-grip', -133, -62);
  assert.ok((await bounds()).width < before.width - 100);
  await drag(page, '#px-title', 25, 16);
  assert.ok((await bounds()).x > before.x + 15);
  await el('#px-grip').focus(); const width = (await bounds()).width;
  await key('ArrowRight'); assert.equal((await bounds()).width, width + 20);
  await click('#px-max'); assert.equal((await bounds()).width, 1280);
  await click('#px-max'); assert.equal((await bounds()).width, width + 20);
  await page.setViewportSize({ width: 1024, height: 768 });
  assert.ok((await bounds()).x + (await bounds()).width <= 1024);

  await field('name', 'Түһүлгэ');
  await click('#px-size'); await field('w', 257); await click('#px-resize');
  assert.match(await el('#px-status').textContent(), /256/);
  await field('w', 16); await field('h', 12); await click('#px-resize');
  assert.deepEqual(await canvas(page).evaluate(c => [c.width, c.height]), [16, 12]);
  await canvas(page).focus();
  await key('l'); await key('Space'); await key('ArrowRight'); await key('ArrowRight'); await key('Enter');
  assert.equal((await pixel(page, 8, 5))[3], 255);
  await key('Control+z');
  assert.equal((await pixel(page, 8, 5))[3], 0);
  await draw(page, 'rect', [1, 1], [8, 8]);
  assert.deepEqual(await pixel(page, 1, 2), [202, 59, 80, 255]);
  assert.equal((await pixel(page, 3, 3))[3], 0);
  await key('Control+z');
  assert.equal((await pixel(page, 1, 2))[3], 0);
  await key('Control+y');
  await click('[data-swatch="#ffda56"]');
  await draw(page, 'fill', [4, 4]);
  assert.deepEqual(await pixel(page, 4, 4), [255, 218, 86, 255]);
  // Pointer cancellation rolls the draft stroke back, not the document.
  const p = await point(page, 11, 5);
  await click('[data-pixel-tool="pencil"]');
  await page.mouse.move(...p); await page.mouse.down();
  await el('#px-viewport').evaluate(node => node.dispatchEvent(new PointerEvent('pointercancel', { pointerId: 1 })));
  await page.mouse.up();
  assert.equal((await pixel(page, 11, 5))[3], 0);
  await click('#px-add');
  await field('layerName', 'Свет'); await key('Enter');
  await click('[data-swatch="#3665c6"]');
  await draw(page, 'line', [2, 2], [4, 4]);
  await draw(page, 'select', [2, 2], [4, 4]);
  await draw(page, 'move', [3, 3], [6, 3]);
  await click('#px-flipX');
  assert.deepEqual(await pixel(page, 7, 2), [54, 101, 198, 255]);
  assert.deepEqual(await pixel(page, 2, 2), [255, 218, 86, 255]);
  await click('#px-deselect');
  await click('[data-visible="1"]');
  assert.deepEqual(await pixel(page, 7, 2), [255, 218, 86, 255]);
  await click('[data-visible="1"]');
  await draw(page, 'pick', [7, 2]);
  assert.equal(await el('#px-hex').inputValue(), '#3665C6');
  await el('#px-alpha').focus(); await key('ArrowLeft');
  await draw(page, 'pencil', [12, 4]);
  assert.equal((await pixel(page, 12, 4))[3], 254);
  await click('#px-grid'); assert.ok(!await el('#px-board').evaluate(e => e.hasAttribute('data-grid')));
  for (let i = 0; i < 12 && await el('#px-in').isEnabled(); i++) await click('#px-in');
  assert.equal(await el('#px-fit').textContent(), '64×');
  await click('[data-pixel-tool="pan"]');
  const start = await el('#px-viewport').evaluate(e => e.scrollLeft);
  await drag(page, '#px-viewport', -70, -30);
  assert.ok(await el('#px-viewport').evaluate(e => e.scrollLeft) > start);
  await click('#px-fit');
  assert.deepEqual(await projectState(page), initial);
  await key('Escape');
  await el('#px-confirm').waitFor();
  await key('Escape');
  await canvas(page).waitFor();
  const source = await download(page, () => key('Control+s'), '.taaspixel');
  const doc = readArt(source.buffer.toString());
  assert.equal(doc.layers.length, 2);
  assert.equal(doc.layers[1].name, 'Свет');
  assert.equal(doc.layers[1].pixels[4 * 16 + 12], 0x3665c6fe);
  const png = await download(page, () => click('#px-png'), '.png');
  const open = f => el('#px-file').setInputFiles(f);
  await open({ ...source, buffer: Buffer.from('not json') });
  await el('#px-status[data-error]').waitFor();
  assert.equal(await el('[data-layer]').count(), 2);
  await open(png);
  await el('[data-layer="1"]').waitFor({ state: 'detached' });
  assert.deepEqual(await pixel(page, 7, 2, '#px-preview'), [54, 101, 198, 255]);
  await open(source);
  await el('[data-layer="1"]').waitFor();
  await click('#px-accept');
  await waitNodes(page, 1);
  await click('#sidebar-assets');
  await click('[data-asset-spawn]');
  await waitNodes(page, 2);
  const state = await projectState(page);
  const stacks = () => page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    return [ws.getUndoStack().length, ws.getRedoStack().length];
  });
  // setScene publishes the workspace immediately; Blockly dispatches its
  // second grouped undo entry on the following animation frame.
  await page.waitForFunction(() => Blockly.getMainWorkspace().getUndoStack().length >= 2);
  const stackSizes = await stacks();
  await el('#layout-sidebar').press('ArrowLeft');
  await el('#layout-stage').press('ArrowDown');
  await click('#layout-reset');
  assert.deepEqual(await stacks(), stackSizes);
  assert.deepEqual(await projectState(page), state);
  const [a, b] = state.workspace.scene.nodes;
  assert.equal(a.costume, b.costume);
  await click('#sidebar-assets');
  const edit = '[data-asset-edit="' + a.costume + '"]';
  await click(edit); await canvas(page).waitFor();
  await click('#px-accept');
  await el('#px-status[data-error]').waitFor();
  await click('[data-swatch="#47d4bc"]');
  await draw(page, 'fill', [0, 0]);
  await field('name', 'Копия');
  await click('#px-accept');
  await page.waitForFunction(() => document.querySelectorAll('[data-asset-edit]').length === 2);
  assert.deepEqual((await projectState(page)).workspace, state.workspace);
  await click(edit);
  assert.equal((await pixel(page, 0, 0))[3], 0);
  await click('[data-swatch="#ab73ed"]');
  await draw(page, 'fill', [0, 0]);
  const protectedState = await projectState(page);
  await click('#px-replace');
  await key('Escape');
  assert.deepEqual(await projectState(page), protectedState);
  await click('#px-replace'); await click('#px-yes');
  await canvas(page).waitFor({ state: 'detached' });
  assert.deepEqual((await projectState(page)).workspace, state.workspace);
  assert.notEqual((await projectState(page)).draft, protectedState.draft);
  // Both objects (not just the shelf) must use the replacement immediately.
  // Their source is 16×12, drawn in 40×30 world pixels. These samples
  // lie in the filled exterior of the red rectangle, inside the new PNG.
  const sceneInk = await el('#stage-canvas').evaluate((surface, nodes) => {
    const ctx = surface.getContext('2d');
    return nodes.map(({ x, y }) => [...ctx.getImageData((x + 12) * surface.width / 420,
      (y - 6) * surface.height / 300, 1, 1).data]);
  }, [a, b]);
  assert.deepEqual(sceneInk, [[171, 115, 237, 255], [171, 115, 237, 255]]);
  assert.deepEqual(await stacks(), stackSizes);
  const file = await download(page, async () => { await click('#btn-file'); await click('#btn-save-project'); }, '.taasbundle');
  const bundle = JSON.parse(file.buffer);
  assert.equal(bundle.manifest.assets.length, 2);
  assert.equal(bundle.manifest.assets.find(o => o.id === a.costume).name, 'Түһүлгэ');
  await page.close();

  const mobile = await fresh(390, 844, true);
  await mobile.locator('#studio-appearance').selectOption('dark');
  await mobile.locator('#project-file').setInputFiles(file);
  await waitNodes(mobile, 2);
  await mobile.locator('#sidebar-assets').tap();
  await mobile.locator(edit).tap();
  await canvas(mobile).waitFor();
  assert.deepEqual(await pixel(mobile, 0, 0), [171, 115, 237, 255]);
  assert.equal((await mobile.locator('.px-window').boundingBox()).width, 390);
  assert.equal(await mobile.locator('#px-grip').isVisible(), false);
  assert.ok(await mobile.locator('.px-window').evaluate(e => e.scrollWidth <= e.clientWidth));
  assert.equal(await mobile.locator('html').getAttribute('data-appearance'), 'dark');
  const touchState = await projectState(mobile);
  await mobile.locator('[data-pixel-tool="eraser"]').tap();
  await mobile.touchscreen.tap(...await point(mobile, 0, 0));
  assert.equal((await pixel(mobile, 0, 0))[3], 0);
  await mobile.locator('#px-undo').tap();
  assert.equal((await pixel(mobile, 0, 0))[3], 255);
  await mobile.locator('#px-layersTab').tap();
  await mobile.locator('#px-add').tap();
  assert.ok(await mobile.locator('[data-visible="1"]').evaluate(button =>
    getComputedStyle(button).color === getComputedStyle(document.querySelector('.px-window')).color));
  await mobile.locator('#px-cancel').tap();
  await mobile.locator('#px-yes').tap();
  await canvas(mobile).waitFor({ state: 'detached' });
  assert.deepEqual(await projectState(mobile), touchState);
  const copy = mobile.locator('[data-asset-edit]');
  assert.equal(await copy.count(), 2);
  await mobile.locator('[data-asset-edit]:not([data-asset-edit="' + a.costume + '"])').tap();
  assert.deepEqual(await pixel(mobile, 0, 0), [71, 212, 188, 255]);
  await mobile.keyboard.press('Escape');
  await mobile.close();
  assert.deepEqual(errors, []);
}
