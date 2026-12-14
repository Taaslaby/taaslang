import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chooseExample } from './menu-helpers.js';

// Inspect the actual canvas. No fake frames, clocks or game controller access.
function positions([expected, moved]) {
  const canvas = document.querySelector('#stage-canvas');
  const { width, height } = canvas, ctx = canvas.getContext('2d');
  const buf = ctx.getImageData(0, 0, width, height).data;
  let left = Infinity, top = Infinity;
  for (let i = 0; i < buf.length; i += 4) {
    if (buf[i] === 239 && buf[i + 1] === 106 && buf[i + 2] === 56)
      left = Math.min(left, (i / 4) % width);
    if (buf[i] === 155 && buf[i + 1] === 205 && buf[i + 2] === 255)
      top = Math.min(top, Math.floor(i / 4 / width));
  }
  if (!Number.isFinite(left + top)) return false;
  const pos = [left * 420 / width, top * 300 / height];
  if (!expected) return pos;
  if (moved) return pos[0] > expected[0] + 30 && pos[1] > expected[1] + 25;
  return pos.every((n, i) => Math.abs(n - expected[i]) < 1);
}

export async function verifyActorFrames(browser, url, native = false) {
  const out = !native && process.env.TAAS_ACTORS_OUT;
  const errors = [];
  async function fresh() {
    const p = await browser.newPage({ viewport: { width: 1536, height: 940 }, serviceWorkers: 'block' });
    p.setDefaultTimeout(7500);
    p.on('pageerror', e => errors.push(e.message));
    await p.route('http*/**', route => {
      const target = new URL(route.request().url());
      if (target.origin === new URL(url).origin && (native || !target.pathname.startsWith('/api/'))) {
        return route.continue();
      }
      errors.push(target.href);
      return route.abort();
    });
    await p.goto(url);
    await p.waitForFunction(() => document.getElementById('code-view').textContent.includes('170'));
    await p.locator('#btn-lang').click();
    return p;
  }
  let p = await fresh();
  const click = id => p.locator('#' + id).click();

  async function source() { return p.locator('#code-view').textContent(); }
  async function download(id) {
    const pending = p.waitForEvent('download');
    await click(id);
    return readFile(await (await pending).path());
  }
  async function checkPlan(expected) {
    await p.waitForFunction(s => document.querySelector('#code-view').textContent === s, expected);
    assert.deepEqual(await p.locator('[data-tree-owner]').evaluateAll(rows => rows.map(r => r.dataset.treeOwner)), ['1', '2']);
    const frames = p.locator('.tree-scripts [data-tree-block]');
    assert.deepEqual(await frames.allTextContents(), ['Каждый кадр', 'Каждый кадр']);
    await frames.nth(1).press('Enter');
    await p.waitForFunction(() => document.querySelector('[data-sprite-id="2"]')?.getAttribute('aria-pressed') === 'true');
    await click('sprite-frame');
    assert.equal(await frames.count(), 2);
    const gap = await p.evaluate(() => {
      const blocks = Blockly.getMainWorkspace().getBlocksByType('taas_sprite_frame');
      const [a, b] = blocks.map(b => b.getSvgRoot().getBoundingClientRect()).sort((a, b) => a.x - b.x);
      return b.left - a.right;
    });
    assert.ok(gap > 0, 'Actor scripts overlap: ' + gap);
    assert.equal(await source(), expected);
    assert.ok(await p.locator('#score-badge').isHidden());
    const pos = await p.evaluate(positions, [null, false]);
    assert.ok(pos && pos[0] > 30 && pos[0] < 80 && pos[1] > 30 && pos[1] < 75, JSON.stringify(pos));
    await click('btn-run');
    await p.waitForFunction(positions, [pos, true]);
    assert.ok(await p.locator('#score-badge').isHidden());
    assert.ok(await p.locator('#sprite-frame').isDisabled());
    await click('btn-stop');
    await p.waitForFunction(positions, [pos, false]);
    await p.locator('#sprite-frame:enabled').waitFor();
  }
  const expected = (await readFile(new URL('../../examples/game/two-foxes.taas', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  await chooseExample(p, 'actors');
  await checkPlan(expected);
  assert.equal((await download('btn-download')).toString(), expected);
  await click('btn-file');
  const buffer = await download('btn-save-project');
  const project = JSON.parse(buffer);
  assert.equal(project.workspace.blocks.blocks.filter(b => b.type === 'taas_sprite_frame').length, 2);
  if (out) {
    await writeFile(join(out, 'Two-foxes.taasbundle'), buffer);
    await p.mouse.move(1, 1);
    await p.screenshot({ path: join(out, 'Two-foxes.png'), animations: 'disabled' });
  }
  await p.close();
  p = await fresh();
  await p.locator('#project-file').setInputFiles({ name: 'Two-foxes.taasbundle', mimeType: 'application/json', buffer });
  await checkPlan(expected);
  await p.setViewportSize({ width: 390, height: 844 });
  await p.locator('#sprite-frame').scrollIntoViewIfNeeded();
  assert.ok(await p.evaluate(() => {
    const r = document.querySelector('#sprite-frame').getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
  }));
  await p.setViewportSize({ width: 1536, height: 940 });
  const bad = await p.evaluate(() => {
    const ws = Blockly.getMainWorkspace(), tick = ws.newBlock('taas_on_tick');
    const move = ws.newBlock('taas_game_move');
    for (const b of [tick, move]) { b.initSvg(); b.render(); }
    tick.getInput('BODY').connection.connect(move.previousConnection);
    return move.id;
  });
  const hint = p.locator('#diagnostics [data-block-id]').filter({ hasText: 'нет владельца' });
  await hint.waitFor();
  assert.equal(await hint.getAttribute('data-block-id'), bad);
  await hint.click();
  await p.waitForFunction(id => Blockly.common.getSelected()?.id === id, bad);
  assert.deepEqual(await p.locator('[data-tree-owner]').evaluateAll(rows => rows.map(r => r.dataset.treeOwner)), ['1','2']);
  assert.ok(await p.locator('#score-badge').isHidden());
  assert.deepEqual(errors, []);
  await p.close();
}
