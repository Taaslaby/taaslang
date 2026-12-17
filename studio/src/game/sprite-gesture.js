import { worldPoint } from '../render/viewport.js';
import { SCREEN } from './frame.js';
import { hitHud, hudBox, screenPoint } from './hud.js';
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

function hitSolidHandle(item, p) {
  if (!item?.scene || !item.solid || !p) return null;
  const w = item.w ?? 32, h = item.h ?? 32;
  const left = item.x - w / 2, right = item.x + w / 2;
  const top = item.y - h / 2, bottom = item.y + h / 2;
  const pad = 7;
  if (p.x < left - pad || p.x > right + pad || p.y < top - pad || p.y > bottom + pad) return null;
  if (Math.abs(p.x - left) <= pad && Math.abs(p.y - item.y) <= Math.max(8, h / 2)) return 'w';
  if (Math.abs(p.x - right) <= pad && Math.abs(p.y - item.y) <= Math.max(8, h / 2)) return 'e';
  if (Math.abs(p.y - top) <= pad && Math.abs(p.x - item.x) <= Math.max(8, w / 2)) return 'n';
  if (Math.abs(p.y - bottom) <= pad && Math.abs(p.x - item.x) <= Math.max(8, w / 2)) return 's';
  return null;
}

function dragSolidBox(item, mode, from, to, world) {
  const dx = to.x - from.x, dy = to.y - from.y;
  let w = item.w ?? 32, h = item.h ?? 32;
  let left = item.x - w / 2, top = item.y - h / 2;
  const right = left + w, bottom = top + h;
  if (mode === 'e') w = clamp(w + dx, 12, Math.min(1024, world.width - left));
  else if (mode === 'w') {
    left = clamp(left + dx, 0, right - 12);
    w = clamp(right - left, 12, 1024);
  } else if (mode === 's') h = clamp(h + dy, 8, Math.min(1024, world.height - top));
  else if (mode === 'n') {
    top = clamp(top + dy, 0, bottom - 8);
    h = clamp(bottom - top, 8, 1024);
  }
  return { x: clamp(left + w / 2, 12, world.width - 12), y: clamp(top + h / 2, 12, world.height - 12), w, h };
}

// Snap a proposed edit to the editor grid without leaving the world.
export function snapEdit(next, kind, step, world) {
  if (!next || !step) return next;
  const s = n => Math.round(n / step) * step;
  if (kind === 'sprite') {
    return { x: Math.max(12, Math.min(world.width - 12, s(next.x))), y: Math.max(12, Math.min(world.height - 12, s(next.y))) };
  }
  let left = s(next.x - next.w / 2), top = s(next.y - next.h / 2);
  let w = Math.max(step, s(next.w)), h = kind === 'platform' ? next.h : Math.max(step, s(next.h));
  w = Math.min(w, world.width); h = Math.min(h, world.height);
  left = Math.max(0, Math.min(world.width - w, left));
  top = Math.max(0, Math.min(world.height - h, top));
  return { ...next, left, top, w, h, x: left + w / 2, y: top + h / 2 };
}

function dragHud(item, mode, from, to) {
  const dx = to.x - from.x, dy = to.y - from.y;
  const box = hudBox(item);
  if (mode === 'move') {
    return {
      x: clamp(item.x + dx, 0, Math.max(0, SCREEN.width - box.w)),
      y: clamp(item.y + dy, 0, Math.max(0, SCREEN.height - box.h)),
      ...(item.w != null && { w: item.w }),
      ...(item.h != null && { h: item.h }),
    };
  }
  const minW = item.kind === 'panel' ? 16 : 24;
  const maxW = Math.min(420, SCREEN.width - item.x);
  const maxH = Math.min(300, SCREEN.height - item.y);
  if (mode === 'e') {
    return { x: item.x, y: item.y, w: clamp(box.w + dx, minW, maxW), ...(item.h != null && { h: item.h }) };
  }
  if (mode === 's') {
    return { x: item.x, y: item.y, w: box.w, h: clamp(box.h + dy, 16, maxH) };
  }
  if (mode === 'se') {
    return { x: item.x, y: item.y, w: clamp(box.w + dx, minW, maxW), h: clamp(box.h + dy, 16, maxH) };
  }
  return null;
}

// Pointer capture owns a preview, not a Blockly edit. Only pointerup on the
// very same edit plan can publish a move; cancellation restores the selection.
export function mountSpriteGesture({ canvas, picture, current, selected, select, preview, move, resizeSprite, movePlatform, moveHud, camera, snap = () => 0, blocked = () => false }) {
  let drag;
  const point = (event, plan) =>
    worldPoint(event, canvas.getBoundingClientRect(), canvas, SCREEN, camera?.() ?? plan.level.camera);
  const hudPoint = event =>
    screenPoint(event, canvas.getBoundingClientRect(), canvas, SCREEN);

  function release() {
    const held = drag;
    drag = undefined;
    delete canvas.dataset.dragging;
    if (held && canvas.hasPointerCapture(held.id)) canvas.releasePointerCapture(held.id);
    return held;
  }

  function cancel() {
    const held = release();
    if (held && current() === held.plan) {
      if (held.item) select(held.item);
      else preview(null);
    }
  }

  canvas.addEventListener('pointerdown', event => {
    const plan = current();
    if (!plan || drag || blocked() || !event.isPrimary || event.button !== 0) return;
    const hpt = hudPoint(event);
    const hudHit = moveHud && hitHud(plan.hud, hpt, true);
    if (hudHit) {
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      if (current() !== plan) return;
      preview({ hud: hudHit.item });
      canvas.setPointerCapture(event.pointerId);
      drag = {
        id: event.pointerId, kind: 'hud', plan, hud: hudHit.item,
        mode: hudHit.mode, from: hpt, pageX: event.clientX, pageY: event.clientY,
      };
      canvas.dataset.dragging = '';
      return;
    }
    const from = point(event, plan);
    const activeItem = selected?.();
    const handle = resizeSprite && hitSolidHandle(activeItem, from);
    if (handle) {
      event.preventDefault();
      canvas.focus({ preventScroll: true });
      if (current() !== plan) return;
      canvas.setPointerCapture(event.pointerId);
      drag = {
        id: event.pointerId, kind: 'resize-sprite', plan, item: activeItem,
        mode: handle, from, pageX: event.clientX, pageY: event.clientY,
      };
      canvas.dataset.dragging = '';
      return;
    }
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
    if (drag.kind === 'hud') {
      const to = hudPoint(event);
      return to ? dragHud(drag.hud, drag.mode, drag.from, to) : null;
    }
    const to = point(event, drag.plan);
    if (!to) return;
    const world = drag.plan.level.world;
    if (drag.kind === 'resize-sprite') return snapEdit(dragSolidBox(drag.item, drag.mode, drag.from, to, world), 'box', snap(), world);
    if (drag.kind === 'platform') return snapEdit(dragPlatform(drag.platform, drag.mode, drag.from, to, world), 'platform', snap(), world);
    return snapEdit(dragPoint(drag.item, drag.from, to, world), 'sprite', snap(), world);
  }

  canvas.addEventListener('pointermove', event => {
    const plan = current();
    if (!plan || blocked()) return;
    if (!drag) {
      const hudHit = moveHud && hitHud(plan.hud, hudPoint(event), true);
      if (hudHit) {
        canvas.style.cursor = hudHit.mode === 'move' ? 'grab'
          : hudHit.mode === 'se' ? 'nwse-resize'
          : hudHit.mode === 'e' ? 'ew-resize' : 'ns-resize';
        return;
      }
      const p = point(event, plan);
      const handle = resizeSprite && hitSolidHandle(selected?.(), p);
      if (handle) canvas.style.cursor = handle === 'w' || handle === 'e' ? 'ew-resize' : 'ns-resize';
      else if (hitSprite(plan.items, p, picture)) canvas.style.cursor = 'grab';
      else {
        const plat = movePlatform && hitPlatform(plan.platforms, p);
        canvas.style.cursor = plat ? (plat.mode === 'move' ? 'grab' : 'ew-resize') : '';
      }
    } else if (drag.id === event.pointerId && plan === drag.plan) {
      const next = proposed(event);
      if (!next) return;
      if (drag.kind === 'hud') preview({ hud: { ...drag.hud, ...next } });
      else if (drag.kind === 'platform') preview({ ...drag.platform, ...next });
      else preview({ ...drag.item, ...next });
    }
  });
  canvas.addEventListener('pointerup', event => {
    if (!drag || drag.id !== event.pointerId) return;
    if (current() !== drag.plan) return release();
    const next = proposed(event);
    const held = release();
    if (held.kind === 'hud') {
      if (next) moveHud(held.hud.block, next);
      return;
    }
    if (held.kind === 'resize-sprite') {
      if (next) resizeSprite(held.item.id, next);
      else select(held.item);
      return;
    }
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
