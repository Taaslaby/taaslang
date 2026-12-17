// Zero-dependency SVG importer -> portable .taasvec vector document.
// Works identically in browser and Node (pure XML parser, full SVG path grammar
// M/L/H/V/C/S/Q/T/A/Z, nested <g transform>, gradients, primitives and <text>).
import { MAX_NODES, MAX_SHAPES, VECTOR_FORMAT, VECTOR_VERSION, node, shapeBounds } from './model.js';
import { applyMat, matMul } from './engine.js';
import { affineShape } from './shape-ops.js';

const NAMED_COLORS = {
  black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
  yellow: '#ffff00', orange: '#ffa500', purple: '#800080', pink: '#ffc0cb', cyan: '#00ffff',
  magenta: '#ff00ff', gray: '#808080', grey: '#808080', silver: '#c0c0c0', gold: '#ffd700',
  navy: '#000080', teal: '#008080', lime: '#00ff00', maroon: '#800000', olive: '#808000',
  brown: '#a52a2a', coral: '#ff7f50', crimson: '#dc143c', indigo: '#4b0082', violet: '#ee82ee',
  skyblue: '#87ceeb', tomato: '#ff6347', turquoise: '#40e0d0', transparent: 'none', none: 'none',
};

const r1 = n => Math.round(n * 10) / 10;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const toHex2 = n => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');

function decodeXml(s) {
  return String(s).replace(/&(#x?[0-9a-fA-F]+|amp|lt|gt|quot|apos);/g, (_, e) => {
    if (e === 'amp') return '&';
    if (e === 'lt') return '<';
    if (e === 'gt') return '>';
    if (e === 'quot') return '"';
    if (e === 'apos') return "'";
    const code = e.startsWith('#x') ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : '';
  });
}

// Lightweight XML tree parser (safe, zero DOM requirement, ignores scripts/comments).
function parseXml(src) {
  const clean = String(src)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<\?[\s\S]*?\?>/g, '')
    .replace(/<!DOCTYPE[\s\S]*?>/gi, '');
  const root = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const tagRe = /<\/?([a-zA-Z_][\w:.-]*)((?:\s+[^<>]*?)?)\s*(\/?)>/g;
  let lastIdx = 0, m;
  while ((m = tagRe.exec(clean))) {
    const parent = stack[stack.length - 1];
    if (m.index > lastIdx) parent.text += decodeXml(clean.slice(lastIdx, m.index));
    lastIdx = tagRe.lastIndex;
    const isClose = m[0][1] === '/';
    const tag = m[1].toLowerCase().replace(/^.*:/, '');
    if (isClose) {
      for (let i = stack.length - 1; i > 0; i--) {
        if (stack[i].tag === tag) { stack.length = i; break; }
      }
      continue;
    }
    const attrs = {};
    const attrRe = /([a-zA-Z_][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g;
    let am;
    while ((am = attrRe.exec(m[2] || ''))) {
      attrs[am[1].toLowerCase()] = decodeXml(am[2] ?? am[3] ?? am[4] ?? '');
    }
    const el = { tag, attrs, children: [], text: '' };
    parent.children.push(el);
    if (!m[3]) stack.push(el);
  }
  return root;
}

function parseColor(raw, grads) {
  if (!raw) return null;
  const s = raw.trim().toLowerCase();
  if (!s || s === 'inherit' || s === 'currentcolor') return null;
  if (s === 'none' || s === 'transparent') return { color: 'none' };
  const url = s.match(/^url\(\s*#([^)\s'"]+)\s*\)/i);
  if (url && grads.has(url[1])) return { grad: grads.get(url[1]) };
  if (NAMED_COLORS[s]) return { color: NAMED_COLORS[s] };
  if (/^#[0-9a-f]{6}$/.test(s)) return { color: s };
  if (/^#[0-9a-f]{3}$/.test(s)) {
    return { color: '#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3] };
  }
  const rgb = s.match(/^rgba?\(\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)\s*[,\s]\s*([0-9.]+%?)/);
  if (rgb) {
    const ch = v => v.endsWith('%') ? parseFloat(v) * 2.55 : parseFloat(v);
    return { color: '#' + toHex2(ch(rgb[1])) + toHex2(ch(rgb[2])) + toHex2(ch(rgb[3])) };
  }
  return null;
}

function parseTransform(raw) {
  let m = [1, 0, 0, 1, 0, 0];
  if (!raw) return m;
  const re = /(matrix|translate|scale|rotate|skewx|skewy)\s*\(([^)]*)\)/gi;
  let match;
  while ((match = re.exec(raw))) {
    const fn = match[1].toLowerCase();
    const nums = (match[2].match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || []).map(Number);
    let t = [1, 0, 0, 1, 0, 0];
    if (fn === 'matrix' && nums.length >= 6) t = nums.slice(0, 6);
    else if (fn === 'translate') t = [1, 0, 0, 1, nums[0] || 0, nums[1] || 0];
    else if (fn === 'scale') { const sx = nums[0] ?? 1; t = [sx, 0, 0, nums[1] ?? sx, 0, 0]; }
    else if (fn === 'rotate') {
      const rad = (nums[0] || 0) * Math.PI / 180, c = Math.cos(rad), s = Math.sin(rad);
      const cx = nums[1] || 0, cy = nums[2] || 0;
      t = [c, s, -s, c, cx - c * cx + s * cy, cy - s * cx - c * cy];
    } else if (fn === 'skewx') t = [1, 0, Math.tan((nums[0] || 0) * Math.PI / 180), 1, 0, 0];
    else if (fn === 'skewy') t = [1, Math.tan((nums[0] || 0) * Math.PI / 180), 0, 1, 0, 0];
    m = matMul(m, t);
  }
  return m;
}

// Convert SVG elliptical arc (x1,y1) -> (x2,y2) to 1..4 cubic Bezier segments.
function arcToCubics(x1, y1, rxIn, ryIn, phiDeg, largeArc, sweep, x2, y2) {
  let rx = Math.abs(rxIn), ry = Math.abs(ryIn);
  if (rx < 1e-6 || ry < 1e-6 || (Math.abs(x1 - x2) < 1e-6 && Math.abs(y1 - y2) < 1e-6)) {
    return [[x1, y1, x2, y2, x2, y2]];
  }
  const phi = phiDeg * Math.PI / 180, cosP = Math.cos(phi), sinP = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = cosP * dx + sinP * dy, y1p = -sinP * dx + cosP * dy;
  const lambda = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lambda > 1) { const k = Math.sqrt(lambda); rx *= k; ry *= k; }
  const num = Math.max(0, rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p);
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const sq = den > 1e-12 ? Math.sqrt(num / den) * (largeArc === sweep ? -1 : 1) : 0;
  const cxp = (sq * rx * y1p) / ry, cyp = (-sq * ry * x1p) / rx;
  const cx = cosP * cxp - sinP * cyp + (x1 + x2) / 2;
  const cy = sinP * cxp + cosP * cyp + (y1 + y2) / 2;
  const ang = (ux, uy, vx, vy) => {
    const dot = ux * vx + uy * vy, len = Math.hypot(ux, uy) * Math.hypot(vx, vy) || 1;
    const a = Math.acos(clamp(dot / len, -1, 1));
    return ux * vy - uy * vx < 0 ? -a : a;
  };
  const vx = (x1p - cxp) / rx, vy = (y1p - cyp) / ry;
  let theta1 = ang(1, 0, vx, vy);
  let dTheta = ang(vx, vy, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
  if (!sweep && dTheta > 0) dTheta -= Math.PI * 2;
  else if (sweep && dTheta < 0) dTheta += Math.PI * 2;
  const segs = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)));
  const step = dTheta / segs, alpha = (4 / 3) * Math.tan(step / 4);
  const out = [];
  for (let i = 0; i < segs; i++) {
    const t0 = theta1 + i * step, t1 = t0 + step;
    const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
    const map = (px, py) => [cx + cosP * px * rx - sinP * py * ry, cy + sinP * px * rx + cosP * py * ry];
    const [cp1x, cp1y] = map(c0 - alpha * s0, s0 + alpha * c0);
    const [cp2x, cp2y] = map(c1 + alpha * s1, s1 - alpha * c1);
    const [ex, ey] = map(c1, s1);
    out.push([cp1x, cp1y, cp2x, cp2y, ex, ey]);
  }
  return out;
}

// Parse any SVG path `d` string into an array of { nodes, closed } subpaths.
export function parseSvgPath(d) {
  const tokens = String(d || '').match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) || [];
  const subpaths = [];
  let i = 0, cmd = '', cx = 0, cy = 0, sx = 0, sy = 0, lastCtrlX = 0, lastCtrlY = 0, lastCmd = '';
  let cur = null;

  const isNum = () => i < tokens.length && !/^[a-zA-Z]$/.test(tokens[i]);
  const nextNum = () => parseFloat(tokens[i++]) || 0;
  const nextFlag = () => {
    const t = tokens[i++];
    if (!t) return 0;
    if (t.length > 1 && /^[01]/.test(t)) { tokens.splice(i, 0, t.slice(1)); return Number(t[0]); }
    return Number(t) ? 1 : 0;
  };
  const finish = closed => {
    if (cur && cur.length >= 2) {
      if (closed && Math.hypot(cur[0].x - cur[cur.length - 1].x, cur[0].y - cur[cur.length - 1].y) < 0.05) {
        cur[0].inX = cur[cur.length - 1].inX;
        cur[0].inY = cur[cur.length - 1].inY;
        cur.pop();
      }
      if (cur.length >= 2) subpaths.push({ nodes: cur, closed });
    }
    cur = null;
  };
  const addCubic = (c1x, c1y, c2x, c2y, x, y) => {
    if (!cur) cur = [node(cx, cy)];
    const prev = cur[cur.length - 1];
    prev.outX = c1x; prev.outY = c1y;
    cur.push(node(x, y, c2x, c2y, x, y));
    cx = x; cy = y;
  };

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) cmd = tokens[i++];
    else if (!cmd) { i++; continue; }
    const rel = cmd === cmd.toLowerCase(), C = cmd.toUpperCase();
    if (C === 'M') {
      finish(false);
      const x = (rel ? cx : 0) + nextNum(), y = (rel ? cy : 0) + nextNum();
      cx = sx = x; cy = sy = y;
      cur = [node(x, y)];
      lastCtrlX = x; lastCtrlY = y; lastCmd = C;
      cmd = rel ? 'l' : 'L';
    } else if (C === 'L') {
      const x = (rel ? cx : 0) + nextNum(), y = (rel ? cy : 0) + nextNum();
      addCubic(cx, cy, x, y, x, y);
      lastCtrlX = x; lastCtrlY = y; lastCmd = C;
    } else if (C === 'H') {
      const x = (rel ? cx : 0) + nextNum();
      addCubic(cx, cy, x, cy, x, cy);
      lastCtrlX = x; lastCtrlY = cy; lastCmd = C;
    } else if (C === 'V') {
      const y = (rel ? cy : 0) + nextNum();
      addCubic(cx, cy, cx, y, cx, y);
      lastCtrlX = cx; lastCtrlY = y; lastCmd = C;
    } else if (C === 'C') {
      const c1x = (rel ? cx : 0) + nextNum(), c1y = (rel ? cy : 0) + nextNum();
      const c2x = (rel ? cx : 0) + nextNum(), c2y = (rel ? cy : 0) + nextNum();
      const x = (rel ? cx : 0) + nextNum(), y = (rel ? cy : 0) + nextNum();
      addCubic(c1x, c1y, c2x, c2y, x, y);
      lastCtrlX = c2x; lastCtrlY = c2y; lastCmd = C;
    } else if (C === 'S') {
      const c1x = (lastCmd === 'C' || lastCmd === 'S') ? 2 * cx - lastCtrlX : cx;
      const c1y = (lastCmd === 'C' || lastCmd === 'S') ? 2 * cy - lastCtrlY : cy;
      const c2x = (rel ? cx : 0) + nextNum(), c2y = (rel ? cy : 0) + nextNum();
      const x = (rel ? cx : 0) + nextNum(), y = (rel ? cy : 0) + nextNum();
      addCubic(c1x, c1y, c2x, c2y, x, y);
      lastCtrlX = c2x; lastCtrlY = c2y; lastCmd = C;
    } else if (C === 'Q') {
      const qx = (rel ? cx : 0) + nextNum(), qy = (rel ? cy : 0) + nextNum();
      const x = (rel ? cx : 0) + nextNum(), y = (rel ? cy : 0) + nextNum();
      addCubic(cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y);
      lastCtrlX = qx; lastCtrlY = qy; lastCmd = C;
    } else if (C === 'T') {
      const qx = (lastCmd === 'Q' || lastCmd === 'T') ? 2 * cx - lastCtrlX : cx;
      const qy = (lastCmd === 'Q' || lastCmd === 'T') ? 2 * cy - lastCtrlY : cy;
      const x = (rel ? cx : 0) + nextNum(), y = (rel ? cy : 0) + nextNum();
      addCubic(cx + (2 / 3) * (qx - cx), cy + (2 / 3) * (qy - cy), x + (2 / 3) * (qx - x), y + (2 / 3) * (qy - y), x, y);
      lastCtrlX = qx; lastCtrlY = qy; lastCmd = C;
    } else if (C === 'A') {
      const rx = nextNum(), ry = nextNum(), rot = nextNum(), la = nextFlag(), sw = nextFlag();
      const x = (rel ? cx : 0) + nextNum(), y = (rel ? cy : 0) + nextNum();
      for (const [c1x, c1y, c2x, c2y, ex, ey] of arcToCubics(cx, cy, rx, ry, rot, la, sw, x, y)) {
        addCubic(c1x, c1y, c2x, c2y, ex, ey);
      }
      lastCtrlX = cx; lastCtrlY = cy; lastCmd = C;
    } else if (C === 'Z') {
      finish(true);
      cx = sx; cy = sy; lastCtrlX = cx; lastCtrlY = cy; lastCmd = C; cmd = '';
    } else {
      if (isNum()) i++;
    }
  }
  finish(false);
  return subpaths;
}

function parseStyle(el, inherited, grads) {
  const map = {};
  if (el.attrs.style) {
    for (const part of el.attrs.style.split(';')) {
      const [k, v] = part.split(':');
      if (k && v) map[k.trim().toLowerCase()] = v.trim();
    }
  }
  const get = k => map[k] ?? el.attrs[k];
  const st = { ...inherited };
  const fillRaw = parseColor(get('fill'), grads);
  if (fillRaw) {
    if (fillRaw.grad) { st.fill = fillRaw.grad.c1; st.fill2 = fillRaw.grad.c2; st.gradient = fillRaw.grad.type; }
    else { st.fill = fillRaw.color; delete st.gradient; delete st.fill2; }
  }
  const strokeRaw = parseColor(get('stroke'), grads);
  if (strokeRaw && strokeRaw.color) st.stroke = strokeRaw.color;
  const sw = parseFloat(get('stroke-width'));
  if (Number.isFinite(sw)) st.strokeWidth = sw;
  const op = parseFloat(get('opacity'));
  if (Number.isFinite(op)) st.opacity = clamp(st.opacity * op, 0, 1);
  const dash = get('stroke-dasharray');
  if (dash && dash !== 'none') {
    const nums = (dash.match(/[\d.]+/g) || []).map(Number);
    st.dash = nums[0] && nums[0] <= 2.5 ? 'dotted' : 'dashed';
  }
  return st;
}

function collectGradients(nodeEl, grads) {
  if (nodeEl.tag === 'lineargradient' || nodeEl.tag === 'radialgradient') {
    const id = nodeEl.attrs.id;
    if (id) {
      const stops = nodeEl.children.filter(c => c.tag === 'stop');
      const stopColor = el => {
        const s = el.attrs.style?.match(/stop-color\s*:\s*([^;]+)/i)?.[1] ?? el.attrs['stop-color'];
        return parseColor(s, grads)?.color;
      };
      const c1 = stops.length ? stopColor(stops[0]) : null;
      const c2 = stops.length > 1 ? stopColor(stops[stops.length - 1]) : c1;
      if (c1 && c1 !== 'none' && c2 && c2 !== 'none') {
        let type = nodeEl.tag === 'radialgradient' ? 'radial' : 'vertical';
        if (type !== 'radial') {
          const x1 = parseFloat(nodeEl.attrs.x1) || 0, y1 = parseFloat(nodeEl.attrs.y1) || 0;
          const x2 = parseFloat(nodeEl.attrs.x2 ?? '1'), y2 = parseFloat(nodeEl.attrs.y2 ?? '0');
          const dx = Math.abs(x2 - x1), dy = Math.abs(y2 - y1);
          type = dx > dy * 1.5 ? 'horizontal' : dy > dx * 1.5 ? 'vertical' : 'diagonal';
        }
        grads.set(id, { type, c1, c2 });
      }
    }
  }
  for (const c of nodeEl.children) collectGradients(c, grads);
}

function capNodes(nodes) {
  if (nodes.length <= MAX_NODES) return nodes;
  const step = nodes.length / MAX_NODES;
  return Array.from({ length: MAX_NODES }, (_, i) => nodes[Math.floor(i * step)]);
}

function shapeStyle(st, scale) {
  const out = {
    fill: st.fill ?? '#1c2430',
    stroke: st.stroke ?? 'none',
    strokeWidth: st.stroke && st.stroke !== 'none' ? clamp(r1((st.strokeWidth ?? 1) * scale), 0.5, 16) : 0,
  };
  if (st.gradient && st.fill2 && out.fill !== 'none') { out.gradient = st.gradient; out.fill2 = st.fill2; }
  if (st.opacity < 0.995) out.opacity = Math.round(st.opacity * 100) / 100;
  if (st.dash) out.dash = st.dash;
  return out;
}

export function importSvg(svgText, { name = 'SVG', size = 128 } = {}) {
  if (typeof svgText !== 'string' || svgText.length > 2 * 1024 * 1024) throw new Error('pixelFileError');
  const tree = parseXml(svgText);
  const svg = tree.children.find(c => c.tag === 'svg');
  if (!svg) throw new Error('pixelFileError');

  const grads = new Map();
  collectGradients(svg, grads);

  const rawShapes = [];
  const walk = (el, mat, inherited) => {
    if (el.tag === 'defs' || el.tag === 'script' || el.tag === 'style' || el.tag === 'clippath' || el.tag === 'mask') return;
    if (el.attrs.display === 'none' || el.attrs.visibility === 'hidden') return;
    const m = el.attrs.transform ? matMul(mat, parseTransform(el.attrs.transform)) : mat;
    const st = parseStyle(el, inherited, grads);
    const numA = (k, d = 0) => { const n = parseFloat(el.attrs[k]); return Number.isFinite(n) ? n : d; };

    if (el.tag === 'rect') {
      const w = numA('width'), h = numA('height');
      if (w > 0 && h > 0) rawShapes.push({ shape: { kind: 'rect', x: numA('x'), y: numA('y'), w, h, rx: numA('rx', numA('ry')) }, mat: m, st });
    } else if (el.tag === 'circle') {
      const r = numA('r');
      if (r > 0) rawShapes.push({ shape: { kind: 'ellipse', x: numA('cx'), y: numA('cy'), rx: r, ry: r }, mat: m, st });
    } else if (el.tag === 'ellipse') {
      const rx = numA('rx'), ry = numA('ry');
      if (rx > 0 && ry > 0) rawShapes.push({ shape: { kind: 'ellipse', x: numA('cx'), y: numA('cy'), rx, ry }, mat: m, st });
    } else if (el.tag === 'line') {
      const x1 = numA('x1'), y1 = numA('y1'), x2 = numA('x2'), y2 = numA('y2');
      rawShapes.push({ shape: { kind: 'path', nodes: [node(x1, y1), node(x2, y2)], closed: false }, mat: m, st: { ...st, fill: 'none' } });
    } else if (el.tag === 'polygon' || el.tag === 'polyline') {
      const nums = (el.attrs.points || '').match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi)?.map(Number) || [];
      const pts = [];
      for (let i = 0; i + 1 < nums.length; i += 2) pts.push({ x: nums[i], y: nums[i + 1] });
      if (pts.length >= 2) {
        if (el.tag === 'polygon' && pts.length >= 3 && pts.length <= MAX_NODES) {
          rawShapes.push({ shape: { kind: 'poly', points: pts }, mat: m, st });
        } else {
          rawShapes.push({ shape: { kind: 'path', nodes: capNodes(pts.map(p => node(p.x, p.y))), closed: el.tag === 'polygon' }, mat: m, st });
        }
      }
    } else if (el.tag === 'path' && el.attrs.d) {
      for (const sub of parseSvgPath(el.attrs.d)) {
        rawShapes.push({ shape: { kind: 'path', nodes: capNodes(sub.nodes), closed: sub.closed }, mat: m, st });
      }
    } else if (el.tag === 'text') {
      const txt = el.text.trim();
      if (txt) {
        const fs = clamp(numA('font-size', 16), 6, 128);
        const famRaw = (el.attrs['font-family'] || '').toLowerCase();
        const fontFamily = famRaw.includes('mono') ? 'mono' : famRaw.includes('serif') && !famRaw.includes('sans') ? 'serif' : 'sans';
        const bold = (el.attrs['font-weight'] || '').includes('bold') || parseInt(el.attrs['font-weight'], 10) >= 600;
        const italic = (el.attrs['font-style'] || '').includes('italic');
        rawShapes.push({ shape: { kind: 'text', x: numA('x'), y: numA('y', fs), text: txt.slice(0, 120), fontSize: fs, fontFamily, bold, italic }, mat: m, st });
      }
    }
    for (const c of el.children) walk(c, m, st);
  };
  walk(svg, [1, 0, 0, 1, 0, 0], { fill: '#1c2430', stroke: 'none', strokeWidth: 1, opacity: 1 });
  if (!rawShapes.length) throw new Error('pixelFileError');

  // Fit SVG viewBox (or computed content bounds) cleanly into the centered 128x128 artboard.
  let vx = 0, vy = 0, vw = parseFloat(svg.attrs.width) || 0, vh = parseFloat(svg.attrs.height) || 0;
  if (svg.attrs.viewbox) {
    const vb = (svg.attrs.viewbox.match(/[-+]?(?:\d+\.?\d*|\.\d+)/g) || []).map(Number);
    if (vb.length >= 4 && vb[2] > 0 && vb[3] > 0) [vx, vy, vw, vh] = vb;
  }
  const placed = rawShapes.slice(0, MAX_SHAPES).map(item => ({
    ...item,
    world: item.shape.kind === 'text'
      ? { ...item.shape, ...applyMat(item.mat, item.shape.x, item.shape.y), fontSize: item.shape.fontSize * Math.hypot(item.mat[0], item.mat[1]) }
      : affineShape(item.shape, item.mat),
  }));
  if (!(vw > 0 && vh > 0)) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const p of placed) {
      const bb = shapeBounds(p.world);
      if (!bb) continue;
      x0 = Math.min(x0, bb.x); y0 = Math.min(y0, bb.y);
      x1 = Math.max(x1, bb.x + bb.w); y1 = Math.max(y1, bb.y + bb.h);
    }
    if (Number.isFinite(x0)) { vx = x0; vy = y0; vw = Math.max(1, x1 - x0); vh = Math.max(1, y1 - y0); }
    else { vw = size; vh = size; }
  }
  const pad = size * 0.08;
  const scale = Math.min((size - pad * 2) / vw, (size - pad * 2) / vh);
  const cx = vx + vw / 2, cy = vy + vh / 2;
  const fitMat = [scale, 0, 0, scale, -cx * scale, -cy * scale];

  const shapes = placed.map(item => {
    const style = shapeStyle(item.st, scale);
    if (item.world.kind === 'text') {
      const p = applyMat(fitMat, item.world.x, item.world.y);
      return {
        ...item.world, ...style,
        x: r1(p.x), y: r1(p.y),
        fontSize: clamp(r1(item.world.fontSize * scale), 6, 96),
      };
    }
    return { ...affineShape(item.world, fitMat), ...style };
  });

  return {
    format: VECTOR_FORMAT,
    version: VECTOR_VERSION,
    name: String(name || 'SVG').slice(0, 32),
    width: size,
    height: size,
    duration: 1.0,
    loop: true,
    parts: [{
      id: 'svg_root',
      name: String(name || 'SVG').slice(0, 32),
      parent: null,
      x: size / 2,
      y: size / 2,
      angle: 0,
      scaleX: 1,
      scaleY: 1,
      opacity: 1,
      z: 0,
      boneLen: 24,
      shapes,
    }],
    keyframes: [{
      time: 0,
      easing: 'easeInOut',
      poses: { svg_root: { x: size / 2, y: size / 2, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 } },
    }],
  };
}
