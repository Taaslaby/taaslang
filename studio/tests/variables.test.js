import test from 'node:test';
import assert from 'node:assert/strict';
import * as Blockly from 'blockly';

globalThis.window = { Blockly };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
const { saveBundle, prepareProject } = await import('../src/blockly/bundle.js');
const {
  buildVariablesFlyout,
  createVariableBlock,
  deleteVariable,
  renameVariable,
  toggleVariableWatcher,
  validateVarName,
  watchedVariables,
  workspaceVariables,
} = await import('../src/blockly/variables.js');

registerTaasBlocks();

test('validateVarName accepts Sakha/Cyrillic/Latin identifiers and rejects keywords and duplicates', () => {
  const existing = new Set(['очко', 'түргэн']);
  assert.equal(validateVarName('балл', existing), null);
  assert.equal(validateVarName('күүс_1', existing), null);
  assert.equal(validateVarName('clockFrame', existing), null);
  assert.equal(validateVarName('', existing), 'varErrEmpty');
  assert.equal(validateVarName('1abc', existing), 'varErrIdent');
  assert.equal(validateVarName('a b', existing), 'varErrIdent');
  assert.equal(validateVarName('баар', existing), 'varErrReserved');
  assert.equal(validateVarName('өскөтүн', existing), 'varErrReserved');
  assert.equal(validateVarName('очко', existing), 'varErrExists');
  assert.equal(validateVarName('очко', existing, 'очко'), null);
});

test('Scratch-style create, watch, rename, delete and Undo produce valid Taas code and v1 bundle', async t => {
  const ws = new Blockly.Workspace();
  t.after(async () => {
    await new Promise(r => setTimeout(r, 0));
    ws.dispose();
  });
  const g = createTaasGenerator();

  const start = ws.newBlock('taas_on_start');
  start.moveBy(20, 20);
  createVariableBlock(Blockly, ws, 'очко', '0');
  createVariableBlock(Blockly, ws, 'күүс', '12');
  createVariableBlock(Blockly, ws, 'табаардар', '__list__');

  const vars = workspaceVariables(ws);
  assert.deepEqual(vars.map(v => [v.name, v.isList]), [
    ['очко', false],
    ['күүс', false],
    ['табаардар', true],
  ]);

  const flyout = buildVariablesFlyout(ws, k => k);
  const pills = flyout.filter(i => i.kind === 'block' && i.type === 'taas_var_get').map(i => i.fields?.NAME);
  assert.deepEqual(pills, ['очко', 'күүс', 'табаардар']);

  // Stage watcher adds a real HUD text block in `хас кадр аайы` and compiles cleanly.
  assert.equal(toggleVariableWatcher(Blockly, ws, 'очко'), true);
  assert.equal(watchedVariables(ws).has('очко'), true);
  const { code: withWatch } = generateTaasProgram(ws, g);
  assert.match(withWatch, /баар очко = 0/);
  assert.match(withWatch, /баар табаардар = \[\]/);
  assert.match(withWatch, /о\.худ_суруй\("var_очко", т"очко: \{очко\}", 16, 16\)/);

  // Portable v1 bundle stays valid with zero format changes!
  const bundleText = saveBundle(Blockly, ws);
  await assert.doesNotReject(() => prepareProject(Blockly, bundleText));

  // Rename updates declarations, usages AND stage watcher atomically in one Undo step.
  await new Promise(r => setTimeout(r, 0));
  renameVariable(Blockly, ws, 'очко', 'балл');
  await new Promise(r => setTimeout(r, 0));
  assert.equal(watchedVariables(ws).has('балл'), true);
  assert.equal(watchedVariables(ws).has('очко'), false);
  const { code: renamed } = generateTaasProgram(ws, g);
  assert.match(renamed, /баар балл = 0/);
  assert.match(renamed, /о\.худ_суруй\("var_балл", т"балл: \{балл\}", 16, 16\)/);

  // Undo reverts the rename completely in a single step!
  ws.undo(false);
  await new Promise(r => setTimeout(r, 0));
  assert.equal(watchedVariables(ws).has('очко'), true);
  assert.match(generateTaasProgram(ws, g).code, /баар очко = 0/);

  // Unwatch removes the HUD watcher cleanly; delete removes the variable cleanly.
  assert.equal(toggleVariableWatcher(Blockly, ws, 'очко'), false);
  assert.equal(watchedVariables(ws).has('очко'), false);
  deleteVariable(Blockly, ws, 'күүс', true);
  assert.deepEqual(workspaceVariables(ws).map(v => v.name), ['очко', 'табаардар']);
});
