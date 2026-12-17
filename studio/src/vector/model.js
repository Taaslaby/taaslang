// Portable vector + cutout rig document format (.taasvec) and SVG exporter.
// Designed for untrusted project input: strict limits, finite numbers only, no external URLs.

export const VECTOR_FORMAT = 'taas-vector';
export const VECTOR_VERSION = 1;
export const MAX_PARTS = 32;
export const MAX_SHAPES = 64;
export const MAX_NODES = 64;
export const MAX_KEYFRAMES = 64;

export const EASINGS = ['linear', 'easeIn', 'easeOut', 'easeInOut', 'backOut', 'bounce', 'elastic', 'step'];

const COLOR_RE = /^(#[0-9a-fA-F]{6}|none)$/;
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
export const GRADIENTS = ['vertical', 'horizontal', 'diagonal', 'radial'];
export const DASHES = ['dashed', 'dotted'];
export const TEXT_FONTS = ['sans', 'serif', 'mono', 'display'];
const ID_RE = /^[a-zA-Z0-9_-]{1,32}$/;
const FONT_CSS = {
  sans: '"Segoe UI", system-ui, sans-serif',
  serif: 'Georgia, "Times New Roman", serif',
  mono: 'ui-monospace, Consolas, monospace',
  display: '"Trebuchet MS", "Arial Rounded MT Bold", sans-serif',
};
export const textFontCss = family => FONT_CSS[family] ?? FONT_CSS.sans;

const num = (v, lo, hi, fallback) => {
  const n = Number(v);
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : fallback;
};

export function cloneDoc(doc) {
  return structuredClone(doc);
}

export function node(x, y, inX = x, inY = y, outX = x, outY = y) {
  return { x, y, inX, inY, outX, outY };
}

export function starPoints(cx, cy, rOuter, rInner, count = 5) {
  const pts = [];
  for (let i = 0; i < count * 2; i++) {
    const a = (i * Math.PI) / count - Math.PI / 2;
    const r = i % 2 === 0 ? rOuter : rInner;
    pts.push({ x: Math.round((cx + Math.cos(a) * r) * 10) / 10, y: Math.round((cy + Math.sin(a) * r) * 10) / 10 });
  }
  return pts;
}

// Convert cubic Bezier nodes into an SVG path `d` string.
export function nodesToSvgPath(nodes, closed = true) {
  if (!Array.isArray(nodes) || nodes.length < 2) return '';
  const f = n => Math.round(n * 100) / 100;
  let d = `M ${f(nodes[0].x)} ${f(nodes[0].y)}`;
  for (let i = 1; i < nodes.length; i++) {
    const a = nodes[i - 1], b = nodes[i];
    d += ` C ${f(a.outX)} ${f(a.outY)} ${f(b.inX)} ${f(b.inY)} ${f(b.x)} ${f(b.y)}`;
  }
  if (closed) {
    const a = nodes[nodes.length - 1], b = nodes[0];
    d += ` C ${f(a.outX)} ${f(a.outY)} ${f(b.inX)} ${f(b.inY)} ${f(b.x)} ${f(b.y)} Z`;
  }
  return d;
}

function makePart(id, name, parent, x, y, opts = {}) {
  return {
    id,
    name,
    parent,
    x,
    y,
    angle: opts.angle ?? 0,
    scaleX: opts.scaleX ?? 1,
    scaleY: opts.scaleY ?? 1,
    opacity: opts.opacity ?? 1,
    z: opts.z ?? 0,
    boneLen: opts.boneLen ?? 18,
    shapes: opts.shapes ?? [],
  };
}

// Ready-made rigs with pre-animated keyframes so beginners immediately see
// cutout body-part animation, FK/IK limbs, and Bezier path morphing in action.
export function presetRig(kind = 'fox', lang = 'sah') {
  const L = (sah, ru) => (lang === 'ru' ? ru : sah);
  if (kind === 'blank') {
    return {
      format: VECTOR_FORMAT,
      version: VECTOR_VERSION,
      name: 'Вектор',
      width: 128,
      height: 128,
      duration: 1.0,
      loop: true,
      parts: [
        makePart('root', L('Төрүт', 'Основа'), null, 64, 64, {
          z: 0, boneLen: 24,
          shapes: [
            { kind: 'ellipse', x: 0, y: 0, rx: 24, ry: 24, fill: '#eab64d', stroke: '#1c2430', strokeWidth: 2.5 },
          ],
        }),
      ],
      keyframes: [
        { time: 0, easing: 'easeInOut', poses: { root: { x: 64, y: 64, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 } } },
        { time: 0.5, easing: 'easeInOut', poses: { root: { x: 64, y: 56, angle: 8, scaleX: 1.06, scaleY: 0.94, opacity: 1 } } },
        { time: 1.0, easing: 'easeInOut', poses: { root: { x: 64, y: 64, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 } } },
      ],
    };
  }

  if (kind === 'bird') {
    const wingUp = [
      node(0, 0, -4, -6, 10, -24),
      node(34, -26, 22, -28, 38, -14),
      node(16, -2, 26, 4, 6, 4),
    ];
    const wingDown = [
      node(0, 0, -4, 4, 10, 18),
      node(34, 22, 24, 26, 38, 12),
      node(14, 6, 24, 12, 6, 8),
    ];
    return {
      format: VECTOR_FORMAT,
      version: VECTOR_VERSION,
      name: L('Көтөр', 'Птица'),
      width: 128,
      height: 128,
      duration: 0.8,
      loop: true,
      parts: [
        makePart('body', L('Көҥдөйө', 'Туловище'), null, 64, 68, {
          z: 2, boneLen: 20,
          shapes: [
            { kind: 'ellipse', x: 0, y: 0, rx: 22, ry: 15, fill: '#5caff8', stroke: '#1c2430', strokeWidth: 2.2 },
            { kind: 'ellipse', x: 4, y: 4, rx: 14, ry: 8, fill: '#fff3d4', stroke: 'none', strokeWidth: 0 },
          ],
        }),
        makePart('tail', L('Кутуруга', 'Хвост'), 'body', -18, 2, {
          z: 1, boneLen: 16,
          shapes: [
            { kind: 'poly', points: [{ x: 0, y: -4 }, { x: -18, y: -11 }, { x: -16, y: 7 }, { x: 0, y: 5 }], fill: '#3665c6', stroke: '#1c2430', strokeWidth: 2 },
          ],
        }),
        makePart('head', L('Төбөтө', 'Голова'), 'body', 18, -12, {
          z: 3, boneLen: 14,
          shapes: [
            { kind: 'ellipse', x: 0, y: 0, rx: 13, ry: 12, fill: '#5caff8', stroke: '#1c2430', strokeWidth: 2.2 },
            { kind: 'poly', points: [{ x: 10, y: -3 }, { x: 22, y: 1 }, { x: 10, y: 5 }], fill: '#f7a353', stroke: '#1c2430', strokeWidth: 1.8 },
            { kind: 'ellipse', x: 5, y: -3, rx: 2.6, ry: 2.6, fill: '#141419', stroke: 'none', strokeWidth: 0 },
          ],
        }),
        makePart('wing', L('Кыната (Безье)', 'Крыло (Безье)'), 'body', -2, -6, {
          z: 4, boneLen: 30,
          shapes: [
            { kind: 'path', nodes: structuredClone(wingUp), closed: true, fill: '#3665c6', stroke: '#1c2430', strokeWidth: 2.2 },
          ],
        }),
      ],
      keyframes: [
        {
          time: 0, easing: 'easeInOut',
          poses: {
            body: { x: 64, y: 72, angle: -4, scaleX: 1, scaleY: 1, opacity: 1 },
            tail: { x: -18, y: 2, angle: 12, scaleX: 1, scaleY: 1, opacity: 1 },
            head: { x: 18, y: -12, angle: 4, scaleX: 1, scaleY: 1, opacity: 1 },
            wing: { x: -2, y: -6, angle: -8, scaleX: 1, scaleY: 1, opacity: 1, morphs: { 0: structuredClone(wingUp) } },
          },
        },
        {
          time: 0.4, easing: 'easeInOut',
          poses: {
            body: { x: 64, y: 60, angle: 4, scaleX: 1, scaleY: 1, opacity: 1 },
            tail: { x: -18, y: 2, angle: -14, scaleX: 1, scaleY: 1, opacity: 1 },
            head: { x: 18, y: -12, angle: -4, scaleX: 1, scaleY: 1, opacity: 1 },
            wing: { x: -2, y: -6, angle: 10, scaleX: 1, scaleY: 1, opacity: 1, morphs: { 0: structuredClone(wingDown) } },
          },
        },
        {
          time: 0.8, easing: 'easeInOut',
          poses: {
            body: { x: 64, y: 72, angle: -4, scaleX: 1, scaleY: 1, opacity: 1 },
            tail: { x: -18, y: 2, angle: 12, scaleX: 1, scaleY: 1, opacity: 1 },
            head: { x: 18, y: -12, angle: 4, scaleX: 1, scaleY: 1, opacity: 1 },
            wing: { x: -2, y: -6, angle: -8, scaleX: 1, scaleY: 1, opacity: 1, morphs: { 0: structuredClone(wingUp) } },
          },
        },
      ],
    };
  }

  if (kind === 'hero') {
    return {
      format: VECTOR_FORMAT,
      version: VECTOR_VERSION,
      name: 'Баатыр',
      width: 128,
      height: 128,
      duration: 1.0,
      loop: true,
      parts: [
        makePart('hips', L('Биилэ', 'Пояс'), null, 64, 72, {
          z: 3, boneLen: 14,
          shapes: [
            { kind: 'rect', x: -11, y: -7, w: 22, h: 14, rx: 5, fill: '#273c79', stroke: '#141419', strokeWidth: 2 },
          ],
        }),
        makePart('torso', L('Түөһэ', 'Торс'), 'hips', 0, -6, {
          z: 4, boneLen: 24,
          shapes: [
            { kind: 'rect', x: -13, y: -24, w: 26, h: 26, rx: 7, fill: '#2e9d68', stroke: '#141419', strokeWidth: 2.2 },
            { kind: 'rect', x: -13, y: -6, w: 26, h: 5, rx: 2, fill: '#eab64d', stroke: '#141419', strokeWidth: 1.5 },
          ],
        }),
        makePart('head', L('Төбөтө', 'Голова'), 'torso', 0, -26, {
          z: 5, boneLen: 18,
          shapes: [
            { kind: 'ellipse', x: 0, y: -11, rx: 13, ry: 13, fill: '#ffd7b0', stroke: '#141419', strokeWidth: 2.2 },
            { kind: 'rect', x: -13, y: -24, w: 26, h: 8, rx: 4, fill: '#202439', stroke: '#141419', strokeWidth: 1.8 },
            { kind: 'ellipse', x: 4, y: -11, rx: 2.2, ry: 2.5, fill: '#141419', stroke: 'none', strokeWidth: 0 },
          ],
        }),
        makePart('arm_r', L('Уҥа санна', 'Плечо П'), 'torso', 10, -20, {
          z: 6, boneLen: 16,
          shapes: [
            { kind: 'rect', x: -4, y: -3, w: 8, h: 18, rx: 4, fill: '#459662', stroke: '#141419', strokeWidth: 2 },
          ],
        }),
        makePart('forearm_r', L('Уҥа илиитэ', 'Кисть П'), 'arm_r', 0, 14, {
          z: 7, boneLen: 15,
          shapes: [
            { kind: 'rect', x: -3.5, y: -2, w: 7, h: 15, rx: 3.5, fill: '#ffd7b0', stroke: '#141419', strokeWidth: 2 },
          ],
        }),
        makePart('arm_l', L('Хаҥас санна', 'Плечо Л'), 'torso', -10, -20, {
          z: 1, boneLen: 16,
          shapes: [
            { kind: 'rect', x: -4, y: -3, w: 8, h: 18, rx: 4, fill: '#177368', stroke: '#141419', strokeWidth: 2 },
          ],
        }),
        makePart('forearm_l', L('Хаҥас илиитэ', 'Кисть Л'), 'arm_l', 0, 14, {
          z: 2, boneLen: 15,
          shapes: [
            { kind: 'rect', x: -3.5, y: -2, w: 7, h: 15, rx: 3.5, fill: '#f0be93', stroke: '#141419', strokeWidth: 2 },
          ],
        }),
        makePart('thigh_r', L('Уҥа буута', 'Бедро П'), 'hips', 6, 4, {
          z: 4, boneLen: 17,
          shapes: [
            { kind: 'rect', x: -4.5, y: -2, w: 9, h: 19, rx: 4, fill: '#3665c6', stroke: '#141419', strokeWidth: 2 },
          ],
        }),
        makePart('shin_r', L('Уҥа сотото', 'Голень П'), 'thigh_r', 0, 16, {
          z: 5, boneLen: 17,
          shapes: [
            { kind: 'rect', x: -4, y: -2, w: 8, h: 17, rx: 3.5, fill: '#7b4353', stroke: '#141419', strokeWidth: 2 },
          ],
        }),
        makePart('thigh_l', L('Хаҥас буута', 'Бедро Л'), 'hips', -6, 4, {
          z: 1, boneLen: 17,
          shapes: [
            { kind: 'rect', x: -4.5, y: -2, w: 9, h: 19, rx: 4, fill: '#273c79', stroke: '#141419', strokeWidth: 2 },
          ],
        }),
        makePart('shin_l', L('Хаҥас сотото', 'Голень Л'), 'thigh_l', 0, 16, {
          z: 2, boneLen: 17,
          shapes: [
            { kind: 'rect', x: -4, y: -2, w: 8, h: 17, rx: 3.5, fill: '#572f3b', stroke: '#141419', strokeWidth: 2 },
          ],
        }),
      ],
      keyframes: [
        {
          time: 0, easing: 'easeInOut',
          poses: {
            hips: { x: 64, y: 72, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            torso: { x: 0, y: -6, angle: 4, scaleX: 1, scaleY: 1, opacity: 1 },
            head: { x: 0, y: -26, angle: -2, scaleX: 1, scaleY: 1, opacity: 1 },
            arm_r: { x: 10, y: -20, angle: 28, scaleX: 1, scaleY: 1, opacity: 1 },
            forearm_r: { x: 0, y: 14, angle: -24, scaleX: 1, scaleY: 1, opacity: 1 },
            arm_l: { x: -10, y: -20, angle: -28, scaleX: 1, scaleY: 1, opacity: 1 },
            forearm_l: { x: 0, y: 14, angle: -18, scaleX: 1, scaleY: 1, opacity: 1 },
            thigh_r: { x: 6, y: 4, angle: -26, scaleX: 1, scaleY: 1, opacity: 1 },
            shin_r: { x: 0, y: 16, angle: 16, scaleX: 1, scaleY: 1, opacity: 1 },
            thigh_l: { x: -6, y: 4, angle: 26, scaleX: 1, scaleY: 1, opacity: 1 },
            shin_l: { x: 0, y: 16, angle: 22, scaleX: 1, scaleY: 1, opacity: 1 },
          },
        },
        {
          time: 0.25, easing: 'easeInOut',
          poses: {
            hips: { x: 64, y: 68, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            torso: { x: 0, y: -6, angle: 1, scaleX: 1, scaleY: 1, opacity: 1 },
            head: { x: 0, y: -26, angle: 2, scaleX: 1, scaleY: 1, opacity: 1 },
            arm_r: { x: 10, y: -20, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            forearm_r: { x: 0, y: 14, angle: -14, scaleX: 1, scaleY: 1, opacity: 1 },
            arm_l: { x: -10, y: -20, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            forearm_l: { x: 0, y: 14, angle: -14, scaleX: 1, scaleY: 1, opacity: 1 },
            thigh_r: { x: 6, y: 4, angle: 4, scaleX: 1, scaleY: 1, opacity: 1 },
            shin_r: { x: 0, y: 16, angle: 6, scaleX: 1, scaleY: 1, opacity: 1 },
            thigh_l: { x: -6, y: 4, angle: -8, scaleX: 1, scaleY: 1, opacity: 1 },
            shin_l: { x: 0, y: 16, angle: 34, scaleX: 1, scaleY: 1, opacity: 1 },
          },
        },
        {
          time: 0.5, easing: 'easeInOut',
          poses: {
            hips: { x: 64, y: 72, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            torso: { x: 0, y: -6, angle: 4, scaleX: 1, scaleY: 1, opacity: 1 },
            head: { x: 0, y: -26, angle: -2, scaleX: 1, scaleY: 1, opacity: 1 },
            arm_r: { x: 10, y: -20, angle: -28, scaleX: 1, scaleY: 1, opacity: 1 },
            forearm_r: { x: 0, y: 14, angle: -18, scaleX: 1, scaleY: 1, opacity: 1 },
            arm_l: { x: -10, y: -20, angle: 28, scaleX: 1, scaleY: 1, opacity: 1 },
            forearm_l: { x: 0, y: 14, angle: -24, scaleX: 1, scaleY: 1, opacity: 1 },
            thigh_r: { x: 6, y: 4, angle: 26, scaleX: 1, scaleY: 1, opacity: 1 },
            shin_r: { x: 0, y: 16, angle: 22, scaleX: 1, scaleY: 1, opacity: 1 },
            thigh_l: { x: -6, y: 4, angle: -26, scaleX: 1, scaleY: 1, opacity: 1 },
            shin_l: { x: 0, y: 16, angle: 16, scaleX: 1, scaleY: 1, opacity: 1 },
          },
        },
        {
          time: 0.75, easing: 'easeInOut',
          poses: {
            hips: { x: 64, y: 68, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            torso: { x: 0, y: -6, angle: 1, scaleX: 1, scaleY: 1, opacity: 1 },
            head: { x: 0, y: -26, angle: 2, scaleX: 1, scaleY: 1, opacity: 1 },
            arm_r: { x: 10, y: -20, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            forearm_r: { x: 0, y: 14, angle: -14, scaleX: 1, scaleY: 1, opacity: 1 },
            arm_l: { x: -10, y: -20, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            forearm_l: { x: 0, y: 14, angle: -14, scaleX: 1, scaleY: 1, opacity: 1 },
            thigh_r: { x: 6, y: 4, angle: -8, scaleX: 1, scaleY: 1, opacity: 1 },
            shin_r: { x: 0, y: 16, angle: 34, scaleX: 1, scaleY: 1, opacity: 1 },
            thigh_l: { x: -6, y: 4, angle: 4, scaleX: 1, scaleY: 1, opacity: 1 },
            shin_l: { x: 0, y: 16, angle: 6, scaleX: 1, scaleY: 1, opacity: 1 },
          },
        },
        {
          time: 1.0, easing: 'easeInOut',
          poses: {
            hips: { x: 64, y: 72, angle: 0, scaleX: 1, scaleY: 1, opacity: 1 },
            torso: { x: 0, y: -6, angle: 4, scaleX: 1, scaleY: 1, opacity: 1 },
            head: { x: 0, y: -26, angle: -2, scaleX: 1, scaleY: 1, opacity: 1 },
            arm_r: { x: 10, y: -20, angle: 28, scaleX: 1, scaleY: 1, opacity: 1 },
            forearm_r: { x: 0, y: 14, angle: -24, scaleX: 1, scaleY: 1, opacity: 1 },
            arm_l: { x: -10, y: -20, angle: -28, scaleX: 1, scaleY: 1, opacity: 1 },
            forearm_l: { x: 0, y: 14, angle: -18, scaleX: 1, scaleY: 1, opacity: 1 },
            thigh_r: { x: 6, y: 4, angle: -26, scaleX: 1, scaleY: 1, opacity: 1 },
            shin_r: { x: 0, y: 16, angle: 16, scaleX: 1, scaleY: 1, opacity: 1 },
            thigh_l: { x: -6, y: 4, angle: 26, scaleX: 1, scaleY: 1, opacity: 1 },
            shin_l: { x: 0, y: 16, angle: 22, scaleX: 1, scaleY: 1, opacity: 1 },
          },
        },
      ],
    };
  }

  // Default: Fox (Саһыл · Лисёнок) cutout rig with Bezier morphable tail + walk cycle!
  const tailA = [
    node(0, 0, -2, -8, -14, -14),
    node(-32, -16, -24, -22, -38, -6),
    node(-20, 8, -32, 10, -8, 10),
  ];
  const tailB = [
    node(0, 0, -2, -4, -16, -2),
    node(-34, 4, -26, -6, -36, 14),
    node(-18, 12, -28, 16, -6, 10),
  ];
  return {
    format: VECTOR_FORMAT,
    version: VECTOR_VERSION,
    name: L('Саһыл', 'Лисёнок'),
    width: 128,
    height: 128,
    duration: 0.8,
    loop: true,
    parts: [
      makePart('body', L('Көҥдөйө', 'Туловище'), null, 64, 72, {
        z: 3, boneLen: 22,
        shapes: [
          { kind: 'ellipse', x: 0, y: 0, rx: 18, ry: 14, fill: '#f07c3e', stroke: '#1c2430', strokeWidth: 2.2 },
          { kind: 'ellipse', x: 5, y: 3, rx: 10, ry: 8, fill: '#fff3d4', stroke: 'none', strokeWidth: 0 },
        ],
      }),
      makePart('tail', L('Кутуруга (Безье)', 'Хвост (Безье)'), 'body', -16, 2, {
        z: 1, boneLen: 28,
        shapes: [
          { kind: 'path', nodes: structuredClone(tailA), closed: true, fill: '#f07c3e', stroke: '#1c2430', strokeWidth: 2.2 },
          { kind: 'ellipse', x: -28, y: -9, rx: 7, ry: 5, fill: '#fff3d4', stroke: 'none', strokeWidth: 0 },
        ],
      }),
      makePart('head', L('Төбөтө', 'Голова'), 'body', 14, -14, {
        z: 5, boneLen: 18,
        shapes: [
          { kind: 'poly', points: [{ x: -10, y: -12 }, { x: -14, y: -27 }, { x: -2, y: -16 }], fill: '#f07c3e', stroke: '#1c2430', strokeWidth: 2 },
          { kind: 'poly', points: [{ x: 2, y: -14 }, { x: 10, y: -28 }, { x: 12, y: -12 }], fill: '#f07c3e', stroke: '#1c2430', strokeWidth: 2 },
          { kind: 'ellipse', x: 0, y: -4, rx: 16, ry: 13, fill: '#f07c3e', stroke: '#1c2430', strokeWidth: 2.2 },
          { kind: 'ellipse', x: 10, y: 1, rx: 9, ry: 6, fill: '#fff3d4', stroke: '#1c2430', strokeWidth: 1.6 },
          { kind: 'ellipse', x: 17, y: 0, rx: 3, ry: 2.4, fill: '#141419', stroke: 'none', strokeWidth: 0 },
          { kind: 'ellipse', x: 6, y: -6, rx: 2.6, ry: 2.8, fill: '#141419', stroke: 'none', strokeWidth: 0 },
        ],
      }),
      makePart('leg_fl', L('Ин. хаҥас атах', 'Лапа пер. Л'), 'body', 10, 9, {
        z: 4, boneLen: 18,
        shapes: [
          { kind: 'rect', x: -4, y: -2, w: 8, h: 19, rx: 4, fill: '#d6632a', stroke: '#1c2430', strokeWidth: 2 },
          { kind: 'rect', x: -4, y: 12, w: 8, h: 6, rx: 3, fill: '#202439', stroke: '#1c2430', strokeWidth: 1.6 },
        ],
      }),
      makePart('leg_fr', L('Ин. уҥа атах', 'Лапа пер. П'), 'body', 4, 9, {
        z: 2, boneLen: 18,
        shapes: [
          { kind: 'rect', x: -4, y: -2, w: 8, h: 19, rx: 4, fill: '#b85020', stroke: '#1c2430', strokeWidth: 2 },
          { kind: 'rect', x: -4, y: 12, w: 8, h: 6, rx: 3, fill: '#202439', stroke: '#1c2430', strokeWidth: 1.6 },
        ],
      }),
      makePart('leg_bl', L('Кэн. хаҥас атах', 'Лапа зад. Л'), 'body', -10, 9, {
        z: 4, boneLen: 18,
        shapes: [
          { kind: 'rect', x: -4, y: -2, w: 8, h: 19, rx: 4, fill: '#d6632a', stroke: '#1c2430', strokeWidth: 2 },
          { kind: 'rect', x: -4, y: 12, w: 8, h: 6, rx: 3, fill: '#202439', stroke: '#1c2430', strokeWidth: 1.6 },
        ],
      }),
      makePart('leg_br', L('Кэн. уҥа атах', 'Лапа зад. П'), 'body', -15, 9, {
        z: 2, boneLen: 18,
        shapes: [
          { kind: 'rect', x: -4, y: -2, w: 8, h: 19, rx: 4, fill: '#b85020', stroke: '#1c2430', strokeWidth: 2 },
          { kind: 'rect', x: -4, y: 12, w: 8, h: 6, rx: 3, fill: '#202439', stroke: '#1c2430', strokeWidth: 1.6 },
        ],
      }),
    ],
    keyframes: [
      {
        time: 0, easing: 'easeInOut',
        poses: {
          body: { x: 64, y: 74, angle: -2, scaleX: 1, scaleY: 1, opacity: 1 },
          tail: { x: -16, y: 2, angle: -8, scaleX: 1, scaleY: 1, opacity: 1, morphs: { 0: structuredClone(tailA) } },
          head: { x: 14, y: -14, angle: 4, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_fl: { x: 10, y: 9, angle: -28, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_fr: { x: 4, y: 9, angle: 26, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_bl: { x: -10, y: 9, angle: 26, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_br: { x: -15, y: 9, angle: -24, scaleX: 1, scaleY: 1, opacity: 1 },
        },
      },
      {
        time: 0.4, easing: 'easeInOut',
        poses: {
          body: { x: 64, y: 69, angle: 3, scaleX: 1, scaleY: 1, opacity: 1 },
          tail: { x: -16, y: 2, angle: 12, scaleX: 1, scaleY: 1, opacity: 1, morphs: { 0: structuredClone(tailB) } },
          head: { x: 14, y: -14, angle: -5, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_fl: { x: 10, y: 9, angle: 26, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_fr: { x: 4, y: 9, angle: -28, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_bl: { x: -10, y: 9, angle: -26, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_br: { x: -15, y: 9, angle: 26, scaleX: 1, scaleY: 1, opacity: 1 },
        },
      },
      {
        time: 0.8, easing: 'easeInOut',
        poses: {
          body: { x: 64, y: 74, angle: -2, scaleX: 1, scaleY: 1, opacity: 1 },
          tail: { x: -16, y: 2, angle: -8, scaleX: 1, scaleY: 1, opacity: 1, morphs: { 0: structuredClone(tailA) } },
          head: { x: 14, y: -14, angle: 4, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_fl: { x: 10, y: 9, angle: -28, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_fr: { x: 4, y: 9, angle: 26, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_bl: { x: -10, y: 9, angle: 26, scaleX: 1, scaleY: 1, opacity: 1 },
          leg_br: { x: -15, y: 9, angle: -24, scaleX: 1, scaleY: 1, opacity: 1 },
        },
      },
    ],
  };
}

function fail() { throw new Error('pixelFileError'); }

function checkColor(c, fallback) {
  if (typeof c === 'string' && COLOR_RE.test(c)) return c;
  return fallback;
}

function checkNodes(arr) {
  if (!Array.isArray(arr) || arr.length < 2 || arr.length > MAX_NODES) fail();
  return arr.map(n => {
    if (!n || typeof n !== 'object') fail();
    const x = num(n.x, -2048, 2048, NaN), y = num(n.y, -2048, 2048, NaN);
    if (!Number.isFinite(x) || !Number.isFinite(y)) fail();
    return {
      x, y,
      inX: num(n.inX, -2048, 2048, x), inY: num(n.inY, -2048, 2048, y),
      outX: num(n.outX, -2048, 2048, x), outY: num(n.outY, -2048, 2048, y),
    };
  });
}

function checkShape(s) {
  if (!s || typeof s !== 'object') fail();
  const base = {
    fill: checkColor(s.fill, '#eab64d'),
    stroke: checkColor(s.stroke, '#1c2430'),
    strokeWidth: num(s.strokeWidth, 0, 32, 2),
  };
  if (GRADIENTS.includes(s.gradient) && HEX_RE.test(s.fill2) && base.fill !== 'none') {
    base.gradient = s.gradient;
    base.fill2 = s.fill2;
  }
  const opacity = num(s.opacity, 0, 1, 1);
  if (opacity < 1) base.opacity = opacity;
  if (DASHES.includes(s.dash)) base.dash = s.dash;
  if (s.hidden === true) base.hidden = true;
  if (s.locked === true) base.locked = true;
  if (s.kind === 'rect') {
    return { kind: 'rect', ...base, x: num(s.x, -1024, 1024, 0), y: num(s.y, -1024, 1024, 0), w: num(s.w, 1, 1024, 24), h: num(s.h, 1, 1024, 24), rx: num(s.rx, 0, 128, 0) };
  }
  if (s.kind === 'ellipse') {
    return { kind: 'ellipse', ...base, x: num(s.x, -1024, 1024, 0), y: num(s.y, -1024, 1024, 0), rx: num(s.rx, 1, 1024, 16), ry: num(s.ry, 1, 1024, 16) };
  }
  if (s.kind === 'poly') {
    if (!Array.isArray(s.points) || s.points.length < 3 || s.points.length > MAX_NODES) fail();
    const points = s.points.map(p => ({ x: num(p?.x, -1024, 1024, 0), y: num(p?.y, -1024, 1024, 0) }));
    return { kind: 'poly', ...base, points };
  }
  if (s.kind === 'path') {
    return { kind: 'path', ...base, closed: s.closed !== false, nodes: checkNodes(s.nodes) };
  }
  if (s.kind === 'text') {
    const text = typeof s.text === 'string' ? s.text.slice(0, 120) : 'Текст';
    return {
      kind: 'text', ...base,
      x: num(s.x, -1024, 1024, 0), y: num(s.y, -1024, 1024, 0),
      text: text || ' ',
      fontSize: num(s.fontSize, 6, 128, 16),
      fontFamily: TEXT_FONTS.includes(s.fontFamily) ? s.fontFamily : 'sans',
      bold: s.bold === true,
      italic: s.italic === true,
    };
  }
  fail();
}

export function encodeVector(doc) {
  return JSON.stringify(doc, null, 2);
}

export function readVector(text) {
  if (typeof text !== 'string' || text.length > 2 * 1024 * 1024) fail();
  let raw;
  try { raw = JSON.parse(text); } catch { fail(); }
  if (!raw || typeof raw !== 'object' || raw.format !== VECTOR_FORMAT || raw.version !== VECTOR_VERSION) fail();
  const width = Math.round(num(raw.width, 16, 256, NaN));
  const height = Math.round(num(raw.height, 16, 256, NaN));
  const duration = num(raw.duration, 0.1, 30, NaN);
  if (!Number.isFinite(width) || !Number.isFinite(height) || !Number.isFinite(duration)) fail();
  if (!Array.isArray(raw.parts) || raw.parts.length < 1 || raw.parts.length > MAX_PARTS) fail();

  const ids = new Set();
  const parts = raw.parts.map(p => {
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || !ID_RE.test(p.id) || ids.has(p.id)) fail();
    ids.add(p.id);
    if (!Array.isArray(p.shapes) || p.shapes.length > MAX_SHAPES) fail();
    return {
      id: p.id,
      name: typeof p.name === 'string' && p.name.trim() ? p.name.trim().slice(0, 32) : p.id,
      parent: p.parent == null ? null : (typeof p.parent === 'string' && ID_RE.test(p.parent) ? p.parent : fail()),
      x: num(p.x, -1024, 1024, 0),
      y: num(p.y, -1024, 1024, 0),
      angle: num(p.angle, -3600, 3600, 0),
      scaleX: num(p.scaleX, 0.05, 8, 1),
      scaleY: num(p.scaleY, 0.05, 8, 1),
      opacity: num(p.opacity, 0, 1, 1),
      z: Math.round(num(p.z, -100, 100, 0)),
      boneLen: num(p.boneLen, 4, 256, 18),
      shapes: p.shapes.map(checkShape),
    };
  });
  // Verify parent references exist and contain no cycles.
  const byId = new Map(parts.map(p => [p.id, p]));
  for (const p of parts) {
    if (p.parent && !byId.has(p.parent)) fail();
    const seen = new Set([p.id]);
    let cur = p.parent;
    while (cur) {
      if (seen.has(cur)) fail();
      seen.add(cur);
      cur = byId.get(cur)?.parent;
    }
  }
  if (!Array.isArray(raw.keyframes) || raw.keyframes.length < 1 || raw.keyframes.length > MAX_KEYFRAMES) fail();
  const keyframes = raw.keyframes.map(kf => {
    if (!kf || typeof kf !== 'object' || !kf.poses || typeof kf.poses !== 'object') fail();
    const time = num(kf.time, 0, duration, NaN);
    if (!Number.isFinite(time)) fail();
    const easing = EASINGS.includes(kf.easing) ? kf.easing : 'linear';
    const poses = {};
    for (const [pid, pose] of Object.entries(kf.poses)) {
      if (!byId.has(pid) || !pose || typeof pose !== 'object') continue;
      const entry = {
        x: num(pose.x, -1024, 1024, byId.get(pid).x),
        y: num(pose.y, -1024, 1024, byId.get(pid).y),
        angle: num(pose.angle, -3600, 3600, 0),
        scaleX: num(pose.scaleX, 0.05, 8, 1),
        scaleY: num(pose.scaleY, 0.05, 8, 1),
        opacity: num(pose.opacity, 0, 1, 1),
      };
      if (pose.morphs && typeof pose.morphs === 'object') {
        const morphs = {};
        for (const [si, nodes] of Object.entries(pose.morphs)) {
          const idx = Number(si);
          if (Number.isInteger(idx) && idx >= 0 && idx < byId.get(pid).shapes.length) {
            morphs[idx] = checkNodes(nodes);
          }
        }
        if (Object.keys(morphs).length) entry.morphs = morphs;
      }
      poses[pid] = entry;
    }
    return { time, easing, poses };
  }).sort((a, b) => a.time - b.time);

  return {
    format: VECTOR_FORMAT,
    version: VECTOR_VERSION,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim().slice(0, 32) : 'Вектор',
    width,
    height,
    duration,
    loop: raw.loop !== false,
    parts,
    keyframes,
  };
}

export function exportSvg(doc, evaluated) {
  const f = n => Math.round(n * 100) / 100;
  const sorted = [...doc.parts].sort((a, b) => a.z - b.z);
  const defs = [];
  const groups = sorted.map(part => {
    const st = evaluated.get(part.id);
    if (!st) return '';
    const [a, b, c, d, tx, ty] = st.world;
    const shapes = part.shapes.map((s, idx) => {
      if (s.hidden) return '';
      let fill = s.fill;
      if (s.gradient && s.fill2 && s.fill !== 'none') {
        const gid = `g_${part.id}_${idx}`;
        const stops = `<stop offset="0" stop-color="${s.fill}"/><stop offset="1" stop-color="${s.fill2}"/>`;
        defs.push(s.gradient === 'radial'
          ? `<radialGradient id="${gid}">${stops}</radialGradient>`
          : `<linearGradient id="${gid}" x1="0" y1="0" x2="${s.gradient === 'vertical' ? 0 : 1}" y2="${s.gradient === 'horizontal' ? 0 : 1}">${stops}</linearGradient>`);
        fill = `url(#${gid})`;
      }
      const dashAttr = s.dash === 'dashed' ? ' stroke-dasharray="6 4"' : s.dash === 'dotted' ? ' stroke-dasharray="2 3"' : '';
      const attrs = `fill="${fill}" stroke="${s.stroke}" stroke-width="${f(s.strokeWidth)}" stroke-linejoin="round" stroke-linecap="round"`
        + dashAttr + (s.opacity < 1 ? ` opacity="${f(s.opacity)}"` : '');
      if (s.kind === 'rect') {
        return `    <rect x="${f(s.x)}" y="${f(s.y)}" width="${f(s.w)}" height="${f(s.h)}" rx="${f(s.rx || 0)}" ${attrs}/>`;
      }
      if (s.kind === 'ellipse') {
        return `    <ellipse cx="${f(s.x)}" cy="${f(s.y)}" rx="${f(s.rx)}" ry="${f(s.ry)}" ${attrs}/>`;
      }
      if (s.kind === 'poly') {
        const pts = s.points.map(p => `${f(p.x)},${f(p.y)}`).join(' ');
        return `    <polygon points="${pts}" ${attrs}/>`;
      }
      if (s.kind === 'path') {
        const nodes = st.morphs?.[idx] ?? s.nodes;
        return `    <path d="${nodesToSvgPath(nodes, s.closed)}" ${attrs}/>`;
      }
      if (s.kind === 'text') {
        const esc = String(s.text ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
        const fam = textFontCss(s.fontFamily).replace(/"/g, '&apos;');
        const style = `font-family="${fam}" font-size="${f(s.fontSize || 16)}"`
          + (s.bold ? ' font-weight="700"' : '') + (s.italic ? ' font-style="italic"' : '');
        return `    <text x="${f(s.x)}" y="${f(s.y)}" ${style} ${attrs}>${esc}</text>`;
      }
      return '';
    }).filter(Boolean).join('\n');
    return `  <g id="${part.id}" opacity="${f(st.opacity)}" transform="matrix(${f(a)} ${f(b)} ${f(c)} ${f(d)} ${f(tx)} ${f(ty)})">\n${shapes}\n  </g>`;
  }).filter(Boolean).join('\n');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${doc.width} ${doc.height}" width="${doc.width}" height="${doc.height}">\n${defs.length ? '  <defs>' + defs.join('') + '</defs>\n' : ''}${groups}\n</svg>\n`;
}

// Compute local bounding box of any vector shape (used for shape-select gizmo & corner resize).
export function shapeBounds(s, morphNodes) {
  if (!s) return null;
  if (s.kind === 'rect') return { x: s.x, y: s.y, w: s.w, h: s.h };
  if (s.kind === 'ellipse') return { x: s.x - s.rx, y: s.y - s.ry, w: s.rx * 2, h: s.ry * 2 };
  if (s.kind === 'text') {
    const fs = s.fontSize || 16;
    const len = Math.max(1, Array.from(String(s.text || '')).length);
    const k = s.fontFamily === 'mono' ? 0.62 : 0.58;
    const w = Math.max(fs * 0.7, len * fs * k * (s.bold ? 1.06 : 1));
    return { x: s.x, y: s.y - fs * 0.85, w, h: fs * 1.15 };
  }
  const pts = s.kind === 'poly' ? s.points : (morphNodes ?? s.nodes);
  if (!pts?.length) return null;
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x; if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y; if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, w: Math.max(2, maxX - minX), h: Math.max(2, maxY - minY) };
}

export function translateShape(s, dx, dy) {
  if (s.kind === 'rect' || s.kind === 'ellipse' || s.kind === 'text') { s.x += dx; s.y += dy; return; }
  if (s.kind === 'poly') { for (const p of s.points) { p.x += dx; p.y += dy; } return; }
  if (s.kind === 'path') {
    for (const n of s.nodes) { n.x += dx; n.y += dy; n.inX += dx; n.inY += dy; n.outX += dx; n.outY += dy; }
  }
}

export function scaleShapeFromBounds(s, orig, next) {
  const sx = Math.max(0.08, next.w / Math.max(1, orig.w));
  const sy = Math.max(0.08, next.h / Math.max(1, orig.h));
  const mx = v => next.x + (v - orig.x) * sx;
  const my = v => next.y + (v - orig.y) * sy;
  if (s.kind === 'rect') {
    s.x = next.x; s.y = next.y; s.w = Math.max(2, next.w); s.h = Math.max(2, next.h);
  } else if (s.kind === 'ellipse') {
    s.x = next.x + next.w / 2; s.y = next.y + next.h / 2;
    s.rx = Math.max(1, next.w / 2); s.ry = Math.max(1, next.h / 2);
  } else if (s.kind === 'text') {
    s.x = next.x;
    s.fontSize = Math.max(6, Math.min(128, Math.round((s.fontSize || 16) * sy * 10) / 10));
    s.y = next.y + s.fontSize * 0.85;
  } else if (s.kind === 'poly') {
    for (const p of s.points) { p.x = mx(p.x); p.y = my(p.y); }
  } else if (s.kind === 'path') {
    for (const n of s.nodes) {
      n.x = mx(n.x); n.y = my(n.y);
      n.inX = mx(n.inX); n.inY = my(n.inY);
      n.outX = mx(n.outX); n.outY = my(n.outY);
    }
  }
}

// Exact De Casteljau midpoint subdivision of a cubic Bezier segment (index i -> next).
export function subdivideBezierSegment(nodes, segIdx) {
  if (!Array.isArray(nodes) || nodes.length < 2 || nodes.length >= MAX_NODES) return null;
  const nextIdx = (segIdx + 1) % nodes.length;
  const a = nodes[segIdx], b = nodes[nextIdx];
  const m = (p, q) => (p + q) / 2;
  const p01x = m(a.x, a.outX), p01y = m(a.y, a.outY);
  const p12x = m(a.outX, b.inX), p12y = m(a.outY, b.inY);
  const p23x = m(b.inX, b.x), p23y = m(b.inY, b.y);
  const p012x = m(p01x, p12x), p012y = m(p01y, p12y);
  const p123x = m(p12x, p23x), p123y = m(p12y, p23y);
  const midX = m(p012x, p123x), midY = m(p012y, p123y);
  const copy = structuredClone(nodes);
  copy[segIdx].outX = p01x; copy[segIdx].outY = p01y;
  copy[nextIdx].inX = p23x; copy[nextIdx].inY = p23y;
  const inserted = { x: midX, y: midY, inX: p012x, inY: p012y, outX: p123x, outY: p123y };
  copy.splice(segIdx + 1, 0, inserted);
  return copy;
}

// Duplicate a body part (optionally mirrored horizontally for instant Left <-> Right limbs).
export function cloneBodyPart(doc, partId, { mirror = false, suffix = '' } = {}) {
  const src = doc.parts.find(p => p.id === partId);
  if (!src || doc.parts.length >= MAX_PARTS) return null;
  const id = 'part_' + (doc.parts.length + 1) + '_' + Math.random().toString(16).slice(2, 5);
  const copy = structuredClone(src);
  copy.id = id;
  copy.name = (src.name + (suffix || (mirror ? ' ↔' : ' 2'))).slice(0, 32);
  copy.z = Math.max(-20, Math.min(40, src.z + (mirror ? -1 : 1)));
  if (mirror) {
    copy.x = src.parent ? -src.x : doc.width - src.x;
    copy.angle = -(src.angle ?? 0);
    for (const s of copy.shapes) {
      if (s.kind === 'rect') s.x = -(s.x + s.w);
      else if (s.kind === 'ellipse' || s.kind === 'text') s.x = -s.x;
      else if (s.kind === 'poly') { for (const p of s.points) p.x = -p.x; }
      else if (s.kind === 'path') {
        for (const n of s.nodes) { n.x = -n.x; n.inX = -n.inX; n.outX = -n.outX; }
      }
    }
  } else {
    copy.x += 6;
    copy.y += 4;
  }
  doc.parts.push(copy);
  for (const kf of doc.keyframes) {
    const sp = kf.poses?.[partId];
    if (sp) {
      const cp = structuredClone(sp);
      if (mirror) { cp.x = src.parent ? -sp.x : doc.width - sp.x; cp.angle = -sp.angle; }
      else { cp.x += 6; cp.y += 4; }
      delete cp.morphs;
      kf.poses[id] = cp;
    }
  }
  return copy;
}

// One-click animation action presets for any character rig (Idle, Walk, Jump, Wave).
export function applyActionPreset(doc, action = 'walk') {
  const byId = new Map(doc.parts.map(p => [p.id, p]));
  const baseOf = () => {
    const map = {};
    for (const p of doc.parts) {
      map[p.id] = { x: p.x, y: p.y, angle: p.angle ?? 0, scaleX: p.scaleX ?? 1, scaleY: p.scaleY ?? 1, opacity: p.opacity ?? 1 };
    }
    return map;
  };
  const patch = (mods = {}) => {
    const poses = baseOf();
    for (const [id, d] of Object.entries(mods)) {
      if (!poses[id]) continue;
      if (d.dx) poses[id].x += d.dx;
      if (d.dy) poses[id].y += d.dy;
      if (d.angle != null) poses[id].angle = d.angle;
      if (d.sx != null) poses[id].scaleX = d.sx;
      if (d.sy != null) poses[id].scaleY = d.sy;
    }
    return poses;
  };
  const root = doc.parts.find(p => !p.parent)?.id;

  if (action === 'idle') {
    doc.duration = 1.2; doc.loop = true;
    const p0 = patch({ [root]: { dy: 0 }, torso: { angle: 1 }, head: { angle: 2 }, tail: { angle: -6 }, arm_r: { angle: 8 }, arm_l: { angle: -8 }, wing: { angle: -4 } });
    const p1 = patch({ [root]: { dy: 3, sx: 1.03, sy: 0.97 }, torso: { angle: -1 }, head: { angle: -3 }, tail: { angle: 10 }, arm_r: { angle: 14 }, arm_l: { angle: -14 }, wing: { angle: 6 } });
    doc.keyframes = [
      { time: 0, easing: 'easeInOut', poses: p0 },
      { time: 0.6, easing: 'easeInOut', poses: p1 },
      { time: 1.2, easing: 'easeInOut', poses: structuredClone(p0) },
    ];
    return;
  }

  if (action === 'jump') {
    doc.duration = 0.8; doc.loop = true;
    const crouch = patch({
      [root]: { dy: 10, sx: 1.1, sy: 0.88 }, torso: { angle: 10 }, head: { angle: -8 },
      arm_r: { angle: 42 }, forearm_r: { angle: -30 }, arm_l: { angle: 34 }, forearm_l: { angle: -24 },
      thigh_r: { angle: -40 }, shin_r: { angle: 58 }, thigh_l: { angle: -34 }, shin_l: { angle: 54 },
      leg_fl: { angle: 28 }, leg_fr: { angle: 24 }, leg_bl: { angle: -28 }, leg_br: { angle: -24 },
      tail: { angle: 18 }, wing: { angle: 22 },
    });
    const air = patch({
      [root]: { dy: -18, sx: 0.92, sy: 1.1 }, torso: { angle: -6 }, head: { angle: 6 },
      arm_r: { angle: -125 }, forearm_r: { angle: -18 }, arm_l: { angle: -115 }, forearm_l: { angle: -15 },
      thigh_r: { angle: -18 }, shin_r: { angle: 24 }, thigh_l: { angle: 22 }, shin_l: { angle: 30 },
      leg_fl: { angle: -42 }, leg_fr: { angle: -30 }, leg_bl: { angle: 42 }, leg_br: { angle: 34 },
      tail: { angle: -26 }, wing: { angle: -32 },
    });
    doc.keyframes = [
      { time: 0, easing: 'easeOut', poses: crouch },
      { time: 0.35, easing: 'easeIn', poses: air },
      { time: 0.8, easing: 'bounce', poses: structuredClone(crouch) },
    ];
    return;
  }

  if (action === 'wave') {
    doc.duration = 0.9; doc.loop = true;
    const a = patch({
      [root]: { dy: 0 }, torso: { angle: -4 }, head: { angle: 8 },
      arm_r: { angle: -135 }, forearm_r: { angle: -38 }, arm_l: { angle: 12 },
      leg_fl: { angle: -115 }, tail: { angle: -22 }, wing: { angle: -28 },
    });
    const b = patch({
      [root]: { dy: -2 }, torso: { angle: 4 }, head: { angle: -6 },
      arm_r: { angle: -145 }, forearm_r: { angle: 24 }, arm_l: { angle: 16 },
      leg_fl: { angle: -82 }, tail: { angle: 24 }, wing: { angle: 18 },
    });
    doc.keyframes = [
      { time: 0, easing: 'easeInOut', poses: a },
      { time: 0.45, easing: 'easeInOut', poses: b },
      { time: 0.9, easing: 'easeInOut', poses: structuredClone(a) },
    ];
    return;
  }

  // Default 'walk': restore built-in preset walk cycle if matching, else generic energetic walk
  if (byId.has('hips') && byId.has('thigh_r')) {
    const p = presetRig('hero');
    doc.duration = p.duration; doc.loop = true; doc.keyframes = p.keyframes;
  } else if (byId.has('leg_fl') && byId.has('tail')) {
    const p = presetRig('fox');
    doc.duration = p.duration; doc.loop = true; doc.keyframes = p.keyframes;
  } else if (byId.has('wing')) {
    const p = presetRig('bird');
    doc.duration = p.duration; doc.loop = true; doc.keyframes = p.keyframes;
  } else {
    doc.duration = 0.8; doc.loop = true;
    const p0 = patch({ [root]: { dy: 0, angle: -6 } });
    const p1 = patch({ [root]: { dy: -8, angle: 6 } });
    doc.keyframes = [
      { time: 0, easing: 'easeInOut', poses: p0 },
      { time: 0.4, easing: 'easeInOut', poses: p1 },
      { time: 0.8, easing: 'easeInOut', poses: structuredClone(p0) },
    ];
  }
}
