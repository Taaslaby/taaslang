import { MAX_ITEMS } from '../game/sprites.js';
// Sprite scripts are ordinary top-level hats on the existing workspace.
// Opening an existing script only navigates; it never replaces blocks.
const types = {
  start: 'taas_sprite_start', frame: 'taas_sprite_frame',
  click: 'taas_sprite_click', contact: 'taas_sprite_contact', receive: 'taas_sprite_receive',
  clone: 'taas_sprite_clone',
};

export function findScript(workspace, owner, event, afterId) {
  const hats = workspace.getBlocksByType(types[event], true)
    .filter(block => Number(block.getFieldValue('OWNER')) === owner);
  // There can be several receive or contact hats. Repeated clicks cycle through them.
  const current = afterId ? hats.findIndex(b => b.id === afterId) : -1;
  return hats[current + 1] ?? hats[0];
}

function freePlace(workspace) {
  if (!workspace.rendered) return { x: 660, y: 24 };
  const existing = workspace.getTopBlocks(false);
  const start = existing.find(b => b.type === 'taas_on_start');
  const box = start?.getBoundingRectangle();
  let x = Math.round((box?.right ?? 600) + 44), y = Math.round(box?.top ?? 24);
  // New hats sit beside setup when there is room. Do not shift old scripts.
  const rects = existing.map(b => b.getBoundingRectangle()).sort((a, b) => a.top - b.top);
  for (const rect of rects) {
    if (rect.left < x + 360 && rect.right > x - 24 && rect.top < y + 168 && rect.bottom > y - 28) {
      y = Math.ceil(rect.bottom + 32);
    }
  }
  return { x, y };
}

export function ensureScript(B, workspace, owner, event, afterId, emptyClick = false, target) {
  if (!Object.hasOwn(types, event) || !Number.isInteger(owner) || owner < 1 || owner > MAX_ITEMS) return;
  const previous = findScript(workspace, owner, event, afterId);
  if (previous) return previous;
  const fields = { OWNER: String(owner) };
  let block;
  if (event === 'contact') {
    // Take an actual different actor from the current edit plan. A blank
    // scene cannot acquire a hidden player just by opening this shortcut.
    if (!Number.isInteger(target) || target === owner || target < 1 || target > MAX_ITEMS) return;
    fields.TARGET = String(target);
  } else if (event === 'receive') {
    // Copy an existing name once. From then on both fields are ordinary
    // Blockly data; opening a script must never rewrite a message.
    const send = workspace.getBlocksByType('taas_game_send', true)
      .find(b => b.isEnabled() && !b.getInheritedDisabled() && b.getFieldValue('SIGNAL')?.trim());
    if (send) fields.SIGNAL = send.getFieldValue('SIGNAL');
  } else if (event === 'start') {
    block = { type: 'taas_sprite_show' };
  } else if (event === 'frame') {
    // An editable first step. Opening an existing script does not add a move.
    const number = NUM => ({ shadow: { type: 'taas_number', fields: { NUM } } });
    block = { type: 'taas_game_move', inputs: { DX: number(1), DY: number(0) } };
  } else if (!emptyClick) {
    block = { type: 'taas_sprite_blink', inputs: {
      MS: { shadow: { type: 'taas_number', fields: { NUM: 360 } } },
    } };
  }
  const group = B.Events.getGroup();
  if (!group) B.Events.setGroup(true);
  try {
    return B.serialization.blocks.append({
      ...freePlace(workspace), type: types[event], fields,
      ...(block ? { inputs: { BODY: { block } } } : {}),
    }, workspace, { recordUndo: true });
  } finally {
    if (!group) B.Events.setGroup(false);
  }
}

// The shortcut is a real Blockly connection, not a second scripting path.
// A late click cannot overwrite a command or edit another actor's script.
// A shelf action creates one ordinary command, not hidden runtime state.
// Existing scripts are never replaced. Creating and wiring it is one Undo.
export function connectMedia(B, workspace, owner, entry) {
  if (!Number.isInteger(owner) || owner < 1 || owner > MAX_ITEMS) throw new Error('mediaChooseSprite');
  const spec = entry.id.startsWith('wav_')
    ? { type: 'taas_game_sound', fields: { SOUND: entry.id } }
    : { type: 'taas_sprite_animation', fields: { ANIMATION: entry.id } };
  const hat = findScript(workspace, owner, 'start');
  let end = hat?.getInputTargetBlock('BODY');
  while (end?.getNextBlock()) end = end.getNextBlock();
  const socket = end ? end.nextConnection : hat?.getInput('BODY')?.connection;
  if (hat && (!hat.isEnabled() || !socket || socket.isConnected())) throw new Error('mediaScriptBlocked');
  const group = B.Events.getGroup();
  if (!group) B.Events.setGroup(true);
  try {
    if (!hat) {
      return B.serialization.blocks.append({
        ...freePlace(workspace), type: types.start, fields: { OWNER: String(owner) },
        inputs: { BODY: { block: spec } },
      }, workspace, { recordUndo: true });
    }
    const block = B.serialization.blocks.append(spec, workspace, { recordUndo: true });
    if (!socket.connect(block.previousConnection)) {
      block.dispose(false);
      throw new Error('mediaScriptBlocked');
    }
    return hat;
  } finally {
    if (!group) B.Events.setGroup(false);
  }
}

export function connectNextCostume(B, workspace, id, owner) {
  const block = workspace.getBlockById(id);
  if (![types.click, types.contact].includes(block?.type) || block.getFieldValue('OWNER') !== String(owner) ||
      !block.isEnabled() || block.getInputTargetBlock('BODY')) return;
  const group = B.Events.getGroup();
  if (!group) B.Events.setGroup(true);
  try {
    const next = B.serialization.blocks.append({ type: 'taas_sprite_next_costume' },
      workspace, { recordUndo: true });
    block.getInput('BODY').connection.connect(next.previousConnection);
    return next;
  } finally {
    if (!group) B.Events.setGroup(false);
  }
}

export { revealBlock as revealScript } from './reveal.js';
