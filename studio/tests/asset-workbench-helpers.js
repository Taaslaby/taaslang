import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { chooseExample } from './menu-helpers.js';

const file = { name: 'Фонарь.png', mimeType: 'image/png',
  buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAIAAAB7QOjdAAAAD0lEQVR4nGPo5N6S/uEeAAo3A35TG3N4AAAAAElFTkSuQmCC', 'base64') };
const readScene = page => page.evaluate(() => Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()).scene);
const nodeCount = (page, count) => page.waitForFunction(count =>
  (Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()).scene?.nodes?.length ?? 0) === count, count);
const button = (page, id) => page.locator('#' + id);
const menu = page => page.locator('#asset-object-menu > summary');
const shelf = page => page.locator('#sidebar-assets');
const physics = page => button(page, 'sprite-physics');
const error = page => page.locator('#output-view .output-err');
const objectList = page => page.locator('#asset-shelf-list li');

async function drop(page, picture) {
  return page.locator('#stage-canvas').evaluate((canvas, { name, bytes }) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File([Uint8Array.from(bytes)], name, { type: 'image/png' }));
    const r = canvas.getBoundingClientRect();
    const flags = { bubbles: true, cancelable: true, clientX: r.left + r.width / 4,
      clientY: r.top + r.height / 3, dataTransfer };
    const over = !canvas.dispatchEvent(new DragEvent('dragover', flags));
    const present = canvas.hasAttribute('data-asset-drop');
    const dropped = !canvas.dispatchEvent(new DragEvent('drop', flags));
    return { over, present, dropped, cleared: !canvas.hasAttribute('data-asset-drop') };
  }, { name: picture.name, bytes: [...picture.buffer] });
}

async function save(page) {
  const downloading = page.waitForEvent('download');
  await button(page, 'btn-file').click();
  await button(page, 'btn-save-project').click();
  return readFile(await (await downloading).path());
}

export async function verifyAssetWorkbench(browser, url) {
  const errors = [];
  const fresh = async viewport => {
    const page = await browser.newPage({ viewport, serviceWorkers: 'block' });
    page.setDefaultTimeout(7500);
    page.on('pageerror', e => errors.push(e.message));
    await page.goto(url);
    await page.waitForFunction(() => document.getElementById('code-view').textContent.includes('түргэн = 170'));
    return page;
  };
  const page = await fresh({ width: 1440, height: 940 });
  await button(page, 'btn-lang').click();
  await chooseExample(page, 'empty');
  await nodeCount(page, 0);
  await menu(page).click();
  await button(page, 'asset-object-draw').click();
  const dialog = page.locator('.ui-popup');
  await dialog.waitFor();
  await page.locator('[data-popup-action="accept"]').click();
  assert.match(await page.locator('.ui-popup-error').textContent(), /Нарисуй/);
  const name = dialog.locator('input[type="text"]');
  await name.fill('Яблоко');
  const grid = button(page, 'pixel-canvas');
  assert.equal(await grid.evaluate(el => el.width * el.height), 1024);
  await page.locator('[data-pixel-tool="fill"]').click();
  await grid.focus();
  await page.keyboard.press('Space');
  await page.locator('[data-pixel-tool="eraser"]').click();
  await grid.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Space');
  const alpha = await grid.evaluate(el => [...el.getContext('2d').getImageData(15, 15, 2, 1).data].filter((_, i) => i % 4 === 3));
  assert.deepEqual(alpha, [255, 0]);
  if (process.env.TAAS_ASSET_SHOTS) {
    await page.screenshot({path: process.env.TAAS_ASSET_SHOTS + '/pixel-editor.png'});
  }
  await page.locator('[data-popup-action="accept"]').click();
  await nodeCount(page, 1);
  await dialog.waitFor({ state: 'hidden' });
  assert.match(await button(page, 'script-scope').textContent(), /Яблоко/);
  assert.equal(await physics(page).getAttribute('aria-pressed'), 'false');
  assert.match(await physics(page).textContent(), /выкл\./);
  assert.equal(await physics(page).evaluate(el => el === document.activeElement), true);
  let [original] = (await readScene(page)).nodes;
  assert.equal(original.name, 'Яблоко');
  assert.deepEqual([original.x, original.y], [210, 150]);

  await shelf(page).click();
  await objectList(page).waitFor();
  assert.equal(await shelf(page).getAttribute('aria-selected'), 'true');
  assert.ok(await page.locator('#panel-scene').isHidden());
  assert.match(await objectList(page).textContent(), /Используется в: Яблоко/);
  const reuse = objectList(page).locator('[data-asset-spawn]');
  await reuse.click();
  await nodeCount(page, 2);
  assert.ok(await page.locator('#panel-assets').isHidden());
  assert.equal(await button(page, 'sidebar-objects').getAttribute('aria-selected'), 'true');
  await page.keyboard.press('Control+z');
  await nodeCount(page, 1);
  assert.equal(await objectList(page).count(), 1);
  await page.keyboard.press('Control+y');
  await nodeCount(page, 2);
  let duplicate = (await readScene(page)).nodes[1];
  assert.equal(duplicate.name, 'Яблоко 2');
  assert.equal(duplicate.costume, original.costume);
  assert.notEqual(duplicate.x, original.x);

  // The keyboard undo/redo may restore different UI focus; choose node 2 in tree.
  await page.locator('#scene-tree [data-tree-owner="2"]').first().click();
  assert.equal(await physics(page).getAttribute('aria-pressed'), 'false');
  await physics(page).click();
  await page.waitForFunction(() => Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()).scene.nodes[1].body.gravity === 900);

  const saved = await save(page);
  const parsed = JSON.parse(saved);
  assert.equal(parsed.manifest.assets.length, 1);
  assert.equal(parsed.manifest.assets[0].name, 'Яблоко');
  if (process.env.TAAS_ASSET_SHOTS) {
    await page.screenshot({path: process.env.TAAS_ASSET_SHOTS + '/asset-shelf.png'});
  }
  await button(page, 'asset-object-file').setInputFiles(file);
  await nodeCount(page, 3);
  assert.equal((await readScene(page)).nodes[2].name, 'Фонарь');
  const previous = await readScene(page);
  await button(page, 'asset-object-file').setInputFiles({ ...file, buffer: Buffer.from('not PNG') });
  await error(page).nth(0).waitFor();
  assert.deepEqual(await readScene(page), previous);
  assert.equal(await objectList(page).count(), 2);

  const events = await drop(page, file);
  assert.deepEqual(events, { over: true, present: true, dropped: true, cleared: true });
  await nodeCount(page, 4);
  let dropped = (await readScene(page)).nodes[3];
  assert.deepEqual([dropped.x, dropped.y], [105, 100]);
  assert.equal(dropped.costume, previous.nodes[2].costume);
  assert.equal(await objectList(page).count(), 2);
  await page.close();

  const reopened = await fresh({ width: 390, height: 844 });
  await button(reopened, 'project-file').setInputFiles({ name: 'Яблоки.taasbundle',
    mimeType: 'application/json', buffer: saved });
  await nodeCount(reopened, 2);
  [original, duplicate] = (await readScene(reopened)).nodes;
  assert.equal(original.body?.gravity ?? 0, 0);
  assert.equal(duplicate.body.gravity, 900);
  await button(reopened, 'btn-run').click();
  await reopened.waitForFunction(({ origin, other }) => {
    const objs = taasStage().objects;
    return objs.find(o => o.id === origin.id)?.y === origin.y &&
      objs.find(o => o.id === other.id)?.y > other.y + 35;
  }, { origin: original, other: duplicate });
  await button(reopened, 'btn-stop').click();
  await menu(reopened).click();
  await button(reopened, 'asset-object-draw').click();
  await button(reopened, 'pixel-canvas').waitFor();
  assert.ok((await button(reopened, 'pixel-canvas').boundingBox()).width <= 256);
  if (process.env.TAAS_ASSET_SHOTS) {
    await reopened.screenshot({path: process.env.TAAS_ASSET_SHOTS + '/pixel-editor-390.png'});
  }
  await reopened.keyboard.press('Escape');
  await button(reopened, 'pixel-canvas').waitFor({ state: 'detached' });
  await nodeCount(reopened, 2);
  await reopened.close();
  assert.deepEqual(errors, []);
}
