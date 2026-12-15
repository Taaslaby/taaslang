import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const file = path => fileURLToPath(new URL(path, import.meta.url));

test('Blockly: SOV compare and grouped NOT survive generation, WASM parsing and execution',
    { timeout: 30000 }, async t => {
  const net = createServer().listen(0, '127.0.0.1');
  await once(net, 'listening');
  const port = net.address().port;
  await new Promise(resolve => net.close(resolve));
  const child = spawn(process.execPath, [file('../scripts/serve-wasm.js'), String(port)], { windowsHide: true });
  t.after(() => child.kill());
  await Promise.race([
    once(child.stdout, 'data'),
    once(child, 'exit').then(() => { throw new Error('Static Studio did not start'); }),
  ]);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ serviceWorkers: 'block' });
  page.setDefaultTimeout(7500);
  const origin = 'http://127.0.0.1:' + port;
  const rejected = [], errors = [];
  await page.route('http*/**', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue();
    rejected.push(url.href);
    return route.abort();
  });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(origin);
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));

  await page.evaluate(() => {
    const into = block => ({ block });
    const number = NUM => into({ type: 'taas_number', fields: { NUM } });
    const bool = VAL => into({ type: 'taas_bool', fields: { VAL } });
    const not = X => into({ type: 'taas_not', inputs: { X } });
    const plus = (A, B) => into({ type: 'taas_arith', fields: { OP: '+' }, inputs: { A, B } });
    const compare = (A, B) => into({ type: 'taas_sov_compare', fields: { OP: 'lt' }, inputs: { A, B } });
    const print = VAL => ({ type: 'taas_print', inputs: { VAL } });
    const nested = plus(number(1), plus(number(2), plus(number(3), number(4))));
    const start = [
      print(compare(number(2), plus(number(1), number(2)))),
      print(compare(number(8), nested)),
      print(not(not(bool('сыыһа')))),
      { type: 'taas_if_not', inputs: { COND: not(bool('сөп')), THEN: into(print(number(23))) } },
      { type: 'taas_if_not', inputs: { COND: not(bool('сыыһа')), THEN: into(print(number(99))) } },
    ].reduceRight((next, b) => ({ ...b, ...(next && { next: into(next) }) }), undefined);
    Blockly.serialization.workspaces.load({
      blocks: { languageVersion: 0, blocks: [{ ...start, x: 24, y: 24 }] },
    }, Blockly.getMainWorkspace());
  });
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('2 (1 + 2)-тан кыра'));
  const code = await page.locator('#code-view').textContent();
  assert.match(code, /суруй\(2 \(1 \+ 2\)-тан кыра\)/u);
  assert.match(code, /өскөтүн \(сөп буолбатах\) буолбатаҕына/u);
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => document.querySelectorAll('#output-view .output-line').length === 4);
  assert.deepEqual(await page.locator('#output-view .output-line').allTextContents(), ['сөп', 'сөп', 'сыыһа', '23']);
  assert.deepEqual(await page.locator('#output-view .output-err').allTextContents(), []);
  assert.deepEqual(rejected, []);
  assert.deepEqual(errors, []);
});
