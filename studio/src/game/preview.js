import { SCREEN } from './frame.js';

// A literal-only view of the setup stack. Never evaluate Taas to find a
// position. Keep the Blockly IDs beside the preview, not in runtime frames.
const valid = (v, min, max) => Number.isFinite(v) && v >= min && v <= max;
const HALF = 16;
export const inWorld = ({ x, y }, world) =>
  valid(x, HALF, world.width - HALF) && valid(y, HALF, world.height - HALF);

// Every setup command must be classified here. A command that changes where
// or whether something is drawn has its own case in layout(); a command that
// only acts while running (or has no owner at setup) makes the stack dynamic.
// The catalogue test fails when a new game command is not in either list.
export const PREVIEW_STATIC = new Set([
  'taas_game_world', 'taas_game_camera', 'taas_game_follow', 'taas_game_background', 'taas_game_background_color',
  'taas_game_say', 'taas_game_sound', 'taas_game_sprite', 'taas_game_platform', 'taas_game_name',
  'taas_game_tag', 'taas_game_costume', 'taas_game_physics', 'taas_game_solid', 'taas_game_hitbox',
  'taas_game_parent', 'taas_game_template',
  'taas_game_hud_text', 'taas_game_hud_bar', 'taas_game_hud_button',
  'taas_game_hud_panel', 'taas_game_hud_style',
  'taas_game_hud_remove', 'taas_game_hud_clear',
]);
export const PREVIEW_DYNAMIC = new Set([
  'taas_game_move', 'taas_game_goto', 'taas_game_step', 'taas_game_glide',
  'taas_game_point_to', 'taas_game_point_pointer', 'taas_game_bounce_edge',
  'taas_game_jump', 'taas_game_face', 'taas_game_send',
  'taas_sprite_wear', 'taas_sprite_next_costume', 'taas_sprite_show', 'taas_sprite_hide',
  'taas_sprite_ghost', 'taas_sprite_front', 'taas_sprite_back',
  'taas_sprite_blink', 'taas_sprite_wait', 'taas_sprite_say', 'taas_game_clone', 'taas_game_delete',
  'taas_game_stop_all', 'taas_game_timer_reset', 'taas_game_ask',
  'taas_game_turn', 'taas_game_size', 'taas_sprite_animation', 'taas_sprite_animation_restart',
  'taas_sprite_animation_speed', 'taas_sprite_animation_frame', 'taas_sprite_animation_stop',
  'taas_game_level_goto',
]);

// Match Objects::frame in Rust. Positions already belong to the world;
// rotate/scale the picture, NOT the coordinates or the physical hit box.
function worldPictures(objects) {
  const resolved = new Set(), visiting = new Set();
  function resolve(item) {
    if (resolved.has(item)) return true;
    if (visiting.has(item)) return false;
    visiting.add(item);
    const parent = objects.get(item.parent);
    if (parent && !resolve(parent)) return false;
    const angle = ((item.angle ?? 0) + (parent?.angle ?? 0)) % 360;
    const scale = (item.scale ?? 1) * (parent?.scale ?? 1);
    if (angle || item.angle) item.angle = angle < 0 ? angle + 360 : angle;
    if (scale !== 1 || item.scale) item.scale = scale;
    resolved.add(item);
    return true;
  }
  return [...objects.values()].every(resolve);
}

export function layout(state, activeScene) {
  const tops = state.blocks?.blocks?.filter(b => !b.disabledReasons?.length) ?? [];
  const starts = tops.filter(b => b.type === 'taas_on_start');
  const levelHats = tops.filter(b => b.type === 'taas_game_level' && b.fields?.SCENE);
  const sceneNames = [...new Set(levelHats.map(b => String(b.fields.SCENE).trim()).filter(Boolean))];
  const scene = state.scene;
  if (starts.length > 1 || (!starts.length && !scene && !levelHats.length)) return null;
  const start = starts[0];
  let chosenScene = activeScene && sceneNames.includes(activeScene) ? activeScene : '';
  // If start immediately jumps into a named scene, preview that scene by default.
  if (!chosenScene && start && sceneNames.length) {
    for (let b = start.inputs?.BODY?.block; b; b = b.next?.block) {
      if (!b.disabledReasons?.length && b.type === 'taas_game_level_goto') {
        const target = String(b.fields?.SCENE ?? '').trim();
        if (sceneNames.includes(target)) chosenScene = target;
      }
    }
  }
  const activeHat = chosenScene ? levelHats.find(b => String(b.fields.SCENE).trim() === chosenScene) : null;
  let background, follow, tiles = null, parallax = [], world = SCREEN, view = SCREEN, autoId = 1000;
  const objects = new Map(), extras = [], hudMap = new Map(), hudStyles = new Map();
  // Scene data comes first, exactly as its generated setup code does (unless viewing a named scene).
  if (scene && !activeHat) {
    world = scene.world;
    view = { width: scene.camera.width, height: scene.camera.height };
    if (scene.background !== 'default') background = scene.background;
    if (scene.tiles?.data) tiles = scene.tiles;
    if (scene.parallax?.length) parallax = scene.parallax;
    if (scene.camera.follow) follow = scene.camera.follow;
    for (const n of scene.nodes) {
      const costumes = n.costumes ?? [n.costume];
      objects.set(n.id, {
        id: n.id, shape: 'sprite', x: n.x, y: n.y, asset: n.costume, costume: n.costume, costumes,
        registered: costumes.length, scene: true, linked: false,
        ...(n.name && { name: n.name }), ...(n.tags?.length && { tags: n.tags }),
        ...(n.body?.gravity != null && { gravity: n.body.gravity }), ...(n.parent && { parent: n.parent }),
        ...(n.angle && { angle: n.angle }), ...(n.scale && n.scale !== 100 && { scale: n.scale / 100 }),
        ...(n.body?.w && { w: n.body.w }), ...(n.body?.h && { h: n.body.h }),
        ...(n.body?.solid && { solid: true }),
        ...(n.template && { template: true }),
      });
    }
  }

  const stackRoot = activeHat ?? start;
  for (let b = stackRoot?.inputs?.BODY?.block; b; b = b.next?.block) {
    if (b.disabledReasons?.length) continue;
    const value = slot => {
      const input = b.inputs?.[slot];
      const child = input?.block ?? input?.shadow;
      return child?.type === 'taas_number' && !child.disabledReasons?.length ? child.fields?.NUM : undefined;
    };
    const textVal = (slot, fallback = '…') => {
      const input = b.inputs?.[slot];
      const child = input?.block ?? input?.shadow;
      return ['taas_text', 'taas_colour'].includes(child?.type) && !child.disabledReasons?.length ? String(child.fields?.TEXT ?? '') : fallback;
    };
    const owner = () => {
      const id = Number(b.fields?.OWNER);
      return Number.isInteger(id) ? objects.get(id) : undefined;
    };
    const size = { width: value('WIDTH'), height: value('HEIGHT') };
    switch (b.type) {
      case 'taas_game_world':
        if (objects.size || !Number.isInteger(size.width) || !Number.isInteger(size.height) ||
            !valid(size.width, 420, 16384) || !valid(size.height, 300, 16384)) return null;
        world = size;
        view = { width: Math.min(view.width, world.width), height: Math.min(view.height, world.height) };
        break;
      case 'taas_game_camera':
        if (!Number.isInteger(size.width) || !Number.isInteger(size.height) ||
            !valid(size.width, 96, Math.min(world.width, 1024)) ||
            !valid(size.height, 96, Math.min(world.height, 1024))) return null;
        view = size;
        break;
      case 'taas_game_follow':
        follow = Number(b.fields?.OWNER);
        if (follow !== 0 && !objects.has(follow)) return null;
        break;
      case 'taas_game_background': background = b.fields?.ASSET; break;
      case 'taas_game_background_color': {
        const col = textVal('COLOR', '');
        if (/^#[0-9a-fA-F]{6}$/.test(col)) background = col.toLowerCase();
        break;
      }
      case 'taas_game_sprite': {
        const id = Number(b.fields?.INDEX);
        const point = { x: value('X'), y: value('Y') };
        if (!Number.isInteger(id) || !valid(id, 1, 999) || !inWorld(point, world)) return null;
        const old = objects.get(id);
        const asset = b.fields.ASSET;
        const costumes = old ? old.costumes : [];
        objects.set(id, {
          ...old, id, shape: 'sprite', x: point.x, y: point.y, asset, costume: asset, block: b.id,
          costumes: costumes.includes(asset) ? costumes : [...costumes, asset],
          registered: old?.registered ?? 0,
        });
        break;
      }
      case 'taas_game_platform': {
        const [x, y] = [value('X'), value('Y')];
        if (!valid(x, 0, world.width) || !valid(y, 0, world.height) ||
            !valid(size.width, 8, world.width - x) || !valid(size.height, 4, world.height - y)) return null;
        extras.push({ id: autoId++, shape: 'rect', costume: 'platform', x: x + size.width / 2,
          y: y + size.height / 2, w: size.width, h: size.height, block: b.id });
        break;
      }
      case 'taas_game_name': {
        const item = owner();
        if (!item || item.labelBlock) return null;
        item.name = b.fields.LABEL.trim();
        item.labelBlock = b.id;
        break;
      }
      case 'taas_game_tag': {
        const item = owner();
        if (!item) return null;
        item.tags = [...new Set([...(item.tags ?? []), b.fields.TAG.trim()])];
        break;
      }
      case 'taas_game_costume': {
        const item = owner();
        if (!item) return null;
        // Declared costumes keep their order; the initial one stays selected.
        const declared = item.costumes.slice(0, item.registered);
        if (!declared.includes(b.fields.ASSET)) declared.push(b.fields.ASSET);
        const rest = item.costumes.filter(c => !declared.includes(c));
        item.costumes = [...declared, ...rest];
        item.registered = declared.length;
        break;
      }
      case 'taas_game_physics': {
        const item = owner();
        if (!item || item.physicsBlock) return null;
        const g = value('G');
        Object.assign(item, { physicsBlock: b.id, gravity: g, linked: g !== 0 && g !== 900 });
        break;
      }
      case 'taas_game_parent': {
        // Attaching keeps the world place; the tree is shown, not the layout.
        const item = owner();
        const parent = Number(b.fields?.PARENT);
        if (!item || !(parent === 0 || objects.has(parent)) || parent === item.id) return null;
        item.parent = parent || undefined;
        break;
      }
      case 'taas_game_template': {
        const item = owner();
        if (!item) return null;
        item.template = true;
        break;
      }
      case 'taas_game_solid': {
        const item = owner();
        if (!item) return null;
        item.solid = true;
        break;
      }
      case 'taas_game_hitbox': {
        const item = owner();
        if (!item) return null;
        const w = value('W'), h = value('H');
        if (valid(w, 2, 1024)) item.w = w;
        if (valid(h, 2, 1024)) item.h = h;
        break;
      }
      case 'taas_game_hud_text': {
        const id = String(b.fields?.ID ?? '').trim();
        const x = value('X'), y = value('Y');
        if (id && valid(x, 0, SCREEN.width) && valid(y, 0, SCREEN.height)) {
          hudMap.set(id, { id, kind: 'text', text: textVal('TEXT'), x, y, color: '#ffffff', block: b.id });
        }
        break;
      }
      case 'taas_game_hud_bar': {
        const id = String(b.fields?.ID ?? '').trim();
        const x = value('X'), y = value('Y'), w = value('WIDTH');
        const val = value('VALUE') ?? 75, max = value('MAX') ?? 100;
        if (id && valid(x, 0, SCREEN.width) && valid(y, 0, SCREEN.height) && valid(w, 16, 400)) {
          hudMap.set(id, { id, kind: 'bar', x, y, w, value: val, max, color: b.fields?.COLOR || '#2e9d68', block: b.id });
        }
        break;
      }
      case 'taas_game_hud_button': {
        const id = String(b.fields?.ID ?? '').trim();
        const x = value('X'), y = value('Y'), w = value('WIDTH'), h = value('HEIGHT');
        if (id && valid(x, 0, SCREEN.width) && valid(y, 0, SCREEN.height) && valid(w, 24, 420) && valid(h, 16, 300)) {
          hudMap.set(id, { id, kind: 'button', text: textVal('TEXT', id), x, y, w, h, color: '#2c6f65', block: b.id });
        }
        break;
      }
      case 'taas_game_hud_panel': {
        const id = String(b.fields?.ID ?? '').trim();
        const x = value('X'), y = value('Y'), w = value('WIDTH'), h = value('HEIGHT');
        const col = textVal('COLOR', '#191920');
        if (id && valid(x, 0, SCREEN.width) && valid(y, 0, SCREEN.height) && valid(w, 16, 420) && valid(h, 16, 300)) {
          hudMap.set(id, { id, kind: 'panel', x, y, w, h, color: /^#[0-9a-fA-F]{6}$/.test(col) ? col.toLowerCase() : '#191920', block: b.id });
        }
        break;
      }
      case 'taas_game_hud_style': {
        const id = String(b.fields?.ID ?? '').trim();
        if (!id) break;
        const bg = textVal('BG', '');
        const fg = textVal('FG', '');
        const radius = value('RADIUS'), font = value('FONT'), border = value('BORDER'), alpha = value('ALPHA');
        const style = String(b.fields?.STYLE ?? 'solid');
        hudStyles.set(id, {
          styleBlock: b.id,
          ...(bg && /^#[0-9a-fA-F]{6}$/.test(bg) && { bg: bg.toLowerCase() }),
          ...(fg && /^#[0-9a-fA-F]{6}$/.test(fg) && { fg: fg.toLowerCase() }),
          ...(valid(radius, 0, 40) && { radius }),
          ...(valid(font, 8, 36) && { font }),
          ...(valid(border, 0, 8) && { border }),
          ...(valid(alpha, 0, 100) && { alpha }),
          ...(['solid', 'pixel', 'outline', 'glass'].includes(style) && { style }),
        });
        break;
      }
      case 'taas_game_hud_remove': {
        const id = String(b.fields?.ID ?? '').trim();
        if (id) { hudMap.delete(id); hudStyles.delete(id); }
        break;
      }
      case 'taas_game_hud_clear':
        hudMap.clear();
        hudStyles.clear();
        break;
      case 'taas_game_say': case 'taas_game_sound':
      case 'taas_game_level_goto':
      case 'taas_var_decl': case 'taas_const_decl': case 'taas_var_set': break;
      default: return null;
    }
  }

  if (!worldPictures(objects)) return null;
  const target = Number.isInteger(follow) ? objects.get(follow) : undefined;
  const camera = {
    ...view,
    x: target ? Math.max(0, Math.min(world.width - view.width, target.x - view.width / 2)) : 0,
    y: target ? Math.max(0, Math.min(world.height - view.height, target.y - view.height / 2)) : 0,
  };
  const items = [...objects.values()].sort((a, b) => a.id - b.id).map(item => ({
    ...item, canTogglePhysics: !item.linked,
  }));
  // A template hides its whole subtree in the game; the editor ghosts all of it.
  const ghost = o => !!o && (o.template || ghost(objects.get(o.parent)));
  const drawn = [...items, ...extras].map(o => ({
    id: o.id, shape: o.shape, costume: o.costume, x: o.x, y: o.y, w: o.w ?? 32, h: o.h ?? 32,
    visible: true, ...(o.solid && { solid: true }), ...(o.name && { name: o.name }), ...(o.tags && { tags: o.tags }), ...(o.gravity > 0 && { gravity: o.gravity }),
    ...(o.parent && { parent: o.parent }), ...(o.angle && { angle: o.angle }), ...(o.scale && { scale: o.scale }),
    ...(ghost(o) && { template: true }),
  }));
  const hud = [...hudMap.values()].map(h => ({ ...h, ...(hudStyles.get(h.id) || {}) }));
  return {
    start: start?.id,
    items,
    platforms: extras,
    hud,
    scenes: sceneNames,
    activeScene: chosenScene,
    level: { world, camera, objects: drawn, background, tiles, parallax, hud, scene: chosenScene, scenes: sceneNames },
  };
}

export function previewLevel(state, activeScene) {
  return layout(state, activeScene)?.level ?? null;
}
