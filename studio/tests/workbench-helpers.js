import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chooseExample } from './menu-helpers.js';

export async function verifyWorkbench(browser, url, native = false) {
  const errors = [];
  async function fresh(touch = false) {
    const page = await browser.newPage({
      viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 1180 },
      hasTouch: touch, serviceWorkers: 'block', reducedMotion: touch ? 'reduce' : 'no-preference',
    });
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
    await page.locator('#btn-lang').click();
    return page;
  }
  let p = await fresh();
  const el = selector => p.locator(selector);
  const click = selector => el(selector).click();
  const press = key => p.keyboard.press(key);
  const draft = () => p.evaluate(() => localStorage.getItem('taas.studio.draft.v1'));
  const state = () => p.evaluate(() => Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()));
  const focused = selector => p.waitForFunction(s => document.activeElement?.matches(s), selector);
  const waitName = name => p.waitForFunction(n => document.getElementById('scope-name').textContent === n, name);
  const mode = value => p.waitForFunction(v => document.getElementById('workspace-dock').dataset.mode === v, value);
  const context = (owner, root = null) => p.waitForFunction(([o, id]) => {
    const chip = document.getElementById('script-scope');
    return chip.dataset.owner === String(o) && (chip.dataset.script ?? null) === id;
  }, [owner, root]);
  const common = el('#scripts-scene [data-tree-block]').first();
  const setup = await common.getAttribute('data-tree-block');
  await common.press('Enter');
  await context(0, setup);
  assert.ok(await el('#scope-rename').isHidden());
  await chooseExample(p, 'actors');
  await el('#scripts-2 button').waitFor();
  const original = await state(), untouched = await draft();
  const hats = original.blocks.blocks;
  const second = hats.find(b => b.fields.OWNER === '2');
  await click('[data-tree-owner="2"]');
  await context(2);
  await waitName('№ 2 · Зимний лисёнок');
  assert.equal(await el('#scope-icon canvas').count(), 1);
  const toggle = el('[data-group="2"]');
  await toggle.press('Enter');
  assert.ok(await el('#scripts-2').isHidden());
  await press('Space');
  await press('Tab');
  await focused('#scripts-2 button');
  await press('Enter');
  await context(2, second.id);
  await p.waitForFunction(id => Blockly.common.getSelected()?.id === id, second.id);

  // The actual command, not the hat, has no OWNER. Click its SVG path
  // with the other actor selected and its own folder closed.
  await toggle.press('Enter');
  await click('[data-tree-owner="1"]');
  await context(1);
  const point = await p.evaluate(() => {
    const b = Blockly.getMainWorkspace().getBlocksByType('taas_sprite_wait')[0];
    const rect = b.getSvgRoot().querySelector(':scope > .blocklyPath').getBoundingClientRect();
    return { x: rect.right - 15, y: rect.top + 15, id: b.id };
  });
  await p.mouse.click(point.x, point.y);
  await p.waitForFunction(id => Blockly.common.getSelected()?.id === id, point.id);
  await context(2, second.id);
  assert.equal(await toggle.getAttribute('aria-expanded'), 'true');
  assert.ok(await el('#scripts-2 [aria-current=true]').isVisible());
  assert.equal(await el('[data-tree-owner="2"]').getAttribute('aria-pressed'), 'true');
  assert.deepEqual(await state(), original);
  assert.equal(await draft(), untouched);

  const dialog = '[role=dialog] input';
  await click('#scope-rename');
  await el(dialog).fill('??');
  await press('Enter');
  await el(dialog + '[aria-invalid=true]').waitFor();
  await press('Escape');
  await focused('#scope-rename');
  assert.deepEqual(await state(), original);
  await press('Enter');
  await el(dialog).fill('Луна');
  await press('Enter');
  await focused('#scope-rename');
  await waitName('№ 2 · Луна');
  const renamed = structuredClone(original);
  renamed.scene.nodes.find(n => n.id === 2).name = 'Луна';
  assert.deepEqual(await state(), renamed);
  assert.equal(await el('#sprite-owner').textContent(), '№ 2 · Луна');
  await press('Control+z');
  await waitName('№ 2 · Зимний лисёнок');
  assert.deepEqual(await state(), original);
  await press('Control+y');
  await waitName('№ 2 · Луна');
  await context(2, second.id);
  assert.deepEqual(await state(), renamed);
  await p.waitForFunction(() => document.getElementById('code-view').textContent.includes('о.аат(2, "Луна")'));

  await el('#studio-appearance').selectOption('dark');
  const area = () => el('#blockly-div').boundingBox();
  const before = await area();
  const currentFocus = () => p.evaluate(() => document.activeElement.id);
  const focus = await currentFocus();
  await el('#dock-code').hover();
  await mode('peek');
  const box = await el('#panel-code').boundingBox();
  await p.mouse.move(box.x + 42, box.y + 54, { steps: 10 });
  assert.equal(await el('#workspace-dock').getAttribute('data-mode'), 'peek');
  assert.equal(await currentFocus(), focus);
  // A scrollbar or the Blockly toolbox must not obscure the code.
  assert.ok(await p.evaluate(({ x, y, width, height }) => [[x + 25, y + 32], [x + width - 35, y + height - 8]]
    .every(([a, b]) => document.elementFromPoint(a, b)?.closest('#panel-code')), box));
  assert.deepEqual(await area(), before);
  await p.mouse.move(2, 2);
  await mode('closed');
  await el('#dock-code').focus();
  await mode('peek');
  await press('Tab');
  await focused('#panel-code');
  await press('Escape');
  await mode('closed');
  await focused('#dock-code');
  await press('Enter');
  await mode('pinned');
  await press('Tab');
  await focused('#panel-code');
  assert.ok(await el('#scene-tree').isVisible());
  assert.deepEqual(await area(), before);
  const x = el('#sprite-x');
  await x.press('Control+a');
  await p.keyboard.insertText('100');
  await x.press('Control+z');
  assert.equal(await x.inputValue(), '322');
  await x.press('Escape');
  assert.equal(await el('#workspace-dock').getAttribute('data-mode'), 'pinned');
  assert.deepEqual(await state(), renamed);
  await click('#dock-output');
  await el('#panel-output').waitFor();
  await click('#dock-close');
  await mode('closed');
  await focused('#dock-output');
  await click('#btn-run');
  await focused('#stage-canvas');
  assert.ok(await el('#scope-rename').isDisabled());
  await el('#dock-code').press('Space');
  await mode('pinned');
  await press('Escape');
  await mode('closed');
  await click('#btn-stop');
  await el('#scope-rename:enabled').waitFor();
  await click('#btn-file');
  const pending = p.waitForEvent('download');
  await click('#btn-save-project');
  const bytes = await readFile(await (await pending).path());
  assert.deepEqual(JSON.parse(bytes).workspace, renamed);

  // A real child object remains visible when the parent's script list folds.
  await el('[data-tree-owner="2"]').dragTo(el('[data-tree-owner="1"]'));
  const child = el('.tree-children [data-tree-owner="2"]');
  await child.waitFor();
  await click('[data-group="1"]');
  assert.ok(await el('#scripts-1').isHidden());
  assert.ok(await child.isVisible());
  assert.equal((await state()).scene.nodes.find(n => n.id === 2).parent, 1);
  assert.deepEqual((await state()).blocks, original.blocks);
  await p.context().close();

  p = await fresh(true);
  await el('#project-file').setInputFiles({ name: 'Луна.taasbundle', mimeType: 'application/json', buffer: bytes });
  await el('[data-tree-owner="2"]').filter({ hasText: 'Луна' }).waitFor();
  assert.deepEqual(await state(), renamed);
  await el('#scripts-2 button').tap();
  await context(2, second.id);
  await waitName('№ 2 · Луна');
  await p.waitForFunction(() => {
    const field = document.getElementById('blockly-div').getBoundingClientRect();
    const rail = document.querySelector('#blockly-div .blocklyToolbox').getBoundingClientRect();
    const hat = Blockly.common.getSelected()?.getSvgRoot().getBoundingClientRect();
    return hat && hat.left >= rail.right && hat.top >= field.top && hat.top + 60 < innerHeight &&
      document.getElementById('script-scope').getBoundingClientRect().top >= 0;
  });
  await el('#dock-code').tap();
  await mode('pinned');
  assert.equal(await el('#panel-code').evaluate(e => getComputedStyle(e).animationName), 'none');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 390 &&
    ['scope-rename', 'dock-code', 'dock-output', 'btn-copy', 'dock-close'].every(id => {
      const r = document.getElementById(id).getBoundingClientRect();
      return r.width >= 32 && r.left >= 0 && r.right <= innerWidth;
    })));
  assert.ok(await p.evaluate(() => document.getElementById('panel-code').getBoundingClientRect().left >=
    document.querySelector('#blockly-div .blocklyToolbox').getBoundingClientRect().right));
  await el('#dock-code').tap();
  await mode('closed');
  await el('#sidebar-properties > summary').tap();
  await el('#node-delete').tap();
  await el('#scripts-orphans [data-orphan=true]').waitFor();
  await el('#scripts-orphans [data-orphan=true]').tap();
  await el('#script-scope[data-kind=orphan][data-owner="2"]').waitFor();
  assert.ok(await el('#scope-rename').isHidden());
  assert.equal(await el('#diagnostics [data-block-id]').first().getAttribute('data-block-id'), second.id);
  await el('[data-group=orphans]').press('Control+z');
  await waitName('№ 2 · Луна');
  assert.deepEqual(await state(), renamed);
  await p.context().close();
  assert.deepEqual(errors, []);
}
