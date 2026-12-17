import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as Blockly from 'blockly';
import { PRESETS } from '../src/blockly/presets.js';
import { checkModule } from '../scripts/modules.js';

globalThis.window = { Blockly };
const { registerTaasBlocks } = await import('../src/blockly/blocks.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
const { saveBundle, readBundle, readProject } = await import('../src/blockly/bundle.js');
const { LIBRARY, LIBRARY_SHADOWS, libraryExample } = await import('../src/modules/library.js');
const { addModule, connectModules, moduleByName } = await import('../src/modules/registry.js');
const { noteFreq, noteRows, resizeSteps, stepTokens, toggleStep } = await import('../src/modules/picker-fields.js');
const { dueRepeats } = await import('../src/game/sound.js');
const { buildStandaloneHtml } = await import('../src/project/export-html.js');
registerTaasBlocks();

const read = (module, name) => readFile(new URL('../../modules/' + module + '/' + name, import.meta.url), 'utf8');
const code = workspace => generateTaasProgram(workspace, createTaasGenerator()).code;

function loaded(t, state) {
  const workspace = new Blockly.Workspace();
  t.after(() => workspace.dispose());
  Blockly.serialization.workspaces.load(state, workspace);
  return workspace;
}

test('Сетка шагов: ноты, паузы, переключение, длина и строки мелодии', () => {
  assert.deepEqual(stepTokens(' до  ре# - ля5 '), ['до', 'ре#', '-', 'ля5']);
  for (const bad of ['', 'до ми# ре', 'до8', 'do', 'до '.repeat(33), 5]) assert.equal(stepTokens(bad), null, String(bad));
  const drums = new Set(['б', 'х']);
  assert.deepEqual(stepTokens('б - х', drums), ['б', '-', 'х']);
  assert.equal(stepTokens('б до', drums), null);

  assert.deepEqual(toggleStep(['до', '-'], 1, 'ми'), ['до', 'ми']);
  assert.deepEqual(toggleStep(['до', 'ми'], 1, 'ми'), ['до', '-']);
  assert.deepEqual(toggleStep(['до', 'ми'], 1, 'соль'), ['до', 'соль']);
  assert.deepEqual(resizeSteps(['до'], 3), ['до', '-', '-']);
  assert.deepEqual(resizeSteps(['до', 'ре', 'ми'], 0), ['до']);
  assert.equal(resizeSteps(['до'], 99).length, 32);

  assert.ok(Math.abs(noteFreq('ля') - 440) < 1e-9 && Math.abs(noteFreq('ля5') - 880) < 1e-9);
  assert.ok(Math.abs(noteFreq('до') - 261.63) < 0.01);
  // The scale from high to low; a note outside it gets its own row in pitch order.
  assert.deepEqual(noteRows(['до', '-']), ['до5', 'си', 'ля', 'соль', 'фа', 'ми', 'ре', 'до']);
  assert.deepEqual(noteRows(['си3', 'фа#']).slice(4), ['фа#', 'фа', 'ми', 'ре', 'до', 'си3']);
  assert.equal(noteRows([], true).length, 13);
});

test('Повтор звука: ближайшие запуски в окне, пропуск опоздавших', () => {
  assert.deepEqual(dueRepeats(1, 0.5, 0.9, 1.2), { times: [1, 1.5, 2], next: 2.5 });
  // A timer that slept for 10 s does not fire twenty repeats at once.
  const late = dueRepeats(1, 0.5, 11.2, 1.2);
  assert.deepEqual(late.times, [11.5, 12]);
  assert.deepEqual(dueRepeats(1, 0, 5), { times: [], next: 1 });
});

test('Манифест: slider, colour, melody, pattern и example проверяются до Studio', async () => {
  const [manifest, source, icon] = await Promise.all(['module.json', 'синтез.taas', 'icon.svg'].map(n => read('синтез', n)));
  const base = JSON.parse(manifest);
  const broken = change => {
    const copy = structuredClone(base);
    change(copy);
    return () => checkModule('синтез', copy, source, icon);
  };
  const arg = (m, id) => m.blocks.find(block => block.id === id).args[0];
  assert.equal(checkModule('синтез', base, source, icon).example.length, base.example.length);
  assert.throws(broken(m => { arg(m, 'tempo').default = 500; }), /slider/);
  assert.throws(broken(m => { arg(m, 'tempo').min = 300; }), /slider/);
  assert.throws(broken(m => { arg(m, 'tempo').step = 0; }), /slider/);
  assert.throws(broken(m => { arg(m, 'melody').default = 'до хоп'; }), /melody/);
  assert.throws(broken(m => { arg(m, 'rhythm').default = 'б ы'; }), /pattern/);
  assert.throws(broken(m => { arg(m, 'rhythm').options[0].value = 'х х'; }), /pattern/);
  assert.throws(broken(m => { arg(m, 'melody').min = 1; }), /min, max и step/);
  assert.throws(broken(m => { m.example = [{ block: 'нет' }]; }), /example/);
  assert.throws(broken(m => { m.example = [{ block: 'tempo', args: { BPM: 9999 } }]; }), /example/);
  assert.throws(broken(m => { m.example = [{ block: 'tempo', args: { NOPE: 1 } }]; }), /example/);
  assert.throws(broken(m => { m.example = []; }), /example/);

  const colour = JSON.parse(await read('өҥ', 'module.json'));
  const pieces = [await read('өҥ', 'өҥ.taas'), await read('өҥ', 'icon.svg')];
  assert.ok(checkModule('өҥ', colour, ...pieces));
  colour.blocks.find(block => block.id === 'mix').args[0].default = '#EF4444';
  assert.throws(() => checkModule('өҥ', colour, ...pieces), /colour/);
});

test('Поля-пикеры: тени в сокетах, код, примеры модулей и сохранение проекта', t => {
  for (const type of LIBRARY_SHADOWS) assert.ok(Object.hasOwn(Blockly.Blocks, type), type);
  const synth = LIBRARY.find(module => module.id === 'synth');
  const workspace = loaded(t, libraryExample(synth));
  const text = code(workspace);
  for (const line of [
    'синт.тэтим(110)',
    'синт.ритм_эргит("б х м х б х м х")',
    'синт.мелодия_эргит("до ми соль ми фа ля соль -", 0.27)',
    'синт.осциллограф("көрдөр")',
  ]) assert.ok(text.includes(line), line + '\n' + text);

  // The pickers validate like the manifest; an expression may replace any of them.
  const tempo = workspace.getAllBlocks(false).find(block => block.type === 'taas_synth_tempo');
  const bpm = tempo.getInputTargetBlock('BPM');
  assert.ok(bpm.isShadow());
  bpm.setFieldValue(999, 'NUM');
  assert.equal(bpm.getFieldValue('NUM'), 240);
  const melody = workspace.getAllBlocks(false).find(block => block.type === 'taas_synth_melody_loop__text');
  melody.setFieldValue('до хоп', 'TEXT');
  assert.equal(melody.getFieldValue('TEXT'), 'до ми соль ми фа ля соль -');
  melody.setFieldValue(' ре   ми ', 'TEXT');
  assert.equal(melody.getFieldValue('TEXT'), 'ре ми');
  const variable = workspace.newBlock('taas_var_get');
  variable.setFieldValue('тэтим', 'NAME');
  tempo.getInput('BPM').connection.connect(variable.outputConnection);
  assert.ok(code(workspace).includes('синт.тэтим(тэтим)'));

  const again = loaded(t, readBundle(Blockly, saveBundle(Blockly, workspace)));
  assert.equal(code(again), code(workspace));

  const colours = loaded(t, libraryExample(LIBRARY.find(module => module.id === 'colour')));
  const out = code(colours);
  for (const line of ['өҥ.кустук(30)', 'өҥ.булкуй("#ef4444", "#3b82f6", 50)', 'өҥ.сырдат("#22c55e", -40)', 'өҥ.түбэһиэх_өҥ()']) {
    assert.ok(out.includes(line), line + '\n' + out);
  }
  const swatch = colours.getAllBlocks(false).find(block => block.type === 'taas_colour_mix__a');
  swatch.setFieldValue('red', 'TEXT');
  assert.equal(swatch.getFieldValue('TEXT'), '#ef4444');
  swatch.setFieldValue('#00FF7F', 'TEXT');
  assert.equal(swatch.getFieldValue('TEXT'), '#00ff7f');

  // A game module example (like «Бөрүө / Перо») creates a sprite and runs inside its sprite start event.
  const pen = loaded(t, libraryExample(LIBRARY.find(module => module.id === 'pen')));
  const penOut = code(pen);
  for (const line of [
    'о.спрайт(1, "fox", 165, 140)',
    'бөрүө.өҥ("#0f766e")',
    'бөрүө.халыҥ(4)',
    'бөрүө.сулус(90)',
    'о.саҕалаа(1, ',
  ]) assert.ok(penOut.includes(line), line + '\n' + penOut);
});

test('«Фон өҥө»: сокет с любым цветом, радуга по кадрам и перенос старого поля', t => {
  const text = code(loaded(t, PRESETS.rainbow));
  assert.ok(text.includes('о.фон_өҥ(өҥ.кустук(кыраадыс))'), text);
  const plain = loaded(t, { blocks: { languageVersion: 0, blocks: [{
    type: 'taas_on_start', x: 0, y: 0, inputs: { BODY: { block: {
      type: 'taas_game_background_color',
      inputs: { COLOR: { shadow: { type: 'taas_colour', fields: { TEXT: '#16213e' } } } },
    } } },
  }] } });
  assert.ok(code(plain).includes('о.фон_өҥ("#16213e")'));
  // A project saved while the colour was a dropdown field still opens.
  const old = JSON.parse(saveBundle(Blockly, plain));
  const block = old.workspace.blocks.blocks[0].inputs.BODY.block;
  delete block.inputs;
  block.fields = { COLOR: '#2E9D68' };
  const upgraded = loaded(t, readBundle(Blockly, JSON.stringify(old)));
  assert.ok(code(upgraded).includes('о.фон_өҥ("#2e9d68")'));
});

test('Проект несёт модуль с собой: данные, проверка хеша, откат и точное совпадение', async t => {
  const bytes = new Uint8Array([84, 65, 65, 83, 1, 2, 3, 4, 5]);
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), x => x.toString(16).padStart(2, '0')).join('');
  const info = {
    version: 2, name: 'носимый', fingerprint: '0123456789abcdef', sha256,
    exports: [{ name: 'сигнал', arity: 1 }],
    manifest: {
      schema: 1, id: 'carry', name: 'носимый', version: 1, alias: 'нс',
      title: { sah: 'Илдьэ сылдьар', ru: 'Носимый' }, about: { sah: 'Тургутуу', ru: 'Проверка' },
      colour: '#0f766e',
      icon: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><circle cx="14" cy="14" r="8" fill="#fff"/></svg>',
      blocks: [{
        id: 'beep', call: 'сигнал', kind: 'statement', label: 'сигнал %1 Гц',
        tip: { sah: 'Тыас', ru: 'Звук' },
        args: [{ slot: 'HZ', type: 'slider', default: 440, min: 100, max: 2000, step: 10 }],
      }],
      example: [{ block: 'beep', args: { HZ: 880 } }],
    },
  };
  const generator = createTaasGenerator();
  const installs = [];
  let disconnect = () => {};
  const install = async data => {
    installs.push(data.length);
    const { undo } = addModule(Blockly, generator, info, data);
    disconnect = undo;
    return undo;
  };
  const connected = addModule(Blockly, generator, info, bytes);
  const workspace = loaded(t, connected.entry.example());
  assert.ok(code(workspace).includes('нс.сигнал(880)'));
  const text = saveBundle(Blockly, workspace);
  const { manifest } = JSON.parse(text);
  assert.equal(manifest.version, 2);
  assert.deepEqual(Object.keys(manifest.modules[0]), ['name', 'fingerprint', 'data']);
  assert.equal(manifest.modules[0].data, Buffer.from(bytes).toString('base64'));

  // Already connected: nothing to install. Not connected: the project brings the file.
  await (await readProject(Blockly, text, undefined, install)).assets.dispose();
  assert.equal(installs.length, 0);
  connected.undo();
  assert.equal(moduleByName('носимый'), undefined);
  const opened = await readProject(Blockly, text, undefined, install);
  opened.assets.dispose();
  assert.deepEqual(installs, [bytes.length]);
  assert.equal(moduleByName('носимый').sha256, sha256);
  assert.ok(code(loaded(t, opened.workspace)).includes('нс.сигнал(880)'));
  await connectModules([], install);

  // A file whose hash does not match, a damaged project and a missing installer leave nothing behind.
  disconnect();
  assert.equal(moduleByName('носимый'), undefined);
  const forged = JSON.parse(text);
  forged.manifest.modules[0].data = Buffer.from([9, 9, 9, 9]).toString('base64');
  await assert.rejects(readProject(Blockly, JSON.stringify(forged), undefined, install), /bundleInvalid/);
  assert.equal(moduleByName('носимый'), undefined);
  const damaged = JSON.parse(text);
  damaged.workspace.blocks.blocks[0].type = 'taas_unknown';
  await assert.rejects(readProject(Blockly, JSON.stringify(damaged), undefined, install), /bundle/);
  assert.equal(moduleByName('носимый'), undefined, 'модуль несостоявшегося проекта отключён');
  await assert.rejects(readProject(Blockly, text), /moduleReconnect:носимый/);
  const plain = JSON.parse(text);
  delete plain.manifest.modules[0].data;
  await assert.rejects(readProject(Blockly, JSON.stringify(plain), undefined, install), /moduleReconnect:носимый/);
  for (const data of ['', 'не base64', 5, 'A'.repeat(350_004)]) {
    const bad = JSON.parse(text);
    bad.manifest.modules[0].data = data;
    await assert.rejects(readProject(Blockly, JSON.stringify(bad), undefined, install), /bundleInvalid/, String(data).slice(0, 12));
  }
});

test('HTML-экспорт: модули проекта, повтор звука и осциллограф внутри файла', () => {
  const html = buildStandaloneHtml({
    title: 'x', code: 'киллэр "сигнал" с курдук', wasmBase64: 'AA==', modules: ['VEFBU01PRDI='],
  });
  const data = JSON.parse(html.match(/<script id="taas-game-data" type="application\/json">(.*?)<\/script>/s)[1]);
  assert.deepEqual(data.modules, ['VEFBU01PRDI=']);
  const script = html.split('<script>')[1].split('</script>')[0];
  assert.doesNotThrow(() => new Function(script));
  for (const piece of ["callVm('installModule'", 'addLoop(n.p', 'showScope(res.scope)', 'id="scope"']) {
    assert.ok(html.includes(piece), piece);
  }
});
