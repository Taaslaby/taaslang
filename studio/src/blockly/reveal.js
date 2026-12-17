import { ensureBlockVisible } from './folders.js';

// Tree, inspector and diagnostics share one Blockly navigation path.
export function revealBlock(B, workspace, block) {
  if (!block) return;
  ensureBlockVisible(workspace, block);
  workspace.getToolbox()?.clearSelection();
  B.renderManagement.triggerQueuedRenders(workspace);
  const { viewLeft, viewTop, viewWidth, viewHeight } = workspace.getMetrics();
  const box = block.getBoundingRectangle();
  if (box.left * workspace.scale < viewLeft + 60 || box.right * workspace.scale > viewLeft + viewWidth - 8 ||
      box.top * workspace.scale < viewTop || box.bottom * workspace.scale > viewTop + viewHeight) {
    workspace.centerOnBlock(block.id, true);
  }
  // Centering a stack wider than a phone can put the left edge and the
  // portrait under the toolbox. Only pan the viewport, never move a block.
  const metrics = workspace.getMetrics();
  const top = box.top * workspace.scale - metrics.viewTop;
  const left = box.left * workspace.scale - metrics.viewLeft;
  const cover = document.querySelector('#workspace-dock .inspect-panel.is-active')?.offsetHeight ?? 0;
  const x = left < 8 ? workspace.scrollX + 8 - left : workspace.scrollX;
  const y = top < 8 || top + 60 > metrics.viewHeight - cover ? workspace.scrollY + 8 - top : workspace.scrollY;
  if (x !== workspace.scrollX || y !== workspace.scrollY) workspace.scroll(x, y);
  // In the single-column layout the outline is below the stage. Reaching
  // the correct SVG node is not enough if it is still off screen.
  if (matchMedia('(max-width: 960px)').matches) {
    document.querySelector('.editor-pane').scrollIntoView({ block: 'nearest', behavior: 'instant' });
  }
  const focus = () => {
    B.getFocusManager().focusNode(block);
    block.select();
  };
  focus();
  // In Blockly 13 a previous selection can still reorder sibling SVG groups
  // on the next frame and blur this newly focused path. Recover once, only
  // when that frame orphaned focus and the user hasn't moved on.
  const ticket = new AbortController();
  const cancel = () => ticket.abort();
  for (const type of ['pointerdown', 'keydown', 'focusin']) {
    document.addEventListener(type, cancel, { capture: true, signal: ticket.signal });
  }
  requestAnimationFrame(() => {
    const recover = !ticket.signal.aborted && document.activeElement === document.body &&
      !B.common.getSelected() && workspace.getBlockById(block.id) === block;
    cancel();
    if (recover) focus();
  });
}
