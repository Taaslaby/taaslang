import test from 'node:test';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import * as Blockly from 'blockly';
import { PRESETS } from '../src/blockly/presets.js';
import { createRunSession } from '../src/runtime/session.js';
import { caption } from '../src/story/alaas.js';

globalThis.window = { Blockly };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
const { readBundle, saveBundle } = await import('../src/blockly/bundle.js');
registerTaasBlocks();

const fixture = file => readFileSync(new URL('../../examples/story/' + file, import.meta.url), 'utf8');
const sample = fixture('alaas.taasbundle');
const source = fixture('alaas.taas').replaceAll('\r\n', '\n');
function workspace(t, state = PRESETS.story) {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  Blockly.serialization.workspaces.load(state, ws);
  return ws;
}

test('Кэпсээн: набор и файл дают те же ветки, что запускает тест Rust', t => {
  const ws = workspace(t, readBundle(Blockly, sample));
  const gen = createTaasGenerator();
  assert.equal(ws.getAllBlocks(false).length, 8);
  const converted = JSON.parse(sample);
  converted.manifest.builtins[0] = 'оонньуу@2';
  assert.deepEqual(JSON.parse(saveBundle(Blockly, ws)), converted);
  assert.equal(generateTaasProgram(workspace(t), gen).code, source);
  assert.deepEqual(generateTaasProgram(ws, gen), { code: source, usesStory: true, usesGame: false });
  ws.newBlock('taas_on_tick'); // blank sheet's default empty hat
  assert.equal(generateTaasProgram(ws, gen).code, source);
  assert.equal(generateTaasProgram(ws, gen, ws.getAllBlocks(false), true).code, source);
});

test('Кэпсээн: изменённый текст и кавычки остаются данными, а не ключами перевода', t => {
  const ws = workspace(t, readBundle(Blockly, sample));
  const text = '«Ү» 🐮 "а" \\ 🌲';
  ws.getBlockById('alaas-3').setFieldValue(text, 'TEXT');
  const label = '<b>"А"</b>';
  ws.getBlockById('alaas-4').setFieldValue(label, 'LEFT');
  const restored = workspace(t, readBundle(Blockly, saveBundle(Blockly, ws)));
  const gen = createTaasGenerator();
  const { code } = generateTaasProgram(restored, gen, restored.getAllBlocks(false), true);
  assert.equal(code, generateTaasProgram(ws, gen).code);
  assert.ok(code.includes('к.эт(' + JSON.stringify(text) + ')'));
  assert.ok(code.includes('к.талыы(' + JSON.stringify(label) + ','));
  assert.equal(caption(text, 'ru'), text);
  assert.equal(caption(label, 'ru'), label);
});

test('Кэпсээн: v1 требует точного набора встроенных модулей, без внешнего фона', t => {
  const reject = (change, match = /bundleInvalid/) => {
    const file = JSON.parse(sample);
    change(file);
    assert.throws(() => readBundle(Blockly, JSON.stringify(file)), match);
  };
  reject(file => file.manifest.builtins.pop());
  reject(file => file.manifest.builtins[1] = 'кэпсээн@2');
  reject(file => file.manifest.assets.push('дьиэ.png'), /bundleExternal/);
  reject(file => file.workspace.blocks.blocks[0].inputs.BODY.block.fields.PLACE = 'other');
  const old = JSON.parse(saveBundle(Blockly, workspace(t, PRESETS.coins)));
  assert.deepEqual(old.manifest.builtins, ['оонньуу@2']);
  old.manifest.builtins.push('кэпсээн@1');
  assert.throws(() => readBundle(Blockly, JSON.stringify(old)), /bundleInvalid/);
});

test('Кэпсээн: без таймера, двойной выбор и ответ после перезапуска не меняют страницу', async () => {
  const calls = [], pages = [], errors = [];
  let release, turn = 0;
  const session = createRunSession({
    runtime: {
      async request(op, body) {
        calls.push([op, body]);
        if (op === 'storyStart') return { ok: true, turn: String(++turn) };
        if (op === 'storyNext') return new Promise(resolve => { release = resolve; });
        assert.equal(op, 'storyStop');
      },
    },
    clock: { setInterval: assert.fail },
    input: { enable: on => assert.equal(on, false) },
    stage: { story: { stop() {}, present: (page, choose) => pages.push({ page, choose }) } },
    output: { clear() {}, error: e => errors.push(e) }, status() {}, t: s => s,
  });
  const scene = { code: source, usesStory: true, usesGame: false };
  await session.run(scene);
  const old = pages[0].choose;
  const first = old('1');
  await old('2');
  assert.equal(session.playing(), false);
  assert.equal(session.busy(), true);
  session.stop();
  await session.run(scene);
  release({ ok: true, line: 'stale', done: true });
  await first;
  await old('1');
  assert.equal(pages.length, 2);
  assert.equal(pages.at(-1).page.turn, '2');
  const final = pages.at(-1).choose('2');
  release({ ok: true, line: 'home', done: true });
  await final;
  assert.equal(pages.at(-1).page.line, 'home');
  assert.equal(session.busy(), false);
  assert.deepEqual(calls.map(c => c[0]), ['storyStart', 'storyNext', 'storyStop', 'storyStart', 'storyNext']);
  assert.deepEqual(calls.filter(c => c[0] === 'storyNext').map(c => c[1]), ['1 1', '2 2']);
  await session.run({ ...scene, usesGame: true });
  assert.deepEqual(errors, ['storyMixed']);
  assert.equal(calls.length, 5);
});
