import assert from 'node:assert/strict';
import { currentGameFixture } from './scene-fixture.js';
import { verifyWait } from './wait-helpers.js';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const demo = fileURLToPath(new URL('../../examples/game/key-door.taasbundle', import.meta.url));

// Inspect the actual pixel art: key teeth, dark lock and the wall 40px above.
function scene(expected) {
  const c = document.querySelector('#stage-canvas');
  const at = (x, y) => Array.from(c.getContext('2d')
    .getImageData(x * c.width / 420, y * c.height / 300, 1, 1).data).slice(0, 3);
  const state = [at(220, 192), at(326, 188), at(326, 148)];
  return expected ? JSON.stringify(state) === JSON.stringify(expected) : state;
}
const key = [255, 187, 53], lake = [49, 98, 128], lock = [64, 33, 55], wall = [20, 26, 50];
const closed = [key, lock, wall];
const open = [lake, [255, 250, 212], lock];

export async function verifySignals(browser, url, native = false) {
  const errors = [];
  const original = await readFile(demo);
  let page, saved, source;
  const click = selector => page.locator(selector).click();
  const code = () => page.locator('#code-view').textContent();
  const waitCode = text => page.waitForFunction(value =>
    document.querySelector('#code-view').textContent.includes(value), text);
  const download = async id => {
    const dl = page.waitForEvent('download');
    await click(id);
    return readFile(await (await dl).path());
  };
  async function load(buffer) {
    page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http*/**', route => {
      const target = new URL(route.request().url());
      if (target.origin === url && (native || !target.pathname.startsWith('/api'))) return route.continue();
      errors.push(target.href);
      return route.abort();
    });
    await page.goto(url);
    await waitCode('түргэн = 170');
    await page.locator('#project-file').setInputFiles({
      name: 'key-door.taasbundle', mimeType: 'application/json', buffer,
    });
    await waitCode('о.ыл(2, "ключ найден",');
    await page.locator('#diagnostics[aria-busy="false"]').waitFor({ state: 'attached' });
    assert.ok(await page.locator('#diagnostics').isHidden());
    assert.ok(await page.locator('#btn-stop').isDisabled());
    assert.equal(await page.locator('.blocklyBlockCanvas .taas_sprite_receive').count(), 2);
    const portraits = page.locator('.blocklyBlockCanvas .taas_sprite_receive > .taas-bookmark image');
    const images = await portraits.evaluateAll(nodes => nodes.map(n => n.getAttribute('href')));
    assert.equal(new Set(images).size, 2);
    assert.ok(images.every(src => src.startsWith('data:image/png;base64,')));
  }
  async function receive(owner, exists) {
    await click('[data-sprite-id="' + owner + '"]');
    assert.equal(await page.getAttribute('#sprite-receive', 'data-existing'), String(exists));
    await click('#sprite-receive');
    const selected = await page.evaluate(() => {
      const hat = Blockly.common.getSelected();
      return [hat.type, hat.getFieldValue('OWNER'), hat.getFieldValue('SIGNAL')];
    });
    assert.deepEqual(selected, ['taas_sprite_receive', String(owner), 'ключ найден']);
  }
  async function play(expected) {
    await click('#btn-run');
    await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
    assert.deepEqual(await page.evaluate(scene), closed, 'Run restores the closed door and the key');
    await page.keyboard.down('ArrowRight');
    try {
      await page.waitForFunction(scene, expected);
    } finally {
      await page.keyboard.up('ArrowRight');
    }
    // Remain in the old contact area for several frames. A second delivery
    // would move the door again, leaving the wall above the arch bare.
    await page.waitForTimeout(300);
    assert.deepEqual(await page.evaluate(scene), expected);
    await click('#btn-stop');
    await page.locator('#sprite-x:enabled').waitFor();
  }

  await load(original);
  source = await code();
  assert.ok(source.includes('о.таарыйар(1)') && source.includes('о.ыыт("ключ найден")'));
  await receive(1, true);
  await receive(2, true);
  assert.equal(await code(), source);
  await page.locator('#btn-file').click();
  assert.equal((await download('#btn-download')).toString(), source);
  await page.locator('#btn-file').click();
  saved = await download('#btn-save-project');
  assert.deepEqual(JSON.parse(saved), currentGameFixture(original));
  await play(open);
  await play(open);

  // Rename just the second receiver using the real Blockly field.
  await receive(2, true);
  await click('.blocklyBlockCanvas .taas_sprite_receive.blocklySelected > .blocklyTextInputField');
  await page.keyboard.press('Control+a');
  await page.keyboard.insertText('другая дверь');
  await page.keyboard.press('Enter');
  await waitCode('о.ыл(2, "другая дверь",');
  await play([lake, lock, wall]);
  await page.close();

  // No storage or queue can carry over into this fresh browser context.
  await load(saved);
  assert.equal(await code(), source);
  await play(open);
  await receive(3, false);
  await receive(3, true);
  assert.equal(await page.locator('.blocklyBlockCanvas .taas_sprite_receive').count(), 3);
  await waitCode('о.ыл(3, "ключ найден",');
  assert.deepEqual(errors, []);
  await page.close();
  await verifyWait(browser, url, native);
}
