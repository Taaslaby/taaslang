import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DRAFT_KEY } from '../src/project/session.js';

export async function verifyFiles(browser, url, native = false) {
  const out = !native && process.env.TAAS_PROJECT_OUT;
  const errors = [];
  const original = 'Саһыл';
  const copy = 'Маҥан саһыл';
  let count = 0;
  async function fresh(width = 1440) {
    const page = await browser.newPage({
      viewport: { width, height: width < 400 ? 844 : 960 },
      reducedMotion: width === 320 ? 'reduce' : 'no-preference', serviceWorkers: 'block',
    });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    page.on('download', () => count++);
    await page.route('http*/**', route => {
      const u = new URL(route.request().url());
      if (u.origin === new URL(url).origin && (native || !u.pathname.startsWith('/api/'))) return route.continue();
      errors.push(u.href);
      return route.abort();
    });
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('170'));
    return page;
  }
  let page = await fresh();
  const click = s => page.locator(s).click();
  const press = key => page.keyboard.press(key);
  const title = () => page.locator('#project-name').textContent();
  const state = () => page.locator('#project-changes').textContent();
  const draft = () => page.evaluate(key => localStorage.getItem(key), DRAFT_KEY);
  const focused = selector => page.waitForFunction(s => document.activeElement?.matches(s), selector);
  const field = () => page.locator('.ui-popup-field input');
  const menu = async command => {
    await click('#btn-file');
    await click('#btn-' + command + '-project');
  };
  const capture = async (command, name, mimeType = 'application/json') => {
    const pending = page.waitForEvent('download');
    await command();
    const file = await pending;
    assert.equal(file.suggestedFilename(), name);
    const buffer = await readFile(await file.path());
    if (out && mimeType === 'application/json') await writeFile(join(out, name), buffer);
    return { name, mimeType, buffer };
  };
  const color = winter => page.waitForFunction(isWinter => {
    const canvas = document.getElementById('stage-canvas');
    const data = canvas.getContext('2d').getImageData(canvas.width / 2 - 9, canvas.height / 2 - 9, 18, 18).data;
    const [r, g, b] = isWinter ? [155, 205, 255] : [239, 106, 56];
    let pixels = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i] === r && data[i + 1] === g && data[i + 2] === b) pixels++;
    }
    return pixels > 5;
  }, winter);
  const fits = async () => {
    assert.ok(await page.evaluate(() => {
      const drop = document.getElementById('file-list').getBoundingClientRect();
      return document.documentElement.scrollWidth <= innerWidth && drop.left >= 0 &&
        drop.right <= innerWidth && drop.bottom <= innerHeight;
    }));
  };

  await click('#btn-lang');
  await page.locator('#btn-file').press('ArrowDown');
  await focused('#btn-new-project');
  await press('Enter');
  await page.locator('#first-sprite').waitFor();
  assert.equal(await title(), 'Без названия');
  assert.equal(await draft(), null);
  await click('#first-sprite');
  await click('#sprite-click');
  await click('#sprite-next');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('о.кэлэр_ойуу()'));
  await color(false);
  await click('#project-name');
  await focused('.ui-popup-field input');
  await field().fill('  ');
  await press('Enter');
  assert.equal(await field().getAttribute('aria-invalid'), 'true');
  await press('Escape');
  await focused('#project-name');
  assert.equal(await title(), 'Без названия');
  await click('#project-name');
  await field().fill(original);
  await press('Enter');
  await focused('#project-name');
  assert.equal(await title(), original);
  assert.equal(await state(), 'Есть изменения');
  assert.equal(JSON.parse(await draft()).draftName, original);
  const first = await capture(() => press('Control+s'), original + '.taasbundle');
  assert.equal(await state(), 'Запрошено скачивание');
  assert.equal(JSON.parse(first.buffer).manifest.version, 1);
  assert.ok(!('draftName' in JSON.parse(first.buffer)));

  await click('#sidebar-properties > summary');
  await click('[data-costume="2"]');
  await color(true);
  await page.locator('#project-changes[data-changed]').waitFor();
  const before = await draft();
  const unchanged = async () => {
    assert.equal(await title(), original);
    assert.equal(await state(), 'Есть изменения');
    assert.equal(await draft(), before);
  };
  await menu('copy');
  await focused('.ui-popup-field input');
  assert.equal(await field().inputValue(), original + ' (копия)');
  await press('Tab');
  await focused('[data-popup-action="cancel"]');
  await press('Shift+Tab');
  await focused('.ui-popup-field input');
  await press('Control+s'); // no save behind a popup
  for (const invalid of ['../foo', 'САҺЫЛ.taasbundle']) {
    await field().fill(invalid);
    await press('Enter');
    assert.equal(await field().getAttribute('aria-invalid'), 'true');
    assert.ok(await page.locator('.ui-popup-error').isVisible());
    await unchanged();
  }
  await press('Escape');
  await focused('#btn-file');
  await unchanged();
  assert.equal(count, 1);
  await click('#btn-file');
  await fits();
  if (out) {
    await page.mouse.move(1, 1);
    await page.locator('#sakha-bar-toast').waitFor({ state: 'hidden' });
    await page.screenshot({ path: join(out, 'File-Studio.png'), animations: 'disabled' });
  }
  await click('#btn-copy-project');
  await field().fill(copy);
  if (out) await page.screenshot({ path: join(out, 'File-Copy.png'), animations: 'disabled' });
  const second = await capture(() => click('[data-popup-action="accept"]'), copy + '.taasbundle');
  await focused('#btn-file');
  await unchanged();
  assert.equal(count, 2);
  assert.notDeepEqual(JSON.parse(first.buffer).workspace, JSON.parse(second.buffer).workspace);
  await click('#btn-file');
  const source = await capture(() => click('#btn-download'), original + '.taas', 'text/plain');
  assert.equal(source.buffer.toString(), await page.locator('#code-view').textContent());
  await unchanged();
  await page.reload();
  await click('#btn-continue');
  await color(true);
  assert.equal(await title(), original);
  assert.equal(await draft(), before);
  await page.close();

  // Two real downloads in independent browser contexts, not two presets.
  for (const [file, winter, width] of [[first, false, 390], [second, true, 320]]) {
    page = await fresh(width);
    assert.equal(await draft(), null);
    await click('#btn-file');
    await fits();
    const chooser = page.waitForEvent('filechooser');
    await click('#btn-open-project');
    await (await chooser).setFiles(file);
    await page.waitForFunction(name => document.getElementById('project-name').textContent.includes(name), winter ? copy : original);
    await click('#sidebar-properties > summary');
    await page.locator('[data-costume="' + (winter ? 2 : 1) + '"][aria-pressed=true]').waitFor();
    assert.equal(await title(), winter ? copy : original);
    assert.equal(await state(), '');
    assert.equal(await draft(), null);
    assert.equal(await page.locator('#sprite-x').inputValue(), '210');
    assert.equal(await page.locator('#sprite-y').inputValue(), '150');
    await color(winter);
    await menu('copy');
    await focused('.ui-popup-field input');
    assert.ok(await page.evaluate(() => {
      const popup = document.querySelector('.ui-popup');
      return popup.scrollWidth <= popup.clientWidth && document.documentElement.scrollWidth <= innerWidth;
    }));
    await click('[data-popup-action="cancel"]');
    await focused('#btn-file');
    await click('#btn-run');
    await focused('#stage-canvas');
    await color(winter);
    await click('#stage-canvas');
    await color(!winter);
    await click('#btn-stop');
    await color(winter);
    await page.close();
  }
  assert.equal(count, 3);
  assert.deepEqual(errors, []);
}
