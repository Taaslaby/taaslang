import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, relative, resolve, sep } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { compileTokens } from '../scripts/tokens.js';

const studio = fileURLToPath(new URL('../', import.meta.url));
const dist = resolve(studio, 'dist');
const overlays = new Set(['/src/blockly/palette.js', '/styles/tokens.css']);
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.wasm': 'application/wasm',
};

test('DTCG: длительность поддерживает мс/с, не принимает отрицательные значения или единицы длины', () => {
  const make = value => compileTokens({
    $schema: 'https://www.designtokens.org/schemas/2025.10/format.json',
    duration: { $type: 'duration', $value: value },
  });
  assert.match(make({ value: 140, unit: 'ms' }).css, /--duration: 140ms;/);
  assert.match(make({ value: .14, unit: 's' }).css, /--duration: 0\.14s;/);
  assert.throws(() => make({ value: -1, unit: 'ms' }), /nonnegative duration/);
  assert.throws(() => make({ value: 140, unit: 'px' }), /nonnegative duration/);
});

async function isolatedStudio(t) {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1');
      const path = url.pathname === '/' ? '/index.html' : decodeURIComponent(url.pathname);
      const base = process.env.TAAS_PALETTE_SOURCE === '1' && overlays.has(path) ? studio : dist;
      const filename = resolve(base, '.' + path);
      const from = relative(base, filename);
      if (!from || from === '..' || from.startsWith('..' + sep) ||
          req.method !== 'GET' || path.startsWith('/api/')) {
        res.writeHead(404).end();
        return;
      }
      const body = await readFile(filename);
      res.writeHead(200, {
        'Content-Type': mime[extname(filename)] ?? 'application/octet-stream',
        'Content-Length': body.length,
      }).end(body);
    } catch { res.writeHead(404).end(); }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return 'http://127.0.0.1:' + server.address().port;
}

test('Палитра: эффект только на flyout, без сдвига блоков, с Esc и reduced motion', { timeout: 30000 }, async t => {
  const origin = await isolatedStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 1440, height: 940 }, reducedMotion: 'no-preference', serviceWorkers: 'block',
  });
  await context.route('http*/**', route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await context.addInitScript(() => {
    const original = Element.prototype.animate;
    window.testPaletteMotion = [];
    Element.prototype.animate = function (...args) {
      const animation = original.apply(this, args);
      if (this.classList.contains('blocklyToolboxFlyout')) {
        // Freeze at a stable mid-frame so geometry checks do not race a 140-ms effect.
        animation.pause();
        animation.currentTime = 70;
        window.testPaletteMotion.push(animation);
      }
      return animation;
    };
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.locator('#panel-scene.is-active').waitFor();
  await page.locator('[data-tab="code"]').click();
  await page.waitForSelector('#code-view .hl-keyword');
  const tabs = page.locator('#blockly-div .blocklyToolbox [role="treeitem"]');
  const snapshot = () => page.evaluate(() => {
    const workspace = Blockly.getMainWorkspace();
    const rect = element => {
      const r = element.getBoundingClientRect();
      return [r.x, r.y, r.width, r.height];
    };
    return {
      blocks: workspace.getTopBlocks(true).map(b => rect(b.getSvgRoot())),
      canvas: rect(document.querySelector('#stage-canvas')),
      hud: rect(document.querySelector('#camera-position')),
    };
  });
  const flyoutState = () => page.evaluate(() => {
    const root = document.querySelector('#blockly-div');
    const active = root.querySelector('[role="treeitem"][aria-selected="true"]');
    const flyout = root.querySelector('.blocklyToolboxFlyout');
    const animations = window.testPaletteMotion;
    const latest = animations.at(-1);
    const block = Blockly.getMainWorkspace().getFlyout().getWorkspace().getTopBlocks(true)[0];
    const rect = node => {
      const b = node.getBoundingClientRect();
      return [b.x, b.y, b.width, b.height];
    };
    return {
      active: active?.id ?? null,
      color: root.style.getPropertyValue('--selected-tab').trim(),
      swatch: active ? getComputedStyle(active).getPropertyValue('--swatch').trim() : null,
      display: getComputedStyle(flyout).display,
      opacity: Number(getComputedStyle(flyout).opacity),
      durations: animations.map(a => a.effect.getTiming().duration),
      states: animations.map(a => a.playState),
      keyframes: latest?.effect.getKeyframes().map(k => ({ opacity: k.opacity, transform: k.transform })),
      flyRect: rect(flyout),
      firstBlock: block ? rect(block.getSvgRoot()) : null,
    };
  });
  const rowID = index => tabs.nth(index).getAttribute('id');
  const before = await snapshot();
  await tabs.nth(0).click();
  await page.waitForFunction(() => window.testPaletteMotion.length === 1);
  const mid = await flyoutState();
  assert.equal(mid.active, await rowID(0));
  assert.equal(mid.color, mid.swatch);
  assert.deepEqual(mid.durations, [140]);
  assert.ok(mid.opacity > .78 && mid.opacity < 1, 'flyout fades during a real frame');
  assert.deepEqual(mid.keyframes, [
    { opacity: '0.78', transform: undefined }, { opacity: '1', transform: undefined },
  ]);
  assert.ok(mid.firstBlock?.[2] > 0);
  assert.deepEqual(await snapshot(), before);
  await page.evaluate(() => window.testPaletteMotion[0].finish());
  const settled = await flyoutState();
  assert.equal(settled.opacity, 1);
  assert.deepEqual(settled.firstBlock, mid.firstBlock);
  assert.deepEqual(settled.flyRect, mid.flyRect);

  // Click two new categories while effects are deliberately still mid-flight.
  await tabs.nth(1).click();
  await tabs.nth(2).click();
  const switched = await flyoutState();
  assert.equal(switched.active, await rowID(2));
  assert.equal(switched.color, switched.swatch);
  assert.deepEqual(switched.states, ['idle', 'idle', 'paused']);
  assert.deepEqual(await snapshot(), before);
  await tabs.nth(2).focus();
  await page.keyboard.press('Escape');
  const closed = await flyoutState();
  assert.equal(closed.active, null);
  assert.equal(closed.display, 'none');
  assert.ok(closed.states.every(s => s === 'idle'));

  await tabs.nth(1).click();
  await page.waitForFunction(() => window.testPaletteMotion.length === 4);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.waitForFunction(() => window.testPaletteMotion[3].playState === 'idle');
  await tabs.nth(2).click();
  const instant = await flyoutState();
  assert.equal(instant.active, await rowID(2));
  assert.equal(instant.opacity, 1);
  assert.equal(instant.states.length, 4);

  await page.setViewportSize({ width: 430, height: 740 });
  await tabs.nth(0).click();
  const mobile = await flyoutState();
  assert.equal(mobile.active, await rowID(0));
  assert.equal(mobile.opacity, 1);
  assert.equal(mobile.states.length, 4);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.deepEqual(errors, []);
});
