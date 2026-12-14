import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chooseExample } from './menu-helpers.js';

// Observe only the actual 40 px fox draws. The physics box is deliberately
// 32 px; the renderer never updates our bodies or supplies simulated ticks.
function watchBodies() {
  const draw = CanvasRenderingContext2D.prototype.drawImage;
  window.drawnBodies = {};
  CanvasRenderingContext2D.prototype.drawImage = function (image, x, y, w, h, ...rest) {
    if (this.canvas.id === 'stage-canvas' && w === 40 && h === 40) {
      window.drawnBodies[x + 20] = y + 20;
    }
    return draw.apply(this, arguments);
  };
}

export async function verifyBodies(browser, url, native = false) {
  const out = !native && process.env.TAAS_BODY_OUT;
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
    await p.addInitScript(watchBodies);
    await p.goto(url);
    await p.waitForFunction(() => document.getElementById('code-view').textContent.includes('170'));
    await p.locator('#btn-lang').click();
    return p;
  }
  let p = await fresh();
  const click = selector => p.locator(selector).click();
  const code = expected => p.waitForFunction(s => document.querySelector('#code-view').textContent === s, expected);
  const source = (await readFile(new URL('../../examples/game/two-bodies.taas', import.meta.url), 'utf8')).replaceAll('\r\n', '\n');
  const off = source.replace('о.физика(1, 900)', 'о.физика(1, 0)');
  const swapped = off.replace('о.физика(2, 0)', 'о.физика(2, 900)');
  const at = (a, b) => p.waitForFunction(([a,b]) =>
    window.drawnBodies[116] === a && window.drawnBodies[300] === b, [a,b]);
  const toggle = () => p.locator('#sprite-physics');
  const select = id => click('[data-tree-owner="' + id + '"]');
  async function checkInitial() {
    await code(source);
    await at(60, 60);
    assert.deepEqual(await p.locator('[data-tree-owner]').evaluateAll(nodes =>
      nodes.map(n => Number(n.dataset.treeOwner))), [1,2]);
    assert.ok(await p.locator('#score-badge').isHidden());
    await select(1);
    assert.equal(await toggle().getAttribute('aria-pressed'), 'true');
    await select(2);
    assert.equal(await toggle().getAttribute('aria-pressed'), 'false');
    await select(1);
  }
  async function play() {
    await click('#btn-run');
    await at(209, 60);
    assert.ok(await toggle().isDisabled());
    assert.ok(await p.locator('#score-badge').isHidden());
    if (out) {
      await p.mouse.move(1, 1);
      await p.screenshot({path:join(out, 'Two-bodies.png'), animations:'disabled'});
    }
    const box = await p.locator('#stage-canvas').boundingBox();
    await p.mouse.click(box.x + box.width * 116/420, box.y + box.height * 209/300);
    await p.waitForFunction(() => window.drawnBodies[116] < 170 && window.drawnBodies[300] === 60);
    await at(209, 60);
    await click('#btn-stop');
    await at(60, 60);
  }
  await chooseExample(p, 'bodies');
  await checkInitial();
  await play();
  await toggle().click();
  await code(off);
  await select(2);
  await toggle().click();
  await code(swapped);
  await click('#btn-run');
  await at(60, 284);
  await click('#btn-stop');
  await at(60, 60);
  await toggle().press('Control+z');
  await code(off);
  await toggle().press('Control+z');
  await code(source);
  await checkInitial();
  await click('#btn-file');
  const pending = p.waitForEvent('download');
  await click('#btn-save-project');
  const bytes = await readFile(await (await pending).path());
  assert.equal(JSON.parse(bytes).manifest.version, 1);
  if (out) await writeFile(join(out, 'Two-bodies.taasbundle'), bytes);
  await p.close();
  p = await fresh();
  await p.locator('#project-file').setInputFiles({ name:'Two-bodies.taasbundle', mimeType:'application/json', buffer:bytes });
  await checkInitial();
  await play();
  await p.setViewportSize({width:390,height:844});
  await toggle().scrollIntoViewIfNeeded();
  assert.ok(await p.evaluate(() => ['sprite-contact','sprite-physics','sprite-rename'].every(id => {
    const rect = document.getElementById(id).getBoundingClientRect();
    return rect.left >= 0 && rect.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
  })));
  assert.deepEqual(errors, []);
  await p.close();
}
