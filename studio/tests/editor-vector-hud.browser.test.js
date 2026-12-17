import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
};

async function staticStudio(t) {
  const root = resolve(dist);
  const server = createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
    const filename = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!filename.startsWith(root + sep)) return res.writeHead(405).end();
    try {
      const body = await readFile(filename);
      res.writeHead(200, { 'Content-Type': MIME[extname(filename)] || 'application/octet-stream' }).end(body);
    } catch {
      res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(r => { server.close(r); server.closeAllConnections(); }));
  const url = 'http://127.0.0.1:' + server.address().port;
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const errors = [];
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(12_000);
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
  await page.goto(url, { waitUntil: 'networkidle' });
  await page.locator('#btn-run').waitFor({ state: 'visible' });
  return { page, errors };
}

const shot = async (page, name) => {
  if (!process.env.TAAS_SAVE_SHOTS) return;
  await page.screenshot({ path: join(process.env.TAAS_SAVE_SHOTS, name + '.png') });
};

test('HUD custom styles/panels, Pixel Frame Animator, and Vector Cutout Rig Studio work end-to-end in Chrome + WASM', async t => {
  const { page, errors } = await staticStudio(t);

  // Switch to dark mode ("Хара Таас") + Russian UI for crisp visual inspection
  await page.selectOption('#studio-appearance', 'dark');
  await page.click('#btn-lang');

  // 1. Custom HUD Editor: Panel + Styled Button + Live Run in WASM
  await page.click('#hud-quick-bar summary');
  await page.click('[data-hud-add="panel"]');
  await page.locator('#hud-inspector').waitFor({ state: 'visible' });
  await page.selectOption('#hud-style', 'glass');
  await page.fill('#hud-w', '210');
  await page.locator('#hud-w').dispatchEvent('change');
  await page.fill('#hud-h', '76');
  await page.locator('#hud-h').dispatchEvent('change');
  await page.fill('#hud-radius', '14');
  await page.locator('#hud-radius').dispatchEvent('change');

  await page.click('#hud-quick-bar summary');
  await page.click('[data-hud-add="button"]');
  await page.click('[data-hud-preset="gold"]');
  await page.fill('#hud-text', 'ИГРАТЬ');
  await page.locator('#hud-text').dispatchEvent('change');
  await page.fill('#hud-w', '150');
  await page.locator('#hud-w').dispatchEvent('change');
  await page.fill('#hud-h', '44');
  await page.locator('#hud-h').dispatchEvent('change');
  await page.fill('#hud-font', '16');
  await page.locator('#hud-font').dispatchEvent('change');

  // Open code dock to verify generated о.худ_панель + о.худ_стиль
  await page.click('#dock-code');
  const codeText = await page.locator('#code-view').innerText();
  assert.match(codeText, /о\.худ_панель\(/);
  assert.match(codeText, /о\.худ_стиль\(/);

  // Run in real WASM runtime and verify zero runtime errors
  await page.click('#btn-run');
  await page.waitForTimeout(450);
  await shot(page, 'hud_custom_studio');
  await page.click('#btn-stop');

  // 2. Open Sprite Editor -> Embedded Frame-by-Frame Animator
  await page.click('#asset-object-menu summary');
  await page.click('#asset-object-draw');
  await page.locator('#pixel-canvas').waitFor({ state: 'visible' });
  await page.locator('#px-timeline').waitFor({ state: 'visible' });

  // Draw with 3px brush + horizontal mirror symmetry on Frame 1, plus an ellipse!
  await page.selectOption('#px-brush', '3');
  await page.click('#px-mirror');
  assert.equal(await page.locator('#px-mirror').getAttribute('aria-pressed'), 'true');
  const box = await page.locator('#pixel-canvas').boundingBox();
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.28);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.44, box.y + box.height * 0.56, { steps: 6 });
  await page.mouse.up();
  await page.click('[data-pixel-tool="circle"]');
  await page.mouse.move(box.x + box.width * 0.30, box.y + box.height * 0.62);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.48, box.y + box.height * 0.80, { steps: 5 });
  await page.mouse.up();

  // Duplicate frame, toggle onion skin, navigate with ',' and '.' shortcuts, draw on Frame 2
  await page.click('#px-anim-dup');
  assert.equal(await page.locator('#px-anim-strip > *').count(), 2);
  await page.keyboard.press('Comma');
  assert.equal(await page.locator('#px-anim-count').innerText(), '1 / 2');
  await page.keyboard.press('Period');
  assert.equal(await page.locator('#px-anim-count').innerText(), '2 / 2');
  await page.click('#px-onion');
  assert.equal(await page.locator('#px-onion').getAttribute('aria-pressed'), 'true');
  await page.click('[data-pixel-tool="pencil"]');
  await page.mouse.move(box.x + box.width * 0.28, box.y + box.height * 0.45);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.25, { steps: 6 });
  await page.mouse.up();
  await shot(page, 'pixel_frame_animator');

  // Save 2-frame animation directly to project media!
  await page.fill('#px-name', 'Кадры');
  await page.click('#px-save-anim');
  await page.waitForTimeout(300);
  const statusPixel = await page.locator('#px-status').innerText();
  assert.match(statusPixel, /Кадры/);

  // 3. Vector studio opens in the Draw workspace: shapes, curves, colours, text, booleans & SVG.
  await page.click('#px-modeVector');
  await page.locator('#vec-canvas').waitFor({ state: 'visible' });
  await page.waitForTimeout(200);
  assert.equal(await page.locator('#vec-ws-draw').getAttribute('aria-pressed'), 'true');
  assert.equal(await page.locator('#vec-part-list .vec-part-item').count(), 7); // Fox rig: 7 body parts
  assert.ok(await page.locator('.vec-timeline').isHidden(), 'no timeline while drawing');
  // Vector mode must show vector footer hint, NOT the pixel-editor hint.
  assert.match(await page.locator('#px-status').innerText(), /\.taasvec/);
  const shapeItems = page.locator('#vec-shape-list .vec-shape-item');
  const shapesBefore = await shapeItems.count();
  const vb = await page.locator('#vec-canvas').boundingBox();
  const at = (fx, fy) => [vb.x + vb.width * fx, vb.y + vb.height * fy];
  const dragOn = async (from, to, steps = 8) => {
    await page.mouse.move(...at(...from));
    await page.mouse.down();
    await page.mouse.move(...at(...to), { steps });
    await page.mouse.up();
  };
  // Vector Text (T) tool: click canvas, edit live text, verify in shape list.
  await page.locator('#vec-canvas').focus();
  await page.keyboard.press('KeyT');
  await page.mouse.click(...at(0.22, 0.22));
  await page.locator('#vec-text-bar').waitFor({ state: 'visible' });
  await page.fill('#vec-text-value', 'ТААС');
  await page.locator('#vec-text-value').dispatchEvent('change');
  assert.match(await shapeItems.first().innerText(), /ТААС/);

  // Multi-select + Boolean Union: draw two overlapping rectangles, Shift+click both, Union -> 1 Bezier path!
  await page.locator('#vec-canvas').focus();
  await page.keyboard.press('KeyR');
  await dragOn([0.16, 0.62], [0.28, 0.74]);
  await dragOn([0.23, 0.65], [0.35, 0.77]);
  const beforeUnion = await shapeItems.count();
  assert.equal(beforeUnion, shapesBefore + 3);
  await shapeItems.nth(1).click({ modifiers: ['Shift'] });
  assert.equal(await page.locator('#vec-bool-union').isDisabled(), false);
  await page.click('#vec-bool-union');
  assert.equal(await shapeItems.count(), beforeUnion - 1);

  // Diagonal gradient + dashed stroke + color swap
  await page.selectOption('#vec-gradient', 'diagonal');
  await page.selectOption('#vec-dash', 'dashed');
  await page.click('#vec-swap-colors');
  const shapesAfterBool = await shapeItems.count();

  // Pencil (B): a freehand stroke becomes one smooth curve.
  await page.locator('#vec-canvas').focus();
  await page.keyboard.press('KeyB');
  assert.equal(await page.locator('[data-vec-tool="pencil"]').getAttribute('aria-pressed'), 'true');
  await page.mouse.move(...at(0.30, 0.22));
  await page.mouse.down();
  for (let k = 1; k <= 14; k++) await page.mouse.move(...at(0.30 + k * 0.012, 0.22 + Math.sin(k / 2) * 0.04));
  await page.mouse.up();
  assert.equal(await shapeItems.count(), shapesAfterBool + 1);
  // Ellipse (O) with a gradient, then select it (V), verify Nodes (A) stays on it, duplicate & undo.
  await page.keyboard.press('KeyO');
  await dragOn([0.62, 0.16], [0.74, 0.30]);
  assert.equal(await shapeItems.count(), shapesAfterBool + 2);
  await page.selectOption('#vec-gradient', 'vertical');
  await page.keyboard.press('KeyV');
  await page.mouse.click(...at(0.68, 0.23));
  assert.match(await shapeItems.first().getAttribute('class'), /is-active/);
  await page.keyboard.press('KeyA');
  assert.match(await shapeItems.first().getAttribute('class'), /is-active/);
  assert.ok(await page.locator('#vec-to-curve').isVisible());
  await page.keyboard.press('KeyV');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Control+KeyD');
  assert.equal(await shapeItems.count(), shapesAfterBool + 3);
  await page.keyboard.press('Control+KeyZ');
  assert.equal(await shapeItems.count(), shapesAfterBool + 2);
  // Cut the ellipse out as its own body part.
  await page.click('#vec-detach');
  assert.equal(await page.locator('#vec-part-list .vec-part-item').count(), 8);
  // Pen live rubber-band preview + Escape does not close the editor mid-draft.
  await page.keyboard.press('KeyP');
  await page.mouse.click(...at(0.2, 0.8));
  await page.mouse.move(...at(0.26, 0.74));
  await page.keyboard.press('Escape');
  await page.locator('#vec-canvas').waitFor({ state: 'visible' });
  await page.click('.vec-help summary');
  assert.ok(await page.locator('.vec-help-row').count() >= 10);
  await shot(page, 'vector_draw_help');
  await page.keyboard.press('Escape');
  await page.keyboard.press('KeyV');
  await page.mouse.click(...at(0.68, 0.24));
  await shot(page, 'vector_rig_fox');

  // Real SVG import via hidden file input loads SVG primitives & text cleanly!
  await page.locator('.vec-top input[type=file]').setInputFiles({
    name: 'badge.svg',
    mimeType: 'image/svg+xml',
    buffer: Buffer.from('<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="36" fill="#47d4bc"/><text x="30" y="55" font-size="20" fill="#1c2430">SVG</text></svg>'),
  });
  await page.waitForTimeout(150);
  assert.match(await page.locator('#px-status').innerText(), /badge/);
  assert.ok(await shapeItems.count() >= 2);

  // Hero rig: joints tool, then the Animate workspace with action presets and IK.
  await page.selectOption('#vec-rig-preset', 'hero');
  assert.equal(await page.locator('#vec-part-list .vec-part-item').count(), 11);
  const firstPartBox = await page.locator('#vec-part-list .vec-part-item').first().boundingBox();
  assert.ok(firstPartBox.height >= 20, `expected un-squished body part row (>=20px), got ${firstPartBox.height}`);
  await page.click('[data-vec-tool="pivot"]');
  await shot(page, 'vector_pivot');
  await page.click('#vec-ws-anim');
  assert.ok(await page.locator('.vec-timeline').isVisible());
  assert.ok(await page.locator('[data-vec-tool="pen"]').isHidden(), 'drawing tools leave the rail while animating');
  await page.selectOption('#vec-action-preset', 'jump');
  await page.keyboard.press('KeyK');
  assert.equal(await page.locator('[data-vec-tool="ik"]').getAttribute('aria-pressed'), 'true');
  await page.keyboard.press('Period');
  assert.match(await page.locator('.vec-time').innerText(), /^0\.35s/);
  const vecCanvasBox = await page.locator('#vec-canvas').boundingBox();
  assert.ok(vecCanvasBox.width >= 500, `expected roomy vector stage (>=500px), got ${vecCanvasBox.width}`);
  await shot(page, 'vector_rig_hero_ik');
  await page.selectOption('#vec-action-preset', 'walk');

  // Bake 6-frame animation from Hero cutout rig straight into Project Media!
  await page.fill('#px-name', 'БаатырХод');
  await page.fill('#vec-bake-frames', '6');
  await page.locator('#vec-bake-frames').dispatchEvent('change');
  await page.click('#vec-bake-anim');
  await page.waitForTimeout(500);
  const statusVec = await page.locator('#px-status').innerText();
  assert.match(statusVec, /БаатырХод/);

  // Send baked vector frames directly into Pixel Frame Timeline!
  await page.click('#vec-to-pixel');
  await page.locator('#pixel-canvas').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#px-anim-strip > *').count(), 6);
  await shot(page, 'vector_baked_in_pixel');

  // Close editor and confirm baked clips appear in Library -> Media shelf & sprite was created!
  await page.click('#px-close');
  const confirmVisible = await page.locator('#px-confirm').isVisible();
  if (confirmVisible) await page.click('#px-yes');
  await page.waitForTimeout(200);
  const finalCode = await page.locator('#code-view').innerText();
  assert.match(finalCode, /о\.аат\(\d+, "БаатырХод"\)/);
  assert.match(finalCode, /о\.аат\(\d+, "Кадры"\)/);

  // Open Library tab and verify both clips are saved in Media Shelf, with VEC badge on vector-baked clip!
  await page.click('#sidebar-assets');
  const shelfText = await page.locator('#media-shelf').innerText();
  assert.match(shelfText, /Кадры/);
  assert.match(shelfText, /БаатырХод/);
  assert.ok(await page.locator('#media-shelf .vec-asset-badge').count() >= 1, 'expected VEC badge on vector-backed clip');
  assert.ok(await page.locator('#asset-shelf-list .vec-asset-badge').count() >= 1, 'expected VEC badge on vector-backed PNG');

  // Reopen the baked vector animation's live editable rig via its Vector Edit button!
  await page.locator('#media-shelf [data-media-vec]').first().click();
  await page.locator('#vec-canvas').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#vec-part-list .vec-part-item').count(), 11, 'expected live 11-part Hero rig reopened from .taasvec');
  await page.click('#px-close');
  await page.locator('#vec-canvas').waitFor({ state: 'hidden' });

  // ---------- 2D World Editor: world preset, parallax layers, tile brush/eraser, minimap & real WASM run ----------
  await page.click('#btn-world-editor');
  await page.locator('#world-editor').waitFor({ state: 'visible' });
  await page.click('[data-we-tab="world"]');
  await page.click('[data-world-preset="1260x300"]');
  await page.locator('#world-info').waitFor({ state: 'visible' });

  await page.click('[data-we-tab="parallax"]');
  await page.click('[data-parallax-add="хайалар"]');
  await page.click('[data-parallax-add="ойуур"]');
  assert.equal(await page.locator('.we-parallax-row').count(), 2);
  await shot(page, 'world_editor_parallax');

  await page.click('[data-we-tab="tiles"]');
  await page.click('[data-tile-kind="g"]');
  const stageBox = await page.locator('#stage-canvas').boundingBox();
  const sAt = (fx, fy) => [stageBox.x + stageBox.width * fx, stageBox.y + stageBox.height * fy];
  await page.mouse.move(...sAt(0.12, 0.84));
  await page.mouse.down();
  await page.mouse.move(...sAt(0.75, 0.84), { steps: 10 });
  await page.mouse.up();
  // Paint a stone pillar and erase one cell to exercise both tools.
  await page.click('[data-tile-kind="s"]');
  await page.mouse.move(...sAt(0.75, 0.60));
  await page.mouse.down();
  await page.mouse.move(...sAt(0.75, 0.78), { steps: 5 });
  await page.mouse.up();
  await page.click('[data-tile-tool="erase"]');
  await page.mouse.click(...sAt(0.45, 0.84));
  const tileStats = await page.locator('[data-tile-stats]').innerText();
  assert.match(tileStats, /[1-9]\d*\s+тайл/);
  await shot(page, 'world_editor_tiles_minimap');

  // Scrub the minimap to pan across the 1260×300 world.
  const mapBox = await page.locator('#world-map').boundingBox();
  await page.mouse.click(mapBox.x + mapBox.width * 0.7, mapBox.y + mapBox.height * 0.5);
  const camText = await page.locator('#camera-position').innerText();
  assert.ok(!camText.startsWith('0, 0'), `expected camera panned via minimap, got: ${camText}`);
  assert.equal(await page.locator('#world-size').innerText(), '1260×300');

  // Generated .taas code carries world size, parallax layers and tilemap, and runs cleanly in WASM!
  const worldCode = await page.locator('#code-view').innerText();
  assert.match(worldCode, /о\.эйгэ\(1260, 300\)/);
  assert.match(worldCode, /о\.параллакс\("хайалар"/);
  assert.match(worldCode, /о\.параллакс\("ойуур"/);
  assert.match(worldCode, /о\.каарта\(24, "/);
  await page.click('#btn-run');
  await page.waitForTimeout(350);
  assert.equal(await page.locator('#error-panel').isVisible(), false, 'expected tilemap + parallax game to run without errors');
  await page.click('#btn-stop');

  assert.deepEqual(errors, []);
});
