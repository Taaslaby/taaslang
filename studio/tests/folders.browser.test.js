import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, resolve, sep } from 'node:path';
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
  async function fresh() {
    const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
    page.setDefaultTimeout(10_000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('http*/**', route => {
      if (new URL(route.request().url()).origin === url) return route.continue();
      errors.push(route.request().url());
      return route.abort();
    });
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('170'));
    return page;
  }
  return { fresh, errors };
}

test('Folders + Looks + My Blocks + Pen + Ask&Wait work end-to-end in real Chrome + WASM', { timeout: 60_000 }, async t => {
  const { fresh, errors } = await staticStudio(t);
  const page = await fresh();

  // Switch to Russian for readable assertions
  await page.locator('#btn-lang').click();
  await page.waitForFunction(() => document.documentElement.lang === 'ru');
  await page.locator('#folder-bar').waitFor();

  // 1. Verify «Внешность» category exists in the toolbox
  const looksTab = page.locator('#blockly-div .blocklyToolboxCategory:has(.taas-icon-looks)');
  await looksTab.waitFor();
  await looksTab.click();
  await page.locator('.blocklyToolboxFlyout .taas_sprite_ghost').waitFor();
  await page.keyboard.press('Escape');

  // 2. Verify dynamic «Мои блоки» (+ Создать блок with 2 parameters)
  const fnTab = page.locator('#blockly-div .blocklyToolboxCategory:has(.taas-icon-functions)');
  await fnTab.click();
  await page.locator('.blocklyToolboxFlyout .blocklyFlyoutButton').first().click();
  await page.locator('.ui-popup input[type="text"]').first().fill('прыжок');
  await page.locator('.ui-popup .ui-popup-stack input[type="text"]').fill('высота, звук');
  await page.locator('.ui-popup [data-popup-action="accept"]').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('үлэ прыжок(высота, звук)'));
  await page.locator('.blocklyToolboxFlyout').getByText('прыжок', { exact: false }).first().waitFor();
  await page.keyboard.press('Escape');

  // 3. Script folders: create folder, verify canvas isolation, auto-assign, scene tree, Undo and .taasbundle save/reload
  const beforeCount = await page.evaluate(() => Blockly.getMainWorkspace().getTopBlocks(false).length);
  assert.ok(beforeCount >= 2);

  await page.locator('#btn-add-folder').click();
  await page.locator('.ui-popup input[type="text"]').fill('Игрок');
  await page.locator('.ui-popup [data-popup-action="accept"]').click();
  await page.locator('#folder-bar [role="tab"]', { hasText: 'Игрок' }).waitFor();

  // Inside active folder "Игрок", all existing unfiled scripts are isolated (hidden on canvas)
  const hiddenWhileEmpty = await page.evaluate(() =>
    Blockly.getMainWorkspace().getTopBlocks(false).filter(b => b.getSvgRoot().classList.contains('taas-folder-hidden')).length,
  );
  assert.equal(hiddenWhileEmpty, beforeCount);

  // Create a brand new top block while in "Игрок" -> auto-assigned to "Игрок" and visible!
  const newBlockId = await page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    const b = ws.newBlock('taas_print');
    b.initSvg();
    b.render();
    b.moveBy(60, 60);
    return b.id;
  });
  await page.waitForFunction(() =>
    document.querySelector('#folder-bar [data-folder="f1"] .folder-count')?.textContent === '1',
  );
  const newVisible = await page.evaluate(id =>
    !Blockly.getMainWorkspace().getBlockById(id).getSvgRoot().classList.contains('taas-folder-hidden'),
    newBlockId,
  );
  assert.equal(newVisible, true);

  // Folders section appears in right-hand Scene Tree; clicking "Все" shows everything again
  await page.locator('#scene-tree .tree-folders').waitFor();
  await page.locator('#folder-bar [data-folder="all"]').click();
  const hiddenInAll = await page.evaluate(() =>
    Blockly.getMainWorkspace().getTopBlocks(false).filter(b => b.getSvgRoot().classList.contains('taas-folder-hidden')).length,
  );
  assert.equal(hiddenInAll, 0);

  // Keyboard ArrowRight navigates tabs & switches active folder
  await page.locator('#folder-bar [data-folder="all"]').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal(await page.locator('#folder-bar [data-folder="f1"]').getAttribute('aria-selected'), 'true');
  await page.locator('#folder-bar [data-folder="all"]').click();

  // Rename folder via edit button, then Undo restores original name
  await page.locator('#folder-bar [data-folder-edit="f1"]').click();
  await page.locator('.ui-popup input[type="text"]').fill('Герой');
  await page.locator('.ui-popup [data-popup-action="accept"]').click();
  await page.locator('#folder-bar [data-folder="f1"]', { hasText: 'Герой' }).waitFor();
  await page.evaluate(() => Blockly.getMainWorkspace().undo(false));
  await page.locator('#folder-bar [data-folder="f1"]', { hasText: 'Игрок' }).waitFor();

  // Save .taasbundle and reload in a clean page to verify full folder persistence
  const dlPromise = page.waitForEvent('download');
  await page.locator('#btn-file').click();
  await page.locator('#btn-save-project').click();
  const savedBuf = await readFile(await (await dlPromise).path());
  const saved = JSON.parse(savedBuf.toString('utf8'));
  assert.equal(saved.workspace.folders?.items?.[0]?.name, 'Игрок');
  assert.equal(saved.workspace.folders?.map?.[newBlockId], 'f1');

  const reloaded = await fresh();
  await reloaded.locator('#project-file').setInputFiles({
    name: 'folders.taasbundle',
    mimeType: 'application/json',
    buffer: savedBuf,
  });
  await reloaded.locator('#folder-bar [data-folder="f1"]', { hasText: 'Игрок' }).waitFor();
  assert.equal(await reloaded.locator('#folder-bar [data-folder="f1"] .folder-count').textContent(), '1');
  await reloaded.close();

  // 4. Pen module (modules/бөрүө) + Ask & Wait in real WASM execution!
  await page.locator('#library-menu > summary').click();
  await page.locator('[data-library="pen"]').click();
  await page.locator('#blockly-div .blocklyToolboxCategory:has(.taas-icon-lib-pen)').waitFor();
  await page.keyboard.press('Escape');

  await page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    Blockly.serialization.workspaces.load({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: 'taas_on_start', id: 'run_start', x: 24, y: 24,
            inputs: {
              BODY: {
                block: {
                  type: 'taas_game_sprite', id: 'sp1', fields: { INDEX: '1', ASSET: 'fox' },
                  inputs: {
                    X: { shadow: { type: 'taas_number', fields: { NUM: 80 } } },
                    Y: { shadow: { type: 'taas_number', fields: { NUM: 150 } } },
                  },
                },
              },
            },
          },
          {
            type: 'taas_sprite_start', id: 'sp1_start', x: 320, y: 24,
            fields: { OWNER: '1' },
            inputs: {
              BODY: {
                block: {
                  type: 'taas_pen_down', id: 'pen1',
                  next: {
                    block: {
                      type: 'taas_game_step', id: 'st1',
                      inputs: { STEPS: { shadow: { type: 'taas_number', fields: { NUM: 80 } } } },
                      next: {
                        block: {
                          type: 'taas_game_ask', id: 'ask1',
                          inputs: { QUESTION: { shadow: { type: 'taas_text', fields: { TEXT: 'Твоё имя?' } } } },
                          next: {
                            block: {
                              type: 'taas_game_say', id: 'say1',
                              inputs: { TEXT: { block: { type: 'taas_game_answer', id: 'ans1' } } },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
    }, ws);
  });
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('о.ыйыт("Твоё имя?")'));
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('бөрүө.түһэр()'));
  await page.locator('#btn-run').click();
  await page.locator('#stage-ask:not([hidden])').waitFor();
  assert.equal(await page.locator('#stage-ask-prompt').textContent(), 'Твоё имя?');
  await page.locator('#stage-ask-input').fill('Айтал');
  await page.locator('#stage-ask-send').click();
  await page.locator('#stage-ask[hidden]').waitFor({ state: 'attached' });
  await page.waitForFunction(() => window.taasStage?.()?.text === 'Айтал');
  assert.ok((await page.evaluate(() => window.taasStage?.()?.pen?.length ?? 0)) >= 1, 'pen stroke was recorded on stage');
  await page.locator('#btn-stop').click();
  assert.deepEqual(await page.locator('#output-view .output-err').allTextContents(), []);

  // Clicking «Модули → Бөрүө → Пример» opens a sprite-owned example that draws a 5-stroke star with zero errors.
  await page.locator('#library-menu > summary').click();
  await page.locator('[data-library-example="pen"]').click();
  await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('бөрүө.сулус(90)'));
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => (window.taasStage?.()?.pen?.length ?? 0) === 5);
  assert.deepEqual(await page.locator('#output-view .output-err').allTextContents(), []);
  assert.deepEqual(errors, []);
});
