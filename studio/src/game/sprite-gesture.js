import { worldPoint } from '../render/viewport.js';
import { SCREEN } from './frame.js';
import { dragPoint, hitSprite } from './sprites.js';

// Pointer capture owns a preview, not a Blockly edit. Only pointerup on the
// very same edit plan can publish a move; cancellation restores the selection.
export function mountSpriteGesture({ canvas, picture, current, select, preview, move }) {
  let drag;
  const point = (event, plan) =>
    worldPoint(event, canvas.getBoundingClientRect(), canvas, SCREEN, plan.level.camera);

  function release() {
    const held = drag;
    drag = undefined;
    delete canvas.dataset.dragging;
    if (held && canvas.hasPointerCapture(held.id)) canvas.releasePointerCapture(held.id);
    return held;
  }

  function cancel() {
    const held = release();
    if (held && current() === held.plan) select(held.item);
  }

  canvas.addEventListener('pointerdown', event => {
    const plan = current();
    if (!plan || drag || !event.isPrimary || event.button !== 0) return;
    const from = point(event, plan);
    const item = hitSprite(plan.items, from, picture);
    if (!item) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    if (current() !== plan) return; // A field blur can commit a newer plan.
    select(item);
    canvas.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, plan, item, from, pageX: event.clientX, pageY: event.clientY };
    canvas.dataset.dragging = '';
  });

  function proposed(event) {
    if (Math.hypot(event.clientX - drag.pageX, event.clientY - drag.pageY) < 2) return;
    const to = point(event, drag.plan);
    if (to) return dragPoint(drag.item, drag.from, to, drag.plan.level.world);
  }

  canvas.addEventListener('pointermove', event => {
    const plan = current();
    if (!plan) return;
    if (!drag) {
      canvas.style.cursor = hitSprite(plan.items, point(event, plan), picture) ? 'grab' : '';
    } else if (drag.id === event.pointerId && plan === drag.plan) {
      preview({ ...drag.item, ...proposed(event) });
    }
  });
  canvas.addEventListener('pointerup', event => {
    if (!drag || drag.id !== event.pointerId) return;
    if (current() !== drag.plan) return release();
    const next = proposed(event);
    const held = release();
    if (next) move(held.item.id, next);
    else select(held.item);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => { if (drag?.id === event.pointerId) cancel(); });
  }
  canvas.ownerDocument.defaultView.addEventListener('blur', cancel);
  canvas.ownerDocument.defaultView.addEventListener('resize', cancel);
  canvas.ownerDocument.addEventListener('fullscreenchange', cancel);
  return { busy: () => !!drag, cancel, release };
}
