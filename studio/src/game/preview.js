import { DEFAULT_COINS, SCREEN } from './frame.js';

// A literal-only view of the initial stack. Never evaluate Taas to find a
// position. Keep the Blockly IDs beside the preview, not in runtime frames.
const valid = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
export const inWorld = ({ x, y }, world) =>
  valid(x, 12, world.width - 12) && valid(y, 12, world.height - 12);

export function layout(state) {
  const starts = state.blocks?.blocks?.filter(b => b.type === 'taas_on_start' && !b.disabledReasons?.length) ?? [];
  if (starts.length !== 1) return null;
  const start = starts[0];
  let hero, look, background;
  let world = SCREEN, view = SCREEN, x = 50, y = 150;
  let coins = [...DEFAULT_COINS], platforms = [], gravity = 0;
  const objects = new Map(), wardrobes = new Map();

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
      case 'taas_game_scene':
      case 'taas_game_world':
        world = b.type === 'taas_game_scene' ? SCREEN : size;
        if (!Number.isInteger(world.width) || !Number.isInteger(world.height) ||
            !valid(world.width, 420, 16384) || !valid(world.height, 300, 16384)) return null;
        view = SCREEN;
        gravity = 0;
        coins = [];
        platforms = [];
        objects.clear();
        wardrobes.clear();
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
      case 'taas_game_gravity': gravity = value('G') ?? 0; break;
      case 'taas_game_background': background = b.fields?.ASSET; break;
      case 'taas_game_say': case 'taas_game_sound':
      case 'taas_var_decl': case 'taas_const_decl': case 'taas_var_set': break;
      default: return null;
    }
  }

  const camera = {
    ...view,
    x: Math.max(0, Math.min(world.width - view.width, x - view.width / 2)),
    y: Math.max(0, Math.min(world.height - view.height, y - view.height / 2)),
  };
  const sprites = [...objects.values()];
  const costume = look?.fields?.ASSET ?? 'default';
  const player = { id: 0, asset: costume, x, y, block: hero?.id, look: look?.id };
  // Match game/costumes.rs: explicit slots keep their numbers, even when
  // a different initial costume is selected. Keep lists out of frames.
  const items = [player, ...sprites].map(item => {
    const declared = wardrobes.get(item.id) ?? [];
    const costumes = declared.includes(item.asset) ? declared : [...declared, item.asset];
    return { ...item, costumes, registered: declared.length };
  });
  return { start: start.id, items, level: { x, y, world, camera, coins, platforms, gravity, background, costume, sprites } };
}

export function previewLevel(state) {
  return layout(state)?.level ?? null;
}
