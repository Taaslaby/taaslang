import test from 'node:test';
import assert from 'node:assert/strict';
import * as B from 'blockly';
import { BLOCK_PRESETS, PRESETS } from '../src/blockly/presets.js';
import { connectMedia, ensureScript, findScript, mediaScripts } from '../src/blockly/sprite-events.js';
import { useAssets } from '../src/blockly/asset-fields.js';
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
  const ws = load(t, BLOCK_PRESETS.bodies);
  const model = () => spriteModel(B, ws).plan;
  const before = model();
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
  const ws = load(t, BLOCK_PRESETS.actors);
  const original = spriteModel(B, ws).plan;
  assert.ok(editSprite(B, ws, original, { kind: 'physics', id: 2, enabled: true }));
  const updated = spriteModel(B, ws).plan;
  assert.deepEqual(updated.items.map(o => [o.id, o.gravity ?? 0]), [[1, 0], [2, 900]]);
  assert.equal(ws.getBlocksByType('taas_game_physics').length, 1);
  assert.ok(source(ws).includes('о.физика(2, 900)'));
});

test('Контакт: имя, два стабильных номера и один и тот же обработчик после сохранения', t => {
  const ws = load(t, PRESETS.meet);
  const model = () => spriteModel(B, ws).plan;
  const before = model();
  assert.deepEqual(before.items.map(o => [o.id, o.name]), [[1, 'Саһыл'], [2, 'Харыйа']]);
  const contact = ensureScript(B, ws, 1, 'contact', null, false, 2);
  assert.equal(contact.getFieldValue('TARGET'), '2');
  const code = source(ws);
  assert.match(code, /о\.таарыйдаҕына\(1, 2, спрайт_1_таарыйдаҕына_2\)/);
  assert.ok(code.includes('о.таарыйсаллар(1, 2)'));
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

test('Монеты — обычные объекты: имя игрока меняется одним блоком, номера и метки остаются', t => {
  const ws = load(t, BLOCK_PRESETS.coins);
  const before = spriteModel(B, ws).plan;
  assert.deepEqual(before.items.map(o => o.id), [1, 2, 3, 4, 5, 6]);
  assert.deepEqual(before.items.filter(o => o.tags?.includes('монета')).map(o => o.id), [2, 3, 4, 5, 6]);
  assert.equal(ensureScript(B, ws, 0, 'contact'), undefined);
  assert.ok(editSprite(B, ws, before, { id: 1, kind: 'rename', name: 'Таас' }));
  const after = spriteModel(B, ws).plan;
  assert.equal(after.items[0].name, 'Таас');
  assert.equal(ws.getBlocksByType('taas_game_name').length, 1);
  assert.ok(editSprite(B, ws, after, { id: 1, kind: 'rename', name: 'Дьулус' }));
  assert.equal(ws.getBlocksByType('taas_game_name').length, 1);
  assert.ok(source(ws).includes('о.аат(1, "Дьулус")'));
  assert.ok(source(ws).includes('о.таарыйдаҕына(1, "монета", спрайт_1_таарыйдаҕына_монета)'));
});

test('Две лисы: своя шапка с dt, два владельца, без зарезервированной цели 0', t => {
  const ws = load(t, PRESETS.actors);
  const state = spriteModel(B, ws).plan;
  assert.deepEqual(state.items.map(o => [o.id, o.asset]), [[1, 'fox'], [2, 'snowfox']]);
  const frame = ensureScript(B, ws, 2, 'frame');
  assert.equal(frame, findScript(ws, 2, 'frame'));
  assert.equal(ws.getBlocksByType('taas_sprite_frame').length, 2);
  const body = source(ws);
  assert.match(body, /үлэ спрайт_1_кадр\(dt\)/);
  assert.match(body, /о\.кадр\(2, спрайт_2_кадр\)/);
  assert.ok(!body.includes('саҕырат') && !body.includes('кураанах'));
  const restored = load(t, readBundle(B, saveBundle(B, ws)));
  assert.equal(source(restored), body);
  assert.equal(findScript(restored, 2, 'frame').id, frame.id);
});

test('Общий сдвиг не добавляет игрока или монеты в новую сцену', t => {
  const ws = load(t, PRESETS.actors);
  const tick = ws.newBlock('taas_on_tick');
  const move = ws.newBlock('taas_game_move');
  tick.getInput('BODY').connection.connect(move.previousConnection);
  {
    const plan = spriteModel(B, ws).plan;
    assert.deepEqual(plan.items.map(o => o.id), [1, 2]);
    assert.ok(source(ws).includes('о.кадр(0, сцена_кадр)'));
  }
});

test('Скрипты: отдельные функции, открытие без дубликата, общие блоки сохраняются', t => {
  const ws = load(t);
  const old = ws.getAllBlocks(false).map(b => b.id);
  const point = { x: 242, y: 112 };
  editSprite(B, ws, spriteModel(B, ws).plan, { kind: 'add', id: 7, asset: 'default', point });
  const click = ensureScript(B, ws, 7, 'click');
  const start = ensureScript(B, ws, 7, 'start');
  assert.equal(ensureScript(B, ws, 7, 'click')?.id, click.id);
  assert.notEqual(start.id, click.id);
  const src = source(ws);
  assert.ok(src.includes('үлэ спрайт_7_баттаа() {\n    о.кистээ_мс(360)\n}\nо.баттаа(7, спрайт_7_баттаа)'));
  assert.ok(src.includes('о.саҕалаа(7, спрайт_7_саҕалаа)'));
  assert.ok(!src.includes('спрайт_0_'));
  const saved = saveBundle(B, ws);
  const copy = load(t, readBundle(B, saved));
  assert.equal(findScript(copy, 7, 'start').id, start.id);
  assert.equal(findScript(copy, 7, 'click').id, click.id);
  assert.equal(source(copy), src);
  assert.ok(old.every(id => copy.getBlockById(id)));
  assert.equal(ensureScript(B, ws, 257, 'click'), undefined);
});

test('Сообщения: имя не попадает в идентификатор, две шапки и стабильный экспорт', t => {
  const ws = load(t);
  const title = 'ключ "найден" \\ ☀';
  const send = ws.newBlock('taas_game_send');
  send.setFieldValue(title, 'SIGNAL');
  const first = ensureScript(B, ws, 1, 'receive');
  assert.equal(first.getFieldValue('SIGNAL'), title);
  const second = ws.newBlock('taas_sprite_receive');
  second.setFieldValue(title, 'SIGNAL');
  second.setFieldValue('1', 'OWNER');
  assert.equal(findScript(ws, 1, 'receive', first.id)?.id, second.id);
  assert.equal(findScript(ws, 1, 'receive', second.id)?.id, first.id);
  const generator = createTaasGenerator();
  const program = generateTaasProgram(ws, generator);
  const mapped = generateTaasProgram(ws, generator, ws.getAllBlocks(false), true);
  assert.equal(program.code, mapped.code);
  assert.ok(mapped.ranges.some(span => span.blockId === first.id));
  const quoted = JSON.stringify(title);
  assert.ok(program.code.includes('о.ыыт(' + quoted + ')'));
  for (const n of [1, 2]) {
    const name = 'спрайт_1_ыл_' + n;
    assert.ok(program.code.includes('үлэ ' + name + '()'));
    assert.ok(program.code.includes('о.ыл(1, ' + quoted + ', ' + name + ')'));
  }
  const restored = load(t, readBundle(B, saveBundle(B, ws)));
  assert.equal(source(restored), program.code);
  assert.equal(restored.getBlocksByType('taas_sprite_receive').length, 2);
});

test('Клик: видимый верхний объект перекрывает нижний даже без своего обработчика', () => {
  const p = { x: 740, y: 284, inside: true };
  const lower = { x: 740, y: 284, id: 1, click: true, visible: true };
  const upper = { ...lower, id: 2, click: false };
  const frame = { objects: [lower, upper] };
  const target = () => clickTarget(frame, p, () => null);
  assert.equal(target(), undefined);
  upper.click = true;
  assert.equal(target(), 2);
  upper.blink = true;
  assert.equal(target(), undefined);
  upper.visible = false;
  assert.equal(target(), 1);
  p.inside = false;
  assert.equal(target(), undefined);
});

test('Метка в настройке не опустошает дерево сцены; каждая команда классифицирована', async t => {
  const ws = load(t, BLOCK_PRESETS.actors);
  const before = spriteModel(B, ws).plan.items.map(o => o.id);
  assert.deepEqual(before, [1, 2]);
  const [start] = ws.getBlocksByType('taas_on_start');
  const collector = ws.newBlock('taas_game_tag');
  collector.setFieldValue('1', 'OWNER');
  let last = start.getInputTargetBlock('BODY');
  while (last.getNextBlock()) last = last.getNextBlock();
  last.nextConnection.connect(collector.previousConnection);
  assert.ok(source(ws).includes('о.бэлиэ(1, "монета")'));
  assert.deepEqual(spriteModel(B, ws).plan.items.map(o => o.id), before);

  const { PREVIEW_STATIC, PREVIEW_DYNAMIC } = await import('../src/game/preview.js');
  const { default: api } = await import('../src/modules/game.json', { with: { type: 'json' } });
  const HIDDEN_HOST = new Set(['каарта', 'параллакс', 'кадр_анимации', 'бөрүө_түһэр', 'бөрүө_көтөх', 'бөрүө_өҥ', 'бөрүө_халыҥ', 'бөрүө_ыраастаа']);
  for (const cmd of api.exports) {
    if (!cmd.block) { assert.ok(HIDDEN_HOST.has(cmd.name), cmd.name); continue; }
    if ((cmd.result !== 'void' && !cmd.block.statement) || cmd.args.some(a => a.type === 'callback')) continue;
    assert.ok(PREVIEW_STATIC.has(cmd.block.id) !== PREVIEW_DYNAMIC.has(cmd.block.id),
      cmd.block.id + ': добавьте в PREVIEW_STATIC или PREVIEW_DYNAMIC (studio/src/game/preview.js)');
  }
});

test('Бандл: объекты за старым пределом №32 сохраняются, №257 и костюм сцены — нет', t => {
  const ws = load(t, BLOCK_PRESETS.actors);
  const plan = spriteModel(B, ws).plan;
  for (let id = 3; id <= 40; id++) {
    assert.ok(editSprite(B, ws, spriteModel(B, ws).plan, { kind: 'add', id, asset: 'default', point: { x: 50, y: 50 } }));
  }
  assert.ok(editSprite(B, ws, spriteModel(B, ws).plan, { kind: 'add-costume', id: 40, asset: 'fox' }));
  const text = saveBundle(B, ws);
  const restored = load(t, readBundle(B, text));
  assert.equal(spriteModel(B, restored).plan.items.length, 40);
  assert.ok(source(restored).includes('о.ойуу_эп(40, "fox")'));
  for (const [type, key, value] of [['taas_game_sprite', 'INDEX', '257'], ['taas_game_costume', 'OWNER', '0']]) {
    const bad = JSON.parse(text);
    let b = bad.workspace.blocks.blocks.find(x => x.type === 'taas_on_start').inputs.BODY.block;
    while (b.type !== type) b = b.next.block;
    b.fields[key] = value;
    assert.throws(() => readBundle(B, JSON.stringify(bad)), /bundle/);
  }
  assert.ok(plan);
});

test('Вставка медиа принимает только выбранную активную шапку нужного события', t => {
  const ws = load(t, {});
  const wav = { id: 'wav_0123456789abcdef', name: 'WAV' };
  const anim = { id: 'anim_0123456789abcdef', name: 'Клип' };
  useAssets(ws, {
    media: [wav, anim],
    findMedia(id) {
      const record = this.media.find(record => record.id === id);
      return record && { record };
    },
  });
  const a = ensureScript(B, ws, 1, 'click', null, true);
  const b = ensureScript(B, ws, 2, 'click', null, true);
  const start = ensureScript(B, ws, 2, 'start');
  const current = () => B.serialization.workspaces.save(ws);
  const before = current();
  assert.deepEqual(mediaScripts(ws, 2, 'click').map(row => row.hat), [b]);
  for (const scriptId of [a.id, start.id, 'missing', null]) {
    assert.throws(() => connectMedia(B, ws, { owner: 2, event: 'click', scriptId }, wav.id), /mediaInsertStale/);
  }
  assert.throws(() => connectMedia(B, ws, { owner: 2, event: 'click', scriptId: b.id }, 'wav_0000000000000000'), /mediaMissing/);
  assert.deepEqual(current(), before);
  const sound = connectMedia(B, ws, { owner: 2, event: 'click', scriptId: b.id }, wav.id);
  assert.equal(sound.getRootBlock(), b);
  assert.equal(sound.getFieldValue('SOUND'), wav.id);
  assert.equal(a.getInputTargetBlock('BODY'), null);

  b.setDisabledReason(true, 'MANUALLY_DISABLED');
  const disabled = current();
  assert.equal(mediaScripts(ws, 2, 'click')[0].accepts, false);
  assert.throws(() => connectMedia(B, ws, { owner: 2, event: 'click', scriptId: b.id }, anim.id), /mediaInsertStale/);
  assert.deepEqual(current(), disabled);
  const clip = connectMedia(B, ws, { owner: 2, event: 'click', scriptId: null }, anim.id);
  assert.notEqual(clip.getRootBlock().id, b.id);
  assert.equal(clip.getRootBlock().type, 'taas_sprite_click');
  assert.equal(clip.getRootBlock().getFieldValue('OWNER'), '2');
  assert.equal(clip.getFieldValue('ANIMATION'), anim.id);
  assert.equal(b.getInputTargetBlock('BODY'), sound);
});
