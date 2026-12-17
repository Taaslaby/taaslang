import assert from 'node:assert/strict';
import test from 'node:test';
import * as Blockly from 'blockly';

globalThis.window = { Blockly };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { saveBundle, readBundle } = await import('../src/blockly/bundle.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
const {
  activeFolderOf,
  assignBlockToFolder,
  checkFolders,
  createFolder,
  deleteFolder,
  ensureBlockVisible,
  folderCounts,
  folderOfBlock,
  foldersOf,
  renameFolder,
  setActiveFolder,
  validateFolderName,
} = await import('../src/blockly/folders.js');
const { scriptOutline } = await import('../src/blockly/script-index.js');

registerTaasBlocks();

const flush = () => new Promise(resolve => setTimeout(resolve, 25));
const gen = ws => generateTaasProgram(ws, createTaasGenerator(), ws.getAllBlocks(false), true).code;

function makeWorkspace(t) {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  Blockly.serialization.workspaces.load({
    blocks: {
      languageVersion: 0,
      blocks: [
        { type: 'taas_on_start', id: 'start_1', x: 20, y: 20 },
        { type: 'taas_on_tick', id: 'tick_1', x: 20, y: 140 },
        { type: 'taas_print', id: 'print_1', x: 240, y: 20 },
      ],
    },
  }, ws);
  return ws;
}

test('checkFolders validates shape, colors, limits and block references', () => {
  const valid = checkFolders(
    { items: [{ id: 'f1', name: 'Игрок', color: '#2D7DD2' }], map: { b1: 'f1' } },
    new Set(['b1']),
  );
  assert.deepEqual(valid, {
    items: [{ id: 'f1', name: 'Игрок', color: '#2d7dd2' }],
    map: { b1: 'f1' },
  });
  assert.throws(() => checkFolders(null));
  assert.throws(() => checkFolders({ items: [], extra: 1 }));
  assert.throws(() => checkFolders({ items: [{ id: 'bad', name: 'X', color: '#2d7dd2' }] }));
  assert.throws(() => checkFolders({ items: [{ id: 'f1', name: '  ', color: '#2d7dd2' }] }));
  assert.throws(() => checkFolders({ items: [{ id: 'f1', name: 'X', color: 'red' }] }));
  assert.throws(() => checkFolders({ items: [{ id: 'f1', name: 'X', color: '#2d7dd2' }], map: { b1: 'f2' } }));
  assert.throws(() => checkFolders(
    { items: [{ id: 'f1', name: 'X', color: '#2d7dd2' }], map: { missing: 'f1' } },
    new Set(['b1']),
  ));
  assert.equal(validateFolderName('', new Set()), 'folderErrEmpty');
  assert.equal(validateFolderName('a'.repeat(41), new Set()), 'folderErrLong');
  assert.equal(validateFolderName('Игрок', new Set(['игрок'])), 'folderErrExists');
  assert.equal(validateFolderName('Игрок', new Set(['игрок']), 'Игрок'), null);
});

test('Script folders: create, assign, rename, delete, counts, Undo/Redo and bundle v1 roundtrip', async t => {
  const ws = makeWorkspace(t);
  await flush();
  ws.clearUndo();
  const codeBefore = gen(ws);

  const fPlayer = createFolder(Blockly, ws, 'Игрок', '#2d7dd2');
  const fSound = createFolder(Blockly, ws, 'Дорҕоон', '#2e9d68');
  assert.equal(fPlayer.id, 'f1');
  assert.equal(fSound.id, 'f2');

  assignBlockToFolder(Blockly, ws, 'start_1', fPlayer.id);
  assignBlockToFolder(Blockly, ws, 'tick_1', fPlayer.id);
  assignBlockToFolder(Blockly, ws, 'print_1', fSound.id);

  assert.equal(folderOfBlock(ws, 'start_1'), 'f1');
  assert.deepEqual(folderCounts(ws), { total: 3, unfiled: 0, counts: { f1: 2, f2: 1 } });

  // Active folder filter & ensureBlockVisible jump
  setActiveFolder(ws, fPlayer.id);
  assert.equal(activeFolderOf(ws), fPlayer.id);
  ensureBlockVisible(ws, ws.getBlockById('print_1'));
  assert.equal(activeFolderOf(ws), fSound.id);

  // Script outline carries folder metadata
  const rows = scriptOutline(ws, [], k => k);
  assert.equal(rows.find(r => r.id === 'start_1').folderName, 'Игрок');
  assert.equal(rows.find(r => r.id === 'print_1').folderColor, '#2e9d68');

  // Generated .taas code is 100% invariant to folders!
  assert.equal(gen(ws), codeBefore);

  // Bundle v1 roundtrip preserves folders & map
  const bundleText = saveBundle(Blockly, ws);
  const parsed = JSON.parse(bundleText);
  assert.equal(parsed.manifest.version, 1);
  assert.equal(parsed.workspace.folders.items.length, 2);
  assert.equal(parsed.workspace.folders.map.start_1, 'f1');

  const ws2 = new Blockly.Workspace();
  t.after(() => ws2.dispose());
  Blockly.serialization.workspaces.load(readBundle(Blockly, bundleText), ws2);
  assert.deepEqual(foldersOf(ws2), foldersOf(ws));
  assert.equal(gen(ws2), codeBefore);

  // Tampered folder map in bundle is rejected before loading
  const badBundle = structuredClone(parsed);
  badBundle.workspace.folders.map.ghost_block = 'f1';
  assert.throws(() => readBundle(Blockly, JSON.stringify(badBundle)));

  // Rename + Delete folder preserves scripts and supports Undo/Redo
  renameFolder(Blockly, ws, fPlayer.id, 'Герой', '#d94f45');
  assert.equal(foldersOf(ws).items[0].name, 'Герой');
  deleteFolder(Blockly, ws, fPlayer.id);
  assert.equal(ws.getTopBlocks(false).length, 3);
  assert.equal(folderOfBlock(ws, 'start_1'), null);
  assert.equal(folderCounts(ws).unfiled, 2);

  await flush();
  ws.undo(false);
  assert.equal(foldersOf(ws).items.length, 2);
  assert.equal(folderOfBlock(ws, 'start_1'), 'f1');
  ws.undo(true);
  assert.equal(foldersOf(ws).items.length, 1);

  // Deleting all folders omits the "folders" key from bundle completely
  deleteFolder(Blockly, ws, fSound.id);
  const emptyBundle = JSON.parse(saveBundle(Blockly, ws));
  assert.equal('folders' in emptyBundle.workspace, false);
});
