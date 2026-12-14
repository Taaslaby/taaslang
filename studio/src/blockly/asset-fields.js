import { FOX, SNOW_FOX } from '../game/fox.js';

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
const skins = [...backdrops, ['Саһыл', FOX], ['Маҥан саһыл', SNOW_FOX]];
const builtins = type => type === 'taas_story_place' ? places :
  type === 'taas_game_background' ? backdrops : skins;
// One inventory for both project validation and Blockly's cached dropdowns.
const pictureFields = new Map([
  ['taas_story_place', 'PLACE'], ['taas_game_background', 'ASSET'], ['taas_game_look', 'ASSET'],
  ['taas_game_sprite', 'ASSET'], ['taas_game_costume', 'ASSET'],
]);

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
  if (block.type === 'taas_game_costume' && !/^(?:[0-9]|1[0-6])$/.test(block.fields?.OWNER)) {
    throw new Error('bundleInvalid');
  }
  if (block.type === 'taas_game_sprite' && !/^(?:[1-9]|1[0-6])$/.test(block.fields?.INDEX)) {
    throw new Error('bundleInvalid');
  }
  const options = builtins(block.type);
  const value = block.fields?.[field];
  if (!options.some(([, id]) => id === value) && !assets?.get(value)) {
    throw new Error(value?.startsWith?.('png_') ? 'assetMissing' : 'bundleInvalid');
  }
}
