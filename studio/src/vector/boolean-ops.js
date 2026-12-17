// Zero-dependency 2D boolean operations (Union, Subtract, Intersect) for vector
// shapes via exact planar segment subdivision and winding-number face selection.
import { MAX_NODES, node, shapeBounds } from './model.js';

const EPS = 1e-6;
const r1 = n => Math.round(n * 10) / 10;

function sampleCubic(a, b, steps) {
  const out = [];
  for (let i = 0; i < steps; i++) {
    const t = i / steps, mt = 1 - t;
    out.push({
      x: mt ** 3 * a.x + 3 * mt ** 2 * t * a.outX + 3 * mt * t ** 2 * b.inX + t ** 3 * b.x,
      y: mt ** 3 * a.y + 3 * mt ** 2 * t * a.outY + 3 * mt * t ** 2 * b.inY + t ** 3 * b.y,
    });
  }
  return out;
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i], q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function cleanPoly(raw) {
  const out = [];
  for (const p of raw) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-4) out.push({ x: p.x, y: p.y });
  }
  while (out.length > 2 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) <= 1e-4) out.pop();
  if (out.length < 3) return null;
  if (signedArea(out) < 0) out.reverse();
  return out;
}

export function flattenShape(shape, morphNodes) {
  if (!shape) return null;
  if (shape.kind === 'rect') {
    const { x, y, w, h } = shape, r = Math.min(shape.rx || 0, w / 2, h / 2);
    if (r < 0.5) return cleanPoly([{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }]);
    const pts = [], corners = [
      [x + w - r, y + r, -Math.PI / 2, 0],
      [x + w - r, y + h - r, 0, Math.PI / 2],
      [x + r, y + h - r, Math.PI / 2, Math.PI],
      [x + r, y + r, Math.PI, Math.PI * 1.5],
    ];
    for (const [cx, cy, a0, a1] of corners) {
      for (let i = 0; i <= 5; i++) {
        const a = a0 + (a1 - a0) * (i / 5);
        pts.push({ x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r });
      }
    }
    return cleanPoly(pts);
  }
  if (shape.kind === 'ellipse') {
    const pts = [], N = 40;
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      pts.push({ x: shape.x + Math.cos(a) * shape.rx, y: shape.y + Math.sin(a) * shape.ry });
    }
    return cleanPoly(pts);
  }
  if (shape.kind === 'poly') return cleanPoly(shape.points || []);
  if (shape.kind === 'path') {
    const nodes = morphNodes ?? shape.nodes;
    if (!nodes || nodes.length < 2) return null;
    const pts = [];
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i], b = nodes[(i + 1) % nodes.length];
      const curved = Math.hypot(a.outX - a.x, a.outY - a.y) > 0.05 || Math.hypot(b.inX - b.x, b.inY - b.y) > 0.05;
      pts.push(...sampleCubic(a, b, curved ? 14 : 1));
    }
    return cleanPoly(pts);
  }
  if (shape.kind === 'text') {
    const bb = shapeBounds(shape);
    if (!bb) return null;
    return cleanPoly([{ x: bb.x, y: bb.y }, { x: bb.x + bb.w, y: bb.y }, { x: bb.x + bb.w, y: bb.y + bb.h }, { x: bb.x, y: bb.y + bb.h }]);
  }
  return null;
}

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > py) !== (b.y > py) && px < ((b.x - a.x) * (py - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function evalBool(inA, inB, op) {
  if (op === 'union') return inA || inB;
  if (op === 'subtract') return inA && !inB;
  if (op === 'intersect') return inA && inB;
  return false;
}

function splitParams(seg, other) {
  const ax = seg.b.x - seg.a.x, ay = seg.b.y - seg.a.y;
  const bx = other.b.x - other.a.x, by = other.b.y - other.a.y;
  const denom = ax * by - ay * bx;
  const dx = other.a.x - seg.a.x, dy = other.a.y - seg.a.y;
  const out = [];
  if (Math.abs(denom) > 1e-9) {
    const t = (dx * by - dy * bx) / denom;
    const u = (dx * ay - dy * ax) / denom;
    if (t > EPS && t < 1 - EPS && u >= -EPS && u <= 1 + EPS) out.push(t);
    return out;
  }
  // Collinear overlap: project other's endpoints onto seg.
  const len2 = ax * ax + ay * ay;
  if (len2 < 1e-12) return out;
  const cross = Math.abs(dx * ay - dy * ax) / Math.sqrt(len2);
  if (cross > 1e-4) return out;
  for (const pt of [other.a, other.b]) {
    const t = ((pt.x - seg.a.x) * ax + (pt.y - seg.a.y) * ay) / len2;
    if (t > EPS && t < 1 - EPS) out.push(t);
  }
  return out;
}

const ptKey = p => Math.round(p.x * 500) + ',' + Math.round(p.y * 500);

export function booleanPolygons(polyA, polyB, op = 'union') {
  if (!polyA?.length || !polyB?.length) return [];
  const rawSegs = [];
  for (const poly of [polyA, polyB]) {
    for (let i = 0; i < poly.length; i++) rawSegs.push({ a: poly[i], b: poly[(i + 1) % poly.length] });
  }
  // Split every segment at all mutual intersections and collinear overlaps.
  const atomic = [];
  for (let i = 0; i < rawSegs.length; i++) {
    const s = rawSegs[i];
    const ts = [0, 1];
    for (let j = 0; j < rawSegs.length; j++) {
      if (i === j) continue;
      for (const t of splitParams(s, rawSegs[j])) ts.push(t);
    }
    ts.sort((a, b) => a - b);
    for (let k = 0; k < ts.length - 1; k++) {
      if (ts[k + 1] - ts[k] <= 1e-5) continue;
      const p = { x: s.a.x + (s.b.x - s.a.x) * ts[k], y: s.a.y + (s.b.y - s.a.y) * ts[k] };
      const q = { x: s.a.x + (s.b.x - s.a.x) * ts[k + 1], y: s.a.y + (s.b.y - s.a.y) * ts[k + 1] };
      if (Math.hypot(q.x - p.x, q.y - p.y) > 1e-4) atomic.push({ a: p, b: q });
    }
  }
  // Deduplicate undirected atomic edges and retain only true boolean boundary edges.
  const seenEdge = new Set();
  const boundary = [];
  for (const e of atomic) {
    const ka = ptKey(e.a), kb = ptKey(e.b);
    if (ka === kb) continue;
    const undirected = ka < kb ? ka + '|' + kb : kb + '|' + ka;
    if (seenEdge.has(undirected)) continue;
    seenEdge.add(undirected);
    const dx = e.b.x - e.a.x, dy = e.b.y - e.a.y, len = Math.hypot(dx, dy);
    const mx = (e.a.x + e.b.x) / 2, my = (e.a.y + e.b.y) / 2;
    const step = Math.max(1e-4, Math.min(0.015, len * 0.08));
    const nx = (-dy / len) * step, ny = (dx / len) * step;
    const inLeft = evalBool(pointInPoly(mx + nx, my + ny, polyA), pointInPoly(mx + nx, my + ny, polyB), op);
    const inRight = evalBool(pointInPoly(mx - nx, my - ny, polyA), pointInPoly(mx - nx, my - ny, polyB), op);
    if (inLeft === inRight) continue;
    boundary.push(inLeft ? { a: e.a, b: e.b, ka, kb } : { a: e.b, b: e.a, ka: kb, kb: ka });
  }
  if (!boundary.length) return [];

  // Trace closed directed loops (preferring tightest turn at pinch vertices).
  const outMap = new Map();
  boundary.forEach((e, idx) => {
    let list = outMap.get(e.ka);
    if (!list) outMap.set(e.ka, (list = []));
    list.push(idx);
  });
  const used = new Uint8Array(boundary.length);
  const loops = [];
  for (let start = 0; start < boundary.length; start++) {
    if (used[start]) continue;
    used[start] = 1;
    const first = boundary[start];
    const pts = [first.a, first.b];
    let cur = first;
    for (let guard = 0; guard < boundary.length + 2; guard++) {
      if (cur.kb === first.ka) break;
      const cands = (outMap.get(cur.kb) || []).filter(i => !used[i]);
      if (!cands.length) break;
      let pick = cands[0];
      if (cands.length > 1) {
        const inAng = Math.atan2(cur.a.y - cur.b.y, cur.a.x - cur.b.x);
        let bestTurn = Infinity;
        for (const ci of cands) {
          const ce = boundary[ci];
          const outAng = Math.atan2(ce.b.y - ce.a.y, ce.b.x - ce.a.x);
          const turn = ((outAng - inAng) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2);
          if (turn < bestTurn) { bestTurn = turn; pick = ci; }
        }
      }
      used[pick] = 1;
      cur = boundary[pick];
      if (cur.kb !== first.ka) pts.push(cur.b);
    }
    if (pts.length >= 3 && Math.abs(signedArea(pts)) > 0.25) loops.push(pts);
  }
  loops.sort((a, b) => Math.abs(signedArea(b)) - Math.abs(signedArea(a)));
  return loops;
}

function simplifyClosed(pts, tol) {
  if (pts.length <= 4) return pts;
  // Remove points whose distance to the segment between neighbours is tiny.
  let cur = pts.slice();
  for (let pass = 0; pass < 3; pass++) {
    const next = [];
    for (let i = 0; i < cur.length; i++) {
      const prev = next.length ? next[next.length - 1] : cur[cur.length - 1];
      const p = cur[i], q = cur[(i + 1) % cur.length];
      const dx = q.x - prev.x, dy = q.y - prev.y, len = Math.hypot(dx, dy);
      const d = len > 1e-6 ? Math.abs((p.x - prev.x) * dy - (p.y - prev.y) * dx) / len : Math.hypot(p.x - prev.x, p.y - prev.y);
      if (d > tol || cur.length <= 4) next.push(p);
    }
    if (next.length === cur.length || next.length < 3) break;
    cur = next;
  }
  return cur;
}

function loopToNodes(raw) {
  let pts = simplifyClosed(raw, 0.35);
  for (let tol = 0.7; pts.length > MAX_NODES; tol *= 1.5) pts = simplifyClosed(pts, tol);
  if (pts.length > MAX_NODES) {
    const step = pts.length / MAX_NODES;
    pts = Array.from({ length: MAX_NODES }, (_, i) => pts[Math.floor(i * step)]);
  }
  const n = pts.length;
  return pts.map((p, i) => {
    const prev = pts[(i - 1 + n) % n], next = pts[(i + 1) % n];
    const ax = p.x - prev.x, ay = p.y - prev.y, bx = next.x - p.x, by = next.y - p.y;
    const la = Math.hypot(ax, ay) || 1, lb = Math.hypot(bx, by) || 1;
    const cos = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
    const corner = Math.acos(cos) > 0.62; // > ~35 deg stays a crisp corner
    if (corner) return node(r1(p.x), r1(p.y));
    const tx = (next.x - prev.x) / 6, ty = (next.y - prev.y) / 6;
    return node(r1(p.x), r1(p.y), r1(p.x - tx), r1(p.y - ty), r1(p.x + tx), r1(p.y + ty));
  });
}

export function booleanShapes(shapeA, shapeB, op = 'union') {
  const polyA = flattenShape(shapeA), polyB = flattenShape(shapeB);
  if (!polyA || !polyB) return null;
  const loops = booleanPolygons(polyA, polyB, op);
  if (!loops.length) return null;
  const nodes = loopToNodes(loops[0]);
  if (nodes.length < 2) return null;
  const out = {
    kind: 'path',
    nodes,
    closed: true,
    fill: shapeA.fill ?? '#eab64d',
    stroke: shapeA.stroke ?? '#1c2430',
    strokeWidth: shapeA.strokeWidth ?? 2,
  };
  if (shapeA.gradient && shapeA.fill2) { out.gradient = shapeA.gradient; out.fill2 = shapeA.fill2; }
  if (shapeA.opacity != null && shapeA.opacity < 1) out.opacity = shapeA.opacity;
  if (shapeA.dash) out.dash = shapeA.dash;
  return out;
}
