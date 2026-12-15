import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const picker = page => page.locator('.value-picker:visible');
const wheel = page => picker(page).locator('[role=listbox]');
const code = page => page.locator('#code-view').textContent();
const current = page => wheel(page).locator('[aria-selected=true]').getAttribute('data-option');
const press = (page, key) => page.keyboard.press(key);
const source = 'о.баттаммыт("Space")';
const left = 'о.баттаммыт("Left")';
const waitSource = (page, needle) => page.waitForFunction(text =>
  document.querySelector('#code-view').textContent.includes(text), needle);
const undoCount = page => page.evaluate(() => Blockly.getMainWorkspace().getUndoStack().length);
const snapshot = page => page.evaluate(() => ({
  blocks: Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()),
  draft: localStorage.getItem('taas.studio.draft.v1'),
  source: document.getElementById('code-view').textContent,
}));
const ready = (page, needle) => page.waitForFunction(text =>
  document.querySelector('#code-view').textContent.includes(text) &&
  document.getElementById('diagnostics').getAttribute('aria-busy') === 'false', needle);

async function fieldTarget(page, type, which, match, mobile = false) {
  const handle = (await page.evaluateHandle(({ type, which, match }) => {
    const ws = Blockly.getMainWorkspace();
    const block = ws.getBlocksByType(type, false).find(b => b.getField(which) &&
      (match == null || b.getFieldValue(which) === match));
    const field = block?.getField(which);
    if (!field) throw new Error('test field does not exist: ' + type + '/' + which);
    ws.centerOnBlock(block.id);
    return field.getSvgRoot();
  }, { type, which, match })).asElement();
  assert.ok(handle);
  if (mobile) await handle.tap();
  else await handle.click();
  await handle.dispose();
}

async function makeAngleScript(page) {
  await page.locator('#sprite-click').click();
  await page.evaluate(() => {
    const B = Blockly, ws = B.getMainWorkspace();
    const hat = ws.getBlocksByType('taas_sprite_click', false).find(b => b.getFieldValue('OWNER') === '1');
    const turn = B.serialization.blocks.append({
      type: 'taas_game_turn',
      inputs: { DEGREES: { shadow: { type: 'taas_number', fields: { NUM: 22.5 } } } },
      next: { block: { type: 'taas_game_face', fields: { SIDE: 'хаҥас' } } },
    }, ws, { recordUndo: true });
    hat.getInput('BODY').connection.connect(turn.previousConnection);
  });
  await ready(page, 'о.эргит(22.5)');
}

async function save(page) {
  const download = page.waitForEvent('download');
  await page.locator('#btn-file').click();
  await page.locator('#btn-save-project').click();
  return readFile(await (await download).path());
}

export async function verifyValuePickers(browser, url) {
  const errors = [];
  async function fresh(mobile) {
    const page = await browser.newPage({
      viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
      isMobile: mobile, hasTouch: mobile, reducedMotion: mobile ? 'reduce' : 'no-preference',
      serviceWorkers: 'block',
    });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await ready(page, left);
    return page;
  }

  const page = await fresh(false);
  await fieldTarget(page, 'taas_key_pressed', 'KEY', 'Left');
  await picker(page).waitFor();
  assert.equal(await picker(page).locator('h2').textContent(), 'Тимэх');
  assert.equal(await picker(page).locator('[data-option="Right"]').textContent(), '→ Уҥа');
  assert.equal(await picker(page).locator('[data-value-cancel]').textContent(), 'Төнүн');
  assert.equal(await picker(page).locator('[data-value-apply]').textContent(), 'Олохтоо');
  await press(page, 'Escape');
  await picker(page).waitFor({ state: 'hidden' });
  await page.locator('#btn-lang').click();
  const original = await snapshot(page);
  await fieldTarget(page, 'taas_key_pressed', 'KEY', 'Left');
  await picker(page).waitFor();
  assert.equal(await current(page), 'Left');
  assert.equal(await picker(page).locator('h2').textContent(), 'Клавиша');
  assert.equal(await picker(page).locator('[data-option="Right"]').textContent(), '→ Вправо');
  assert.equal(await picker(page).locator('[data-value-cancel]').textContent(), 'Отмена');
  assert.equal(await picker(page).locator('[data-value-apply]').textContent(), 'Применить');
  assert.ok(await wheel(page).evaluate(e => e === document.activeElement));
  await press(page, 'ArrowDown');
  assert.equal(await current(page), 'Right');
  await press(page, 'Tab');
  assert.ok(await picker(page).locator('[data-value-cancel]').evaluate(e => e === document.activeElement));
  assert.deepEqual(await snapshot(page), original);
  await press(page, 'Escape');
  await picker(page).waitFor({ state: 'hidden' });
  assert.deepEqual(await snapshot(page), original);

  await fieldTarget(page, 'taas_key_pressed', 'KEY', 'Left');
  await picker(page).waitFor();
  await wheel(page).hover();
  await page.mouse.wheel(0, 160);
  await picker(page).locator('[data-option="Space"][aria-selected=true]').waitFor();
  assert.equal(await code(page), original.source);
  const oldUndo = await undoCount(page);
  if (process.env.TAAS_PICKER_SHOTS) {
    await page.screenshot({path: process.env.TAAS_PICKER_SHOTS + '/value-picker-key.png'});
  }
  await press(page, 'Enter');
  await waitSource(page, source);
  assert.equal(await undoCount(page), oldUndo + 1);
  await page.evaluate(() => Blockly.getMainWorkspace().undo(false));
  await waitSource(page, left);
  assert.ok(!(await code(page)).includes(source));
  await page.evaluate(() => Blockly.getMainWorkspace().undo(true));
  await waitSource(page, source);

  // The chosen key is actually used by the same generated game in WASM.
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  await page.keyboard.down('Space');
  try { await page.waitForFunction(() => taasStage().objects.find(o => o.id === 1)?.x < 43); }
  finally { await page.keyboard.up('Space'); }
  await page.locator('#btn-stop').click();
  await makeAngleScript(page);
  const beforeAngle = await snapshot(page);

  await fieldTarget(page, 'taas_number', 'NUM', 22.5);
  await picker(page).waitFor();
  assert.equal(await current(page), '22.5');
  const angleEntry = picker(page).locator('input');
  assert.equal(await angleEntry.inputValue(), '22.5');
  await angleEntry.fill('90');
  assert.equal(await code(page), beforeAngle.source);
  await press(page, 'Escape');
  await picker(page).waitFor({ state: 'hidden' });
  assert.deepEqual(await snapshot(page), beforeAngle);

  await fieldTarget(page, 'taas_number', 'NUM', 22.5);
  await picker(page).waitFor();
  await angleEntry.fill('не число');
  await picker(page).locator('[data-value-apply]').click();
  assert.equal(await angleEntry.getAttribute('aria-invalid'), 'true');
  assert.equal(await code(page), beforeAngle.source);
  const angleUndo = await undoCount(page);
  await angleEntry.fill('37,25');
  await angleEntry.press('Enter');
  await ready(page, 'о.эргит(37.25)');
  assert.equal(await undoCount(page), angleUndo + 1);

  await fieldTarget(page, 'taas_game_face', 'SIDE', 'хаҥас');
  await wheel(page).locator('[data-option="уҥа"]').click();
  await picker(page).locator('[data-value-apply]').click();
  await ready(page, 'о.хайыс("уҥа")');

  // Literal picker does not replace the ordinary editor on another number.
  await fieldTarget(page, 'taas_number', 'NUM', 170);
  await page.locator('.blocklyHtmlInput').waitFor();
  assert.ok(await picker(page).isHidden());
  await press(page, 'Escape');

  // Execute the separately selected angle and direction, then round-trip the project.
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  const canvas = page.locator('#stage-canvas');
  const point = await canvas.evaluate(canvas => {
    const item = taasStage().objects.find(o => o.id === 1);
    const r = canvas.getBoundingClientRect();
    return { x: item.x * r.width / 420, y: item.y * r.height / 300 };
  });
  await canvas.click({ position: point });
  await page.waitForFunction(() => taasStage().objects.find(o => o.id === 1)?.angle === 37.25);
  await page.locator('#btn-stop').click();
  const bytes = await save(page);
  await page.close();

  const mobile = await fresh(true);
  await mobile.locator('#project-file').setInputFiles({
    name: 'Пикеры.taasbundle', mimeType: 'application/json', buffer: bytes,
  });
  await ready(mobile, 'о.эргит(37.25)');
  assert.ok((await code(mobile)).includes(source));
  assert.ok((await code(mobile)).includes('о.хайыс("уҥа")'));
  const mobileInitial = await snapshot(mobile);
  await fieldTarget(mobile, 'taas_number', 'NUM', 37.25, true);
  await picker(mobile).waitFor();
  assert.equal(await current(mobile), '37.25');
  assert.equal(await picker(mobile).locator('h2').textContent(), 'Эргийии');
  if (process.env.TAAS_PICKER_SHOTS) {
    await mobile.screenshot({path: process.env.TAAS_PICKER_SHOTS + '/value-picker-angle-390.png'});
  }
  const fitted = await picker(mobile).evaluate(node => {
    const r = node.getBoundingClientRect(), container = node.closest('.taas-value-popup');
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, vw: innerWidth, vh: innerHeight,
      position: container && getComputedStyle(container).position };
  });
  assert.ok(fitted.left >= 0 && fitted.right <= fitted.vw && fitted.top >= 0 && fitted.bottom <= fitted.vh, JSON.stringify(fitted));
  assert.ok(await picker(mobile).evaluate(node => getComputedStyle(node.closest('.taas-value-popup')).transitionDuration === '0s'));
  // Real touch swipe in the list. Native scroll snap changes only the preview.
  const touchBox = await wheel(mobile).boundingBox();
  const client = await mobile.context().newCDPSession(mobile);
  const x = touchBox.x + touchBox.width / 2, y = touchBox.y + touchBox.height * .8;
  await client.send('Input.dispatchTouchEvent', {type:'touchStart', touchPoints:[{x, y}]});
  for (let i = 1; i <= 6; i++) {
    await client.send('Input.dispatchTouchEvent', {type:'touchMove', touchPoints:[{x, y:y - i * 14}]});
  }
  await client.send('Input.dispatchTouchEvent', {type:'touchEnd', touchPoints:[]});
  await mobile.waitForFunction(() => {
    const row = document.querySelector('.value-picker [aria-selected=true]');
    return row && row.dataset.option !== '37.25';
  });
  assert.deepEqual(await snapshot(mobile), mobileInitial);
  await picker(mobile).locator('[data-value-cancel]').tap();
  await picker(mobile).waitFor({ state: 'hidden' });
  assert.deepEqual(await snapshot(mobile), mobileInitial);
  await mobile.close();
  assert.deepEqual(errors, []);
}
