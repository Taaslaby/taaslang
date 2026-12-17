// Shared manifest validator and Blockly adapter used by BOTH first-party
// /modules (library.js) and user-loaded TAASMOD2 .taasm files (registry.js).
import { isPianoNote, PIANO_OPTIONS } from './piano-field.js';
import { COLOUR, stepTokens } from './picker-fields.js';
import { normalizeSamplePattern, WAV_PATTERN_ID } from './sample-pattern.js';

const IDENT = /^[\p{Alphabetic}_][\p{Alphabetic}0-9_]*$/u;
const SHAPES = 'rect|circle|ellipse|line|polyline|polygon|path';
const ATTRS = 'x|y|x1|y1|x2|y2|cx|cy|r|rx|ry|width|height|points|d|fill|stroke|stroke-width|stroke-linecap|stroke-linejoin|opacity|transform';
const SHAPE_TAG = new RegExp('^<(?:' + SHAPES + ')(?: (?:' + ATTRS + ')="[#a-zA-Z0-9 .,()+-]*")+/>$');

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const isText = (value, max = 160) => typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max;
const russian = () => typeof document !== 'undefined' && document.documentElement.lang === 'ru';
export const sayPair = pair => russian() ? pair.ru : pair.sah;

// Strict static SVG check: allows only basic geometric shapes inside a square viewBox.
export function validateStaticSvg(svg) {
  if (typeof svg !== 'string' || svg.length === 0 || svg.length > 4096) throw new Error('moduleInvalid');
  const compact = svg.trim().replace(/>\s*</g, '>\n<');
  const [head, ...body] = compact.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const box = head?.match(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" viewBox="0 0 (\d+) (\d+)">$/);
  if (!box || box[1] !== box[2] || Number(box[1]) < 16 || Number(box[1]) > 512) throw new Error('moduleInvalid');
  if (body.pop() !== '</svg>') throw new Error('moduleInvalid');
  let level = 0, shapes = 0;
  for (const line of body) {
    if (line === '<g>') level++;
    else if (line === '</g>') { if (--level < 0) throw new Error('moduleInvalid'); }
    else {
      if (!SHAPE_TAG.test(line) || /url|href/i.test(line)) throw new Error('moduleInvalid');
      shapes++;
    }
  }
  if (level !== 0 || shapes < 1 || shapes > 64) throw new Error('moduleInvalid');
  return [head, ...body, '</svg>'].join('');
}

function checkBilingual(pair, max) {
  if (!isRecord(pair) || !isText(pair.sah, max) || !isText(pair.ru, max)) throw new Error('moduleInvalid');
  return { sah: pair.sah, ru: pair.ru };
}

// Picker arguments: a value input whose shadow block carries a special field
// (slider, colour, melody grid, pattern grid). Returns undefined for other types.
export function checkPickerArg(arg) {
  const fail = () => { throw new Error('moduleInvalid'); };
  if (arg.type === 'slider') {
    const step = arg.step ?? 1;
    if (![arg.min, arg.max, arg.default, step].every(Number.isFinite) || arg.min >= arg.max || step <= 0 ||
        arg.default < arg.min || arg.default > arg.max) fail();
    return { slot: arg.slot, type: 'slider', default: arg.default, min: arg.min, max: arg.max, step };
  }
  if (arg.type === 'colour') {
    if (typeof arg.default !== 'string' || !COLOUR.test(arg.default)) fail();
    return { slot: arg.slot, type: 'colour', default: arg.default };
  }
  if (arg.type === 'melody' || arg.type === 'chord') {
    const tokens = stepTokens(arg.default);
    if (!tokens || (arg.type === 'chord' && (tokens.length > 8 || tokens.includes('-')))) fail();
    return { slot: arg.slot, type: arg.type, default: tokens.join(' ') };
  }
  if (arg.type === 'pattern') {
    if (!Array.isArray(arg.options) || arg.options.length < 1 || arg.options.length > 8) fail();
    const seen = new Set();
    const options = arg.options.map(option => {
      if (!isRecord(option) || !isText(option.value, 8) || /[\s-]/.test(option.value) || seen.has(option.value) ||
          !isText(option.sah, 32) || !isText(option.ru, 32)) fail();
      seen.add(option.value);
      return { value: option.value, sah: option.sah, ru: option.ru };
    });
    const tokens = stepTokens(arg.default, seen);
    if (!tokens) fail();
    return { slot: arg.slot, type: 'pattern', default: tokens.join(' '), options };
  }
  if (arg.type === 'samples') {
    const normalized = normalizeSamplePattern(arg.default);
    if (normalized === null) fail();
    return { slot: arg.slot, type: 'samples', default: normalized };
  }
  if (arg.type === 'wav') {
    if (typeof arg.default !== 'string' || (arg.default !== '' && !WAV_PATTERN_ID.test(arg.default))) fail();
    return { slot: arg.slot, type: 'wav', default: arg.default };
  }
  return undefined;
}

const PICKERS = new Set(['slider', 'colour', 'melody', 'chord', 'pattern', 'samples', 'wav']);
const isPicker = arg => PICKERS.has(arg.type);
export const shadowType = (type, arg) => type + '__' + arg.slot.toLowerCase();

// A ready program built from the module's own blocks: [{ block, args? }].
export function checkExample(example, blocks) {
  if (example === undefined) return undefined;
  if (!Array.isArray(example) || example.length < 1 || example.length > 12) throw new Error('moduleInvalid');
  const byId = new Map(blocks.map(block => [block.id, block]));
  return example.map(step => {
    if (!isRecord(step) || Object.keys(step).some(key => key !== 'block' && key !== 'args')) throw new Error('moduleInvalid');
    const block = byId.get(step.block);
    if (!block) throw new Error('moduleInvalid');
    const args = step.args ?? {};
    if (!isRecord(args)) throw new Error('moduleInvalid');
    for (const [slot, value] of Object.entries(args)) {
      const arg = block.args.find(item => item.slot === slot);
      if (!arg) throw new Error('moduleInvalid');
      // Same rules as a default value of that argument.
      const checked = checkPickerArg({ ...arg, default: value }) ?? checkArg({ ...arg, default: value });
      args[slot] = checked.default;
    }
    return { block: step.block, ...(Object.keys(args).length && { args: { ...args } }) };
  });
}

function checkArg(arg) {
  if (!isRecord(arg) || !/^[A-Z][A-Z_0-9]{0,15}$/.test(arg.slot)) throw new Error('moduleInvalid');
  const picker = checkPickerArg(arg);
  if (picker) return picker;
  if (arg.type === 'number') {
    if (!Number.isFinite(arg.default)) throw new Error('moduleInvalid');
    return { slot: arg.slot, type: 'number', default: arg.default };
  }
  if (arg.type === 'text') {
    if (typeof arg.default !== 'string' || arg.default.length > 120) throw new Error('moduleInvalid');
    return { slot: arg.slot, type: 'text', default: arg.default };
  }
  if (arg.type === 'piano') {
    if (!isPianoNote(arg.default)) throw new Error('moduleInvalid');
    return { slot: arg.slot, type: 'piano', default: arg.default };
  }
  if (arg.type === 'choice') {
    if (!Array.isArray(arg.options) || arg.options.length < 1 || arg.options.length > 32) throw new Error('moduleInvalid');
    const seen = new Set();
    const options = arg.options.map(option => {
      if (!isRecord(option) || !isText(option.value, 32) || !isText(option.sah, 32) || !isText(option.ru, 32) || seen.has(option.value)) {
        throw new Error('moduleInvalid');
      }
      seen.add(option.value);
      return { value: option.value, sah: option.sah, ru: option.ru };
    });
    if (!seen.has(arg.default)) throw new Error('moduleInvalid');
    return { slot: arg.slot, type: 'choice', default: arg.default, options };
  }
  throw new Error('moduleInvalid');
}

// Validates a TAASMOD2 manifest against Rust-verified exported function signatures.
export function validateCompiledManifest(manifest, expectedName, exportsList) {
  if (!isRecord(manifest) || manifest.schema !== 1) throw new Error('moduleInvalid');
  if (!/^[a-z][a-z0-9]{1,15}$/.test(manifest.id)) throw new Error('moduleInvalid');
  if (manifest.name !== expectedName || !IDENT.test(manifest.name)) throw new Error('moduleInvalid');
  if (!Number.isInteger(manifest.version) || manifest.version < 1) throw new Error('moduleInvalid');
  if (typeof manifest.alias !== 'string' || !IDENT.test(manifest.alias) || manifest.alias.length > 8) throw new Error('moduleInvalid');
  if (!/^#[0-9a-f]{6}$/.test(manifest.colour)) throw new Error('moduleInvalid');
  const icon = validateStaticSvg(manifest.icon);
  const exportArity = new Map(exportsList.map(e => [e.name, e.arity]));
  if (!Array.isArray(manifest.blocks) || manifest.blocks.length < 1 || manifest.blocks.length > 64) throw new Error('moduleInvalid');
  const seenIds = new Set();
  const blocks = manifest.blocks.map(block => {
    if (!isRecord(block) || !/^[a-z][a-z0-9_]{0,23}$/.test(block.id) || seenIds.has(block.id)) throw new Error('moduleInvalid');
    seenIds.add(block.id);
    if (typeof block.call !== 'string' || !exportArity.has(block.call)) throw new Error('moduleInvalid');
    if (block.kind !== 'statement' && block.kind !== 'value') throw new Error('moduleInvalid');
    if (block.kind === 'value' && !['Number', 'String', 'Boolean'].includes(block.output)) throw new Error('moduleInvalid');
    if (!Array.isArray(block.args) || block.args.length !== exportArity.get(block.call)) throw new Error('moduleInvalid');
    const args = block.args.map(checkArg);
    if (new Set(args.map(a => a.slot)).size !== args.length) throw new Error('moduleInvalid');
    if (!isText(block.label, 120)) throw new Error('moduleInvalid');
    const used = [...block.label.matchAll(/%(\d+)/g)].map(m => Number(m[1])).sort((a, b) => a - b);
    if (used.length !== args.length || !used.every((n, i) => n === i + 1)) throw new Error('moduleInvalid');
    return {
      id: block.id,
      call: block.call,
      kind: block.kind,
      ...(block.output && { output: block.output }),
      ...(block.section && { section: checkBilingual(block.section, 40) }),
      label: block.label,
      tip: checkBilingual(block.tip, 200),
      args,
    };
  });
  const example = checkExample(manifest.example, blocks);
  return {
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    alias: manifest.alias,
    title: checkBilingual(manifest.title, 24),
    about: checkBilingual(manifest.about, 120),
    colour: manifest.colour,
    icon,
    blocks,
    ...(example && { example }),
  };
}

function blockField(arg) {
  if (arg.type === 'choice') {
    return {
      type: 'field_dropdown',
      name: arg.slot,
      options: () => arg.options.map(option => [sayPair(option), option.value]),
    };
  }
  if (arg.type === 'piano') {
    return {
      type: 'field_taas_piano',
      name: arg.slot,
      default: arg.default,
      options: () => PIANO_OPTIONS,
    };
  }
  const check = arg.type === 'number' || arg.type === 'slider' ? 'Number' : isPicker(arg) ? 'String' : undefined;
  return { type: 'input_value', name: arg.slot, ...(check && { check }) };
}

function pickerField(arg) {
  if (arg.type === 'slider') {
    return { type: 'field_taas_slider', name: 'NUM', value: arg.default, min: arg.min, max: arg.max, precision: arg.step };
  }
  if (arg.type === 'colour') return { type: 'field_taas_colour', name: 'TEXT', text: arg.default };
  if (arg.type === 'chord') return { type: 'field_taas_chord', name: 'TEXT', text: arg.default };
  if (arg.type === 'samples') return { type: 'field_taas_samples', name: 'TEXT', text: arg.default };
  if (arg.type === 'wav') return { type: 'field_taas_wav', name: 'TEXT', text: arg.default };
  return { type: 'field_taas_steps', name: 'TEXT', text: arg.default, rows: arg.type === 'pattern' ? arg.options : 'notes' };
}

// Shadow blocks that carry the picker fields of one module block.
export function buildShadows(type, module, block, ORDER) {
  return block.args.filter(isPicker).map(arg => ({
    type: shadowType(type, arg),
    def: {
      type: shadowType(type, arg),
      message0: '%1',
      args0: [pickerField(arg)],
      output: arg.type === 'slider' ? 'Number' : 'String',
      colour: module.colour,
      tooltip: () => sayPair(block.tip),
    },
    gen: node => arg.type === 'slider'
      ? [String(Number(node.getFieldValue('NUM'))), ORDER.ATOMIC]
      : [JSON.stringify(node.getFieldValue('TEXT')), ORDER.ATOMIC],
  }));
}

function shadowFor(type, arg, value = arg.default) {
  if (arg.type === 'number') return { type: 'taas_number', fields: { NUM: value } };
  if (arg.type === 'slider') return { type: shadowType(type, arg), fields: { NUM: value } };
  if (isPicker(arg)) return { type: shadowType(type, arg), fields: { TEXT: value } };
  return { type: 'taas_text', fields: { TEXT: value } };
}

export function buildBlockDefinition(type, module, block) {
  const signature = ': ' + module.alias + '.' + block.call + '(' + block.args.map(arg => arg.slot).join(', ') + ')';
  const definition = {
    type,
    message0: block.label,
    args0: block.args.map(blockField),
    colour: module.colour,
    inputsInline: true,
    tooltip: () => sayPair(block.tip) + signature,
  };
  if (block.kind === 'value') {
    definition.output = block.output;
  } else {
    definition.previousStatement = null;
    definition.nextStatement = null;
  }
  return definition;
}

const isInlineField = arg => arg.type === 'choice' || arg.type === 'piano';

export function buildToolboxItem(type, block, values = {}) {
  const value = arg => Object.hasOwn(values, arg.slot) ? values[arg.slot] : arg.default;
  return {
    kind: 'block',
    type,
    fields: Object.fromEntries(block.args.filter(isInlineField).map(arg => [arg.slot, value(arg)])),
    inputs: Object.fromEntries(block.args.filter(arg => !isInlineField(arg)).map(arg => [arg.slot, {
      shadow: shadowFor(type, arg, value(arg)),
    }])),
  };
}

// Workspace state of the manifest example (or of the first block when there is none).
export function buildExample(module, makeType) {
  const steps = module.example ?? [{ block: module.blocks[0].id }];
  const nodes = steps.map(step => {
    const block = module.blocks.find(item => item.id === step.block);
    const { kind, fields, inputs, ...node } = buildToolboxItem(makeType(module, block), block, step.args);
    if (Object.keys(fields).length) node.fields = fields;
    if (Object.keys(inputs).length) node.inputs = inputs;
    return block.kind === 'statement' ? node : { type: 'taas_print', inputs: { VAL: { block: node } } };
  });
  const body = nodes.reduceRight((next, node) => ({ ...node, ...(next && { next: { block: next } }) }), undefined);
  if (module.needs?.includes('оонньуу')) {
    return {
      scene: {
        version: 1,
        world: { width: 420, height: 300 },
        camera: { width: 420, height: 300, follow: 0 },
        background: 'default',
        nodes: [{ id: 1, x: 165, y: 140, costume: 'fox' }],
      },
      blocks: {
        languageVersion: 0,
        blocks: [
          { type: 'taas_sprite_start', x: 24, y: 24, fields: { OWNER: '1' }, inputs: { BODY: { block: body } } },
        ],
      },
    };
  }
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: body } } },
  ] } };
}

export function buildCategory(module, makeType, iconClass) {
  const contents = [];
  for (const block of module.blocks) {
    if (block.section) {
      contents.push({ kind: 'label', text: sayPair(block.section) });
    }
    contents.push(buildToolboxItem(makeType(module, block), block));
  }
  return {
    kind: 'category',
    name: sayPair(module.title),
    colour: module.colour,
    ...(iconClass && { cssconfig: { icon: iconClass } }),
    contents,
  };
}

export function buildBlockGenerator(module, block, ORDER) {
  return (node, g) => {
    let alias = g.taasModules.get(module.name);
    if (!alias) {
      let n = 1;
      do { alias = n === 1 ? module.alias : module.alias + n; n++; } while (g.taasUsedAliases.has(alias));
      g.taasModules.set(module.name, alias);
      g.taasUsedAliases.add(alias);
    }
    const args = block.args.map(arg => {
      if (isInlineField(arg)) return JSON.stringify(node.getFieldValue(arg.slot) ?? arg.default);
      return g.valueToCode(node, arg.slot, ORDER.NONE) ||
        (arg.type === 'number' || arg.type === 'slider' ? String(arg.default) : JSON.stringify(arg.default));
    });
    const call = alias + '.' + block.call + '(' + args.join(', ') + ')';
    return block.kind === 'value' ? [call, ORDER.ATOMIC] : call + '\n';
  };
}

export function buildIconStyle(module, iconClass) {
  const icon = '.' + iconClass;
  const art = 'url("data:image/svg+xml,' + encodeURIComponent(module.icon) + '")';
  return icon + ' { --category-art: ' + art + '; }\n' +
    '#blockly-div .blocklyToolboxCategoryContainer:has(' + icon + ') { --swatch: ' + module.colour + '; }';
}
