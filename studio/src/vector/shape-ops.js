// Pure geometry operations on vector shapes and body parts. Everything here
// keeps keyframe morphs (which are addressed by shape index) in step with the
// base shapes, so editing a drawing never silently breaks its animation.
import { MAX_NODES, MAX_PARTS, MAX_SHAPES, node, shapeBounds, subdivideBezierSegment } from './model.js';
import { applyMat, basePose, evaluatePoses, invertMat, localMatrix, matMul } from './engine.js';

const KAPPA = 0.5522847498;
const r1 = n => Math.round(n * 10) / 10;

export const matTranslate = (dx, dy) => [1, 0, 0, 1, dx, dy];
export const matScaleAbout = (sx, sy, cx, cy) => [sx, 0, 0, sy, cx - cx * sx, cy - cy * sy];
export function matRotateAbout(deg, cx, cy) {
  const rad = deg * Math.PI / 180, cos = Math.cos(rad), sin = Math.sin(rad);
  return [cos, sin, -sin, cos, cx - cos * cx + sin * cy, cy - sin * cx - cos * cy];
}
// Maps the box `from` onto the box `to` (corner and edge resize handles).
export function matBounds(from, to) {
  const sx = to.w / Math.max(0.001, from.w), sy = to.h / Math.max(0.001, from.h);
  return [sx, 0, 0, sy, to.x - from.x * sx, to.y - from.y * sy];
}

const partOf = (doc, id) => doc.parts.find(p => p.id === id) ?? null;
const styleOf = s => {
  const style = { fill: s.fill, stroke: s.stroke, strokeWidth: s.strokeWidth };
  if (s.gradient && s.fill2) { style.gradient = s.gradient; style.fill2 = s.fill2; }
  if (s.opacity != null && s.opacity < 1) style.opacity = s.opacity;
  if (s.dash) style.dash = s.dash;
  if (s.hidden) style.hidden = true;
  if (s.locked) style.locked = true;
  return style;
};

// Any primitive becomes an editable cubic Bezier outline with the same look.
export function shapeToPath(s) {
  if (s.kind === 'path') return s;
  let nodes;
  if (s.kind === 'ellipse') {
    const { x, y, rx, ry } = s, kx = rx * KAPPA, ky = ry * KAPPA;
    nodes = [
      node(x, y - ry, x - kx, y - ry, x + kx, y - ry),
      node(x + rx, y, x + rx, y - ky, x + rx, y + ky),
      node(x, y + ry, x + kx, y + ry, x - kx, y + ry),
      node(x - rx, y, x - rx, y + ky, x - rx, y - ky),
    ];
  } else if (s.kind === 'rect') {
    const { x, y, w, h } = s, r = Math.min(s.rx || 0, w / 2, h / 2), k = r * KAPPA;
    nodes = r < 0.5
      ? [node(x, y), node(x + w, y), node(x + w, y + h), node(x, y + h)]
      : [
        node(x + r, y, x + r - k, y, x + r, y),
        node(x + w - r, y, x + w - r, y, x + w - r + k, y),
        node(x + w, y + r, x + w, y + r - k, x + w, y + r),
        node(x + w, y + h - r, x + w, y + h - r, x + w, y + h - r + k),
        node(x + w - r, y + h, x + w - r + k, y + h, x + w - r, y + h),
        node(x + r, y + h, x + r, y + h, x + r - k, y + h),
        node(x, y + h - r, x, y + h - r + k, x, y + h - r),
        node(x, y + r, x, y + r, x, y + r - k),
      ];
  } else {
    nodes = s.points.slice(0, MAX_NODES).map(p => node(p.x, p.y));
  }
  return { kind: 'path', nodes, closed: true, ...styleOf(s) };
}

export function mapNodes(nodes, m) {
  return nodes.map(n => {
    const p = applyMat(m, n.x, n.y), i = applyMat(m, n.inX, n.inY), o = applyMat(m, n.outX, n.outY);
    return { x: p.x, y: p.y, inX: i.x, inY: i.y, outX: o.x, outY: o.y };
  });
}

// Rectangles and ellipses stay primitives under move/resize; a rotation or
// skew turns them into a path, because that is the only exact representation.
export function affineShape(s, m) {
  const axis = Math.abs(m[1]) < 1e-9 && Math.abs(m[2]) < 1e-9;
  if (s.kind === 'rect' && axis) {
    const a = applyMat(m, s.x, s.y), b = applyMat(m, s.x + s.w, s.y + s.h);
    return { ...s, x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
      w: Math.max(1, Math.abs(b.x - a.x)), h: Math.max(1, Math.abs(b.y - a.y)) };
  }
  if (s.kind === 'ellipse' && axis) {
    const c = applyMat(m, s.x, s.y);
    return { ...s, x: c.x, y: c.y, rx: Math.max(1, s.rx * Math.abs(m[0])), ry: Math.max(1, s.ry * Math.abs(m[3])) };
  }
  if (s.kind === 'text') {
    const p = applyMat(m, s.x, s.y);
    const sy = Math.hypot(m[2], m[3]) || 1;
    return { ...s, x: r1(p.x), y: r1(p.y), fontSize: Math.max(6, Math.min(128, r1((s.fontSize || 16) * sy))) };
  }
  if (s.kind === 'poly') return { ...s, points: s.points.map(p => applyMat(m, p.x, p.y)) };
  const path = shapeToPath(s);
  return { ...path, nodes: mapNodes(path.nodes, m) };
}

function eachMorph(doc, partId, idx, fn) {
  for (const kf of doc.keyframes) {
    const morphs = kf.poses?.[partId]?.morphs;
    if (morphs?.[idx]) morphs[idx] = fn(morphs[idx]);
  }
}
function remapMorphs(doc, partId, map) {
  for (const kf of doc.keyframes) {
    const pose = kf.poses?.[partId];
    if (!pose?.morphs) continue;
    const next = {};
    for (const [k, nodes] of Object.entries(pose.morphs)) {
      const to = map(Number(k));
      if (to >= 0) next[to] = nodes;
    }
    if (Object.keys(next).length) pose.morphs = next;
    else delete pose.morphs;
  }
}

// A drag transforms from one snapshot, so rounding never accumulates.
export function snapshotShape(doc, partId, idx) {
  const part = partOf(doc, partId);
  return {
    shape: structuredClone(part.shapes[idx]),
    morphs: doc.keyframes.map(kf => structuredClone(kf.poses?.[partId]?.morphs?.[idx] ?? null)),
  };
}
export function applyShapeAffine(doc, partId, idx, snap, m) {
  const part = partOf(doc, partId);
  part.shapes[idx] = affineShape(structuredClone(snap.shape), m);
  doc.keyframes.forEach((kf, i) => {
    if (snap.morphs[i]) kf.poses[partId].morphs[idx] = mapNodes(snap.morphs[i], m);
  });
}
export function transformShape(doc, partId, idx, m) {
  applyShapeAffine(doc, partId, idx, snapshotShape(doc, partId, idx), m);
}

export function insertShape(doc, partId, idx, shape) {
  const part = partOf(doc, partId);
  if (!part || part.shapes.length >= MAX_SHAPES) return false;
  const at = Math.max(0, Math.min(part.shapes.length, idx));
  part.shapes.splice(at, 0, shape);
  remapMorphs(doc, partId, i => (i >= at ? i + 1 : i));
  return true;
}
export function removeShape(doc, partId, idx) {
  const part = partOf(doc, partId);
  if (!part?.shapes[idx]) return false;
  part.shapes.splice(idx, 1);
  remapMorphs(doc, partId, i => (i === idx ? -1 : i > idx ? i - 1 : i));
  return true;
}
export function reorderShape(doc, partId, idx, dir) {
  const part = partOf(doc, partId), to = idx + dir;
  if (!part?.shapes[idx] || !part.shapes[to]) return false;
  [part.shapes[idx], part.shapes[to]] = [part.shapes[to], part.shapes[idx]];
  remapMorphs(doc, partId, i => (i === idx ? to : i === to ? idx : i));
  return true;
}
// The node tool works on every shape: primitives are converted on first use.
export function ensurePath(doc, partId, idx) {
  const part = partOf(doc, partId), s = part?.shapes[idx];
  if (!s || s.kind === 'path' || s.kind === 'text') return false;
  part.shapes[idx] = shapeToPath(s);
  return true;
}

export function simplifyPathShape(doc, partId, idx, tolerance = 1.6) {
  const shape = partOf(doc, partId)?.shapes[idx];
  if (shape?.kind !== 'path' || shape.nodes.length <= 3) return false;
  const pts = shape.nodes.map(n => ({ x: n.x, y: n.y }));
  const kept = simplifyPoints(pts, tolerance);
  if (kept.length < 2 || kept.length >= shape.nodes.length) return false;
  const closed = shape.closed !== false, last = kept.length - 1;
  shape.nodes = kept.map((p, i) => {
    const prev = kept[i > 0 ? i - 1 : closed ? last : i], next = kept[i < last ? i + 1 : closed ? 0 : i];
    const tx = (next.x - prev.x) / 6, ty = (next.y - prev.y) / 6;
    return node(r1(p.x), r1(p.y), r1(p.x - tx), r1(p.y - ty), r1(p.x + tx), r1(p.y + ty));
  });
  for (const kf of doc.keyframes) {
    const morphs = kf.poses?.[partId]?.morphs;
    if (morphs?.[idx]) delete morphs[idx];
  }
  return true;
}

export function togglePathClosed(doc, partId, idx) {
  const shape = partOf(doc, partId)?.shapes[idx];
  if (shape?.kind !== 'path') return false;
  shape.closed = shape.closed === false;
  return true;
}

export function combinedBounds(shapes, indices, morphs) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const idx of indices) {
    const bb = shapeBounds(shapes[idx], morphs?.[idx]);
    if (!bb) continue;
    x0 = Math.min(x0, bb.x); y0 = Math.min(y0, bb.y);
    x1 = Math.max(x1, bb.x + bb.w); y1 = Math.max(y1, bb.y + bb.h);
  }
  return Number.isFinite(x0) ? { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) } : null;
}

export function alignShapes(doc, partId, indices, mode, artboardLocal) {
  const part = partOf(doc, partId);
  if (!part || !indices?.length) return false;
  const ref = indices.length > 1 ? combinedBounds(part.shapes, indices) : artboardLocal;
  if (!ref) return false;
  let changed = false;
  for (const idx of indices) {
    const s = part.shapes[idx];
    const bb = shapeBounds(s);
    if (!bb) continue;
    let dx = 0, dy = 0;
    if (mode === 'left') dx = ref.x - bb.x;
    else if (mode === 'centerH') dx = (ref.x + ref.w / 2) - (bb.x + bb.w / 2);
    else if (mode === 'right') dx = (ref.x + ref.w) - (bb.x + bb.w);
    else if (mode === 'top') dy = ref.y - bb.y;
    else if (mode === 'centerV') dy = (ref.y + ref.h / 2) - (bb.y + bb.h / 2);
    else if (mode === 'bottom') dy = (ref.y + ref.h) - (bb.y + bb.h);
    if (Math.abs(dx) > 0.05 || Math.abs(dy) > 0.05) {
      transformShape(doc, partId, idx, matTranslate(r1(dx), r1(dy)));
      changed = true;
    }
  }
  return changed;
}

function worldBoxOfShape(world, shape, morphNodes) {
  const bb = shapeBounds(shape, morphNodes);
  if (!bb) return null;
  const pts = [
    applyMat(world, bb.x, bb.y), applyMat(world, bb.x + bb.w, bb.y),
    applyMat(world, bb.x + bb.w, bb.y + bb.h), applyMat(world, bb.x, bb.y + bb.h),
  ];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// Figma-style smart alignment guides against artboard and sibling shapes.
export function computeSmartGuides(doc, evaluated, partId, selectedSet, movingBox, threshold = 3.2) {
  const xTargets = [
    { pos: 0, from: 0, to: doc.height },
    { pos: doc.width / 2, from: 0, to: doc.height },
    { pos: doc.width, from: 0, to: doc.height },
  ];
  const yTargets = [
    { pos: 0, from: 0, to: doc.width },
    { pos: doc.height / 2, from: 0, to: doc.width },
    { pos: doc.height, from: 0, to: doc.width },
  ];
  for (const p of doc.parts) {
    const st = evaluated.get(p.id);
    if (!st) continue;
    for (let i = 0; i < p.shapes.length; i++) {
      if (p.shapes[i].hidden) continue;
      if (p.id === partId && selectedSet.has(i)) continue;
      const wb = worldBoxOfShape(st.world, p.shapes[i], st.morphs?.[i]);
      if (!wb) continue;
      xTargets.push({ pos: wb.x, from: wb.y, to: wb.y + wb.h }, { pos: wb.x + wb.w / 2, from: wb.y, to: wb.y + wb.h }, { pos: wb.x + wb.w, from: wb.y, to: wb.y + wb.h });
      yTargets.push({ pos: wb.y, from: wb.x, to: wb.x + wb.w }, { pos: wb.y + wb.h / 2, from: wb.x, to: wb.x + wb.w }, { pos: wb.y + wb.h, from: wb.x, to: wb.x + wb.w });
    }
  }
  const mXs = [movingBox.x, movingBox.x + movingBox.w / 2, movingBox.x + movingBox.w];
  const mYs = [movingBox.y, movingBox.y + movingBox.h / 2, movingBox.y + movingBox.h];
  let bestDx = 0, bestXDist = threshold, bestXGuide = null;
  for (const mx of mXs) {
    for (const t of xTargets) {
      const dist = Math.abs(t.pos - mx);
      if (dist < bestXDist) {
        bestXDist = dist; bestDx = t.pos - mx;
        bestXGuide = { axis: 'x', pos: t.pos, from: Math.min(t.from, movingBox.y), to: Math.max(t.to, movingBox.y + movingBox.h) };
      }
    }
  }
  let bestDy = 0, bestYDist = threshold, bestYGuide = null;
  for (const my of mYs) {
    for (const t of yTargets) {
      const dist = Math.abs(t.pos - my);
      if (dist < bestYDist) {
        bestYDist = dist; bestDy = t.pos - my;
        bestYGuide = { axis: 'y', pos: t.pos, from: Math.min(t.from, movingBox.x), to: Math.max(t.to, movingBox.x + movingBox.w) };
      }
    }
  }
  const guides = [];
  if (bestXGuide) guides.push(bestXGuide);
  if (bestYGuide) guides.push(bestYGuide);
  return { dx: bestDx, dy: bestDy, guides };
}

export function insertNode(doc, partId, idx, seg) {
  const shape = partOf(doc, partId)?.shapes[idx];
  if (shape?.kind !== 'path') return false;
  const next = subdivideBezierSegment(shape.nodes, seg);
  if (!next) return false;
  shape.nodes = next;
  eachMorph(doc, partId, idx, nodes => subdivideBezierSegment(nodes, seg) ?? nodes);
  return true;
}
export function removeNode(doc, partId, idx, nodeIdx) {
  const shape = partOf(doc, partId)?.shapes[idx];
  if (shape?.kind !== 'path' || shape.nodes.length <= 2 || !shape.nodes[nodeIdx]) return false;
  const count = shape.nodes.length;
  const drop = nodes => nodes.filter((_, i) => i !== nodeIdx);
  shape.nodes = drop(shape.nodes);
  eachMorph(doc, partId, idx, nodes => (nodes.length === count ? drop(nodes) : nodes));
  return true;
}
// Sharp corner <-> smooth curve, the two node kinds a beginner needs.
export function toggleNodeSmooth(nodes, i, closed = true) {
  const n = nodes[i];
  if (!n) return false;
  const sharp = Math.hypot(n.inX - n.x, n.inY - n.y) < 0.01 && Math.hypot(n.outX - n.x, n.outY - n.y) < 0.01;
  if (!sharp) {
    n.inX = n.outX = n.x; n.inY = n.outY = n.y;
    return true;
  }
  const last = nodes.length - 1;
  const prev = nodes[i > 0 ? i - 1 : closed ? last : i], next = nodes[i < last ? i + 1 : closed ? 0 : i];
  const tx = (next.x - prev.x) / 6, ty = (next.y - prev.y) / 6;
  n.inX = n.x - tx; n.inY = n.y - ty; n.outX = n.x + tx; n.outY = n.y + ty;
  return true;
}

// Ramer-Douglas-Peucker: keeps the corners of a hand-drawn stroke.
export function simplifyPoints(points, tolerance) {
  if (points.length < 3) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = keep[points.length - 1] = 1;
  const stack = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const ax = points[a].x, ay = points[a].y, dx = points[b].x - ax, dy = points[b].y - ay;
    const len = Math.hypot(dx, dy);
    let far = -1, most = tolerance;
    for (let i = a + 1; i < b; i++) {
      const px = points[i].x - ax, py = points[i].y - ay;
      const d = len > 1e-9 ? Math.abs(px * dy - py * dx) / len : Math.hypot(px, py);
      if (d > most) { most = d; far = i; }
    }
    if (far > 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return points.filter((_, i) => keep[i]);
}
// A freehand stroke becomes a smooth Bezier path with few, editable nodes.
export function fitFreehand(points, { tolerance = 1.2, closeWithin = 6 } = {}) {
  if (!Array.isArray(points) || points.length < 2) return null;
  const first = points[0], end = points[points.length - 1];
  const span = points.reduce((m, p) => Math.max(m, Math.hypot(p.x - first.x, p.y - first.y)), 0);
  if (span < 1.5) return null;
  const closed = points.length > 8 && span > closeWithin * 2 && Math.hypot(end.x - first.x, end.y - first.y) <= closeWithin;
  let pts = simplifyPoints(points, tolerance);
  for (let tol = tolerance * 1.6; pts.length > MAX_NODES; tol *= 1.6) pts = simplifyPoints(points, tol);
  if (closed && pts.length > 3) pts.pop();
  const last = pts.length - 1;
  const nodes = pts.map((p, i) => {
    const prev = pts[i > 0 ? i - 1 : closed ? last : i], next = pts[i < last ? i + 1 : closed ? 0 : i];
    const tx = (next.x - prev.x) / 6, ty = (next.y - prev.y) / 6;
    return node(r1(p.x), r1(p.y), r1(p.x - tx), r1(p.y - ty), r1(p.x + tx), r1(p.y + ty));
  });
  return { nodes, closed };
}

export function freeId(doc, stem = 'part') {
  const used = new Set(doc.parts.map(p => p.id));
  for (let i = doc.parts.length + 1; ; i++) if (!used.has(stem + '_' + i)) return stem + '_' + i;
}
export const restPoses = doc => Object.fromEntries(doc.parts.map(p => [p.id, basePose(p)]));
export const restState = doc => evaluatePoses(doc, restPoses(doc));

// Moves the joint (pivot) of a part without moving anything on screen, in
// every keyframe: the drawing and the children shift the opposite way.
export function movePivot(doc, partId, dx, dy) {
  const part = partOf(doc, partId);
  if (!part || (!dx && !dy)) return false;
  const shift = pose => {
    const p = applyMat(localMatrix({ ...pose, x: 0, y: 0 }), dx, dy);
    pose.x = r1(pose.x + p.x); pose.y = r1(pose.y + p.y);
  };
  const back = matTranslate(-dx, -dy);
  shift(part);
  part.shapes = part.shapes.map(s => affineShape(s, back));
  for (const kf of doc.keyframes) {
    const pose = kf.poses?.[partId];
    if (!pose) continue;
    shift(pose);
    for (const k of Object.keys(pose.morphs ?? {})) pose.morphs[k] = mapNodes(pose.morphs[k], back);
  }
  for (const child of doc.parts) {
    if (child.parent !== partId) continue;
    child.x = r1(child.x - dx); child.y = r1(child.y - dy);
    for (const kf of doc.keyframes) {
      const pose = kf.poses?.[child.id];
      if (pose) { pose.x = r1(pose.x - dx); pose.y = r1(pose.y - dy); }
    }
  }
  return true;
}

// "Cut out" a drawn shape as its own body part: the usual way to rig a
// character that was first drawn in one piece.
export function shapeToNewPart(doc, partId, idx, name) {
  const part = partOf(doc, partId), s = part?.shapes[idx];
  if (!s || doc.parts.length >= MAX_PARTS) return null;
  const bb = shapeBounds(s);
  const px = r1(bb.x + bb.w / 2), py = r1(bb.y + Math.min(bb.h, bb.w) / 2);
  const back = matTranslate(-px, -py);
  const child = {
    id: freeId(doc), name: String(name || part.name).slice(0, 32), parent: partId,
    x: px, y: py, angle: 0, scaleX: 1, scaleY: 1, opacity: 1,
    z: Math.min(100, part.z + 1), boneLen: Math.max(6, Math.min(256, r1(bb.y + bb.h - py))),
    shapes: [affineShape(structuredClone(s), back)],
  };
  for (const kf of doc.keyframes) {
    const pose = basePose(child), morph = kf.poses?.[partId]?.morphs?.[idx];
    if (morph) pose.morphs = { 0: mapNodes(morph, back) };
    (kf.poses ??= {})[child.id] = pose;
  }
  removeShape(doc, partId, idx);
  doc.parts.push(child);
  return child;
}

// Moves a shape into another part, keeping it where it is on the artboard (and preserving morphs).
export function moveShapeToPart(doc, fromId, idx, toId) {
  const from = partOf(doc, fromId), to = partOf(doc, toId), s = from?.shapes[idx];
  if (!s || !to || from === to || to.shapes.length >= MAX_SHAPES) return false;
  const rest = restState(doc);
  const m = matMul(invertMat(rest.get(toId).world), rest.get(fromId).world);
  const morphs = doc.keyframes.map(kf => kf.poses?.[fromId]?.morphs?.[idx] ?? null);
  removeShape(doc, fromId, idx);
  const toIdx = to.shapes.length;
  to.shapes.push(affineShape(structuredClone(s), m));
  doc.keyframes.forEach((kf, i) => {
    if (!morphs[i]) return;
    const pose = kf.poses?.[toId];
    if (pose) { pose.morphs ??= {}; pose.morphs[toIdx] = mapNodes(morphs[i], m); }
  });
  return true;
}

// Changing the parent keeps the part where it is in the rest pose.
export function reparentPart(doc, partId, parentId) {
  const part = partOf(doc, partId), parent = parentId ? partOf(doc, parentId) : null;
  if (!part || (parentId && !parent) || (part.parent ?? null) === (parentId || null)) return false;
  for (let cur = parent; cur; cur = cur.parent ? partOf(doc, cur.parent) : null) if (cur === part) return false;
  const rest = restState(doc);
  const world = rest.get(partId).world;
  const local = parent ? matMul(invertMat(rest.get(parentId).world), world) : world;
  const angle = r1(Math.atan2(local[1], local[0]) * 180 / Math.PI);
  const dx = r1(local[4]) - part.x, dy = r1(local[5]) - part.y, da = angle - (part.angle ?? 0);
  const move = pose => { pose.x = r1(pose.x + dx); pose.y = r1(pose.y + dy); pose.angle = r1((pose.angle ?? 0) + da); };
  move(part);
  for (const kf of doc.keyframes) if (kf.poses?.[partId]) move(kf.poses[partId]);
  part.parent = parentId || null;
  return true;
}
