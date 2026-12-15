// The last heroic-player bundle and early object builds both announced
// оонньуу@1. Inspect *typed blocks*, never text or filenames. This runs
// between two complete size/shape checks, before Blockly or the live project.
import { emptyScene } from '../game/scene.js';
import { invalid, only } from './bundle-format.js';

export const LEGACY_GAME = 'оонньуу@1';
export const LEGACY_TYPES = new Set([
  'taas_game_blank', 'taas_game_scene', 'taas_game_hero', 'taas_game_look',
  'taas_game_gravity', 'taas_game_coin', 'taas_game_score',
  'taas_game_target_dx', 'taas_game_target_dy',
]);
const CLASSIC = [[115, 150], [185, 60], [260, 150], [345, 220], [390, 95]];
const reject = (key = 'bundleLegacy') => invalid(key);
const oldWear = b => b.type === 'taas_sprite_wear' && b.inputs?.COSTUME;
const oldWorld = b => b.type === 'taas_game_world' && (b.inputs?.X || b.inputs?.Y);
const old = b => LEGACY_TYPES.has(b.type) || oldWear(b) || oldWorld(b);

function walk(block, visit) {
  visit(block);
  for (const slot of Object.values(block.inputs ?? {})) {
    if (slot.block) walk(slot.block, visit);
    if (slot.shadow) walk(slot.shadow, visit);
  }
  if (block.next) walk(block.next.block, visit);
}

function chain(first) {
  const list = [];
  for (let b = first; b; b = b.next?.block) list.push(b);
  return list;
}

function relink(start, list) {
  for (const [i, block] of list.entries()) {
    if (list[i + 1]) block.next = { block: list[i + 1] };
    else delete block.next;
  }
  if (list.length) start.inputs = { BODY: { block: list[0] } };
  else delete start.inputs;
}

// Do not drop a connected expression, a disabled block or an annotation in
// order to produce a superficially valid replacement.
function shape(b, fields = [], inputs = []) {
  only(b.fields ?? {}, fields);
  only(b.inputs ?? {}, inputs);
  if (b.disabledReasons?.length || fields.some(k => !(k in (b.fields ?? {}))) ||
      inputs.some(k => !(k in (b.inputs ?? {})))) reject();
}

function costumeSlot(block, list) {
  shape(block, [], ['COSTUME']);
  const { block: literal, shadow } = block.inputs.COSTUME;
  for (const b of [literal, shadow].filter(Boolean)) {
    if (b.type !== 'taas_number' || b.icons || b.disabledReasons?.length) reject('bundleLegacyCostume');
    only(b, ['type', 'id', 'fields']);
    only(b.fields, ['NUM']);
  }
  const n = (literal ?? shadow).fields.NUM;
  if (!Number.isInteger(n) || !list?.[n - 1]) reject('bundleLegacyCostume');
  block.fields = { ASSET: list[n - 1] };
  delete block.inputs;
}

export function migrateGame(input) {
  const state = structuredClone(input);
  const tops = state.blocks.blocks;
  const blocks = [];
  for (const top of tops) walk(top, b => blocks.push(b));
  if (!blocks.some(old)) {
    // №0 may mean the old hero or the new stage. Do not silently attach a
    // standalone legacy stack to the stage without any object-era evidence.
    const ambiguous = blocks.some(b => b.fields?.OWNER === '0' || b.fields?.TARGET === '0');
    const objectMode = state.scene || blocks.some(b =>
      /^taas_game_(tag|count|parent|object|follow|world|solid|clone|delete|this|other|turn|size|goto)$/.test(b.type));
    if (ambiguous && !objectMode) reject();
    return input;
  }
  if (blocks.some(b => /^taas_game_target_d[xy]$/.test(b.type))) reject('bundleLegacyTarget');
  const starts = tops.filter(b => b.type === 'taas_on_start');
  const ticks = tops.filter(b => b.type === 'taas_on_tick');
  if (state.scene || starts.length !== 1 || ticks.length > 1 || starts[0].disabledReasons?.length) reject();
  const start = starts[0], tick = ticks[0];
  only(start.inputs ?? {}, ['BODY']);
  if (start.inputs?.BODY) only(start.inputs.BODY, ['block']);
  const setup = chain(start.inputs?.BODY?.block);
  const ofType = t => setup.filter(b => b.type === 'taas_game_' + t);
  const [look] = ofType('look');
  const [blank] = ofType('blank');
  const explicit = setup.filter(b => oldWorld(b) || b.type === 'taas_game_scene');
  const placements = [...explicit, ...ofType('hero')];
  if (placements.length > 1 || ofType('look').length > 1 || ofType('blank').length > 1 ||
      explicit.some(b => b !== setup[0]) || (blank && (blank !== setup[0] || explicit.length))) reject();
  if (look) shape(look, ['ASSET']);
  if (blank) shape(blank);
  if (look?.icons || blank?.icons) reject();
  // Only straight-line, unambiguous declarations can be removed or remapped.
  for (const b of blocks) {
    if ((old(b) || ['taas_game_sprite', 'taas_game_costume'].includes(b.type)) &&
        !oldWear(b) && b.type !== 'taas_game_score' &&
        (!setup.includes(b) || b.disabledReasons?.length)) reject();
  }
  const ids = new Set(blocks.map(b => b.id));
  let seq = 0;
  function fresh() {
    do { seq++; } while (ids.has('legacy-' + seq));
    return 'legacy-' + seq;
  }
  const number = NUM => ({ shadow: { type: 'taas_number', id: fresh(), fields: { NUM } } });
  const occupied = new Set();
  for (const b of blocks) {
    for (const slot of ['INDEX', 'OWNER', 'TARGET', 'OBJECT', 'PARENT']) {
      const id = Number(b.fields?.[slot]);
      if (Number.isInteger(id) && id > 0) occupied.add(id);
    }
  }
  const allocate = () => {
    for (let id = 1; id <= 32; id++) if (!occupied.has(id)) {
      occupied.add(id);
      return String(id);
    }
    reject('bundleLegacyLimit');
  };
  const frame = [];
  if (tick) walk(tick, b => frame.push(b));
  const move = frame.some(b => b.type === 'taas_game_move');
  const oldFrame = frame.some(b => /^taas_game_(move|jump|x|y|vy|grounded|touching)$/.test(b.type));
  const scoped = blank || (!explicit.length && tops.some(b => b.type === 'taas_sprite_frame'));
  if (scoped && oldFrame) reject();
  const needsHero = placements.length || look || ofType('gravity').length || oldFrame ||
    blocks.some(b => b.fields?.OWNER === '0' || b.fields?.TARGET === '0');
  const hero = needsHero ? allocate() : undefined;
  const tag = 'монета';
  const coins = ofType('coin');
  const classic = !scoped && !explicit.length && !coins.length && move;
  const total = classic ? CLASSIC.length : coins.length;
  if (total && (!hero || blocks.some(b => b.fields?.TAG === tag || b.fields?.TARGET === 'tag:' + tag))) reject();
  const converted = [];
  const player = (b, inputs) => ({
    ...b, type: 'taas_game_sprite', fields: { INDEX: hero, ASSET: look?.fields.ASSET ?? 'fox' }, inputs,
  });
  if (hero && !placements.length) {
    converted.push(player({ id: fresh() }, { X: number(50), Y: number(150) }));
  }
  for (const b of setup) {
    if (b === blank || b === look) continue;
    if (oldWorld(b)) {
      shape(b, [], ['WIDTH', 'HEIGHT', 'X', 'Y']);
      const { WIDTH, HEIGHT, X, Y } = b.inputs;
      converted.push({ ...b, inputs: { WIDTH, HEIGHT } }, player({ id: fresh() }, { X, Y }),
        { type: 'taas_game_follow', id: fresh(), fields: { OWNER: hero } });
    } else if (placements.includes(b)) {
      shape(b, [], ['X', 'Y']);
      converted.push(player(b, b.inputs));
    } else if (b.type === 'taas_game_gravity') {
      shape(b, [], ['G']);
      converted.push({ ...b, type: 'taas_game_physics', fields: { OWNER: hero } });
    } else if (b.type === 'taas_game_coin') {
      shape(b, [], ['X', 'Y']);
      const id = allocate();
      converted.push({ ...b, type: 'taas_game_sprite', fields: { INDEX: id, ASSET: 'coin' } },
        { type: 'taas_game_tag', id: fresh(), fields: { OWNER: id, TAG: tag } });
    } else converted.push(b);
  }
  if (tick && oldFrame) {
    if (tick.fields || tops.some(b => b.type === 'taas_sprite_frame' && b.fields?.OWNER === '0')) reject();
    tick.type = 'taas_sprite_frame';
    tick.fields = { OWNER: hero };
  }
  for (const b of blocks) {
    if (b.fields?.OWNER === '0') b.fields.OWNER = hero;
    if (b.fields?.TARGET === '0') b.fields.TARGET = hero;
    if (b.type === 'taas_game_score') {
      shape(b);
      b.type = 'taas_arith';
      b.fields = { OP: '-' };
      b.inputs = { A: number(total), B: { block: { type: 'taas_game_count', id: fresh(), fields: { TAG: tag } } } };
    }
  }
  relink(start, converted);
  const looks = new Map(), wardrobes = new Map();
  for (const b of converted) {
    if (b.type === 'taas_game_sprite') {
      const { INDEX, ASSET } = b.fields;
      if (looks.has(INDEX)) reject();
      looks.set(INDEX, ASSET);
    } else if (b.type === 'taas_game_costume') {
      const { OWNER, ASSET } = b.fields;
      if (!looks.has(OWNER)) reject('bundleLegacyCostume');
      const list = wardrobes.get(OWNER) ?? [];
      if (!list.includes(ASSET)) list.push(ASSET);
      wardrobes.set(OWNER, list);
    }
  }
  // Old slots were explicit declarations followed by the initial costume.
  // The new engine starts its cycle at the current costume. A different
  // cyclic order cannot safely be guessed.
  for (const [id, initial] of looks) {
    const list = wardrobes.get(id) ?? [];
    if (!list.includes(initial)) list.push(initial);
    const at = list.indexOf(initial);
    if (at > 0 && at !== list.length - 1) reject('bundleLegacyCostume');
    wardrobes.set(id, list);
  }
  for (const top of tops) walk(top, b => {
    if (oldWear(b)) costumeSlot(b, wardrobes.get(top.fields?.OWNER));
  });
  if (classic) {
    // Implicit pickups become ordinary, editable scene data. Keep the
    // original stack layout and avoid growing setup over an existing hat.
    state.scene = { ...emptyScene(), nodes: CLASSIC.map(([x, y]) =>
      ({ id: Number(allocate()), x, y, costume: 'coin', tags: [tag] })) };
  }
  if (total) {
    tops.push({ type: 'taas_sprite_contact', id: fresh(), x: Math.max(...tops.map(b => b.x)) + 560, y: 24,
      fields: { OWNER: hero, TARGET: 'tag:' + tag }, inputs: { BODY: { block: {
        type: 'taas_game_delete', id: fresh(), fields: { OBJECT: 'other' },
      } } } });
  }
  return state;
}
