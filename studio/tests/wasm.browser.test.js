import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseExample, verifyMenus } from './menu-helpers.js';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { verifyScene } from './scene-helpers.js';
import { verifyWorkbench } from './workbench-helpers.js';
import { verifyFirstSprite } from './first-sprite-helpers.js';
import { verifyFiles } from './file-helpers.js';
import { verifyDecor } from './decor-helpers.js';
import { verifyBodies } from './body-helpers.js';
import { verifyContacts } from './contact-helpers.js';
import { verifyActorFrames } from './actor-frame-helpers.js';
import { verifyKit } from './ui-kit-helpers.js';
import { verifySignals } from './signal-helpers.js';
import { verifyCostumes } from './costume-helpers.js';
import { verifyTouch } from './touch-helpers.js';
import { verifySpriteEvents } from './sprite-events-helpers.js';
import { verifySprites } from './sprite-helpers.js';
import { verifyAssets } from './assets-helpers.js';
import { verifyMedia } from './media-helpers.js';
import { verifyMediaInsertion } from './media-insert-helpers.js';
import { verifyDebug } from './debug-helpers.js';
import { verifyDebugSound } from './debug-sound-helpers.js';
import { verifyTextTools } from './text-tools-helpers.js';
import { verifyPixelEditor } from './pixel-editor-helpers.js';
import { verifyValuePickers } from './picker-helpers.js';
import { verifyColorPicker } from './color-picker-helpers.js';
import { verifyExportViewport } from './export-viewport-helpers.js';
import { verifyLayout } from './layout-helpers.js';
import { verifyAssetWorkbench } from './asset-workbench-helpers.js';
import { verifySidebar } from './sidebar-helpers.js';
import { verifyStory } from './story-helpers.js';
import { verifyRestart } from './restart-helpers.js';
import { verifyDiagnostics } from './diagnostics-helpers.js';
import { checkGravity, checkWorldAndProject, coinsLeft, installPlayerSampler } from './game-helpers.js';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const mime = {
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
  const wasmFiles = new Map();
  const apiCalls = [];
  const failed = [];
  const root = resolve(dist);
  await readFile(resolve(root, 'index.html')).catch(cause => {
    throw new Error('Вначале соберите Studio: npm --prefix studio run build:wasm', { cause });
  });
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const pathname = url.pathname;
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      apiCalls.push(req.method + ' ' + pathname);
      res.writeHead(404).end();
      return;
    }
    const filename = resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    if (!filename.startsWith(root + sep) || !['GET', 'HEAD'].includes(req.method)) {
      failed.push(req.method + ' ' + pathname);
      res.writeHead(405).end();
      return;
    }
    try {
      const body = await readFile(filename);
      const extension = extname(filename);
      if (extension === '.wasm') wasmFiles.set(pathname, Buffer.from(body.subarray(0, 8)));
      res.writeHead(200, {
        'Content-Type': mime[extension] || 'application/octet-stream',
        'Content-Length': body.length,
      }).end(req.method === 'HEAD' ? undefined : body);
    } catch {
      if (pathname !== '/favicon.ico') failed.push(req.method + ' ' + pathname);
      res.writeHead(404).end();
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => {
    server.close(resolve);
    server.closeAllConnections();
  }));
  return { url: 'http://127.0.0.1:' + server.address().port, apiCalls, wasmFiles, failed };
}

async function collectCoin(page, player, x, y, score) {
  const left = 5 - score;
  const deadline = Date.now() + 9000;
  let key = null;
  let position = await player();
  const changeKey = async next => {
    if (next === key) return;
    if (key) await page.keyboard.up(key);
    key = next;
    if (key) await page.keyboard.down(key);
  };
  try {
    while (Date.now() < deadline) {
      if (await coinsLeft(page) === left) return;
      position = (await player()).world;
      const dx = x - position.x, dy = y - position.y;
      await changeKey(Math.abs(dx) >= Math.abs(dy) ?
        (dx < 0 ? 'ArrowLeft' : 'ArrowRight') :
        (dy < 0 ? 'ArrowUp' : 'ArrowDown'));
      await page.evaluate(() => new Promise(requestAnimationFrame));
    }
    assert.fail('Монета ' + score + ' не собрана; герой в ' + JSON.stringify(position));
  } finally {
    await changeKey(null);
  }
}

test('Studio WASM: статический хост, блоки, пять монет, вывод и ошибки без /api', { timeout: 90000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const context = await browser.newContext({
    viewport: { width: 1440, height: 940 },
    serviceWorkers: 'block',
  });
  const external = [];
  await context.route('http*/**', route => {
    if (new URL(route.request().url()).origin === studio.url) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  const page = await context.newPage();
  const errors = [];
  const apiRequests = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => {
    const p = new URL(r.url()).pathname;
    if (p === '/api' || p.startsWith('/api/')) apiRequests.push(r.method() + ' ' + p);
  });

  page.setDefaultTimeout(7500);
  const waitForCode = text => page.waitForFunction(value => {
    const code = document.querySelector('#code-view');
    return code.querySelector('.hl-keyword') && code.textContent.includes(value);
  }, text);
  await page.goto(studio.url);
  await waitForCode('түргэн = 170');

  // Проверяем настоящую правку и совпадение отправляемой программы с экспортом.
  await page.locator('.blocklyBlockCanvas').getByText('170', { exact: true }).first().click();
  const input = page.locator('input.blocklyHtmlInput');
  await input.fill('240');
  await input.press('Enter');
  await waitForCode('түргэн = 240');
  const download = page.waitForEvent('download');
  await page.locator('#btn-download').click();
  const projectFile = await download;
  assert.equal(await readFile(await projectFile.path(), 'utf8'), await page.locator('#code-view').textContent());

  await page.locator('#btn-run').click();
  // Stop доступен и в процессе компиляции; ждём именно готовую сцену.
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  assert.equal(await coinsLeft(page), 5);
  const player = await installPlayerSampler(page);
  for (const [i, [x, y]] of [[115, 150], [185, 60], [260, 150], [345, 220], [390, 95]].entries()) {
    await collectCoin(page, player, x, y, i + 1);
  }
  assert.equal(await coinsLeft(page), 0);
  await page.locator('#btn-stop').click();
  await page.waitForSelector('#btn-stop:disabled');
  await page.locator('#btn-run').click();
  // Stop доступен и в процессе компиляции; ждём именно готовую сцену.
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  assert.equal(await coinsLeft(page), 5, 'повторный запуск сбрасывает игру');
  await page.locator('#btn-stop').click();

  await checkGravity(page);
  await checkWorldAndProject(page, {
    screenshot: process.env.TAAS_WORLD_SCREENSHOT,
    bundlePath: process.env.TAAS_WORLD_BUNDLE,
  });

  // The same compiled artifact is produced and run by the native CLI test.
  const inputFile = page.locator('#module-file');
  const sample = fileURLToPath(new URL('./fixtures/икки.taasm', import.meta.url));
  const before = await page.locator('#code-view').textContent();
  await inputFile.setInputFiles(sample);
  await page.locator('#btn-module-example').waitFor();
  assert.equal(await page.locator('#code-view').textContent(), before, 'выбор не заменяет проект');
  await page.locator('.blocklyToolboxCategory').filter({ hasText: 'икки' }).click();
  await page.locator('.blocklyFlyout').getByText('икки.иккилээ', { exact: true }).first().waitFor();
  await page.locator('.blocklyToolboxCategory').filter({ hasText: 'икки' }).click();
  const runDemo = async () => {
    await page.locator('#btn-module-example').click();
    await waitForCode('суруй(м.иккилээ(21))');
    await page.locator('#btn-run').click();
    await page.locator('#output-view .output-line').filter({ hasText: /^42$/ }).waitFor();
  };
  await runDemo();
  const savedModuleProject = page.waitForEvent('download');
  await page.locator('#btn-file').click();
  await page.locator('#btn-save-project').click();
  const saved = await savedModuleProject;
  assert.equal(saved.suggestedFilename(), 'taas_project.taasbundle');
  const savedModuleManifest = JSON.parse(await readFile(await saved.path(), 'utf8')).manifest;
  assert.equal(savedModuleManifest.version, 2);
  assert.deepEqual(savedModuleManifest.modules.map(ref => ref.name), ['икки']);
  assert.ok((await page.locator('#code-view').textContent()).includes('м.иккилээ(21)'));
  await chooseExample(page, 'coins');
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  await page.locator('#btn-stop').click(); // Terminates the actual Worker.
  const badVersion = await readFile(sample);
  badVersion[7] = '9'.charCodeAt(0);
  await inputFile.setInputFiles({ name: 'future.taasm', mimeType: 'application/octet-stream', buffer: badVersion });
  await page.locator('#output-view .output-err').filter({ hasText: 'TAASMOD1' }).waitFor();
  await runDemo(); // Re-install valid bytes after Stop + rejected replacement.

  await chooseExample(page, 'sakha_loop');
  await waitForCode('иһигэр 2-ттэн 6 дылы');
  await page.locator('#btn-run').click();
  await page.getByText('Түмүк сумма (3 суох): 17', { exact: true }).waitFor();

  // Имя со служебным словом остаётся недопустимым для Rust-парсера.
  await page.evaluate(() => Blockly.getMainWorkspace()
    .getBlocksByType('taas_var_decl')[0].setFieldValue('арай', 'NAME'));
  await waitForCode('баар арай = 0');
  await page.locator('#btn-run').click();
  await page.waitForSelector('#status-dot.is-error');
  assert.ok((await page.locator('#output-view .output-err').first().textContent()).trim());

  assert.ok(studio.wasmFiles.size > 0, 'браузер должен запросить WebAssembly-бинарник');
  for (const [path, header] of studio.wasmFiles) {
    assert.equal(header.toString('hex'), '0061736d01000000', 'валидный заголовок WASM: ' + path);
  }
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(apiRequests, []);
  assert.deepEqual(external, []);
  assert.deepEqual(studio.failed, []);
  assert.deepEqual(errors, []);
});

async function measureStage(page) {
  await page.waitForFunction(() => {
    const canvas = document.querySelector('#stage-canvas');
    const box = canvas.getBoundingClientRect();
    return Math.abs(canvas.width - box.width * devicePixelRatio) < 1 &&
      Math.abs(canvas.height - box.height * devicePixelRatio) < 1;
  });
  return page.evaluate(() => {
    const canvas = document.querySelector('#stage-canvas');
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    const k = Math.min(width / 420, height / 300);
    // Inspect the dark left padding of the speech bubble, plus the sky
    // just outside it. All probes are in logical screen coordinates.
    function dark(x, y) {
      const px = Math.floor((width - 420 * k) / 2 + x * k);
      const py = Math.floor((height - 300 * k) / 2 + y * k);
      const [r, g, b] = ctx.getImageData(px, py, 1, 1).data;
      return r < 85 && g < 95 && b < 105;
    }
    return {
      width, height, dpr: devicePixelRatio,
      player: window.testPlayerPosition(),
      position: (({ x, y }) => Math.round(x) + ', ' + Math.round(y))(taasStage().objects[0]),
      origin: document.querySelector('#camera-position').textContent,
      hud: [dark(17, 24), dark(7, 24), dark(20, 6), dark(20, 43)],
    };
  });
}

test('Viewport2D: DPR 1/2, fullscreen и запасной режим, камера не двигает HUD', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const errors = [];
  for (const dpr of [1, 2]) {
    const fallback = dpr === 2;
    const context = await browser.newContext({
      viewport: { width: 1240, height: 800 }, deviceScaleFactor: dpr, serviceWorkers: 'block',
    });
    await context.route('http*/**', async route => {
      if (new URL(route.request().url()).origin !== studio.url) {
        errors.push(route.request().url());
        return route.abort();
      }
      if (fallback && route.request().isNavigationRequest()) {
        const response = await route.fetch();
        return route.fulfill({ response, headers: { ...response.headers(), 'permissions-policy': 'fullscreen=()' } });
      }
      return route.continue();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(studio.url);
    await chooseExample(page, 'world');
    await installPlayerSampler(page);
    await page.locator('#btn-run').click();
    await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
    const normal = await measureStage(page);
    assert.equal(normal.dpr, dpr);
    assert.equal(normal.position, '60, 240');
    assert.equal(normal.origin, '0, 90');
    assert.deepEqual(normal.hud, [true, false, false, false]);
    assert.ok(Math.abs(normal.player.x - 60) < 2);

    await page.locator('#btn-expand').click();
    await page.waitForSelector('.stage-card.is-expanded');
    assert.equal(await page.evaluate(() => !!document.fullscreenElement), !fallback);
    const large = await measureStage(page);
    assert.ok(large.width > normal.width * 2);
    assert.equal(large.position, normal.position);
    assert.equal(large.origin, normal.origin);
    assert.deepEqual(large.hud, normal.hud);
    assert.ok(Math.abs(large.player.x - 60) < 2);
    if (fallback) {
      await page.setViewportSize({ width: 760, height: 890 });
      const portrait = await measureStage(page);
      assert.ok(portrait.height > portrait.width - 80);
      assert.equal(portrait.position, normal.position);
      assert.deepEqual(portrait.hud, normal.hud);
      assert.ok(Math.abs(portrait.player.x - 60) < 2);
    }

    await page.keyboard.down('ArrowRight');
    try {
      await page.waitForFunction(() => taasStage().objects[0].x > 540);
    } finally {
      await page.keyboard.up('ArrowRight');
    }
    const moved = await measureStage(page);
    assert.ok(parseInt(moved.origin, 10) > 300);
    assert.ok(Math.abs(moved.player.x - 210) < 2);
    assert.deepEqual(moved.hud, normal.hud);
    if (!fallback && process.env.TAAS_VIEWPORT_SCREENSHOT) {
      await page.screenshot({ path: process.env.TAAS_VIEWPORT_SCREENSHOT });
    }

    // The existing on-screen directional pad remains usable when expanded.
    const down = await page.locator('.pad-btn[data-key="Down"]').boundingBox();
    await page.mouse.move(down.x + down.width / 2, down.y + down.height / 2);
    await page.mouse.down();
    try {
      await page.waitForFunction(() => taasStage().objects[0].y > 270);
    } finally {
      await page.mouse.up();
    }
    if (fallback) await page.keyboard.press('Escape');
    else await page.locator('#btn-expand').click();
    await page.waitForSelector('.stage-card:not(.is-expanded)');
    assert.equal(await page.evaluate(() => document.activeElement?.id), 'btn-expand');
    assert.ok(await page.locator('.stage-card #btn-stop').isEnabled());
    assert.equal(await coinsLeft(page), 2);
    const restored = await measureStage(page);
    assert.ok(Math.abs(restored.player.x - 210) < 2);
    assert.deepEqual(restored.hud, normal.hud);
    await page.locator('#btn-stop').click();
    await context.close();
  }
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
  assert.deepEqual(errors, []);
});

test('Studio WASM: черновик, перенос без генерации, палитра и узкий экран', { timeout: 35000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('http*/**', route => {
    if (new URL(route.request().url()).origin === studio.url) return route.continue();
    errors.push(route.request().url());
    return route.abort();
  });
  const snapshot = () => page.evaluate(() => Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()));
  const saved = () => page.evaluate(() => localStorage.getItem('taas.studio.draft.v1'));
  const ready = speed => page.waitForFunction(v => {
    const code = document.querySelector('#code-view');
    return code.querySelector('.hl-keyword') && code.textContent.includes('түргэн = ' + v);
  }, speed);

  await page.goto(studio.url);
  await ready(170);
  assert.equal(await page.locator('.brand').count(), 0);
  assert.equal(await saved(), null);
  const rail = page.locator('.blocklyToolbox');
  const events = rail.locator('.blocklyToolboxCategory').first();
  const title = page.locator('.blocklyToolboxFlyout .blocklyFlyoutLabel text').first();
  const original = await snapshot();
  assert.ok((await rail.boundingBox()).width <= 76);
  await events.hover();
  assert.equal(await title.isVisible(), false);
  await events.click();
  await title.waitFor();
  assert.equal(await title.textContent(), 'Түбэлтэ');
  assert.equal(await rail.locator('[aria-selected="true"]').getAttribute('title'), 'Түбэлтэ');
  await page.keyboard.press('Escape');
  await title.waitFor({ state: 'hidden' });
  await page.keyboard.press('ArrowDown');
  await title.waitFor();
  assert.equal(await title.textContent(), 'Хамсааһын');
  await page.keyboard.press('Escape');
  assert.deepEqual(await snapshot(), original);

  await page.evaluate(() => {
    // Intermediate field edits can already highlight '240' a frame before
    // Blockly emits the final undoable change. Measure the drag separately.
    window.speedCommitted = false;
    Blockly.getMainWorkspace().addChangeListener(event => {
      if (event.type === Blockly.Events.BLOCK_CHANGE && event.element === 'field' &&
          event.name === 'NUM' && Number(event.newValue) === 240) window.speedCommitted = true;
    });
    const proto = Blockly.Generator.prototype;
    const generate = proto.blockToCode;
    window.generations = 0;
    proto.blockToCode = function (...args) {
      window.generations++;
      return generate.apply(this, args);
    };
  });
  await page.locator('.blocklyBlockCanvas').getByText('170', { exact: true }).first().click();
  const input = page.locator('.blocklyHtmlInput');
  await input.fill('240');
  await input.press('Enter');
  await page.waitForFunction(() => window.speedCommitted);
  await ready(240);
  const count = await page.evaluate(() => window.generations);
  assert.ok(count > 0);
  const x = original.blocks.blocks[0].x + 48;
  await page.evaluate(() => Blockly.getMainWorkspace().getTopBlocks(true)[0].moveBy(48, 0));
  await page.waitForFunction(x =>
    JSON.parse(localStorage.getItem('taas.studio.draft.v1'))?.workspace.blocks.blocks[0].x === x, x);
  assert.equal(await page.evaluate(() => window.generations), count);
  const edited = await snapshot();
  const file = await saved();
  assert.deepEqual(JSON.parse(file).workspace, edited);
  assert.equal(edited.blocks.blocks[0].y, original.blocks.blocks[0].y);

  await page.reload();
  await ready(170);
  assert.equal(await saved(), file);
  await page.locator('#btn-continue').click();
  await ready(240);
  assert.deepEqual(await snapshot(), edited);
  await page.locator('#project-file').setInputFiles({
    name: 'invalid.taasbundle', mimeType: 'application/json', buffer: Buffer.from('{'),
  });
  await page.locator('#output-view .output-err').first().waitFor();
  assert.deepEqual(await snapshot(), edited);
  assert.equal(await saved(), file);

  await chooseExample(page, 'empty');
  await page.locator('#btn-continue').waitFor();
  assert.equal(await saved(), file);
  await page.locator('#btn-continue').click();
  await ready(240);
  await page.setViewportSize({ width: 390, height: 850 });
  assert.ok((await rail.boundingBox()).width <= 58);
  await events.click();
  await title.waitFor();
  assert.equal(await title.textContent(), 'Түбэлтэ');
  assert.deepEqual(await snapshot(), edited);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
  assert.deepEqual(errors, []);
});

test('Studio WASM: диагностика до запуска, переход к блоку и исправление', { timeout: 35000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  const external = [];
  await page.route('http*/**', route => {
    if (new URL(route.request().url()).origin === studio.url) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await verifyDiagnostics(page, studio.url);
  assert.deepEqual(external, []);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: запоздалые ответы, повторный запуск, выбор модуля и XOR', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  const external = [];
  await page.route('http*/**', route => {
    if (new URL(route.request().url()).origin === studio.url) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await verifyRestart(page, studio.url);
  assert.deepEqual(external, []);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: Кэпсээн, две ветки, клавиши и переносимый проект', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  const external = [];
  await page.route('http*/**', route => {
    if (new URL(route.request().url()).origin === studio.url) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await verifyStory(page, studio.url);
  assert.deepEqual(external, []);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: PNG для игры и истории, настоящий Canvas и открытие v2 в чистом профиле', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyAssets(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: спрайты, drag, Undo, обе стороны Blockly, PNG и камера в fullscreen', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifySprites(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: события спрайтов, фонарь, Stop, перекрытие и камера', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifySpriteEvents(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: касание, обе ветки и диагностика цели', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyTouch(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: костюмы, порядок, три кадра двери, герой и перенос', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyCostumes(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: сообщение, ключ и дверь, повторный запуск и перенос', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifySignals(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: UI kit, всплывающие панели и защищённый черновик', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyKit(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: меню примеров и правки, горячие клавиши и буфер блоков', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyMenus(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: Файл: имя, два скачивания, разные костюмы и независимое открытие', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyFiles(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: декор и фон без неявного героя и пяти монет', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyDecor(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: две лисы, независимые кадры, проект и контекст', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyActorFrames(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: имена, касание и повторный вход', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyContacts(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: физика объектов, платформа, прыжок и переключение', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyBodies(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: перенос старой игры, мировая иерархия, удаление и Undo без перепривязки', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyScene(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: владелец стопки, группы скриптов и нижняя панель', { timeout: 50000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyWorkbench(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('compact sidebar: object tree, assets, properties and responsive Blockly', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifySidebar(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('asset workbench: draw, reuse, physics, reopen and drop', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyAssetWorkbench(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: размеры панелей, клавиатура и локальная раскладка', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyLayout(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: рисунок, слои, две ссылки, копия и общая замена', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyPixelEditor(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: инструменты кода, вывода, поиска и UI kit', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyTextTools(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: медиа v3: WAV, монтаж PNG, скрипты, Run и повторное открытие', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyMedia(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: вставка медиа в точный скрипт, Undo и закрытие', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyMediaInsertion(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: отладчик игры: шаг, прямой владелец, пауза, Stop и запуск', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyDebug(browser, studio.url);
  await verifyDebugSound(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: выбор значений, Undo, действие и открытие на телефоне', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyValuePickers(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: общая палитра и слайдер на стенде и в блоках, Undo и сохранение', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyColorPicker(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: автономный HTML, широкая камера, настоящий клик, поля и HUD после resize', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyExportViewport(browser, studio.url, t);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: первый спрайт из пустого проекта, дерево, два костюма, клик, Undo и перенос', { timeout: 65000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyFirstSprite(browser, studio.url);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: сцены, меню/уровни, кликабельный и редактируемый HUD, PNG-платформа и file:// HTML-экспорт', { timeout: 90_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(studio.url);
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('170'));

  // 1. Open «Меню уонна таһымнар» example and verify scene tabs
  await page.locator('#btn-examples').click();
  await page.locator('[data-preset="levels"]').click();
  await page.waitForFunction(() => document.querySelectorAll('#stage-scenes [data-scene-name]').length === 4);
  const tabs = await page.locator('#stage-scenes [data-scene-name]').evaluateAll(els => els.map(el => el.dataset.sceneName));
  assert.deepEqual(tabs, ['Меню', 'Таһым 1', 'Таһым 2', 'Кыайыы']);

  // 2. Switch scene preview to Таһым 1 and back to Меню
  await page.locator('#stage-scenes [data-scene-name="Таһым 1"]').click();
  assert.equal(await page.locator('#stage-scenes [data-scene-name="Таһым 1"]').getAttribute('aria-selected'), 'true');
  await page.locator('#stage-scenes [data-scene-name="Меню"]').click();

  // 3. Edit HUD visually on stage: click «▶ Оонньоо!» button in editor, inspect, drag, Undo
  const stagePos = async (sx, sy) => {
    const r = await page.locator('#stage-canvas').boundingBox();
    return [r.x + (sx / 420) * r.width, r.y + (sy / 300) * r.height];
  };
  const [bx, by] = await stagePos(210, 199);
  await page.mouse.click(bx, by);
  await page.locator('#hud-inspector').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#hud-text').inputValue(), '▶ Оонньоо!');
  assert.equal(await page.locator('#hud-x').inputValue(), '140');
  const [dx, dy] = await stagePos(230, 199);
  await page.mouse.move(bx, by);
  await page.mouse.down();
  await page.mouse.move(dx, dy, { steps: 6 });
  await page.mouse.up();
  await page.waitForFunction(() => Number(document.getElementById('hud-x').value) > 150);
  await page.evaluate(() => Blockly.getMainWorkspace().undo(false));
  await page.waitForFunction(() => document.getElementById('hud-x').value === '140');

  // 4. Run real WASM game: click HUD «▶ Оонньоо!» → Таһым 1 → click «Меню» → Меню
  const sampleCanvas = () => page.locator('#stage-canvas').evaluate(c => c.toDataURL('image/png'));
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => !document.getElementById('btn-stop').disabled);
  await page.waitForTimeout(300);
  const menuSnap = await sampleCanvas();
  await page.mouse.click(bx, by);
  await page.waitForTimeout(350);
  const level1Snap = await sampleCanvas();
  assert.notEqual(level1Snap, menuSnap, 'Clicking HUD «▶ Оонньоо!» must transition from Меню to Таһым 1');
  const [mx, my] = await stagePos(376, 21);
  await page.mouse.click(mx, my);
  await page.waitForTimeout(350);
  const backSnap = await sampleCanvas();
  assert.notEqual(backSnap, level1Snap, 'Clicking HUD «Меню» must return to Меню');
  await page.locator('#btn-stop').click();
  await page.waitForFunction(() => document.getElementById('btn-stop').disabled);

  // 5. Export standalone HTML and verify it boots and clicks HUD button directly over file://
  await page.locator('#btn-file').click();
  const [dl] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#btn-export-html').click(),
  ]);
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { pathToFileURL } = await import('node:url');
  const expDir = await mkdtemp(join(tmpdir(), 'taas-export-'));
  t.after(() => rm(expDir, { recursive: true, force: true }));
  const htmlPath = join(expDir, 'levels.html');
  await dl.saveAs(htmlPath);
  const exp = await browser.newPage({ viewport: { width: 900, height: 700 }, serviceWorkers: 'block' });
  const expErrors = [];
  exp.on('pageerror', e => expErrors.push(e.message));
  await exp.goto(pathToFileURL(htmlPath).href);
  await exp.waitForFunction(() => !document.getElementById('stage-wrap')?.hidden && !document.getElementById('btn-stop')?.disabled);
  await exp.waitForTimeout(350);
  const expMenu = await exp.locator('#stage').evaluate(c => c.toDataURL('image/png'));
  const er = await exp.locator('#stage').boundingBox();
  await exp.mouse.click(er.x + (210 / 420) * er.width, er.y + (199 / 300) * er.height);
  await exp.waitForTimeout(350);
  const expLevel1 = await exp.locator('#stage').evaluate(c => c.toDataURL('image/png'));
  assert.notEqual(expLevel1, expMenu, 'Exported file:// HTML game must handle HUD button click to enter Таһым 1');
  assert.deepEqual(expErrors, []);
  await exp.close();

  // 6. Verify PNG asset → one-click «+ Платформа» creates solid sized PNG platform in scene
  await page.locator('#btn-file').click();
  await page.locator('#btn-new-project').click();
  const pngB64 = await page.evaluate(() => {
    const c = document.createElement('canvas');
    c.width = 16; c.height = 8;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#5a8f49';
    ctx.fillRect(0, 0, 16, 8);
    return c.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#asset-file').setInputFiles({
    name: 'Платформа.png', mimeType: 'image/png', buffer: Buffer.from(pngB64, 'base64'),
  });
  await page.locator('#sidebar-assets').click();
  await page.locator('[data-asset-platform]').first().click();
  await page.waitForFunction(() => {
    const code = document.getElementById('code-view').textContent;
    return code.includes('о.кытаанах(') && code.includes('о.рамка(');
  });
  // 7. Background switching: Library «На фон» button, #world-background theme & custom #rrggbb color
  await page.locator('#sidebar-assets').click();
  await page.locator('[data-asset-bg]').first().click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('о.фон("png_'));
  await page.locator('#sidebar-properties > summary').click();
  await page.locator('#world-background').selectOption('түүн');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('о.фон("түүн")'));
  await page.locator('#world-background').selectOption('color');
  await page.locator('#world-bg-color').waitFor({ state: 'visible' });
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('о.фон("#16213e")'));
  // 8. Grid snapping and scene keyboard: arrows nudge to the grid, Ctrl+D duplicates, Delete removes
  const hasCode = text => page.waitForFunction(s => document.getElementById('code-view').textContent.includes(s), text);
  await page.locator('#stage-grid').click();
  assert.equal(await page.locator('#stage-grid').getAttribute('aria-pressed'), 'true');
  assert.match(await page.locator('#stage-grid').textContent(), /8/);
  assert.equal(await page.locator('#sprite-x').inputValue(), '210');
  await page.locator('#stage-canvas').focus();
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.getElementById('sprite-x').value === '216');
  await page.keyboard.press('Control+d');
  await hasCode('о.спрайт(2, ');
  await page.locator('#stage-canvas').focus();
  await page.keyboard.press('Delete');
  await page.waitForFunction(() => !document.getElementById('code-view').textContent.includes('о.спрайт(2, '));
  await hasCode('о.спрайт(1, ');
  await page.locator('#stage-grid').click();
  await page.locator('#stage-grid').click();
  assert.equal(await page.locator('#stage-grid').getAttribute('aria-pressed'), 'false');
  assert.deepEqual(errors, []);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});

test('Studio WASM: библиотека модулей — «Синтез» с иконкой и блоками, меню, запуск и тоны', { timeout: 60_000 }, async t => {
  const studio = await staticStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  // Count scheduled oscillators instead of listening to the speakers.
  await page.addInitScript(() => {
    window.testTones = [];
    const create = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      const osc = create.call(this);
      const start = osc.start.bind(osc), set = osc.frequency.setValueAtTime.bind(osc.frequency);
      let hz = 0;
      osc.frequency.setValueAtTime = (value, when) => { hz = Math.round(value); return set(value, when); };
      osc.start = when => { window.testTones.push({ type: osc.type, hz, when }); start(when); };
      return osc;
    };
  });
  await page.goto(studio.url);
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('170'));
  const category = () => page.locator('#blockly-div .blocklyToolboxCategory:has(.taas-icon-lib-synth)');
  assert.equal(await category().count(), 0);

  // 1. The menu switches the module on and off; its tab has the manifest icon and colour.
  await page.locator('#library-menu > summary').click();
  const item = page.locator('[data-library="synth"]');
  assert.equal(await item.getAttribute('aria-checked'), 'false');
  await item.click();
  await category().waitFor();
  assert.equal(await page.locator('[data-library="synth"]').getAttribute('aria-checked'), 'true');
  const art = await page.locator('.taas-icon-lib-synth').evaluate(el => getComputedStyle(el).backgroundImage);
  assert.ok(art.startsWith('url("data:image/svg+xml,'), art);
  await page.locator('[data-library="synth"]').click();
  await page.waitForFunction(() => !document.querySelector('.taas-icon-lib-synth'));

  // 2. An example that uses the module reveals the category by itself.
  await page.keyboard.press('Escape');
  await page.locator('#btn-examples').click();
  await page.locator('[data-preset="music"]').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('киллэр "синтез" синт курдук'));
  await category().waitFor();
  await page.locator('#library-menu > summary').click();
  await page.locator('[data-library="synth"]').click();
  assert.equal(await page.locator('[data-library="synth"]').getAttribute('aria-checked'), 'true', 'модуль с блоками в проекте не выключается');
  await page.keyboard.press('Escape');

  // 3. Custom blocks (with sections & mini-piano) are in the flyout and the program plays real tones + RT oscilloscope.
  await category().click();
  await page.waitForFunction(() => Blockly.getMainWorkspace().getFlyout().getWorkspace()
    .getTopBlocks(false).filter(b => b.type.startsWith('taas_synth_')).length === 18);
  await page.keyboard.press('Escape');

  // Oscilloscope auto-opens for the music example and renders live frames.
  await page.waitForSelector('#audio-scope:not([hidden])');
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => document.getElementById('output-view').textContent.includes('Гц: 440'));
  const tones = await page.evaluate(() => window.testTones);
  assert.equal(tones.length, 16, JSON.stringify(tones));
  assert.deepEqual(tones.slice(0, 2).map(n => [n.type, n.hz]), [['square', 262], ['square', 294]]);
  assert.ok(tones[1].when > tones[0].when);
  assert.deepEqual(tones.slice(12).map(n => n.type), ['sine', 'sine', 'sine', 'sine']);

  // Oscilloscope modes and freeze toggle work cleanly.
  await page.locator('[data-scope-mode="wave"]').click();
  assert.equal((await page.evaluate(() => window.taasScope())).mode, 'wave');
  await page.locator('[data-scope-mode="spectrum"]').click();
  assert.equal((await page.evaluate(() => window.taasScope())).mode, 'spectrum');
  await page.locator('#scope-freeze').click();
  assert.equal((await page.evaluate(() => window.taasScope())).frozen, true);
  await page.locator('#scope-freeze').click();
  assert.ok((await page.evaluate(() => window.taasScope())).framesDrawn >= 2);

  // Mini-piano picker on the note/frequency block selects a note and plays live preview.
  await page.evaluate(() => {
    const blk = Blockly.getMainWorkspace().getAllBlocks(false).find(b => b.type === 'taas_synth_freq');
    blk.getField('NOTE').showEditor_();
  });
  await page.waitForSelector('.taas-piano-popup');
  const beforePreview = await page.evaluate(() => window.testTones.length);
  await page.locator('.taas-piano-key[data-note="соль"]').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('синт.частота("соль")'));
  assert.ok(await page.evaluate(() => window.testTones.length) > beforePreview);
  // Keyboard: arrows walk semitones/octaves, physical keys play notes, Enter closes.
  await page.waitForFunction(() => document.activeElement?.classList.contains('taas-piano-popup'));
  await page.keyboard.press('ArrowRight');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('синт.частота("соль#")'));
  await page.keyboard.press('ArrowUp');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('синт.частота("соль#5")'));
  await page.keyboard.press('KeyA');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('синт.частота("до5")'));
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !document.querySelector('.taas-piano-popup'));
  // The scope canvas is sharp: its backing store matches the CSS box times DPR.
  assert.deepEqual(await page.evaluate(() => {
    const c = document.getElementById('scope-canvas'), d = devicePixelRatio;
    return [c.width === Math.round(c.clientWidth * d), c.height === Math.round(c.clientHeight * d)];
  }), [true, true]);
  const afterPreview = await page.evaluate(() => window.testTones.length);
  assert.ok(afterPreview > beforePreview, 'mini-piano click plays live preview tone');
  await page.keyboard.press('Escape');

  // 4. The module's own example from the menu: looping music, pickers and the scope block.
  const code = () => page.locator('#code-view').textContent();
  const openPicker = (type, field) => page.evaluate(([type, field]) => {
    Blockly.getMainWorkspace().getAllBlocks(false).find(b => b.type === type).getField(field).showEditor_();
  }, [type, field]);
  await page.locator('#library-menu > summary').click();
  await page.locator('[data-library-example="synth"]').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('синт.осциллограф("көрдөр")'));
  assert.ok((await code()).includes('синт.мелодия_эргит("до ми соль ми фа ля соль -", 0.27)'));

  // Melody grid: a click places a note, the same click again makes a rest, keys edit too.
  await openPicker('taas_synth_melody_loop__text', 'TEXT');
  await page.locator('.taas-steps-popup').waitFor();
  const grid = await page.locator('.taas-steps-popup').boundingBox();
  assert.ok(grid.x >= 0 && grid.y >= 0 && grid.x + grid.width <= 1440 && grid.y + grid.height <= 960, JSON.stringify(grid));
  await page.locator('.taas-steps-cell[data-step="7"][data-row="до5"]').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('"до ми соль ми фа ля соль до5"'));
  await page.locator('.taas-steps-cell[data-step="7"][data-row="до5"]').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('"до ми соль ми фа ля соль -"'));
  await page.keyboard.press('+');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('"до ми соль ми фа ля соль - -"'));
  await page.keyboard.press('-');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('"до ми соль ми фа ля соль си"'));
  await page.keyboard.press('Space');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('"до ми соль ми фа ля соль -"'));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('.taas-steps-popup'));

  // Drum grid uses the rows of the manifest; the slider keeps the value in range.
  await openPicker('taas_synth_rhythm_loop__text', 'TEXT');
  assert.deepEqual(await page.locator('.taas-steps-label').allTextContents(), ['хэт', 'хлопок', 'малай', 'бочка']);
  assert.equal(await page.locator('.taas-steps-tool', { hasText: '▶' }).count(), 0);
  await page.locator('.taas-steps-cell[data-step="1"][data-row="к"]').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('синт.ритм_эргит("б к м х б х м х")'));
  await page.keyboard.press('Escape');
  await openPicker('taas_synth_tempo__bpm', 'NUM');
  await page.locator('.taas-slider-popup input[type=range]').waitFor();
  await page.keyboard.press('End');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('синт.тэтим(240)'));
  await page.locator('.taas-slider-number').fill('90');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('синт.тэтим(90)'));
  await page.waitForFunction(() => !document.querySelector('.taas-slider-popup'));

  // Run: the loops keep scheduling new sounds until Stop; the block opened the scope.
  await page.locator('#btn-scope').click();
  await page.waitForFunction(() => document.getElementById('audio-scope').hidden);
  await page.evaluate(() => { window.testTones.length = 0; });
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => window.testTones.length > 0);
  await page.locator('#audio-scope:not([hidden])').waitFor();
  const first = await page.evaluate(() => window.testTones.length);
  await page.waitForFunction(n => window.testTones.length >= n * 2, first, { timeout: 15_000 });
  await page.locator('#btn-stop').click();
  await page.waitForTimeout(300);
  const stopped = await page.evaluate(() => window.testTones.length);
  await page.waitForTimeout(2600);
  assert.equal(await page.evaluate(() => window.testTones.length), stopped, 'Stop ends every repeat');

  // 5. Module «өҥ»: colour swatches on blocks and the rainbow game on the real stage.
  await page.locator('#btn-examples').click();
  await page.locator('[data-preset="rainbow"]').click();
  // The edited example is a draft: leaving it asks first.
  await page.locator('[data-popup-action="accept"]').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('о.фон_өҥ(өҥ.кустук(кыраадыс))'));
  await page.locator('#blockly-div .blocklyToolboxCategory:has(.taas-icon-lib-colour)').waitFor();
  const pixel = () => page.locator('#stage-canvas').evaluate(c => [...c.getContext('2d').getImageData(8, 8, 1, 1).data].join());
  await page.locator('#btn-run').click();
  const colours = new Set();
  for (let i = 0; i < 12 && colours.size < 3; i++) {
    colours.add(await pixel());
    await page.waitForTimeout(150);
  }
  assert.ok(colours.size >= 3, 'фон меняет цвет по кадрам: ' + [...colours].join(' | '));
  await page.locator('#btn-stop').click();
  await page.locator('#library-menu > summary').click();
  await page.locator('[data-library-example="colour"]').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('өҥ.булкуй("#ef4444", "#3b82f6", 50)'));
  await openPicker('taas_colour_mix__a', 'TEXT');
  await page.locator('.taas-colour-swatch[data-colour="#22c55e"]').click();
  assert.equal((await page.locator('.taas-colour-hex').inputValue()).toLowerCase(), '#22c55e');
  assert.ok((await code()).includes('өҥ.булкуй("#ef4444", "#3b82f6", 50)'), 'swatch edits are a preview until Apply');
  await page.locator('.taas-colour-hex').fill('#FFAA00');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('өҥ.булкуй("#ffaa00", "#3b82f6", 50)'));
  assert.equal(await page.evaluate(() => {
    const block = Blockly.getMainWorkspace().getAllBlocks(false).find(b => b.type === 'taas_colour_mix__a');
    return getComputedStyle(block.pathObject.svgPath).fill;
  }), 'rgb(255, 170, 0)');
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => document.querySelectorAll('#output-view .output-line').length === 4);
  const lines = await page.locator('#output-view .output-line').allTextContents();
  assert.deepEqual(lines.slice(0, 3), ['#ff8000', '#9d967b', '#147638']);
  assert.match(lines[3], /^#[0-9a-f]{6}$/);

  assert.deepEqual(errors, []);
  assert.deepEqual(studio.apiCalls, []);
  assert.deepEqual(studio.failed, []);
});
