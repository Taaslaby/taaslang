import test from 'node:test';
import assert from 'node:assert/strict';
import { checkScene, emptyScene, moveNode, sceneToTaas, treeOrder } from '../src/game/scene.js';

const tank = () => ({
  ...emptyScene(),
  world: { width: 1280, height: 480 },
  camera: { width: 420, height: 300, follow: 1 },
  nodes: [
    { id: 3, name: 'Пушка', parent: 2, x: 160, y: 150, costume: 'coin' },
    { id: 1, name: 'Танк', x: 100, y: 150, costume: 'fox', costumes: ['fox', 'snowfox'],
      tags: ['игрок'], body: { gravity: 900, w: 40, h: 24 } },
    { id: 2, name: 'Башня', parent: 1, x: 130, y: 150, costume: 'default', angle: 45, scale: 150 },
  ],
});

test('Сцена: дерево в порядке «родитель раньше детей» и в код настройки', () => {
  assert.deepEqual(treeOrder(tank()).map(n => n.id), [1, 2, 3]);
  assert.equal(sceneToTaas(tank()), [
    'о.эйгэ(1280, 480)',
    'о.спрайт(1, "fox", 100, 150)', 'о.аат(1, "Танк")', 'о.ойуу_эп(1, "snowfox")', 'о.бэлиэ(1, "игрок")',
    'о.рамка(1, 40, 24)', 'о.физика(1, 900)',
    'о.спрайт(2, "default", 130, 150)', 'о.аат(2, "Башня")',
    'о.спрайт(3, "coin", 160, 150)', 'о.аат(3, "Пушка")',
    'о.объект(2).эргиир = 45', 'о.объект(2).кээмэй = 150',
    'о.ийэ(2, 1)', 'о.ийэ(3, 2)',
    'о.камера_батыс(1)',
  ].join('\n') + '\n');
  assert.equal(sceneToTaas(emptyScene()), '');
});

test('Мировые координаты и локальные углы: три уровня, выбор и клик по трансформированному рисунку', async () => {
  const { layout } = await import('../src/game/preview.js');
  const { hitSprite, clickTarget } = await import('../src/game/sprites.js');
  const scene = tank();
  Object.assign(scene.nodes[1], { angle: 90, scale: 150 });
  Object.assign(scene.nodes[0], { angle: -180, scale: 80 });
  const plan = layout({ scene });
  assert.deepEqual(plan.level.objects.map(o => [o.x, o.y, o.angle, o.scale]),
    [[100, 150, 90, 1.5], [130, 150, 135, 2.25], [160, 150, 315, 1.8]]);
  const o = plan.items[1], frame = { objects: [{ ...o, visible: true, click: true }] };
  const pick = (x, y) => hitSprite([o], { inside: true, x, y }, () => null)?.id;
  assert.equal(pick(185, 150), 2);
  assert.equal(pick(165, 185), undefined);
  assert.equal(clickTarget(frame, { inside: true, x: 185, y: 150 }, () => null), 2);
  assert.equal(scene.nodes[2].angle, 45, 'не записываем мировой угол в проект');
});

test('Сцена: циклы, повторы, чужие ссылки и выход за мир отвергаются', () => {
  const bad = [
    s => { s.nodes[1].parent = 3; },
    s => { s.nodes[0].id = 1; },
    s => { s.nodes[0].parent = 77; },
    s => { s.nodes[0].x = 5000; },
    s => { s.nodes[0].costume = '../x.png'; },
    s => { s.nodes[2].name = 'танк'; },
    s => { s.camera.follow = 9; },
    s => { s.nodes[1].body.gravity = -1; },
    s => { s.version = 2; },
  ];
  for (const change of bad) {
    const s = tank();
    change(s);
    assert.throws(() => checkScene(s), /sceneInvalid/);
  }
  const moved = moveNode(tank(), 3, 1, 2);
  assert.deepEqual(moved.nodes.map(n => [n.id, n.parent ?? 0]), [[1, 0], [3, 1], [2, 1]]);
  assert.throws(() => moveNode(tank(), 1, 3), /sceneInvalid/);
});

test('Сцена в проекте: код перед скриптами, Undo, бандл и черновик несут дерево', async t => {
  const B = await import('blockly');
  globalThis.window = { Blockly: B };
  const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
  const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
  const { saveBundle, readBundle } = await import('../src/blockly/bundle.js');
  const { sceneOf, setScene } = await import('../src/game/scene-store.js');
  registerTaasBlocks();
  const ws = new B.Workspace();
  t.after(() => ws.dispose());
  const code = () => generateTaasProgram(ws, createTaasGenerator()).code;
  assert.equal(code(), '');
  assert.ok(setScene(B, ws, tank()));
  assert.equal(setScene(B, ws, tank()), false);
  assert.throws(() => setScene(B, ws, { ...tank(), version: 9 }), /sceneInvalid/);
  const hat = ws.newBlock('taas_sprite_frame');
  hat.setFieldValue('1', 'OWNER');
  const src = code();
  assert.ok(src.startsWith('киллэр "оонньуу" о курдук\n\nо.эйгэ(1280, 480)\n'));
  assert.ok(src.indexOf('о.камера_батыс(1)') < src.indexOf('үлэ спрайт_1_кадр(dt)'));
  const file = saveBundle(B, ws);
  assert.deepEqual(JSON.parse(file).workspace.scene.nodes.map(n => n.id), [3, 1, 2]);
  const copy = new B.Workspace();
  t.after(() => copy.dispose());
  B.serialization.workspaces.load(readBundle(B, file), copy);
  assert.deepEqual(sceneOf(copy), sceneOf(ws));
  assert.equal(generateTaasProgram(copy, createTaasGenerator()).code, src);
  const broken = JSON.parse(file);
  broken.workspace.scene.nodes[0].parent = 3;
  assert.throws(() => readBundle(B, JSON.stringify(broken)), /bundleInvalid/);
  // Undo returns the previous tree as one step.
  await new Promise(r => setTimeout(r, 10));
  ws.undo(false);
  await new Promise(r => setTimeout(r, 10));
  ws.undo(false);
  assert.equal(sceneOf(ws).nodes.length, 0);
  ws.undo(true);
  assert.equal(sceneOf(ws).nodes.length, 3);
});

test('Мгновенный Ctrl+Z после переименования отменяет именно имя, не предыдущую операцию или другой проект', async t => {
  const B = await import('blockly');
  const { afterSceneRecorded, sceneOf, setScene } = await import('../src/game/scene-store.js');
  const ws = new B.Workspace();
  t.after(() => ws.dispose());
  const initial = { ...emptyScene(), nodes: [{ id: 2, costume: 'snowfox', x: 100, y: 120 }] };
  const named = structuredClone(initial);
  named.nodes[0].name = 'Луна';
  setScene(B, ws, initial);
  await new Promise(resolve => afterSceneRecorded(ws, resolve));
  setScene(B, ws, named);
  await new Promise(resolve => afterSceneRecorded(ws, () => { ws.undo(false); resolve(); }));
  assert.deepEqual(sceneOf(ws), initial);
  afterSceneRecorded(ws, () => ws.undo(true));
  assert.deepEqual(sceneOf(ws), named);
  setScene(B, ws, initial);
  let stale = false;
  afterSceneRecorded(ws, () => { stale = true; });
  setScene(B, ws, named);
  await new Promise(resolve => afterSceneRecorded(ws, resolve));
  assert.equal(stale, false);
  assert.deepEqual(sceneOf(ws), named);
});

test('Сцена в редакторе: объекты дерева видны в предпросмотре и правятся как данные', async t => {
  const B = await import('blockly');
  const { spriteModel, editSprite } = await import('../src/blockly/sprite-model.js');
  const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
  const { sceneOf, setScene } = await import('../src/game/scene-store.js');
  const ws = new B.Workspace();
  t.after(() => ws.dispose());
  setScene(B, ws, tank());
  const plan = () => spriteModel(B, ws).plan;
  assert.deepEqual(plan().items.map(o => [o.id, o.scene, o.parent ?? 0]), [[1, true, 0], [2, true, 1], [3, true, 2]]);
  assert.deepEqual(plan().level.camera, { width: 420, height: 300, x: 0, y: 0 });
  assert.equal(plan().level.objects.find(o => o.id === 2).scale, 1.5);
  assert.ok(editSprite(B, ws, plan(), { kind: 'move', id: 1, point: { x: 300, y: 200 } }));
  assert.ok(editSprite(B, ws, plan(), { kind: 'rename', id: 3, name: 'Ствол' }));
  assert.equal(editSprite(B, ws, plan(), { kind: 'rename', id: 3, name: 'танк' }), false);
  assert.ok(editSprite(B, ws, plan(), { kind: 'physics', id: 2, enabled: true }));
  assert.ok(editSprite(B, ws, plan(), { kind: 'add', id: 4, asset: 'coin', point: { x: 40, y: 40 } }));
  const code = generateTaasProgram(ws, createTaasGenerator()).code;
  for (const line of ['о.спрайт(1, "fox", 300, 200)', 'о.аат(3, "Ствол")', 'о.физика(2, 900)', 'о.спрайт(4, "coin", 40, 40)']) {
    assert.ok(code.includes(line), line + '\n' + code);
  }
  assert.ok(editSprite(B, ws, plan(), { kind: 'remove', id: 1 }));
  assert.deepEqual(sceneOf(ws).nodes.map(n => [n.id, n.parent ?? 0]), [[3, 2], [2, 0], [4, 0]]);
  assert.equal(sceneOf(ws).camera.follow, 0);
});

import { legacyFixture } from './scene-fixture.js';

async function tools() {
  const B = await import('blockly');
  globalThis.window = { Blockly: B };
  const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
  if (!B.Blocks.taas_on_start) registerTaasBlocks();
  const { readBundle, saveBundle } = await import('../src/blockly/bundle.js');
  const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
  const program = ws => generateTaasProgram(ws, createTaasGenerator(), ws.getAllBlocks(false), true);
  return { B, readBundle, saveBundle, program };
}

test('Перенос: номер костюма, свободный ID вместо 0, координаты, связи и новая версия при выгрузке', async t => {
  const { B, saveBundle, readBundle, program } = await tools();
  const file = legacyFixture();
  const ws = new B.Workspace();
  t.after(() => ws.dispose());
  const state = readBundle(B, JSON.stringify(file));
  B.serialization.workspaces.load(state, ws);
  assert.deepEqual(state.blocks.blocks.map(({ id, x, y }) => [id, x, y]), [['init', 32, 58], ['click', 512, 47]]);
  const click = ws.getBlockById('click');
  assert.equal(click.getFieldValue('OWNER'), '2');
  assert.equal(click.getInputTargetBlock('BODY').getFieldValue('ASSET'), 'fox');
  assert.equal(click.getInputTargetBlock('BODY').id, file.workspace.blocks.blocks[1].inputs.BODY.block.id);
  assert.ok(program(ws).code.includes('о.спрайт(2, "snowfox", 176, 180)'));
  const saved = saveBundle(B, ws);
  assert.deepEqual(JSON.parse(saved).manifest.builtins, ['оонньуу@2']);
  assert.deepEqual(readBundle(B, saved), state);
  assert.equal(B.Blocks.taas_game_scene, undefined, 'не вернули устаревшие блоки в палитру');
});

test('Перенос не угадывает смысл выражения, не отбрасывает неизвестный блок или битый маркер', async () => {
  const { B, readBundle } = await tools();
  for (const [change, error] of [
    [(_, b) => { b[1].inputs.BODY.block.inputs.COSTUME.shadow.fields.NUM = 99; }, /bundleLegacyCostume/],
    [(_, b) => { b[1].inputs.BODY.block.inputs.COSTUME.block = { type: 'taas_dt', id: 'expr' }; }, /bundleLegacyCostume/],
    [(_, b) => { b[1].inputs.BODY.block.inputs.COSTUME.block = { type: 'taas_game_target_dx', id: 'dx' }; }, /bundleLegacyTarget/],
    [(_, b) => { b[0].inputs.BODY.block.next.block.type = 'not_a_known_block'; }, /bundleUnknownBlock/],
    [(_, b) => { b[0].inputs.BODY.block.next.block.fields.ASSET = 'png_1122334400000000'; }, /assetMissing/],
    [(_, b) => { b[0].inputs.BODY.block.next.block.id = 'click'; }, /bundleInvalid/],
    [(_, b) => { b[0].inputs.BODY.block.next.block.fields.OTHER = 'lost'; }, /bundleInvalid/],
    [(_, b) => { b[0].inputs.BODY.block.disabledReasons = ['user']; }, /bundleLegacy/],
    [(f) => { f.manifest.builtins = ['оонньуу@2']; }, /bundleUnknownBlock/],
    [(f) => { f.manifest.builtins = ['оонньуу@33']; }, /bundle/],
  ]) {
    const f = legacyFixture();
    change(f, f.workspace.blocks.blocks);
    assert.throws(() => readBundle(B, JSON.stringify(f)), error);
  }
});

test('Контекст: цель отсутствует, владелец известен; общий скрипт не наследует выбранный спрайт', async t => {
  const { B } = await tools();
  const { scriptOutline, scriptContext } = await import('../src/blockly/script-index.js');
  const { setScene } = await import('../src/game/scene-store.js');
  const ws = new B.Workspace();
  t.after(() => ws.dispose());
  const actor = { id: 1, x: 120, y: 80, costume: 'fox' };
  setScene(B, ws, { ...emptyScene(), nodes: [actor] });
  const sceneHat = ws.newBlock('taas_sprite_frame');
  sceneHat.setFieldValue('0', 'OWNER');
  const hat = ws.newBlock('taas_sprite_contact');
  hat.setFieldValue('1', 'OWNER');
  hat.setFieldValue('2', 'TARGET');
  const cmd = ws.newBlock('taas_sprite_next_costume');
  hat.getInput('BODY').connection.connect(cmd.previousConnection);
  const rows = scriptOutline(ws, [actor], k => k + ' {id}');
  const context = scriptContext(rows, cmd, 3);
  assert.equal(context.owner, 1);
  assert.equal(context.script, hat.id);
  assert.equal(context.orphan, false);
  assert.equal(context.warning, 'orphanScript 2');
  assert.equal(scriptContext(rows, sceneHat, 1).owner, 0);
  assert.equal(scriptContext(rows, null, 1).owner, 1);
  assert.equal(scriptContext(rows, null, null).owner, 0);
  hat.setFieldValue('3', 'OWNER');
  assert.equal(scriptContext(scriptOutline(ws, [actor], k => k), cmd, 1).orphan, true);
});

test('Удаление объекта оставляет обе ссылки на месте, не отдаёт номера и не отключает сцену №0', async t => {
  const { B, readBundle, saveBundle, program } = await tools();
  const { spriteModel, editSprite } = await import('../src/blockly/sprite-model.js');
  const { setScene } = await import('../src/game/scene-store.js');
  const { nextSprite } = await import('../src/game/sprites.js');
  const ws = new B.Workspace();
  t.after(() => ws.dispose());
  const model = () => spriteModel(B, ws).plan;
  const node = id => ({ id, x: id * 50, y: 90, costume: 'fox', tags: ['сосна'] });
  setScene(B, ws, { ...emptyScene(), nodes: [node(1), node(2)] });
  const hat = ws.newBlock('taas_sprite_contact');
  hat.setFieldValue('2', 'OWNER');
  hat.setFieldValue('1', 'TARGET');
  assert.ok(hat.getField('TARGET').getOptions(false).some(([, key]) => key === 'tag:сосна'));
  const stage = ws.newBlock('taas_sprite_frame');
  stage.setFieldValue('0', 'OWNER');
  assert.ok(editSprite(B, ws, model(), { kind: 'remove', id: 1 }));
  assert.equal(program(ws).callIssues[0].blockId, hat.id);
  assert.ok(!program(ws).code.includes('о.таарыйдаҕына('));
  assert.ok(program(ws).code.includes('о.кадр(0,'));
  assert.ok(editSprite(B, ws, model(), { kind: 'remove', id: 2 }));
  const saved = saveBundle(B, ws);
  B.serialization.workspaces.load(readBundle(B, saved), ws);
  assert.equal(nextSprite(model()).id, 3);
  assert.equal(editSprite(B, ws, model(), { kind: 'add', id: 1, point: { x: 55, y: 55 }, asset: 'default' }), false);
  assert.equal(ws.getBlockById(hat.id).getFieldValue('TARGET'), '1');
  setScene(B, ws, { ...emptyScene(), nodes: [node(1), node(2)] });
  assert.equal(program(ws).callIssues.length, 0);
  assert.ok(program(ws).code.includes('о.таарыйдаҕына(2, 1,'));
});

test('Сцена: халыып помечается после дерева, некорректный флаг отвергается', () => {
  const scene = {
    version: 1, world: { width: 420, height: 300 }, camera: { width: 420, height: 300, follow: 0 },
    background: 'default', nodes: [
      { id: 1, x: 50, y: 50, costume: 'coin', template: true, tags: ['монета'] },
      { id: 2, x: 60, y: 50, costume: 'coin', parent: 1 },
    ],
  };
  const code = sceneToTaas(scene);
  assert.ok(code.indexOf('о.ийэ(2, 1)') < code.indexOf('о.халыып(1)'), code);
  assert.ok(!code.includes('о.халыып(2)'));
  assert.throws(() => checkScene({ ...scene, nodes: [{ ...scene.nodes[0], template: 'да' }] }), /sceneInvalid/);
});

test('Сцена: фон поддерживает темы, #rrggbb цвет и PNG, отвергает мусор', () => {
  for (const bg of ['алаас', 'түүн', 'куйаар', 'хаар', 'хаспах', '#16213e', 'png_0123456789abcdef']) {
    const code = sceneToTaas({ ...emptyScene(), background: bg });
    assert.ok(code.includes(`о.фон("${bg}")`), code);
  }
  assert.equal(sceneToTaas({ ...emptyScene(), background: 'default' }), '');
  for (const bad of ['fox', 'unknown', '#123', '#zzzzzz']) {
    assert.throws(() => checkScene({ ...emptyScene(), background: bad }), /sceneInvalid/);
  }
});

test('2D-мир: тайлмапа (RLE, жадное слияние коллизий, обрезка), параллакс, код .taas и бандл', async () => {
  const { clipTilemapToWorld, encodeTileCells, mergeSolidTileRects, parseTileData } = await import('../src/game/tilemap.js');
  const world = { width: 840, height: 300 };
  // 4×2 solid grass block + separate stone pillar + decorative water/foliage (non-solid).
  const data = '0,10:g*4;0,11:g*4;6,9:s;6,10:s;4,11:~*2;2,9:f';
  const cells = parseTileData(data, 24, world);
  assert.equal(cells.size, 13);
  assert.equal(encodeTileCells(cells), '2,9:f;6,9:s;0,10:g*4;6,10:s;0,11:g*4;4,11:~*2');

  const rects = mergeSolidTileRects(cells, 24, world);
  // Grass 4×2 merges into 1 rect (96×48), stone 1×2 merges into 1 rect (24×48); water & foliage produce 0 rects.
  assert.equal(rects.length, 2);
  assert.deepEqual(rects[0], { x: 144, y: 216, width: 24, height: 48 });
  assert.deepEqual(rects[1], { x: 0, y: 240, width: 96, height: 48 });

  // Clipping drops tiles outside a smaller world.
  const clipped = clipTilemapToWorld({ size: 24, data: '0,10:g*2;30,10:s*2' }, { width: 420, height: 300 });
  assert.equal(clipped.data, '0,10:g*2');

  const scene = {
    ...emptyScene(),
    world,
    parallax: [
      { kind: 'хайалар', speed: 0.2, color: '#4b7288', y: 62, opacity: 88 },
      { kind: 'ойуур', speed: 0.5, color: '#2b5e4c', y: 76, opacity: 100 },
    ],
    tiles: { size: 24, data },
  };
  const code = sceneToTaas(scene);
  assert.ok(code.includes('о.эйгэ(840, 300)'), code);
  assert.ok(code.includes('о.параллакс("хайалар", 0.2, "#4b7288", 62, 88)'), code);
  assert.ok(code.includes('о.параллакс("ойуур", 0.5, "#2b5e4c", 76, 100)'), code);
  assert.ok(code.includes(`о.каарта(24, "${data}")`), code);

  // Strict validation rejects bad tile size, unknown tile char, OOB tile, and bad parallax.
  assert.throws(() => checkScene({ ...scene, tiles: { size: 20, data: '0,0:g' } }), /sceneInvalid/);
  assert.throws(() => checkScene({ ...scene, tiles: { size: 24, data: '0,0:z' } }), /sceneInvalid/);
  assert.throws(() => checkScene({ ...scene, tiles: { size: 24, data: '50,0:g' } }), /sceneInvalid/);
  assert.throws(() => checkScene({ ...scene, parallax: [{ kind: 'bad', speed: 0.2, color: '#112233', y: 50, opacity: 100 }] }), /sceneInvalid/);
  assert.throws(() => checkScene({ ...scene, parallax: [{ kind: 'хайалар', speed: 5, color: '#112233', y: 50, opacity: 100 }] }), /sceneInvalid/);
});
