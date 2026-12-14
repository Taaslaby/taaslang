import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const file = path => fileURLToPath(new URL(path, import.meta.url));

async function staticStudio(t) {
  const net = createServer().listen(0, '127.0.0.1');
  await once(net, 'listening');
  const port = net.address().port;
  await new Promise(resolve => net.close(resolve));
  const process = spawn(globalThis.process.execPath, [file('../scripts/serve-wasm.js'), String(port)], { windowsHide: true });
  t.after(() => process.kill());
  await Promise.race([
    once(process.stdout, 'data'),
    once(process, 'exit').then(() => { throw new Error('Static Studio did not start'); }),
  ]);
  const channel = globalThis.process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const origin = 'http://127.0.0.1:' + port;
  const rejected = [];
  const errors = [];
  async function fresh() {
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
    await page.route('http*/**', route => {
      const url = new URL(route.request().url());
      if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue();
      rejected.push(url.href);
      return route.abort();
    });
    page.setDefaultTimeout(7500);
    if (globalThis.process.env.TAAS_REGISTRY_SOURCE === '1') {
      await page.route(origin + '/src/blockly/bundle.js', route => route.fulfill({
        path: file('../src/blockly/bundle.js'), contentType: 'application/javascript',
      }));
    }
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin);
    await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
    return page;
  }
  return { fresh, rejected, errors };
}

test('Внешний registry: несколько taasm, сохранение, точное переподключение и откат при коллизии', { timeout: 30000 }, async t => {
  const { fresh, rejected, errors } = await staticStudio(t);
  const page = await fresh();
  const load = (name, buffer) => page.locator('#module-file').setInputFiles({
    name: name + '.taasm', mimeType: 'application/octet-stream', buffer,
  });
  const ikki = await readFile(file('fixtures/икки.taasm'));
  const arif = await readFile(file('../../examples/modules/arif.taasm'));
  // An independently compiled v1 module with the same name/signature but a different result.
  const other = await readFile(file('fixtures/икки-коллизия.taasm'));

  await page.locator('#btn-lang').click();
  await load('икки', ikki);
  await page.waitForFunction(() => document.getElementById('module-name').textContent === 'икки');
  await load('arif', arif);
  await page.waitForFunction(() => document.getElementById('module-name').textContent.includes('arif'));
  const toolbox = page.locator('#blockly-div .blocklyToolbox');
  await toolbox.getByRole('treeitem', { name: 'arif' }).click();
  await page.locator('.blocklyToolboxFlyout').getByText('arif.квадрат', { exact: true }).waitFor();
  await page.locator('.blocklyToolboxFlyout').getByText('arif.дэбис', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    const num = n => ({ block: { type: 'taas_number', fields: { NUM: n } } });
    const blocks = [
      ['икки', 'иккилээ', [21]], ['arif', 'квадрат', [6]], ['arif', 'дэбис', [5, 2]],
    ].reduceRight((next, [module, name, args]) => ({
      type: 'taas_print',
      inputs: { VAL: { block: {
        type: 'taas_compiled:' + module + ':' + name,
        inputs: Object.fromEntries(args.map((n, i) => ['X' + i, num(n)])),
      } } },
      ...(next ? { next: { block: next } } : {}),
    }), undefined);
    Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [{
      type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: blocks } },
    }] } }, ws);
  });
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('м2.дэбис'));
  const code = await page.locator('#code-view').textContent();
  assert.match(code, /киллэр "икки" м курдук/);
  assert.match(code, /киллэр "arif" м2 курдук/);
  const output = page.locator('#output-view .output-line');
  async function run() {
    await page.locator('#btn-run').click();
    await page.waitForFunction(() => document.querySelectorAll('#output-view .output-line').length === 3);
    assert.deepEqual(await output.allTextContents(), ['42', '36', '7']);
  }
  await run();
  const broken = Buffer.from(arif);
  broken[0] ^= 0xff;
  await load('arif', broken);
  await page.getByText('ожидается TAASMOD1', { exact: false }).waitFor();
  await load('икки', other);
  await page.getByText('Модуль с таким именем уже подключён.', { exact: false }).waitFor();
  await run();
  const download = page.waitForEvent('download');
  await page.locator('#btn-file').click();
  await page.locator('#btn-save-project').click();
  const project = await readFile(await (await download).path());
  const { manifest } = JSON.parse(project);
  assert.equal(manifest.version, 2);
  assert.deepEqual(manifest.modules.map(ref => ref.name), ['arif', 'икки']);
  assert.ok(manifest.modules.every(ref => /^[a-f0-9]{64}$/.test(ref.fingerprint)));

  await page.reload();
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  await page.locator('#btn-lang').click();
  const original = await page.locator('#code-view').textContent();
  const open = () => page.locator('#project-file').setInputFiles({
    name: 'registry.taasbundle', mimeType: 'application/json', buffer: project,
  });
  await open();
  await page.getByText('Подключите точный файл модуля', { exact: false }).waitFor();
  assert.equal(await page.locator('#code-view').textContent(), original);
  await load('arif', arif);
  await page.waitForFunction(() => document.getElementById('module-name').textContent === 'arif');
  await load('икки', other);
  await page.waitForFunction(() => document.getElementById('module-name').textContent.includes('икки'));
  await open();
  await page.getByText('«икки.taasm»', { exact: false }).waitFor();
  assert.equal(await page.locator('#code-view').textContent(), original);

  await page.reload();
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  await load('arif', arif);
  await page.waitForFunction(() => document.getElementById('module-name').textContent === 'arif');
  await load('икки', ikki);
  await page.waitForFunction(() => document.getElementById('module-name').textContent.includes('икки'));
  await open();
  await page.waitForFunction(source => document.getElementById('code-view').textContent === source, code);
  await run();
  await toolbox.getByRole('treeitem', { name: 'arif' }).click();
  const shot = globalThis.process.env.TAAS_REGISTRY_SHOT;
  if (shot) await page.screenshot({ path: shot, animations: 'disabled' });
  assert.deepEqual(rejected, []);
  assert.deepEqual(errors, []);
});

test('v2: подключить .taasm, добавить PNG, получить 42 и тот же кадр после открытия в чистом профиле', { timeout: 30000 }, async t => {
  const { fresh, rejected, errors } = await staticStudio(t);
  async function connected() {
    const page = await fresh();
    await page.locator('#module-file').setInputFiles(file('fixtures/икки.taasm'));
    await page.waitForFunction(() => document.getElementById('module-name').textContent === 'икки');
    return page;
  }
  async function run(page) {
    await page.locator('#btn-run').click();
    await page.waitForFunction(() => document.querySelector('#output-view .output-line')?.textContent === '42');
    const pixel = await page.locator('#stage-canvas').evaluate(canvas =>
      [...canvas.getContext('2d').getImageData(6, 6, 1, 1).data]);
    assert.deepEqual(pixel, [190, 40, 84, 255]);
    assert.deepEqual(await page.locator('#output-view .output-err').allTextContents(), []);
  }
  const page = await connected();
  await page.locator('#btn-module-example').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('м.иккилээ(21)'));
  // Generate a solid image with a distinctive colour; no network or new binary fixture.
  const data = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 8;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#be2854';
    ctx.fillRect(0, 0, 8, 8);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  await page.locator('#asset-file').setInputFiles({
    name: 'scene.png', mimeType: 'image/png', buffer: Buffer.from(data, 'base64'),
  });
  await page.locator('#btn-asset-apply').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('png_'));
  const code = await page.locator('#code-view').textContent();
  assert.match(code, /м\.иккилээ\(21\)/);
  await run(page);
  const pending = page.waitForEvent('download');
  await page.locator('#btn-file').click();
  await page.locator('#btn-save-project').click();
  const project = await readFile(await (await pending).path());
  const { manifest } = JSON.parse(project);
  assert.equal(manifest.version, 2);
  assert.deepEqual(manifest.modules.map(ref => ref.name), ['икки']);
  assert.match(manifest.modules[0].fingerprint, /^[a-f0-9]{64}$/);
  assert.equal(manifest.assets.length, 1);
  assert.equal(manifest.assets[0].data, data);
  assert.ok(code.includes(manifest.assets[0].id));
  await page.close();

  const reopened = await connected();
  await reopened.locator('#project-file').setInputFiles({
    name: 'mixed.taasbundle', mimeType: 'application/json', buffer: project,
  });
  await reopened.waitForFunction(text => document.getElementById('code-view').textContent === text, code);
  assert.equal(await reopened.locator('#output-view .output-line').count(), 0);
  await run(reopened);
  assert.deepEqual(rejected, []);
  assert.deepEqual(errors, []);
});
