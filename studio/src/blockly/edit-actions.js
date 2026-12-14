// Share Blockly's shortcuts and block-only clipboard. No DOM key synthesis
// and no access to the operating system clipboard.
export function createEditActions(B, workspace) {
  const registry = B.ShortcutRegistry.registry;
  const commands = registry.getRegistry();
  // Blockly registers only the platform's primary modifier. Secondary
  // keyboards may still use the other one; map it in Blockly, not on window.
  const key = B.utils.KeyCodes;
  for (const modifier of [key.CTRL, key.META]) {
    for (const [action, mods] of [['undo', [modifier]], ['redo', [modifier, key.SHIFT]]]) {
      const chord = registry.createSerializedKey(key.Z, mods);
      if (!registry.getShortcutNamesByKeyCode(chord)?.length) registry.addKeyMapping(chord, action);
    }
  }
  const clip = B.clipboard;
  const source = () => {
    const from = clip.getLastCopiedWorkspace();
    return from?.isFlyout ? from.targetWorkspace : from;
  };
  let target;

  function live(block) {
    return block instanceof B.BlockSvg && block.workspace === workspace &&
      !block.isDeadOrDying() && !block.isShadow() && !block.isInsertionMarker() &&
      workspace.getBlockById(block.id) === block;
  }

  function capture() {
    // When focus leaves Blockly it unselects the block. Keep the actual
    // object, not just its ID: reopening a file can reuse that ID.
    const picked = B.common.getSelected();
    target = live(picked) && !B.getFocusManager().ephemeralFocusTaken() ? picked : undefined;
  }

  function enabled(name) {
    if (workspace.isReadOnly() || workspace.isDragging() || B.getFocusManager().ephemeralFocusTaken()) {
      return false;
    }
    if (name === 'undo') return workspace.getUndoStack().length > 0;
    if (name === 'redo') return workspace.getRedoStack().length > 0;
    if (name === 'paste') {
      const data = clip.getLastCopiedData();
      return source() === workspace && data?.paster === 'block' &&
        workspace.isCapacityAvailable(data.typeCounts);
    }
    if (!live(target)) return false;
    if (name === 'delete') return target.isDeletable();
    if (name !== 'copy' && name !== 'cut') return false;
    // Blockly's failing shortcut preconditions play a beep. Don't run them
    // just to draw a disabled item.
    const copyable = target.isCopyable?.() ?? (target.isOwnDeletable() && target.isOwnMovable());
    return copyable && (name === 'copy' || target.isDeletable());
  }

  function run(name, event) {
    if (!enabled(name)) return;
    if (name === 'paste') {
      // A PointerEvent given to the built-in paste shortcut puts the block
      // under that pointer (here: the header). Use the actual canvas instead.
      const { left, top, width, height } = workspace.getMetricsManager().getViewMetrics(true);
      const point = live(target) ? target.getRelativeToSurfaceXY() : clip.getLastCopiedLocation();
      const visible = point && point.x >= left && point.x < left + width &&
        point.y >= top && point.y < top + height;
      const origin = visible ? point : new B.utils.Coordinate(left + width / 2, top + height / 2);
      // Match the native shortcut: a successful paste ends the keyboard
      // "press Ctrl+V" hint on this workspace.
      if (clip.paste(clip.getLastCopiedData(), workspace, origin)) B.Toast.hide(workspace);
      return;
    }
    const command = commands[name];
    const scope = { focusedNode: target };
    if (command.preconditionFn(workspace, scope)) command.callback(workspace, event, command, scope);
  }

  function reset() {
    target = undefined;
    // The same WorkspaceSvg hosts successive projects. Invalidate the shared
    // clipboard only after a committed load, never after Cancel or an error.
    if (source() === workspace) {
      clip.setLastCopiedData(null);
      clip.setLastCopiedWorkspace(null);
      B.Toast.hide(workspace);
    }
  }

  return {
    enabled, run, capture, reset,
    onChange(fn) { workspace.addChangeListener(event => { if (!event.isUiEvent) fn(); }); },
    forget() { target = undefined; },
    label() { return live(target) ? target.toString(38) : ''; },
  };
}
