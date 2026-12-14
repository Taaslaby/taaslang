import assert from 'node:assert/strict';
import test from 'node:test';
import * as Blockly from 'blockly';

globalThis.window = { Blockly };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { saveBundle, readBundle } = await import('../src/blockly/bundle.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
registerTaasBlocks();

import { demoState } from './fixtures/functions.js';

function load(t, snapshot = demoState()) {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  Blockly.serialization.workspaces.load(snapshot, ws);
  return ws;
}

const generate = ws => generateTaasProgram(ws, createTaasGenerator(), ws.getAllBlocks(false), true);
const flush = () => new Promise(resolve => setTimeout(resolve, 20));

test('Functions: zero, legacy one, ordered two and statement three survive v1 export/load', t => {
  const ws = load(t);
  const a = generate(ws);
  assert.match(a.code, /суруй\(f\(7, 2\)\)/u);
  assert.match(a.code, /суруй\(f\(2, 7\)\)/u);
  assert.match(a.code, /суруй\(z\(\)\)/u);
  assert.match(a.code, /суруй\(legacy\(13\)\)/u);
  assert.match(a.code, /announce\(3, 5, 2\)\n/u);
  assert.deepEqual(a.callIssues, []);
  const after = load(t, readBundle(Blockly, saveBundle(Blockly, ws)));
  assert.equal(generate(after).code, a.code);
  assert.equal(after.getBlockById('legacy').getInputTargetBlock('ARG').getFieldValue('NUM'), 13);
  assert.equal(after.getBlockById('legacy').getField('ARITY').isSerializable(), false);
  assert.equal(after.getBlockById('f1').getInputTargetBlock('ARG2').getFieldValue('NUM'), 2);
});

test('Functions: connected sockets cannot be discarded; resize round trips with Undo/Redo', async t => {
  const ws = load(t);
  await flush();
  ws.clearUndo();
  const b = ws.getBlockById('f1');
  const first = b.getInputTargetBlock('ARG'), second = b.getInputTargetBlock('ARG2');
  b.setFieldValue('1', 'ARITY');
  assert.equal(b.getFieldValue('ARITY'), '2');
  assert.equal(b.getInputTargetBlock('ARG2'), second);
  b.setFieldValue('3', 'ARITY');
  assert.ok(b.getInput('ARG3'));
  assert.equal(b.getInputTargetBlock('ARG'), first);
  await flush();
  ws.undo(false);
  assert.equal(b.getInput('ARG3'), null);
  ws.undo(true);
  assert.ok(b.getInput('ARG3'));
  const argId = first.id;
  b.setFieldValue('other', 'NAME');
  assert.equal(b.getInputTargetBlock('ARG').id, argId);
});

test('Functions: signature changes flag the right calls, positional holes do not shift arguments', t => {
  const ws = load(t);
  const def = ws.getBlockById('fn2');
  def.setFieldValue('a,b,c', 'PARAMS');
  const flagged = generate(ws).callIssues;
  assert.deepEqual(flagged.map(x => x.blockId).sort(), ['f1', 'f2']);
  assert.deepEqual(flagged[0].values, { name: 'f', expected: 3, actual: 2 });
  const a = ws.getBlockById('f1');
  a.getInput('ARG').connection.disconnect();
  assert.match(generate(ws).code, /f\(суох, 2\)/u);
  assert.ok(generate(ws).callIssues.some(x => x.hint === 'checkCallHole' && x.blockId === 'f1'));
});
