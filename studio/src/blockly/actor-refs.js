import { GAME_BLOCKS, isSpriteHat } from '../modules/game.js';
import { sceneOf } from '../game/scene-store.js';

// IDs referenced in persisted blocks belong to the author, even when the
// block is disabled. A new sprite must not silently inherit a deleted one’s
// events. This index is derived, never serialized and never part of Undo.
export function actorReferences(workspace, blocks = workspace.getAllBlocks(false)) {
  const declared = new Set(sceneOf(workspace).nodes.map(node => node.id));
  const reserved = new Set(), hats = [];
  for (const b of blocks) {
    if (!GAME_BLOCKS.has(b.type)) continue;
    for (const name of ['INDEX', 'OWNER', 'TARGET', 'PARENT', 'OBJECT']) {
      const id = Number(b.getFieldValue(name));
      if (Number.isInteger(id) && id > 0) reserved.add(id);
    }
    if (b.type === 'taas_game_sprite' && b.isEnabled() && !b.getInheritedDisabled()) {
      declared.add(Number(b.getFieldValue('INDEX')));
    }
    if (isSpriteHat(b)) hats.push(b);
  }

  // A stage script (0) and a tag listener need no concrete object. Leave
  // dynamic references inside an event to the normal language diagnostics.
  const orphans = new Map();
  for (const hat of hats) {
    for (const key of ['OWNER', 'TARGET']) {
      const id = Number(hat.getFieldValue(key));
      if (Number.isInteger(id) && id > 0 && id < 1000 && !declared.has(id)) {
        orphans.set(hat.id, id);
        break;
      }
    }
  }
  return { reserved: [...reserved].sort((a, b) => a - b), orphans };
}
