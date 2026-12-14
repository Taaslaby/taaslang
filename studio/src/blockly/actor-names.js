// Blockly stores only numeric IDs in OWNER and TARGET. The display names
// are derived from setup and never participate in serialization or code.
const labels = new WeakMap();
const namesFor = ws => labels.get(ws) ?? labels.get(ws?.targetWorkspace);
const slots = Array.from({ length: 16 }, (_, n) => String(n + 1));
const order = { OWNER: ['0', ...slots], TARGET: [...slots, '0'] };
const fallback = id => id === '0' ? 'Таас' : '№ ' + id;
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
        return order[name].map(id => [text(ws, id), id]);
      });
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
  const old = labels.get(workspace);
  if ((old?.size ?? 0) === next.size && [...next].every(([id, name]) => old.get(id) === name)) return;
  labels.set(workspace, next);
  for (const ws of [workspace, workspace.getFlyout?.()?.getWorkspace()]) {
    for (const block of ws?.getAllBlocks(false) ?? []) {
      for (const slot of ['OWNER', 'TARGET']) {
        const field = block.getField(slot);
        if (!field) continue;
        field.getOptions(false);
        if (ws.rendered) field.forceRerender();
      }
    }
  }
}
