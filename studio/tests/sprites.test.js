import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as wait } from 'node:timers/promises';
import * as B from 'blockly';
import { BLOCK_PRESETS, PRESETS } from '../src/blockly/presets.js';
import { useAssets } from '../src/blockly/asset-fields.js';
import { fitRect, project, worldPoint } from '../src/render/viewport.js';
import { MAX_ITEMS, dragPoint, hitSprite, nextSprite } from '../src/game/sprites.js';
import { mountSpriteGesture } from '../src/game/sprite-gesture.js';

globalThis.window = { Blockly: B };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
const { addFirstSprite, spriteModel, editSprite } = await import('../src/blockly/sprite-model.js');
const { connectNextCostume, ensureScript } = await import('../src/blockly/sprite-events.js');
const { saveBundle, readBundle } = await import('../src/blockly/bundle.js');
registerTaasBlocks();

const model = ws => spriteModel(B, ws)?.plan;
const command = (ws, change, before = model(ws)) => editSprite(B, ws, before, change);
const move = (ws, x, y, id = 1) => command(ws, { kind: 'move', id, point: { x, y } });
const add = ws => command(ws, { kind: 'add', ...nextSprite(model(ws)), asset: 'default' });
const code = ws => generateTaasProgram(ws, createTaasGenerator()).code;

test('Жест: превью не меняет блоки, один commit, отмена и новая схема отбрасывают старый pointerup', () => {
  const view = new EventTarget();
  const doc = Object.assign(new EventTarget(), { defaultView: view });
  const canvas = Object.assign(new EventTarget(), {
    ownerDocument: doc, width: 840, height: 600, dataset: {}, style: {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 420, height: 300 }),
    focus() {}, setPointerCapture(id) { this.held = id; },
    hasPointerCapture(id) { return this.held === id; }, releasePointerCapture() { this.held = null; },
  });
  const item = { id: 2, x: 170, y: 120 };
  let plan = { items: [item], level: {
    camera: { x: 70, y: 20, width: 420, height: 300 }, world: { width: 1200, height: 480 },
  } };
  const previews = [], moves = [], selections = [];
  const gesture = mountSpriteGesture({
    canvas, picture: () => null, current: () => plan, select: v => selections.push(v),
    preview: v => previews.push(v), move: (id, point) => moves.push({ id, point }),
  });
  const fire = (type, x = 100, id = 4) => canvas.dispatchEvent(Object.assign(new Event(type), {
    isPrimary: true, button: 0, pointerId: id, clientX: x, clientY: 100,
  }));
  fire('pointerdown');
  fire('pointermove', 127);
  assert.deepEqual(previews, [{ ...item, x: 197 }]);
  assert.equal(item.x, 170);
  fire('pointerup', 127, 5);
  assert.equal(moves.length, 0);
  assert.ok(gesture.busy());
  fire('pointerup', 130);
  fire('pointerup', 130);
  assert.deepEqual(moves, [{ id: 2, point: { x: 200, y: 120 } }]);
  for (const [target, event] of [[view, 'resize'], [view, 'blur'], [doc, 'fullscreenchange'],
    [canvas, 'pointercancel'], [canvas, 'lostpointercapture']]) {
    fire('pointerdown');
    fire('pointermove', 160);
    const before = selections.length;
    target.dispatchEvent(Object.assign(new Event(event), { pointerId: 4 }));
    assert.equal(selections.length, before + 1);
    assert.equal(selections.at(-1), item);
    fire('pointerup', 160);
    assert.ok(!gesture.busy());
  }
  fire('pointerdown');
  plan = { ...plan };
  fire('pointerup', 180);
  assert.equal(moves.length, 1);
  assert.ok(!gesture.busy());
  assert.equal(canvas.held, null);
});

function load(t, state) {
  const ws = new B.Workspace();
  t.after(() => ws.dispose());
  B.serialization.workspaces.load(state, ws);
  ws.clearUndo();
  return ws;
}


test('Пустой лист → лисёнок → шапка → команда: три изменения с Undo, прежние ID и v1', async t => {
  const ws = load(t, PRESETS.empty);
  assert.equal(model(ws), undefined);
  const old = saveBundle(B, ws);
  assert.equal(addFirstSprite(B, ws, 'not-a-costume'), undefined);
  assert.ok(addFirstSprite(B, ws));
  assert.equal(addFirstSprite(B, ws), undefined);
  const before = model(ws);
  assert.deepEqual(before.items[0].costumes, ['fox', 'snowfox']);
  assert.deepEqual(before.items.map(o => o.id), [1]);
  assert.equal(ws.getBlocksByType('taas_sprite_click').length, 0);
  assert.doesNotMatch(code(ws), /саҕырат|баттаа/);
  const click = ensureScript(B, ws, 1, 'click', null, true);
  assert.equal(ensureScript(B, ws, 1, 'click').id, click.id);
  assert.equal(click.getInputTargetBlock('BODY')?.id, undefined);
  assert.equal(connectNextCostume(B, ws, click.id, 2), undefined);
  const next = connectNextCostume(B, ws, click.id, 1);
  assert.equal(click.getInputTargetBlock('BODY').id, next.id);
  assert.equal(connectNextCostume(B, ws, click.id, 1), undefined);
  const saved = saveBundle(B, ws);
  assert.equal(JSON.parse(saved).manifest.version, 1);
  assert.deepEqual(JSON.parse(saved).manifest.assets, []);
  await wait(10);
  ws.undo(false); await wait(10);
  assert.equal(ws.getBlockById(click.id).getInputTargetBlock('BODY')?.id, undefined);
  ws.undo(false); await wait(10);
  assert.equal(ws.getBlockById(click.id)?.id, undefined);
  assert.deepEqual(model(ws), before);
  ws.undo(false); await wait(10);
  assert.equal(saveBundle(B, ws), old);
  for (let n = 0; n < 3; n++) { ws.undo(true); await wait(10); }
  assert.equal(saveBundle(B, ws), saved);
  // clearUndo() on a fresh headless workspace clears *all* still-pending
  // Blockly events. Load a second workspace only after testing the first.
  const copy = load(t, readBundle(B, saved));
  assert.equal(code(ws), code(copy));
  assert.match(code(copy), /о\.кэлэр_ойуу\(\)/);
  assert.equal(copy.getBlockById(click.id).getInputTargetBlock('BODY').id, next.id);
  const bad = JSON.parse(saved);
  bad.workspace.scene.nodes[0].costume = 'not-a-costume';
  assert.throws(() => readBundle(B, JSON.stringify(bad)), /bundleInvalid/);
});

test('Спрайты: обратная проекция учитывает обе рамки, прокрутку, дробный DPR и предел буфера', () => {
  const screen = { width: 420, height: 300 };
  const rect = { left: 752.125, top: 61.25, width: 345.625, height: 246.875 };
  const camera = { width: 310, height: 170, x: 676, y: 120 };
  for (const bitmap of [screen, { width: 605, height: 432 }, { width: 3320, height: 1800 }]) {
    const point = { x: 710, y: 176 };
    const screenPoint = project(point, camera, fitRect(screen, camera));
    const b = project(screenPoint, { x: 0, y: 0 }, fitRect(bitmap, screen));
    const event = { clientX: rect.left + b.x * rect.width / bitmap.width,
      clientY: rect.top + b.y * rect.height / bitmap.height };
    const result = worldPoint(event, rect, bitmap, screen, camera);
    assert.ok(result.inside && Math.abs(result.x - 710) < 1e-8 && Math.abs(result.y - 176) < 1e-8);
    assert.ok(!worldPoint({ clientX: rect.left + 100, clientY: rect.top + 1 },
      rect, bitmap, screen, camera).inside);
  }
  assert.deepEqual(dragPoint({ x: 50, y: 140 }, { x: 55, y: 145 }, { x: 77, y: 200 }, screen),
    { x: 72, y: 195 });
  assert.deepEqual(dragPoint({ x: 50, y: 140 }, { x: 50, y: 140 }, { x: -100, y: 600 }, screen),
    { x: 12, y: 288 });
});

test('Пустой старт и фон: добавляется только запрошенный спрайт; декор сверху выбирается первым', t => {
  const ws = load(t, PRESETS.empty);
  ws.newBlock('taas_on_start');
  const empty = model(ws);
  assert.deepEqual(empty.items, []);
  assert.deepEqual(nextSprite(empty), { id: 1, point: { x: 210, y: 150 } });
  assert.equal(hitSprite([], { inside: true, x: 50, y: 150 }, () => null), undefined);
  assert.ok(add(ws));
  assert.deepEqual(model(ws).items.map(o => o.id), [1]);
  assert.equal(code(ws), 'киллэр "оонньуу" о курдук\n\nо.спрайт(1, "default", 210, 150)\n');
  const file = saveBundle(B, ws);
  assert.deepEqual(model(load(t, readBundle(B, file))), model(ws));
  assert.ok(add(ws));
  assert.ok(move(ws, 210, 150, 2));
  const top = hitSprite(model(ws).items, { inside: true, x: 210, y: 150 }, () => null);
  assert.equal(top.id, 2);
  assert.ok(!move(ws, 80, 80, 3), 'нет объекта для перетаскивания');
});

test('Ёлка: кадр сцены и фон не создают объектов; номера объектов только явные', t => {
  const number = NUM => ({ shadow: { type: 'taas_number', fields: { NUM } } });
  const point = { X: number(210), Y: number(150) };
  const sprite = { type: 'taas_game_sprite', fields: { ASSET: 'default', INDEX: '1' }, inputs: point };
  const root = (type, block) => ({ type, inputs: block ? { BODY: { block } } : {} });
  const project = (initial, tick) => {
    const tops = [root('taas_on_start', initial), root('taas_on_tick', tick)];
    return model(load(t, { blocks: { languageVersion: 0, blocks: structuredClone(tops) } }));
  };
  for (const tick of [null, { type: 'taas_game_say' }]) {
    const plan = project(sprite, tick);
    assert.deepEqual(plan.items.map(o => o.id), [1]);
    assert.deepEqual(plan.level.objects.map(o => o.id), [1]);
  }
  const background = project({ type: 'taas_game_background', fields: { ASSET: 'default' } });
  assert.deepEqual(background.items, []);
  assert.deepEqual(background.level.objects, []);
  const two = project({ ...sprite, next: { block: { ...sprite, fields: { ASSET: 'coin', INDEX: '2' } } } });
  assert.deepEqual(two.items.map(o => [o.id, o.asset]), [[1, 'default'], [2, 'coin']]);
});

test('Спрайты: верхний объект — с большим номером; за рамками клика нет', () => {
  const items = [1, 2, 3].map(id => ({ id, x: 150, y: 70 }));
  const hit = (x, inside = true) => hitSprite(items, { x, y: 70, inside }, () => null)?.id;
  assert.equal(hit(150), 3);
  assert.equal(hit(180), undefined);
  assert.equal(hit(150, false), undefined);
});

test('Спрайты: «Монеталар» — перенос игрока и монеты меняет только их блоки и отменяется целиком', async t => {
  const ws = load(t, PRESETS.coins);
  const old = code(ws);
  assert.ok(move(ws, 190, 89));
  assert.match(code(ws), /о\.спрайт\(1, "fox", 190, 89\)/);
  assert.ok(move(ws, 300, 40, 3));
  assert.match(code(ws), /о\.спрайт\(3, "coin", 300, 40\)/);
  assert.equal(model(ws).items.filter(o => o.tags?.includes('монета')).length, 5);
  await wait(10);
  ws.undo(false);
  await wait(10);
  ws.undo(false);
  await wait(10);
  assert.equal(code(ws), old);
  ws.undo(true);
  await wait(10);
  assert.match(code(ws), /о\.спрайт\(1, "fox", 190, 89\)/);
});

test('Спрайты: сохраняются старые X/Y и ID, новая декорация правится отдельно, перенос v1', t => {
  for (const name of ['jump', 'world']) {
    const ws = load(t, PRESETS[name]);
    const original = model(ws).items[0].block;
    assert.ok(move(ws, 240, 216));
    assert.equal(model(ws).items[0].block, original);
    const first = add(ws);
    const second = add(ws);
    const firstId = model(ws).items.find(o => o.block === first.id).id;
    assert.ok(move(ws, 80, 60, firstId));
    const { items } = model(ws);
    assert.equal(items.find(o => o.id === firstId).block, first.id);
    assert.ok(items.some(o => o.block === second.id));
    assert.equal(items[0].x, 240);
    assert.equal(items.find(o => o.id === firstId).x, 80);
    assert.ok(code(ws).includes('о.спрайт(' + firstId + ', "default", 80, 60)'));
    const file = saveBundle(B, ws);
    assert.equal(JSON.parse(file).manifest.version, 1);
    const copy = load(t, readBundle(B, file));
    assert.deepEqual(model(copy), model(ws));
    const invalid = JSON.parse(file);
    let b = invalid.workspace.blocks.blocks.find(b => b.type === 'taas_on_start').inputs.BODY.block;
    while (b.type !== 'taas_game_sprite') b = b.next.block;
    b.fields.INDEX = '257';
    assert.throws(() => readBundle(B, JSON.stringify(invalid)), /bundle/);
  }
});

test('Спрайты: связанное выражение, устаревшие координаты и неигровые программы не перезаписываются', t => {
  for (const name of ['story', 'sakha_loop']) assert.equal(spriteModel(B, load(t, PRESETS[name])), null);
  const ws = load(t, BLOCK_PRESETS.jump);
  const current = model(ws);
  assert.ok(move(ws, 240, 192));
  assert.ok(!command(ws, { kind: 'move', id: 1, point: { x: 92, y: 45 } }, current));
  const hero = ws.getBlockById(current.items[0].block);
  const x = hero.getInput('X').connection;
  x.disconnect();
  x.connect(ws.newBlock('taas_arith').outputConnection);
  assert.equal(model(ws), null);
  const untouched = code(ws);
  assert.ok(!move(ws, 120, 75));
  assert.equal(code(ws), untouched);
});

test('Спрайты: костюм и новые объекты используют существующие ресурсы', t => {
  const ws = load(t, PRESETS.actors);
  const asset = 'png_0123456789abcdef';
  const picture = { id: asset, name: 'Үкү' };
  useAssets(ws, { get: key => key === asset && picture, records: [picture] });
  assert.ok(command(ws, { kind: 'look', id: 1, asset }));
  assert.ok(command(ws, { kind: 'add', ...nextSprite(model(ws)), asset }));
  assert.equal(model(ws).items[0].asset, asset);
  assert.equal(model(ws).items[2].asset, asset);
  assert.ok(!command(ws, { kind: 'look', id: 1, asset: 'png_ffffffffffffffff' }));
  assert.ok(command(ws, { kind: 'look', id: 1, asset: 'default' }));
  assert.equal(model(ws).items[0].asset, 'default');
  for (let i = 3; i < 32; i++) add(ws);
  assert.equal(model(ws).items.length, 32);
  assert.equal(nextSprite(model(ws)).id, 33);
  const full = { ...model(ws), items: Array.from({ length: MAX_ITEMS }, (_, i) => ({ id: i + 1 })) };
  assert.equal(nextSprite(full), null);
});

test('Костюмы: порядок не зависит от стартового PNG, Undo и устаревшие правки', async t => {
  const ws = load(t, BLOCK_PRESETS.actors);
  const a = 'png_1111111111111111', b = 'png_2222222222222222';
  const records = [a, b].map((id, i) => ({ id, name: String(i) }));
  useAssets(ws, { get: key => records.find(r => r.id === key), records });
  const first = model(ws);
  const before = code(ws);
  const addOne = (asset, plan) => command(ws, { kind: 'add-costume', id: 2, asset }, plan);
  assert.ok(addOne(a, first));
  assert.deepEqual(model(ws).items[1].costumes, ['snowfox', a]);
  assert.equal(model(ws).items[1].asset, 'snowfox');
  assert.ok(!addOne(b, first));
  assert.ok(!addOne(a));
  assert.ok(!addOne('png_9999999999999999'));
  assert.ok(!command(ws, { kind: 'look', id: 2, asset: b }, first));
  await wait(10);
  ws.undo(false);
  await wait(10);
  assert.equal(code(ws), before);
  ws.undo(true);
  await wait(10);
  assert.ok(addOne(b));
  const order = ['snowfox', a, b];
  for (const asset of [b, a, 'snowfox', b]) {
    assert.ok(command(ws, { kind: 'look', id: 2, asset }));
    const item = model(ws).items[1];
    assert.equal(item.asset, asset);
    assert.deepEqual(item.costumes, order);
    assert.deepEqual(code(ws).split('\n').filter(line => line.startsWith('о.ойуу_эп')),
      order.map(image => 'о.ойуу_эп(2, "' + image + '")'));
  }
  assert.ok(add(ws));
  assert.ok(command(ws, { kind: 'add-costume', id: 3, asset: b }));
  assert.ok(command(ws, { kind: 'look', id: 3, asset: a }));
  assert.deepEqual(model(ws).items[2].costumes, ['default', b, a]);
  assert.deepEqual(model(ws).items[1].costumes, order);
  const saved = code(ws);
  assert.ok(!command(ws, { kind: 'look', id: 3, asset: 'png_ffffffffffffffff' }));
  assert.equal(code(ws), saved);
});

test('Сетка: привязка спрайта, платформы и рамки не выходит за мир и выключается шагом 0', async () => {
  const { snapEdit } = await import('../src/game/sprite-gesture.js');
  const world = { width: 420, height: 300 };
  const free = { x: 101, y: 59 };
  assert.equal(snapEdit(free, 'sprite', 0, world), free);
  assert.deepEqual(snapEdit(free, 'sprite', 8, world), { x: 104, y: 56 });
  assert.deepEqual(snapEdit({ x: 2, y: 299 }, 'sprite', 16, world), { x: 12, y: 288 });
  const plat = snapEdit({ left: 13, top: 251, w: 83, h: 16, x: 54.5, y: 259 }, 'platform', 16, world);
  assert.deepEqual([plat.left, plat.top, plat.w, plat.h, plat.x, plat.y], [16, 256, 80, 16, 56, 264]);
  const box = snapEdit({ x: 410, y: 150, w: 37, h: 3 }, 'box', 8, world);
  assert.deepEqual([box.x, box.y, box.w, box.h], [400, 156, 40, 8]);
});
