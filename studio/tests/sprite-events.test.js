import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from 'blockly';
import { PRESETS } from '../src/blockly/presets.js';
import { ensureScript, findScript } from '../src/blockly/sprite-events.js';
import { clickTarget } from '../src/game/sprites.js';

globalThis.window = { Blockly: B };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
const { saveBundle, readBundle } = await import('../src/blockly/bundle.js');
const { spriteModel, editSprite } = await import('../src/blockly/sprite-model.js');
registerTaasBlocks();

const source = ws => generateTaasProgram(ws, createTaasGenerator()).code;
function load(t, state = PRESETS.coins) {
  const ws = new B.Workspace();
  t.after(() => ws.dispose());
  B.serialization.workspaces.load(state, ws);
  ws.clearUndo();
  return ws;
}

test('Физика: положение переключателя хранится в блоке, не перезаписывает формулы', t => {
  const ws = load(t, PRESETS.bodies);
  const model = () => spriteModel(B, ws).plan;
  const before = model();
  assert.ok(before.level.actors[0].hidden);
  assert.deepEqual(before.level.coins, []);
  assert.deepEqual(before.items.map(o => [o.id, o.gravity, o.canTogglePhysics]), [[1, 900, true], [2, 0, true]]);
  assert.ok(source(ws).includes('о.физика(1, 900)') && source(ws).includes('о.физика(2, 0)'));
  assert.ok(editSprite(B, ws, before, { kind: 'physics', id: 2, enabled: true }));
  assert.ok(source(ws).includes('о.физика(2, 900)'));
  assert.equal(editSprite(B, ws, before, { kind: 'physics', id: 2, enabled: false }), false);
  assert.equal(ws.getBlocksByType('taas_game_physics').length, 2);
  assert.ok(editSprite(B, ws, model(), { kind: 'physics', id: 1, enabled: false }));
  const again = load(t, readBundle(B, saveBundle(B, ws)));
  assert.equal(source(again), source(ws));
  assert.deepEqual(spriteModel(B, again).plan.items.map(o => o.gravity), [0, 900]);
  const first = ws.getBlockById(model().items[0].physicsBlock);
  first.getInputTargetBlock('G').setFieldValue(415, 'NUM');
  assert.equal(model().items[0].canTogglePhysics, false);
  assert.equal(editSprite(B, ws, model(), { kind: 'physics', id: 1, enabled: false }), false);
  const expression = ws.newBlock('taas_arith');
  first.getInput('G').connection.connect(expression.outputConnection);
  assert.equal(model().items[0].canTogglePhysics, false);
  assert.equal(editSprite(B, ws, model(), { kind: 'physics', id: 1, enabled: true }), false);
  assert.equal(first.getInputTargetBlock('G'), expression);
});

test('Добавление физики старому спрайту не создаёт героя и не переключает соседа', t => {
  const ws = load(t, PRESETS.actors);
  const original = spriteModel(B, ws).plan;
  assert.ok(editSprite(B, ws, original, { kind: 'physics', id: 2, enabled: true }));
  const updated = spriteModel(B, ws).plan;
  assert.equal(updated.level.coins.length, 0);
  assert.deepEqual(updated.items.map(o => [o.id, o.gravity ?? 0]), [[1, 0], [2, 900]]);
  assert.equal(ws.getBlocksByType('taas_game_physics').length, 1);
  assert.ok(source(ws).includes('о.физика(2, 900)'));
});

test('Контакт: имя, два стабильных номера и один и тот же обработчик после сохранения', t => {
  const ws = load(t, PRESETS.meet);
  const model = () => spriteModel(B, ws).plan;
  const before = model();
  assert.deepEqual(before.items.map(o => [o.id, o.name]), [[1, 'Саһыл'], [2, 'Харыйа']]);
  assert.ok(before.level.actors[0].hidden);
  assert.deepEqual(before.level.coins, []);
  const contact = ensureScript(B, ws, 1, 'contact', null, false, 2);
  assert.equal(contact.getFieldValue('TARGET'), '2');
  const code = source(ws);
  assert.match(code, /о\.таарыйдаҕына\(1, 2, спрайт_1_таарыйдаҕына_2\)/);
  assert.ok(code.includes('о.таарыйаллар(1, 2)'));
  for (const name of ['', ' ', 'А'.repeat(25), 'ХАРЫЙА', 'путь/имя']) {
    assert.equal(editSprite(B, ws, before, { kind: 'rename', id: 1, name }), false);
  }
  assert.equal(source(ws), code);
  assert.ok(editSprite(B, ws, before, { kind: 'rename', id: 1, name: '  Ыйчаана  ' }));
  assert.equal(source(ws), code.replace('Саһыл', 'Ыйчаана'));
  assert.equal(editSprite(B, ws, before, { kind: 'rename', id: 1, name: 'Старое' }), false);
  assert.deepEqual(model().items.map(o => [o.id, o.name]), [[1, 'Ыйчаана'], [2, 'Харыйа']]);
  const restored = load(t, readBundle(B, saveBundle(B, ws)));
  assert.equal(source(restored), source(ws));
  assert.equal(findScript(restored, 1, 'contact').id, contact.id);
  assert.equal(findScript(restored, 1, 'contact').getFieldValue('TARGET'), '2');
  assert.equal(findScript(restored, 1, 'contact').getInputTargetBlock('BODY').type, 'taas_sprite_next_costume');
  const other = ensureScript(B, restored, 2, 'contact', null, false, 1);
  assert.equal(other.getFieldValue('OWNER'), '2');
  assert.equal(other.getFieldValue('TARGET'), '1');
});

test('Исправление подписи старого проекта не переназначает его обработчики или монеты', t => {
  const ws = load(t, PRESETS.coins);
  const before = spriteModel(B, ws).plan;
  assert.equal(before.items[0].id, 0);
  assert.equal(ensureScript(B, ws, 0, 'contact'), undefined);
  assert.ok(editSprite(B, ws, before, { id: 0, kind: 'rename', name: 'Таас' }));
  const after = spriteModel(B, ws).plan;
  assert.equal(after.level.coins.length, 5);
  assert.equal(after.items[0].name, 'Таас');
  assert.equal(ws.getBlocksByType('taas_game_name').length, 1);
  assert.ok(editSprite(B, ws, after, { id: 0, kind: 'rename', name: 'Дьулус' }));
  assert.equal(ws.getBlocksByType('taas_game_name').length, 1);
  assert.ok(source(ws).includes('о.аат(0, "Дьулус")'));
});

test('Две лисы: своя шапка с dt, два владельца, без зарезервированной цели 0', t => {
  const ws = load(t, PRESETS.actors);
  const state = spriteModel(B, ws).plan;
  assert.deepEqual(state.items.map(o => [o.id, o.asset]), [[1, 'fox'], [2, 'snowfox']]);
  assert.deepEqual(state.level.coins, []);
  assert.ok(state.level.actors[0].hidden);
  const frame = ensureScript(B, ws, 2, 'frame');
  assert.equal(frame, findScript(ws, 2, 'frame'));
  assert.equal(ws.getBlocksByType('taas_sprite_frame').length, 2);
  const body = source(ws);
  assert.match(body, /үлэ спрайт_1_кадр\(dt\)/);
  assert.match(body, /о\.кадр\(2, спрайт_2_кадр\)/);
  assert.ok(body.includes('о.босхо()') && !body.includes('саҕырат'));
  const restored = load(t, readBundle(B, saveBundle(B, ws)));
  assert.equal(source(restored), body);
  assert.equal(findScript(restored, 2, 'frame').id, frame.id);
});

test('Общий сдвиг не добавляет игрока или монеты в новую сцену', t => {
  const ws = load(t, PRESETS.actors);
  const tick = ws.newBlock('taas_on_tick');
  const move = ws.newBlock('taas_game_move');
  tick.getInput('BODY').connection.connect(move.previousConnection);
  for (const explicit of [true, false]) {
    if (!explicit) ws.getBlocksByType('taas_game_blank')[0].dispose(true);
    const plan = spriteModel(B, ws).plan;
    assert.deepEqual(plan.items.map(o => o.id), [1, 2]);
    assert.deepEqual(plan.level.coins, []);
  }
});

test('Скрипты: отдельные функции, открытие без дубликата, общие блоки сохраняются', t => {
  const ws = load(t);
  const old = ws.getAllBlocks(false).map(b => b.id);
  const point = { x: 242, y: 112 };
  editSprite(B, ws, spriteModel(B, ws).plan, { kind: 'add', id: 2, asset: 'default', point });
  const click = ensureScript(B, ws, 2, 'click');
  const start = ensureScript(B, ws, 2, 'start');
  assert.equal(ensureScript(B, ws, 2, 'click'), click);
  assert.notEqual(start.id, click.id);
  const src = source(ws);
  assert.ok(src.includes('үлэ спрайт_2_баттаа() {\n    о.кистээ_мс(360)\n}\nо.баттаа(2, спрайт_2_баттаа)'));
  assert.ok(src.includes('о.саҕалаа(2, спрайт_2_саҕалаа)'));
  assert.ok(!src.includes('спрайт_0_'));
  const saved = saveBundle(B, ws);
  const copy = load(t, readBundle(B, saved));
  assert.equal(findScript(copy, 2, 'start').id, start.id);
  assert.equal(findScript(copy, 2, 'click').id, click.id);
  assert.equal(source(copy), src);
  assert.ok(old.every(id => copy.getBlockById(id)));
  assert.equal(ensureScript(B, ws, 17, 'click'), undefined);
});

test('Сообщения: имя не попадает в идентификатор, две шапки и стабильный экспорт', t => {
  const ws = load(t);
  const title = 'ключ "найден" \\ ☀';
  const send = ws.newBlock('taas_game_send');
  send.setFieldValue(title, 'SIGNAL');
  const first = ensureScript(B, ws, 0, 'receive');
  assert.equal(first.getFieldValue('SIGNAL'), title);
  const second = ws.newBlock('taas_sprite_receive');
  second.setFieldValue(title, 'SIGNAL');
  assert.equal(findScript(ws, 0, 'receive', first.id), second);
  assert.equal(findScript(ws, 0, 'receive', second.id), first);
  const generator = createTaasGenerator();
  const program = generateTaasProgram(ws, generator);
  const mapped = generateTaasProgram(ws, generator, ws.getAllBlocks(false), true);
  assert.equal(program.code, mapped.code);
  assert.ok(mapped.ranges.some(span => span.blockId === first.id));
  const quoted = JSON.stringify(title);
  assert.ok(program.code.includes('о.ыыт(' + quoted + ')'));
  for (const n of [1, 2]) {
    const name = 'спрайт_0_ыл_' + n;
    assert.ok(program.code.includes('үлэ ' + name + '()'));
    assert.ok(program.code.includes('о.ыл(0, ' + quoted + ', ' + name + ')'));
  }
  const restored = load(t, readBundle(B, saveBundle(B, ws)));
  assert.equal(source(restored), program.code);
  assert.equal(restored.getBlocksByType('taas_sprite_receive').length, 2);
});

test('Клик: видимый верхний спрайт, герой и монета перекрывают нижний даже без своих обработчиков', () => {
  const p = { x: 740, y: 284, inside: true };
  const lower = { x: 740, y: 284, id: 1 };
  const upper = { ...lower, id: 2 };
  const frame = {
    x: 500, y: 200, actors: { 1: { click: true } }, sprites: [lower, upper], coins: [],
  };
  const target = () => clickTarget(frame, p, () => null);
  assert.equal(target(), undefined);
  frame.actors[2] = { click: true };
  assert.equal(target(), 2);
  frame.actors[2].blink = true;
  assert.equal(target(), undefined);
  frame.actors[2] = { hidden: true };
  assert.equal(target(), 1);
  frame.coins.push({ x: p.x, y: p.y });
  assert.equal(target(), undefined);
  frame.x = p.x;
  frame.y = p.y;
  assert.equal(target(), undefined);
  frame.actors[0] = { click: true };
  assert.equal(target(), 0);
  p.inside = false;
  assert.equal(target(), undefined);
});
