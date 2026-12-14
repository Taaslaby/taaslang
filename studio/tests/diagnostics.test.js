import test from 'node:test';
import assert from 'node:assert/strict';
import * as Blockly from 'blockly';
import { PRESETS } from '../src/blockly/presets.js';
import { blockAt } from '../src/blockly/source-map.js';
import { createChecker } from '../src/diagnostics/checker.js';

globalThis.window = { Blockly };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
registerTaasBlocks();

function load(t, source) {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  Blockly.serialization.workspaces.load(source, ws);
  return ws;
}

function read(ws) {
  const gen = createTaasGenerator();
  const program = generateTaasProgram(ws, gen, ws.getAllBlocks(false), true);
  assert.equal(program.code, generateTaasProgram(ws, gen).code, 'карта не меняет экспорт');
  return program;
}

test('Диагностика: вложенные диапазоны UTF-8 не меняют код ни одного примера', t => {
  for (const preset of Object.values(PRESETS)) {
    const ws = load(t, preset);
    const { code, ranges, ignored } = read(ws);
    assert.deepEqual(ignored, []);
    const bytes = Buffer.from(code);
    for (const { blockId, startByte, endByte } of ranges) {
      assert.ok(ws.getBlockById(blockId));
      assert.ok(startByte < endByte && endByte <= bytes.length);
      new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(startByte, endByte));
    }
  }
});

test('Диагностика: одинаковые выражения указывают на свои ID, текст не создаёт служебных меток', t => {
  const ws = load(t, PRESETS.empty);
  const show = text => ({ type: 'taas_print', inputs: { VAL: { block: text } } });
  const str = text => ({ type: 'taas_text', fields: { TEXT: text } });
  const first = show(str('\0-\0🙂 үө \0' + '0\0'));
  const child = name => ({ type: 'taas_func_call', id: name, fields: { NAME: 'арай' } });
  const second = show({ type: 'taas_arith', inputs: {
    A: { block: child('left-call') }, B: { block: child('right-call') },
  } });
  first.next = { block: second };
  Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 10, y: 1, inputs: { BODY: { block: first } } },
    { ...str('unused'), id: 'unplugged', x: 10, y: 110 },
  ] } }, ws);
  const { code, ranges, ignored } = read(ws);
  const bytes = Buffer.from(code);
  assert.ok(code.includes('\0-\0🙂 үө \0' + '0\0'));
  assert.ok(!code.includes('unused'));
  assert.deepEqual(ignored, ['unplugged']);
  assert.equal(blockAt(ranges, bytes.indexOf('арай')), 'left-call');
  assert.equal(blockAt(ranges, bytes.lastIndexOf('арай')), 'right-call');
  assert.equal(blockAt(ranges, null), null);
  assert.equal(blockAt(ranges, bytes.indexOf('арай') + 1), 'left-call');
});

test('Диагностика: дождаться отпускания мыши и игнорировать поздний ответ старой ревизии', async () => {
  const pending = new Map(), requests = [], published = [];
  let moving = true, seq = 0;
  const clock = {
    setTimeout(fn) { pending.set(++seq, fn); return seq; },
    clearTimeout(id) { pending.delete(id); },
  };
  function advance() {
    assert.equal(pending.size, 1);
    const [[id, fn]] = pending;
    pending.delete(id);
    return fn();
  }

  const checker = createChecker({
    clock, dragging: () => moving,
    request: (code, signal) => new Promise(resolve => requests.push({ signal, resolve, code })),
    publish: (rows, busy) => { if (!busy) published.push(rows); },
  });
  const snapshot = blockId => ({ code: 'баар арай = 1', ignored: [],
    ranges: [{ startByte: 0, endByte: 20, blockId }] });
  checker.update(snapshot('initial'));
  checker.update(snapshot('previous'));
  await advance();
  assert.equal(requests.length, 0);
  moving = false;
  const old = advance();
  checker.update(snapshot('current'));
  assert.ok(requests[0].signal.aborted);
  const current = advance();
  const response = { diagnostics: [{ startByte: 9, message: 'ошибка' }] };
  requests[1].resolve(response);
  await current;
  assert.equal(published.at(-1)[0].blockId, 'current');
  checker.update({ code: '', ranges: [], ignored: [] });
  assert.deepEqual(published.at(-1), []);
  const length = published.length;
  requests[0].resolve(response);
  await old;
  assert.equal(published.length, length);
  assert.equal(requests.length, 2);
});
