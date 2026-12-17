import assert from 'node:assert/strict';
import { currentGameFixture } from './scene-fixture.js';
import { readFile } from 'node:fs/promises';

const file = new URL('../../examples/game/door-costumes.taasbundle', import.meta.url);
const source = new URL('../../examples/game/door-costumes.taas', import.meta.url);

// Two pixels of the moving leaf at fixed world coordinates, plus a point
// on the arch and a key tooth. Check the real canvas, not UI labels.
function scene([which, hasKey]) {
  const c = document.querySelector('#stage-canvas');
  const at = (x, y) => Array.from(c.getContext('2d').getImageData(
    x * c.width / 420, y * c.height / 300, 1, 1).data.slice(0, 3)).join(',');
  const door = [
    ['188,74,71', '37,31,57'], ['37,31,57', '255,249,187'], ['255,255,255', '82,108,163'],
  ][which - 1];
  return at(326, 188) === door[0] && at(332, 188) === door[1] &&
    at(328, 171) === '37,31,57' && (at(220, 192) === '255,187,53') === hasKey;
}

export async function verifyCostumes(browser, url, native = false) {
  const errors = [];
  const original = await readFile(file);
  const expected = (await readFile(source, 'utf8')).replaceAll('\r\n', '\n');
  const [key, closed, ajar, open] = JSON.parse(original).manifest.assets;
  let page;
  const click = selector => page.locator(selector).click();
  const sprite = id => click('[data-sprite-id="' + id + '"]');
  const thumb = n => page.locator('[data-costume="' + n + '"]');
  const code = () => page.locator('#code-view').textContent();
  const waitCode = text => page.waitForFunction(value =>
    document.querySelector('#code-view').textContent.includes(value), text);
  const readFileInput = buffer => page.locator('#project-file').setInputFiles({
    name: 'door.taasbundle', mimeType: 'application/json', buffer,
  });
  const download = async id => {
    const dl = page.waitForEvent('download');
    await click(id);
    return readFile(await (await dl).path());
  };
  const load = async buffer => {
    page = await browser.newPage({ viewport: { width: 1440, height: 988 }, serviceWorkers: 'block' });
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
    await readFileInput(buffer);
    await waitCode('о.ойуу_тал("png_ba0ecb70fea01602")');
    await page.locator('#diagnostics[aria-busy="false"]').waitFor({ state: 'attached' });
    assert.ok(await page.locator('#diagnostics').isHidden());
    assert.ok(await page.locator('#btn-stop').isDisabled());
  };
  const play = async stopEarly => {
    await click('#btn-run');
    await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
    assert.ok(await page.locator('#costume-strip').isHidden());
    await page.waitForFunction(scene, [1, true]);
    await page.keyboard.down('ArrowRight');
    try { await page.waitForFunction(scene, [2, false]); }
    finally { await page.keyboard.up('ArrowRight'); }
    if (!stopEarly) await page.waitForFunction(scene, [3, false]);
    await click('#btn-stop');
    await page.locator('#sprite-x:enabled').waitFor();
    if (stopEarly) await page.waitForTimeout(620);
    assert.ok(await page.evaluate(scene, [1, true]));
    assert.equal(await code(), expected);
  };
  await load(original);
  assert.equal(await code(), expected);
  await page.locator('#btn-file').click();
  assert.equal((await download('#btn-download')).toString(), expected);
  await sprite(2);
  await click('#sidebar-properties > summary');
  assert.equal(await page.locator('[data-costume]').count(), 3);
  assert.ok(await page.evaluate(scene, [1, true]));
  await page.locator('#btn-file').click();
  const before = await download('#btn-save-project');
  assert.deepEqual(JSON.parse(before), currentGameFixture(original));
  await thumb(3).press('Enter');
  const start = expected.replace('о.спрайт(2, "' + closed.id, 'о.спрайт(2, "' + open.id);
  await waitCode('о.спрайт(2, "' + open.id);
  assert.equal(await code(), start); // No change in ordinal numbers or registrations.
  assert.ok(await page.evaluate(scene, [3, true]));
  assert.equal(await page.locator('#sprite-x').inputValue(), '326');
  assert.equal(await page.locator('#sprite-y').inputValue(), '188');
  await page.locator('#btn-file').click();
  const changed = await download('#btn-save-project');
  // The missing PNG belongs only to a non-active slot.
  const broken = JSON.parse(changed);
  broken.manifest.assets = broken.manifest.assets.filter(a => a.id !== ajar.id);
  await readFileInput(Buffer.from(JSON.stringify(broken)));
  await page.locator('#output-view .output-err').first().waitFor();
  assert.ok(await page.evaluate(scene, [3, true]));
  assert.equal(await code(), start);
  assert.equal(await thumb(3).getAttribute('aria-pressed'), 'true');
  await page.close();

  await load(changed);
  await sprite(2);
  await click('#sidebar-properties > summary');
  assert.equal(await code(), start);
  assert.equal(await thumb(3).getAttribute('aria-pressed'), 'true');
  assert.ok(await page.evaluate(scene, [3, true]));
  await thumb(2).click();
  assert.ok(await page.evaluate(scene, [2, true]));
  await thumb(1).click();
  await waitCode('о.спрайт(2, "' + closed.id);
  await play(true);
  await play(false);

  await sprite(3);
  assert.equal(await page.locator('[data-costume]').count(), 1);
  const picker = page.locator('#costume-add');
  await picker.selectOption(key.id);
  await waitCode('о.ойуу_эп(3, "' + key.id);
  assert.equal(await thumb(1).getAttribute('aria-pressed'), 'true');
  await picker.focus();
  await page.keyboard.press('Control+z');
  await page.waitForFunction(() => document.querySelectorAll('[data-costume]').length === 1);
  assert.equal(await code(), expected);
  await picker.selectOption(key.id);
  await picker.selectOption(ajar.id);
  await thumb(3).click();
  await waitCode('о.спрайт(3, "' + ajar.id);
  assert.equal(await page.locator('#sprite-look').inputValue(), ajar.id);
  await sprite(2);
  assert.equal(await page.locator('#sprite-look').inputValue(), closed.id);
  assert.equal(await page.locator('[data-costume]').count(), 3);
  await sprite(1);
  assert.equal(await page.locator('[data-costume]').count(), 1);
  await sprite(3);
  await page.setViewportSize({ width: 390, height: 844 });
  await thumb(2).click();
  await waitCode('о.спрайт(3, "' + key.id);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.close();
  assert.deepEqual(errors, []);
}
