import assert from 'node:assert/strict';
import { chooseExample } from './menu-helpers.js';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function verifyFirstSprite(browser, url, native = false) {
  const errors = [];
  const origin = new URL(url).origin;
  const out = native ? null : process.env.TAAS_FIRST_SPRITE_OUT;
  async function fresh(width = 1440) {
    const page = await browser.newPage({
      viewport: { width, height: width === 390 ? 844 : 988 }, serviceWorkers: 'block',
    });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http*/**', route => {
      const u = new URL(route.request().url());
      if (u.origin === origin && (native || !u.pathname.startsWith('/api/'))) return route.continue();
      errors.push(u.href);
      return route.abort();
    });
    await page.goto(url);
    await page.locator('#panel-scene.is-active').waitFor();
    await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
    return page;
  }
  let page = await fresh();
  const click = selector => page.locator(selector).click();
  const code = () => page.locator('#code-view').textContent();
  const ready = text => page.waitForFunction(s => document.getElementById('code-view').textContent.includes(s), text);
  const draft = () => page.evaluate(() => localStorage.getItem('taas.studio.draft.v1'));
  const save = async selector => {
    const download = page.waitForEvent('download');
    await click(selector);
    return readFile(await (await download).path());
  };
  const blank = async () => {
    await chooseExample(page, 'empty');
    await page.locator('#first-sprite').waitFor();
    assert.equal(await page.evaluate(() => Blockly.getMainWorkspace().getAllBlocks(false).length), 0);
    assert.equal(await page.locator('#scene-tree [data-tree-owner]').count(), 0);
  };
  const go = async (x, y, drag = false) => {
    const stage = page.locator('#stage-canvas');
    await stage.scrollIntoViewIfNeeded();
    const box = await stage.boundingBox();
    if (drag) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
    }
    await page.mouse.move(box.x + box.width * x / 420, box.y + box.height * y / 300, { steps: 4 });
    if (drag) await page.mouse.up();
    else { await page.mouse.down(); await page.mouse.up(); }
  };
  // Sample the real canvas, not private VM state or the selected thumbnail.
  const colour = (x, y, winter) => page.waitForFunction(({ x, y, winter }) => {
    const c = document.querySelector('#stage-canvas');
    const data = c.getContext('2d').getImageData(c.width * x / 420 - 9, c.height * y / 300 - 9, 18, 18).data;
    const [r, g, b] = winter ? [155, 205, 255] : [239, 106, 56];
    let pixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === r && data[i + 1] === g && data[i + 2] === b) pixels++;
    }
    return pixels > 5;
  }, { x, y, winter });

  await click('#btn-lang');
  const begin = performance.now();
  await blank();
  await click('#btn-add-sprite');
  assert.equal(await page.locator('#costume-list button').count(), 2);
  assert.equal(await page.locator('#sprite-x').inputValue(), '210');
  await go(258, 119, true);
  await page.waitForFunction(() => document.getElementById('sprite-x').value !== '210');
  const x = Number(await page.locator('#sprite-x').inputValue());
  const y = Number(await page.locator('#sprite-y').inputValue());
  assert.ok(Math.abs(x - 258) <= 1 && Math.abs(y - 119) <= 1);
  await ready('о.спрайт(1, "fox", ' + x + ', ' + y + ')');
  await click('#sprite-click');
  await click('#sprite-next');
  await ready('о.кэлэр_ойуу()');
  assert.ok(await page.evaluate(() => {
    const hats = Blockly.getMainWorkspace().getBlocksByType('taas_sprite_click');
    return hats.length === 1 && hats[0].getInputTargetBlock('BODY')?.type === 'taas_sprite_next_costume';
  }));
  const source = await code();
  assert.ok(!source.includes('саҕырат') && !source.includes('кадр'));
  await click('#btn-run');
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  await colour(x, y, false);
  await go(x, y);
  await colour(x, y, true);
  console.log('Blank sheet to first in-game colour change (automated, ms):', Math.round(performance.now() - begin));
  await go(x, y);
  await colour(x, y, false);
  await click('#btn-stop');
  await page.locator('#sprite-click:enabled').waitFor();
  await colour(x, y, false);

  const saved = await draft();
  assert.equal(await page.evaluate(() => Blockly.getMainWorkspace().getBlocksByType('taas_on_start').length), 0);
  assert.ok(await page.locator('#sprite-main').isHidden());
  assert.ok(await page.locator('#scene-components').isHidden());
  await click('#sidebar-properties > summary');
  assert.ok(await page.locator('#scene-components').isVisible());
  assert.ok(await page.locator('#scene-world').isVisible());
  const selected = () => page.evaluate(async () => {
    // Check after rendering, not only during the keyboard event itself.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return Blockly.common.getSelected()?.type;
  });
  const script = page.locator('.tree-scripts [data-tree-block]').first();
  await script.focus();
  await page.keyboard.press('Enter');
  assert.equal(await selected(), 'taas_sprite_click');
  assert.equal(await page.locator('[data-tree-owner="1"]').getAttribute('aria-pressed'), 'true');
  await click('#sprite-click'); // revisit, not duplicate
  assert.equal(await code(), source);
  assert.equal(await draft(), saved);
  for (const tab of ['code', 'output', 'scene']) {
    await click('[data-tab="' + tab + '"]');
    assert.ok(await page.locator('#panel-' + tab).isVisible());
    assert.equal(await page.locator('#btn-copy').isVisible(), tab === 'code');
  }
  if (out) {
    await page.mouse.move(1, 1);
    await page.locator('#diagnostics[aria-busy="false"]').waitFor({ state: 'attached' });
    await page.screenshot({ path: join(out, 'Fox-Studio.png'), fullPage: true, animations: 'disabled' });
  }
  await page.locator('#btn-file').click();
  const bytes = await save('#btn-save-project');
  const bundle = JSON.parse(bytes);
  assert.equal(bundle.manifest.version, 1);
  assert.deepEqual(bundle.manifest.assets, []);
  await page.locator('#btn-file').click();
  const exported = await save('#btn-download');
  assert.equal(exported.toString(), source);
  if (out) {
    await writeFile(join(out, 'Fox.taasbundle'), bytes);
    await writeFile(join(out, 'Fox.taas'), exported);
  }
  await click('#btn-add-sprite');
  await ready('о.спрайт(2,');
  await click('[data-tree-owner="1"]');
  assert.equal(await page.locator('#sprite-x').inputValue(), String(x));
  await click('[data-tree-owner="2"]');
  assert.equal(await page.locator('[data-sprite-id="2"]').getAttribute('aria-pressed'), 'true');
  await go(x, y);
  await page.waitForSelector('[data-tree-owner="1"][aria-pressed=true]');
  await click('[data-sprite-id="2"]');
  await page.waitForSelector('[data-tree-owner="2"][aria-pressed=true]');
  // Edit components of the scene node and the world, then Undo back.
  await page.locator('#node-angle').fill('30');
  await page.locator('#node-angle').press('Enter');
  await page.locator('#node-angle').dispatchEvent('change');
  await ready('о.объект(2).эргиир = 30');
  await page.locator('#node-scale').fill('150');
  await page.locator('#node-scale').dispatchEvent('change');
  await ready('о.объект(2).кээмэй = 150');
  await page.locator('#node-tags').fill('враг, лед');
  await page.locator('#node-tags').dispatchEvent('change');
  await ready('о.бэлиэ(2, "лед")');
  await click('#node-solid');
  await ready('о.кытаанах(2)');
  await page.locator('#world-w').fill('800');
  await page.locator('#world-w').dispatchEvent('change');
  await ready('о.эйгэ(800, 300)');
  await page.locator('#camera-follow').selectOption('1');
  await ready('о.камера_батыс(1)');
  await click('#node-delete');
  await page.waitForFunction(() => !document.getElementById('code-view').textContent.includes('о.спрайт(2,'));
  await page.locator('#sprite-click').focus();
  await page.keyboard.press('Control+z');
  await ready('о.спрайт(2,');
  await page.close();

  page = await fresh(390);
  await page.locator('#project-file').setInputFiles({
    name: 'Fox.taasbundle', mimeType: 'application/json', buffer: bytes,
  });
  await ready('о.кэлэр_ойуу()');
  assert.equal(await code(), source);
  assert.ok(await page.locator('#btn-stop').isDisabled());
  await click('.tree-scripts [data-tree-block]');
  assert.equal(await selected(), 'taas_sprite_click');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (out) await page.screenshot({ path: join(out, 'Fox-390.png'), fullPage: true, animations: 'disabled' });
  await click('#btn-run');
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  await go(x, y);
  await colour(x, y, true);
  await click('#btn-stop');
  await colour(x, y, false);
  await blank();
  await click('#first-sprite');
  await ready('о.спрайт(1, "fox"');
  await page.locator('#sprite-click').focus();
  await page.keyboard.press('Control+z');
  await page.locator('#first-sprite').waitFor();
  assert.equal(await page.evaluate(() => Blockly.getMainWorkspace().getAllBlocks(false).length), 0);
  await page.locator('#first-sprite').focus();
  await page.keyboard.press('Control+Shift+z');
  await ready('о.спрайт(1, "fox"');
  await page.close();
  assert.deepEqual(errors, []);
}
