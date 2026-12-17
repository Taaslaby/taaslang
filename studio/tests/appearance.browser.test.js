import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import test from 'node:test';
import { chromium } from 'playwright';

const studio = new URL('../', import.meta.url);
const dist = new URL('dist/', studio);
const mime = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript',
  '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png' };

async function harness(t) {
  const sources = process.env.TAAS_APPEARANCE_SOURCE === '1';
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const name = url.pathname === '/' ? '/index.html' : url.pathname;
    const ext = name.slice(name.lastIndexOf('.'));
    const root = sources && !name.startsWith('/wasm/') ? studio : dist;
    try {
      if (!/^[\w.\/-]+$/.test(name) || name.includes('..')) throw new Error('Unsupported path');
      let body = await readFile(new URL('.' + name, root));
      if (sources && name === '/index.html') {
        body = body.toString().replace('<html lang="sah">', '<html lang="sah" data-runtime="wasm">');
      }
      res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
      res.end(body);
    } catch { res.writeHead(404).end(); }
  }).listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  const denied = [], errors = [];
  await context.route('http*/**', route => {
    const url = new URL(route.request().url());
    if (url.origin === origin && !url.pathname.startsWith('/api/')) return route.continue();
    denied.push(url.href);
    return route.abort();
  });
  const page = await context.newPage();
  page.on('pageerror', err => errors.push(err.message));
  return { page, origin, denied, errors };
}

test('Studio dark and light: real workspace, controls, draft, small viewports and UI kit', { timeout: 35000 }, async t => {
  const { page, origin, denied, errors } = await harness(t);
  await page.goto(origin);
  const control = page.locator('#studio-appearance');
  const scheme = () => page.locator('html').getAttribute('data-appearance');
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  const ready = () => page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  await page.locator('#btn-lang').click();
  assert.equal(await control.getAttribute('aria-label'), 'Тема оформления');
  assert.equal(await control.locator('[value="dark"]').textContent(), 'Тёмная');
  assert.equal(await scheme(), 'light');

  const workspace = async () => page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    return { blocks: Blockly.serialization.workspaces.save(ws), theme: ws.getTheme().name };
  });
  const fix = await page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    const number = ws.getAllBlocks(false).find(b => b.type === 'taas_number' && b.getFieldValue('NUM') === 170);
    number.setFieldValue(197, 'NUM');
    return number.id;
  });
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('197'));
  const before = await workspace();
  const scene = () => page.locator('#stage-canvas').evaluate(canvas => canvas.toDataURL());
  const bitmap = await scene();
  if (process.env.TAAS_APPEARANCE_LIGHT) {
    await page.locator('#blockly-div .blocklyToolbox').getByRole('treeitem').first().click();
    await page.locator('#blockly-div .blocklyToolboxFlyout .blocklyFlyoutLabel').first().waitFor();
    await page.screenshot({ path: process.env.TAAS_APPEARANCE_LIGHT, animations: 'disabled' });
    await page.keyboard.press('Escape');
  }

  await control.selectOption('dark');
  assert.equal(await scheme(), 'dark');
  const dark = await workspace();
  assert.deepEqual(dark.blocks, before.blocks);
  assert.notEqual(dark.theme, before.theme);
  assert.equal(await scene(), bitmap);
  assert.equal(await page.locator('#blockly-div .blocklyMainBackground').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(16, 16, 20)');
  assert.equal(await page.locator('#blockly-div pattern[id^="blocklyGridPattern"] line').first()
    .evaluate(el => getComputedStyle(el).stroke), 'rgb(36, 36, 46)');
  assert.equal(await page.locator('html').evaluate(el => getComputedStyle(el).colorScheme), 'dark');
  await page.waitForFunction(() => getComputedStyle(document.getElementById('btn-file')).backgroundColor === 'rgb(20, 20, 25)');
  const firstItem = page.locator('#blockly-div .blocklyToolbox').getByRole('treeitem').first();
  const toolbar = page.locator('#blockly-div .blocklyToolboxFlyout');
  const label = toolbar.locator('.blocklyFlyoutLabel text').first();
  const palette = async () => {
    await firstItem.click();
    await label.waitFor();
    assert.equal(await firstItem.getAttribute('aria-selected'), 'true');
    assert.equal(await label.evaluate(el => getComputedStyle(el).fill), 'rgb(239, 235, 225)');
  };
  await palette();
  if (process.env.TAAS_APPEARANCE_DARK) await page.screenshot({ path: process.env.TAAS_APPEARANCE_DARK, animations: 'disabled' });
  await page.keyboard.press('Escape');
  await page.evaluate(() => Blockly.getMainWorkspace().undo(false));
  await page.waitForFunction(id => Blockly.getMainWorkspace().getBlockById(id).getFieldValue('NUM') === 170, fix);
  assert.equal(await scheme(), 'dark');

  await page.reload({ waitUntil: 'domcontentloaded' });
  assert.equal(await scheme(), 'dark');
  assert.equal(await control.inputValue(), 'dark');
  await page.waitForFunction(() => !!document.querySelector('#code-view .hl-keyword'));
  assert.equal((await workspace()).theme, dark.theme);
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => document.getElementById('status-dot').classList.contains('is-running'));
  await control.selectOption('light');
  assert.ok(await page.locator('#btn-stop').isEnabled());
  assert.equal(await scheme(), 'light');
  await control.selectOption('dark');
  assert.ok(await page.locator('#btn-stop').isEnabled());
  await page.locator('#btn-stop').click();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    assert.ok(await control.isVisible());
    const rect = await control.boundingBox();
    assert.ok(rect.x >= 0 && rect.x + rect.width <= width);
    assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
    await control.selectOption('light');
    assert.equal(await scheme(), 'light');
    await control.selectOption('dark');
    assert.equal(await scheme(), 'dark');
  }
  await page.goto(origin + '/ui-kit.html');
  assert.equal(await scheme(), 'dark');
  assert.equal(await control.inputValue(), 'dark');
  await page.locator('#show').click();
  await page.getByRole('dialog').waitFor();
  assert.equal(await page.locator('.ui-popup').evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(25, 25, 32)');
  await page.keyboard.press('Escape');
  await control.selectOption('light');
  await page.goto(origin);
  assert.equal(await scheme(), 'light');
  await ready();
  assert.deepEqual(errors, []);
  assert.deepEqual(denied, []);
});
