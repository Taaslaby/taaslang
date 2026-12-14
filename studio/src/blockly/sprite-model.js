import { actorNameError } from './actor-names.js';
import { assetsFor } from './asset-fields.js';
import { FOX, SNOW_FOX, foxSkin } from '../game/fox.js';
import { GAME_BLOCKS } from '../modules/game.js';
import { STORY_BLOCKS } from '../story/blocks.js';
import { inWorld, layout } from '../game/preview.js';

const enabled = b => b.isEnabled() && !b.getInheritedDisabled();

// A null model is not a game. A game with no plan has non-literal or
// ambiguous setup: keep its expressions and let the user edit those blocks.
export function spriteModel(B, workspace) {
  const blocks = workspace.getAllBlocks(false);
  // An empty start can receive a numbered sprite from the inspector.
  // This is distinct from the explicit first-fox action on a blank sheet.
  const setup = blocks.length === 1 && blocks[0].type === 'taas_on_start' && enabled(blocks[0]);
  if (blocks.some(b => STORY_BLOCKS.includes(b.type) && enabled(b)) ||
      (!setup && !blocks.some(b => GAME_BLOCKS.has(b.type) && enabled(b)))) return null;
  const state = B.serialization.workspaces.save(workspace);
  const loose = workspace.getTopBlocks(false).some(b =>
    enabled(b) && b.previousConnection && !b.outputConnection);
  return { state, plan: loose ? null : layout(state) };
}

// The standard examples put the tick hat immediately below the start hat.
// Let only an overlapping tick stack make room, within the same undo group.
// Coordinate edits never move top-level stacks.
function makeRoom(B, workspace, start) {
  if (!workspace.rendered) return;
  B.renderManagement.triggerQueuedRenders(workspace);
  const a = start.getBoundingRectangle();
  for (const tick of workspace.getBlocksByType('taas_on_tick', false)) {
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

// The very first object is the existing hero, not a second decoration over
// a hidden player. No implicit scene, clock or script until the user asks.
export function addFirstSprite(B, workspace, asset = FOX) {
  if (workspace.getAllBlocks(false).length) return;
  if (asset !== 'default' && !foxSkin(asset) && !assetsFor(workspace)?.get(asset)) return;
  const number = NUM => ({ shadow: { type: 'taas_number', fields: { NUM } } });
  const scene = { type: 'taas_game_scene', inputs: { X: number(210), Y: number(150) } };
  let tail = scene;
  const attach = block => { tail.next = { block }; tail = block; };
  if (asset !== 'default') attach({ type: 'taas_game_look', fields: { ASSET: asset } });
  if (foxSkin(asset)) {
    for (const ASSET of [FOX, SNOW_FOX]) {
      attach({ type: 'taas_game_costume', fields: { OWNER: '0', ASSET } });
    }
  }
  return grouped(B, () => B.serialization.blocks.append({
    type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: scene } },
  }, workspace, { recordUndo: true }));
}

// Re-read IDs/inputs at commit time. A stale pointer or a linked expression
// must never be silently replaced by a number. One gesture -> one undo group.
export function editSprite(B, workspace, before, change) {
  const plan = spriteModel(B, workspace)?.plan;
  if (!plan || !before || plan.start !== before.start) return false;
  const start = workspace.getBlockById(plan.start);
  const { id, point, asset } = change;
  const available = key => key === 'default' || foxSkin(key) || !!assetsFor(workspace)?.get(key);
  if (['add', 'look', 'add-costume'].includes(change.kind) && !available(asset)) return false;
  if (point && !inWorld(point, plan.level.world)) return false;
  if (change.kind === 'add') {
    if (!Number.isInteger(id) || id < 1 || id > 16 || plan.items.some(o => o.id === id)) return false;
    return grouped(B, () => append(B, workspace, start, 'taas_game_sprite',
      { INDEX: String(id), ASSET: asset }, point));
  }
  const item = plan.items.find(o => o.id === id);
  const last = before.items.find(o => o.id === id);
  if (!item || !last || item.block !== last.block || item.look !== last.look ||
      item.name !== last.name || item.labelBlock !== last.labelBlock || item.x !== last.x || item.y !== last.y || item.asset !== last.asset ||
      item.registered !== last.registered || item.costumes.length !== last.costumes.length ||
      item.costumes.some((key, i) => key !== last.costumes[i])) return false;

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
      const current = workspace.getBlockById(id === 0 ? item.look : item.block);
      if (!current) return append(B, workspace, start, 'taas_game_look', { ASSET: asset });
      current.getField('ASSET').getOptions(false);
      current.setFieldValue(asset, 'ASSET');
      return current;
    });
  }
  if (change.kind !== 'move' || !point || (point.x === item.x && point.y === item.y)) return false;
  const current = workspace.getBlockById(item.block);
  if (!current && id === 0) {
    return grouped(B, () => append(B, workspace, start, 'taas_game_hero', {}, point));
  }
  const x = current?.getInputTargetBlock('X'), y = current?.getInputTargetBlock('Y');
  if (x?.type !== 'taas_number' || y?.type !== 'taas_number') return false;
  return grouped(B, () => {
    x.setFieldValue(point.x, 'NUM');
    y.setFieldValue(point.y, 'NUM');
    return current;
  });
}
