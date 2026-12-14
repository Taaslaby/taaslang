import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import net from 'node:net';
import { fileURLToPath } from 'node:url';

const COMMAND = new URL('../../studio/scripts/serve-wasm.js', import.meta.url);
const studio = new URL('../../studio/package.json', import.meta.url);
const { chromium } = createRequire(studio)('playwright');
const source = await readFile(new URL('xor-nn.taas', import.meta.url), 'utf8');
const bundle = fileURLToPath(new URL('xor-nn.taasbundle', import.meta.url));
const probe = net.createServer();
probe.listen(0, '127.0.0.1');
await once(probe, 'listening');
const port = probe.address().port;
await new Promise(resolve => probe.close(resolve));
const base = 'http://127.0.0.1:' + port;
const server = spawn(process.execPath, [fileURLToPath(COMMAND), String(port)], { windowsHide: true });
let browser;

function observations(lines) {
  const pos = lines.indexOf('После обучения');
  assert.ok(pos > 0, lines);
  const read = list => {
    const pairs = list.filter(s => s.startsWith('XOR ')).map(s => {
      const match = /^XOR ([01] [01]) -> ([01]) \| score=([^ ]+) \| target=([01])$/.exec(s);
      assert.ok(match, s);
      return { inputs: match[1], predicted: +match[2], score: +match[3], expected: +match[4] };
    });
    const mse = +list.find(s => s.startsWith('MSE '))?.slice(4);
    assert.deepEqual(pairs.map(p => p.inputs), ['0 0','0 1','1 0','1 1']);
    return { pairs, mse };
  };
  const before = read(lines.slice(0,pos)), after = read(lines.slice(pos+1));
  assert.ok(before.pairs.some(p => p.predicted !== p.expected));
  assert.deepEqual(after.pairs.map(p => p.predicted), [0,1,1,0]);
  assert.ok(before.mse > after.mse && after.mse < .002);
  return { before, after };
}

try {
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => { throw new Error('Failed to start isolated static server'); }),
  ]);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  browser = await chromium.launch(channel ? { channel } : {});
  const context = await browser.newContext({ acceptDownloads: true });
  const denied = [], errors = [];
  await context.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== base || url.pathname.startsWith('/api/')) {
      denied.push(route.request().url());
      await route.abort();
    } else await route.continue();
  });
  const page = await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(base);
  await page.waitForSelector('#code-view .hl-keyword');
  await page.locator('#project-file').setInputFiles(bundle);
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('После обучения'));
  assert.equal(await page.locator('#code-view').textContent(), source);
  const saved = page.waitForEvent('download');
  await page.locator('#btn-save-project').click();
  const actual = JSON.parse(await readFile(await (await saved).path(), 'utf8'));
  const original = JSON.parse(await readFile(bundle, 'utf8'));
  assert.deepEqual(actual, original);
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => [...document.querySelectorAll('#output-view > *')]
    .filter(row => row.textContent.startsWith('MSE ')).length === 2);
  const messages = await page.locator('#output-view > *').allTextContents();
  assert.equal(await page.locator('#output-view .output-err').count(),0);
  const report = observations(messages);

  // The actual Wasm export includes source compilation, execution with the
  // same 100,000-step limit, and Rust JSON formatting. Compilation of the
  // WebAssembly module, HTTP, JS encoding/copying and parsing are outside.
  const timings = await page.evaluate(async ({ source }) => {
    const res = await fetch('wasm/taas_studio_runtime.wasm');
    const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {
      taas_host: { now_millis: Date.now },
    });
    const vm = instance.exports;
    const input = new TextEncoder().encode(source);
    const decoder = new TextDecoder();
    const times = [];
    let output;
    for (let i=0; i<10+31; i++) {
      const offset=vm.taas_input(input.length);
      new Uint8Array(vm.memory.buffer, offset >>> 0, input.length).set(input);
      const start = performance.now();
      vm.taas_dispatch(1);
      const elapsed = performance.now()-start;
      output = JSON.parse(decoder.decode(new Uint8Array(vm.memory.buffer,
        vm.taas_output() >>> 0, vm.taas_output_len())));
      if (!output.ok) throw new Error(output.error);
      if (i>=10) times.push(elapsed);
    }
    const sorted=times.slice().sort((a,b)=>a-b);
    return { median_ms: sorted[15], p95_ms: sorted[Math.ceil(.95*sorted.length)-1], samples: times, lines:output.output };
  }, { source });
  assert.deepEqual(timings.lines, messages);
  assert.deepEqual(errors, []);
  assert.deepEqual(denied, []);
  const evidence = {
    ...report,
    engine: 'Wasm release, Chrome: compile + run + Rust JSON; excludes HTTP, VM download/instantiation and JS processing',
    timings,
  };
  console.log(JSON.stringify(evidence, null, 2));
} finally {
  await browser?.close();
  server.kill();
}
