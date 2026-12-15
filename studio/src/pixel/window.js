// Window geometry never enters the drawing, Blockly or project storage.
const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
const delta = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] };

export function mountWindow(panel, v, t) {
  let normal, full = false, small, drag;
  function fit() {
    const w = document.documentElement.clientWidth, h = window.innerHeight;
    small = w < 760 || h < 570;
    v.max.hidden = small;
    v.grip.hidden = small || full;
    panel.toggleAttribute('data-small', small);
    panel.toggleAttribute('data-full', full || small);
    v.max.setAttribute('aria-pressed', String(full));
    v.max.setAttribute('aria-label', v.max.title = t(full ? 'pixelRestore' : 'pixelMax'));
    if (!normal) {
      const width = Math.min(1320, Math.max(732, Math.round(w * .9)));
      const height = Math.min(940, Math.max(540, Math.round(h * .92)));
      normal = { width, height, x: Math.round((w - width) / 2), y: Math.round((h - height) / 2) };
    }
    const rect = full || small ? { x: 0, y: 0, width: w, height: h } : normal;
    if (rect === normal) {
      rect.width = clamp(rect.width, 732, w - 16);
      rect.height = clamp(rect.height, 540, h - 16);
      rect.x = clamp(rect.x, 8, w - rect.width - 8);
      rect.y = clamp(rect.y, 8, h - rect.height - 8);
    }
    Object.assign(panel.style, { left: rect.x + 'px', top: rect.y + 'px',
      width: rect.width + 'px', height: rect.height + 'px' });
  }
  function resize(start, dx, dy) {
    normal.width = clamp(start.width + dx, 732, document.documentElement.clientWidth - normal.x - 8);
    normal.height = clamp(start.height + dy, 540, window.innerHeight - normal.y - 8);
    fit();
  }
  function cancel() {
    if (!drag) return false;
    normal = drag.start;
    drag = null;
    fit();
    return true;
  }
  v.max.onclick = () => { full = !full; fit(); };
  for (const handle of [v.header, v.grip]) {
    handle.onpointerdown = e => {
      if (small || full || !e.isPrimary || e.button !== 0 || drag ||
          (handle === v.header && e.target.closest('button,input'))) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      drag = { id: e.pointerId, start: { ...normal }, x: e.clientX, y: e.clientY };
    };
    handle.onpointermove = e => {
      if (drag?.id !== e.pointerId) return;
      const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
      if (handle === v.grip) resize(drag.start, dx, dy);
      else {
        normal.x = drag.start.x + dx;
        normal.y = drag.start.y + dy;
        fit();
      }
    };
    handle.onpointerup = e => { if (drag?.id === e.pointerId) drag = null; };
    handle.onlostpointercapture = handle.onpointercancel = e => { if (drag?.id === e.pointerId) cancel(); };
  }
  return {
    key(e) {
      if (e.key === 'Escape') return cancel();
      if (e.target !== v.grip || !delta[e.key]) return false;
      resize({ ...normal }, ...delta[e.key]);
      return true;
    },
    start() { fit(); window.addEventListener('resize', fit); },
    destroy() { window.removeEventListener('resize', fit); },
  };
}
