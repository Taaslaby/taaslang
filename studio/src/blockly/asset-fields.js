import { MAX_ITEMS } from '../game/sprites.js';
import { COIN, FOX, SNOW_FOX } from '../game/fox.js';

// A disposable validation workspace and the visible editor can contain
// different assets simultaneously. Never mutate a global Blockly dropdown.
const projects = new WeakMap();
export const assetsFor = workspace => projects.get(workspace) ?? projects.get(workspace?.targetWorkspace);
export function useAssets(workspace, assets) {
  if (assets) projects.set(workspace, assets);
  else projects.delete(workspace);
}

const places = [['Алаас', 'алаас'], ['Ойуур', 'ойуур'], ['Дьиэ', 'дьиэ']];
const backdrops = [['Төрүт', 'default']];
// Must equal game.json "costumes" (checked by a test); labels are Sakha.
export const BUILTIN_COSTUMES = [['Харыйа', 'default'], ['Саһыл', FOX], ['Маҥан саһыл', SNOW_FOX], ['Монета', COIN]];
const skins = BUILTIN_COSTUMES;
const builtins = type => type === 'taas_story_place' ? places :
  type === 'taas_game_background' ? backdrops : skins;
// One inventory for both project validation and Blockly's cached dropdowns.
const pictureFields = new Map([
  ['taas_story_place', 'PLACE'], ['taas_game_background', 'ASSET'], ['taas_sprite_wear', 'ASSET'],
  ['taas_game_sprite', 'ASSET'], ['taas_game_costume', 'ASSET'],
]);

export function pictureUses(workspace) {
  const count = new Map();
  for (const block of workspace.getAllBlocks(false)) {
    const field = pictureFields.get(block.type);
    const id = field && block.getFieldValue(field);
    if (typeof id === 'string' && id.startsWith('png_')) count.set(id, (count.get(id) ?? 0) + 1);
  }
  return count;
}

export function refreshPictureFields(workspace) {
  for (const [type, field] of pictureFields) {
    for (const block of workspace.getBlocksByType(type, false)) block.getField(field).getOptions(false);
  }
}

export function pictureField(name) {
  return { type: 'field_dropdown', name, options() {
    const block = this.getSourceBlock();
    const assets = assetsFor(block?.workspace);
    const options = !block && name === 'PLACE' ? places : builtins(block?.type);
    return [...options, ...(assets?.records ?? []).map(item => ['PNG · ' + item.name, item.id])];
  } };
}

export function checkPicture(block, assets) {
  const field = pictureFields.get(block.type);
  if (!field) return;
  // Same range as the editor's object numbers (1…MAX_ITEMS); the stage has no costume.
  const number = key => /^[1-9][0-9]{0,2}$/.test(block.fields?.[key] ?? '') && Number(block.fields[key]) <= MAX_ITEMS;
  if (block.type === 'taas_game_costume' && !number('OWNER')) throw new Error('bundleInvalid');
  if (block.type === 'taas_game_sprite' && !number('INDEX')) throw new Error('bundleInvalid');
  const options = builtins(block.type);
  const value = block.fields?.[field];
  if (!options.some(([, id]) => id === value) && !assets?.get(value)) {
    throw new Error(value?.startsWith?.('png_') ? 'assetMissing' : 'bundleInvalid');
  }
}
