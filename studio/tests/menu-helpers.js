import assert from 'node:assert/strict';
import { join } from 'node:path';
import { DRAFT_KEY } from '../src/project/session.js';

export async function chooseExample(page, name) {
  await page.locator('#btn-examples').click();
  await page.locator('[data-preset="' + name + '"]').click();
}

export async function verifyMenus(browser, url, native = false) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(7500);
  const errors = [];
  const out = !native && process.env.TAAS_MENU_OUT;
  page.on('pageerror', e => errors.push(e.message));
  await page.route('http*/**', route => {
    const target = new URL(route.request().url());
    if (target.origin === url && (native || !target.pathname.startsWith('/api'))) return route.continue();
    errors.push(target.href);
    return route.abort();
  });
  const click = selector => page.locator(selector).click();
  const press = key => page.keyboard.press(key);
  const focused = selector => page.waitForFunction(s => document.activeElement?.matches(s), selector);
  const source = () => page.locator('#code-view').textContent();
  const row = name => '[data-edit="' + name + '"]';
  const edit = async name => {
    await click('#btn-edit');
    await click(row(name));
  };
  // Blockly mutates synchronously, then dispatches the change on its next
  // frame. Wait for the visible tree as well as the model before clicking.
  const count = (type, n) => page.waitForFunction(([type, n]) =>
    Blockly.getMainWorkspace().getBlocksByType(type).length === n &&
    (type !== 'taas_sprite_click' || document.querySelectorAll('.tree-scripts [data-tree-block]').length === n),
  [type, n]);
  const position = (x, y) => page.waitForFunction(([x, y]) =>
    +document.querySelector('#sprite-x').value === x && +document.querySelector('#sprite-y').value === y, [x, y]);
  const snapshot = async name => {
    if (!out) return;
    await page.mouse.move(1, 1);
    await page.screenshot({ path: join(out, name + '.png'), animations: 'disabled' });
  };

  await page.goto(url);
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('170'));
  assert.equal(await page.locator('#btn-examples').textContent(), 'Холобурдар');
  const initial = await source();
  await page.locator('#btn-examples').press('ArrowDown');
  await focused('[data-preset=coins]');
  await press('ArrowDown');
  await focused('[data-preset=levels]');
  await press('End');
  await focused('[data-preset=empty]');
  await press('Escape');
  await focused('#btn-examples');
  assert.equal(await source(), initial);
  await press('Space');
  await press('Tab');
  await focused('[data-preset=coins]');
  await press('Shift+Tab');
  await press('Shift+Tab');
  await page.locator('#examples-list').waitFor({ state: 'hidden' });
  await click('#btn-examples');
  await click('#btn-lang'); // outside click
  assert.ok(await page.locator('#examples-list').isHidden());
  await click('#btn-examples');
  assert.equal(await page.locator('#examples-list .preset-btn').count(), 13);
  assert.ok(await page.locator('[data-preset=actors]').isVisible());
  assert.ok(await page.locator('[data-preset=meet]').isVisible());
  assert.ok(await page.locator('[data-preset=bodies]').isVisible());
  await snapshot('Studio-Examples');
  await click('#btn-edit');
  assert.equal(await page.locator('#edit-list button:enabled').count(), 0);
  assert.ok(await page.locator('#examples-list').isHidden());
  await press('Escape');
  await focused('#btn-edit');

  // Native field undo must edit the field, not the block history.
  const input = page.locator('#sprite-x');
  await input.focus();
  await input.press('Control+a');
  // One browser edit: separate keystrokes may form several native undo
  // entries (e.g. "3" + "80") when Blockly redraws between key events.
  await page.keyboard.insertText('123');
  assert.equal(await input.inputValue(), '123');
  await input.press('Control+z');
  assert.equal(await input.inputValue(), '50');
  assert.equal(await source(), initial);
  await input.press('Escape');
  await page.locator('.blocklyBlockCanvas').getByText('170', { exact: true }).first().click();
  const field = page.locator('input.blocklyHtmlInput');
  await field.press('Control+a');
  await page.keyboard.insertText('380');
  assert.equal(await field.inputValue(), '380');
  // Require both preview revisions instead of reading during Blockly's
  // queued change event. The field's native undo must restore the program.
  const draft = () => page.evaluate(key => localStorage.getItem(key), DRAFT_KEY);
  const savedSpeed = value => page.waitForFunction(([key, n]) => {
    const saved = JSON.parse(localStorage.getItem(key));
    const first = saved?.workspace.blocks.blocks[0].inputs.BODY.block;
    return first?.inputs.VAL.block.fields.NUM === n;
  }, [DRAFT_KEY, value]);
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('түргэн = 380'));
  await savedSpeed(380);
  await field.press('Control+z');
  assert.equal(await field.inputValue(), '170');
  await page.waitForFunction(code => document.getElementById('code-view').textContent === code, initial);
  await savedSpeed(170);
  await field.press('Escape');
  assert.equal(await source(), initial);
  const storedCoins = await draft();
  await page.locator('#btn-examples').press('ArrowUp');
  await focused('[data-preset=empty]');
  await press('Enter');
  await click('#first-sprite');
  await position(210, 150);
  const canvas = await page.locator('#stage-canvas').boundingBox();
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y + canvas.height / 2);
  await page.mouse.down();
  await page.mouse.move(canvas.x + 258 * canvas.width / 420, canvas.y + 119 * canvas.height / 300, { steps: 4 });
  await page.mouse.up();
  await position(258, 119);
  await edit('undo');
  await position(210, 150);
  await edit('redo');
  await position(258, 119);
  await click('#sprite-click');
  await click('#sprite-next');
  const script = '.tree-scripts [data-tree-block]';
  const next = 'taas_sprite_next_costume';
  const hat = 'taas_sprite_click';
  await count(next, 1);
  // Real Blockly focus: a menu shortcut handler would not receive these.
  for (const [undo, redo] of [['Control+z', 'Control+y'], ['Control+z', 'Control+Shift+z'],
    ['Meta+z', 'Meta+Shift+z']]) {
    await click(script);
    await press(undo);
    await count(next, 0);
    await press(redo);
    await count(next, 1);
  }
  await click(script);
  await click('#btn-edit');
  assert.ok(await page.locator(row('paste')).isDisabled());
  assert.ok(await page.locator(row('copy')).isEnabled());
  assert.equal(await page.locator('#edit-target').textContent(), await page.evaluate(() =>
    Blockly.getMainWorkspace().getBlocksByType('taas_sprite_click')[0].toString(38)));
  await click(row('copy'));
  await count(hat, 1);
  await edit('paste');
  await count(hat, 2);
  await page.waitForFunction(() => Blockly.common.getSelected()?.type === 'taas_sprite_click');
  await edit('delete');
  await count(hat, 1);
  await edit('undo');
  await count(hat, 2);
  await edit('redo');
  await count(hat, 1);
  await click(script);
  await edit('cut');
  await count(hat, 0);
  await edit('paste');
  await count(hat, 1);
  await count(next, 1);
  await click(script);
  await press('Control+x');
  await count(hat, 0);
  await edit('paste');
  await count(hat, 1);
  await count(next, 1);
  assert.equal(await page.locator('[data-toast-id="cutHint"]').count(), 0);

  // Leave both stacks available for inspection. Merely opening the menu
  // or pressing Escape must not modify the source.
  await input.fill('319');
  await input.press('Enter');
  await position(319, 119);
  await edit('undo');
  await position(258, 119);
  await click(script);
  await page.locator('#diagnostics[aria-busy="false"]').waitFor({ state: 'attached' });
  const before = await source();
  await click('#btn-edit');
  assert.equal(await page.locator('#edit-list button:enabled').count(), 6);
  await snapshot('Studio-Edit');
  await press('ArrowDown');
  await focused(row('undo'));
  await press('End');
  await focused(row('delete'));
  await press('Escape');
  await focused('#btn-edit');
  assert.equal(await source(), before);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const id of ['edit', 'examples']) {
    await click('#btn-' + id);
    const panel = page.locator('#' + id + '-list');
    const box = await panel.boundingBox();
    assert.ok(box.x >= 0 && box.x + box.width <= 390 && box.y + box.height <= 844);
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
    assert.equal(await panel.evaluate(el => getComputedStyle(el).animationName), 'none');
    assert.ok((await panel.locator('button').first().boundingBox()).height >= 44);
    await press('Escape');
  }
  // The slot belongs to Coins after the real field edits. Cancel must
  // preserve the new workspace *and* its clipboard; accepting clears both.
  await chooseExample(page, 'jump');
  await focused('[data-popup-action=cancel]');
  await press('Escape');
  await focused('#btn-examples');
  assert.equal(await draft(), storedCoins);
  assert.equal(await source(), before);
  await click('#btn-edit');
  assert.ok(await page.locator(row('paste')).isEnabled());
  await press('Escape');
  await chooseExample(page, 'jump');
  await click('[data-popup-action=accept]');
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.ыстан(640)'));
  assert.equal(await draft(), storedCoins);
  await click('#btn-edit');
  assert.equal(await page.locator('#edit-list button:enabled').count(), 0);
  await press('Escape');
  assert.deepEqual(errors, []);
  await page.close();
}
