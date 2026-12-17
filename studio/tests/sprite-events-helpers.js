import assert from 'node:assert/strict';
import { currentGameFixture } from './scene-fixture.js';
import { chooseExample } from './menu-helpers.js';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { verifyInk } from './ink-helpers.js';

const demo = fileURLToPath(new URL('../../examples/game/lantern.taasbundle', import.meta.url));

// Observe the rendered scene, not JS objects in the game or fake DOM clicks.
// The sample is 420×300 in public logical coordinates; the backing store differs.
function pixel([x, y, expected, equal]) {
  const c = document.getElementById('stage-canvas');
  const data = c.getContext('2d').getImageData(x * c.width / 420, y * c.height / 300, 1, 1).data;
  if (!expected) return Array.from(data);
  return data.every((v, i) => v === expected[i]) === equal;
}

export async function verifySpriteEvents(browser, url, native = false) {
  const page = await browser.newPage({ viewport: { width: 1152, height: 900 },
    deviceScaleFactor: 1.75, serviceWorkers: 'block' });
  const errors = [];
  page.setDefaultTimeout(7500);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('http*/**', route => {
    const target = new URL(route.request().url());
    if (target.origin === url && (native || !target.pathname.startsWith('/api'))) return route.continue();
    errors.push(target.href);
    return route.abort();
  });
  const canvas = page.locator('#stage-canvas');
  const code = () => page.locator('#code-view').textContent();
  const codeHas = text => page.waitForFunction(value =>
    document.querySelector('#code-view').textContent.includes(value), text);
  const click = selector => page.locator(selector).click();
  async function field(axis, n) {
    const box = page.locator('#sprite-' + axis);
    await box.fill(String(n));
    await box.press('Enter');
  }
  async function play() {
    await click('#btn-run');
    await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  }
  async function stop() {
    await click('#btn-stop');
    await page.locator('#sprite-x:enabled').waitFor();
  }
  async function point(x, y) {
    const box = await canvas.boundingBox();
    await page.mouse.move(box.x + x * box.width / 420, box.y + y * box.height / 300);
  }
  async function tap(x, y) {
    await point(x, y);
    await page.mouse.down();
    await page.mouse.up();
  }
  // An opaque non-interactive actor must cover the lamp even without its
  // own handler. Compare the entire 40×40 region including the exposed rim.
  async function unchanged() {
    const stable = await canvas.evaluate(async c => {
      const ctx = c.getContext('2d'), sx = c.width / 420, sy = c.height / 300;
      const sample = () => ctx.getImageData(295 * sx, 93 * sy, 40 * sx, 40 * sy).data;
      const before = sample(), start = performance.now();
      do {
        await new Promise(resolve => requestAnimationFrame(resolve));
        if (sample().some((v, i) => before[i] !== v)) return false;
      } while (performance.now() - start < 200);
      return true;
    });
    assert.ok(stable, 'the lamp must not react to this gesture');
  }

  await page.goto(url);
  await codeHas('түргэн = 170');
  await page.locator('#project-file').setInputFiles(demo);
  await codeHas('о.баттаа(2, спрайт_2_баттаа)');
  const original = await code();
  assert.ok(original.includes('о.кистээ_мс(360)') && !original.includes('спрайт_0_'));
  await click('[data-sprite-id="2"]');
  assert.equal(await page.locator('#sprite-click').getAttribute('data-existing'), 'true');
  await click('#sprite-click');
  await click('#sprite-click');
  await click('#sprite-main');
  const download = page.waitForEvent('download');
  await page.locator('#btn-file').click();
  await click('#btn-save-project');
  assert.deepEqual(JSON.parse(await readFile(await (await download).path())), currentGameFixture(await readFile(demo)));
  assert.equal(await code(), original);
  await play();
  // Two initial getImageData reads can trigger Chromium's GPU->CPU canvas
  // fallback; let one repaint settle so fractional-DPR edge rounding is stable.
  await canvas.evaluate(async c => {
    const ctx = c.getContext('2d');
    ctx.getImageData(0, 0, 1, 1);
    ctx.getImageData(0, 0, 1, 1);
    await new Promise(resolve => setTimeout(resolve, 80));
  });
  const lamp = await page.evaluate(pixel, [315, 113]);
  const fox = await page.evaluate(pixel, [129, 229]);
  const tree = await page.evaluate(pixel, [66, 231]);
  assert.ok(lamp[0] > 225 && lamp[1] > 200);
  await tap(129, 229);
  await unchanged();
  await tap(315, 113);
  await page.waitForFunction(pixel, [315, 113, lamp, false]);
  assert.deepEqual(await page.evaluate(pixel, [129, 229]), fox);
  assert.deepEqual(await page.evaluate(pixel, [66, 231]), tree);
  await page.waitForFunction(pixel, [315, 113, lamp, true]);
  await tap(315, 113);
  await page.waitForFunction(pixel, [315, 113, lamp, false]);
  await stop();
  await play();
  assert.deepEqual(await page.evaluate(pixel, [315, 113]), lamp);

  // Release from a previous game must not click the new one. Use the DOM
  // controls here so Playwright can keep the real mouse pressed on canvas.
  await point(315, 113);
  await page.mouse.down();
  await page.locator('#btn-stop').evaluate(b => b.click());
  await page.locator('#btn-run').evaluate(b => b.click());
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  await page.mouse.up();
  await unchanged();
  await stop();

  await click('[data-sprite-id="3"]');
  await field('x', 315);
  await field('y', 113);
  await codeHas(', 315, 113)');
  await play();
  assert.deepEqual(await page.evaluate(pixel, [315, 113]), fox);
  await tap(315, 113);
  assert.notEqual(await canvas.evaluate(c => c.style.cursor), 'pointer');
  await unchanged();
  await stop();

  // Create both hats from scratch in a scrolled world. No background
  // image is needed to exercise a numbered sprite in a different project.
  await chooseExample(page, 'world');
  await codeHas('о.спрайт(1, "fox", 60, 240)');
  await field('x', 480);
  await codeHas('о.спрайт(1, "fox", 480, 240)');
  await click('#btn-add-sprite');
  const addedId = await page.locator('#scene-tree [data-sprite-id][aria-pressed="true"]').getAttribute('data-sprite-id');
  await codeHas(`о.спрайт(${addedId},`);
  if (await page.locator('#sprite-look').isEnabled()) {
    await page.locator('#sprite-look').selectOption('default');
  }
  await field('x', 620);
  await field('y', 200);
  await codeHas(`о.спрайт(${addedId}, "default", 620, 200)`);
  await click('#sprite-start');
  await codeHas(`о.саҕалаа(${addedId}, спрайт_${addedId}_саҕалаа)`);
  await click('#sprite-click');
  await codeHas(`о.баттаа(${addedId}, спрайт_${addedId}_баттаа)`);
  await play();
  assert.equal(await page.locator('#camera-position').textContent(), '270, 90');
  const sprite = await page.evaluate(pixel, [350, 110]);
  await tap(350, 110);
  await page.waitForFunction(pixel, [350, 110, sprite, false]);
  await page.waitForFunction(pixel, [350, 110, sprite, true]);
  await stop();
  await verifyInk(page, demo);
  await page.close();
  assert.deepEqual(errors, []);
}
