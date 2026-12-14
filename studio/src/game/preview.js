import { DEFAULT_COINS, SCREEN } from './frame.js';

// A literal-only view of the initial stack. Never evaluate Taas to find a
// position. Keep the Blockly IDs beside the preview, not in runtime frames.
const valid = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
export const inWorld = ({ x, y }, world) =>
  valid(x, 12, world.width - 12) && valid(y, 12, world.height - 12);

// Mirror game/setup.rs. Only player controls in the common frame can
// request the old Coins level. Movement inside a numbered sprite's own hat
// moves that sprite, never an implicit player. Never execute a user script.
const classicActions = new Set(['taas_game_move', 'taas_game_target_dx', 'taas_game_target_dy']);
const playerActions = new Set(['taas_game_hero', 'taas_game_look', 'taas_game_gravity', 'taas_game_jump',
  'taas_game_x', 'taas_game_y', 'taas_game_vy', 'taas_game_grounded']);
function frameSetup(tops) {
  let player = false;
  const pending = tops.filter(b => b.type === 'taas_on_tick');
  while (pending.length) {
    const b = pending.pop();
    if (b.next?.block) pending.push(b.next.block);
    if (b.disabledReasons?.length) continue;
    if (classicActions.has(b.type)) return { player: true, classic: true };
    if (playerActions.has(b.type)) player = true;
    for (const input of Object.values(b.inputs ?? {})) {
      const child = input.block ?? input.shadow;
      if (child) pending.push(child);
    }
  }
  return { player, classic: false };
}

export function layout(state) {
  const tops = state.blocks?.blocks?.filter(b => !b.disabledReasons?.length) ?? [];
  const starts = tops.filter(b => b.type === 'taas_on_start');
  if (starts.length !== 1) return null;
  const start = starts[0];
  let neutral = false;
  let hero, look, background;
  let explicitLevel = false, gravitySet = false;
  let world = SCREEN, view = SCREEN, x = 50, y = 150;
  let coins = [], platforms = [], gravity = 0;
  const objects = new Map(), wardrobes = new Map(), labels = new Map(), physics = new Map();

  for (let b = start.inputs?.BODY?.block; b; b = b.next?.block) {
    if (b.disabledReasons?.length) continue;
    const value = slot => {
      const input = b.inputs?.[slot];
      const child = input?.block ?? input?.shadow;
      return child?.type === 'taas_number' && !child.disabledReasons?.length ? child.fields?.NUM : undefined;
    };
    const position = { x: value('X'), y: value('Y') };
    const size = { width: value('WIDTH'), height: value('HEIGHT') };
    switch (b.type) {
      case 'taas_game_blank':
        if (neutral || explicitLevel || hero || look || gravitySet || objects.size || coins.length) return null;
        neutral = true;
        break;
      case 'taas_game_scene':
      case 'taas_game_world':
        world = b.type === 'taas_game_scene' ? SCREEN : size;
        if (!Number.isInteger(world.width) || !Number.isInteger(world.height) ||
            !valid(world.width, 420, 16384) || !valid(world.height, 300, 16384)) return null;
        explicitLevel = true;
        view = SCREEN;
        gravity = 0;
        coins = [];
        platforms = [];
        objects.clear();
        wardrobes.clear();
        labels.clear();
        physics.clear();
        gravitySet = false;
        // Both explicit level blocks also place the hero.
        // fall through
      case 'taas_game_hero':
        if (!inWorld(position, world)) return null;
        ({ x, y } = position);
        hero = b;
        break;
      case 'taas_game_look':
        look = b;
        break;
      case 'taas_game_sprite': {
        const id = Number(b.fields?.INDEX);
        if (!Number.isInteger(id) || !valid(id, 1, 16) || !inWorld(position, world)) return null;
        objects.set(id, { id, ...position, asset: b.fields.ASSET, block: b.id });
        break;
      }
      case 'taas_game_name': {
        const id = Number(b.fields?.OWNER);
        if (!Number.isInteger(id) || !valid(id, 0, 16) || labels.has(id)) return null;
        labels.set(id, { name: b.fields.LABEL.trim(), labelBlock: b.id });
        break;
      }
      case 'taas_game_costume': {
        const id = Number(b.fields?.OWNER);
        if (!Number.isInteger(id) || !valid(id, 0, 16)) return null;
        const list = wardrobes.get(id) ?? [];
        if (!list.includes(b.fields.ASSET)) list.push(b.fields.ASSET);
        wardrobes.set(id, list);
        break;
      }
      case 'taas_game_coin':
        if (!inWorld(position, world) || coins.length >= 64) return null;
        coins.push(position);
        break;
      case 'taas_game_platform':
        if (!valid(position.x, 0, world.width) || !valid(position.y, 0, world.height) ||
            !valid(size.width, 8, world.width - position.x) ||
            !valid(size.height, 4, world.height - position.y) ||
            platforms.length >= 32) return null;
        platforms.push({ ...position, ...size });
        break;
      case 'taas_game_camera':
        if (!Number.isInteger(size.width) || !Number.isInteger(size.height) ||
            !valid(size.width, 96, Math.min(world.width, 1024)) ||
            !valid(size.height, 96, Math.min(world.height, 1024))) return null;
        view = size;
        break;
      case 'taas_game_gravity':
      case 'taas_game_physics': {
        const legacy = b.type === 'taas_game_gravity';
        const id = legacy ? 0 : Number(b.fields?.OWNER);
        if (!Number.isInteger(id) || !valid(id, 0, 16)) return null;
        const g = value('G');
        if (legacy) gravitySet = true;
        if (id === 0) gravity = g ?? 0;
        physics.set(id, { physicsBlock: b.id, gravity: g, linked: g !== 0 && g !== 900 });
        break;
      }
      case 'taas_game_background': background = b.fields?.ASSET; break;
      case 'taas_game_say': case 'taas_game_sound':
      case 'taas_var_decl': case 'taas_const_decl': case 'taas_var_set': break;
      default: return null;
    }
  }

  const scoped = neutral || (!explicitLevel && tops.some(b => b.type === 'taas_sprite_frame'));
  const frame = scoped ? { player: false, classic: false } : frameSetup(tops);
  const owned = tops.some(b => ['taas_sprite_start', 'taas_sprite_frame', 'taas_sprite_click', 'taas_sprite_receive']
    .includes(b.type) && Number(b.fields?.OWNER) === 0);
  const hasPlayer = !!(hero || look || (!scoped && gravitySet) || owned || wardrobes.has(0) || frame.player);
  if (!explicitLevel && !coins.length && frame.classic) coins = [...DEFAULT_COINS];
  const actors = hasPlayer ? {} : { 0: { hidden: true } };
  const camera = {
    ...view,
    x: hasPlayer ? Math.max(0, Math.min(world.width - view.width, x - view.width / 2)) : 0,
    y: hasPlayer ? Math.max(0, Math.min(world.height - view.height, y - view.height / 2)) : 0,
  };
  const sprites = [...objects.values()].map(item => {
    const g = physics.get(item.id)?.gravity;
    return g > 0 ? { ...item, gravity: g } : item;
  });
  const costume = look?.fields?.ASSET ?? 'default';
  const player = { id: 0, asset: costume, x, y, block: hero?.id, look: look?.id };
  // Match game/costumes.rs: explicit slots keep their numbers, even when
  // a different initial costume is selected. Keep lists out of frames.
  const items = (hasPlayer ? [player, ...sprites] : sprites).map(item => {
    const declared = wardrobes.get(item.id) ?? [];
    const costumes = declared.includes(item.asset) ? declared : [...declared, item.asset];
    const body = physics.get(item.id);
    // A reference alone must not create an implicit player. Old Coins
    // remains editable; add an explicit player before addressing it by ID.
    const implicit = !item.id && !hero && !look && !declared.length && !gravitySet;
    return { ...item, ...labels.get(item.id), ...body, costumes, registered: declared.length,
      canTogglePhysics: !implicit && !body?.linked };
  });
  return { start: start.id, items, level: { x, y, world, camera, coins, platforms, gravity, background, costume, sprites, actors } };
}

export function previewLevel(state) {
  return layout(state)?.level ?? null;
}
