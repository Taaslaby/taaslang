// Only Rust-verified data descriptors reach this catalogue. No scripts, assets or URLs.
// Supports both TAASMOD1 (pure exported functions) and TAASMOD2 (unified manifest,
// custom SVG icon, colour, sections and statement/value blocks).
import { themeValue } from '../blockly/theme.js';
import {
  buildBlockDefinition,
  buildBlockGenerator,
  buildCategory,
  buildExample,
  buildIconStyle,
  buildShadows,
  buildToolboxItem,
  validateCompiledManifest,
} from './manifest.js';

export const MODULE_LIMIT = 8;
export const PREFIX = 'taas_compiled:';
const ORDER = { ATOMIC: 0, NONE: 99 };
const catalog = new Map();
const calls = new Map();
const defaultColour = themeValue('category-module-block');
const identifier = /^[\p{Alphabetic}_][\p{Alphabetic}0-9_]*$/u;
const digest = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

export const registeredModules = () => [...catalog.values()];
export const moduleByName = name => catalog.get(name)?.info;
export const moduleForBlock = type => calls.get(type)?.info;

const B64 = /^[A-Za-z0-9+/]*={0,2}$/;
function toBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}

// The exact connected file, so a saved project can carry its modules with it.
export function moduleData(name) {
  const entry = catalog.get(name);
  if (!entry) return undefined;
  entry.data ??= toBase64(entry.bytes);
  return entry.data;
}
// Shadow blocks with picker fields of a connected module.
export const isModuleShadow = type => calls.get(type)?.shadow === true;
export const compiledModuleStyles = () =>
  registeredModules()
    .filter(entry => entry.manifest && entry.iconClass)
    .map(entry => buildIconStyle(entry.manifest, entry.iconClass))
    .join('\n');

// Validate all references before suggesting a reconnect. Never load a file
// or execute code from a project; the user must select the exact module.
export function requireModules(refs) {
  if (!Array.isArray(refs) || refs.length > MODULE_LIMIT) throw new Error('bundleInvalid');
  const seen = new Set();
  for (const ref of refs) {
    if (!ref || typeof ref !== 'object' || Array.isArray(ref) || Object.keys(ref).length !== 2 ||
        !Object.hasOwn(ref, 'name') || !Object.hasOwn(ref, 'fingerprint') ||
        typeof ref.name !== 'string' || ref.name.length > 128 || !identifier.test(ref.name) ||
        !digest(ref.fingerprint) || seen.has(ref.name)) throw new Error('bundleInvalid');
    seen.add(ref.name);
  }
  for (const { name, fingerprint } of refs) {
    if (moduleByName(name)?.sha256 !== fingerprint) throw new Error('moduleReconnect:' + name);
  }
}

// References of a project file: { name, fingerprint } and, since Studio
// embeds modules, the file itself as base64 in `data`.
function checkRefs(refs) {
  if (!Array.isArray(refs) || refs.length > MODULE_LIMIT) throw new Error('bundleInvalid');
  for (const ref of refs) {
    if (!ref || typeof ref !== 'object' || Array.isArray(ref)) throw new Error('bundleInvalid');
    const { data, ...plain } = ref;
    if (Object.hasOwn(ref, 'data') && (typeof data !== 'string' || !data.length ||
        data.length > 350_000 || data.length % 4 || !B64.test(data))) throw new Error('bundleInvalid');
    if (Object.keys(plain).length !== 2) throw new Error('bundleInvalid');
  }
}

// Connects the modules a project brings with it. A module already connected
// under that name must be the very same file; nothing is replaced silently.
// `install(bytes)` verifies the file in the VM and returns an undo function.
export async function connectModules(refs, install) {
  checkRefs(refs);
  const undo = [];
  const rollback = () => { while (undo.length) undo.pop()(); };
  try {
    for (const { name, fingerprint, data } of refs) {
      const current = moduleByName(name);
      if (current?.sha256 === fingerprint) continue;
      if (current || !data || !install) throw new Error('moduleReconnect:' + name);
      const bytes = Uint8Array.from(atob(data), ch => ch.charCodeAt(0));
      const hash = await crypto.subtle.digest('SHA-256', bytes);
      const sha256 = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
      if (sha256 !== fingerprint) throw new Error('bundleInvalid');
      undo.push(await install(bytes));
      if (moduleByName(name)?.sha256 !== fingerprint) throw new Error('bundleInvalid');
    }
    requireModules(refs.map(({ name, fingerprint }) => ({ name, fingerprint })));
  } catch (error) {
    rollback();
    throw error;
  }
  return rollback;
}

export function equalBytes(a, b) {
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

function v1Handler({ info, name, slots }) {
  return (block, generator) => {
    let alias = generator.taasModules.get(info.name);
    if (!alias) {
      let suffix = 1;
      do { alias = suffix === 1 ? 'м' : 'м' + suffix; suffix++; }
      while (generator.taasUsedAliases.has(alias));
      generator.taasModules.set(info.name, alias);
      generator.taasUsedAliases.add(alias);
    }
    const args = slots.map(slot => generator.valueToCode(block, slot, 99) || '0');
    return [alias + '.' + name + '(' + args.join(', ') + ')', 0];
  };
}

export function moduleGenerators(generator) {
  for (const [type, pkg] of calls) generator.forBlock[type] = pkg.gen;
}

export function addModule(B, generator, info, bytes) {
  if ((info.version !== 1 && info.version !== 2) || typeof info.name !== 'string' || !identifier.test(info.name) ||
      !/^[0-9a-f]{16}$/.test(info.fingerprint) || !digest(info.sha256) ||
      !Array.isArray(info.exports) ||
      info.exports.length < 1 || info.exports.length > 64) throw new Error('moduleInvalid');
  const old = catalog.get(info.name);
  if (old) {
    if (!equalBytes(bytes, old.bytes)) throw new Error('moduleCollision');
    return { entry: old, undo() {} };
  }
  if (catalog.size >= MODULE_LIMIT) throw new Error('moduleLimit');

  const seen = new Set();
  for (const { name, arity } of info.exports) {
    if (typeof name !== 'string' || !identifier.test(name) || !Number.isInteger(arity) ||
        arity < 0 || arity > 8 || seen.has(name)) throw new Error('moduleInvalid');
    seen.add(name);
  }

  if (info.version === 2) {
    const manifest = validateCompiledManifest(info.manifest, info.name, info.exports);
    const makeType = (mod, block) => PREFIX + mod.name + ':' + block.id;
    const iconClass = 'taas-icon-mod-' + manifest.id;
    const free = type => {
      if (Object.hasOwn(B.Blocks, type) || calls.has(type)) throw new Error('moduleCollision');
    };
    const main = manifest.blocks.map(block => {
      const type = makeType(manifest, block);
      free(type);
      return {
        type,
        info,
        block,
        def: buildBlockDefinition(type, manifest, block),
        gen: buildBlockGenerator(manifest, block, ORDER),
      };
    });
    const specs = [...main, ...main.flatMap(({ type, block }) =>
      buildShadows(type, manifest, block, ORDER).map(shadow => {
        free(shadow.type);
        return { ...shadow, info, shadow: true };
      }))];
    const blocks = main.map(({ type, block }) => ({
      ...buildToolboxItem(type, block),
      blockKind: block.kind,
    }));
    const undo = () => {
      catalog.delete(info.name);
      for (const { type } of specs) {
        calls.delete(type);
        delete B.Blocks[type];
        delete generator.forBlock[type];
      }
    };
    const entry = {
      info,
      bytes,
      manifest,
      iconClass,
      blocks,
      example: () => buildExample(manifest, makeType),
      category: () => buildCategory(manifest, makeType, iconClass),
    };
    try {
      for (const spec of specs) {
        B.Blocks[spec.type] = { init() { this.jsonInit(spec.def); } };
        calls.set(spec.type, spec);
        generator.forBlock[spec.type] = spec.gen;
      }
      catalog.set(info.name, entry);
      return { entry, undo };
    } catch (error) {
      undo();
      throw error;
    }
  }

  // Legacy TAASMOD1: pure value functions without manifest or icon.
  const specs = info.exports.map(({ name, arity }) => {
    const type = PREFIX + info.name + ':' + name;
    if (Object.hasOwn(B.Blocks, type) || calls.has(type)) throw new Error('moduleCollision');
    const spec = { type, info, name, slots: Array.from({ length: arity }, (_, i) => 'X' + i) };
    spec.gen = v1Handler(spec);
    return spec;
  });
  const blocks = specs.map(({ type, slots }) => ({
    kind: 'block', type, blockKind: 'value',
    inputs: Object.fromEntries(slots.map((slot, i) => [
      slot, { shadow: { type: 'taas_number', fields: { NUM: i ? 2 : 21 } } },
    ])),
  }));
  function undo() {
    catalog.delete(info.name);
    for (const { type } of specs) {
      calls.delete(type);
      delete B.Blocks[type];
      delete generator.forBlock[type];
    }
  }
  const entry = {
    info,
    bytes,
    blocks,
    category: () => ({ kind: 'category', name: info.name, colour: defaultColour, contents: blocks }),
  };
  try {
    for (const spec of specs) {
      const { type, name, slots, gen } = spec;
      B.Blocks[type] = {
        init() {
          this.appendDummyInput().appendField(info.name + '.' + name);
          for (const slot of slots) this.appendValueInput(slot);
          this.setInputsInline(true);
          this.setOutput(true);
          this.setColour(defaultColour);
          this.setTooltip(info.name + '.taasm · ' + name + '/' + slots.length);
        },
      };
      calls.set(type, spec);
      generator.forBlock[type] = gen;
    }
    catalog.set(info.name, entry);
    return { entry, undo };
  } catch (error) {
    undo();
    throw error;
  }
}
