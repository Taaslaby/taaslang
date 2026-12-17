import test from 'node:test';
import assert from 'node:assert/strict';
import * as Blockly from 'blockly';
import { gameFrame } from '../src/game/frame.js';
import { previewLevel } from '../src/game/preview.js';
import { playGameSound, playGameSounds } from '../src/game/sound.js';

globalThis.window = { Blockly };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { createTaasGenerator } = await import('../src/blockly/generator.js');
registerTaasBlocks();

test('Платформы, касание, координаты и звук генерируют корректный код Taas', t => {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  const g = createTaasGenerator();

  const platform = ws.newBlock('taas_game_platform');
  assert.equal(g.blockToCode(platform), 'о.платформа(0, 0, 0, 0)\n');

  const sound = ws.newBlock('taas_game_sound');
  assert.equal(g.blockToCode(sound), 'о.тыас("монета")\n');
  sound.setFieldValue('кыайыы', 'SOUND');
  assert.equal(g.blockToCode(sound), 'о.тыас("кыайыы")\n');

  const touching = ws.newBlock('taas_game_touching');
  assert.equal(g.blockToCode(touching)[0], 'о.таарыйар(1)');
  touching.setFieldValue('0', 'TARGET');
  assert.equal(g.blockToCode(touching)[0], 'о.таарыйар(0)');

  assert.equal(g.blockToCode(ws.newBlock('taas_game_x'))[0], 'о.x()');
  assert.equal(g.blockToCode(ws.newBlock('taas_game_y'))[0], 'о.y()');
  assert.equal(g.blockToCode(ws.newBlock('taas_game_grounded'))[0], 'о.сиргэ_дуо()');
});

const n = NUM => ({ shadow: { type: 'taas_number', fields: { NUM } } });
const chain = (...blocks) => blocks.reduceRight((next, block) => ({ block: { ...block, ...(next ? { next } : {}) } }), null);
const setup = (...blocks) => ({ blocks: { blocks: [{ type: 'taas_on_start', id: 's1', inputs: { BODY: chain(...blocks) } }] } });

test('Превью и адаптер кадра: платформа — обычный объект-прямоугольник, звуки без сбоев в Node', () => {
  const preview = previewLevel(setup(
    { type: 'taas_game_sprite', id: 'sp', fields: { INDEX: '1', ASSET: 'fox' }, inputs: { X: n(60), Y: n(220) } },
    { type: 'taas_game_platform', id: 'p1', inputs: { X: n(100), Y: n(200), WIDTH: n(120), HEIGHT: n(16) } },
    { type: 'taas_game_sound', id: 'snd', fields: { SOUND: 'монета' } },
  ));
  assert.deepEqual(preview.objects.map(o => [o.id, o.shape, o.x, o.y, o.w, o.h]),
    [[1, 'sprite', 60, 220, 32, 32], [1000, 'rect', 160, 208, 120, 16]]);

  const adapted = gameFrame({ objects: preview.objects, sounds: ['монета', 'ыстан'] });
  assert.equal(adapted.objects.length, 2);
  assert.deepEqual(adapted.sounds, ['монета', 'ыстан']);
  // Malformed objects are dropped, not drawn at NaN.
  assert.equal(gameFrame({ objects: [{ id: 1 }, null, { id: 2, x: 5, y: 5 }] }).objects.length, 1);

  // Headless safety: never throws without Web Audio.
  playGameSound('монета');
  playGameSounds(adapted.sounds);
});

test('Рандом, переход в точку, камера и новые клавиши генерируют код Taas', t => {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  const g = createTaasGenerator();
  const random = ws.newBlock('taas_random');
  assert.equal(g.blockToCode(random)[0], 'түбэһиэх(0, 0)');
  const a = ws.newBlock('taas_number');
  a.setFieldValue(1, 'NUM');
  const b = ws.newBlock('taas_arith');
  random.getInput('A').connection.connect(a.outputConnection);
  random.getInput('B').connection.connect(b.outputConnection);
  assert.equal(g.blockToCode(random)[0], 'түбэһиэх(1, 0 + 0)');

  assert.equal(g.blockToCode(ws.newBlock('taas_game_goto')), 'о.тур(0, 0)\n');
  const follow = ws.newBlock('taas_game_follow');
  follow.setFieldValue('2', 'OWNER');
  assert.equal(g.blockToCode(follow), 'о.камера_батыс(2)\n');

  const key = ws.newBlock('taas_key_pressed');
  for (const name of ['Space', 'W', 'A', 'S', 'D']) {
    key.setFieldValue(name, 'KEY');
    assert.equal(g.blockToCode(key)[0], `о.баттаммыт("${name}")`);
  }
});

test('Превью: мир без героя, камера на выбранном объекте', () => {
  const level = previewLevel(setup(
    { type: 'taas_game_world', id: 'w', inputs: { WIDTH: n(1280), HEIGHT: n(480) } },
    { type: 'taas_game_sprite', id: 'sp', fields: { INDEX: '1', ASSET: 'fox' }, inputs: { X: n(1000), Y: n(300) } },
    { type: 'taas_game_follow', id: 'f', fields: { OWNER: '1' } },
  ));
  assert.deepEqual(level.objects.map(o => o.id), [1]);
  assert.deepEqual(level.camera, { width: 420, height: 300, x: 790, y: 150 });
  // Following an object declared later is not a literal layout.
  assert.equal(previewLevel(setup({ type: 'taas_game_follow', id: 'f', fields: { OWNER: '1' } })), null);
});

test('Поворот, копии, удаление, метки и указатель генерируют код; кадр переносит отражение', async t => {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  const g = createTaasGenerator();
  const face = ws.newBlock('taas_game_face');
  assert.equal(g.blockToCode(face), 'о.хайыс("хаҥас")\n');
  face.setFieldValue('уҥа', 'SIDE');
  assert.equal(g.blockToCode(face), 'о.хайыс("уҥа")\n');
  const clone = ws.newBlock('taas_game_clone');
  assert.ok(clone.previousConnection && clone.nextConnection && !clone.outputConnection);
  assert.equal(g.blockToCode(clone), 'о.хос_оҥор(о.бу())\n');
  clone.setFieldValue('3', 'OBJECT');
  assert.equal(g.blockToCode(clone), 'о.хос_оҥор(3)\n');
  const remove = ws.newBlock('taas_game_delete');
  remove.setFieldValue('other', 'OBJECT');
  assert.equal(g.blockToCode(remove), 'о.сот(о.атына())\n');
  const tag = ws.newBlock('taas_game_tag');
  tag.setFieldValue('2', 'OWNER');
  assert.equal(g.blockToCode(tag), 'о.бэлиэ(2, "монета")\n');
  const touch = ws.newBlock('taas_game_touching');
  touch.setFieldValue('tag:монета', 'TARGET');
  assert.equal(g.blockToCode(touch)[0], 'о.таарыйар("монета")');
  assert.equal(g.blockToCode(ws.newBlock('taas_game_count'))[0], 'о.ахсаана("монета")');
  assert.equal(g.blockToCode(ws.newBlock('taas_game_pointer_x'))[0], 'о.ыйынньык_x()');
  assert.equal(g.blockToCode(ws.newBlock('taas_game_pointer_y'))[0], 'о.ыйынньык_y()');
  assert.equal(g.blockToCode(ws.newBlock('taas_game_pointer_down'))[0], 'о.ыйынньык_баттаммыт()');

  const { clickTarget } = await import('../src/game/sprites.js');
  const frame = gameFrame({ objects: [
    { id: 1, costume: 'default', x: 200, y: 150, flip: true, click: true },
    { id: 2, costume: 'default', x: 300, y: 150, click: false },
    { id: 3, costume: 'default', x: 300, y: 150, click: true, visible: false },
  ] });
  assert.equal(frame.objects[0].flip, true);
  assert.equal(clickTarget(frame, { x: 200, y: 150, inside: true }, () => undefined), 1);
  // A visible object without a click handler blocks; a hidden one above does not.
  assert.equal(clickTarget(frame, { x: 300, y: 150, inside: true }, () => undefined), undefined);
});

test('Платформа: перенос и изменение ширины обновляют блок одним Undo', async t => {
  const { PRESETS } = await import('../src/blockly/presets.js');
  const { spriteModel, editSprite } = await import('../src/blockly/sprite-model.js');
  const { generateTaasProgram } = await import('../src/blockly/generator.js');
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  Blockly.serialization.workspaces.load(PRESETS.jump, ws);
  const before = spriteModel(Blockly, ws).plan;
  assert.equal(before.platforms.length, 2);
  const first = before.platforms[0];
  const oldCode = generateTaasProgram(ws, createTaasGenerator(), ws.getAllBlocks(false)).code;
  assert.ok(editSprite(Blockly, ws, before, {
    kind: 'platform', block: first.block, rect: { left: 120, top: 200, w: 140, h: 16 },
  }));
  const nextCode = generateTaasProgram(ws, createTaasGenerator(), ws.getAllBlocks(false)).code;
  assert.ok(nextCode.includes('о.платформа(120, 200, 140, 16)'), nextCode);
  await new Promise(r => setTimeout(r, 10));
  ws.undo(false);
  assert.equal(generateTaasProgram(ws, createTaasGenerator(), ws.getAllBlocks(false)).code, oldCode);
});

test('PNG-объект сцены превращается в платформу и ресайзится одним Undo', async t => {
  const { spriteModel, editSprite } = await import('../src/blockly/sprite-model.js');
  const { setScene, sceneOf } = await import('../src/game/scene-store.js');
  const { isSizedPlatform } = await import('../src/game/sprites.js');
  const { generateTaasProgram } = await import('../src/blockly/generator.js');
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  setScene(Blockly, ws, {
    ...sceneOf(ws),
    nodes: [{ id: 1, x: 180, y: 220, costume: 'default', name: 'Таас' }],
  });
  const before = spriteModel(Blockly, ws).plan;
  assert.ok(editSprite(Blockly, ws, before, { kind: 'platform-toggle', id: 1, enabled: true }));
  const toggled = spriteModel(Blockly, ws).plan;
  const node = toggled.items[0];
  assert.equal(node.solid, true);
  assert.equal(node.w, 120);
  assert.equal(node.h, 24);
  assert.equal(isSizedPlatform(node), true);
  const code = generateTaasProgram(ws, createTaasGenerator(), ws.getAllBlocks(false)).code;
  assert.ok(code.includes('о.рамка(1, 120, 24)') && code.includes('о.кытаанах(1)'), code);

  assert.ok(editSprite(Blockly, ws, toggled, { kind: 'resize', id: 1, point: { x: 200, y: 220 }, w: 160, h: 28 }));
  const resized = spriteModel(Blockly, ws).plan.items[0];
  assert.equal(resized.w, 160);
  assert.equal(resized.h, 28);
  await new Promise(r => setTimeout(r, 10));
  ws.undo(false);
  const undone = spriteModel(Blockly, ws).plan.items[0];
  assert.equal(undone.w, 120);
  assert.equal(undone.h, 24);
});

test('HUD и сцены: превью переключает сцены, drag/resize HUD откатывается одним Undo', async t => {
  const { spriteModel, editSprite, appendHud } = await import('../src/blockly/sprite-model.js');
  const { hudClickTarget } = await import('../src/game/hud.js');
  const { generateTaasProgram } = await import('../src/blockly/generator.js');
  const { PRESETS } = await import('../src/blockly/presets.js');
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  Blockly.serialization.workspaces.load(PRESETS.levels, ws);

  const menuPlan = spriteModel(Blockly, ws).plan;
  assert.deepEqual(menuPlan.scenes, ['Меню', 'Таһым 1', 'Таһым 2', 'Кыайыы']);
  assert.equal(menuPlan.activeScene, 'Меню');
  const playBtn = menuPlan.hud.find(h => h.id === 'оонньоо');
  assert.ok(playBtn && playBtn.kind === 'button');
  assert.equal(hudClickTarget(menuPlan.level, { x: playBtn.x + 10, y: playBtn.y + 10, inside: true }), 'h=оонньоо');

  const oldCode = generateTaasProgram(ws, createTaasGenerator(), ws.getAllBlocks(false)).code;
  assert.match(oldCode, /о\.сцена\("Меню", сцена_\d+\)/);
  assert.ok(oldCode.includes('о.худ_кнопка("оонньоо"'));

  assert.ok(editSprite(Blockly, ws, menuPlan, {
    kind: 'hud', block: playBtn.block, next: { x: 100, y: 170, w: 168, h: 44 },
  }));
  const movedCode = generateTaasProgram(ws, createTaasGenerator(), ws.getAllBlocks(false)).code;
  assert.ok(movedCode.includes('100, 170, 168, 44'), movedCode);
  await new Promise(r => setTimeout(r, 10));
  ws.undo(false);
  assert.equal(generateTaasProgram(ws, createTaasGenerator(), ws.getAllBlocks(false)).code, oldCode);

  const level1Plan = spriteModel(Blockly, ws, 'Таһым 1').plan;
  assert.equal(level1Plan.activeScene, 'Таһым 1');
  assert.ok(level1Plan.platforms.length >= 3);
  assert.ok(level1Plan.hud.some(h => h.kind === 'bar' && h.id === 'үлэ'));

  const added = appendHud(Blockly, ws, 'text', 'Таһым 1');
  assert.ok(added && added.type === 'taas_game_hud_text');
  assert.ok(spriteModel(Blockly, ws, 'Таһым 1').plan.hud.some(h => h.block === added.id));

  // New GUI panel + custom style + corner resize handle
  const { hitHud } = await import('../src/game/hud.js');
  const panel = appendHud(Blockly, ws, 'panel', 'Меню');
  assert.ok(panel && panel.type === 'taas_game_hud_panel');
  const withPanel = spriteModel(Blockly, ws, 'Меню').plan;
  const pItem = withPanel.hud.find(h => h.block === panel.id);
  assert.ok(pItem && pItem.kind === 'panel');
  assert.equal(hitHud(withPanel.hud, { x: pItem.x + pItem.w, y: pItem.y + pItem.h, inside: true }, true)?.mode, 'se');
  assert.ok(editSprite(Blockly, ws, withPanel, {
    kind: 'hud', block: pItem.block,
    next: { bg: '#eab64d', fg: '#141419', radius: 14, font: 16, border: 3, alpha: 90, style: 'glass' },
  }));
  const styledPlan = spriteModel(Blockly, ws, 'Меню').plan;
  const pStyled = styledPlan.hud.find(h => h.block === panel.id);
  assert.equal(pStyled.style, 'glass');
  assert.equal(pStyled.bg, '#eab64d');
  assert.equal(pStyled.radius, 14);
  const styledCode = generateTaasProgram(ws, createTaasGenerator(), ws.getAllBlocks(false)).code;
  assert.ok(styledCode.includes('о.худ_панель('), styledCode);
  assert.ok(styledCode.includes('о.худ_стиль('), styledCode);
  assert.ok(styledCode.includes('"glass"'), styledCode);
});
