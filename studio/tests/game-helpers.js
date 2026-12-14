import assert from 'node:assert/strict';
import { chooseExample } from './menu-helpers.js';
import { readFile } from 'node:fs/promises';

// Настоящие стрелки в Chrome, положение героя берём с видимого canvas.
// Замеряем по синей заливке спрайта; не используем состояние VM, Worker или /api.
export async function installPlayerSampler(page) {
  await page.evaluate(() => {
    const canvas = document.querySelector('#stage-canvas');
    const ctx = canvas.getContext('2d');
    window.testPlayerPosition = () => {
      const { width, height } = canvas;
      const { data } = ctx.getImageData(0, 0, width, height);
      let left = width, right = -1, top = height, bottom = -1;
      for (let i = 0; i < data.length; i += 4) {
        if (data[i] !== 59 || data[i + 1] !== 117 || data[i + 2] !== 213) continue;
        const pixel = i / 4;
        const x = pixel % width, y = Math.floor(pixel / width);
        left = Math.min(left, x); right = Math.max(right, x);
        top = Math.min(top, y); bottom = Math.max(bottom, y);
      }
      if (right < 0) throw new Error('На сцене не виден синий герой');
      // Report logical pixels, independent of DPR, CSS size or fullscreen bars.
      const scale = Math.min(width / 420, height / 300);
      return {
        x: ((left + right + 1) / 2 - (width - 420 * scale) / 2) / scale,
        y: ((top + bottom + 1) / 2 - (height - 300 * scale) / 2) / scale,
      };
    };
  });
  return () => page.evaluate(() => window.testPlayerPosition());
}

export async function checkGravity(page) {
  const player = await installPlayerSampler(page);
  await chooseExample(page, 'jump');
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.ыстан(640)'));
  assert.equal(await page.locator('#score-badge').textContent(), '0 / 3');
  const download = page.waitForEvent('download');
  await page.locator('#btn-download').click();
  const file = await download;
  const source = await readFile(new URL('../../examples/game/jump.taas', import.meta.url), 'utf8');
  assert.equal(await readFile(await file.path(), 'utf8'), source.replaceAll('\r\n', '\n'));

  const waitForFloor = () => page.waitForFunction(() => window.testPlayerPosition().y >= 286);
  await page.locator('#btn-run').click();
  await waitForFloor();
  for (const [i, x] of [50, 210, 365].entries()) {
    if (i > 0) {
      await page.keyboard.down('ArrowRight');
      try {
        await page.waitForFunction(x => window.testPlayerPosition().x >= x - 8, x);
      } finally {
        await page.keyboard.up('ArrowRight');
      }
    }
    await page.keyboard.down('ArrowUp');
    try {
      await page.waitForFunction(() => window.testPlayerPosition().y < 200);
    } finally {
      await page.keyboard.up('ArrowUp');
    }
    await page.waitForFunction(n => document.querySelector('#score-badge').textContent === n + ' / 3', i + 1);
    await waitForFloor();
  }
  await page.locator('#btn-stop').click();

  // A real field edit disables gravity. Moving right proves the simulation
  // has advanced without relying on a timeout or inspecting the VM.
  await page.locator('.blocklyBlockCanvas').getByText('900', { exact: true }).first().click();
  const input = page.locator('input.blocklyHtmlInput');
  await input.fill('0');
  await input.press('Enter');
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.тардыһыы(0)'));
  await page.locator('#btn-run').click();
  await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas');
  await page.keyboard.down('ArrowRight');
  try {
    await page.waitForFunction(() => window.testPlayerPosition().x > 95);
    assert.ok(Math.abs((await player()).y - 150) < 2);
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

  assert.equal(await page.locator('#world-info').isVisible(), false);
  // Jump was edited while the earlier Coins draft remains protected.
  await chooseExample(page, 'world');
  await page.locator('[data-popup-action="accept"]').click();
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.эйгэ('));
  const source = await readFile(new URL('../../examples/game/world.taas', import.meta.url), 'utf8');
  assert.equal(await code(), source.replaceAll('\r\n', '\n'));
  assert.equal(await page.locator('#score-badge').textContent(), '0 / 4');
  assert.equal(await page.locator('#camera-position').textContent(), '0, 90');
  // Change a coin position and the layout: opening the preset instead of the
  // saved project would produce different code, IDs and coordinates.
  await page.locator('.blocklyBlockCanvas').getByText('1170', { exact: true }).first().click();
  const input = page.locator('input.blocklyHtmlInput');
  await input.fill('1185');
  await input.press('Enter');
  await page.evaluate(() => Blockly.getMainWorkspace().getTopBlocks(true)[0].moveBy(48, 0));
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.монета(1185, 240)'));
  const before = await snapshot();
  const expected = await code();
  const player = await installPlayerSampler(page);
  async function route(first) {
    await page.locator('#btn-run').click();
    await page.waitForFunction(() => document.activeElement?.id === 'stage-canvas'
      && document.querySelector('#score-badge').textContent === '0 / 4');
    await page.keyboard.down('ArrowRight');
    try {
      await page.waitForFunction(() => parseInt(document.querySelector('#hero-position').textContent, 10) >= 560);
      const [x, camera] = await page.evaluate(() => ['hero', 'camera'].map(name =>
        parseInt(document.getElementById(name + '-position').textContent, 10)));
      assert.ok(camera > 0 && Math.abs(x - camera - 210) <= 1);
      assert.ok(Math.abs((await player()).x - 210) < 2, 'камера удерживает героя в центре кадра');
      if (first && screenshot) {
        await page.keyboard.up('ArrowRight');
        await page.screenshot({ path: screenshot });
        await page.keyboard.down('ArrowRight');
      }
      await page.waitForFunction(() => document.querySelector('#hero-position').textContent === '1268, 240');
    } finally {
      await page.keyboard.up('ArrowRight');
    }
    assert.equal(await page.locator('#camera-position').textContent(), '860, 90');
    assert.equal(await page.locator('#score-badge').textContent(), '4 / 4');
    assert.ok(Math.abs((await player()).x - 408) < 2);
    await page.keyboard.down('ArrowDown');
    try {
      await page.waitForFunction(() => document.querySelector('#hero-position').textContent === '1268, 468');
    } finally {
      await page.keyboard.up('ArrowDown');
    }
    assert.equal(await page.locator('#camera-position').textContent(), '860, 180');
    assert.ok(Math.abs((await player()).y - 288) < 2);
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
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.ойуу("fox")'));
  await open(bytes, true);
  await page.waitForFunction(expected => document.querySelector('#code-view').textContent === expected, expected);
  assert.deepEqual(await snapshot(), before);
  assert.ok(await page.locator('#btn-stop').isDisabled(), 'открытие не запускает программу');
  assert.equal(await page.locator('#score-badge').textContent(), '0 / 4');
  assert.equal(await page.locator('#hero-position').textContent(), '60, 240');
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
