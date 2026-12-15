import { sceneOf } from '../game/scene-store.js';
import { MAX_ITEMS } from '../game/sprites.js';
// Blockly stores only numeric IDs in OWNER and TARGET. The display names
// are derived from setup and never participate in serialization or code.
const labels = new WeakMap();
const namesFor = ws => labels.get(ws) ?? labels.get(ws?.targetWorkspace);
const present = new WeakMap();
const idsFor = ws => present.get(ws) ?? present.get(ws?.targetWorkspace);
// Object numbers 1…MAX_ITEMS for Blockly; 0 is the stage (scripts only) and
// "self" is the object whose event is running.
const allSlots = Array.from({ length: MAX_ITEMS }, (_, n) => String(n + 1));
// The first 32 numbers stay offered (scripts may precede their object);
// higher numbers appear once such an object exists.
const slotsFor = ws => [...new Set([...allSlots.slice(0, 32), ...(idsFor(ws) ?? [])])].sort((a, b) => a - b);
// TARGET also offers every tag written in setup ("tag:монета"), so one
// contact hat reacts to all objects with that tag, copies included.
const VALUE = /^(?:\d+|self|other|tag:[\p{L}\p{N} _-]{1,32})$/u;
const tagsOf = ws => {
  const source = ws?.targetWorkspace ?? ws;
  const tags = (source?.getBlocksByType?.('taas_game_tag', false) ?? [])
    .map(b => b.getFieldValue('TAG')?.trim()).filter(Boolean);
  tags.push(...sceneOf(source).nodes.flatMap(node => node.tags ?? []));
  return [...new Set(tags)].map(tag => 'tag:' + tag);
};
const order = (name, ws, slots = slotsFor(ws)) => name === 'OWNER' ? [...slots, '0'] : name === 'PARENT' ? ['0', ...slots]
  : name === 'TARGET' ? [...slots, ...tagsOf(ws)] : ['self', 'other', ...slots];
const fallback = id => id === '0' ? 'Сцена' : id === 'self' ? 'бу объект' : id === 'other' ? 'таарыйбыт'
  : id.startsWith('tag:') ? '#' + id.slice(4) : '№ ' + id;
const text = (ws, id) => {
  const name = namesFor(ws)?.get(id);
  return name ? '№ ' + id + ' · ' + name : fallback(id);
};

export function actorNameError(items, id, raw) {
  const name = raw.trim();
  if (!name || [...name].length > 24 || /[^\p{L}\p{N} _-]/u.test(raw)) return 'actorNameInvalid';
  if (items.some(o => o.id !== id && o.name?.toLowerCase() === name.toLowerCase())) return 'actorNameTaken';
}

// Use the documented display hook so a rename refreshes the collapsed
// label without a fake field edit, focus change or undo record.
export function registerActorFields(B) {
  class ActorField extends B.FieldDropdown {
    static fromJson({ name }) {
      return new ActorField(function () {
        const ws = this.getSourceBlock()?.workspace;
        const ids = order(name, ws);
        const current = this.getValue?.();
        if (current && !ids.includes(current)) ids.push(current);
        return ids.map(id => [text(ws, id), id]);
      });
    }
    // A saved tag or number stays valid even before setup is read again.
    doClassValidation_(value) {
      return typeof value === 'string' && VALUE.test(value) ? value : null;
    }
    getText_() {
      const id = this.getValue();
      if (id == null) return super.getText_();
      const label = text(this.getSourceBlock()?.workspace, id);
      return [...label].length > 15 ? [...label].slice(0, 14).join('') + '…' : label;
    }
  }
  B.fieldRegistry.register('field_taas_actor', ActorField);
}

export function refreshActorLabels(workspace, items) {
  const next = new Map(items.filter(o => o.name).map(o => [String(o.id), o.name]));
  const ids = [...new Set(items.map(o => String(o.id)))].sort((a, b) => a - b);
  const old = labels.get(workspace), oldIds = present.get(workspace) ?? [];
  present.set(workspace, ids);
  if ((old?.size ?? 0) === next.size && [...next].every(([id, name]) => old.get(id) === name) &&
      oldIds.join() === ids.join()) return;
  labels.set(workspace, next);
  for (const ws of [workspace, workspace.getFlyout?.()?.getWorkspace()]) {
    for (const block of ws?.getAllBlocks(false) ?? []) {
      for (const slot of ['OWNER', 'PARENT', 'TARGET', 'OBJECT']) {
        const field = block.getField(slot);
        if (!field) continue;
        field.getOptions(false);
        if (ws.rendered) field.forceRerender();
      }
    }
  }
}
