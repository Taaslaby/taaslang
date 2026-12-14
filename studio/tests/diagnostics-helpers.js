import assert from 'node:assert/strict';

// Same UI assertions against the Rust HTTP server and a plain static host.
export async function verifyDiagnostics(page, url, native = false) {
  const errors = [], checks = [], runs = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => { if (r.status() >= 400) errors.push(r.url()); });
  page.on('request', r => {
    const path = new URL(r.url()).pathname;
    if (path === '/api/check') checks.push(r.postData());
    if (path === '/api/run' || path.startsWith('/api/game/')) runs.push(path);
  });
  page.setDefaultTimeout(7500);
  await page.goto(url);
  const panel = page.locator('#diagnostics');
  const error = panel.locator('button.diagnostic-error');
  const warning = panel.locator('button.diagnostic-warning');
  const idle = () => page.waitForFunction(() =>
    document.querySelector('#diagnostics').getAttribute('aria-busy') === 'false');
  const current = () => page.evaluate(() => Blockly.common.getSelected()?.id);
  await page.waitForFunction(() => document.querySelector('#code-view .hl-keyword'));
  await idle();
  assert.ok(await panel.isHidden());
  if (native) assert.equal(checks.length, 1);

  const id = await page.evaluate(() => {
    const block = Blockly.getMainWorkspace().getBlocksByType('taas_var_decl')[0];
    block.setFieldValue('арай', 'NAME');
    return block.id;
  });
  await error.waitFor();
  assert.equal(await error.getAttribute('data-block-id'), id);
  const code = await page.locator('#code-view').textContent();
  const line = code.split('\n').findIndex(v => v.includes('баар арай = 170')) + 1;
  assert.ok(line > 1, code);
  assert.ok((await error.textContent()).includes(line + ':6'));
  assert.ok((await error.textContent()).includes('Блогу көрдөр'));
  await page.locator('#btn-lang').click();
  assert.ok((await error.textContent()).includes('Показать блок'));
  await error.click();
  assert.equal(await current(), id);
  if (process.env.TAAS_DIAGNOSTIC_SCREENSHOT && !native) {
    await page.mouse.move(1, 1);
    await page.screenshot({ path: process.env.TAAS_DIAGNOSTIC_SCREENSHOT });
  }
  await page.evaluate(id => Blockly.getMainWorkspace().getBlockById(id).setFieldValue('түргэн', 'NAME'), id);
  await error.waitFor({ state: 'hidden' });
  await idle();
  assert.ok(await panel.isHidden());
  assert.equal(await page.locator('#output-view .output-line, #output-view .output-err').count(), 0);
  assert.ok(await page.locator('#btn-stop').isDisabled());

  const loose = await page.evaluate(() => {
    const block = Blockly.getMainWorkspace().newBlock('taas_number');
    block.initSvg();
    block.render();
    block.moveBy(610, 100);
    return block.id;
  });
  await warning.waitFor();
  assert.equal(await warning.getAttribute('data-block-id'), loose);
  await warning.click();
  assert.equal(await current(), loose);
  await page.evaluate(id => Blockly.getMainWorkspace().getBlockById(id).dispose(false), loose);
  await warning.waitFor({ state: 'hidden' });
  await idle();
  assert.ok(await panel.isHidden());

  const before = checks.length;
  await page.evaluate(() => Blockly.getMainWorkspace().getTopBlocks(true)[0].moveBy(48, 0));
  await page.waitForFunction(() =>
    JSON.parse(localStorage.getItem('taas.studio.draft.v1'))?.workspace.blocks.blocks[0].x === 72);
  assert.equal(await panel.getAttribute('aria-busy'), 'false', 'layout-only must not schedule lint');
  assert.equal(checks.length, before);
  if (native) assert.ok(checks.some(text => text.includes('баар арай = 170')));
  else assert.deepEqual(checks, []);
  assert.deepEqual(runs, []);
  assert.deepEqual(errors, []);
}
