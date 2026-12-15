import assert from 'node:assert/strict';
import { chooseExample } from './menu-helpers.js';
import { readFile } from 'node:fs/promises';

const source = page => page.locator('#code-view').textContent();
const codeHas = (page, text) => page.waitForFunction(value =>
  document.querySelector('#code-view').textContent.includes(value), text);
const click = (page, selector) => page.locator(selector).click();
const coords = page => page.evaluate(() => [
  document.querySelector('#sprite-x').valueAsNumber, document.querySelector('#sprite-y').valueAsNumber,
]);

async function field(page, axis, n) {
  const box = page.locator('#sprite-' + axis);
  await box.fill(String(n));
  await box.press('Enter');
}

// The public presets use the logical 420×300 frame. This test computes a CSS
// point independently of the editor's inverse transform and backing pixels.
async function drag(page, from, to, { cancel = false, origin = [0, 0] } = {}) {
  const box = await page.locator('#stage-canvas').boundingBox();
  const scale = Math.min(box.width / 420, box.height / 300);
  const x = box.x + (box.width - 420 * scale) / 2;
  const y = box.y + (box.height - 300 * scale) / 2;
  const move = ([u, v], steps) => page.mouse.move(
    x + (u - origin[0]) * scale, y + (v - origin[1]) * scale, { steps });
  await move(from, 1);
  await page.mouse.down();
  await move(to, 8);
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up();
}

async function sample(page, x, y) {
  return page.locator('#stage-canvas').evaluate((canvas, [x, y]) =>
    Array.from(canvas.getContext('2d').getImageData(
      canvas.width * x / 420, canvas.height * y / 300, 1, 1).data), [x, y]);
}

export async function verifySprites(browser, url, native = false) {
  const errors = [];
  async function fresh() {
    const page = await browser.newPage({ viewport: { width: 1152, height: 900 },
      deviceScaleFactor: 1.75, serviceWorkers: 'block' });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http*/**', route => {
      const target = new URL(route.request().url());
      if (target.origin === url && (native || !target.pathname.startsWith('/api'))) return route.continue();
      errors.push(target.href);
      return route.abort();
    });
    await page.goto(url);
    await codeHas(page, 'түргэн = 170');
    await page.locator('#sprite-x:enabled').waitFor();
    return page;
  }
  const page = await fresh();
  const initial = await source(page);
  assert.deepEqual(await coords(page), [50, 150]);
  await drag(page, [50, 150], [121, 92], { cancel: true });
  assert.equal(await source(page), initial);
  assert.deepEqual(await coords(page), [50, 150]);
  await drag(page, [50, 150], [121, 92]);
  await codeHas(page, 'о.спрайт(1, "fox", 121, 92)');
  assert.ok(await page.locator('#btn-stop').isDisabled());
  await page.keyboard.press('Control+z');
  await page.waitForFunction(text => document.querySelector('#code-view').textContent === text, initial);
  await page.keyboard.press('Control+Shift+z');
  await codeHas(page, 'о.спрайт(1, "fox", 121, 92)');

  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 16;
    const c = canvas.getContext('2d');
    c.fillStyle = '#f63272';
    c.fillRect(2, 2, 12, 12);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const image = { name: 'Үкү.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') };
  await page.locator('#asset-file').setInputFiles(image);
  await page.locator('#asset-select').waitFor();
  const asset = await page.locator('#asset-select').inputValue();
  await page.locator('#sprite-look').selectOption(asset);
  await codeHas(page, 'о.спрайт(1, "' + asset + '", 121, 92)');
  await click(page, '#btn-add-sprite');
  // A new object takes the next free number and a free cell near the view centre.
  await codeHas(page, 'о.спрайт(7, "' + asset + '", ');
  const [px, py] = await coords(page);
  const cmd = point => 'о.спрайт(7, "' + asset + '", ' + point + ')';
  await codeHas(page, cmd(px + ', ' + py));
  const painted = [246, 50, 114, 255];
  assert.deepEqual(await sample(page, 121, 92), painted);
  assert.deepEqual(await sample(page, px, py), painted);
  assert.notDeepEqual(await sample(page, px - 18, py - 18), painted);
  await click(page, '[data-sprite-id="1"]');
  await drag(page, [px - 18, py - 18], [px + 12, py - 4]); // transparent corner
  assert.deepEqual(await coords(page), [121, 92]);
  await click(page, '[data-sprite-id="7"]');
  await drag(page, [px, py], [247, 179]);
  await codeHas(page, cmd('247, 179'));
  assert.deepEqual(await coords(page), [247, 179]);
  await page.keyboard.press('Control+z');
  await codeHas(page, cmd(px + ', ' + py));
  assert.deepEqual(await coords(page), [px, py]);
  await page.keyboard.press('Control+Shift+z');
  await codeHas(page, cmd('247, 179'));
  assert.ok(await page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    const [start] = ws.getBlocksByType('taas_on_start'), [frame] = ws.getBlocksByType('taas_sprite_frame');
    const a = start.getBoundingRectangle(), b = frame.getBoundingRectangle();
    return a.bottom < b.top || a.right < b.left || b.right < a.left;
  }), 'new placement stack must not cover the frame hat');
  await page.locator('.blocklyBlockCanvas').getByText('247', { exact: true }).first().click();
  const input = page.locator('input.blocklyHtmlInput');
  await input.fill('271');
  await input.press('Enter');
  await codeHas(page, cmd('271, 179'));
  assert.deepEqual(await coords(page), [271, 179]);
  assert.deepEqual(await sample(page, 271, 179), painted);
  await field(page, 'y', 184);
  await codeHas(page, cmd('271, 184'));
  const expected = await source(page);
  const download = page.waitForEvent('download');
  await page.locator('#btn-file').click();
  await click(page, '#btn-save-project');
  const bundle = await readFile(await (await download).path());
  assert.equal(JSON.parse(bundle).manifest.assets[0].data, png);
  await page.reload();
  await click(page, '#btn-continue');
  await codeHas(page, cmd('271, 184'));
  assert.equal(await source(page), expected);
  await page.close();

  const reopened = await fresh();
  await reopened.locator('#project-file').setInputFiles({
    name: 'sprites.taasbundle', mimeType: 'application/json', buffer: bundle });
  await codeHas(reopened, cmd('271, 184'));
  assert.equal(await source(reopened), expected);
  await click(reopened, '#btn-run');
  await reopened.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  assert.ok(await reopened.locator('#sprite-x').isDisabled());
  assert.deepEqual(await sample(reopened, 271, 184), painted);
  assert.deepEqual(await sample(reopened, 121, 92), painted);
  await drag(reopened, [121, 92], [84, 150]);
  assert.deepEqual(await sample(reopened, 121, 92), painted);
  assert.equal(await source(reopened), expected);
  await click(reopened, '#btn-stop');
  await reopened.locator('#sprite-x:enabled').waitFor();
  await chooseExample(reopened, 'world');
  await codeHas(reopened, 'о.спрайт(1, "fox", 60, 240)');
  await field(reopened, 'x', 480);
  await codeHas(reopened, 'о.спрайт(1, "fox", 480, 240)');
  assert.equal(await reopened.locator('#camera-position').textContent(), '270, 90');
  await click(reopened, '#btn-expand');
  await reopened.waitForFunction(() => document.getElementById('stage-canvas').clientWidth > 900);
  await drag(reopened, [480, 240], [526, 207], { origin: [270, 90] });
  await codeHas(reopened, 'о.спрайт(1, "fox", 526, 207)');
  assert.deepEqual(await coords(reopened), [526, 207]);
  assert.equal(await reopened.locator('#camera-position').textContent(), '316, 57');
  await click(reopened, '#btn-expand');
  await reopened.waitForFunction(() => !document.body.classList.contains('stage-expanded'));
  await chooseExample(reopened, 'story');
  await codeHas(reopened, 'к.талыы');
  assert.ok(await reopened.locator('#sprite-inspector').isHidden());
  await reopened.close();
  assert.deepEqual(errors, []);
}
