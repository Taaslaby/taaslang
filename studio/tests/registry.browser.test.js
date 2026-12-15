import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'node:net';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { holdNextReply } from './restart-helpers.js';

const file = path => fileURLToPath(new URL(path, import.meta.url));

// A project can be valid and still not be opened: the current draft might
// be protected, the load may fail, or another action may win the ticket.
async function verifyGuardedOpen(fresh, buffer, source) {
  const page = await fresh();
  await page.addInitScript(holdNextReply);
  await page.reload();
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  const load = () => page.locator('#project-file').setInputFiles({
    name: 'guarded.taasbundle', mimeType: 'application/json', buffer,
  });
  const modal = page.locator('[data-popup-action="accept"]');
  const snapshot = () => page.evaluate(() => ({
    data: Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()),
    code: document.getElementById('code-view').textContent,
    stored: localStorage.getItem('taas.studio.draft.v1'),
  }));
  const onlyPrevious = async () => {
    assert.equal(await page.locator('#module-name').textContent(), 'икки');
    assert.equal(await page.getByRole('treeitem', { name: 'arif' }).count(), 0);
    assert.deepEqual(await page.evaluate(async () => {
      const { registeredModules } = await import('/src/modules/registry.js');
      return [registeredModules().map(m => m.info.name), !!Blockly.Blocks['taas_compiled:arif:квадрат']];
    }), [['икки'], false]);
  };
  await page.locator('#module-file').setInputFiles(file('fixtures/икки.taasm'));
  await page.waitForFunction(() => document.getElementById('module-name').textContent === 'икки');
  // Simulate an existing draft owned by another tab. The move cannot save
  // over it, so even this valid file needs the user's confirmation.
  await page.evaluate(text => {
    localStorage.setItem('taas.studio.draft.v1', text);
    Blockly.getMainWorkspace().getTopBlocks(true)[0].moveBy(33, 18);
  }, buffer.toString());
  await page.locator('#btn-replace-draft').waitFor();
  const previous = await snapshot();
  await load();
  await modal.waitFor();
  await onlyPrevious();
  await page.locator('[data-popup-action="cancel"]').click();
  await modal.waitFor({ state: 'hidden' });
  assert.deepEqual(await snapshot(), previous);
  await onlyPrevious();

  // Simulate a renderer error only on the real workspace, not validation.
  await load();
  await modal.waitFor();
  await page.evaluate(() => {
    const serializer = Blockly.serialization.workspaces;
    const load = serializer.load;
    serializer.load = function (data, ws, ...rest) {
      if (ws === Blockly.getMainWorkspace()) {
        serializer.load = load;
        window.failedLiveLoad = true;
        throw new Error('test: failed editor load');
      }
      return load.call(this, data, ws, ...rest);
    };
  });
  await modal.click();
  await page.waitForFunction(() => window.failedLiveLoad && !document.getElementById('btn-open-project').disabled);
  assert.deepEqual(await snapshot(), previous);
  await onlyPrevious();

  // A real late VM response cannot attach to or open over a newer Run.
  await page.evaluate(() => { window.holdOp = 'inspectModule'; });
  await load();
  await page.waitForFunction(() => !!window.held);
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => !document.getElementById('btn-stop').disabled);
  await page.evaluate(async () => { window.held(); await new Promise(requestAnimationFrame); });
  await page.locator('#btn-stop').click();
  await onlyPrevious();
  assert.deepEqual(await snapshot(), previous);

  await load();
  await modal.click();
  await page.waitForFunction(text => document.getElementById('code-view').textContent === text, source);
  assert.deepEqual((await page.locator('#module-name').textContent()).split(' · ').sort(), ['arif', 'икки']);
  assert.equal((await snapshot()).stored, previous.stored, 'чужой черновик не перезаписан');
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => document.querySelectorAll('#output-view .output-line').length === 3);
  assert.deepEqual(await page.locator('#output-view .output-line').allTextContents(), ['42', '36', '7']);
  await page.close();
}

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
      for (const script of ['app', 'modules/registry', 'modules/compiled', 'blockly/bundle', 'project/files']) {
        await page.route(origin + '/src/' + script + '.js', route => route.fulfill({
          path: file('../src/' + script + '.js'), contentType: 'application/javascript',
        }));
      }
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
  await verifyGuardedOpen(fresh, project, code);
  assert.ok(manifest.modules.every(ref => /^[a-f0-9]{64}$/.test(ref.fingerprint)));

  await page.reload();
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  await page.locator('#btn-lang').click();
  const original = await page.locator('#code-view').textContent();
  const open = () => page.locator('#project-file').setInputFiles({
    name: 'registry.taasbundle', mimeType: 'application/json', buffer: project,
  });
  // The project carries both files. Another module already connected under
  // the same name is never replaced: the project does not open and nothing
  // it brought stays connected.
  assert.deepEqual(manifest.modules.map(ref => ref.data), [arif, ikki].map(bytes => bytes.toString('base64')));
  await load('икки', other);
  await page.waitForFunction(() => document.getElementById('module-name').textContent === 'икки');
  await open();
  await page.getByText('«икки.taasm»', { exact: false }).waitFor();
  assert.equal(await page.locator('#code-view').textContent(), original);
  assert.equal(await page.locator('#module-name').textContent(), 'икки');

  // A clean Studio: opening the project alone connects its modules and it runs.
  await page.reload();
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  await open();
  await page.waitForFunction(source => document.getElementById('code-view').textContent === source, code);
  assert.deepEqual((await page.locator('#module-name').textContent()).split(' · ').sort(), ['arif', 'икки']);
  await run();

  // An older project file without embedded data still asks for the exact file.
  const bare = JSON.parse(project);
  for (const ref of bare.manifest.modules) delete ref.data;
  await page.reload();
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  await page.locator('#btn-lang').click();
  await page.locator('#project-file').setInputFiles({
    name: 'bare.taasbundle', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bare)),
  });
  await page.getByText('Подключите точный файл модуля', { exact: false }).waitFor();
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

test('TAASMOD2: компилируемый модуль из папки — иконка, кастомный блок, хост дорҕоон и осциллограф', { timeout: 60000 }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'taas-v2-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, 'сигнал');
  await mkdir(dir);
  await writeFile(join(dir, 'сигнал.taas'), [
    'киллэр "дорҕоон" д курдук',
    'үлэ бип(ч) {',
    '  д.тон(ч, 0.25, "sine", 0.5, 0, 0, 0.01, 0.08)',
    '  биэр ч * 2',
    '}',
  ].join('\n'));
  await writeFile(join(dir, 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="9" fill="#0ea5e9"/></svg>');
  await writeFile(join(dir, 'module.json'), JSON.stringify({
    schema: 1,
    id: 'signal',
    name: 'сигнал',
    version: 1,
    alias: 'сг',
    title: { sah: 'Сигнал', ru: 'Сигнал' },
    about: { sah: 'Тургутар модуль', ru: 'Тестовый компилируемый модуль' },
    colour: '#0ea5e9',
    icon: 'icon.svg',
    needs: ['дорҕоон'],
    blocks: [
      {
        id: 'beep',
        section: { sah: 'Тургутуу', ru: 'Тест' },
        call: 'бип',
        kind: 'statement',
        label: 'Бип %1 Гц',
        tip: { sah: 'Тон таһаар', ru: 'Проиграть тон' },
        args: [{ slot: 'HZ', type: 'number', default: 523 }],
      },
    ],
  }));
  const out = join(dir, 'сигнал.taasm');
  execFileSync('cargo', ['run', '--quiet', '--locked', '-p', 'taas-cli', '--', 'module', 'build', dir, '-o', out], {
    cwd: file('../..'),
    stdio: 'pipe',
  });
  const taasm = await readFile(out);

  const { fresh, rejected, errors } = await staticStudio(t);
  let page = await fresh();
  await page.addInitScript(() => {
    window.v2Tones = [];
    const create = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      const osc = create.call(this);
      const start = osc.start.bind(osc), set = osc.frequency.setValueAtTime.bind(osc.frequency);
      let hz = 0;
      osc.frequency.setValueAtTime = (v, w) => { hz = Math.round(v); return set(v, w); };
      osc.start = w => { window.v2Tones.push({ hz }); start(w); };
      return osc;
    };
  });
  await page.reload();
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));

  await page.locator('#module-file').setInputFiles({
    name: 'сигнал.taasm', mimeType: 'application/octet-stream', buffer: taasm,
  });
  await page.waitForFunction(() => document.getElementById('module-name').textContent.includes('сигнал'));
  // Custom icon rendered in toolbox from TAASMOD2 manifest + SVG.
  const icon = page.locator('[class*="taas-icon-mod-"]').first();
  await icon.waitFor();
  const bg = await icon.evaluate(el => getComputedStyle(el).backgroundImage);
  assert.ok(bg.startsWith('url("data:image/svg+xml,'), bg);

  // Open custom category and verify section header + custom block label.
  await page.locator('#blockly-div .blocklyToolboxCategory:has([class*="taas-icon-mod-"])').click();
  await page.locator('.blocklyToolboxFlyout').getByText('Бип', { exact: false }).waitFor();
  await page.keyboard.press('Escape');

  await page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [{
      type: 'taas_on_start', x: 24, y: 24,
      inputs: { BODY: { block: {
        type: 'taas_compiled:сигнал:beep',
        inputs: { HZ: { shadow: { type: 'taas_number', fields: { NUM: 523 } } } },
      } } },
    }] } }, ws);
  });
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('сг.бип(523)'));
  assert.match(await page.locator('#code-view').textContent(), /киллэр "сигнал" сг курдук/);

  await page.locator('#btn-scope').click();
  await page.locator('#audio-scope:not([hidden])').waitFor();
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => window.v2Tones.some(tone => tone.hz === 523));
  assert.deepEqual(await page.locator('#output-view .output-err').allTextContents(), []);

  // The checked-in example module: slider pickers, its manifest example and a
  // standalone HTML file that carries the module inside.
  await page.close();
  page = await fresh();
  await page.locator('#module-file').setInputFiles(file('../../examples/modules/сигнал.taasm'));
  await page.waitForFunction(() => document.getElementById('module-name').textContent === 'сигнал');
  await page.locator('#btn-module-example').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('сиг.морзе("... --- ...")'));
  assert.ok((await page.locator('#code-view').textContent()).includes('сиг.бип(660)'));
  await page.locator('#btn-file').click();
  const [saved] = await Promise.all([page.waitForEvent('download'), page.locator('#btn-export-html').click()]);
  const html = join(root, 'signal.html');
  await saved.saveAs(html);
  // The same tab leaves Studio for the exported file (file://, nothing else to load).
  const standalone = page;
  const exportErrors = errors;
  await standalone.addInitScript(() => {
    window.v2Tones = [];
    const create = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () {
      const osc = create.call(this);
      const start = osc.start.bind(osc), set = osc.frequency.setValueAtTime.bind(osc.frequency);
      let hz = 0;
      osc.frequency.setValueAtTime = (v, w) => { hz = Math.round(v); return set(v, w); };
      osc.start = w => { window.v2Tones.push({ hz }); start(w); };
      return osc;
    };
  });
  await standalone.goto(pathToFileURL(html).href);
  // One beep and nine Morse signals, with no Studio and no module file next to the page.
  await standalone.waitForFunction(() => window.v2Tones.length === 10);
  assert.deepEqual(await standalone.evaluate(() => [...new Set(window.v2Tones.map(tone => tone.hz))]), [660, 700]);
  assert.equal(await standalone.locator('#console.is-error').count(), 0);
  assert.deepEqual(exportErrors, []);
  assert.deepEqual(rejected, []);
  assert.deepEqual(errors, []);
});
