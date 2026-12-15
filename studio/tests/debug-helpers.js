import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DRAFT_KEY } from '../src/project/session.js';
import { chooseExample } from './menu-helpers.js';

export async function verifyDebug(browser, url, native = false) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 920 }, serviceWorkers: 'block' });
  const errors = [], out = !native && process.env.TAAS_MEDIA_SHOTS;
  page.setDefaultTimeout(7500);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('http*/**', route => {
    const target = new URL(route.request().url());
    if (target.origin === new URL(url).origin && (native || !target.pathname.startsWith('/api/'))) return route.continue();
    errors.push(target.href);
    return route.abort();
  });
  const el = id => page.locator('#' + id);
  const click = id => el(id).click();
  const panel = el('debug-panel');
  const settled = frame => page.waitForFunction(index => {
    const { frame, paused, pending } = document.querySelector('#debug-panel').dataset;
    return frame === String(index) && paused === 'true' && pending === 'false';
  }, frame);
  const positions = () => page.evaluate(() => taasStage().objects.map(o => [o.x, o.y]));
  const authored = () => page.evaluate(key => {
    const workspace = Blockly.getMainWorkspace();
    return {
      data: Blockly.serialization.workspaces.save(workspace),
      undo: workspace.getUndoStack().length, redo: workspace.getRedoStack().length,
      source: document.getElementById('code-view').textContent, draft: localStorage.getItem(key),
    };
  }, DRAFT_KEY);
  await page.goto(url);
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('170'));
  await chooseExample(page, 'actors');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('о.күүт(0.25)') &&
    document.querySelector('#diagnostics').getAttribute('aria-busy') === 'false');
  const project = await authored();
  await click('btn-debug');
  await settled(0);
  assert.deepEqual(await positions(), [[62, 108], [322, 56]]);
  await click('debug-step');
  await settled(1);
  assert.deepEqual(await positions(), [[65.2, 108], [322, 72]]);
  const rows = await el('debug-calls').locator('option').allTextContents();
  assert.ok(rows.some(row => row.includes('#1') && row.includes('о.хамсат(')), JSON.stringify(rows));
  const second = rows.findIndex(row => row.includes('#2') && row.includes('о.хамсат('));
  assert.ok(second >= 0);
  await el('debug-calls').selectOption({ index: second });
  assert.equal(await panel.getAttribute('data-owner'), '2');
  assert.match(await el('debug-state').textContent(), /x 322 +y 72/);
  const selected = await panel.getAttribute('data-block-id');
  assert.ok(selected);
  assert.deepEqual(await page.evaluate(id => {
    const block = Blockly.getMainWorkspace().getBlockById(id);
    return [block.type, block.getRootBlock().getFieldValue('OWNER'),
      block.getSvgRoot().classList.contains('taas-debug-current')];
  }, selected), ['taas_game_move', '2', true]);
  await click('debug-show');
  await click('btn-lang');
  assert.equal(await el('debug-toggle').textContent(), '▶ Продолжить');
  assert.deepEqual(await authored(), project);
  if (out) {
    await page.mouse.move(2, 2);
    await page.screenshot({path: join(out, 'Debug-foxes.png'), animations: 'disabled'});
  }
  await el('debug-step').focus();
  await page.keyboard.press('Space');
  await settled(2);
  assert.deepEqual(await positions(), [[68.4, 108], [322, 72]], 'вторая стопка всё ещё ждёт');
  await click('debug-toggle');
  await page.waitForFunction(() => Number(document.getElementById('debug-panel').dataset.frame) >= 5);
  await click('debug-toggle');
  await page.waitForFunction(() => {
    const d = document.getElementById('debug-panel').dataset;
    return d.paused === 'true' && d.pending === 'false';
  });
  const held = await positions();
  // Repaint is independent of the frame scheduler while paused.
  await page.setViewportSize({ width: 390, height: 844 });
  await el('debug-step').scrollIntoViewIfNeeded();
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(await positions(), held);
  await click('btn-stop');
  await panel.waitFor({state: 'hidden'});
  assert.equal(await page.locator('.taas-debug-current').count(), 0);
  assert.deepEqual(await positions(), [[62, 108], [322, 56]]);
  await click('btn-debug');
  await settled(0);
  await click('debug-step');
  await settled(1);
  assert.deepEqual(await positions(), [[65.2, 108], [322, 72]]);
  await click('btn-stop');
  await click('btn-run');
  await page.waitForFunction(() => taasStage().objects[0].x > 64);
  assert.equal(await panel.isVisible(), false);
  await click('btn-stop');
  assert.deepEqual(await authored(), project);
  await click('btn-debug');
  await settled(0);
  await page.evaluate(() => {
    const field = Blockly.getMainWorkspace().getBlocksByType('taas_number', false)
      .find(b => Number(b.getFieldValue('NUM')) === 80);
    field.setFieldValue(72, 'NUM');
  });
  await panel.waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.taas-debug-current').count(), 0);
  assert.deepEqual(errors, []);
  await page.close();
}
