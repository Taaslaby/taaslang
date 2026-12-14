import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { demoState } from './fixtures/functions.js';

const file = path => fileURLToPath(new URL(path, import.meta.url));

test('Functions in static Chrome: real palette, ordered calls 0/1/2/3, diagnostics and saved project',
  { timeout: 35000 }, async t => {
  const net = createServer().listen(0, '127.0.0.1');
  await once(net, 'listening');
  const port = net.address().port;
  await new Promise(resolve => net.close(resolve));
  const server = spawn(process.execPath, [file('../scripts/serve-wasm.js'), String(port)], { windowsHide: true });
  t.after(() => server.kill());
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => { throw new Error('Static Studio did not start'); }),
  ]);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  page.setDefaultTimeout(7500);
  const origin = 'http://127.0.0.1:' + port;
  const rejected = [], errors = [];
  await page.route('http*/**', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue();
    rejected.push(url.href);
    return route.abort();
  });
  if (process.env.TAAS_FUNCTIONS_SOURCE === '1') {
    // For testing in parallel with another feature owner: use current editor
    // sources over the existing static WASM, without touching shared dist.
    // These are development-only routes; normal regression tests use dist.
    await page.route(origin + '/src/**', route => route.fulfill({
      path: file('..' + new URL(route.request().url()).pathname), contentType: 'application/javascript',
    }));
  }
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  await page.locator('#btn-lang').click();
  await page.locator('.blocklyToolbox').getByRole('treeitem', { name: /үлэ|функц/i }).click();
  await page.locator('.blocklyFlyout .blocklyText').filter({ hasText: /арг/u }).first().waitFor();
  await page.keyboard.press('Escape');
  await page.evaluate(snapshot => {
    Blockly.serialization.workspaces.load(snapshot, Blockly.getMainWorkspace());
  }, demoState());
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('f(7, 2)'));
  const output = page.locator('#output-view .output-line');
  async function run() {
    await page.locator('#btn-run').click();
    await page.waitForFunction(() => document.querySelectorAll('#output-view .output-line').length === 5);
    assert.deepEqual(await output.allTextContents(), ['698', '193', '42', '13', '17']);
  }
  await run();
  await page.evaluate(() => Blockly.getMainWorkspace().getBlockById('fn2').setFieldValue('a,b,c', 'PARAMS'));
  const diagnostic = page.locator('#diagnostics [data-block-id="f1"]');
  await diagnostic.getByText(/нужно аргументов 3, подключено 2/u).waitFor();
  await diagnostic.click();
  await page.waitForFunction(() => Blockly.getSelected()?.id === 'f1');
  await page.evaluate(() => Blockly.getMainWorkspace().getBlockById('fn2').setFieldValue('a,b', 'PARAMS'));
  await diagnostic.waitFor({ state: 'hidden' });

  const tmp = await mkdtemp(join(tmpdir(), 'taas-functions-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const cli = process.env.TAAS_FUNCTIONS_EXE;
  if (cli) {
    const source = join(tmp, 'functions.taas');
    await writeFile(source, await page.locator('#code-view').textContent(), 'utf8');
    assert.deepEqual(execFileSync(cli, [source], { encoding: 'utf8' }).trim().split(/\r?\n/), ['698', '193', '42', '13', '17']);
  }
  await page.locator('#btn-file').click();
  const download = page.waitForEvent('download');
  await page.locator('#btn-save-project').click();
  const bundle = join(tmp, 'functions.taasbundle');
  await (await download).saveAs(bundle);
  if (process.env.TAAS_FUNCTIONS_BUNDLE) await (await download).saveAs(process.env.TAAS_FUNCTIONS_BUNDLE);
  await page.reload();
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  await page.locator('#project-file').setInputFiles(bundle);
  await page.waitForFunction(() => Blockly.getMainWorkspace().getBlockById('f1')?.getInputTargetBlock('ARG2')?.getFieldValue('NUM') === 2);
  await run();
  if (process.env.TAAS_FUNCTIONS_SCREENSHOT) await page.screenshot({ path: process.env.TAAS_FUNCTIONS_SCREENSHOT });
  assert.deepEqual(errors, []);
  assert.deepEqual(rejected, []);
});
