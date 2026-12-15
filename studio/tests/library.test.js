import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as Blockly from 'blockly';
import { PRESETS } from '../src/blockly/presets.js';
import { checkIcon, checkModule, readLibrary } from '../scripts/modules.js';

globalThis.window = { Blockly };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
const { saveBundle, readBundle } = await import('../src/blockly/bundle.js');
const { LIBRARY, LIBRARY_TYPES, libraryCategory, libraryIcon, libraryModuleOf, libraryStyles } =
  await import('../src/modules/library.js');
const { composeToolbox, enableLibrary } = await import('../src/modules/toolbox.js');
const { TOOLBOX } = await import('../src/blockly/blocks.js');
registerTaasBlocks();

const read = name => readFile(new URL('../../modules/синтез/' + name, import.meta.url), 'utf8');

test('Библиотека: library.json совпадает с папкой /modules, блоки и иконка взяты из манифеста', async () => {
  assert.deepEqual(JSON.parse(await readLibrary()).modules, LIBRARY);
  const synth = LIBRARY.find(module => module.id === 'synth');
  assert.equal(synth.name, 'синтез');
  assert.ok(synth.icon.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28">'));
  assert.equal(LIBRARY_TYPES.size, LIBRARY.reduce((n, module) => n + module.blocks.length, 0));
  for (const type of LIBRARY_TYPES) {
    assert.ok(Object.hasOwn(Blockly.Blocks, type), type);
    assert.ok(libraryModuleOf(type));
  }
  const category = libraryCategory(synth);
  assert.equal(category.cssconfig.icon, libraryIcon(synth));
  assert.equal(category.colour, synth.colour);
  assert.equal(category.contents.length, synth.blocks.length);
  const css = libraryStyles();
  assert.ok(css.includes('.taas-icon-lib-synth { --category-art: url("data:image/svg+xml,%3Csvg'));
  assert.ok(css.includes('--swatch: ' + synth.colour));
});

test('Библиотека: категория появляется в палитре только после включения модуля', () => {
  const names = () => composeToolbox(TOOLBOX).contents.map(category => category.name);
  const base = names();
  assert.ok(!base.includes('Синтез'));
  assert.equal(enableLibrary('synth', true), true);
  assert.equal(enableLibrary('synth', true), false);
  assert.deepEqual(names(), [...base, 'Синтез']);
  enableLibrary('synth', false);
  assert.deepEqual(names(), base);
});

test('Библиотека: блоки синтеза генерируют вызовы модуля и переживают сохранение проекта', t => {
  const workspace = new Blockly.Workspace();
  t.after(() => workspace.dispose());
  Blockly.serialization.workspaces.load(PRESETS.music, workspace);
  const { code, usesGame, usesStory } = generateTaasProgram(workspace, createTaasGenerator());
  assert.equal(usesGame || usesStory, false);
  for (const line of [
    'киллэр "синтез" синт курдук',
    'синт.долгун("квадрат")',
    'синт.күүс(30)',
    'синт.мелодия("до ре ми фа соль - соль ля соль фа ми ре до", 0.22)',
    'синт.аккорд("до3 соль3 до ми", 2.8)',
    'синт.частота("ля")',
  ]) assert.ok(code.includes(line), line + '\n' + code);
  const state = readBundle(Blockly, saveBundle(Blockly, workspace));
  const again = new Blockly.Workspace();
  t.after(() => again.dispose());
  Blockly.serialization.workspaces.load(state, again);
  assert.equal(generateTaasProgram(again, createTaasGenerator()).code, code);

  // A statement without sockets and every dropdown default also generate.
  const stop = workspace.newBlock('taas_synth_stop');
  const effect = workspace.newBlock('taas_synth_effect');
  const note = workspace.newBlock('taas_synth_note');
  const generator = createTaasGenerator();
  generator.taasModules = new Map();
  generator.taasUsedAliases = new Set(['синт']);
  assert.equal(generator.blockToCode(stop), 'синт2.чуумпур()\n');
  assert.equal(generator.blockToCode(effect), 'синт2.эффект("монета")\n');
  assert.equal(generator.blockToCode(note), 'синт2.нота("до", 0.3)\n');
});

test('Библиотека: манифест и иконка проверяются до попадания в Studio', async () => {
  const manifest = JSON.parse(await read('module.json'));
  const source = await read('синтез.taas');
  const icon = await read('icon.svg');
  assert.equal(checkModule('синтез', manifest, source, icon).blocks.length, manifest.blocks.length);
  const broken = change => {
    const copy = structuredClone(manifest);
    change(copy);
    return () => checkModule('синтез', copy, source, icon);
  };
  assert.throws(broken(m => { m.name = 'другой'; }), /name/);
  assert.throws(broken(m => { m.blocks[0].call = 'нет_такой'; }), /нет функции/);
  assert.throws(broken(m => { m.blocks[0].args.pop(); m.blocks[0].label = 'нота %1'; }), /параметров/);
  assert.throws(broken(m => { m.blocks[0].label = 'нота %1'; }), /label/);
  assert.throws(broken(m => { m.blocks[0].args[0].default = 'нет'; }), /default/);
  assert.throws(broken(m => { m.blocks[1].id = m.blocks[0].id; }), /повтор id/);
  assert.throws(broken(m => { m.colour = 'red'; }), /colour/);
  assert.throws(broken(m => { m.script = 'alert(1)'; }), /лишнее поле/);
  const svg = body => '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28">\n' + body + '\n</svg>';
  assert.ok(checkIcon(svg('<rect x="1" y="1" width="2" height="2" fill="#fff"/>'), 'icon'));
  for (const body of [
    '<script>alert(1)</script>',
    '<rect x="1" y="1" width="2" height="2" onclick="x"/>',
    '<rect x="1" y="1" width="2" height="2" fill="url(#a)"/>',
    '<image href="http://example.com/a.png"/>',
    '<text x="1" y="1">a</text>',
  ]) assert.throws(() => checkIcon(svg(body), 'icon'), /SVG/, body);
});
