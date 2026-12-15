import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

// The coin is off-centre, just inside the upper edge of a camera translated
// to (320, 120). A stretched inverse transform would hit it in the dark bar.
export async function verifyExportViewport(browser, url, t) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(7500);
  await page.goto(url);
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('170'));
  const png = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 16; c.height = 8;
    const g = c.getContext('2d');
    g.fillStyle = '#37a5c9'; g.fillRect(0, 0, c.width, c.height);
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#asset-file').setInputFiles({
    name: 'turquoise.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64'),
  });
  await page.locator('#sidebar-assets').click();
  await page.locator('[data-asset-bg]').first().click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('о.фон("png_'));
  await page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    const background = Blockly.serialization.workspaces.save(ws).scene.background;
    const num = NUM => ({ shadow: { type: 'taas_number', fields: { NUM } } });
    const text = TEXT => ({ shadow: { type: 'taas_text', fields: { TEXT } } });
    const print = (VAL, next) => ({
      type: 'taas_print', inputs: { VAL }, ...(next && { next: { block: next } }),
    });
    const announce = print(text('coin'), print({ block: { type: 'taas_game_pointer_x' } },
      print({ block: { type: 'taas_game_pointer_y' } })));
    const hud = {
      type: 'taas_game_hud_button', fields: { ID: 'menu' }, inputs: {
        TEXT: text('← Меню'), X: num(300), Y: num(8), WIDTH: num(102), HEIGHT: num(28),
        BODY: { block: print(text('back')) },
      },
    };
    Blockly.serialization.workspaces.load({
      scene: {
        version: 1, world: { width: 800, height: 450 }, camera: { width: 420, height: 180, follow: 1 },
        background, nodes: [{ id: 1, x: 530, y: 210, costume: 'default' }, { id: 2, x: 402, y: 136, costume: 'coin' }],
      },
      blocks: { languageVersion: 0, blocks: [
        { type: 'taas_on_start', x: 20, y: 20, inputs: { BODY: { block: hud } } },
        { type: 'taas_sprite_click', fields: { OWNER: '2' }, x: 20, y: 210, inputs: { BODY: { block: announce } } },
      ] },
    }, ws);
  });
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('о.камера(420, 180)'));
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => !document.getElementById('btn-stop').disabled && taasStage().camera.x === 320);
  assert.deepEqual(await page.evaluate(() => taasStage().camera), { x: 320, y: 120, width: 420, height: 180 });
  await page.locator('#btn-stop').click();
  await page.locator('#btn-file').click();
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator('#btn-export-html').click()]);
  const folder = await mkdtemp(join(tmpdir(), 'taas-letterbox-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const path = join(folder, 'wide.html');
  await file.saveAs(path);
  const exp = await browser.newPage({ viewport: { width: 900, height: 730 }, deviceScaleFactor: 2 });
  exp.setDefaultTimeout(7500);
  exp.on('pageerror', e => errors.push(e.message));
  exp.on('request', req => { if (/^https?:/.test(req.url())) errors.push(req.url()); });
  await exp.addInitScript(() => {
    window.framesDrawn = 0;
    const draw = CanvasRenderingContext2D.prototype.arc;
    CanvasRenderingContext2D.prototype.arc = function (...args) {
      if (this.canvas.id === 'stage') window.framesDrawn++;
      return draw.apply(this, args);
    };
  });
  await exp.goto(pathToFileURL(path).href);
  await exp.waitForFunction(() => window.framesDrawn >= 2);
  const stage = exp.locator('#stage');
  const metrics = await stage.evaluate(c => {
    const { data } = c.getContext('2d').getImageData(0, 0, 420, 300);
    const rgb = (x, y) => data.slice((y * 420 + x) * 4, (y * 420 + x) * 4 + 3).join();
    const x = [], y = [];
    for (let j = 0; j < 300; j++) for (let i = 0; i < 420; i++) {
      if (rgb(i, j) === '255,201,67') { x.push(i); y.push(j); }
    }
    return { bounds: [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)],
      column: [59, 60, 239, 240].map(y => rgb(10, y)) };
  });
  const [left, right, top, bottom] = metrics.bounds;
  assert.equal(right - left, bottom - top, JSON.stringify(metrics));
  assert.deepEqual([(left + right + 1) / 2, (top + bottom + 1) / 2], [82, 76]);
  assert.deepEqual(metrics.column, ['33,50,65', '55,165,201', '55,165,201', '33,50,65']);
  const hit = async (x, y) => {
    const r = await stage.boundingBox();
    await exp.mouse.click(r.x + r.width * x / 420, r.y + r.height * y / 300);
  };
  await hit(82, 25);
  await exp.waitForFunction(n => window.framesDrawn >= n + 3, await exp.evaluate(() => window.framesDrawn));
  assert.equal(await exp.locator('#console').textContent(), '', 'поле не нажимает спрайт');
  await hit(82, 76);
  await exp.waitForFunction(() => document.getElementById('console').textContent.startsWith('coin'));
  const [tag, x, y] = (await exp.locator('#console').textContent()).split('\n');
  assert.equal(tag, 'coin');
  assert.ok(Math.abs(+x - 402) < 1 && Math.abs(+y - 136) < 1, 'world point: ' + x + ', ' + y);
  await exp.setViewportSize({ width: 390, height: 800 });
  await hit(351, 22);
  await exp.waitForFunction(() => document.getElementById('console').textContent.endsWith('back'));
  assert.deepEqual(errors, []);
  await exp.close();
  await page.close();
}
