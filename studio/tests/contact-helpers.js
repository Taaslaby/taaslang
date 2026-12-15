import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chooseExample } from './menu-helpers.js';

// Read actual costume pixels, not private VM state. Observe each painted
// fox, even while stationary: polling one animation frame could miss spam.
function watchFox() {
  const draw = CanvasRenderingContext2D.prototype.drawImage;
  window.foxPaints = [];
  CanvasRenderingContext2D.prototype.drawImage = function (img, ...args) {
    const result = draw.call(this, img, ...args);
    if (this.canvas.id !== 'stage-canvas' || args[2] !== 40 || !img.getContext) return result;
    const rgba = img.getContext('2d').getImageData(0, 0, img.width, img.height).data;
    for (let i = 0; i < rgba.length; i += 4) {
      const red = rgba[i] === 239 && rgba[i+1] === 106 && rgba[i+2] === 56;
      const white = rgba[i] === 155 && rgba[i+1] === 205 && rgba[i+2] === 255;
      if (red || white) {
        window.foxPaints.push([args[0] + args[2] / 2, red ? 'fox' : 'snowfox']);
        break;
      }
    }
    return result;
  };
}

export async function verifyContacts(browser, url, native = false) {
  const out = !native && process.env.TAAS_CONTACTS_OUT;
  const errors = [];
  async function fresh() {
    const p = await browser.newPage({ viewport: { width: 1728, height: 1000 }, serviceWorkers: 'block' });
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
    await p.addInitScript(watchFox);
    await p.goto(url);
    await p.waitForFunction(() => document.getElementById('code-view').textContent.includes('170'));
    await p.locator('#btn-lang').click();
    return p;
  }
  let p = await fresh();
  const click = selector => p.locator(selector).click();
  const code = expected => p.waitForFunction(s => document.querySelector('#code-view').textContent === s, expected);
  const scripts = () => p.evaluate(() => Blockly.getMainWorkspace().getBlocksByType('taas_sprite_contact')
    .map(b => [b.id, b.getFieldValue('OWNER'), b.getFieldValue('TARGET'), b.getInputTargetBlock('BODY')?.id]));
  const source = (await readFile(new URL('../../examples/game/fox-tree.taas', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  const renamed = source.replace('Харыйа', 'Кыра харыйа');
  const rename = () => click('#sprite-rename');
  const input = () => p.locator('[role=dialog] input');
  const waitFox = (x, costume) => p.waitForFunction(([x, costume]) => {
    const last = window.foxPaints.at(-1);
    return last?.[0] === x && last[1] === costume;
  }, [x, costume]);

  async function play() {
    await waitFox(120, 'fox');
    await click('#btn-run');
    await p.locator('#btn-stop:enabled').waitFor();
    assert.ok(await p.locator('#sprite-rename').isDisabled());
    // Stop can become enabled while the WASM Worker is still compiling.
    // Play gives the canvas focus only after enabling keyboard input.
    await p.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
    await p.keyboard.down('ArrowRight');
    await waitFox(216, 'snowfox');
    const begin = await p.evaluate(() => window.foxPaints.length - 1);
    await p.waitForFunction(i => window.foxPaints.length > i + 10, begin);
    await p.keyboard.up('ArrowRight');
    assert.ok(await p.evaluate(i => window.foxPaints.slice(i).every(
      ([x, costume]) => x === 216 && costume === 'snowfox'), begin));
    await p.keyboard.down('ArrowLeft');
    await p.waitForFunction(() => window.foxPaints.at(-1)?.[0] <= 196);
    await p.keyboard.up('ArrowLeft');
    assert.equal(await p.evaluate(() => window.foxPaints.at(-1)[1]), 'snowfox');
    await p.keyboard.down('ArrowRight');
    await waitFox(216, 'fox');
    await p.keyboard.up('ArrowRight');
    await click('#btn-stop');
    await waitFox(120, 'fox');
  }
  await chooseExample(p, 'meet');
  await code(source);
  const original = await scripts();
  assert.equal(original.length, 1);
  assert.deepEqual(original[0].slice(1, 3), ['1', '2']);
  await p.locator('[data-tree-owner="2"]').filter({ hasText: 'Харыйа' }).click();
  await rename();
  await input().fill('САҺЫЛ');
  await input().press('Enter');
  await p.locator('[role=dialog] input[aria-invalid=true]').waitFor();
  await input().press('Escape');
  await code(source);
  await rename();
  await input().fill('Кыра харыйа');
  await input().press('Enter');
  await code(renamed);
  await p.locator('[data-tree-owner="2"]').filter({ hasText: 'Кыра харыйа' }).waitFor();
  await p.locator('.tree-scripts button').filter({ hasText: 'Кыра харыйа' }).waitFor();
  assert.deepEqual(await scripts(), original);
  await p.locator('#sprite-rename').press('Control+z');
  await code(source);
  await p.locator('#sprite-rename').press('Control+y');
  await code(renamed);
  assert.deepEqual(await scripts(), original);
  await p.locator('[data-tree-owner="1"]').click();
  await click('#sprite-contact');
  await p.waitForFunction(id => Blockly.common.getSelected()?.id === id, original[0][0]);
  // Objects live in the scene tree: no setup stack is needed on the canvas.
  assert.equal(await p.evaluate(() => Blockly.getMainWorkspace().getBlocksByType('taas_on_start').length), 0);
  if (out) {
    await p.mouse.move(1, 1);
    await p.screenshot({ path: join(out, 'Fox-tree.png'), animations: 'disabled' });
  }
  await play();
  await click('#btn-file');
  const download = p.waitForEvent('download');
  await click('#btn-save-project');
  const buffer = await readFile(await (await download).path());
  assert.equal(JSON.parse(buffer).manifest.version, 1);
  if (out) await writeFile(join(out, 'Fox-tree.taasbundle'), buffer);
  await p.close();
  p = await fresh();
  await p.locator('#project-file').setInputFiles({ name: 'Fox-tree.taasbundle', mimeType: 'application/json', buffer });
  await code(renamed);
  assert.deepEqual(await scripts(), original);
  await play();
  await p.setViewportSize({ width: 390, height: 844 });
  await click('[data-tree-owner="2"]');
  await click('#sprite-contact');
  await p.waitForFunction(() => Blockly.getMainWorkspace().getBlocksByType('taas_sprite_contact').length === 2);
  assert.ok((await scripts()).some(([, owner, target]) => owner === '2' && target === '1'));
  await p.locator('#sprite-rename').scrollIntoViewIfNeeded();
  assert.ok(await p.evaluate(() => ['sprite-contact', 'sprite-rename'].every(id => {
    const r = document.getElementById(id).getBoundingClientRect();
    return r.left >= 0 && r.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
  })));
  await p.locator('#sprite-contact').press('Control+z');
  await code(renamed);
  assert.deepEqual(await scripts(), original);
  assert.deepEqual(errors, []);
  await p.close();
}
