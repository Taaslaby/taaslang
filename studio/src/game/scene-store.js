import { checkScene, emptyScene } from './scene.js';

// The scene tree lives beside the blocks in the same workspace state
// ("scene" next to "blocks"), so drafts, bundles and Undo carry both.
const scenes = new WeakMap();
const awaitingHistory = new WeakMap();
const owner = ws => ws?.targetWorkspace ?? ws;

export const sceneOf = ws => scenes.get(owner(ws)) ?? emptyScene();
const isEmpty = scene => !scene.nodes.length && JSON.stringify(scene) === JSON.stringify(emptyScene());

let SceneChange;

/** Register the serializer and the undoable change event once per Blockly. */
export function registerScene(B) {
  if (SceneChange) return;
  SceneChange = class extends B.Events.Abstract {
    constructor(workspace, before, after) {
      super();
      this.type = 'taas_scene';
      this.isBlank = !workspace;
      if (!workspace) return;
      this.workspaceId = workspace.id;
      this.recordUndo = B.Events.getRecordUndo();
      this.group = B.Events.getGroup();
      this.before = before;
      this.after = after;
    }
    isNull() { return JSON.stringify(this.before) === JSON.stringify(this.after); }
    run(forward) {
      const workspace = this.getEventWorkspace_();
      const [from, to] = forward ? [this.before, this.after] : [this.after, this.before];
      scenes.set(workspace, structuredClone(to));
      // Undo/redo is not recorded again, but listeners (code, preview, draft) must see it.
      B.Events.fire(new SceneChange(workspace, from, to));
    }
  };
  SceneChange.prototype.isUiEvent = false;
  B.serialization.registry.register('scene', {
    priority: 5,
    save(workspace) {
      const scene = sceneOf(workspace);
      return isEmpty(scene) ? null : structuredClone(scene);
    },
    load(state, workspace) { scenes.set(owner(workspace), structuredClone(checkScene(state))); },
    clear(workspace) { scenes.delete(owner(workspace)); },
  });
}

/** Replace the scene as one undoable step; invalid data never lands. */
export function setScene(B, workspace, next) {
  const ws = owner(workspace);
  const before = sceneOf(ws);
  const after = structuredClone(checkScene(next));
  if (JSON.stringify(before) === JSON.stringify(after)) return false;
  scenes.set(ws, after);
  if (B.Events.isEnabled()) {
    const change = new SceneChange(ws, before, after);
    if (change.recordUndo) {
      const queued = [];
      awaitingHistory.set(after, queued);
      const recorded = event => {
        if (event !== change) return;
        ws.removeChangeListener(recorded);
        awaitingHistory.delete(after);
        if (queued.length) queueMicrotask(() => {
          // A different project may have replaced this scene before dispatch.
          if (sceneOf(ws) === after && ws.getUndoStack().at(-1) === change) {
            for (const action of queued) action();
          }
        });
      };
      ws.addChangeListener(recorded);
    }
    B.Events.fire(change);
  }
  return true;
}

// The inspector reflects a rename immediately. Blockly records its undo
// asynchronously, usually after paint. Do not undo the preceding operation
// if the shortcut arrives in that interval.
export function afterSceneRecorded(workspace, action) {
  const queued = awaitingHistory.get(sceneOf(workspace));
  if (queued) queued.push(action);
  else action();
}
