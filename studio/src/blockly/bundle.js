import { LEGACY_GAME, LEGACY_TYPES, migrateGame } from '../project/game-v1.js';
import { GAME_BUILTIN } from '../modules/game.js';
import { ProjectAssets } from '../project/assets.js';
import { PREFIX, connectModules, isModuleShadow, moduleData, moduleForBlock, stageModules } from '../modules/registry.js';
import { assetsFor, checkPicture, useAssets } from './asset-fields.js';
import { checkScene } from '../game/scene.js';
import { checkFolders } from './folders.js';
import { TOOLBOX } from './blocks.js';
import { LIBRARY_SHADOWS, LIBRARY_TYPES } from '../modules/library.js';
import { createTaasGenerator, generateTaasProgram } from './generator.js';
import { MAX_BYTES, MAX_PROJECT_BYTES, checkManifest, encodeProject, invalid, only,
  parseProject, record, sameData } from '../project/bundle-format.js';

export { MAX_BYTES, MAX_PROJECT_BYTES };

const MAX_BLOCKS = 512;
const MAX_DEPTH = 96;
const TYPES = new Set([...TOOLBOX.contents.flatMap(category =>
  category.contents.filter(c => c.kind === 'block').map(c => c.type)), ...LIBRARY_TYPES]);
const boundedText = value => typeof value === 'string' && value.length <= 8192;
const coordinate = value => Number.isFinite(value) && Math.abs(value) <= 1_000_000;

function checkWorkspace(state, assets, legacy = false) {
  only(state, ['blocks', 'scene', 'folders']);
  only(state.blocks, ['languageVersion', 'blocks']);
  if ('scene' in state) {
    try { checkScene(state.scene); } catch { invalid(); }
    const pictures = [
      state.scene.background,
      ...(state.scene.parallax ?? []).map(l => l.kind),
      ...state.scene.nodes.flatMap(n => n.costumes ?? [n.costume]),
    ];
    for (const id of pictures) if (id.startsWith('png_') && !assets?.get(id)) invalid('assetMissing');
  }
  if (state.blocks.languageVersion !== 0 || !Array.isArray(state.blocks.blocks)) invalid();
  const ids = new Set();
  const required = new Map();

  function connection(conn, depth, isNext) {
    only(conn, isNext ? ['block'] : ['block', 'shadow']);
    if (!Object.keys(conn).length) invalid();
    if (Object.hasOwn(conn, 'shadow')) {
      const kind = conn.shadow?.type;
      if (!['taas_number', 'taas_text', 'taas_colour'].includes(kind) && !LIBRARY_SHADOWS.has(kind) && !isModuleShadow(kind)) invalid();
      visit(conn.shadow, depth + 1);
    }
    if (Object.hasOwn(conn, 'block')) visit(conn.block, depth + 1);
  }

  function visit(block, depth) {
    if (depth > MAX_DEPTH || ids.size >= MAX_BLOCKS) invalid('bundleLarge');
    only(block, ['type', 'id', 'x', 'y', 'fields', 'inputs', 'next', 'collapsed', 'inline',
      'disabledReasons', 'icons']);
    const { type, id } = block;
    let external = false;
    if (typeof type === 'string' && type.startsWith(PREFIX)) {
      const module = moduleForBlock(type);
      if (!module) invalid('bundleExternal');
      required.set(module.name, { name: module.name, fingerprint: module.sha256, data: moduleData(module.name) });
      external = true;
    }
    if (!external && !TYPES.has(type) && !(legacy && LEGACY_TYPES.has(type))) invalid('bundleUnknownBlock');
    if (typeof id !== 'string' || !id || id.length > 128 ||
        /[\s\x00-\x1f"'<>]/.test(id) || Object.hasOwn(Object.prototype, id) || ids.has(id)) invalid();
    ids.add(id);
    // The old costume socket was a number. The new image reference will
    // be checked again after conversion, including on disabled stacks.
    if (legacy && type === 'taas_game_look') {
      checkPicture({ type: 'taas_game_sprite', fields: { ...block.fields, INDEX: '1' } }, assets);
    } else if (legacy && type === 'taas_game_costume' && block.fields?.OWNER === '0') {
      checkPicture({ type, fields: { ...block.fields, OWNER: '1' } }, assets);
    } else if (!(legacy && type === 'taas_sprite_wear' && block.inputs?.COSTUME)) {
      checkPicture(block, assets);
    }
    if (depth === 1) {
      if (!coordinate(block.x) || !coordinate(block.y)) invalid();
    } else if ('x' in block || 'y' in block) invalid();
    for (const prop of ['collapsed', 'inline']) {
      if (prop in block && typeof block[prop] !== 'boolean') invalid();
    }
    if ('disabledReasons' in block && (!Array.isArray(block.disabledReasons) ||
        block.disabledReasons.length > 4 || !block.disabledReasons.every(boundedText))) invalid();
    if ('icons' in block) {
      only(block.icons, ['comment']);
      const c = block.icons.comment;
      only(c, ['text', 'pinned', 'height', 'width']);
      if (!boundedText(c.text) || typeof c.pinned !== 'boolean' ||
          ![c.height, c.width].every(n => Number.isFinite(n) && n > 0 && n <= 4096)) invalid();
    }
    for (const group of ['fields', 'inputs']) {
      if (!(group in block)) continue;
      if (!record(block[group])) invalid();
      for (const [slot, value] of Object.entries(block[group])) {
        if (!/^[A-Z][A-Z_0-9]{0,31}$/.test(slot)) invalid();
        if (group === 'inputs') connection(value, depth, false);
        else if (slot === 'NUM' ? !Number.isFinite(value) : !boundedText(value)) invalid();
      }
    }
    if ('next' in block) connection(block.next, depth, true);
  }
  for (const block of state.blocks.blocks) visit(block, 1);
  if ('folders' in state) {
    const topIds = new Set(state.blocks.blocks.map(b => b.id));
    try { checkFolders(state.folders, topIds); } catch { invalid(); }
  }
  const modules = [...required.values()].sort((a, b) => a.name < b.name ? -1 : a.name === b.name ? 0 : 1);
  return { modules, game: legacy ? LEGACY_GAME : GAME_BUILTIN };
}

function snapshot(B, workspace) {
  const state = B.serialization.workspaces.save(workspace);
  if (!state.blocks) state.blocks = { languageVersion: 0, blocks: [] };
  return state;
}

export function saveBundle(B, workspace) {
  const state = snapshot(B, workspace);
  const assets = assetsFor(workspace);
  return encodeProject(state, checkWorkspace(state, assets), assets?.records, assets?.media);
}

function validate(B, file, assets) {
  const legacy = file.manifest.builtins?.[0] === LEGACY_GAME;
  // Limit both the original and the result, including old markers or
  // shadows which disappear during conversion. Never run imported code.
  const source = checkWorkspace(file.workspace, assets, legacy);
  checkManifest(file, source, assets?.records, assets?.media);
  const workspace = legacy ? migrateGame(file.workspace) : file.workspace;
  if (legacy) {
    const requirements = checkWorkspace(workspace, assets);
    if (!sameData(source.modules, requirements.modules)) invalid();
    encodeProject(workspace, requirements, assets?.records, assets?.media);
  }
  // Load into a separate Blockly instance before changing the current project.
  const scratch = new B.Workspace();
  useAssets(scratch, assets);
  try {
    B.serialization.workspaces.load(workspace, scratch);
    if (!sameData(workspace, snapshot(B, scratch))) invalid();
    generateTaasProgram(scratch, createTaasGenerator());
  } catch {
    invalid();
  } finally {
    scratch.dispose();
  }
  return workspace;
}

// Synchronous API for existing v1 tools. The browser uses readProject so
// a corrupt bitmap cannot be accepted just because its JSON looked right.
// «Фон өҥө» used to keep its colour in a field; it is a colour socket now.
function upgrade(file) {
  const walk = block => {
    if (!record(block)) return;
    if (block.type === 'taas_game_background_color' && typeof block.fields?.COLOR === 'string' && !block.inputs?.COLOR) {
      const { COLOR, ...fields } = block.fields;
      if (Object.keys(fields).length) block.fields = fields;
      else delete block.fields;
      block.inputs = { ...block.inputs, COLOR: { shadow: { type: 'taas_colour', id: block.id + '_c', fields: { TEXT: COLOR.toLowerCase() } } } };
    }
    for (const input of Object.values(record(block.inputs) ? block.inputs : {})) {
      walk(input?.block);
      walk(input?.shadow);
    }
    walk(block.next?.block);
  };
  const blocks = file.workspace?.blocks?.blocks;
  if (Array.isArray(blocks)) blocks.forEach(walk);
  return file;
}

export function readBundle(B, text) {
  const file = upgrade(parseProject(text, MAX_BYTES));
  if (file.manifest.version !== 1) invalid('bundleVersion');
  return validate(B, file);
}

async function decodeProject(B, file, decode, withModules = apply => apply()) {
  let assets;
  try {
    const records = file.manifest.assets;
    assets = records.length ? await ProjectAssets.open(records, decode) : new ProjectAssets(decode);
    if (file.manifest.media) assets.loadMedia(file.manifest.media);
    const workspace = withModules(() => validate(B, file, assets));
    return { workspace, assets, migrated: workspace !== file.workspace };
  } catch (error) {
    assets?.dispose();
    throw error;
  }
}

// Tools without a UI commit a successful read immediately.
export async function readProject(B, text, decode, install) {
  const file = upgrade(parseProject(text));
  const disconnect = await connectModules(file.manifest.modules, install);
  try {
    return await decodeProject(B, file, decode);
  } catch (error) {
    disconnect();
    throw error;
  }
}

// In Studio, validation does not mean the user accepted the replacement.
// Nothing is registered while the candidate waits for a decision.
export async function prepareProject(B, text, modules) {
  const file = upgrade(parseProject(text));
  const withModules = await stageModules(file.manifest.modules, modules);
  const candidate = await decodeProject(B, file, undefined, withModules);
  return { ...candidate, commit: apply => withModules(apply, true) };
}
