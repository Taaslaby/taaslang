// Builds the Studio catalogue of the first-party module library (/modules).
// A module is a folder: module.json (manifest with custom blocks), icon.svg
// and <name>.taas. Only validated data reaches the browser — never scripts.
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { basename, join, resolve } from 'node:path';
import { checkExample, checkPickerArg } from '../src/modules/manifest.js';

const root = fileURLToPath(new URL('../../modules/', import.meta.url));
const target = fileURLToPath(new URL('../src/modules/library.json', import.meta.url));
const identifier = /^[\p{Alphabetic}_][\p{Alphabetic}0-9_]*$/u;
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max = 160) => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max;

function expect(ok, where, message) {
  if (!ok) throw new Error(where + ': ' + message);
}

function only(value, keys, where) {
  expect(record(value), where, 'ожидался объект');
  for (const key of Object.keys(value)) expect(keys.includes(key), where, 'лишнее поле «' + key + '»');
}

function bilingual(value, where, max) {
  only(value, ['sah', 'ru'], where);
  expect(text(value.sah, max) && text(value.ru, max), where, 'нужны непустые sah и ru');
  return { sah: value.sah, ru: value.ru };
}

const SHAPES = 'rect|circle|ellipse|line|polyline|polygon|path';
const ATTRS = 'x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height|points|d|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|opacity|transform';
const SHAPE = new RegExp('^<(?:' + SHAPES + ')(?: (?:' + ATTRS + ')="[#a-zA-Z0-9 .,()+-]*")+/>$');

// A static picture only: no scripts, styles, links, text or external references.
export function checkIcon(svg, where) {
  expect(svg.length <= 4096, where, 'иконка больше 4 КиБ');
  const [head, ...body] = svg.trim().split(/\r?\n/).map(line => line.trim());
  const box = head.match(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 (\d+) (\d+)">$/);
  expect(box && box[1] === box[2] && Number(box[1]) >= 16 && Number(box[1]) <= 512, where, 'нужен квадратный viewBox="0 0 N N"');
  expect(body.pop() === '</svg>', where, 'нет </svg>');
  let level = 0, shapes = 0;
  for (const line of body) {
    if (line === '<g>') level++;
    else if (line === '</g>') expect(--level >= 0, where, 'лишний </g>');
    else {
      expect(SHAPE.test(line) && !/url|href/i.test(line), where, 'недопустимая строка SVG: ' + line.slice(0, 60));
      shapes++;
    }
  }
  expect(level === 0 && shapes >= 1 && shapes <= 64, where, 'нужно 1–64 фигуры');
  return [head, ...body, '</svg>'].join('');
}

const SAFE_NEEDS = new Set(['дорҕоон', 'оонньуу', 'строка', 'тензор']);
const PIANO_NAMES = ['до', 'до#', 'ре', 'ре#', 'ми', 'фа', 'фа#', 'соль', 'соль#', 'ля', 'ля#', 'си'];
const PIANO_NOTES = new Set([3, 4, 5].flatMap(oct => PIANO_NAMES.map(n => oct === 4 ? n : n + oct)));

function checkArg(arg, where) {
  only(arg, ['slot', 'type', 'default', 'options', 'min', 'max', 'step'], where);
  expect(/^[A-Z][A-Z_0-9]{0,15}$/.test(arg.slot), where, 'slot: A–Z, цифры и _');
  if (['slider', 'colour', 'melody', 'chord', 'pattern', 'samples', 'wav'].includes(arg.type)) {
    expect(arg.type === 'slider' || !('min' in arg || 'max' in arg || 'step' in arg), where, 'min, max и step только у slider');
    expect(arg.type === 'pattern' || !('options' in arg), where, 'options только у choice и pattern');
    try {
      return checkPickerArg(arg);
    } catch {
      expect(false, where, {
        slider: 'slider: числа min < max, step > 0 и default в этих границах',
        colour: 'colour: default — цвет #rrggbb строчными',
        melody: 'melody: default — 1–32 ноты или «-» через пробел (до, ре#, ля5)',
        chord: 'chord: default — 1–8 нот аккорда через пробел (до ми соль)',
        pattern: 'pattern: 1–8 строк options (value без пробелов и «-», подписи sah/ru) и default из них',
        samples: 'samples: default — пустая строка или wav_id:x..|...',
        wav: 'wav: default — пустая строка или wav_<16 hex>',
      }[arg.type]);
    }
  }
  expect(!('min' in arg || 'max' in arg || 'step' in arg), where, 'min, max и step только у slider');
  if (arg.type === 'number') {
    expect(Number.isFinite(arg.default) && !('options' in arg), where, 'числу нужен числовой default');
    return { slot: arg.slot, type: 'number', default: arg.default };
  }
  if (arg.type === 'text') {
    expect(typeof arg.default === 'string' && arg.default.length <= 120 && !('options' in arg), where, 'тексту нужен default до 120 знаков');
    return { slot: arg.slot, type: 'text', default: arg.default };
  }
  if (arg.type === 'piano') {
    expect(PIANO_NOTES.has(arg.default) && !('options' in arg), where, 'piano: default — нота 3–5 октавы');
    return { slot: arg.slot, type: 'piano', default: arg.default };
  }
  expect(arg.type === 'choice', where, 'type: number, text, choice, piano, slider, colour, melody или pattern');
  expect(Array.isArray(arg.options) && arg.options.length >= 1 && arg.options.length <= 32, where, 'нужно 1–32 варианта');
  const seen = new Set();
  const options = arg.options.map((option, i) => {
    only(option, ['value', 'sah', 'ru'], where + '.options[' + i + ']');
    expect(text(option.value, 32) && text(option.sah, 32) && text(option.ru, 32) && !seen.has(option.value),
      where + '.options[' + i + ']', 'нужны уникальный value и подписи sah/ru до 32 знаков');
    seen.add(option.value);
    return { value: option.value, sah: option.sah, ru: option.ru };
  });
  expect(seen.has(arg.default), where, 'default должен быть одним из вариантов');
  return { slot: arg.slot, type: 'choice', default: arg.default, options };
}

function checkBlock(block, source, where) {
  only(block, ['id', 'call', 'kind', 'output', 'section', 'label', 'tip', 'args'], where);
  expect(/^[a-z][a-z0-9_]{0,23}$/.test(block.id), where, 'id: a–z, цифры и _');
  expect(typeof block.call === 'string' && identifier.test(block.call), where, 'call — имя функции модуля');
  expect(['statement', 'value'].includes(block.kind), where, 'kind: statement или value');
  expect(block.kind === 'value' ? ['Number', 'String', 'Boolean'].includes(block.output) : !('output' in block),
    where, 'output (Number, String, Boolean) только у value');
  expect(Array.isArray(block.args) && block.args.length <= 8, where, 'до 8 аргументов');
  const args = block.args.map((arg, i) => checkArg(arg, where + '.args[' + i + ']'));
  expect(new Set(args.map(arg => arg.slot)).size === args.length, where, 'повтор slot');
  expect(text(block.label, 120), where, 'нужна подпись label');
  const used = [...block.label.matchAll(/%(\d+)/g)].map(m => Number(m[1])).sort((a, b) => a - b);
  expect(used.length === args.length && used.every((n, i) => n === i + 1), where, 'label должен содержать %1…%' + args.length + ' по одному разу');
  // The block must call a real top-level function with exactly these parameters.
  const escaped = block.call.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const declared = source.match(new RegExp('^үлэ ' + escaped + '\\(([^)]*)\\)', 'mu'));
  expect(declared, where, 'в исходнике нет функции «' + block.call + '»');
  const arity = declared[1].trim() ? declared[1].split(',').length : 0;
  expect(arity === args.length, where, 'у «' + block.call + '» параметров: ' + arity + ', в блоке: ' + args.length);
  return {
    id: block.id, call: block.call, kind: block.kind, ...(block.output && { output: block.output }),
    ...(block.section && { section: bilingual(block.section, where + '.section', 40) }),
    label: block.label, tip: bilingual(block.tip, where + '.tip', 200), args,
  };
}

export function checkModule(folder, manifest, source, icon) {
  const where = 'modules/' + folder;
  only(manifest, ['schema', 'id', 'name', 'version', 'alias', 'title', 'about', 'colour', 'icon', 'needs', 'blocks', 'example'], where);
  expect(manifest.schema === 1, where, 'schema должен быть 1');
  expect(/^[a-z][a-z0-9]{1,15}$/.test(manifest.id), where, 'id: 2–16 знаков a–z и цифр');
  expect(manifest.name === folder && identifier.test(folder), where, 'name должен совпадать с именем папки');
  expect(Number.isInteger(manifest.version) && manifest.version >= 1, where, 'version — целое от 1');
  expect(typeof manifest.alias === 'string' && identifier.test(manifest.alias) && manifest.alias.length <= 8, where, 'alias — короткое имя');
  expect(/^#[0-9a-f]{6}$/.test(manifest.colour), where, 'colour — #rrggbb строчными');
  expect(manifest.icon === 'icon.svg', where, 'icon должен быть icon.svg');
  let needs;
  if ('needs' in manifest) {
    expect(Array.isArray(manifest.needs) && manifest.needs.every(n => SAFE_NEEDS.has(n)), where, 'needs: только безопасные возможности');
    needs = [...new Set(manifest.needs)];
  }
  expect(Array.isArray(manifest.blocks) && manifest.blocks.length >= 1 && manifest.blocks.length <= 64, where, 'нужно 1–64 блока');
  const blocks = manifest.blocks.map((block, i) => checkBlock(block, source, where + '.blocks[' + i + ']'));
  expect(new Set(blocks.map(block => block.id)).size === blocks.length, where, 'повтор id блока');
  let example;
  try {
    example = checkExample(manifest.example, blocks);
  } catch {
    expect(false, where + '.example', 'нужно 1–12 шагов { block, args? } из блоков этого модуля с допустимыми значениями');
  }
  return {
    id: manifest.id, name: manifest.name, version: manifest.version, alias: manifest.alias,
    title: bilingual(manifest.title, where + '.title', 24), about: bilingual(manifest.about, where + '.about', 120),
    colour: manifest.colour, icon: checkIcon(icon, where + '/icon.svg'), ...(needs && { needs }), blocks,
    ...(example && { example }),
  };
}

export async function readLibrary() {
  const folders = (await readdir(root, { withFileTypes: true }))
    .filter(entry => entry.isDirectory()).map(entry => entry.name).sort();
  const modules = [];
  for (const folder of folders) {
    const file = name => readFile(join(root, folder, name), 'utf8');
    const manifest = JSON.parse(await file('module.json'));
    modules.push(checkModule(folder, manifest, (await file(folder + '.taas')).replace(/\r\n/g, '\n'), await file('icon.svg')));
  }
  if (new Set(modules.map(m => m.id)).size !== modules.length) throw new Error('modules: повтор id');
  return JSON.stringify({ schema: 1, modules }, null, 1) + '\n';
}

export async function syncLibrary(write = false) {
  const next = await readLibrary();
  if (write) return writeFile(target, next);
  const current = await readFile(target, 'utf8').catch(() => '');
  if (current.replace(/\r\n/g, '\n') !== next) {
    throw new Error('studio/src/modules/library.json устарел: npm run modules:build');
  }
}

// Checks any module folder (for example your own, before `taas module build`).
export async function checkFolder(path) {
  const folder = basename(resolve(path));
  const file = name => readFile(join(path, name), 'utf8');
  return checkModule(folder, JSON.parse(await file('module.json')),
    (await file(folder + '.taas')).replace(/\r\n/g, '\n'), await file('icon.svg'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const mode = process.argv[2];
  if (mode === '--folder' && process.argv[3]) {
    const module = await checkFolder(process.argv[3]);
    console.log('Модуль «' + module.name + '» в порядке: блоков ' + module.blocks.length);
    process.exit(0);
  }
  if (mode !== '--build' && mode !== '--check') throw new Error('modules.js --build | --check | --folder <папка>');
  await syncLibrary(mode === '--build');
  console.log('Studio modules ' + mode + ': ' + JSON.parse(await readLibrary()).modules.length);
}
