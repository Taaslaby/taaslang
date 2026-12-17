import { actorReferences } from './actor-refs.js';
import { isSpriteHat } from '../modules/game.js';
import { foldersOf } from './folders.js';

const labels = {
  taas_on_start: 'spriteStart', taas_on_tick: 'everyFrame', taas_sprite_start: 'spriteStart',
  taas_sprite_click: 'clickEvent', taas_sprite_receive: 'spriteReceive',
  taas_sprite_frame: 'everyFrame', taas_sprite_contact: 'contactEvent',
  taas_sprite_key: 'keyEvent',
};

// Read the actual root of the selected block; a command may have moved
// between two hats or become a top-level stack since the last selection.
export function scriptOutline(workspace, items, t) {
  const { orphans } = actorReferences(workspace);
  const known = new Set(items.map(item => item.id));
  const folderData = foldersOf(workspace);
  const byFolder = new Map(folderData.items.map(f => [f.id, f]));
  return workspace.getTopBlocks(true).map(block => {
    const owner = isSpriteHat(block) ? Number(block.getFieldValue('OWNER')) : 0;
    const kind = labels[block.type];
    let label = kind ? t(kind) : block.getFieldValue('NAME') || block.toString(44);
    if (block.type === 'taas_sprite_receive') label += ' · ' + block.getFieldValue('SIGNAL');
    if (block.type === 'taas_sprite_key') label += ' · ' + (block.getFieldValue('KEY') || 'Space');
    if (block.type === 'taas_sprite_contact') {
      const raw = String(block.getFieldValue('TARGET') ?? '').trim();
      const id = /^\d+$/.test(raw) ? Number(raw) : NaN;
      const target = Number.isInteger(id)
        ? (items.find(o => o.id === id)?.label ?? ('№ ' + id))
        : '#' + raw.replace(/^tag:/, '');
      label += ' · ' + target;
    }
    if (kind && block.getInputTargetBlock('BODY')?.type === 'taas_sprite_next_costume') {
      label += ' → ' + t('nextCostume');
    }
    const missing = orphans.get(block.id);
    // A missing contact TARGET does not turn the existing OWNER into
    // someone else. A missing owner gets a separate, navigable section.
    const group = known.has(owner) ? String(owner) : owner && missing === owner ? 'orphans' : 'scene';
    if (owner && group === 'scene') label = '№ ' + owner + ' · ' + label;
    const warning = missing ? t('orphanScript').replace('{id}', missing) : '';
    if (missing) label = '⚠ № ' + missing + ' · ' + label;
    const fid = folderData.map[block.id];
    const folderObj = fid ? byFolder.get(fid) : null;
    return {
      id: block.id, owner, group, label, warning,
      ...(folderObj && { folder: folderObj.id, folderName: folderObj.name, folderColor: folderObj.color }),
    };
  });
}

export function scriptContext(rows, block, selectedId) {
  const root = block?.getRootBlock();
  const row = root && rows.find(row => row.id === root.id);
  if (!row) return { owner: root ? 0 : selectedId ?? 0 };
  return { owner: row.owner, script: row.id, warning: row.warning, orphan: row.group === 'orphans' };
}
