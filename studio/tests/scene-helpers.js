import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { legacyFixture, treeFixture } from './scene-fixture.js';

async function openPage(browser, url, native, errors) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(7500);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('http*/**', route => {
    const target = new URL(route.request().url());
    if (target.origin === new URL(url).origin && (native || !target.pathname.startsWith('/api/'))) {
      return route.continue();
    }
    errors.push(target.href);
    return route.abort();
  });
  await page.goto(url);
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  return page;
}

const code = p => p.locator('#code-view').textContent();
const state = p => p.evaluate(() => Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()));
const draft = p => p.evaluate(() => localStorage.getItem('taas.studio.draft.v1'));
const click = (p, id) => p.locator('#' + id).click();
const input = (p, stem, buffer) => p.locator('#project-file').setInputFiles({
  name: stem + '.taasbundle', mimeType: 'application/json', buffer,
});
async function open(p, stem, buffer) {
  await input(p, stem, buffer);
  await p.waitForFunction(s => document.getElementById('project-name').textContent.trim() === s, stem);
  await p.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
}
async function save(p) {
  await click(p, 'btn-file');
  const pending = p.waitForEvent('download');
  await click(p, 'btn-save-project');
  return readFile(await (await pending).path());
}

export async function verifyScene(browser, url, native = false) {
  const errors = [];
  let p = await openPage(browser, url, native, errors);
  // First establish a real local draft. Neither a rejected import nor a
  // successful read of a different document can silently replace this slot.
  await click(p, 'btn-file');
  await click(p, 'btn-new-project');
  await click(p, 'btn-add-sprite');
  await click(p, 'sprite-click');
  await click(p, 'sprite-next');
  await p.waitForFunction(() => document.getElementById('code-view').textContent.includes('о.кэлэр_ойуу()') &&
    localStorage.getItem('taas.studio.draft.v1')?.includes('taas_sprite_next_costume'));
  const protectedDraft = await draft(p), before = await state(p);
  const old = legacyFixture();
  old.workspace.blocks.blocks[1].inputs.BODY.block.inputs.COSTUME.shadow.fields.NUM = 99;
  await input(p, 'bad', Buffer.from(JSON.stringify(old)));
  await p.locator('.output-err').filter({ hasText: /Ойуу нүөмэрэ|порядок костюмов/ }).waitFor();
  assert.deepEqual(await state(p), before);
  assert.equal(await draft(p), protectedDraft);

  // The actual user path: deleting the last sprite must not drop its hat,
  // disable Add, or bind that event to the next object.
  await p.locator('[data-tab="scene"]').click();
  const id = before.blocks.blocks[0].id;
  await p.locator('#sidebar-properties > summary').click();
  await click(p, 'node-delete');
  const orphan = () => p.locator('#scene-tree [data-orphan=true]');
  await orphan().waitFor();
  assert.equal(await p.locator('#btn-add-sprite').isEnabled(), true);
  assert.equal(await orphan().getAttribute('data-tree-block'), id);
  const warning = p.locator('#diagnostics .diagnostic-warning').first();
  await warning.waitFor();
  assert.equal(await warning.getAttribute('data-block-id'), id);
  assert.ok(!(await code(p)).includes('о.баттаа('));
  await p.locator('#btn-add-sprite').focus();
  await p.keyboard.press('Control+z');
  await p.waitForFunction(() => taasStage().objects.some(o => o.id === 1));
  assert.deepEqual(await state(p), before);
  assert.ok((await code(p)).includes('о.баттаа(1,'));
  await p.locator('#btn-add-sprite').focus();
  await p.keyboard.press('Control+y');
  await orphan().waitFor();
  await click(p, 'btn-add-sprite');
  await p.waitForFunction(() => taasStage().objects[0]?.id === 2);
  assert.ok(!(await code(p)).includes('о.баттаа('));
  const copy = await save(p);
  await p.context().close();

  p = await openPage(browser, url, native, errors);
  await open(p, 'orphan', copy);
  await orphan().waitFor();
  assert.equal(await orphan().getAttribute('data-tree-block'), id);
  await click(p, 'btn-run');
  await p.waitForFunction(() => !taasStage().text);
  assert.deepEqual(await p.evaluate(() => taasStage().objects.map(o => [o.id, o.click])), [[2, false]]);
  assert.equal(await p.locator('#status-dot.is-error').count(), 0);
  await open(p, 'hierarchy', Buffer.from(JSON.stringify(treeFixture())));
  const frame = () => p.evaluate(() => taasStage().objects.map(o => [o.id, o.x, o.y, o.angle, o.scale]));
  const expected = [[1, 100, 150, 90, 1.5], [2, 140, 150, 135, 1.875], [3, 240, 156, 315, 0.9375]];
  assert.deepEqual(await frame(), expected);
  // Static projects do not keep Stop enabled. Only sample the picture
  // strip, not the idle HUD or the editor's transient corner handles.
  const pixels = () => p.locator('#stage-canvas').evaluate(canvas => {
    const ctx = canvas.getContext('2d');
    const x = canvas.width / 420, y = canvas.height / 300;
    return Array.from(ctx.getImageData(70 * x, 126 * y, 205 * x, 48 * y).data);
  });
  const image = await pixels();
  await click(p, 'btn-run');
  await p.waitForFunction(() => !taasStage().text);
  assert.deepEqual(await frame(), expected);
  const running = await pixels();
  assert.equal(running.length, image.length);
  // Chrome's two raster passes can differ on a few antialiased edge
  // pixels. Moving or losing even the smallest sprite fails this bound.
  const changed = image.filter((v, i) => Math.abs(running[i] - v) > 4).length;
  assert.ok(changed / image.length < 0.005, changed + ' colour channels changed');
  await p.context().close();
  assert.deepEqual(errors, []);
  await verifyLegacy(browser, url, native, [['old', Buffer.from(JSON.stringify(legacyFixture()))]]);
}

// Also used for the archived game corpus. Do not depend on Git history at
// runtime or in release-source test runs. Each export reopens in a new tab
// AND a new isolated storage/PNG registry.
export async function verifyLegacy(browser, url, native, cases) {
  const errors = [];
  for (const [name, original] of cases) {
    const src = JSON.parse(original);
    let p = await openPage(browser, url, native, errors);
    await open(p, name, original);
    const generated = await code(p);
    const candidate = await state(p);
    const saved = await save(p);
    const out = JSON.parse(saved);
    assert.deepEqual(out.manifest.assets, src.manifest.assets, name);
    assert.deepEqual(out.manifest.modules, src.manifest.modules, name);
    assert.deepEqual(out.manifest.builtins, ['оонньуу@2']);
    assert.equal(out.manifest.version, src.manifest.version);
    for (const { id, x, y } of src.workspace.blocks.blocks) {
      const current = out.workspace.blocks.blocks.find(b => b.id === id);
      assert.deepEqual([current.x, current.y], [x, y], name + ': ' + id);
    }
    assert.equal(await draft(p), null);
    await p.context().close();
    p = await openPage(browser, url, native, errors);
    await open(p, name + '-saved', saved);
    assert.deepEqual(await state(p), candidate);
    assert.equal(await code(p), generated);
    const before = await p.evaluate(() => taasStage().objects.map(o => o.id));
    await click(p, 'btn-run');
    // WASM exposes Stop as soon as the worker request is cancellable.
    // Wait for input ownership, which is granted only after the first frame.
    await p.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
    assert.deepEqual(await p.evaluate(() => taasStage().objects.map(o => o.id)), before);
    if (name === 'old') {
      const target = await p.locator('#stage-canvas').boundingBox();
      await p.mouse.click(target.x + 176 * target.width / 420, target.y + 180 * target.height / 300);
      await p.waitForFunction(() => taasStage().objects.find(o => o.id === 2)?.costume === 'fox');
    }
    if (name === 'door-costumes') {
      const door = [];
      for (let b = src.workspace.blocks.blocks[0].inputs.BODY.block; b; b = b.next?.block) {
        if (b.type === 'taas_game_costume' && b.fields.OWNER === '2') door.push(b.fields.ASSET);
      }
      assert.equal(door.length, 3);
      assert.equal(await p.evaluate(() => taasStage().objects.find(o => o.id === 2).costume), door[0]);
      const wait = key => p.waitForFunction(id => taasStage().objects.find(o => o.id === 2)?.costume === id, key);
      await p.keyboard.down('ArrowRight');
      await wait(door[1]);
      await p.keyboard.up('ArrowRight');
      await wait(door[2]);
    }
    if (name === 'lantern') {
      assert.equal(await p.evaluate(() => taasStage().objects.filter(o => o.tags?.includes('монета')).length), 5);
      await p.keyboard.down('ArrowUp');
      await p.waitForFunction(() => taasStage().text.includes('1 / 5'));
      await p.keyboard.up('ArrowUp');
    }
    await click(p, 'btn-stop');
    await p.context().close();
  }
  assert.deepEqual(errors, []);
}
