import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const popup = p => p.locator('.ui-popup.taas-colour-popup');
const exact = p => popup(p).locator('.taas-colour-hex');
const preview = p => p.locator('#taas-colour-preview');
const source = p => p.locator('#code-view').textContent();
const before = 'өҥ.булкуй("#ef4444", "#3b82f6", 50)';
const after = 'өҥ.булкуй("#37a5c9", "#3b82f6", 50)';
const ready = (p, needle) => p.waitForFunction(text =>
  document.querySelector('#code-view').textContent.includes(text) &&
  document.querySelector('#diagnostics').getAttribute('aria-busy') === 'false', needle);
const undo = p => p.evaluate(() => Blockly.getMainWorkspace().getUndoStack().length);
const snapshot = p => p.evaluate(() => ({
  blocks: Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()),
  draft: localStorage.getItem('taas.studio.draft.v1'),
  source: document.getElementById('code-view').textContent,
  undo: Blockly.getMainWorkspace().getUndoStack().length,
  redo: Blockly.getMainWorkspace().getRedoStack().length,
}));
const open = async (p, type, touch = false) => {
  const handle = (await p.evaluateHandle(type => {
    const ws = Blockly.getMainWorkspace(), block = ws.getBlocksByType(type, false)[0];
    ws.centerOnBlock(block.id);
    return block.getField('TEXT').getFocusableElement();
  }, type)).asElement();
  assert.ok(handle);
  if (touch) await handle.tap(); else await handle.click();
  await handle.dispose();
  await popup(p).waitFor();
};
const save = async p => {
  const download = p.waitForEvent('download');
  await p.locator('#btn-file').click();
  await p.locator('#btn-save-project').click();
  return readFile(await (await download).path());
};

export async function verifyColorPicker(browser, url) {
  const errors = [];
  async function fresh(mobile, path = '/') {
    const page = await browser.newPage({ viewport: mobile ? { width: 390, height: 844 } : { width: 1280, height: 900 },
      serviceWorkers: 'block', isMobile: mobile, hasTouch: mobile, reducedMotion: mobile ? 'reduce' : 'no-preference' });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url + path);
    if (path === '/') await ready(page, 'түргэн = 170');
    return page;
  }
  const page = await fresh(false);
  await page.locator('#btn-lang').click();
  await page.locator('#library-menu > summary').click();
  await page.locator('[data-library-example="colour"]').click();
  await ready(page, before);
  const old = await snapshot(page);
  await open(page, 'taas_colour_mix__a');
  const green = popup(page).locator('[data-colour="#22c55e"].taas-colour-swatch');
  await green.click();
  assert.equal(await exact(page).inputValue(), '#22c55e');
  assert.equal(await preview(page).getAttribute('data-colour'), '#22c55e');
  assert.deepEqual(await snapshot(page), old);
  await page.keyboard.press('ArrowRight');
  assert.equal(await exact(page).inputValue(), '#14b8a6');
  await page.keyboard.press('Tab');
  assert.ok(await exact(page).evaluate(el => el === document.activeElement));
  await exact(page).fill('#37A5C9');
  assert.equal(await preview(page).getAttribute('data-colour'), '#37a5c9');
  await page.keyboard.press('Escape');
  await popup(page).waitFor({ state: 'hidden' });
  assert.deepEqual(await snapshot(page), old);
  await page.waitForFunction(() => {
    const block = Blockly.getMainWorkspace().getBlocksByType('taas_colour_mix__a')[0];
    const field = block.getField('TEXT'), owner = Blockly.getFocusManager().getFocusedNode();
    // Mouse opening a shadow preserves Blockly's focus on its containing expression.
    return [field, block, block.getParent()].includes(owner) && document.activeElement === owner?.getFocusableElement();
  });

  await open(page, 'taas_colour_mix__a');
  await exact(page).fill('#GGGGGG');
  await popup(page).locator('[data-colour-apply]').click();
  assert.equal(await exact(page).getAttribute('aria-invalid'), 'true');
  assert.deepEqual(await snapshot(page), old);
  await exact(page).fill('#37A5C9');
  const priorUndo = await undo(page);
  if (process.env.TAAS_COLOUR_SHOTS) {
    await page.screenshot({path: process.env.TAAS_COLOUR_SHOTS + '/colour-picker-desktop.png'});
  }
  await popup(page).locator('[data-colour-apply]').click();
  await ready(page, after);
  assert.equal(await undo(page), priorUndo + 1);
  await page.evaluate(() => Blockly.getMainWorkspace().undo(false));
  await ready(page, before);
  await page.evaluate(() => Blockly.getMainWorkspace().undo(true));
  await ready(page, after);
  const bytes = await save(page);
  await page.close();

  const mobile = await fresh(true);
  await mobile.locator('#project-file').setInputFiles({
    name: 'Палитра.taasbundle', mimeType: 'application/json', buffer: bytes,
  });
  await ready(mobile, after);
  await mobile.locator('#studio-appearance').selectOption('dark');
  const mobileOld = await snapshot(mobile);
  await open(mobile, 'taas_colour_mix__a', true);
  assert.equal(await exact(mobile).inputValue(), '#37a5c9');
  assert.ok(await popup(mobile).evaluate(el => {
    const r = el.getBoundingClientRect();
    return r.x >= 0 && r.right <= innerWidth && r.y >= 0 && r.bottom <= innerHeight &&
      document.documentElement.scrollWidth <= innerWidth && getComputedStyle(el).animationName === 'none';
  }));
  const plane = popup(mobile).locator('.taas-colour-plane'), box = await plane.boundingBox();
  await mobile.touchscreen.tap(box.x + box.width * .42, box.y + box.height * .22);
  assert.notEqual(await preview(mobile).getAttribute('data-colour'), '#37a5c9');
  assert.deepEqual(await snapshot(mobile), mobileOld);
  if (process.env.TAAS_COLOUR_SHOTS) {
    await mobile.screenshot({path: process.env.TAAS_COLOUR_SHOTS + '/colour-picker-dark-390.png'});
  }
  await popup(mobile).locator('[data-colour-cancel]').tap();
  assert.deepEqual(await snapshot(mobile), mobileOld);

  // The plain colour block used by the game background opens exactly
  // the same UI and affects the actual WASM-rendered stage after Apply.
  await mobile.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [{
      type: 'taas_on_start', id: 'bgStart', x: 30, y: 30,
      inputs: { BODY: { block: { type: 'taas_game_background_color', id: 'bgSet', inputs: {
        COLOR: { shadow: { type: 'taas_colour', id: 'bgValue', fields: { TEXT: '#16213e' } } },
      }, next: { block: { type: 'taas_print', id: 'bgTrace', inputs: {
        VAL: { shadow: { type: 'taas_text', id: 'bgMarker', fields: { TEXT: 'colour-run' } } },
      } } } } } },
    }] } }, ws);
  });
  await ready(mobile, 'о.фон_өҥ("#16213e")');
  await open(mobile, 'taas_colour', true);
  await exact(mobile).fill('#234567');
  await popup(mobile).locator('[data-colour-apply]').tap();
  await ready(mobile, 'о.фон_өҥ("#234567")');
  await mobile.locator('#btn-run').tap();
  await mobile.locator('#output-view .output-line').filter({ hasText: 'colour-run' }).waitFor({ state: 'attached' });
  await mobile.waitForFunction(() => {
    const c = document.getElementById('stage-canvas');
    return [...c.getContext('2d').getImageData(c.width - 20, 20, 1, 1).data].join() === '35,69,103,255';
  });
  await mobile.close();

  const kit = await fresh(true, '/ui-kit.html');
  await kit.locator('#kit-colour-open').tap();
  await popup(kit).waitFor();
  await exact(kit).fill('#abcdef');
  await popup(kit).locator('[data-colour-apply]').tap();
  assert.equal(await kit.locator('#kit-colour-open').getAttribute('data-colour'), '#abcdef');
  assert.equal(await kit.locator('#code-view').count(), 0); // The standalone demo has no project.
  const range = kit.locator('#kit-slider input[type=range]');
  await range.press('ArrowRight');
  assert.equal(await kit.locator('#kit-slider .taas-slider-number').inputValue(), '46');
  assert.ok(await kit.locator('#value-picker-demo button').first().isVisible());
  if (process.env.TAAS_COLOUR_SHOTS) {
    await kit.locator('#kit-colour').scrollIntoViewIfNeeded();
    await kit.screenshot({path: process.env.TAAS_COLOUR_SHOTS + '/colour-kit-390.png'});
  }
  await kit.close();
  assert.deepEqual(errors, []);
}
