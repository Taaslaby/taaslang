// High-DPI Canvas2D Vector & Cutout Rig renderer with camera zoom/pan,
// clean non-obscuring skeleton overlay, shape resize gizmo, Bezier handles, and animation baker.
import { applyMat, evaluateAt, evaluatePoses, invertMat } from './engine.js';
import { shapeBounds, textFontCss } from './model.js';
import { combinedBounds } from './shape-ops.js';
import { exportPng } from '../pixel/codec.js';
import { newArt } from '../pixel/document.js';
import { rgbaWords } from '../project/pixel-grid.js';

function tracePath(ctx, nodes, closed) {
  if (!Array.isArray(nodes) || nodes.length < 2) return;
  ctx.beginPath();
  ctx.moveTo(nodes[0].x, nodes[0].y);
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1], b = nodes[i];
    ctx.bezierCurveTo(a.outX, a.outY, b.inX, b.inY, b.x, b.y);
  }
  if (closed) {
    const a = nodes[nodes.length - 1], b = nodes[0];
    ctx.bezierCurveTo(a.outX, a.outY, b.inX, b.inY, b.x, b.y);
    ctx.closePath();
  }
}

function traceShape(ctx, shape, morphNodes) {
  ctx.beginPath();
  if (shape.kind === 'rect') {
    ctx.roundRect(shape.x, shape.y, shape.w, shape.h, Math.min(shape.rx || 0, shape.w / 2, shape.h / 2));
  } else if (shape.kind === 'ellipse') {
    ctx.ellipse(shape.x, shape.y, Math.max(0.5, shape.rx), Math.max(0.5, shape.ry), 0, 0, Math.PI * 2);
  } else if (shape.kind === 'poly' && shape.points?.length >= 3) {
    ctx.moveTo(shape.points[0].x, shape.points[0].y);
    for (let i = 1; i < shape.points.length; i++) ctx.lineTo(shape.points[i].x, shape.points[i].y);
    ctx.closePath();
  } else if (shape.kind === 'path') {
    tracePath(ctx, morphNodes ?? shape.nodes, shape.closed !== false);
  } else {
    return false;
  }
  return true;
}

function fillPaint(ctx, shape, morphNodes) {
  if (!shape.gradient || !shape.fill2) return shape.fill;
  const bb = shapeBounds(shape, morphNodes);
  if (!bb) return shape.fill;
  const cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
  const g = shape.gradient === 'radial'
    ? ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(bb.w, bb.h) / 2)
    : shape.gradient === 'horizontal'
      ? ctx.createLinearGradient(bb.x, 0, bb.x + bb.w, 0)
      : shape.gradient === 'diagonal'
        ? ctx.createLinearGradient(bb.x, bb.y, bb.x + bb.w, bb.y + bb.h)
        : ctx.createLinearGradient(0, bb.y, 0, bb.y + bb.h);
  g.addColorStop(0, shape.fill);
  g.addColorStop(1, shape.fill2);
  return g;
}

function paintShape(ctx, shape, morphNodes, tint) {
  if (shape.hidden) return;
  const faded = shape.opacity != null && shape.opacity < 1;
  if (shape.kind === 'text') {
    const fs = shape.fontSize || 16;
    ctx.save();
    if (faded) ctx.globalAlpha *= shape.opacity;
    ctx.font = `${shape.italic ? 'italic ' : ''}${shape.bold ? '700 ' : '500 '}${fs}px ${textFontCss(shape.fontFamily)}`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const txt = String(shape.text ?? '');
    if (tint) {
      ctx.fillStyle = tint;
      ctx.fillText(txt, shape.x, shape.y);
      ctx.restore();
      return;
    }
    if (shape.stroke && shape.stroke !== 'none' && (shape.strokeWidth ?? 0) > 0) {
      ctx.strokeStyle = shape.stroke;
      ctx.lineWidth = shape.strokeWidth;
      ctx.lineJoin = 'round';
      ctx.strokeText(txt, shape.x, shape.y);
    }
    if (shape.fill && shape.fill !== 'none') {
      ctx.fillStyle = fillPaint(ctx, shape, morphNodes);
      ctx.fillText(txt, shape.x, shape.y);
    }
    ctx.restore();
    return;
  }
  if (!traceShape(ctx, shape, morphNodes)) return;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  if (tint) {
    ctx.fillStyle = tint;
    ctx.fill();
    return;
  }
  if (faded) { ctx.save(); ctx.globalAlpha *= shape.opacity; }
  if (shape.fill && shape.fill !== 'none') {
    ctx.fillStyle = fillPaint(ctx, shape, morphNodes);
    ctx.fill();
  }
  if (shape.stroke && shape.stroke !== 'none' && (shape.strokeWidth ?? 0) > 0) {
    ctx.strokeStyle = shape.stroke;
    ctx.lineWidth = shape.strokeWidth;
    if (shape.dash === 'dashed') ctx.setLineDash([6, 4]);
    else if (shape.dash === 'dotted') ctx.setLineDash([1.5, 3.5]);
    ctx.stroke();
    if (shape.dash) ctx.setLineDash([]);
  }
  if (faded) ctx.restore();
}

let hitCtx = null;
// Exact hit test against the real outline, so a small shape on top of a big
// one (an eye on a head) is the one that gets picked.
function shapeContains(shape, morphNodes, x, y, slack) {
  if (shape.hidden) return false;
  if (shape.kind === 'text') {
    const bb = shapeBounds(shape);
    return !!bb && x >= bb.x - slack && x <= bb.x + bb.w + slack && y >= bb.y - slack && y <= bb.y + bb.h + slack;
  }
  hitCtx ??= document.createElement('canvas').getContext('2d');
  if (!traceShape(hitCtx, shape, morphNodes)) return false;
  if (shape.kind !== 'path' || shape.closed !== false || (shape.fill && shape.fill !== 'none')) {
    if (hitCtx.isPointInPath(x, y)) return true;
  }
  hitCtx.lineWidth = Math.max(shape.strokeWidth ?? 0, slack * 2);
  return hitCtx.isPointInStroke(x, y);
}

// Screen-constant handles of the selected shape: 8 resize handles + rotation.
export function shapeHandles(world, bb, camScale) {
  const P = (x, y) => applyMat(world, x, y);
  const x0 = bb.x, y0 = bb.y, x1 = bb.x + bb.w, y1 = bb.y + bb.h, cx = bb.x + bb.w / 2, cy = bb.y + bb.h / 2;
  const list = [['nw', P(x0, y0)], ['n', P(cx, y0)], ['ne', P(x1, y0)], ['e', P(x1, cy)],
    ['se', P(x1, y1)], ['s', P(cx, y1)], ['sw', P(x0, y1)], ['w', P(x0, cy)]];
  const top = P(cx, y0), centre = P(cx, cy);
  let dx = top.x - centre.x, dy = top.y - centre.y;
  let len = Math.hypot(dx, dy);
  if (len < 1e-4) {
    const up = P(cx, y0 - 1);
    dx = up.x - top.x; dy = up.y - top.y;
    len = Math.hypot(dx, dy) || 1;
  }
  const off = 20 / camScale;
  const rotate = { x: top.x + (dx / len) * off, y: top.y + (dy / len) * off };
  return { list, top, rotate, centre };
}

export function renderParts(ctx, doc, evaluated, { tint = null, alpha = 1 } = {}) {
  const sorted = [...doc.parts].sort((a, b) => a.z - b.z);
  for (const part of sorted) {
    const st = evaluated.get(part.id);
    if (!st || st.opacity <= 0) continue;
    ctx.save();
    const [a, b, c, d, tx, ty] = st.world;
    ctx.transform(a, b, c, d, tx, ty);
    ctx.globalAlpha *= st.opacity * alpha;
    for (let i = 0; i < part.shapes.length; i++) {
      paintShape(ctx, part.shapes[i], st.morphs?.[i], tint);
    }
    ctx.restore();
  }
}

// Compute artboard-to-canvas screen transform (centered in viewport + zoom + pan).
export function stageCamera(viewW, viewH, docW, docH, zoom = 1, panX = 0, panY = 0) {
  const padX = 28, padTop = 44, padBottom = 20;
  const baseScale = Math.max(0.5, Math.min((viewW - padX * 2) / docW, (viewH - padTop - padBottom) / docH));
  const scale = baseScale * zoom;
  const ox = (viewW - docW * scale) / 2 + panX;
  const oy = padTop + (viewH - padTop - padBottom - docH * scale) / 2 + panY;
  return { scale, ox, oy };
}

export function renderStage(ctx, doc, evaluated, opts = {}) {
  const {
    viewW = 480,
    viewH = 420,
    dpr = 1,
    zoom = 1,
    panX = 0,
    panY = 0,
    selectedPartId = null,
    hoveredPartId = null,
    hoveredShapeIdx = null,
    selectedShapeIdx = 0,
    selectedShapeSet = null,
    selectedNodeIdx = -1,
    tool = 'fk',
    showSkeleton = true,
    showGrid = false,
    onionPrev = null,
    onionNext = null,
    draftPath = null,
    penCursor = null,
    draftShape = null,
    draftStroke = null,
    marquee = null,
    smartGuides = null,
    strokeColor = '#eab64d',
    liveBadge = null,
    dark = true,
  } = opts;

  const cam = stageCamera(viewW, viewH, doc.width, doc.height, zoom, panX, panY);
  const invS = 1 / cam.scale;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, viewW, viewH);

  // Subtle artboard shadow + crisp checkerboard ONLY inside artboard
  const ax = cam.ox, ay = cam.oy, aw = doc.width * cam.scale, ah = doc.height * cam.scale;
  ctx.save();
  ctx.fillStyle = dark ? '#16161d' : '#f7f5f0';
  ctx.shadowColor = dark ? 'rgba(0,0,0,0.55)' : 'rgba(20,24,36,0.16)';
  ctx.shadowBlur = 22;
  ctx.shadowOffsetY = 6;
  ctx.fillRect(ax, ay, aw, ah);
  ctx.restore();

  // Clip checkerboard to artboard
  ctx.save();
  ctx.beginPath();
  ctx.rect(ax, ay, aw, ah);
  ctx.clip();
  const cell = Math.max(8, Math.round(8 * cam.scale));
  const c1 = dark ? '#181820' : '#ffffff';
  const c2 = dark ? '#20202b' : '#ebe7df';
  ctx.fillStyle = c1;
  ctx.fillRect(ax, ay, aw, ah);
  ctx.fillStyle = c2;
  for (let y = 0; y < ah; y += cell) {
    for (let x = ((Math.floor(y / cell) % 2) * cell); x < aw; x += cell * 2) {
      ctx.fillRect(ax + x, ay + y, cell, cell);
    }
  }
  ctx.restore();

  // Transform into document space
  ctx.save();
  ctx.translate(cam.ox, cam.oy);
  ctx.scale(cam.scale, cam.scale);

  // Optional 8px snapping grid + center crosshair
  if (showGrid) {
    ctx.strokeStyle = dark ? 'rgba(234, 182, 77, 0.14)' : 'rgba(30, 58, 95, 0.12)';
    ctx.lineWidth = invS;
    for (let x = 8; x < doc.width; x += 8) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, doc.height); ctx.stroke();
    }
    for (let y = 8; y < doc.height; y += 8) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(doc.width, y); ctx.stroke();
    }
    ctx.strokeStyle = dark ? 'rgba(234, 182, 77, 0.34)' : 'rgba(30, 58, 95, 0.28)';
    ctx.beginPath();
    ctx.moveTo(doc.width / 2, 0); ctx.lineTo(doc.width / 2, doc.height);
    ctx.moveTo(0, doc.height / 2); ctx.lineTo(doc.width, doc.height / 2);
    ctx.stroke();
  }

  // Onion-skinning of previous & next keyframes
  if (onionPrev) renderParts(ctx, doc, onionPrev, { tint: 'rgba(235, 86, 128, 0.28)' });
  if (onionNext) renderParts(ctx, doc, onionNext, { tint: 'rgba(71, 212, 188, 0.24)' });

  // Main vector body parts
  renderParts(ctx, doc, evaluated);

  // Subtle hover outline so the user knows what they'll click before clicking
  if (hoveredPartId && (hoveredPartId !== selectedPartId || (tool === 'shape' && hoveredShapeIdx !== selectedShapeIdx))) {
    const hPart = doc.parts.find(p => p.id === hoveredPartId);
    const hSt = evaluated.get(hoveredPartId);
    if (hPart && hSt) {
      ctx.save();
      const [a, b, c, d, tx, ty] = hSt.world;
      ctx.transform(a, b, c, d, tx, ty);
      ctx.strokeStyle = 'rgba(234, 182, 77, 0.7)';
      ctx.lineWidth = 1.6 * invS;
      ctx.setLineDash([4 * invS, 3 * invS]);
      for (let i = 0; i < hPart.shapes.length; i++) {
        if (tool === 'shape' && hoveredShapeIdx != null && i !== hoveredShapeIdx) continue;
        const bb = shapeBounds(hPart.shapes[i], hSt.morphs?.[i]);
        if (bb) ctx.strokeRect(bb.x - 1, bb.y - 1, bb.w + 2, bb.h + 2);
      }
      ctx.restore();
    }
  }

  // Draft shape preview while drawing rect/ellipse/poly/pen
  if (draftShape) {
    const parentSt = selectedPartId ? evaluated.get(selectedPartId) : null;
    ctx.save();
    if (parentSt) {
      const [a, b, c, d, tx, ty] = parentSt.world;
      ctx.transform(a, b, c, d, tx, ty);
    }
    paintShape(ctx, draftShape, null, null);
    ctx.restore();
  }
  if (draftStroke?.length > 1) {
    const parentSt = selectedPartId ? evaluated.get(selectedPartId) : null;
    ctx.save();
    if (parentSt) ctx.transform(...parentSt.world);
    ctx.beginPath();
    ctx.moveTo(draftStroke[0].x, draftStroke[0].y);
    for (let i = 1; i < draftStroke.length; i++) ctx.lineTo(draftStroke[i].x, draftStroke[i].y);
    ctx.strokeStyle = strokeColor === 'none' ? '#eab64d' : strokeColor;
    ctx.lineWidth = 2;
    ctx.lineJoin = ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }
  if (draftPath?.length) {
    const parentSt = selectedPartId ? evaluated.get(selectedPartId) : null;
    ctx.save();
    if (parentSt) {
      const [a, b, c, d, tx, ty] = parentSt.world;
      ctx.transform(a, b, c, d, tx, ty);
    }
    if (draftPath.length >= 2) {
      tracePath(ctx, draftPath, false);
      ctx.strokeStyle = '#eab64d';
      ctx.lineWidth = 2 * invS;
      ctx.stroke();
    }
    const last = draftPath[draftPath.length - 1];
    // Live rubber-band curve preview to cursor (Illustrator/Figma style)
    if (penCursor) {
      ctx.beginPath();
      ctx.moveTo(last.x, last.y);
      ctx.bezierCurveTo(last.outX, last.outY, penCursor.x, penCursor.y, penCursor.x, penCursor.y);
      ctx.strokeStyle = 'rgba(71, 212, 188, 0.9)';
      ctx.lineWidth = 1.6 * invS;
      ctx.setLineDash([4 * invS, 3 * invS]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    // Live Bezier tangent handles on the last placed anchor
    if (Math.hypot(last.outX - last.x, last.outY - last.y) > 0.2 || Math.hypot(last.inX - last.x, last.inY - last.y) > 0.2) {
      ctx.strokeStyle = '#47d4bc';
      ctx.lineWidth = 1.3 * invS;
      ctx.beginPath();
      ctx.moveTo(last.inX, last.inY); ctx.lineTo(last.x, last.y); ctx.lineTo(last.outX, last.outY);
      ctx.stroke();
      for (const [hx, hy] of [[last.inX, last.inY], [last.outX, last.outY]]) {
        ctx.beginPath(); ctx.arc(hx, hy, 3.2 * invS, 0, Math.PI * 2);
        ctx.fillStyle = '#47d4bc'; ctx.strokeStyle = '#141419'; ctx.lineWidth = 1.1 * invS;
        ctx.fill(); ctx.stroke();
      }
    }
    const snapClose = draftPath.length >= 3 && penCursor && Math.hypot(penCursor.x - draftPath[0].x, penCursor.y - draftPath[0].y) <= 9 * invS;
    if (snapClose) {
      ctx.beginPath();
      ctx.arc(draftPath[0].x, draftPath[0].y, 8 * invS, 0, Math.PI * 2);
      ctx.strokeStyle = '#47d4bc';
      ctx.lineWidth = 2 * invS;
      ctx.stroke();
    }
    for (let i = 0; i < draftPath.length; i++) {
      const pt = draftPath[i];
      ctx.fillStyle = i === 0 ? '#47d4bc' : '#eab64d';
      ctx.strokeStyle = '#141419';
      ctx.lineWidth = 1.4 * invS;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, (i === 0 ? 4.5 : 3.5) * invS, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  // Selected shape(s): outline, 8 resize handles and a rotation handle.
  if (tool === 'shape' && selectedPartId) {
    const part = doc.parts.find(p => p.id === selectedPartId);
    const st = evaluated.get(selectedPartId);
    const selList = selectedShapeSet?.size
      ? [...selectedShapeSet].filter(i => part?.shapes[i] && !part.shapes[i].hidden)
      : (part?.shapes[selectedShapeIdx] && !part.shapes[selectedShapeIdx].hidden ? [selectedShapeIdx] : []);
    const bb = part && st && selList.length ? combinedBounds(part.shapes, selList, st.morphs) : null;
    if (part && st && bb) {
      if (selList.length > 1) {
        ctx.save();
        ctx.transform(...st.world);
        ctx.strokeStyle = 'rgba(92, 175, 248, 0.72)';
        ctx.lineWidth = 1.1 * invS;
        ctx.setLineDash([3 * invS, 2.5 * invS]);
        for (const i of selList) {
          const sb = shapeBounds(part.shapes[i], st.morphs?.[i]);
          if (sb) ctx.strokeRect(sb.x, sb.y, sb.w, sb.h);
        }
        ctx.restore();
      }
      const h = shapeHandles(st.world, bb, cam.scale);
      ctx.strokeStyle = '#eab64d';
      ctx.lineWidth = 1.5 * invS;
      ctx.beginPath();
      for (const i of [0, 2, 4, 6]) ctx.lineTo(h.list[i][1].x, h.list[i][1].y);
      ctx.closePath();
      ctx.moveTo(h.top.x, h.top.y);
      ctx.lineTo(h.rotate.x, h.rotate.y);
      ctx.stroke();
      ctx.fillStyle = '#eab64d';
      ctx.strokeStyle = '#141419';
      ctx.lineWidth = 1.4 * invS;
      h.list.forEach(([, c], i) => {
        const hs = (i % 2 ? 3.2 : 4.5) * invS;
        ctx.fillRect(c.x - hs, c.y - hs, hs * 2, hs * 2);
        ctx.strokeRect(c.x - hs, c.y - hs, hs * 2, hs * 2);
      });
      ctx.beginPath();
      ctx.arc(h.rotate.x, h.rotate.y, 5 * invS, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.stroke();
    }
  }

  // Marquee multi-select box
  if (marquee) {
    const mx = Math.min(marquee.x0, marquee.x1), my = Math.min(marquee.y0, marquee.y1);
    const mw = Math.abs(marquee.x1 - marquee.x0), mh = Math.abs(marquee.y1 - marquee.y0);
    ctx.fillStyle = 'rgba(92, 175, 248, 0.14)';
    ctx.strokeStyle = '#5caff8';
    ctx.lineWidth = 1.4 * invS;
    ctx.setLineDash([4 * invS, 3 * invS]);
    ctx.fillRect(mx, my, mw, mh);
    ctx.strokeRect(mx, my, mw, mh);
    ctx.setLineDash([]);
  }

  // Figma-style magenta Smart Alignment Guides
  if (smartGuides?.length) {
    ctx.strokeStyle = '#ff4d8d';
    ctx.lineWidth = 1.2 * invS;
    ctx.setLineDash([3 * invS, 2 * invS]);
    for (const g of smartGuides) {
      ctx.beginPath();
      if (g.axis === 'x') { ctx.moveTo(g.pos, g.from); ctx.lineTo(g.pos, g.to); }
      else { ctx.moveTo(g.from, g.pos); ctx.lineTo(g.to, g.pos); }
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // Sleek, non-obscuring skeleton overlay (unselected = hairline guides, selected = rich gizmo!)
  if (showSkeleton) {
    const byId = new Map(doc.parts.map(p => [p.id, p]));
    // Pass 1: subtle background lines for unselected bones
    for (const part of doc.parts) {
      if (part.id === selectedPartId) continue;
      const st = evaluated.get(part.id);
      if (!st) continue;
      const hovered = part.id === hoveredPartId;
      if (part.parent && byId.has(part.parent)) {
        const pst = evaluated.get(part.parent);
        ctx.strokeStyle = hovered ? 'rgba(234, 182, 77, 0.7)' : 'rgba(255, 255, 255, 0.24)';
        ctx.lineWidth = (hovered ? 1.4 : 1) * invS;
        ctx.beginPath();
        ctx.moveTo(pst.origin.x, pst.origin.y);
        ctx.lineTo(st.origin.x, st.origin.y);
        ctx.stroke();
      }
      ctx.strokeStyle = hovered ? 'rgba(234, 182, 77, 0.85)' : 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = (hovered ? 2 : 1.2) * invS;
      ctx.beginPath();
      ctx.moveTo(st.origin.x, st.origin.y);
      ctx.lineTo(st.tip.x, st.tip.y);
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(st.origin.x, st.origin.y, (hovered ? 3.8 : 2.5) * invS, 0, Math.PI * 2);
      ctx.fillStyle = hovered ? '#eab64d' : 'rgba(255, 255, 255, 0.75)';
      ctx.strokeStyle = '#141419';
      ctx.lineWidth = 1 * invS;
      ctx.fill();
      ctx.stroke();

      // In IK mode, show subtle teal tip dot on every leaf limb so user sees all grabbable tips!
      if (tool === 'ik') {
        ctx.beginPath();
        ctx.arc(st.tip.x, st.tip.y, (hovered ? 5 : 3.2) * invS, 0, Math.PI * 2);
        ctx.fillStyle = hovered ? '#47d4bc' : 'rgba(71, 212, 188, 0.65)';
        ctx.strokeStyle = '#141419';
        ctx.lineWidth = 1.1 * invS;
        ctx.fill();
        ctx.stroke();
      }
    }

    // Pass 2: rich active gizmo for ONLY the selected part
    const sel = selectedPartId ? doc.parts.find(p => p.id === selectedPartId) : null;
    const st = sel ? evaluated.get(sel.id) : null;
    if (sel && st) {
      const ox = st.origin.x, oy = st.origin.y, tx = st.tip.x, ty = st.tip.y;
      const len = Math.max(4, Math.hypot(tx - ox, ty - oy));
      const accent = tool === 'ik' ? '#47d4bc' : '#eab64d';

      // Subtle dashed rotation orbit circle around pivot in FK mode
      if (tool === 'fk') {
        ctx.beginPath();
        ctx.arc(ox, oy, len, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(234, 182, 77, 0.25)';
        ctx.lineWidth = 1.2 * invS;
        ctx.setLineDash([4 * invS, 4 * invS]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Sleek tapered bone spear
      const dx = tx - ox, dy = ty - oy;
      const nx = -dy / len, ny = dx / len;
      const w = Math.min(3.5, len * 0.16);
      ctx.beginPath();
      ctx.moveTo(ox, oy);
      ctx.lineTo(ox + dx * 0.22 + nx * w, oy + dy * 0.22 + ny * w);
      ctx.lineTo(tx, ty);
      ctx.lineTo(ox + dx * 0.22 - nx * w, oy + dy * 0.22 - ny * w);
      ctx.closePath();
      ctx.fillStyle = tool === 'ik' ? 'rgba(71, 212, 188, 0.28)' : 'rgba(234, 182, 77, 0.28)';
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.6 * invS;
      ctx.fill();
      ctx.stroke();

      // Pivot joint dot
      ctx.beginPath();
      ctx.arc(ox, oy, 4.6 * invS, 0, Math.PI * 2);
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = '#141419';
      ctx.lineWidth = 1.8 * invS;
      ctx.fill();
      ctx.stroke();

      // Grab handle at bone tip (Rotate in FK, Pull in IK)
      ctx.beginPath();
      ctx.arc(tx, ty, 6 * invS, 0, Math.PI * 2);
      ctx.fillStyle = accent;
      ctx.strokeStyle = '#141419';
      ctx.lineWidth = 1.8 * invS;
      ctx.fill();
      ctx.stroke();
      // The joint itself, when the pivot tool is active
      if (tool === 'pivot') {
        const a = 11 * invS;
        ctx.strokeStyle = '#141419';
        ctx.lineWidth = 3.4 * invS;
        for (const pass of [0, 1]) {
          ctx.beginPath();
          ctx.arc(ox, oy, 7 * invS, 0, Math.PI * 2);
          ctx.moveTo(ox - a, oy); ctx.lineTo(ox + a, oy);
          ctx.moveTo(ox, oy - a); ctx.lineTo(ox, oy + a);
          ctx.stroke();
          if (!pass) { ctx.strokeStyle = '#47d4bc'; ctx.lineWidth = 1.8 * invS; }
        }
      }
    }
  }

  // Bezier node & tangent handle editing overlay
  if ((tool === 'nodes' || tool === 'morph') && selectedPartId) {
    const part = doc.parts.find(p => p.id === selectedPartId);
    const st = evaluated.get(selectedPartId);
    const shape = part?.shapes[selectedShapeIdx];
    if (part && st && shape?.kind === 'path') {
      const nodes = st.morphs?.[selectedShapeIdx] ?? shape.nodes;
      ctx.save();
      ctx.transform(...st.world);
      tracePath(ctx, nodes, shape.closed !== false);
      ctx.restore();
      ctx.strokeStyle = '#47d4bc';
      ctx.lineWidth = 1.2 * invS;
      ctx.stroke();
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        const a = applyMat(st.world, n.x, n.y);
        const hIn = applyMat(st.world, n.inX, n.inY);
        const hOut = applyMat(st.world, n.outX, n.outY);
        const focused = i === selectedNodeIdx;
        ctx.strokeStyle = focused ? '#eab64d' : 'rgba(71, 212, 188, 0.85)';
        ctx.lineWidth = 1.4 * invS;
        ctx.beginPath();
        ctx.moveTo(hIn.x, hIn.y); ctx.lineTo(a.x, a.y); ctx.lineTo(hOut.x, hOut.y);
        ctx.stroke();
        for (const h of [hIn, hOut]) {
          ctx.beginPath();
          ctx.arc(h.x, h.y, 3.6 * invS, 0, Math.PI * 2);
          ctx.fillStyle = '#47d4bc';
          ctx.strokeStyle = '#141419';
          ctx.lineWidth = 1.2 * invS;
          ctx.fill(); ctx.stroke();
        }
        const hs = 4.2 * invS;
        ctx.fillStyle = focused ? '#eab64d' : '#ffffff';
        ctx.strokeStyle = '#141419';
        ctx.lineWidth = 1.5 * invS;
        ctx.fillRect(a.x - hs, a.y - hs, hs * 2, hs * 2);
        ctx.strokeRect(a.x - hs, a.y - hs, hs * 2, hs * 2);
      }
    }
  }

  ctx.restore();

  // Crisp artboard hairline border
  ctx.strokeStyle = dark ? 'rgba(234, 182, 77, 0.32)' : 'rgba(28, 36, 48, 0.25)';
  ctx.lineWidth = 1;
  ctx.strokeRect(ax + 0.5, ay + 0.5, aw - 1, ah - 1);

  // Floating live readout badge (e.g. "+24°" or "X:12 Y:-4") during active drag!
  if (liveBadge) {
    const bx = cam.ox + liveBadge.x * cam.scale + 12;
    const by = cam.oy + liveBadge.y * cam.scale - 22;
    ctx.font = '600 11px ui-monospace, SFMono-Regular, Menlo, monospace';
    const tw = ctx.measureText(liveBadge.text).width;
    const px = Math.max(8, Math.min(viewW - tw - 18, bx));
    const py = Math.max(8, Math.min(viewH - 26, by));
    ctx.fillStyle = 'rgba(16, 16, 22, 0.92)';
    ctx.strokeStyle = '#eab64d';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(px, py, tw + 12, 20, 5);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffd978';
    ctx.fillText(liveBadge.text, px + 6, py + 14);
  }

  ctx.restore();
  return cam;
}

// Hit-test, most specific first: handles of the selection, nodes, joints, then
// the exact outline of every shape from the top one down.
export function hitVector(doc, evaluated, wx, wy, { selectedPartId, selectedShapeIdx, selectedShapeSet = null, tool, camScale = 2 }) {
  const r = 9 / Math.max(0.2, camScale);
  const near = (pt, k = 1) => Math.hypot(wx - pt.x, wy - pt.y) <= r * k;
  const sel = selectedPartId ? doc.parts.find(p => p.id === selectedPartId) : null;
  const selSt = sel ? evaluated.get(sel.id) : null;

  if (tool === 'shape' && selSt) {
    const selList = selectedShapeSet?.size
      ? [...selectedShapeSet].filter(i => sel.shapes[i] && !sel.shapes[i].hidden && !sel.shapes[i].locked)
      : (sel.shapes[selectedShapeIdx] && !sel.shapes[selectedShapeIdx].hidden && !sel.shapes[selectedShapeIdx].locked ? [selectedShapeIdx] : []);
    const bb = selList.length ? combinedBounds(sel.shapes, selList, selSt.morphs) : null;
    if (bb) {
      const h = shapeHandles(selSt.world, bb, camScale);
      if (near(h.rotate)) return { kind: 'shape-rotate', partId: sel.id, shapeIdx: selectedShapeIdx };
      for (const [corner, pt] of h.list) {
        if (near(pt)) return { kind: 'shape-resize', partId: sel.id, shapeIdx: selectedShapeIdx, corner };
      }
    }
  }

  if ((tool === 'nodes' || tool === 'morph') && selSt) {
    const shape = sel.shapes[selectedShapeIdx];
    if (shape?.kind === 'path') {
      const nodes = selSt.morphs?.[selectedShapeIdx] ?? shape.nodes;
      const hit = (nodeIdx, handle) => ({ kind: 'node', partId: sel.id, shapeIdx: selectedShapeIdx, nodeIdx, handle });
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (near(applyMat(selSt.world, n.x, n.y))) return hit(i, 'anchor');
      }
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (near(applyMat(selSt.world, n.inX, n.inY), 0.85)) return hit(i, 'in');
        if (near(applyMat(selSt.world, n.outX, n.outY), 0.85)) return hit(i, 'out');
      }
    }
  }

  if (tool === 'pivot' && selSt && near(selSt.origin, 1.5)) return { kind: 'pivot', partId: sel.id };
  if (selSt && (tool === 'fk' || tool === 'ik') && near(selSt.tip, 1.15)) {
    return { kind: tool === 'ik' ? 'ik' : 'rotate', partId: sel.id };
  }

  const sorted = [...doc.parts].sort((a, b) => b.z - a.z);
  if (tool === 'ik') {
    for (const part of sorted) {
      const st = evaluated.get(part.id);
      if (st && near(st.tip, 1.2)) return { kind: 'ik', partId: part.id };
    }
  }
  if (tool === 'fk') {
    for (const part of sorted) {
      const st = evaluated.get(part.id);
      if (st && near(st.origin)) return { kind: 'move', partId: part.id };
    }
  }

  const kind = tool === 'shape' ? 'shape-move' : tool === 'ik' ? 'ik' : tool === 'fk' ? 'move' : tool === 'fill' ? 'fill' : tool === 'pick' ? 'pick' : 'select';
  const ignoreLock = tool === 'pick' || tool === 'fk' || tool === 'ik';
  for (const part of sorted) {
    const st = evaluated.get(part.id);
    if (!st) continue;
    const lp = applyMat(invertMat(st.world), wx, wy);
    for (let i = part.shapes.length - 1; i >= 0; i--) {
      const sh = part.shapes[i];
      if (sh.hidden || (!ignoreLock && sh.locked)) continue;
      if (shapeContains(sh, st.morphs?.[i], lp.x, lp.y, r * 0.6)) return { kind, partId: part.id, shapeIdx: i };
    }
  }
  return null;
}

// Find closest Bezier curve segment for double-click node insertion.
export function hitBezierSegment(doc, evaluated, wx, wy, partId, shapeIdx) {
  const part = doc.parts.find(p => p.id === partId);
  const st = evaluated.get(partId);
  const shape = part?.shapes[shapeIdx];
  if (!part || !st || shape?.kind !== 'path') return -1;
  const nodes = st.morphs?.[shapeIdx] ?? shape.nodes;
  const count = shape.closed !== false ? nodes.length : nodes.length - 1;
  let best = -1, bestDist = 9;
  for (let i = 0; i < count; i++) {
    const a = nodes[i], b = nodes[(i + 1) % nodes.length];
    for (let k = 1; k < 10; k++) {
      const t = k / 10, mt = 1 - t;
      const lx = mt ** 3 * a.x + 3 * mt ** 2 * t * a.outX + 3 * mt * t ** 2 * b.inX + t ** 3 * b.x;
      const ly = mt ** 3 * a.y + 3 * mt ** 2 * t * a.outY + 3 * mt * t ** 2 * b.inY + t ** 3 * b.y;
      const wp = applyMat(st.world, lx, ly);
      const d = Math.hypot(wx - wp.x, wy - wp.y);
      if (d < bestDist) { bestDist = d; best = i; }
    }
  }
  return best;
}

// Rasterize the animated vector document into evenly spaced PNG files + PixelDocument arts.
export async function bakeVectorFrames(doc, { size = 64, frames = 8, layerName = 'Vector' } = {}) {
  const count = Math.max(1, Math.min(32, Math.round(frames)));
  const px = Math.max(16, Math.min(256, Math.round(size)));
  const dur = Math.max(0.1, doc.duration || 1);
  const ms = Math.max(30, Math.min(5000, Math.round((dur * 1000) / count)));
  const off = document.createElement('canvas');
  off.width = px;
  off.height = px;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  const out = [];
  for (let i = 0; i < count; i++) {
    const t = count === 1 ? 0 : (doc.loop ? (i / count) * dur : (i / (count - 1)) * dur);
    const evald = evaluateAt(doc, t);
    ctx.clearRect(0, 0, px, px);
    ctx.save();
    ctx.scale(px / doc.width, px / doc.height);
    renderParts(ctx, doc, evald);
    ctx.restore();
    const img = ctx.getImageData(0, 0, px, px);
    const words = rgbaWords(img.data);
    const art = newArt(px, px, words, layerName);
    const blob = await exportPng(art);
    out.push({ art, blob, ms, time: t });
  }
  return out;
}

export function renderSinglePng(doc, poses, size = 64, layerName = 'Vector') {
  const px = Math.max(16, Math.min(256, Math.round(size)));
  const off = document.createElement('canvas');
  off.width = px;
  off.height = px;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  ctx.save();
  ctx.scale(px / doc.width, px / doc.height);
  renderParts(ctx, doc, evaluatePoses(doc, poses));
  ctx.restore();
  const words = rgbaWords(ctx.getImageData(0, 0, px, px).data);
  return exportPng(newArt(px, px, words, layerName));
}
