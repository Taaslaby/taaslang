import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const demo = fileURLToPath(new URL('../../examples/game/fox-touch.taasbundle', import.meta.url));

// Observe the renderer's actual calls. No fake frames, VM hooks or writes to Blockly.
function watchScene() {
  const { fillText, drawImage } = CanvasRenderingContext2D.prototype;
  CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
    if (this.canvas.id === 'stage-canvas') window.hud = String(text);
    return fillText.call(this, text, ...args);
  };
  CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
    if (this.canvas.id === 'stage-canvas' && Math.max(args[2], args[3]) === 24) {
      window.foxX = args[0] + args[2] / 2;
    }
    return drawImage.call(this, image, ...args);
  };
}

export async function verifyTouch(browser, url, native = false) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('http*/**', route => {
    const target = new URL(route.request().url());
    if (target.origin === url && (native || !target.pathname.startsWith('/api'))) return route.continue();
    errors.push(target.href);
    return route.abort();
  });
  const click = selector => page.locator(selector).click();
  const code = () => page.locator('#code-view').textContent();
  const codeHas = text => page.waitForFunction(value =>
    document.querySelector('#code-view').textContent.includes(value), text);
  const ready = () => page.locator('#diagnostics[aria-busy="false"]').waitFor({ state: 'attached' });
  const sensor = page.locator('.blocklyBlockCanvas .taas_game_touching');
  const warning = page.locator('#diagnostics button.diagnostic-warning');
  const download = async id => {
    const dl = page.waitForEvent('download');
    await click(id);
    return readFile(await (await dl).path());
  };
  async function choose(id) {
    await sensor.locator('.blocklyDropdownField').click();
    const label = id ? '^№ ' + id + '$' : '^Таас$';
    await page.locator('.blocklyDropDownDiv .blocklyMenuItem').filter({ hasText: new RegExp(label) }).click();
    await codeHas('о.таарыйар(' + id + ')');
    await ready();
  }

  await page.addInitScript(watchScene);
  await page.goto(url);
  await codeHas('түргэн = 170');
  await page.locator('#project-file').setInputFiles(demo);
  await codeHas('о.таарыйар(2)');
  await ready();
  assert.ok(await page.locator('#diagnostics').isHidden());
  const original = await code();
  assert.equal((await download('#btn-download')).toString(), original);
  await page.locator('#btn-file').click();
  assert.deepEqual(JSON.parse(await download('#btn-save-project')), JSON.parse(await readFile(demo)));

  await click('#btn-run');
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas' && window.hud?.includes('☆'));
  await page.keyboard.down('ArrowLeft');
  await page.waitForFunction(() => window.foxX <= 92);
  await page.keyboard.up('ArrowLeft');
  const [x, text] = await page.evaluate(() => [window.foxX, window.hud]);
  assert.ok(Math.abs(x - 72) <= 28, 'the hero touched sprite 1');
  assert.equal(text, '←   →     ☆', 'sprite 1 does not satisfy the test for sprite 2');
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(() => window.hud === '★   ★   ★');
  await page.keyboard.up('ArrowRight');
  assert.ok(await page.evaluate(() => Math.abs(window.foxX - 312) <= 28));

  // The lamp's own click script hides it and later restores contact without moving.
  const box = await page.locator('#stage-canvas').boundingBox();
  await page.mouse.click(box.x + 312 * box.width / 420, box.y + 222 * box.height / 300);
  await page.waitForFunction(() => window.hud === '←   →     ☆');
  await page.waitForFunction(() => window.hud === '★   ★   ★');
  await click('#btn-stop');
  await page.locator('#sprite-x:enabled').waitFor();
  await click('#btn-lang');

  const blockId = await sensor.getAttribute('data-id');
  await choose(0);
  assert.match(await warning.textContent(), /самого себя/);
  assert.equal(await warning.getAttribute('data-block-id'), blockId);
  await warning.click();
  assert.equal(await page.evaluate(() => Blockly.common.getSelected()?.id), blockId);
  assert.match(await page.locator('.code-line.is-error-focus').textContent(), /о\.таарыйар\(0\)/);
  await choose(3);
  assert.match(await warning.textContent(), /спрайта нет/);
  assert.equal(await warning.getAttribute('data-block-id'), blockId);
  await choose(2);
  assert.ok(await page.locator('#diagnostics').isHidden());
  assert.equal(await code(), original);
  assert.deepEqual(errors, []);
}
