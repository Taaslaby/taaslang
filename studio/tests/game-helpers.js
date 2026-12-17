import assert from 'node:assert/strict';
import { chooseExample } from './menu-helpers.js';

// Real keys in Chrome. Positions come from the stage's presented render
// model (window.taasStage): what is drawn, not VM state, Worker or /api.
export async function installPlayerSampler(page, id = 1) {
  await page.evaluate(id => {
    window.testPlayerPosition = () => {
      const { objects, camera } = taasStage();
      const o = objects.find(item => item.id === id);
      if (!o) throw new Error('На сцене нет объекта №' + id);
      // Screen pixels of the fixed 420 × 300 view, plus world coordinates.
      const scale = Math.min(420 / camera.width, 300 / camera.height);
      return {
        x: (o.x - camera.x) * scale + (420 - camera.width * scale) / 2,
        y: (o.y - camera.y) * scale + (300 - camera.height * scale) / 2,
        world: { x: o.x, y: o.y },
      };
    };
  }, id);
  return () => page.evaluate(() => window.testPlayerPosition());
}

export const coinsLeft = page => page.evaluate(() =>
  taasStage().objects.filter(o => o.tags?.includes('монета')).length);

export async function checkGravity(page) {
  const player = await installPlayerSampler(page);
  await chooseExample(page, 'jump');
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.ыстан(640)'));
  assert.equal(await coinsLeft(page), 3);

  const waitForFloor = () => page.waitForFunction(() => window.testPlayerPosition().world.y >= 283);
  await page.locator('#btn-run').click();
  await waitForFloor();
  for (const [i, x] of [50, 210, 365].entries()) {
    if (i > 0) {
      await page.keyboard.down('ArrowRight');
      try {
        await page.waitForFunction(x => window.testPlayerPosition().world.x >= x - 8, x);
      } finally {
        await page.keyboard.up('ArrowRight');
      }
    }
    await page.keyboard.down('ArrowUp');
    try {
      await page.waitForFunction(() => window.testPlayerPosition().world.y < 200);
    } finally {
      await page.keyboard.up('ArrowUp');
    }
    await page.waitForFunction(n => taasStage().objects.filter(o => o.tags?.includes('монета')).length === n, 2 - i);
    await waitForFloor();
  }
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.физика(1, 900)'));
  await page.locator('#btn-stop').click();

  // A real field edit disables gravity. Moving right proves the simulation
  // has advanced without relying on a timeout or inspecting the VM.
  await page.locator('#sprite-physics').click();
  await page.waitForFunction(() => !document.querySelector('#code-view').textContent.includes('о.физика(1,'));
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForFunction(() => window.testPlayerPosition().world.x > 95);
    assert.ok(Math.abs((await player()).world.y - 150) < 2);
  } finally {
    await page.keyboard.up('ArrowRight');
  }
  await page.locator('#btn-stop').click();
}

export async function checkWorldAndProject(page, { screenshot, bundlePath } = {}) {
  const snapshot = () => page.evaluate(() =>
    Blockly.serialization.workspaces.save(Blockly.getMainWorkspace()));
  const code = () => page.locator('#code-view').textContent();
  const open = async (buffer, discard = false) => {
    await page.locator('#project-file').setInputFiles({
      name: 'урок.taasbundle', mimeType: 'application/json', buffer,
    });
    if (discard) await page.locator('[data-popup-action="accept"]').click();
    await page.waitForSelector('#btn-open-project:enabled', { state: 'attached' });
  };
  const download = async selector => {
    const pending = page.waitForEvent('download');
    await page.locator(selector).click();
    return pending;
  };
  const camera = () => page.evaluate(() => { const c = taasStage().camera; return [c.x, c.y]; });

  assert.equal(await page.locator('#world-info').isVisible(), false);
  // Jump was edited while the earlier Coins draft remains protected.
  await chooseExample(page, 'world');
  await page.locator('[data-popup-action="accept"]').click();
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.эйгэ('));
  assert.equal(await coinsLeft(page), 4);
  assert.equal(await page.locator('#camera-position').textContent(), '0, 90');
  // Minimap pans the editor camera across the world without running the game.
  const mapBox = await page.locator('#world-map').boundingBox();
  await page.mouse.click(mapBox.x + mapBox.width * 0.85, mapBox.y + mapBox.height * 0.5);
  assert.ok((await camera())[0] > 500, 'клик по мини-карте сдвигает камеру редактора');
  await page.mouse.click(mapBox.x + 4, mapBox.y + mapBox.height * 0.5);
  assert.equal((await camera())[0], 0);
  // Change a coin position and the layout: opening the preset instead of the
  // saved project would produce different code, IDs and coordinates.
  await page.locator('[data-sprite-id="5"]').click();
  assert.ok((await camera())[0] >= 750, 'выбор дальнего объекта переводит на него камеру редактора');
  await page.locator('#sprite-x').fill('1185');
  await page.locator('#sprite-x').press('Enter');
  await page.evaluate(() => Blockly.getMainWorkspace().getTopBlocks(true)[0].moveBy(48, 0));
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.спрайт(5, "coin", 1185, 240)'));
  const before = await snapshot();
  const expected = await code();
  const player = await installPlayerSampler(page);
  async function route(first) {
    await page.locator('#btn-run').click();
    await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
    assert.equal(await coinsLeft(page), 4);
    await page.keyboard.down('ArrowRight');
    try {
      await page.waitForFunction(() => window.testPlayerPosition().world.x >= 560);
      const [cx] = await camera();
      const { world } = await player();
      assert.ok(cx > 0 && Math.abs(world.x - cx - 210) <= 1);
      assert.ok(Math.abs((await player()).x - 210) < 2, 'камера удерживает лису в центре кадра');
      if (first && screenshot) {
        await page.keyboard.up('ArrowRight');
        await page.screenshot({ path: screenshot });
        await page.keyboard.down('ArrowRight');
      }
      await page.waitForFunction(() => window.testPlayerPosition().world.x >= 1264);
    } finally {
      await page.keyboard.up('ArrowRight');
    }
    assert.deepEqual(await camera(), [860, 90]);
    assert.equal(await coinsLeft(page), 0);
    await page.keyboard.down('ArrowDown');
    try {
      await page.waitForFunction(() => window.testPlayerPosition().world.y >= 464);
    } finally {
      await page.keyboard.up('ArrowDown');
    }
    assert.deepEqual(await camera(), [860, 180]);
    await page.locator('#btn-stop').click();
  }
  await route(true);
  await page.locator('#btn-file').click();
  const project = await download('#btn-save-project');
  assert.match(project.suggestedFilename(), /\.taasbundle$/);
  if (bundlePath) await project.saveAs(bundlePath);
  const bytes = await readFile(await project.path());
  const file = JSON.parse(bytes.toString('utf8'));
  assert.equal(file.manifest.version, 1);
  assert.equal(file.manifest.sourceOfTruth, 'blockly');
  assert.deepEqual(file.workspace, before);
  await chooseExample(page, 'empty');
  // A requested download is not proof of a disk write. The local slot is
  // still occupied by Coins, so moving away from this edit needs consent.
  await page.locator('[data-popup-action="accept"]').click();
  assert.equal(await page.evaluate(() => Blockly.getMainWorkspace().getAllBlocks(false).length), 0);
  // Clearing an already empty sheet is no edit. Make a real change before
  // checking that a protected draft still requires permission to switch.
  await page.locator('#first-sprite').click();
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.спрайт(1, "fox"'));
  await open(bytes, true);
  await page.waitForFunction(expected => document.querySelector('#code-view').textContent === expected, expected);
  assert.deepEqual(await snapshot(), before);
  assert.ok(await page.locator('#btn-stop').isDisabled(), 'открытие не запускает программу');
  assert.equal(await coinsLeft(page), 4);
  await page.locator('#btn-file').click();
  const exported = await download('#btn-download');
  assert.equal(await readFile(await exported.path(), 'utf8'), expected);
  const invalid = structuredClone(file);
  invalid.workspace.blocks.blocks[0].inputs.BODY.block.type = 'not_a_taas_block';
  const corrupt = [
    Buffer.from('{'),
    Buffer.from(JSON.stringify({ ...file, manifest: { ...file.manifest, version: 2 } })),
    Buffer.from(JSON.stringify(invalid)),
  ];
  for (const [i, bad] of corrupt.entries()) {
    await open(bad);
    await page.locator('#output-view .output-err').nth(i).waitFor();
    assert.deepEqual(await snapshot(), before, 'отказ не трогает проект');
    assert.equal(await code(), expected);
  }
  await route(false);
}

import { readFile } from 'node:fs/promises';
