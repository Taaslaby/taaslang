import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function verifyDecor(browser, url, native = false) {
  const out = !native && process.env.TAAS_DECOR_OUT;
  const errors = [];
  async function fresh() {
    const p = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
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
  async function blank() {
    await click('btn-file');
    await click('btn-new-project');
    await p.locator('#first-sprite').waitFor();
  }
  async function download(id) {
    const pending = p.waitForEvent('download');
    await click(id);
    return readFile(await (await pending).path());
  }
  // Real pointer from the flyout. Blockly is queried only for the target
  // socket, never used to inject a block or change its fields.
  const rail = () => p.locator('.blocklyToolbox [role="treeitem"]');
  async function scrollFlyout(type) {
    const fly = p.locator('.blocklyToolboxFlyout');
    const node = p.locator('.blocklyToolboxFlyout .' + type + ' > .blocklyPath').first();
    await node.waitFor();
    const fb = await fly.boundingBox();
    for (let i = 0; i < 12; i++) {
      const r = await node.boundingBox();
      if (r && r.y >= fb.y + 20 && r.y + r.height <= fb.y + fb.height - 20) break;
      const delta = r.y < fb.y + 20 ? -180 : 180;
      await p.mouse.move(fb.x + fb.width / 2, fb.y + fb.height / 2);
      await p.mouse.wheel(0, delta);
      await p.waitForTimeout(40);
    }
  }
  async function drag(type, x, y) {
    await scrollFlyout(type);
    const node = p.locator('.blocklyToolboxFlyout .' + type + ' > .blocklyPath').first();
    await node.waitFor();
    const r = await node.boundingBox();
    await p.mouse.move(r.x + 19, r.y + 19);
    await p.mouse.down();
    await p.mouse.move(r.x + 35, r.y + 19, { steps: 4 });
    await p.mouse.move(x, y, { steps: 17 });
    await p.mouse.up();
    await p.waitForFunction(t => !Blockly.getMainWorkspace().isDragging() &&
      Blockly.getMainWorkspace().getBlocksByType(t).length === 1, type);
    await p.keyboard.press('Escape');
  }
  async function treeOnly() {
    await p.locator('[data-sprite-id="1"]').waitFor();
    assert.equal(await p.locator('[data-sprite-id]').count(), 1);
    assert.deepEqual(await p.locator('[data-tree-owner]').evaluateAll(nodes =>
      nodes.map(n => n.dataset.treeOwner)), ['1']);
    assert.equal(await p.locator('#sprite-x').inputValue(), '210');
    assert.equal(await p.locator('#sprite-y').inputValue(), '150');
    const pixels = await p.locator('#stage-canvas').evaluate(canvas => {
      const ctx = canvas.getContext('2d');
      return [[210, 150], [50, 150], [115, 150], [185, 60]].map(([x, y]) =>
        Array.from(ctx.getImageData(x * canvas.width / 420, y * canvas.height / 300, 1, 1).data.slice(0, 3)));
    });
    const sky = [225, 243, 245];
    assert.deepEqual(pixels, [[149, 214, 111], sky, sky, sky]);
  }
  async function playStatic() {
    await click('btn-run');
    // Wait until the idle label is gone; a static project has no Stop loop.
    await p.waitForFunction(() => {
      const c = document.getElementById('stage-canvas');
      return c.getContext('2d').getImageData(c.width * 20 / 420, c.height * 22 / 300, 1, 1).data[0] > 170;
    });
    assert.ok(await p.locator('#btn-stop').isDisabled());
  }
  const sample = await p.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = c.height = 8;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#ff997e';
    ctx.fillRect(0, 0, 8, 8);
    return c.toDataURL('image/png').split(',')[1];
  });
  async function importPng() {
    await p.locator('#asset-file').setInputFiles({
      name: 'Пример.png', mimeType: 'image/png', buffer: Buffer.from(sample, 'base64'),
    });
    await p.locator('#asset-select').waitFor();
  }
  await blank();
  await importPng(); // Being in the picker does not assign a sprite or a background.
  await rail().first().click();
  await drag('taas_on_start', 620, 172);
  await p.locator('#sprite-inspector[data-empty]').waitFor();
  await rail().nth(2).click();
  await scrollFlyout('taas_game_sprite');
  const [x, y] = await p.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    const [start] = ws.getBlocksByType('taas_on_start');
    const [tree] = ws.getFlyout().getWorkspace().getBlocksByType('taas_game_sprite');
    const point = c => {
      const { x, y } = c.getOffsetInBlock();
      return new DOMPoint(x, y).matrixTransform(c.getSourceBlock().getSvgRoot().getScreenCTM());
    };
    const socket = point(start.getInput('BODY').connection), plug = point(tree.previousConnection);
    const rect = tree.pathObject.svgPath.getBoundingClientRect();
    return [socket.x - plug.x + rect.x + 19, socket.y - plug.y + rect.y + 19];
  });
  await drag('taas_game_sprite', x, y);
  await treeOnly();
  const expected = 'киллэр "оонньуу" о курдук\n\nо.спрайт(1, "default", 210, 150)\n';
  await p.waitForFunction(code => document.getElementById('code-view').textContent === code, expected);
  if (out) {
    await p.mouse.move(1, 1);
    await p.screenshot({ path: join(out, 'Decor-after.png'), animations: 'disabled' });
  }
  await click('btn-file');
  const text = await download('btn-download');
  assert.equal(text.toString(), expected);
  await playStatic();
  await treeOnly();
  await click('btn-file');
  const buffer = await download('btn-save-project');
  assert.equal(JSON.parse(buffer).manifest.assets.length, 1);
  if (out) {
    await writeFile(join(out, 'Decor.taas'), text);
    await writeFile(join(out, 'Decor.taasbundle'), buffer);
  }
  // Still the original empty sheet and one hand-connected tree: now give
  // that tree its own frame, without opening a preset or adding a player.
  await click('sprite-frame');
  const mine = 'о.кадр(1, спрайт_1_кадр)';
  await p.waitForFunction(text => document.querySelector('#code-view').textContent.includes(text), mine);
  await click('sprite-frame');
  assert.equal(await p.locator('.tree-scripts [data-tree-block]').count(), 1);
  assert.ok((await p.locator('#code-view').textContent()).includes('о.хамсат(1, 0)'));
  await treeOnly();
  await click('btn-run');
  await p.waitForFunction(() => {
    const c = document.querySelector('#stage-canvas'), ctx = c.getContext('2d');
    for (let x = 245; x < 410; x += 2) {
      const px = ctx.getImageData(c.width * x / 420, c.height / 2, 1, 1).data;
      if (px[0] === 149 && px[1] === 214 && px[2] === 111) return true;
    }
  });
  await click('btn-stop');
  await treeOnly();
  await p.close();

  p = await fresh();
  await p.locator('#project-file').setInputFiles({ name: 'Decor.taasbundle', mimeType: 'application/json', buffer });
  await treeOnly();
  await playStatic();
  await treeOnly();
  await rail().first().click();
  await drag('taas_on_tick', 490, 386);
  await p.waitForFunction(() => document.getElementById('code-view').textContent.includes('сцена_кадр'));
  await treeOnly();
  if (out) { await click('btn-file'); await writeFile(join(out, 'Decor-tick.taas'), await download('btn-download')); }
  await click('btn-run');
  await p.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  await treeOnly();
  await click('btn-stop');
  await treeOnly();
  await p.close();

  p = await fresh();
  await blank();
  await importPng();
  await click('btn-asset-apply');
  await p.locator('#sprite-inspector[data-empty]').waitFor();
  assert.equal(await p.locator('[data-tree-owner]').count(), 0);
  await playStatic();
  await p.mouse.move(500, 300);
  const scene = p.locator('#stage-canvas');
  await scene.hover();
  assert.deepEqual(await scene.evaluate(c => {
    const ctx = c.getContext('2d');
    return [50, 115, 210].map(x =>
      Array.from(ctx.getImageData(x * c.width / 420, c.height / 2, 1, 1).data.slice(0, 3)));
  }), Array(3).fill([255, 153, 126]));
  await click('btn-add-sprite');
  await p.locator('[data-sprite-id="1"]').waitFor();
  assert.equal(await p.locator('[data-sprite-id]').count(), 1);
  assert.equal(await p.locator('#sprite-x').inputValue(), '210');
  assert.deepEqual(errors, []);
  await p.close();
}
