import assert from 'node:assert/strict';
import { currentGameFixture } from './scene-fixture.js';
import { readFile } from 'node:fs/promises';

// Sample actual Canvas output. The lamp disappears, then returns before
// the door moves. While it waits, the fox must move past the point of contact.
function phase(when) {
  const c = document.querySelector('#stage-canvas');
  const ctx = c.getContext('2d');
  const pixel = (x, y) => Array.from(ctx.getImageData(x * c.width / 420, y * c.height / 300, 1, 1)
    .data.slice(0, 3)).join(',');
  const closed = pixel(326, 188) === '64,33,55';
  const lit = pixel(326, 108) === '255,249,189';
  if (when === 'ready') return closed && lit && pixel(220, 192) === '255,187,53';
  if (when === 'blink') return closed && !lit && pixel(220, 192) !== '255,187,53';
  if (when === 'open') return !closed && lit && pixel(326, 148) === '64,33,55';
  // First touching x = 182. A frozen program cannot reach the range below.
  if (!closed || !lit) return false;
  const strip = ctx.getImageData(196, 182, 76, 24).data;
  for (let i = 0; i < strip.length; i += 4) {
    if (strip[i] === 239 && strip[i + 1] === 106 && strip[i + 2] === 56) return true;
  }
  return false;
}

export async function verifyWait(browser, url, native) {
  const errors = [];
  const original = await readFile(new URL('../../examples/game/key-lantern.taasbundle', import.meta.url));
  let saved, source;
  for (const attempt of [0, 1]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 988 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http*/**', route => {
      const target = new URL(route.request().url());
      if (target.origin === url && (native || !target.pathname.startsWith('/api'))) return route.continue();
      errors.push(target.href);
      return route.abort();
    });
    const click = selector => page.locator(selector).click();
    const code = () => page.locator('#code-view').textContent();
    const download = async id => {
      const dl = page.waitForEvent('download');
      await click(id);
      return readFile(await (await dl).path());
    };
    const play = async () => {
      await click('#btn-run');
      await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
      await page.waitForFunction(phase, 'ready');
    };
    await page.goto(url);
    await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('170'));
    await page.locator('#project-file').setInputFiles({
      name: 'wait.taasbundle', mimeType: 'application/json', buffer: saved ?? original,
    });
    await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.күүт(0.5)'));
    await page.locator('#diagnostics[aria-busy="false"]').waitFor({ state: 'attached' });
    assert.ok(await page.locator('#diagnostics').isHidden());
    assert.equal(await page.locator('.blocklyBlockCanvas .taas_sprite_wait').count(), 1);
    assert.ok(await page.locator('#btn-stop').isDisabled());
    if (attempt === 0) {
      source = await code();
      assert.ok(source.includes('о.кистээ_мс(280)\n    о.күүт(0.5)\n    о.ыыт("открыть")'));
      await page.locator('#btn-file').click();
      assert.equal((await download('#btn-download')).toString(), source);
      await page.locator('#btn-file').click();
      saved = await download('#btn-save-project');
      assert.deepEqual(JSON.parse(saved), currentGameFixture(original));

      // Stop mid-wait. A fresh run, even after 500ms with no input, must
      // retain the key, lit lamp and closed door.
      await play();
      await page.keyboard.down('ArrowRight');
      await page.waitForFunction(phase, 'blink');
      await page.keyboard.up('ArrowRight');
      await click('#btn-stop');
      await page.locator('#sprite-x:enabled').waitFor();
    }
    assert.equal(await code(), source);
    await play();
    if (attempt === 0) {
      await page.waitForTimeout(680);
      assert.ok(await page.evaluate(phase, 'ready'));
    }
    await page.keyboard.down('ArrowRight');
    try {
      await page.waitForFunction(phase, 'blink');
      await page.waitForFunction(phase, 'moving');
      await page.waitForFunction(phase, 'open');
    } finally {
      await page.keyboard.up('ArrowRight');
    }
    await click('#btn-stop');
    assert.equal(await code(), source);
    await page.close();
  }
  assert.deepEqual(errors, []);
}
