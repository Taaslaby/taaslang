import { flatten } from './document.js';
import { box, ellipsePixels, fillPixels, outlinePixels, replacePixels, full, linePixels, paintPixels, rectPixels, transformPixels } from '../project/pixel-grid.js';

const clamp = (x, max) => Math.max(0, Math.min(x, max));
const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };

// Stroke previews are ephemeral. Only pointerup or a keyboard action modifies
// the local document. Neither zoom, selection nor a cancelled drag is history.
export function mountBoard(v, source, { ink, sample, changed, error, locked, onion }) {
  const { canvas, viewport, preview } = v;
  const ctx = canvas.getContext('2d'), proof = preview.getContext('2d');
  const onionCanvas = v.onionCanvas, onionCtx = onionCanvas?.getContext('2d');
  const doc = () => (typeof source === 'function' ? source() : source);
  let mode = 'pencil', grid = true, mirror = false, brushSize = 1, zoom = 1, auto = true, gesture, area, cursor, selectionStart;
  const point = (x, y) => ({ x: clamp(x, doc().art.width - 1), y: clamp(y, doc().art.height - 1) });
  function at(event) {
    const rect = canvas.getBoundingClientRect();
    return point(Math.floor((event.clientX - rect.left) * doc().art.width / rect.width),
      Math.floor((event.clientY - rect.top) * doc().art.height / rect.height));
  }
  function mark(element, r) {
    Object.assign(element.style, { left: r.x * zoom + 'px', top: r.y * zoom + 'px',
      width: (r.w ?? 1) * zoom + 'px', height: (r.h ?? 1) * zoom + 'px' });
  }
  function status() {
    v.selection.hidden = !area;
    if (area) mark(v.selection, area);
    v.deselect.disabled = !area;
    const bw = ['pencil', 'eraser', 'line'].includes(mode) ? brushSize : 1;
    const half = Math.floor((bw - 1) / 2);
    mark(v.cursor, { x: Math.max(0, cursor.x - half), y: Math.max(0, cursor.y - half), w: bw, h: bw });
    const activeTool = v.toolsList.get(mode)?.getAttribute('aria-label') ?? '';
    v.pos.textContent = (activeTool ? activeTool + ' · ' : '') + 'X: ' + cursor.x + '  Y: ' + cursor.y;
    v.area.textContent = area ? '▧ ' + area.w + ' × ' + area.h : '';
  }
  function paint(scratch) {
    const d = doc();
    const pixels = flatten(d.art, scratch);
    paintPixels(ctx, pixels, d.art.width);
    paintPixels(proof, pixels, d.art.width);
    if (onionCanvas && onionCtx) {
      const ghost = onion?.();
      if (ghost) {
        if (onionCanvas.width !== d.art.width || onionCanvas.height !== d.art.height) {
          onionCanvas.width = d.art.width;
          onionCanvas.height = d.art.height;
        }
        onionCanvas.hidden = false;
        paintPixels(onionCtx, ghost, d.art.width);
      } else {
        onionCanvas.hidden = true;
      }
    }
    status();
  }
  function fit() {
    const { width, height } = doc().art;
    const inset = 32;
    return Math.max(1, Math.min(64, Math.floor((viewport.clientWidth - inset) / width),
      Math.floor((viewport.clientHeight - inset) / height),
      window.innerWidth < 760 ? Math.floor(256 / Math.max(width, height)) : 64));
  }
  function scale(level, x, y) {
    const { width, height } = doc().art;
    const prev = canvas.getBoundingClientRect(), parent = viewport.getBoundingClientRect();
    const cx = x ?? parent.left + viewport.clientWidth / 2, cy = y ?? parent.top + viewport.clientHeight / 2;
    const sx = (cx - prev.left) / zoom, sy = (cy - prev.top) / zoom;
    zoom = Math.min(64, Math.max(1, level));
    v.board.style.setProperty('--step', zoom + 'px');
    v.board.style.width = width * zoom + 'px';
    v.board.style.height = height * zoom + 'px';
    v.board.toggleAttribute('data-grid', grid && zoom >= 5);
    v.fit.textContent = zoom + '×';
    v.grid.setAttribute('aria-pressed', String(grid));
    v.fit.setAttribute('aria-pressed', String(auto));
    v.in.disabled = zoom >= 64;
    v.out.disabled = zoom <= 1;
    const next = canvas.getBoundingClientRect();
    viewport.scrollLeft = auto ? 0 : viewport.scrollLeft + next.left + sx * zoom - cx;
    viewport.scrollTop = auto ? 0 : viewport.scrollTop + next.top + sy * zoom - cy;
    status();
  }
  function step(dir, event) {
    if (gesture) return;
    auto = false;
    scale(zoom + dir * Math.max(1, Math.floor(zoom / 5)), event?.clientX, event?.clientY);
  }
  v.out.onclick = () => step(-1);
  v.in.onclick = () => step(1);
  v.fit.onclick = () => { auto = true; scale(fit()); };
  v.grid.onclick = () => { grid = !grid; scale(zoom); };
  if (v.mirror) {
    v.mirror.onclick = () => {
      mirror = !mirror;
      v.mirror.setAttribute('aria-pressed', String(mirror));
      v.board.toggleAttribute('data-mirror', mirror);
    };
  }
  if (v.brush) {
    v.brush.onchange = () => {
      brushSize = Math.max(1, Math.min(4, Number(v.brush.value) || 1));
      if (cursor) status();
    };
  }
  v.deselect.onclick = () => { area = null; selectionStart = null; status(); };
  viewport.addEventListener('wheel', e => {
    if (e.altKey || gesture || !e.deltaY) return;
    e.preventDefault();
    step(-Math.sign(e.deltaY), e);
  }, { passive: false });
  const observer = new ResizeObserver(() => { if (auto && cursor) scale(fit()); });
  function refresh(reset = false) {
    const { width, height } = doc().art;
    if (!cursor || canvas.width !== width || canvas.height !== height || reset) {
      cursor = point(Math.floor((width - 1) / 2), Math.floor((height - 1) / 2));
      area = null;
      canvas.width = preview.width = width;
      canvas.height = preview.height = height;
      auto = true;
      scale(fit());
    }
    paint();
  }
  function tool(name) {
    if (gesture?.id === null) cancel();
    if (gesture || !v.toolsList.has(name)) return;
    selectionStart = null;
    mode = name;
    viewport.dataset.tool = mode;
    v.solid.hidden = mode !== 'rect' && mode !== 'circle';
    for (const [id, b] of v.toolsList) b.setAttribute('aria-pressed', String(mode === id));
    error(mode === 'move' && !area ? 'pixelSelectFirst' : '');
    if (cursor) status();
  }
  for (const [name, b] of v.toolsList) b.onclick = () => tool(name);
  function writable() {
    if (doc().current.visible && doc().current.opacity) return true;
    error('pixelLayerHidden');
    return false;
  }
  function transform(flags) {
    if (gesture || locked() || !writable()) return;
    const d = doc();
    const next = transformPixels(d.current.pixels, d.art.width, area || full(d.art), flags);
    if (area) area = next.area;
    if (d.commit(next.pixels)) changed();
    else status();
  }
  for (const key of ['flipX', 'flipY', 'clear']) v[key].onclick = () => transform({ [key]: true });
  v.outline.onclick = () => {
    if (gesture || locked() || !writable()) return;
    const d = doc();
    if (d.commit(outlinePixels(d.current.pixels, d.art.width, ink(), area))) changed();
    else status();
  };

  function previewStroke(g, pos) {
    const d = doc();
    const { width } = d.art;
    cursor = pos;
    if (g.mode === 'select') {
      area = box(g.start, pos);
      status();
    } else {
      if (g.mode === 'move') {
        const moved = transformPixels(d.current.pixels, width, g.area,
          { dx: pos.x - g.start.x, dy: pos.y - g.start.y });
        g.pixels = moved.pixels;
        area = moved.area;
      } else if (g.mode === 'line' || g.mode === 'rect' || g.mode === 'circle') {
        g.pixels = d.current.pixels.slice();
        if (g.mode === 'line') linePixels(g.pixels, g.start, pos, g.ink, width, area, brushSize, mirror);
        else if (g.mode === 'rect') rectPixels(g.pixels, g.start, pos, g.ink, width, area, v.filled.checked, mirror);
        else ellipsePixels(g.pixels, g.start, pos, g.ink, width, area, v.filled.checked, mirror);
      } else if (g.mode === 'fill') {
        if (g.last) return;
        const pour = g.everywhere ? replacePixels : fillPixels;
        pour(g.pixels, pos.x, pos.y, g.ink, width, area);
        if (mirror && !g.everywhere) pour(g.pixels, width - 1 - pos.x, pos.y, g.ink, width, area);
      } else linePixels(g.pixels, g.last ?? g.start, pos, g.ink, width, area, brushSize, mirror);
      paint(g.pixels);
    }
    g.last = pos;
  }
  function begin(pos, id, overrideMode, everywhere = false) {
    cursor = pos;
    const d = doc();
    const activeMode = overrideMode || mode;
    if (activeMode === 'pick') {
      sample(flatten(d.art)[pos.y * d.art.width + pos.x]);
      if (!overrideMode) tool('pencil');
      status();
      return;
    }
    if (activeMode === 'move' && !area) { error('pixelSelectFirst'); return; }
    if (activeMode !== 'select' && !writable()) return;
    error('');
    gesture = { mode: activeMode, area, id, everywhere, start: pos, ink: activeMode === 'eraser' ? 0 : ink(),
      pixels: activeMode === 'select' ? null : d.current.pixels.slice() };
    previewStroke(gesture, pos);
  }
  function commit() {
    const next = gesture;
    gesture = null;
    if (next?.pixels && doc().commit(next.pixels)) changed();
  }
  function cancel() {
    if (!gesture) return false;
    area = gesture.area;
    gesture = null;
    paint();
    return true;
  }
  canvas.onblur = () => { if (gesture?.id === null) cancel(); };
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  viewport.onpointerdown = e => {
    if (gesture || !e.isPrimary || locked() || (e.button !== 0 && e.button !== 1 && e.button !== 2)) return;
    const pan = mode === 'pan' || e.button === 1 || e.target === v.mat;
    if (!pan && e.target !== canvas) return;
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    if (pan) {
      gesture = { mode: 'pan', area, id: e.pointerId, x: viewport.scrollLeft + e.clientX,
        y: viewport.scrollTop + e.clientY };
    } else if (e.button === 2) {
      begin(at(e), e.pointerId, 'eraser');
    } else if (e.altKey) {
      begin(at(e), e.pointerId, 'pick');
    } else begin(at(e), e.pointerId, null, e.shiftKey);
    if (gesture) viewport.setPointerCapture(e.pointerId);
  };
  viewport.onpointermove = e => {
    if (gesture?.id !== e.pointerId) return;
    if (gesture.mode === 'pan') {
      viewport.scrollLeft = gesture.x - e.clientX;
      viewport.scrollTop = gesture.y - e.clientY;
    } else previewStroke(gesture, at(e));
  };
  viewport.onpointerup = e => {
    if (gesture?.id !== e.pointerId) return;
    if (gesture.mode !== 'pan') previewStroke(gesture, at(e));
    commit();
  };
  viewport.onlostpointercapture = viewport.onpointercancel = e => {
    if (gesture?.id === e.pointerId) cancel();
  };
  return {
    refresh, tool, cancel,
    get active() { return !!gesture; },
    deselect() { if (!area) return false; area = null; selectionStart = null; status(); return true; },
    start() { tool('pencil'); refresh(true); observer.observe(viewport); },
    destroy() { observer.disconnect(); },
    key(e) {
      if (e.target !== canvas || (gesture && gesture.id !== null) || e.ctrlKey || e.metaKey || e.altKey) return false;
      if (gesture && e.key === 'Tab') { cancel(); return false; }
      const d = delta[e.key];
      if (d) {
        const [dx, dy] = d;
        const next = point(cursor.x + dx, cursor.y + dy);
        if (mode === 'move' && area) transform({ dx, dy });
        if (mode === 'select') {
          if (!e.shiftKey || !selectionStart) selectionStart = cursor;
          area = box(selectionStart, next);
        }
        if (gesture) previewStroke(gesture, next);
        cursor = next;
        status();
        v.cursor.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else if (e.key === ' ' || e.key === 'Enter') {
        if (e.repeat) return true;
        if (gesture) commit();
        else if (mode !== 'pan') {
          begin(cursor, null);
          if (!['line', 'rect', 'circle'].includes(mode)) commit();
        }
      } else if (e.key === 'Delete') transform({ clear: true });
      else return false;
      return true;
    },
  };
}
