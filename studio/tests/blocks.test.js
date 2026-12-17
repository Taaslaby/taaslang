import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as Blockly from 'blockly';
import { BLOCK_PRESETS, PRESETS } from '../src/blockly/presets.js';

globalThis.window = { Blockly };
const { registerTaasBlocks, syncSakhaMorphology } = await import('../src/blockly/blocks.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
registerTaasBlocks();

function load(t, state) {
  const workspace = new Blockly.Workspace();
  t.after(() => workspace.dispose());
  Blockly.serialization.workspaces.load(state, workspace);
  return workspace;
}

function read(workspace) {
  const blocks = workspace.getAllBlocks(false);
  syncSakhaMorphology(workspace, blocks);
  return generateTaasProgram(workspace, createTaasGenerator(), blocks);
}

for (const [name, preset] of Object.entries(PRESETS)) {
  test(name + ': сохранение и загрузка сохраняют код и режим запуска', (t) => {
    const workspace = load(t, preset);
    const before = read(workspace);
    const saved = Blockly.serialization.workspaces.save(workspace);
    assert.deepEqual(read(load(t, saved)), before);
    assert.equal(before.usesGame, !['sakha_loop', 'lists', 'empty', 'music'].includes(name));
    if (name === 'empty') {
      assert.equal(before.code, '');
      assert.equal(workspace.getAllBlocks(false).length, 0);
    }
  });
}

test('Скорость меняет код, а сдвиг стека по горизонтали не меняет', (t) => {
  const ws = load(t, PRESETS.coins);
  const original = read(ws).code;
  assert.match(original, /баар түргэн = 170/);
  ws.getTopBlocks(true)[0].moveBy(20, 0);
  assert.equal(read(ws).code, original);
  const speed = ws.getBlocksByType('taas_number').find(b => b.getFieldValue('NUM') === 170);
  speed.setFieldValue(240, 'NUM');
  assert.equal(read(ws).code, original.replace('түргэн = 170', 'түргэн = 240'));
});

test('Суффикс диапазона совпадает на блоке и в исходнике', (t) => {
  const ws = load(t, PRESETS.sakha_loop);
  const range = ws.getBlocksByType('taas_for_range')[0];
  for (const [n, suffix] of [[2, '-ттэн'], [1, '-тэн'], [10, '-нан']]) {
    range.getInputTargetBlock('FROM').setFieldValue(n, 'NUM');
    const { code } = read(ws);
    assert.equal(range.getFieldValue('CASE_LABEL'), suffix);
    assert.ok(code.includes('иһигэр ' + n + suffix + ' 6 дылы'));
  }
});

// Coin levels are composed from objects: a tag, a contact hat on that tag and
// a deletion of the touched object. No player or pickup type in the core.
test('Прыжок и большой мир: монеты — объекты с меткой, касание удаляет другой объект', (t) => {
  const jump = read(load(t, PRESETS.jump)).code;
  for (const line of ['о.спрайт(1, "fox", 50, 150)', 'о.физика(1, 900)', 'о.спрайт(4, "coin", 365, 95)',
    'о.бэлиэ(4, "монета")', 'о.ыстан(640)', 'о.сот(о.атына())', 'о.таарыйдаҕына(1, "монета", спрайт_1_таарыйдаҕына_монета)',
    'о.ахсаана("монета") == 0']) {
    assert.ok(jump.includes(line), line + '\n' + jump);
  }
  const world = read(load(t, PRESETS.world)).code;
  for (const line of ['о.эйгэ(1280, 480)', 'о.камера_батыс(1)', 'о.спрайт(5, "coin", 1170, 240)']) {
    assert.ok(world.includes(line), line + '\n' + world);
  }
  assert.ok(!/о\.(таас|монета|сцена|кураанах|ахсаан)\(/.test(jump + world));
});

test('Палитра и генератор совпадают с описанием модуля оонньуу', async (t) => {
  const { default: api } = await import('../src/modules/game.json', { with: { type: 'json' } });
  const { TOOLBOX } = await import('../src/blockly/blocks.js');
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  const generator = createTaasGenerator();
  const palette = TOOLBOX.contents.flatMap(category => category.contents.map(c => c.type));
  assert.equal(api.exports.length, 98);
  const registrations = api.exports.filter(cmd => !cmd.block);
  assert.deepEqual(registrations.map(cmd => [cmd.name, cmd.arity]), [
    ['каарта', 2],
    ['параллакс', 5],
    ['кадр_анимации', 4],
    ['бөрүө_түһэр', 0],
    ['бөрүө_көтөх', 0],
    ['бөрүө_өҥ', 1],
    ['бөрүө_халыҥ', 1],
    ['бөрүө_ыраастаа', 0],
  ]);
  const visible = api.exports.filter(cmd => cmd.block);
  assert.equal(visible.length, 90);
  assert.ok(visible.some(c => c.block.id === 'taas_sprite_animation' && c.args[0].slot === 'ANIMATION'));
  assert.ok(visible.some(c => c.block.id === 'taas_sprite_animation_stop' && !c.arity));
  assert.ok(visible.some(c => c.block.id === 'taas_game_physics' && c.args[0].slot === 'OWNER'
    && c.args[1].slot === 'G' && c.args[1].default === '900'));
  assert.ok(visible.some(c => c.block.id === 'taas_game_name' && c.args[1].slot === 'LABEL'));
  assert.ok(visible.some(c => c.block.id === 'taas_game_pair' && c.result === 'boolean'));
  assert.ok(visible.some(c => c.block.id === 'taas_sprite_contact' && c.args[2].type === 'callback'));
  assert.ok(visible.some(c => c.block.id === 'taas_game_clone' && c.name === 'хос_оҥор'
    && c.result === 'handle' && c.block.statement));
  assert.ok(!visible.some(c => ['taas_game_hero', 'taas_game_coin', 'taas_game_blank', 'taas_game_score'].includes(c.block.id)));
  assert.ok(visible.some(c => c.block.id === 'taas_sprite_frame' && c.name === 'кадр'
    && c.args[1].type === 'callback' && c.args[1].arity === 1));
  assert.ok(visible.some(c => c.block.id === 'taas_game_costume' && c.name === 'ойуу_эп'));
  assert.ok(visible.some(c => c.block.id === 'taas_sprite_wear' && c.name === 'ойуу_тал'));
  assert.ok(visible.some(c => c.block.id === 'taas_sprite_next_costume' && c.name === 'кэлэр_ойуу'));
  assert.ok(visible.some(c => c.block.id === 'taas_sprite_wait' && c.name === 'күүт'
    && c.block.category === 'control' && c.args[0].default === '0.5'));
  assert.ok(visible.some(c => c.block.id === 'taas_game_send' && c.name === 'ыыт'));
  assert.ok(visible.some(c => c.block.id === 'taas_sprite_receive' && c.name === 'ыл'));
  assert.ok(visible.some(c => c.block.id === 'taas_game_background' && c.name === 'фон'));
  assert.equal(new Set(visible.map(e => e.block.id)).size, visible.length);
  for (const item of visible) {
    assert.equal(item.args.length, item.arity);
    assert.ok(item.labels.sah && item.labels.ru);
    assert.ok(palette.includes(item.block.id));
    const b = ws.newBlock(item.block.id);
    generator.taasHoisted = [];
    const code = generator.blockToCode(b);
    if (item.args.some(arg => arg.type === 'callback')) {
      assert.ok(b.getInput('BODY'));
      if (item.block.statement) {
        assert.ok(code.startsWith('о.' + item.name + '('));
        assert.ok(generator.taasHoisted.length === 1 && generator.taasHoisted[0].startsWith('үлэ '));
        assert.ok(b.previousConnection && b.nextConnection);
      } else {
        assert.ok(code.startsWith('үлэ ') && code.includes('\nо.' + item.name + '('));
        assert.ok(!b.previousConnection && !b.nextConnection);
      }
    } else {
      assert.ok((Array.isArray(code) ? code[0] : code).startsWith('о.' + item.name + '('));
    }
  }
});

const { saveBundle, readBundle, MAX_BYTES } = await import('../src/blockly/bundle.js');
const { previewLevel } = await import('../src/game/preview.js');

test('Bundle v1 хранит блоки и раскладку, не копию кода или состояние игры', t => {
  for (const preset of Object.values(PRESETS)) {
    const ws = load(t, preset);
    if (preset === PRESETS.empty) assert.equal(ws.getTopBlocks(true).length, 0);
    else ws.getTopBlocks(true)[0].moveBy(48, 24);
    const before = read(ws);
    const text = saveBundle(Blockly, ws);
    const file = JSON.parse(text);
    assert.deepEqual(Object.keys(file), ['manifest', 'workspace']);
    assert.equal(file.manifest.sourceOfTruth, 'blockly');
    assert.equal(file.manifest.entry, 'workspace');
    const restored = load(t, readBundle(Blockly, text));
    assert.deepEqual(read(restored), before);
    assert.deepEqual(JSON.parse(saveBundle(Blockly, restored)), file);
  }
});

test('Bundle v1 восстанавливает пустой проект и изменённый уровень без запуска', t => {
  const ws = load(t, BLOCK_PRESETS.world);
  ws.getBlocksByType('taas_game_world')[0].getInputTargetBlock('WIDTH').setFieldValue(1440, 'NUM');
  const state = readBundle(Blockly, saveBundle(Blockly, ws));
  const preview = previewLevel(state);
  assert.deepEqual(preview.world, { width: 1440, height: 480 });
  assert.deepEqual(preview.camera, { x: 0, y: 90, width: 420, height: 300 });
  assert.equal(preview.objects.filter(o => o.costume === 'coin').length, 4);
  ws.clear();
  const empty = readBundle(Blockly, saveBundle(Blockly, ws));
  assert.equal(empty.blocks.blocks.length, 0);
});

test('Bundle v1 отказывает до замены проекта: лимиты, версия, данные и неподдержанные блоки', t => {
  const ws = load(t, BLOCK_PRESETS.world);
  const before = saveBundle(Blockly, ws);
  for (const change of [
    f => { f.manifest.version++; },
    f => { f.manifest.entry = '../workspace'; },
    f => { f.manifest.sourceOfTruth = 'taas'; },
    f => { f.manifest.assets = ['texture.png']; },
    f => { f.manifest.modules = ['икки.taasm']; },
    f => { f.source = 'суруй(99)'; },
    (_, b) => { b[0].x = '2'; },
    (_, b) => { b[0].id = b[1].id; },
    (_, b) => { b[0].type = 'taas_compiled:икки:иккилээ'; },
    (_, b) => { b[0].inputs.BODY.block.type = 'not_a_block'; },
    (_, b) => { b[0].inputs.BODY.block.inputs.WIDTH.block.fields.NUM = 'not-a-number'; },
    (_, b) => { b[0].inputs.BODY.block.inputs.BAD_SLOT = { block: { type: 'taas_number', id: 'bad' } }; },
    (_, b) => { b[0].extraState = {}; },
    (_, b) => {
      let block = b[0];
      for (let i = 0; i < 100; i++) {
        block.next = { block: { type: 'taas_print', id: 'p' + i } };
        block = block.next.block;
      }
    },
    (_, b) => {
      for (let i = 0; i < 513; i++) b.push({ type: 'taas_print', id: 'n' + i, x: i, y: 80 });
    },
  ]) {
    const f = JSON.parse(before);
    change(f, f.workspace.blocks.blocks);
    assert.throws(() => readBundle(Blockly, JSON.stringify(f)), /bundle/);
    assert.equal(saveBundle(Blockly, ws), before);
  }
  assert.throws(() => readBundle(Blockly, '{'), /bundleInvalid/);
  assert.throws(() => readBundle(Blockly, 'й'.repeat(MAX_BYTES / 2 + 1)), /bundleLarge/);
  assert.ok(Blockly.Events.isEnabled());
});

test('Встроенные костюмы: один список в Rust (game.json) и в выпадающих списках Studio', async () => {
  const { default: api } = await import('../src/modules/game.json', { with: { type: 'json' } });
  const { BUILTIN_COSTUMES } = await import('../src/blockly/asset-fields.js');
  assert.deepEqual(BUILTIN_COSTUMES.map(([, id]) => id), api.costumes.map(c => c.id));
  assert.deepEqual(BUILTIN_COSTUMES.map(([label]) => label), api.costumes.map(c => c.sah));
});
