import { worldPoint } from '../render/viewport.js';
import { SCREEN } from './frame.js';
import { dragPoint, hitSprite } from './sprites.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(n)));

function hitPlatform(platforms, p) {
  if (!platforms?.length || !p) return null;
  for (let i = platforms.length - 1; i >= 0; i--) {
    const o = platforms[i];
    const left = o.x - o.w / 2, right = o.x + o.w / 2;
    const top = o.y - o.h / 2, bottom = o.y + o.h / 2;
    if (p.x < left - 4 || p.x > right + 4 || p.y < top - 4 || p.y > bottom + 4) continue;
    const edge = Math.min(8, Math.max(4, o.w / 5));
    const mode = p.x <= left + edge ? 'w' : p.x >= right - edge ? 'e' : 'move';
    return { platform: o, mode };
  }
  return null;
}

function dragPlatform(o, mode, from, to, world) {
  const dx = to.x - from.x, dy = to.y - from.y;
  let left = o.x - o.w / 2, top = o.y - o.h / 2, w = o.w, h = o.h;
  if (mode === 'move') {
    left = clamp(left + dx, 0, world.width - w);
    top = clamp(top + dy, 0, world.height - h);
  } else if (mode === 'e') {
    w = clamp(w + dx, 16, world.width - left);
  } else if (mode === 'w') {
    const right = left + w;
    left = clamp(left + dx, 0, right - 16);
    w = Math.round(right - left);
  }
  return { left, top, w, h, x: left + w / 2, y: top + h / 2 };
}

// Pointer capture owns a preview, not a Blockly edit. Only pointerup on the
// very same edit plan can publish a move; cancellation restores the selection.
export function mountSpriteGesture({ canvas, picture, current, select, preview, move, movePlatform }) {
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
    if (held && current() === held.plan && held.item) select(held.item);
  }

  canvas.addEventListener('pointerdown', event => {
    const plan = current();
    if (!plan || drag || !event.isPrimary || event.button !== 0) return;
    const from = point(event, plan);
    const item = hitSprite(plan.items, from, picture);
    if (item) {
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      if (current() !== plan) return; // A field blur can commit a newer plan.
      select(item);
      canvas.setPointerCapture(event.pointerId);
      drag = { id: event.pointerId, kind: 'sprite', plan, item, from, pageX: event.clientX, pageY: event.clientY };
      canvas.dataset.dragging = '';
      return;
    }
    const plat = movePlatform && hitPlatform(plan.platforms, from);
    if (!plat) return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    if (current() !== plan) return;
    preview(plat.platform);
    canvas.setPointerCapture(event.pointerId);
    drag = {
      id: event.pointerId, kind: 'platform', plan, platform: plat.platform,
      mode: plat.mode, from, pageX: event.clientX, pageY: event.clientY,
    };
    canvas.dataset.dragging = '';
  });

  function proposed(event) {
    if (Math.hypot(event.clientX - drag.pageX, event.clientY - drag.pageY) < 2) return;
    const to = point(event, drag.plan);
    if (!to) return;
    if (drag.kind === 'platform') return dragPlatform(drag.platform, drag.mode, drag.from, to, drag.plan.level.world);
    return dragPoint(drag.item, drag.from, to, drag.plan.level.world);
  }

  canvas.addEventListener('pointermove', event => {
    const plan = current();
    if (!plan) return;
    if (!drag) {
      const p = point(event, plan);
      if (hitSprite(plan.items, p, picture)) canvas.style.cursor = 'grab';
      else {
        const plat = movePlatform && hitPlatform(plan.platforms, p);
        canvas.style.cursor = plat ? (plat.mode === 'move' ? 'grab' : 'ew-resize') : '';
      }
    } else if (drag.id === event.pointerId && plan === drag.plan) {
      const next = proposed(event);
      if (drag.kind === 'platform') preview({ ...drag.platform, ...next });
      else preview({ ...drag.item, ...next });
    }
  });
  canvas.addEventListener('pointerup', event => {
    if (!drag || drag.id !== event.pointerId) return;
    if (current() !== drag.plan) return release();
    const next = proposed(event);
    const held = release();
    if (held.kind === 'platform') {
      if (next) movePlatform(held.platform.block, next);
      return;
    }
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
