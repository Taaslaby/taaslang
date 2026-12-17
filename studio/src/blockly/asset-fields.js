import { MAX_ITEMS } from '../game/sprites.js';
import { COIN, FOX, SNOW_FOX } from '../game/fox.js';
import { parseSamplePattern, WAV_PATTERN_ID } from '../modules/sample-pattern.js';

// A disposable validation workspace and the visible editor can contain
// different assets simultaneously. Never mutate a global Blockly dropdown.
const projects = new WeakMap();
export const assetsFor = workspace => projects.get(workspace) ?? projects.get(workspace?.targetWorkspace);
export function useAssets(workspace, assets) {
  if (assets) projects.set(workspace, assets);
  else projects.delete(workspace);
}

const backdrops = [
  ['Төрүт', 'default'],
  ['Алаас', 'алаас'],
  ['Түүн', 'түүн'],
  ['Куйаар', 'куйаар'],
  ['Хаар', 'хаар'],
  ['Хаспах', 'хаспах'],
];
// Must equal game.json "costumes" (checked by a test); labels are Sakha.
export const BUILTIN_COSTUMES = [['Харыйа', 'default'], ['Саһыл', FOX], ['Маҥан саһыл', SNOW_FOX], ['Монета', COIN]];
const skins = BUILTIN_COSTUMES;
const builtins = type => type === 'taas_game_background' ? backdrops : skins;
// One inventory for both project validation and Blockly's cached dropdowns.
const pictureFields = new Map([
  ['taas_game_background', 'ASSET'], ['taas_sprite_wear', 'ASSET'],
  ['taas_game_sprite', 'ASSET'], ['taas_game_costume', 'ASSET'],
]);

const sounds = [
  ['Монета', 'монета'], ['Ыстан', 'ыстан'], ['Кыайыы', 'кыайыы'],
  ['Охтуу', 'охтуу'], ['Баттаа', 'баттаа'],
];
const mediaFields = new Map([
  ['taas_game_sound', 'SOUND'],
  ['taas_sprite_animation', 'ANIMATION'],
  ['taas_sprite_animation_restart', 'ANIMATION'],
]);

// Dynamic labels follow renames without changing the saved ID or creating
// a Blockly edit event. Keep FieldDropdown's built-in value validation.
export function registerMediaFields(B) {
  class MediaChoice extends B.FieldDropdown {
    static fromJson({ name }) {
      return new MediaChoice(mediaOptions(name));
    }
    getText_() {
      const project = assetsFor(this.getSourceBlock()?.workspace);
      return project?.findMedia(this.getValue())?.record.name ?? super.getText_();
    }
  }
  B.fieldRegistry.register('field_taas_media', MediaChoice);
}

export const mediaField = name => ({ type: 'field_taas_media', name });

function mediaOptions(name) {
  return function () {
    const assets = assetsFor(this.getSourceBlock()?.workspace);
    const prefix = name === 'SOUND' ? 'wav_' : 'anim_';
    const options = (assets?.media ?? []).filter(entry => entry.id.startsWith(prefix))
      .map(entry => [entry.name, entry.id]);
    // A blank animation is an editable placeholder, never a dangling ID.
    return name === 'SOUND' ? [...sounds, ...options] : [...options, ['—', 'none']];
  };
}

function checkMedia(block, assets, field) {
  const id = block.fields?.[field];
  if (field === 'SOUND' ? sounds.some(([, name]) => id === name) : id === 'none') return;
  if (typeof id !== 'string' || !id.startsWith(field === 'SOUND' ? 'wav_' : 'anim_') ||
      !assets?.findMedia(id)) throw new Error('mediaMissing');
}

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
  for (const ws of [workspace, workspace.getFlyout?.()?.getWorkspace()]) {
    for (const [type, slot] of mediaFields) {
      for (const block of ws?.getBlocksByType(type, false) ?? []) {
        const field = block.getField(slot);
        field.getOptions(false);
        if (ws.rendered) field.forceRerender();
      }
    }
    for (const block of ws?.getAllBlocks(false) ?? []) {
      const text = block.getField('TEXT');
      if (text?.isSampleMediaField_) {
        text.getOptions?.(false);
        if (ws.rendered) text.forceRerender();
      }
    }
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
  const media = mediaFields.get(block.type);
  if (media) return checkMedia(block, assets, media);
  if (typeof block.type === 'string' && block.type.includes('__') && typeof block.fields?.TEXT === 'string') {
    const raw = block.fields.TEXT;
    if (WAV_PATTERN_ID.test(raw)) {
      if (!assets?.findMedia(raw)) throw new Error('mediaMissing');
      return;
    }
    if (raw.includes('wav_')) {
      const parsed = parseSamplePattern(raw);
      if (parsed) {
        for (const track of parsed.tracks) {
          if (!assets?.findMedia(track.id)) throw new Error('mediaMissing');
        }
        return;
      }
    }
  }
  const field = pictureFields.get(block.type);
  if (!field) return;
  // Same range as the editor's object numbers (1…MAX_ITEMS); the stage has no costume.
  const number = key => /^[1-9][0-9]{0,2}$/.test(block.fields?.[key] ?? '') && Number(block.fields[key]) <= MAX_ITEMS;
  if (block.type === 'taas_game_costume' && !number('OWNER')) throw new Error('bundleInvalid');
  if (block.type === 'taas_game_sprite' && !number('INDEX')) throw new Error('bundleInvalid');
  const options = builtins(block.type);
  const value = block.fields?.[field];
  if (block.type === 'taas_game_background' && typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)) return;
  if (!options.some(([, id]) => id === value) && !assets?.get(value)) {
    throw new Error(value?.startsWith?.('png_') ? 'assetMissing' : 'bundleInvalid');
  }
}
