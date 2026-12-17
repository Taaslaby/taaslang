import assert from 'node:assert/strict';
import { chooseExample } from './menu-helpers.js';
import { readFile } from 'node:fs/promises';
import { DRAFT_KEY } from '../src/project/session.js';

// Reuse both transports' isolated Chrome profiles after the game is stopped.
// Drag with a real pointer; query Blockly only for measurement and identity.
export async function verifyInk(page, demo) {
  const panel = page.locator('#blockly-div');
  const code = () => page.locator('#code-view').textContent();
  const file = page.locator('#project-file');
  const thumb = '.taas_sprite_click > .taas-bookmark image';
  const picture = () => panel.locator(thumb).getAttribute('href');
  async function drag(from, to) {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 20 });
    await page.mouse.up();
    await page.waitForFunction(() => !Blockly.getMainWorkspace().isDragging());
    // Drop updates the connection graph before Zelos transforms the SVG.
    await page.evaluate(() => Blockly.renderManagement.finishQueuedRenders());
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  }
  const metrics = () => page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    const [hat] = ws.getBlocksByType('taas_sprite_click');
    const [child] = ws.getBlocksByType('taas_sprite_blink');
    const at = (block, x, y) => {
      const p = new DOMPoint(x, y).matrixTransform(block.getSvgRoot().getScreenCTM());
      return { x: p.x, y: p.y };
    };
    const contact = connection => {
      const { x, y } = connection.getOffsetInBlock();
      return at(connection.getSourceBlock(), x, y);
    };
    const path = hat.pathObject.svgPath;
    const rect = path.getBBox();
    const win = hat.getSvgRoot().querySelector('.taas-bookmark rect').getBoundingClientRect();
    const point = { x: win.x + win.width / 2, y: win.y + win.height / 2 };
    return {
      id: hat.id, pos: { ...hat.getRelativeToSurfaceXY() }, thumb: point,
      hit: document.elementFromPoint(point.x, point.y) === path,
      measured: [hat.width, hat.height], drawn: [rect.width, rect.height],
      portraits: ws.getCanvas().querySelectorAll('.taas-bookmark').length,
      socket: contact(hat.getInput('BODY').connection), plug: contact(child.previousConnection),
      grip: at(child, 23, 23), joined: hat.getInputTargetBlock('BODY') === child,
    };
  });

  await page.setViewportSize({ width: 1440, height: 940 });
  const draft = () => page.evaluate(key => localStorage.getItem(key), DRAFT_KEY);
  const protectedDraft = await draft();
  // This is the earlier overlapping-fox experiment, not the file below.
  const prior = JSON.parse(protectedDraft).workspace;
  assert.notDeepEqual(prior, JSON.parse(await readFile(demo)).workspace);
  await file.setInputFiles(demo);
  // A modified World is open without ownership of the previous draft.
  await page.locator('[data-popup-action="accept"]').click();
  await page.waitForFunction(() => document.querySelector('#code-view').textContent.includes('о.баттаа(2,'));
  const original = await code();
  assert.ok(await page.locator('#btn-replace-draft').isHidden(), 'открытие не создаёт правку');
  await page.evaluate(() => Blockly.renderManagement.finishQueuedRenders());
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  const start = await metrics();
  assert.equal(start.portraits, 2);
  assert.deepEqual(start.drawn, start.measured);
  assert.equal(start.hit, true, 'the tab is part of the block path');
  assert.deepEqual(start.socket, start.plug);
  const lamp = await picture();
  assert.match(lamp, /^data:image\/png;base64,/);
  await page.locator('[data-sprite-id="2"]').click();
  const look = page.locator('#sprite-look');
  const asset = await look.inputValue();
  await look.selectOption('default');
  await page.waitForFunction(([selector, old]) =>
    document.querySelector(selector)?.getAttribute('href') !== old, [thumb, lamp]);
  assert.match(await picture(), /^data:image\/png;base64,/);
  await look.selectOption(asset);
  await page.waitForFunction(([selector, old]) =>
    document.querySelector(selector)?.getAttribute('href') === old, [thumb, lamp]);

  await drag(start.grip, { x: start.grip.x + 32, y: start.grip.y + 190 });
  const loose = await metrics();
  assert.equal(loose.joined, false);
  await drag(loose.grip, {
    x: loose.grip.x + loose.socket.x - loose.plug.x,
    y: loose.grip.y + loose.socket.y - loose.plug.y,
  });
  const joined = await metrics();
  assert.ok(joined.joined);
  assert.deepEqual(joined.socket, joined.plug);
  await drag(joined.thumb, { x: joined.thumb.x + 68, y: joined.thumb.y + 132 });
  const moved = await metrics();
  assert.notDeepEqual(moved.pos, start.pos);
  assert.ok(moved.joined);
  assert.deepEqual(moved.socket, moved.plug);

  // The slot already belongs to that distinct edit before requesting a file.
  await page.locator('#btn-replace-draft').waitFor();
  assert.equal(await draft(), protectedDraft);
  const download = page.waitForEvent('download');
  await page.locator('#btn-file').click();
  await page.locator('#btn-save-project').click();
  const buffer = await readFile(await (await download).path());
  assert.equal(await code(), original);
  assert.notDeepEqual(JSON.parse(buffer).workspace, prior);
  assert.equal(await draft(), protectedDraft);
  await chooseExample(page, 'coins');
  await page.locator('[data-popup-action="accept"]').click();
  assert.equal(await draft(), protectedDraft);
  await page.waitForFunction(() => !document.querySelector('#code-view').textContent.includes('о.баттаа('));
  await file.setInputFiles({ name: 'moved.taasbundle', mimeType: 'application/json', buffer });
  await page.waitForFunction(text => document.querySelector('#code-view').textContent === text &&
    document.querySelector('#diagnostics')?.getAttribute('aria-busy') === 'false', original);
  const saved = await metrics();
  assert.equal(saved.id, start.id);
  assert.deepEqual(saved.pos, moved.pos);
  assert.deepEqual(saved.socket, saved.plug);
  assert.equal(await code(), original);
  assert.equal(await picture(), lamp);

  await page.locator('.blocklyToolbox [role="treeitem"]').first().click();
  const flyout = page.locator('.blocklyToolboxFlyout');
  await flyout.locator('.taas_sprite_start > .taas-bookmark').waitFor();
  for (const type of ['taas_sprite_start', 'taas_sprite_frame', 'taas_sprite_click', 'taas_sprite_key', 'taas_sprite_contact', 'taas_sprite_receive', 'taas_sprite_clone']) {
    assert.equal(await flyout.locator('.' + type + ' > .taas-bookmark image').count(), 1);
  }
  assert.equal(await flyout.locator('.taas-bookmark').count(), 7);
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const ws = Blockly.getMainWorkspace();
    ws.setScale(1.8);
    ws.centerOnBlock(ws.getBlocksByType('taas_sprite_click')[0].id, true);
  });
  assert.ok((await metrics()).hit);
  await page.evaluate(() => Blockly.getMainWorkspace().setScale(.86));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('[data-sprite-id="2"]').click();
  await page.locator('#sprite-click').click();
  await panel.scrollIntoViewIfNeeded();
  const small = await metrics();
  assert.ok(small.hit && small.joined);
  assert.deepEqual(small.measured, small.drawn);
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await code(), original);
}
