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
const { LIBRARY, LIBRARY_SHADOWS, LIBRARY_TYPES, libraryCategory, libraryIcon, libraryModuleOf, libraryStyles } =
  await import('../src/modules/library.js');
const { addModule, compiledModuleStyles } = await import('../src/modules/registry.js');
const { composeToolbox, enableLibrary } = await import('../src/modules/toolbox.js');
const { detectPitch, displayGain, findTriggerIndex, freqToNote, spectrumBands, waveWindow } = await import('../src/game/oscilloscope.js');
const { pianoNeighbour } = await import('../src/modules/piano-field.js');
const { TOOLBOX } = await import('../src/blockly/blocks.js');
registerTaasBlocks();

const read = name => readFile(new URL('../../modules/синтез/' + name, import.meta.url), 'utf8');

test('Библиотека: library.json совпадает с папкой /modules, блоки и иконка взяты из манифеста', async () => {
  assert.deepEqual(JSON.parse(await readLibrary()).modules, LIBRARY);
  const synth = LIBRARY.find(module => module.id === 'synth');
  assert.equal(synth.name, 'синтез');
  assert.ok(synth.icon.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28">'));
  assert.equal(LIBRARY_TYPES.size, LIBRARY_SHADOWS.size + LIBRARY.reduce((n, module) => n + module.blocks.length, 0));
  for (const type of LIBRARY_TYPES) {
    assert.ok(Object.hasOwn(Blockly.Blocks, type), type);
    assert.ok(libraryModuleOf(type));
  }
  const category = libraryCategory(synth);
  assert.equal(category.cssconfig.icon, libraryIcon(synth));
  assert.equal(category.colour, synth.colour);
  assert.equal(category.contents.filter(c => c.kind === 'block').length, synth.blocks.length);
  assert.ok(category.contents.filter(c => c.kind === 'label').length >= 3);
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

test('TAASMOD2: внешний компилируемый модуль использует единый манифест, иконку, секции и блоки', t => {
  const generator = createTaasGenerator();
  const info = {
    version: 2,
    name: 'хомус_в2',
    fingerprint: '0123456789abcdef',
    sha256: 'a'.repeat(64),
    exports: [{ name: 'оонньоо', arity: 1 }, { name: 'гц', arity: 1 }],
    manifest: {
      schema: 1,
      id: 'khomusv2',
      name: 'хомус_в2',
      version: 1,
      alias: 'хом',
      title: { sah: 'Хомус v2', ru: 'Хомус v2' },
      about: { sah: 'Хомус', ru: 'Хомус' },
      colour: '#0f766e',
      icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><circle cx="14" cy="14" r="8" fill="#fff"/></svg>',
      blocks: [
        {
          id: 'play', call: 'оонньоо', kind: 'statement',
          section: { sah: 'Хомус', ru: 'Хомус' },
          label: 'хомуһу %1 оонньоо',
          tip: { sah: 'Оонньоо', ru: 'Сыграть' },
          args: [{ slot: 'NOTE', type: 'piano', default: 'ля' }],
        },
        {
          id: 'hz', call: 'гц', kind: 'value', output: 'Number',
          label: 'хомус %1 Гц',
          tip: { sah: 'Частота', ru: 'Частота' },
          args: [{ slot: 'X', type: 'number', default: 220 }],
        },
      ],
    },
  };
  const bytes = new Uint8Array([1, 2, 3, 4]);
  const { entry, undo } = addModule(Blockly, generator, info, bytes);
  t.after(undo);

  const cat = entry.category();
  assert.equal(cat.colour, '#0f766e');
  assert.equal(cat.cssconfig.icon, 'taas-icon-mod-khomusv2');
  assert.equal(cat.contents[0].kind, 'label');
  assert.equal(cat.contents[1].type, 'taas_compiled:хомус_в2:play');
  assert.ok(compiledModuleStyles().includes('.taas-icon-mod-khomusv2'));

  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  const blk = ws.newBlock('taas_compiled:хомус_в2:play');
  generator.taasModules = new Map();
  generator.taasUsedAliases = new Set();
  assert.equal(generator.blockToCode(blk), 'хом.оонньоо("ля")\n');
});

test('Осциллограф: триггер по переходу через ноль и автодетект частоты/ноты', () => {
  const sr = 44100;
  const buf = new Float32Array(2048);
  for (let i = 0; i < buf.length; i++) {
    buf[i] = Math.sin((2 * Math.PI * 440 * (i + 37)) / sr) * 0.6;
  }
  const trig = findTriggerIndex(buf, 512);
  assert.ok(trig > 0 && buf[trig - 1] < 0 && buf[trig] >= 0, 'trigger=' + trig);
  const hz = detectPitch(buf, sr);
  assert.ok(Math.abs(hz - 440) < 0.5, 'detected=' + hz);
  assert.equal(freqToNote(hz), 'ля');
  assert.equal(freqToNote(523.25), 'до5');
  assert.equal(detectPitch(new Float32Array(2048), sr), 0);
});

test('Осциллограф: окно волны по периоду, логарифмический спектр и ступени усиления', () => {
  // Three periods of the note, bounded by the buffer so the trigger keeps room to search.
  assert.equal(waveWindow(441, 44100, 2048), 300);
  assert.equal(waveWindow(0, 44100, 2048), 512);
  assert.equal(waveWindow(50, 44100, 2048), 1536);
  assert.equal(waveWindow(8000, 44100, 2048), 96);

  const bands = spectrumBands(1024, 44100, 56);
  assert.equal(bands.length, 56);
  assert.ok(bands.every(([start, end], i) => end > start && (i === 0 || start === bands[i - 1][1])));
  assert.ok(bands.at(-1)[1] <= 1024);
  // 1 kHz sits past the middle of a 40 Hz..12 kHz logarithmic axis, not in the first tenth.
  const bin = Math.round(1000 / (22050 / 1024));
  const at = bands.findIndex(([start, end]) => bin >= start && bin < end);
  assert.ok(at > 26 && at < 36, 'band=' + at);

  assert.deepEqual([0, 0.05, 0.2, 0.4, 0.9].map(displayGain), [1, 8, 4, 2, 1]);
});

test('Мини-пианино: стрелки идут по полутонам и октавам и не выходят за клавиатуру', () => {
  assert.equal(pianoNeighbour('ля', 1).value, 'ля#');
  assert.equal(pianoNeighbour('си', 1).value, 'до5');
  assert.equal(pianoNeighbour('до', -1).value, 'си3');
  assert.equal(pianoNeighbour('ля', 12).value, 'ля5');
  assert.equal(pianoNeighbour('до3', -12).value, 'до3');
  assert.equal(pianoNeighbour('си5', 1).value, 'си5');
});
