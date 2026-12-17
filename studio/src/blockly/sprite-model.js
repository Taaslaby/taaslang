import { removeNode } from '../game/scene.js';
import { sceneOf, setScene } from '../game/scene-store.js';
import { actorReferences } from './actor-refs.js';
import { actorNameError } from './actor-names.js';
import { assetsFor } from './asset-fields.js';
import { COIN, FOX, SNOW_FOX, foxSkin } from '../game/fox.js';
import { MAX_ITEMS } from '../game/sprites.js';

const builtin = key => key === 'default' || key === COIN || foxSkin(key);
import { GAME_BLOCKS, isSpriteHat } from '../modules/game.js';
import { inWorld, layout } from '../game/preview.js';

const enabled = b => b.isEnabled() && !b.getInheritedDisabled();

// A null model is not a game. A game with no plan has non-literal or
// ambiguous setup: keep its expressions and let the user edit those blocks.
export function spriteModel(B, workspace, activeScene) {
  const blocks = workspace.getAllBlocks(false);
  // An empty start can receive a numbered sprite from the inspector.
  // This is distinct from the explicit first-fox action on a blank sheet.
  const setup = blocks.length === 1 && blocks[0].type === 'taas_on_start' && enabled(blocks[0]);
  const state = B.serialization.workspaces.save(workspace);
  const hasScene = !!state.scene;
  if (!setup && !hasScene && !blocks.some(b => isSpriteHat(b) || (GAME_BLOCKS.has(b.type) && enabled(b)))) return null;
  // A default scene with no objects is omitted from a bundle. Remaining
  // game hats still have an editable empty stage, not a dynamic layout.
  state.scene ??= sceneOf(workspace);
  const loose = workspace.getTopBlocks(false).some(b =>
    enabled(b) && b.previousConnection && !b.outputConnection);
  const plan = loose ? null : layout(state, activeScene);
  if (plan) plan.reserved = actorReferences(workspace, blocks).reserved;
  return { state, plan };
}

export function appendHud(B, workspace, kind, activeScene) {
  const tops = workspace.getTopBlocks(false).filter(enabled);
  const levelHat = activeScene
    ? tops.find(b => b.type === 'taas_game_level' && String(b.getFieldValue('SCENE') ?? '').trim() === activeScene)
    : null;
  const numShadow = NUM => ({ shadow: { type: 'taas_number', fields: { NUM } } });
  const txtShadow = TEXT => ({ shadow: { type: 'taas_text', fields: { TEXT } } });
  const existing = new Set(workspace.getAllBlocks(false)
    .filter(b => b.type.startsWith('taas_game_hud_'))
    .map(b => String(b.getFieldValue('ID') ?? '')));
  const nextId = base => {
    let i = 1;
    while (existing.has(base + '_' + i)) i++;
    return base + '_' + i;
  };
  return grouped(B, () => {
    let container = levelHat ?? tops.find(b => b.type === 'taas_on_start');
    if (!container) {
      container = B.serialization.blocks.append({ type: 'taas_on_start', x: 24, y: 24 }, workspace, { recordUndo: true });
    }
    const offset = (existing.size % 5) * 28;
    if (kind === 'text') {
      const id = nextId('тиэкис');
      return append(B, workspace, container, 'taas_game_hud_text', { ID: id }, null, {
        TEXT: txtShadow('Очко: 0'), X: numShadow(14), Y: numShadow(12 + offset),
      });
    }
    if (kind === 'bar') {
      const id = nextId('шкала');
      return append(B, workspace, container, 'taas_game_hud_bar', { ID: id, COLOR: '#2e9d68' }, null, {
        VALUE: numShadow(80), MAX: numShadow(100), X: numShadow(14), Y: numShadow(44 + offset), WIDTH: numShadow(120),
      });
    }
    if (kind === 'button') {
      const id = nextId('тимэх');
      return append(B, workspace, container, 'taas_game_hud_button', { ID: id }, null, {
        TEXT: txtShadow('Оонньоо!'), X: numShadow(140), Y: numShadow(124 + offset), WIDTH: numShadow(140), HEIGHT: numShadow(38),
      });
    }
    if (kind === 'panel') {
      const id = nextId('панель');
      const colShadow = TEXT => ({ shadow: { type: 'taas_colour', fields: { TEXT } } });
      return append(B, workspace, container, 'taas_game_hud_panel', { ID: id }, null, {
        X: numShadow(24), Y: numShadow(186), WIDTH: numShadow(372), HEIGHT: numShadow(96), COLOR: colShadow('#191920'),
      });
    }
    return null;
  });
}

// The standard examples put event hats immediately below the start hat.
// Let only an overlapping hat make room, within the same undo group.
// Coordinate edits never move top-level stacks.
function makeRoom(B, workspace, start) {
  if (!workspace.rendered) return;
  B.renderManagement.triggerQueuedRenders(workspace);
  const a = start.getBoundingRectangle();
  for (const tick of workspace.getTopBlocks(false).filter(b => b !== start && !b.previousConnection)) {
    const b = tick.getBoundingRectangle();
    if (b.top > a.top && b.top < a.bottom + 16 && a.left < b.right && a.right > b.left) {
      tick.moveBy(0, Math.ceil(a.bottom + 32 - b.top));
    }
  }
}

function append(B, workspace, start, type, fields, point, inputs) {
  const state = { type, fields, ...(inputs && { inputs }) };
  if (point) {
    const number = NUM => ({ shadow: { type: 'taas_number', fields: { NUM } } });
    state.inputs = { X: number(point.x), Y: number(point.y) };
  }
  let tail = start.getInput('BODY').connection;
  while (tail.targetBlock()) tail = tail.targetBlock().nextConnection;
  const block = B.serialization.blocks.append(state, workspace, { recordUndo: true });
  tail.connect(block.previousConnection);
  makeRoom(B, workspace, start);
  return block;
}

function grouped(B, edit) {
  const group = B.Events.getGroup();
  if (!group) B.Events.setGroup(true);
  try { return edit(); }
  finally { if (!group) B.Events.setGroup(false); }
}

// The very first object is object №1 — an ordinary object like every other.
// No implicit scene, clock or script until the user asks.
export function addFirstSprite(B, workspace, asset = FOX) {
  if (workspace.getAllBlocks(false).length || sceneOf(workspace).nodes.length) return;
  if (!builtin(asset) && !assetsFor(workspace)?.get(asset)) return;
  const node = { id: 1, x: 210, y: 150, costume: asset, ...(foxSkin(asset) && { costumes: [FOX, SNOW_FOX] }) };
  return setScene(B, workspace, { ...sceneOf(workspace), nodes: [node] });
}

// Re-read IDs/inputs at commit time. A stale pointer or a linked expression
// must never be silently replaced by a number. One gesture -> one undo group.
// Objects of the scene tree are data: edit the node, not a block.
function editNode(B, workspace, plan, item, change) {
  const scene = sceneOf(workspace);
  const update = fn => setScene(B, workspace, {
    ...scene, nodes: scene.nodes.map(n => n.id === item.id ? fn(structuredClone(n)) : n),
  });
  const { point, asset } = change;
  switch (change.kind) {
    case 'move': return update(n => ({ ...n, x: point.x, y: point.y }));
    case 'resize': {
      const w = Math.round(change.w), h = Math.round(change.h);
      if (!Number.isInteger(w) || !Number.isInteger(h) || w < 2 || w > 1024 || h < 2 || h > 1024) return false;
      return update(n => ({ ...n, x: point.x, y: point.y, body: { ...n.body, w, h } }));
    }
    case 'platform-toggle':
      if (typeof change.enabled !== 'boolean') return false;
      return update(n => {
        const prev = n.body ?? {};
        if (!change.enabled) return { ...n, body: { ...prev, solid: false } };
        const w = prev.w && prev.w !== 32 ? prev.w : 120;
        const h = prev.h && prev.h !== 32 ? prev.h : 24;
        const tags = [...new Set([...(n.tags ?? []), 'сир'])];
        return { ...n, tags, body: { ...prev, solid: true, gravity: 0, w, h } };
      });
    case 'rename':
      if (typeof change.name !== 'string' || actorNameError(plan.items, item.id, change.name)) return false;
      return update(n => ({ ...n, name: change.name.trim() }));
    case 'look':
      return update(n => ({ ...n, costume: asset, costumes: [...new Set([...(n.costumes ?? [n.costume]), asset])] }));
    case 'add-costume': {
      const list = scene.nodes.find(n => n.id === item.id).costumes ?? [item.costume];
      if (list.includes(asset) || list.length >= 8) return false;
      return update(n => ({ ...n, costumes: [...list, asset] }));
    }
    case 'physics':
      if (typeof change.enabled !== 'boolean') return false;
      return update(n => ({ ...n, body: { ...n.body, gravity: change.enabled ? 900 : 0 } }));
    case 'remove': return setScene(B, workspace, removeNode(scene, item.id));
    default: return false;
  }
}

export function editSprite(B, workspace, before, change) {
  const plan = spriteModel(B, workspace)?.plan;
  if (!plan || !before || plan.start !== before.start) return false;
  const start = workspace.getBlockById(plan.start);
  const { id, point, asset } = change;
  const available = key => builtin(key) || !!assetsFor(workspace)?.get(key);
  if (['add', 'look', 'add-costume'].includes(change.kind) && !available(asset)) return false;
  if (point && !inWorld(point, plan.level.world)) return false;
  if (change.kind === 'add') {
    if (!Number.isInteger(id) || id < 1 || id > MAX_ITEMS || plan.reserved.includes(id) || plan.items.some(o => o.id === id)) return false;
    if (change.scene || !start) {
      const scene = sceneOf(workspace);
      if (change.name != null && actorNameError(plan.items, id, change.name)) return false;
      return setScene(B, workspace, { ...scene, nodes: [...scene.nodes, {
        id, x: point.x, y: point.y, costume: asset,
        ...(change.name && { name: change.name }),
        ...(change.body && { body: change.body }),
        ...(change.tags?.length && { tags: change.tags }),
      }] });
    }
    return grouped(B, () => append(B, workspace, start, 'taas_game_sprite',
      { INDEX: String(id), ASSET: asset }, point));
  }
  if (change.kind === 'hud-remove') {
    const block = change.block && workspace.getBlockById(change.block);
    const allowed = ['taas_game_hud_text', 'taas_game_hud_bar', 'taas_game_hud_button', 'taas_game_hud_panel'];
    if (!block || !allowed.includes(block.type)) return false;
    const id = String(block.getFieldValue('ID') ?? '').trim();
    const root = block.getRootBlock();
    const styleBlock = id && root.getDescendants(false).find(b =>
      b.type === 'taas_game_hud_style' && String(b.getFieldValue('ID') ?? '').trim() === id);
    return grouped(B, () => {
      if (styleBlock) styleBlock.dispose(true);
      block.dispose(true);
      return true;
    });
  }
  if (change.kind === 'hud') {
    const { block: blockId, next } = change;
    const block = blockId && workspace.getBlockById(blockId);
    const allowed = ['taas_game_hud_text', 'taas_game_hud_bar', 'taas_game_hud_button', 'taas_game_hud_panel'];
    if (!block || !allowed.includes(block.type) || !next) return false;
    const slots = [];
    if (next.x != null) slots.push(['X', Math.round(next.x)]);
    if (next.y != null) slots.push(['Y', Math.round(next.y)]);
    if (block.type === 'taas_game_hud_bar' || block.type === 'taas_game_hud_button' || block.type === 'taas_game_hud_panel') {
      if (next.w != null) slots.push(['WIDTH', Math.round(next.w)]);
    }
    if ((block.type === 'taas_game_hud_button' || block.type === 'taas_game_hud_panel') && next.h != null) {
      slots.push(['HEIGHT', Math.round(next.h)]);
    }
    const fields = slots.map(([slot, val]) => [block.getInputTargetBlock(slot), val]);
    if (fields.some(([target, val]) => target?.type !== 'taas_number' || !Number.isFinite(val))) return false;
    const textTarget = next.text != null ? block.getInputTargetBlock('TEXT') : null;
    if (next.text != null && textTarget?.type !== 'taas_text') return false;
    const styleKeys = ['bg', 'fg', 'radius', 'font', 'border', 'alpha', 'style'];
    const wantsStyle = styleKeys.some(k => next[k] != null);
    return grouped(B, () => {
      for (const [target, val] of fields) target.setFieldValue(val, 'NUM');
      if (textTarget) textTarget.setFieldValue(String(next.text), 'TEXT');
      if (next.color != null && block.type === 'taas_game_hud_bar') block.setFieldValue(next.color, 'COLOR');
      if (next.bg != null && block.type === 'taas_game_hud_panel') {
        const c = block.getInputTargetBlock('COLOR');
        if (c && (c.type === 'taas_colour' || c.type === 'taas_text')) c.setFieldValue(next.bg, 'TEXT');
      }
      if (wantsStyle) {
        const id = String(block.getFieldValue('ID') ?? '').trim();
        const root = block.getRootBlock();
        let sb = root.getDescendants(false).find(b =>
          b.type === 'taas_game_hud_style' && String(b.getFieldValue('ID') ?? '').trim() === id);
        const cur = plan?.hud?.find(h => h.block === block.id) || {};
        const vals = {
          bg: next.bg ?? cur.bg ?? cur.color ?? (block.type === 'taas_game_hud_panel' ? '#191920' : '#2c6f65'),
          fg: next.fg ?? cur.fg ?? '#ffffff',
          radius: next.radius ?? cur.radius ?? (block.type === 'taas_game_hud_panel' ? 10 : 8),
          font: next.font ?? cur.font ?? 13,
          border: next.border ?? cur.border ?? 2,
          alpha: next.alpha ?? cur.alpha ?? 100,
          style: next.style ?? cur.style ?? 'solid',
        };
        if (!sb) {
          const num = NUM => ({ shadow: { type: 'taas_number', fields: { NUM } } });
          const col = TEXT => ({ shadow: { type: 'taas_colour', fields: { TEXT } } });
          sb = B.serialization.blocks.append({
            type: 'taas_game_hud_style',
            fields: { ID: id, STYLE: vals.style },
            inputs: {
              BG: col(vals.bg), FG: col(vals.fg),
              RADIUS: num(vals.radius), FONT: num(vals.font),
              BORDER: num(vals.border), ALPHA: num(vals.alpha),
            },
          }, workspace, { recordUndo: true });
          const after = block.nextConnection?.targetBlock();
          if (after) {
            block.nextConnection.disconnect();
            sb.nextConnection.connect(after.previousConnection);
          }
          block.nextConnection.connect(sb.previousConnection);
        } else {
          if (next.style != null) sb.setFieldValue(vals.style, 'STYLE');
          const setCol = (slot, v) => {
            const t = sb.getInputTargetBlock(slot);
            if (t && (t.type === 'taas_colour' || t.type === 'taas_text')) t.setFieldValue(v, 'TEXT');
          };
          const setNum = (slot, v) => {
            const t = sb.getInputTargetBlock(slot);
            if (t?.type === 'taas_number') t.setFieldValue(Math.round(v), 'NUM');
          };
          if (next.bg != null) setCol('BG', vals.bg);
          if (next.fg != null) setCol('FG', vals.fg);
          if (next.radius != null) setNum('RADIUS', vals.radius);
          if (next.font != null) setNum('FONT', vals.font);
          if (next.border != null) setNum('BORDER', vals.border);
          if (next.alpha != null) setNum('ALPHA', vals.alpha);
        }
      }
      return block;
    });
  }
  if (change.kind === 'platform') {
    const { block: blockId, rect } = change;
    const block = blockId && workspace.getBlockById(blockId);
    if (block?.type !== 'taas_game_platform' || !rect) return false;
    const { world } = plan.level;
    const x = Math.round(rect.left), y = Math.round(rect.top);
    const w = Math.round(rect.w), h = Math.round(rect.h);
    if (w < 16 || h < 8 || x < 0 || y < 0 || x + w > world.width || y + h > world.height) return false;
    const fields = [['X', x], ['Y', y], ['WIDTH', w], ['HEIGHT', h]].map(([slot, val]) => [block.getInputTargetBlock(slot), val]);
    if (fields.some(([target]) => target?.type !== 'taas_number')) return false;
    return grouped(B, () => {
      for (const [target, val] of fields) target.setFieldValue(val, 'NUM');
      return block;
    });
  }
  const item = plan.items.find(o => o.id === id);
  const last = before.items.find(o => o.id === id);
  if (!item || !last || item.block !== last.block ||
      item.name !== last.name || item.labelBlock !== last.labelBlock || item.x !== last.x || item.y !== last.y || item.asset !== last.asset ||
      item.registered !== last.registered || item.costumes.length !== last.costumes.length ||
      item.costumes.some((key, i) => key !== last.costumes[i])) return false;
  if (item.scene) return editNode(B, workspace, plan, item, change);

  if (change.kind === 'physics') {
    // Never replace a connected calculation or a custom acceleration.
    if (!item.canTogglePhysics || !last.canTogglePhysics || item.gravity !== last.gravity ||
        item.physicsBlock !== last.physicsBlock || typeof change.enabled !== 'boolean') return false;
    const g = change.enabled ? 900 : 0;
    if ((item.gravity ?? 0) === g) return true;
    return grouped(B, () => {
      if (!item.physicsBlock) {
        const G = { shadow: { type: 'taas_number', fields: { NUM: g } } };
        return append(B, workspace, start, 'taas_game_physics', { OWNER: String(id) }, null, { G });
      }
      const block = workspace.getBlockById(item.physicsBlock);
      const value = block?.getInputTargetBlock('G');
      if (value?.type !== 'taas_number' || value.getFieldValue('NUM') !== item.gravity) return false;
      value.setFieldValue(g, 'NUM');
      return value;
    });
  }
  if (change.kind === 'rename') {
    if (typeof change.name !== 'string' || actorNameError(plan.items, id, change.name)) return false;
    const label = change.name.trim();
    if (item.name === label) return true;
    return grouped(B, () => {
      if (!item.labelBlock) return append(B, workspace, start, 'taas_game_name',
        { OWNER: String(id), LABEL: label });
      const block = workspace.getBlockById(item.labelBlock);
      if (block?.type !== 'taas_game_name' || Number(block.getFieldValue('OWNER')) !== id) return false;
      block.setFieldValue(label, 'LABEL');
      return block;
    });
  }
  if (change.kind === 'look' || change.kind === 'add-costume') {
    const adding = change.kind === 'add-costume';
    if (!item.costumes.every(available) || (adding && item.costumes.includes(asset))) return false;
    if (item.asset === asset) return true;
    if (item.costumes.length >= 5 && !item.costumes.includes(asset)) return false;
    return grouped(B, () => {
      const include = key => append(B, workspace, start, 'taas_game_costume',
        { OWNER: String(id), ASSET: key });
      // Pin the original single image first. Selecting #2 must not silently
      // swap #1 and #2 on the next Run. A lone legacy look stays one block.
      if (adding || item.registered) {
        if (item.registered < item.costumes.length) include(item.asset);
        if (!item.costumes.includes(asset)) include(asset);
      }
      if (adding) return true;
      const current = workspace.getBlockById(item.block);
      if (!current) return false;
      current.getField('ASSET').getOptions(false);
      current.setFieldValue(asset, 'ASSET');
      return current;
    });
  }
  if (change.kind !== 'move' || !point || (point.x === item.x && point.y === item.y)) return false;
  const current = workspace.getBlockById(item.block);
  const x = current?.getInputTargetBlock('X'), y = current?.getInputTargetBlock('Y');
  if (x?.type !== 'taas_number' || y?.type !== 'taas_number') return false;
  return grouped(B, () => {
    x.setFieldValue(point.x, 'NUM');
    y.setFieldValue(point.y, 'NUM');
    return current;
  });
}
