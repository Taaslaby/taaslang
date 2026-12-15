// Не трогаем работающую студию: поднимаем свой CLI на свободном порту.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chooseExample, verifyMenus } from './menu-helpers.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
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
import { verifyMedia } from './media-helpers.js';
import { verifyMediaInsertion } from './media-insert-helpers.js';
import { verifyDebug } from './debug-helpers.js';
import { verifyDebugSound } from './debug-sound-helpers.js';
import { verifyTextTools } from './text-tools-helpers.js';
import { verifyPixelEditor } from './pixel-editor-helpers.js';
import { verifyAssets } from './assets-helpers.js';
import { verifyStory } from './story-helpers.js';
import { verifyDiagnostics } from './diagnostics-helpers.js';
import { checkGravity, checkWorldAndProject } from './game-helpers.js';

const root = new URL('../../', import.meta.url);
const cli = process.platform === 'win32' ? 'taas.exe' : 'taas';
const binary = process.env.TAAS_BIN || fileURLToPath(new URL('target/debug/' + cli, root));

async function startStudio(t) {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  socket.close();
  await once(socket, 'close');
  const server = spawn(binary, ['studio', '--port', String(port)], {
    cwd: root, windowsHide: true, stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(() => server.kill());
  await Promise.race([
    once(server.stdout, 'data'),
    once(server, 'exit').then(() => { throw new Error('taas studio не запустился'); }),
  ]);
  return 'http://127.0.0.1:' + port;
}

test('Studio: подсветка, правка в Blockly, файл, игра и цикл', { timeout: 65000 }, async (t) => {
  const url = await startStudio(t);
  const browser = await chromium.launch({ channel: 'chrome' });
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(7500);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => { if (r.status() >= 400) errors.push(r.url()); });
  const highlights = [];
  page.on('request', r => {
    if (r.url() === url + '/api/highlight') highlights.push(r.postData());
  });
  const waitForCode = text => page.waitForFunction(value => {
    const code = document.querySelector('#code-view');
    return code.querySelector('.hl-keyword') && code.textContent.includes(value);
  }, text);

  await page.goto(url);
  await waitForCode('түргэн = 170');
  assert.equal(highlights.length, 1);
  const speed = page.locator('.blocklyBlockCanvas').getByText('170', { exact: true });
  const box = await speed.first().boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const input = page.locator('input.blocklyHtmlInput');
  await input.fill('240');
  await input.press('Enter');
  await waitForCode('түргэн = 240');

  const download = page.waitForEvent('download');
  await page.locator('#btn-download').click();
  const file = await download;
  assert.equal(await readFile(await file.path(), 'utf8'), await page.locator('#code-view').textContent());
  await page.locator('#btn-run').click();
  await page.waitForSelector('#btn-stop:enabled');
  await page.keyboard.down('ArrowRight');
  await page.waitForFunction(() => taasStage().objects.filter(o => o.tags?.includes('монета')).length === 4);
  await page.keyboard.up('ArrowRight');
  await page.locator('#btn-stop').click();

  const count = highlights.length;
  await page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    for (const b of ws.getBlocksByType('taas_number')) {
      b.setFieldValue(b.getFieldValue('NUM') + 1, 'NUM');
    }
  });
  await waitForCode('түргэн = 241');
  assert.equal(highlights.length, count + 1, 'одна подсветка на серию изменений');

  await checkGravity(page);
  await checkWorldAndProject(page);

  await chooseExample(page, 'sakha_loop');
  await waitForCode('иһигэр 2-ттэн 6 дылы');
  await page.locator('#btn-run').click();
  await page.getByText('Түмүк сумма (3 суох): 17', { exact: true }).waitFor();
  assert.deepEqual(errors, []);
});

test('Studio HTTP: диагностика до запуска, переход к блоку и исправление', { timeout: 35000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  const external = [];
  await page.route('http*/**', route => {
    if (new URL(route.request().url()).origin === url) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await verifyDiagnostics(page, url, true);
  assert.deepEqual(external, []);
});

test('Studio HTTP: Кэпсээн, две ветки, клавиши и переносимый проект', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  const page = await browser.newPage({ viewport: { width: 1440, height: 940 }, serviceWorkers: 'block' });
  const external = [];
  await page.route('http*/**', route => {
    if (new URL(route.request().url()).origin === url) return route.continue();
    external.push(route.request().url());
    return route.abort();
  });
  await verifyStory(page, url, true);
  assert.deepEqual(external, []);
});

test('Studio HTTP: PNG для игры и истории, настоящий Canvas и открытие v2 в чистом профиле', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyAssets(browser, url, true);
});

test('Studio HTTP: пиксельное окно и обновление общих ассетов', { timeout: 60_000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyPixelEditor(browser, url, true);
});

test('Studio HTTP: инструменты кода, вывода, поиска и UI kit', { timeout: 60_000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyTextTools(browser, url, true);
});

test('Studio HTTP: медиа v3: WAV, монтаж PNG, скрипты, Run и повторное открытие', { timeout: 60_000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyMedia(browser, url);
});

test('Studio HTTP: вставка медиа в точный скрипт, Undo и закрытие', { timeout: 60_000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyMediaInsertion(browser, url);
});

test('Studio HTTP: отладчик игры: шаг, прямой владелец, пауза, Stop и запуск', { timeout: 60_000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyDebug(browser, url, true);
  await verifyDebugSound(browser, url);
});

test('Studio HTTP: спрайты, drag, Undo, обе стороны Blockly, PNG и камера в fullscreen', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifySprites(browser, url, true);
});

test('Studio HTTP: события спрайтов, фонарь, Stop, перекрытие и камера', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifySpriteEvents(browser, url, true);
});

test('Studio HTTP: касание, обе ветки и диагностика цели', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyTouch(browser, url, true);
});

test('Studio HTTP: костюмы, порядок, три кадра двери, герой и перенос', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyCostumes(browser, url, true);
});

test('Studio HTTP: сообщение, ключ и дверь, повторный запуск и перенос', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifySignals(browser, url, true);
});

test('Studio HTTP: UI kit, всплывающие панели и защищённый черновик', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyKit(browser, url, true);
});

test('Studio HTTP: меню примеров и правки, горячие клавиши и буфер блоков', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyMenus(browser, url, true);
});

test('Studio HTTP: Файл: имя, два скачивания, разные костюмы и независимое открытие', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyFiles(browser, url, true);
});

test('Studio HTTP: декор и фон без неявного героя и пяти монет', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyDecor(browser, url, true);
});

test('Studio HTTP: две лисы, независимые кадры, проект и контекст', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyActorFrames(browser, url, true);
});

test('Studio HTTP: имена, касание и повторный вход', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyContacts(browser, url, true);
});

test('Studio HTTP: физика объектов, платформа, прыжок и переключение', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyBodies(browser, url, true);
});

test('Studio HTTP: перенос старой игры, мировая иерархия, удаление и Undo без перепривязки', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyScene(browser, url, true);
});

test('Studio HTTP: владелец стопки, группы скриптов и нижняя панель', { timeout: 50000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyWorkbench(browser, url, true);
});

test('Studio HTTP: первый спрайт из пустого проекта, дерево, два костюма, клик, Undo и перенос', { timeout: 65000 }, async t => {
  const url = await startStudio(t);
  const channel = process.env.TAAS_CHROME_CHANNEL ?? 'chrome';
  const browser = await chromium.launch(channel ? { channel } : {});
  t.after(() => browser.close());
  await verifyFirstSprite(browser, url, true);
});
