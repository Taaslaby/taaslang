// Real 2D Vector + Cutout Rig studio:
//   Draw    - multi-select + marquee, smart alignment guides, Pen with live rubber-band
//             preview, Pencil, Line, Primitives, Vector Text, Fill Bucket, Eyedropper,
//             Boolean operations (Union/Subtract/Intersect), Alignment, Bezier Nodes,
//             SVG import/export, gradients, dashes, opacity, layer visibility/lock & joints.
//   Animate - poses, keyframes, FK/IK limbs, Bezier curve morphing, action presets & bake.
import {
  DASHES, EASINGS, GRADIENTS, MAX_KEYFRAMES, MAX_PARTS, TEXT_FONTS,
  applyActionPreset, cloneBodyPart, cloneDoc, encodeVector, exportSvg,
  node, presetRig, readVector, shapeBounds, starPoints,
} from './model.js';
import { applyMat, basePose, evaluatePoses, invertMat, poseFromKeyframes, solveChainIK } from './engine.js';
import { bakeVectorFrames, hitBezierSegment, hitVector, renderSinglePng, renderStage, stageCamera } from './render.js';
import { booleanShapes } from './boolean-ops.js';
import { importSvg } from './svg-import.js';
import * as ops from './shape-ops.js';
import { download } from '../ui/download.js';
import { el } from '../pixel/view.js';

const RAD = 180 / Math.PI;
const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const r1 = n => Math.round(n * 10) / 10;
const signed = n => (n > 0 ? '+' : '') + n;

const SWATCHES = [
  '#1c2430', '#485468', '#8c99ad', '#fff3d4', '#ffffff', '#7b4353', '#b85020', '#f07c3e',
  '#ca3b50', '#f87561', '#eab64d', '#ffd978', '#2e9d68', '#47d4bc', '#3665c6', '#5caff8',
];
// null is a divider in the tool rail.
const TOOLS = {
  draw: [
    ['shape', 'V'], ['nodes', 'A'], null,
    ['pen', 'P'], ['pencil', 'B'], ['line', 'L'],
    ['rect', 'R'], ['ellipse', 'O'], ['poly', 'S'], ['text', 'T'], null,
    ['fill', 'U'], ['pick', 'I'], ['pivot', 'X'],
  ],
  anim: [['fk', 'F'], ['ik', 'K'], ['morph', 'M']],
};
const DRAG_SHAPES = ['pencil', 'line', 'rect', 'ellipse', 'poly'];

const ICONS = {
  shape: 'M5 3l13 8-6 1.5L9.5 19Z',
  nodes: 'M4 18Q12 4 20 18 M3 16h4v4H3Z M10 7h4v4h-4Z M17 16h4v4h-4Z',
  pen: 'M12 19l7-7 3 3-7 7-3-3Z M18 13l-1.5-7.5L2 2l3.5 14.5L13 18l5-5Z M2 2l7.5 7.5',
  pencil: 'M4 16 16 4l4 4L8 20H4Z M13 7l4 4',
  line: 'M5 19 19 5 M3 17h4v4H3Z M17 3h4v4h-4Z',
  rect: 'M4 6h16v12H4Z',
  ellipse: 'M12 5a8 7 0 1 0 0 14 8 7 0 1 0 0-14Z',
  poly: 'M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9Z',
  text: 'M5 6V4h14v2 M12 4v16 M9 20h6',
  fill: 'M3 13 13 3l7 7-10 10Z M6 3l7 7 M4 13h12 M20 15q-4 5 0 6 4-1 0-6Z',
  pick: 'm4 20 1-5L16 4q2-2 4 0t0 4L9 19Z M11 6l7 7',
  pivot: 'M12 7a5 5 0 1 0 0 10 5 5 0 1 0 0-10Z M12 2v6 M12 16v6 M2 12h6 M16 12h6',
  fk: 'M12 4a8 8 0 1 1-7.4 5 M4 4v5h5 M12 12l5-3',
  ik: 'M6 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M12 12a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M18 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z M7.5 14.5l3-3 M13.5 8.5l3-3',
  morph: 'M3 15q4-9 9-4t9-4 M3 20q4-5 9-2t9-3',
  undo: 'M9 5 3 11l6 6 M4 11h10q6 0 6 7',
  redo: 'M15 5l6 6-6 6 M20 11H10q-6 0-6 7',
  grid: 'M3 3h18v18H3Z M9 3v18 M15 3v18 M3 9h18 M3 15h18',
  snap: 'M6 4v8a6 6 0 0 0 12 0V4 M4 4h4v3H4Z M16 4h4v3h-4Z',
  swap: 'M7 7h11l-3-3 M17 17H6l3 3',
  eye: 'M2 12Q12 3 22 12 12 21 2 12Z M12 9a3 3 0 1 0 0 6 3 3 0 1 0 0-6Z',
  eyeOff: 'M3 3l18 18 M5 8Q12 4 21 12 M3 12q4 5 10 6',
  lock: 'M6 11h12v9H6Z M8 11V8a4 4 0 0 1 8 0v3',
  unlock: 'M6 11h12v9H6Z M8 11V8a4 4 0 0 1 7.6-1.6',
  up: 'M12 19V5 M6 11l6-6 6 6',
  down: 'M12 5v14 M6 13l6 6 6-6',
  copy: 'M8 8h12v12H8Z M4 15V4h11',
  flipH: 'M12 3v18 M3 18h5V6Z M21 18h-5V6Z',
  flipV: 'M3 12h18 M6 3v5h12Z M6 21v-5h12Z',
  cut: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z M8.5 7.5 20 19 M8.5 16.5 20 5',
  trash: 'M4 6h16 M6 6l1 15h10l1-15 M9 6V3h6v3',
  prev: 'M18 5v14l-9-7Z M6 5v14',
  next: 'M6 5v14l9-7Z M18 5v14',
  alignL: 'M4 3v18 M8 6h11v4H8Z M8 14h7v4H8Z',
  alignCH: 'M12 3v18 M5 6h14v4H5Z M7 14h10v4H7Z',
  alignR: 'M20 3v18 M5 6h11v4H5Z M9 14h7v4H9Z',
  alignT: 'M3 4h18 M6 8v11h4V8Z M14 8v7h4V8Z',
  alignCV: 'M3 12h18 M6 5v14h4V5Z M14 7v10h4V7Z',
  alignB: 'M3 20h18 M6 5v11h4V5Z M14 9v7h4V9Z',
  union: 'M4 4h10v10H4Z M10 10h10v10H10Z',
  sub: 'M4 4h10v10H4Z M10 10h10v10H10Z M10 10l10 10',
  inter: 'M4 4h10v10H4Z M10 10h10v10H10Z M10 10h4v4h-4Z',
};

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', ICONS[name]);
  svg.append(p);
  return svg;
}

export function mountVectorEditor(host, { t, stem, run, save, saveAnimation, saveVector, sendToPixel, finish, onDirty,
  initialVector = null, editingAnim = null, hasSource = false }) {
  const curLang = () => (typeof document !== 'undefined' && document.documentElement.lang === 'ru' ? 'ru' : 'sah');
  let doc = initialVector ? readVector(initialVector) : presetRig('fox', curLang());
  let currentAnim = editingAnim ?? null;
  let history = [cloneDoc(doc)], histIdx = 0, dirty = false;
  let ws = 'draw', tool = 'shape';
  const lastTool = { draw: 'shape', anim: 'fk' };
  let time = 0, playing = false, raf = 0, lastAt = 0;
  let showSkeleton = true, showGrid = false, smartSnap = true, onion = false, autoKey = true;
  let zoom = 1, panX = 0, panY = 0, spaceDown = false, spaceUsed = false;
  let selectedPartId = doc.parts[0]?.id ?? null, selectedShapeIdx = 0, selectedNodeIdx = -1;
  let selectedShapes = new Set(doc.parts[0]?.shapes.length ? [0] : []);
  let hoveredPartId = null, hoveredShapeIdx = null;
  let livePoses = poseFromKeyframes(doc, 0);
  let fillColor = '#eab64d', strokeColor = '#1c2430', strokeWidth = 2;
  let bakeSize = 64, bakeFrames = 8;
  let drag = null, draftPath = null, penCursor = null, draftShape = null, draftStroke = null;
  let marquee = null, smartGuides = null, liveBadge = null;
  let clipboard = null;
  let lastCam = { scale: 2, ox: 0, oy: 0 };

  const setDirty = v => { dirty = v; onDirty?.(v); };
  const showStatus = (text, isErr = false) => {
    const status = document.getElementById('px-status');
    if (!status) return;
    status.textContent = text;
    status.toggleAttribute('data-error', isErr);
  };

  // ---------- small DOM helpers ----------
  const btn = (id, cls, { text, glyph, tip, toggle } = {}) => {
    const b = el('button', 'ui-btn ui-btn--compact ' + cls);
    b.type = 'button';
    if (id) b.id = id;
    if (glyph) b.append(icon(glyph));
    if (text) b.append(el('span', '', text));
    if (tip) { b.title = tip; if (!text) b.setAttribute('aria-label', tip); }
    if (toggle != null) { b.classList.add('ui-btn--toggle'); b.setAttribute('aria-pressed', String(toggle)); }
    return b;
  };
  const quiet = (id, opts) => btn(id, 'ui-btn--quiet', opts);
  const press = (b, on) => b.setAttribute('aria-pressed', String(on));
  const numField = (id, label, min, max, step = 1) => {
    const wrap = el('label', 'vec-num-field');
    const input = el('input', 'ui-field');
    input.id = id; input.type = 'number'; input.min = min; input.max = max; input.step = step;
    wrap.append(el('span', '', label), input);
    return { wrap, input };
  };
  const slider = (id, label, min, max) => {
    const wrap = el('label', 'vec-slider-row');
    const out = el('output');
    const input = el('input', 'vec-range');
    input.id = id; input.type = 'range'; input.min = min; input.max = max; input.step = 1;
    const head = el('div', 'px-line');
    head.append(el('span', '', label), out);
    wrap.append(head, input);
    return { wrap, input, out };
  };
  const select = (id, cls, label, options) => {
    const s = el('select', 'ui-field ' + cls);
    s.id = id; s.title = label; s.setAttribute('aria-label', label);
    for (const [value, text] of options) s.append(new Option(text, value));
    return s;
  };
  const step = n => el('b', 'vec-step', String(n));

  // ---------- layout ----------
  host.replaceChildren();
  const wrap = el('div', 'vec-studio');
  const top = el('div', 'vec-top');

  const wsBar = el('div', 'vec-ws');
  wsBar.setAttribute('role', 'tablist');
  const wsDraw = btn('vec-ws-draw', '', { text: t('vecWsDraw'), tip: t('vecWsDrawTip') + ' (1)', toggle: true });
  const wsAnim = btn('vec-ws-anim', '', { text: t('vecWsAnim'), tip: t('vecWsAnimTip') + ' (2)', toggle: false });
  wsDraw.prepend(step(1)); wsAnim.prepend(step(2));
  wsBar.append(wsDraw, wsAnim);

  const rigSelect = select('vec-rig-preset', 'vec-select', t('vecRigPreset'), [
    ['fox', t('vecRigFox')], ['hero', t('vecRigHero')], ['bird', t('vecRigBird')], ['blank', t('vecRigBlank')]]);
  const actSelect = select('vec-action-preset', 'vec-act-select', t('vecAction'), [
    ['walk', t('vecActWalk')], ['idle', t('vecActIdle')], ['jump', t('vecActJump')], ['wave', t('vecActWave')]]);
  const undoBtn = quiet('vec-undo', { glyph: 'undo', tip: t('pixelUndo') + ' (Ctrl+Z)' });
  const redoBtn = quiet('vec-redo', { glyph: 'redo', tip: t('pixelRedo') + ' (Ctrl+Y)' });
  const skelBtn = quiet('vec-skeleton', { text: t('vecSkeleton'), toggle: true });
  const onionBtn = quiet('vec-onion', { text: t('animOnion'), tip: t('animOnionTip'), toggle: false });
  const gridBtn = quiet('vec-grid', { glyph: 'grid', tip: t('pixelGrid') + ' (G)', toggle: false });
  const snapBtn = quiet('vec-snap', { glyph: 'snap', tip: t('vecSnap'), toggle: true });
  const zoomOutBtn = quiet('vec-zoom-out', { text: '−', tip: t('pixelZoomOut') });
  const zoomFitBtn = quiet('vec-zoom-fit', { text: '100%', tip: t('pixelFit') });
  const zoomInBtn = quiet('vec-zoom-in', { text: '+', tip: t('pixelZoomIn') });

  const help = el('details', 'vec-menu vec-help');
  const helpSummary = el('summary', 'ui-btn ui-btn--compact ui-btn--quiet', '?');
  helpSummary.title = t('vecHelp');
  const helpPop = el('div', 'vec-menu-pop');
  helpPop.append(el('strong', '', t('vecHelp')));
  for (const [keys, key] of [
    ['1 · 2', 'vecHelpWs'], ['V A P B L R O S T U I X', 'vecHelpDrawTools'], ['F K M', 'vecHelpAnimTools'],
    ['Space', 'vecHelpSpace'], ['Shift', 'vecHelpShift'], ['Alt', 'vecHelpAlt'],
    ['← ↑ → ↓', 'vecHelpNudge'], ['[ · ]', 'vecHelpOrder'], ['Ctrl+A · C · V · D · S', 'vecHelpCopy'],
    ['Del', 'vecHelpDelete'], [', · .', 'vecHelpKeys'], ['Enter · Esc', 'vecHelpPen'],
  ]) {
    const row = el('div', 'vec-help-row');
    row.append(el('kbd', '', keys), el('span', '', t(key)));
    helpPop.append(row);
  }
  help.append(helpSummary, helpPop);

  const sizeSel = select('vec-bake-size', 'vec-mini-select', t('pixelSize'), [32, 48, 64, 96, 128].map(s => [String(s), s + ' px']));
  sizeSel.value = '64';
  const framesWrap = el('label', 'px-tl-field');
  const framesInput = el('input', 'ui-field vec-mini-num');
  framesInput.id = 'vec-bake-frames'; framesInput.type = 'number'; framesInput.min = 2; framesInput.max = 24; framesInput.value = '8';
  framesInput.title = t('vecBakeFrames');
  framesWrap.append(framesInput, el('span', '', t('vecFramesShort')));
  const toPixelBtn = quiet('vec-to-pixel', { text: '→ ' + t('editorModePixel') });
  const exportMenu = el('details', 'vec-menu');
  const exportPop = el('div', 'vec-menu-pop');
  const svgFileInput = el('input');
  svgFileInput.type = 'file'; svgFileInput.accept = '.svg,.taasvec'; svgFileInput.hidden = true;
  const importSvgBtn = quiet('vec-import-svg', { text: '↑ ' + t('vecImportSvg') });
  const savePngBtn = quiet('vec-save-png', { text: t('vecSavePng') });
  const svgBtn = quiet('vec-export-svg', { text: '↓ SVG' });
  const fileBtn = quiet('vec-export-file', { text: '↓ .taasvec' });
  exportPop.append(importSvgBtn, savePngBtn, svgBtn, fileBtn);
  exportMenu.append(el('summary', 'ui-btn ui-btn--compact ui-btn--quiet', t('vecExport') + ' ▾'), exportPop);
  const bakeBtn = btn('vec-bake-anim', 'ui-btn--primary', { text: t('vecBakeAnim') });
  bakeBtn.prepend(step(3));

  top.append(wsBar, rigSelect, actSelect, undoBtn, redoBtn, skelBtn, onionBtn, gridBtn, snapBtn,
    zoomOutBtn, zoomFitBtn, zoomInBtn, help, el('span', 'px-space'),
    sizeSel, framesWrap, toPixelBtn, exportMenu, svgFileInput, bakeBtn);

  const body = el('div', 'vec-body');
  const toolsRail = el('div', 'vec-tools');
  const toolButtons = new Map();
  for (const [space, list] of Object.entries(TOOLS)) {
    for (const item of list) {
      if (!item) { const hr = el('hr', 'vec-tool-sep'); hr.dataset.ws = space; toolsRail.append(hr); continue; }
      const [id, key] = item;
      const b = btn('', '', { glyph: id, text: t('vecTool_' + id), tip: t('vecHint_' + id) + ' (' + key + ')', toggle: false });
      b.dataset.vecTool = id; b.dataset.ws = space;
      b.append(el('kbd', 'vec-kbd', key));
      b.onclick = () => setTool(id);
      toolsRail.append(b);
      toolButtons.set(id, b);
    }
  }
  const penFinish = btn('vec-pen-done', 'ui-btn--primary', { text: '✓ ' + t('vecPenDone') });
  penFinish.hidden = true;
  toolsRail.append(penFinish);

  const centre = el('div', 'vec-centre');
  const stageWrap = el('div', 'vec-stage-wrap');
  const hintBar = el('div', 'vec-hint');
  hintBar.id = 'vec-hint';
  const canvas = el('canvas', 'vec-canvas');
  canvas.id = 'vec-canvas'; canvas.tabIndex = 0;
  stageWrap.append(canvas, hintBar);
  const ctx = canvas.getContext('2d');

  const tl = el('div', 'vec-timeline');
  const tlTop = el('div', 'vec-tl-row');
  const playBtn = quiet('vec-play', { text: '▶', tip: t('animPlay') + ' (Space)' });
  const prevKfBtn = quiet('vec-prev-kf', { glyph: 'prev', tip: t('vecPrevKey') + ' (,)' });
  const nextKfBtn = quiet('vec-next-kf', { glyph: 'next', tip: t('vecNextKey') + ' (.)' });
  const timeRead = el('span', 'vec-time');
  const autoKeyBtn = quiet('vec-autokey', { text: '● ' + t('vecAutoKey'), tip: t('vecAutoKeyTip'), toggle: true });
  const addKfBtn = btn('vec-add-kf', 'ui-btn--primary', { text: '+ ' + t('vecKey') });
  const dupKfBtn = quiet('vec-dup-kf', { glyph: 'copy', tip: t('vecDupKey') });
  const delKfBtn = quiet('vec-del-kf', { text: '× ' + t('vecKey') });
  const easeSel = select('vec-easing', 'vec-ease-select', t('vecEasing'), EASINGS.map(e => [e, t('vecEase_' + e)]));
  const durLabel = el('label', 'px-tl-field');
  const durInput = el('input', 'ui-field');
  durInput.id = 'vec-duration'; durInput.type = 'number'; durInput.min = 0.2; durInput.max = 10; durInput.step = 0.1;
  durLabel.append(el('span', '', t('vecDur')), durInput);
  const loopBtn = quiet('vec-loop', { text: '↻', tip: t('mediaAnimationLoop'), toggle: true });
  tlTop.append(playBtn, prevKfBtn, nextKfBtn, timeRead, autoKeyBtn, addKfBtn, dupKfBtn, delKfBtn, easeSel, durLabel, loopBtn);
  const scrubWrap = el('div', 'vec-scrub-wrap');
  const scrubber = el('input', 'vec-scrubber');
  scrubber.id = 'vec-scrubber'; scrubber.type = 'range'; scrubber.min = '0'; scrubber.max = '1000'; scrubber.value = '0';
  const kfTrack = el('div', 'vec-kf-track');
  kfTrack.id = 'vec-kf-track';
  scrubWrap.append(scrubber, kfTrack);
  tl.append(tlTop, scrubWrap);
  centre.append(stageWrap, tl);

  // Side inspector
  const side = el('div', 'vec-side');
  const partHead = el('div', 'vec-sec-head');
  const addPartBtn = quiet('vec-add-part', { text: '+ ' + t('vecAddPart') });
  const dupPartBtn = quiet('vec-dup-part', { glyph: 'copy', tip: t('pixelDuplicate') });
  const mirPartBtn = quiet('vec-mirror-part', { glyph: 'flipH', tip: t('vecMirrorPart') });
  const delPartBtn = quiet('vec-del-part', { glyph: 'trash', tip: t('pixelDelete') });
  partHead.append(el('strong', '', t('vecParts')), el('span', 'px-space'), addPartBtn, dupPartBtn, mirPartBtn, delPartBtn);
  const partList = el('div', 'vec-part-list');
  partList.id = 'vec-part-list';

  const drawPane = el('div', 'vec-pane');
  const partName = el('input', 'ui-field');
  partName.id = 'vec-part-name'; partName.type = 'text'; partName.maxLength = 32;
  partName.setAttribute('aria-label', t('vecPartName'));
  const parentSel = select('vec-part-parent', '', t('vecParent'), []);
  const fZ = numField('vec-z', t('vecLayer'), -20, 40, 1);
  const fBone = numField('vec-bone', t('vecBone'), 4, 128, 1);
  const partGrid = el('div', 'vec-grid2');
  partGrid.append(partName, parentSel, fZ.wrap, fBone.wrap);

  const shapeHead = el('div', 'vec-sec-head');
  const shapeUpBtn = quiet('vec-shape-up', { glyph: 'up', tip: t('vecShapeUp') + ' (])' });
  const shapeDownBtn = quiet('vec-shape-down', { glyph: 'down', tip: t('vecShapeDown') + ' ([)' });
  const shapeDupBtn = quiet('vec-shape-dup', { glyph: 'copy', tip: t('pixelDuplicate') + ' (Ctrl+D)' });
  const flipHBtn = quiet('vec-flip-h', { glyph: 'flipH', tip: t('pixelFlipX') });
  const flipVBtn = quiet('vec-flip-v', { glyph: 'flipV', tip: t('pixelFlipY') });
  const detachBtn = quiet('vec-detach', { glyph: 'cut', tip: t('vecDetach') });
  const delShapeBtn = quiet('vec-del-shape', { glyph: 'trash', tip: t('pixelDelete') + ' (Del)' });
  shapeHead.append(el('strong', '', t('vecShapesTab')), el('span', 'px-space'),
    shapeUpBtn, shapeDownBtn, shapeDupBtn, flipHBtn, flipVBtn, detachBtn, delShapeBtn);
  const shapeList = el('div', 'vec-part-list vec-shape-list');
  shapeList.id = 'vec-shape-list';
  const moveToSel = select('vec-move-to', '', t('vecMoveTo'), []);

  // Align + Boolean ops micro-toolbar (like Figma / Illustrator)
  const opsBar = el('div', 'vec-ops-bar');
  const alignBtns = [
    ['left', 'alignL'], ['centerH', 'alignCH'], ['right', 'alignR'],
    ['top', 'alignT'], ['centerV', 'alignCV'], ['bottom', 'alignB'],
  ].map(([mode, glyph]) => {
    const b = quiet('vec-align-' + mode, { glyph, tip: t('vecAlign_' + mode) });
    b.onclick = () => runAlign(mode);
    return b;
  });
  const boolUnionBtn = quiet('vec-bool-union', { glyph: 'union', tip: t('vecBoolUnion') });
  const boolSubBtn = quiet('vec-bool-sub', { glyph: 'sub', tip: t('vecBoolSub') });
  const boolIntBtn = quiet('vec-bool-int', { glyph: 'inter', tip: t('vecBoolInt') });
  opsBar.append(...alignBtns, el('span', 'vec-ops-sep'), boolUnionBtn, boolSubBtn, boolIntBtn);

  // Path / Node contextual toolbar
  const pathBar = el('div', 'vec-context-bar');
  pathBar.id = 'vec-path-bar';
  const toCurveBtn = quiet('vec-to-curve', { text: t('vecPathToCurve') });
  const smoothNodeBtn = quiet('vec-node-smooth', { text: t('vecNodeSmooth') });
  const closedPathBtn = quiet('vec-path-closed', { text: t('vecPathClosed') });
  const simplifyBtn = quiet('vec-path-simplify', { text: t('vecPathSimplify') });
  pathBar.append(toCurveBtn, smoothNodeBtn, closedPathBtn, simplifyBtn);

  // Vector Text contextual bar
  const textBar = el('div', 'vec-context-bar vec-text-bar');
  textBar.id = 'vec-text-bar';
  const textValInp = el('input', 'ui-field');
  textValInp.id = 'vec-text-value'; textValInp.type = 'text'; textValInp.maxLength = 120;
  textValInp.setAttribute('aria-label', t('vecTool_text'));
  const textFontSel = select('vec-text-font', '', t('hudFont'), TEXT_FONTS.map(f => [f, t('vecFont_' + f)]));
  const textSizeField = numField('vec-text-size', 'px', 6, 96, 1);
  const textBoldBtn = quiet('vec-text-bold', { text: 'B', tip: t('vecTextBold'), toggle: false });
  const textItalicBtn = quiet('vec-text-italic', { text: 'I', tip: t('vecTextItalic'), toggle: false });
  const textRow = el('div', 'vec-style-row');
  textRow.append(textFontSel, textSizeField.wrap, textBoldBtn, textItalicBtn);
  textBar.append(textValInp, textRow);

  const swatchGrid = el('div', 'vec-swatches');
  for (const hex of SWATCHES) {
    const sw = el('button', 'ui-btn');
    sw.type = 'button';
    sw.style.setProperty('--swatch', hex);
    sw.title = hex + ' · ' + t('vecSwatchTip');
    sw.onclick = e => {
      if (e.shiftKey) { strokeInp.value = hex; strokeOn.checked = true; }
      else { fillInp.value = hex; fillOn.checked = true; }
      applyStyle(true);
    };
    swatchGrid.append(sw);
  }
  const colour = (id, label, value) => {
    const on = el('input'); on.type = 'checkbox'; on.checked = true; on.id = id + '-on';
    const input = el('input', 'hud-swatch'); input.id = id; input.type = 'color'; input.value = value;
    const row = el('label', 'vec-num-field');
    row.append(on, el('span', '', label), input);
    return { on, input, row };
  };
  const fillC = colour('vec-fill', t('vecFill'), fillColor), strokeC = colour('vec-stroke', t('vecStroke'), strokeColor);
  const fillOn = fillC.on, fillInp = fillC.input, strokeOn = strokeC.on, strokeInp = strokeC.input;
  const swapColorsBtn = quiet('vec-swap-colors', { glyph: 'swap', tip: t('vecSwapColors') });
  const styleRow = el('div', 'vec-style-row');
  styleRow.append(fillC.row, swapColorsBtn, strokeC.row);
  const gradSel = select('vec-gradient', '', t('vecGradient'),
    [['', t('vecGradient') + ': ' + t('vecGradNone')], ...GRADIENTS.map(g => [g, t('vecGrad_' + g)])]);
  const fill2Inp = el('input', 'hud-swatch');
  fill2Inp.id = 'vec-fill2'; fill2Inp.type = 'color'; fill2Inp.value = '#fff3d4'; fill2Inp.title = t('vecFill2');
  const gradRow = el('div', 'vec-style-row');
  gradRow.append(gradSel, fill2Inp);
  const swField = numField('vec-sw', t('vecStrokeWidth'), 0, 16, 0.5);
  const dashSel = select('vec-dash', '', t('vecDash'),
    [['', t('vecDash_solid')], ...DASHES.map(d => [d, t('vecDash_' + d)])]);
  const rxField = numField('vec-rx', t('hudRadius'), 0, 64, 1);
  const styleGrid = el('div', 'vec-grid2');
  styleGrid.append(swField.wrap, dashSel, rxField.wrap);
  const shapeAlpha = slider('vec-shape-alpha', t('vecOpacity'), 0, 100);
  const styleBox = el('div', 'vec-props');
  styleBox.append(swatchGrid, styleRow, gradRow, styleGrid, shapeAlpha.wrap);
  drawPane.append(partGrid, shapeHead, shapeList, opsBar, pathBar, textBar, moveToSel, styleBox);

  const animPane = el('div', 'vec-pane');
  const angle = slider('vec-angle-slider', t('vecAngle'), -180, 180);
  const fX = numField('vec-x', 'X', -256, 512, 1), fY = numField('vec-y', 'Y', -256, 512, 1);
  const fAng = numField('vec-angle', '°', -360, 360, 1), fScale = numField('vec-scale', '×', 0.1, 4, 0.05);
  const poseGrid = el('div', 'vec-grid2');
  poseGrid.append(fX.wrap, fY.wrap, fAng.wrap, fScale.wrap);
  const poseAlpha = slider('vec-pose-alpha', t('vecOpacity'), 0, 100);
  const resetPoseBtn = quiet('vec-reset-pose', { text: '↺ ' + t('vecResetPose') });
  animPane.append(el('p', 'vec-empty', t('vecAnimIntro')), angle.wrap, poseGrid, poseAlpha.wrap, resetPoseBtn);

  side.append(partHead, partList, drawPane, animPane);
  body.append(toolsRail, centre, side);
  wrap.append(top, body);
  host.append(wrap);

  // ---------- state & selection helpers ----------
  const currentPart = () => doc.parts.find(p => p.id === selectedPartId) ?? null;
  const currentShape = () => currentPart()?.shapes[selectedShapeIdx] ?? null;
  const poses = () => (ws === 'draw' ? ops.restPoses(doc) : livePoses);
  const evalNow = () => evaluatePoses(doc, poses());
  const syncLive = () => { livePoses = poseFromKeyframes(doc, time); };

  function syncSelection() {
    const part = currentPart();
    if (!part || !part.shapes.length) {
      selectedShapeIdx = -1;
      selectedShapes = new Set();
      return;
    }
    const valid = [...selectedShapes].filter(i => i >= 0 && i < part.shapes.length);
    if (!valid.length) {
      selectedShapeIdx = clamp(selectedShapeIdx, 0, part.shapes.length - 1);
      selectedShapes = new Set([selectedShapeIdx]);
    } else {
      selectedShapes = new Set(valid);
      if (!selectedShapes.has(selectedShapeIdx)) selectedShapeIdx = valid[valid.length - 1];
    }
  }
  const getSelIndices = () => { syncSelection(); return [...selectedShapes].sort((a, b) => a - b); };
  function selectOne(idx) {
    const part = currentPart();
    if (!part || idx < 0 || idx >= part.shapes.length) { selectedShapeIdx = -1; selectedShapes = new Set(); return; }
    selectedShapeIdx = idx;
    selectedShapes = new Set([idx]);
  }
  function toggleSelect(idx) {
    const part = currentPart();
    if (!part || idx < 0 || idx >= part.shapes.length) return;
    if (selectedShapes.has(idx) && selectedShapes.size > 1) {
      selectedShapes.delete(idx);
      selectedShapeIdx = [...selectedShapes][selectedShapes.length - 1];
    } else {
      selectedShapes.add(idx);
      selectedShapeIdx = idx;
    }
  }

  function pushHistory() {
    history = history.slice(0, histIdx + 1);
    history.push(cloneDoc(doc));
    if (history.length > 80) history.shift();
    histIdx = history.length - 1;
    setDirty(true);
  }
  function commit() { pushHistory(); syncLive(); refreshAll(); }
  function undoRedo(redo) {
    stopPlay();
    const next = histIdx + (redo ? 1 : -1);
    if (next < 0 || next >= history.length) return true;
    histIdx = next;
    doc = cloneDoc(history[histIdx]);
    if (!currentPart()) selectedPartId = doc.parts[0]?.id ?? null;
    syncSelection();
    selectedNodeIdx = -1;
    cancelDraft();
    syncLive();
    refreshAll();
    return true;
  }
  function cancelDraft() {
    const had = !!(draftPath || draftShape || draftStroke || drag || marquee);
    draftPath = penCursor = draftShape = draftStroke = drag = marquee = smartGuides = liveBadge = null;
    penFinish.hidden = true;
    return had;
  }

  function setWorkspace(next) {
    if (next === ws) return;
    stopPlay();
    cancelDraft();
    lastTool[ws] = tool;
    ws = next;
    setTool(lastTool[ws]);
    refreshAll();
  }
  function setTool(next) {
    if (!toolButtons.has(next) || toolButtons.get(next).dataset.ws !== ws) return;
    cancelDraft();
    tool = next;
    selectedNodeIdx = -1;
    for (const [id, b] of toolButtons) press(b, id === tool);
    // Keep the user's selected shape intact in Nodes mode; only fall back to a path if nothing is selected.
    if ((tool === 'nodes' || tool === 'morph') && !currentShape()) {
      const at = currentPart()?.shapes.findIndex(s => s.kind === 'path') ?? -1;
      if (at >= 0) selectOne(at);
    }
    hintBar.textContent = t('vecHint_' + tool);
    canvas.style.cursor = tool === 'text' ? 'text' : tool === 'pick' || tool === 'fill' ? 'pointer' : 'crosshair';
    refreshInspector();
    paint();
  }

  function nearestKeyframe(eps = 0.035) {
    return doc.keyframes.find(k => Math.abs(k.time - time) <= eps) ?? null;
  }
  function captureKeyframe() {
    let kf = nearestKeyframe(0.03);
    if (!kf) {
      if (doc.keyframes.length >= MAX_KEYFRAMES) return;
      kf = { time: Math.round(clamp(time, 0, doc.duration) * 100) / 100, easing: easeSel.value || 'easeInOut', poses: {} };
      doc.keyframes.push(kf);
      doc.keyframes.sort((a, b) => a.time - b.time);
    }
    kf.poses = structuredClone(livePoses);
    pushHistory();
    refreshTimeline();
  }
  const keyIfAuto = () => { if (autoKey) captureKeyframe(); };

  // ---------- painting ----------
  function paint() {
    const rect = stageWrap.getBoundingClientRect();
    const w = Math.max(240, Math.round(rect.width)), h = Math.max(200, Math.round(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
    }
    let onionPrev = null, onionNext = null;
    if (ws === 'anim' && onion && doc.keyframes.length >= 2) {
      const kfs = doc.keyframes;
      const prevKf = [...kfs].reverse().find(k => k.time < time - 0.02) ?? (doc.loop ? kfs[kfs.length - 1] : null);
      const nextKf = kfs.find(k => k.time > time + 0.02) ?? (doc.loop ? kfs[0] : null);
      if (prevKf) onionPrev = evaluatePoses(doc, prevKf.poses);
      if (nextKf && nextKf !== prevKf) onionNext = evaluatePoses(doc, nextKf.poses);
    }
    lastCam = renderStage(ctx, doc, evalNow(), {
      viewW: w, viewH: h, dpr, zoom, panX, panY,
      selectedPartId, hoveredPartId, hoveredShapeIdx, selectedShapeIdx,
      selectedShapeSet: selectedShapes, selectedNodeIdx, tool,
      showSkeleton: !playing && (tool === 'pivot' || (ws === 'anim' && showSkeleton && tool !== 'morph')),
      showGrid, onionPrev, onionNext, draftPath, penCursor, draftShape, draftStroke,
      marquee, smartGuides, strokeColor, liveBadge,
      dark: document.documentElement.dataset.appearance === 'dark',
    });
    zoomFitBtn.firstChild.textContent = Math.round(zoom * 100) + '%';
  }
  const ro = new ResizeObserver(() => { if (wrap.isConnected && !host.hidden) paint(); });
  ro.observe(stageWrap);

  function refreshPartList() {
    const depth = (part, seen = new Set()) => {
      if (!part.parent || seen.has(part.id)) return 0;
      seen.add(part.id);
      const parent = doc.parts.find(x => x.id === part.parent);
      return parent ? 1 + depth(parent, seen) : 0;
    };
    partList.replaceChildren(...doc.parts.map(part => {
      const b = el('button', 'vec-part-item' + (part.id === selectedPartId ? ' is-active' : ''));
      b.type = 'button';
      b.dataset.partId = part.id;
      const d = depth(part);
      b.style.paddingLeft = (8 + d * 13) + 'px';
      b.textContent = (d ? '└ ' : '◆ ') + part.name + ' (' + part.shapes.length + ')';
      b.onclick = () => {
        selectedPartId = part.id;
        selectOne(Math.max(0, part.shapes.length - 1));
        selectedNodeIdx = -1;
        refreshInspector();
        paint();
      };
      return b;
    }));
    partList.querySelector('.is-active')?.scrollIntoView({ block: 'nearest' });
  }
  const kindName = k => t('vecKind_' + k);
  function refreshShapes() {
    const part = currentPart();
    if (!part) return;
    syncSelection();
    const selIndices = getSelIndices();
    if (!part.shapes.length) {
      shapeList.replaceChildren(el('p', 'vec-empty', t('vecShapesEmpty')));
    } else {
      shapeList.replaceChildren(...part.shapes.map((s, idx) => {
        const row = el('div', 'vec-shape-row' + (s.hidden ? ' is-hidden' : '') + (s.locked ? ' is-locked' : ''));
        const b = el('button', 'vec-part-item vec-shape-item' + (selectedShapes.has(idx) ? ' is-active' : ''));
        b.type = 'button';
        b.dataset.shapeIndex = String(idx);
        const dot = el('span', 'vec-shape-dot');
        dot.style.background = s.fill && s.fill !== 'none' ? s.fill : 'transparent';
        dot.style.borderColor = s.stroke && s.stroke !== 'none' ? s.stroke : 'var(--muted)';
        const label = s.kind === 'text' ? `T «${String(s.text || '').slice(0, 14)}»` : (kindName(s.kind) + ' ' + (idx + 1));
        b.append(dot, el('span', '', label));
        b.onclick = e => {
          if (e.shiftKey || e.ctrlKey || e.metaKey) toggleSelect(idx);
          else selectOne(idx);
          selectedNodeIdx = -1;
          refreshInspector();
          paint();
        };
        const eyeBtn = quiet('', { glyph: s.hidden ? 'eyeOff' : 'eye', tip: t('vecLayerHide') });
        eyeBtn.classList.add('vec-row-flag');
        eyeBtn.onclick = e => {
          e.stopPropagation();
          if (s.hidden) delete s.hidden; else s.hidden = true;
          commit();
        };
        const lockBtn = quiet('', { glyph: s.locked ? 'lock' : 'unlock', tip: t('vecLayerLock') });
        lockBtn.classList.add('vec-row-flag');
        lockBtn.onclick = e => {
          e.stopPropagation();
          if (s.locked) delete s.locked; else s.locked = true;
          commit();
        };
        row.append(b, eyeBtn, lockBtn);
        return row;
      }).reverse());
    }
    const s = part.shapes[selectedShapeIdx];
    const hasAny = selIndices.length > 0;
    const multi = selIndices.length >= 2;
    shapeUpBtn.disabled = !s || selectedShapeIdx >= part.shapes.length - 1;
    shapeDownBtn.disabled = !s || selectedShapeIdx <= 0;
    for (const b of [shapeDupBtn, flipHBtn, flipVBtn, delShapeBtn]) b.disabled = !hasAny;
    detachBtn.disabled = !s || doc.parts.length >= MAX_PARTS;
    for (const b of alignBtns) b.disabled = !hasAny;
    for (const b of [boolUnionBtn, boolSubBtn, boolIntBtn]) b.disabled = !multi;
    moveToSel.replaceChildren(new Option('→ ' + t('vecMoveTo'), ''),
      ...doc.parts.filter(p => p !== part).map(p => new Option(p.name, p.id)));
    moveToSel.disabled = !s || doc.parts.length < 2;

    // Contextual Path / Node bar
    const isPath = s?.kind === 'path';
    const convertible = !!s && s.kind !== 'path' && s.kind !== 'text';
    pathBar.hidden = !(s && (tool === 'nodes' || isPath));
    toCurveBtn.hidden = !convertible;
    smoothNodeBtn.hidden = !isPath;
    smoothNodeBtn.disabled = !isPath || selectedNodeIdx < 0;
    closedPathBtn.hidden = !isPath;
    if (isPath) press(closedPathBtn, s.closed !== false);
    simplifyBtn.hidden = !isPath;
    simplifyBtn.disabled = !isPath || s.nodes.length <= 3;

    // Contextual Text bar
    textBar.hidden = s?.kind !== 'text';
    if (s?.kind === 'text') {
      if (document.activeElement !== textValInp) textValInp.value = s.text ?? '';
      textFontSel.value = s.fontFamily || 'sans';
      textSizeField.input.value = String(Math.round(s.fontSize || 16));
      press(textBoldBtn, !!s.bold);
      press(textItalicBtn, !!s.italic);
    }

    if (!s) return;
    const hasFill = !!s.fill && s.fill !== 'none', hasStroke = !!s.stroke && s.stroke !== 'none';
    fillOn.checked = hasFill;
    if (hasFill) fillInp.value = s.fill;
    strokeOn.checked = hasStroke;
    if (hasStroke) strokeInp.value = s.stroke;
    gradSel.value = s.gradient ?? '';
    if (s.fill2) fill2Inp.value = s.fill2;
    fill2Inp.hidden = !gradSel.value;
    swField.input.value = String(s.strokeWidth ?? 2);
    dashSel.value = s.dash ?? '';
    rxField.wrap.hidden = s.kind !== 'rect';
    if (s.kind === 'rect') rxField.input.value = String(s.rx ?? 0);
    const alpha = Math.round((s.opacity ?? 1) * 100);
    shapeAlpha.input.value = String(alpha);
    shapeAlpha.out.textContent = alpha + '%';
  }
  function refreshInspector() {
    refreshPartList();
    const part = currentPart();
    delPartBtn.disabled = !part || doc.parts.length <= 1;
    dupPartBtn.disabled = mirPartBtn.disabled = !part || doc.parts.length >= MAX_PARTS;
    addPartBtn.disabled = doc.parts.length >= MAX_PARTS;
    if (!part) return;
    refreshShapes();
    partName.value = part.name;
    const below = new Set([part.id]);
    for (let grew = true; grew;) {
      grew = false;
      for (const p of doc.parts) if (p.parent && below.has(p.parent) && !below.has(p.id)) { below.add(p.id); grew = true; }
    }
    parentSel.replaceChildren(new Option('— ' + t('vecRoot'), ''),
      ...doc.parts.filter(p => !below.has(p.id)).map(p => new Option('↳ ' + p.name, p.id)));
    parentSel.value = part.parent ?? '';
    fZ.input.value = String(part.z);
    fBone.input.value = String(Math.round(part.boneLen));
    const pose = livePoses[part.id] ?? basePose(part);
    const ang = r1(pose.angle);
    angle.input.value = String(clamp(Math.round(ang), -180, 180));
    angle.out.textContent = signed(ang) + '°';
    fX.input.value = String(r1(pose.x));
    fY.input.value = String(r1(pose.y));
    fAng.input.value = String(ang);
    fScale.input.value = String(Math.round((pose.scaleX ?? 1) * 100) / 100);
    const alpha = Math.round((pose.opacity ?? 1) * 100);
    poseAlpha.input.value = String(alpha);
    poseAlpha.out.textContent = alpha + '%';
  }
  function refreshTimeline() {
    const dur = Math.max(0.1, doc.duration || 1);
    timeRead.textContent = time.toFixed(2) + 's / ' + dur.toFixed(1) + 's';
    scrubber.value = String(Math.round((time / dur) * 1000));
    durInput.value = String(dur);
    press(loopBtn, doc.loop);
    const cur = nearestKeyframe();
    delKfBtn.disabled = !cur || doc.keyframes.length <= 1;
    dupKfBtn.disabled = doc.keyframes.length >= MAX_KEYFRAMES;
    if (cur) easeSel.value = cur.easing || 'linear';
    kfTrack.replaceChildren(...doc.keyframes.map((kf, idx) => {
      const dot = el('button', 'vec-kf-dot' + (cur === kf ? ' is-active' : ''));
      dot.type = 'button';
      dot.style.left = (clamp(kf.time / dur, 0, 1) * 100) + '%';
      dot.title = `${t('vecKey')} ${idx + 1} · ${kf.time.toFixed(2)}s · ${t('vecEase_' + kf.easing)} · ${t('vecKeyDrag')}`;
      dot.onpointerdown = down => {
        stopPlay();
        dot.setPointerCapture(down.pointerId);
        const box = kfTrack.getBoundingClientRect();
        let moved = false;
        dot.onpointermove = e => {
          if (!moved && Math.abs(e.clientX - down.clientX) < 3) return;
          moved = true;
          kf.time = Math.round(clamp((e.clientX - box.left) / box.width, 0, 1) * dur * 100) / 100;
          dot.style.left = (kf.time / dur * 100) + '%';
          time = kf.time;
          timeRead.textContent = time.toFixed(2) + 's / ' + dur.toFixed(1) + 's';
          scrubber.value = String(Math.round((time / dur) * 1000));
          syncLive();
          paint();
        };
        dot.onpointerup = dot.onpointercancel = () => {
          dot.onpointermove = dot.onpointerup = dot.onpointercancel = null;
          if (moved) { doc.keyframes.sort((a, b) => a.time - b.time); pushHistory(); }
          time = kf.time;
          syncLive();
          refreshAll();
        };
      };
      return dot;
    }));
  }
  function refreshAll() {
    const isAnim = ws === 'anim';
    wrap.dataset.ws = ws;
    press(wsDraw, !isAnim); press(wsAnim, isAnim);
    for (const child of toolsRail.children) if (child.dataset.ws) child.hidden = child.dataset.ws !== ws;
    actSelect.hidden = skelBtn.hidden = onionBtn.hidden = tl.hidden = animPane.hidden = !isAnim;
    snapBtn.hidden = drawPane.hidden = isAnim;
    undoBtn.disabled = histIdx <= 0;
    redoBtn.disabled = histIdx >= history.length - 1;
    refreshInspector();
    refreshTimeline();
    paint();
  }

  // ---------- playback ----------
  function stopPlay() { playing = false; playBtn.textContent = '▶'; cancelAnimationFrame(raf); }
  function togglePlay() {
    if (playing) { stopPlay(); paint(); return; }
    playing = true; playBtn.textContent = '❚❚'; lastAt = performance.now();
    const tick = now => {
      if (!playing) return;
      const dt = Math.min(0.1, (now - lastAt) / 1000); lastAt = now;
      time += dt;
      if (time > doc.duration) {
        if (doc.loop) time %= doc.duration;
        else { time = doc.duration; stopPlay(); }
      }
      syncLive();
      refreshTimeline();
      paint();
      if (playing) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
  }
  playBtn.onclick = togglePlay;
  scrubber.oninput = () => {
    stopPlay();
    time = Math.round((Number(scrubber.value) / 1000) * doc.duration * 100) / 100;
    syncLive();
    refreshTimeline();
    refreshInspector();
    paint();
  };
  const jumpKey = dir => {
    stopPlay();
    const next = dir > 0 ? doc.keyframes.find(k => k.time > time + 0.01) : [...doc.keyframes].reverse().find(k => k.time < time - 0.01);
    if (!next) return;
    time = next.time;
    syncLive();
    refreshAll();
  };
  prevKfBtn.onclick = () => jumpKey(-1);
  nextKfBtn.onclick = () => jumpKey(1);
  addKfBtn.onclick = () => { stopPlay(); captureKeyframe(); };
  dupKfBtn.onclick = () => {
    stopPlay();
    if (doc.keyframes.length >= MAX_KEYFRAMES) return;
    const shift = Math.min(doc.duration, Math.round((time + Math.max(0.1, doc.duration * 0.15)) * 100) / 100);
    time = shift === time ? Math.max(0, Math.round((time - 0.1) * 100) / 100) : shift;
    captureKeyframe();
    refreshAll();
  };
  function deleteKeyframe() {
    stopPlay();
    const kf = nearestKeyframe();
    if (!kf || doc.keyframes.length <= 1) return;
    doc.keyframes = doc.keyframes.filter(k => k !== kf);
    commit();
  }
  delKfBtn.onclick = deleteKeyframe;
  easeSel.onchange = () => { const kf = nearestKeyframe(); if (kf) { kf.easing = easeSel.value; pushHistory(); refreshTimeline(); } };
  durInput.onchange = () => {
    const next = clamp(durInput.valueAsNumber || 1, 0.2, 10);
    const ratio = next / Math.max(0.1, doc.duration);
    doc.duration = Math.round(next * 10) / 10;
    for (const kf of doc.keyframes) kf.time = Math.round(clamp(kf.time * ratio, 0, doc.duration) * 100) / 100;
    time = clamp(time * ratio, 0, doc.duration);
    commit();
  };
  loopBtn.onclick = () => { doc.loop = !doc.loop; commit(); };
  autoKeyBtn.onclick = () => { autoKey = !autoKey; press(autoKeyBtn, autoKey); };

  // ---------- top controls & file I/O ----------
  function loadDoc(next, keepDirty = false) {
    stopPlay();
    cancelDraft();
    doc = next;
    history = [cloneDoc(doc)]; histIdx = 0; setDirty(keepDirty);
    time = 0; zoom = 1; panX = 0; panY = 0;
    selectedPartId = doc.parts[0]?.id ?? null;
    selectOne(doc.parts[0]?.shapes.length ? 0 : -1);
    selectedNodeIdx = -1;
    syncLive();
    refreshAll();
  }
  wsDraw.onclick = () => setWorkspace('draw');
  wsAnim.onclick = () => setWorkspace('anim');
  rigSelect.onchange = () => loadDoc(presetRig(rigSelect.value, curLang()), false);
  actSelect.onchange = () => { stopPlay(); applyActionPreset(doc, actSelect.value); time = 0; commit(); };
  undoBtn.onclick = () => undoRedo(false);
  redoBtn.onclick = () => undoRedo(true);
  skelBtn.onclick = () => { showSkeleton = !showSkeleton; press(skelBtn, showSkeleton); paint(); };
  onionBtn.onclick = () => { onion = !onion; press(onionBtn, onion); paint(); };
  const toggleGrid = () => { showGrid = !showGrid; press(gridBtn, showGrid); paint(); };
  gridBtn.onclick = toggleGrid;
  snapBtn.onclick = () => { smartSnap = !smartSnap; press(snapBtn, smartSnap); };
  const zoomBy = d => { zoom = clamp(Math.round((zoom + d) * 100) / 100, 0.5, 6); paint(); };
  zoomOutBtn.onclick = () => zoomBy(-0.25);
  zoomInBtn.onclick = () => zoomBy(0.25);
  zoomFitBtn.onclick = () => { zoom = 1; panX = 0; panY = 0; paint(); };
  sizeSel.onchange = () => { bakeSize = Number(sizeSel.value) || 64; };
  framesInput.onchange = () => { bakeFrames = clamp(framesInput.valueAsNumber || 8, 2, 24); framesInput.value = String(bakeFrames); };
  const layerName = () => t('pixelLayer') + ' 1';
  const exportAs = work => { exportMenu.open = false; stopPlay(); run(work); };
  importSvgBtn.onclick = () => { exportMenu.open = false; svgFileInput.click(); };
  svgFileInput.onchange = () => {
    const file = svgFileInput.files[0];
    svgFileInput.value = '';
    if (file) run(async () => openFile(file));
  };
  svgBtn.onclick = () => exportAs(async () => download(exportSvg(doc, evalNow()), stem() + '.svg', 'image/svg+xml'));
  fileBtn.onclick = () => exportAs(async () => {
    download(encodeVector(doc), stem() + '.taasvec', 'application/json');
    setDirty(false);
  });
  savePngBtn.onclick = () => exportAs(async () => {
    const blob = await renderSinglePng(doc, poses(), bakeSize, layerName());
    const saved = await save(new File([blob], stem() + '.png', { type: 'image/png' }),
      hasSource ? 'replace' : 'create', { vectorData: encodeVector(doc) });
    if (saved) { setDirty(false); finish(saved); }
  });
  toPixelBtn.onclick = () => {
    stopPlay();
    run(async () => sendToPixel?.(await bakeVectorFrames(doc, { size: bakeSize, frames: bakeFrames, layerName: layerName() }), doc.name));
  };
  bakeBtn.onclick = () => {
    if (!saveAnimation) return;
    stopPlay();
    run(async () => {
      const name = stem();
      const baked = await bakeVectorFrames(doc, { size: bakeSize, frames: bakeFrames, layerName: layerName() });
      const frames = baked.map((f, i) => ({ file: new File([f.blob], name + '_v' + (i + 1) + '.png', { type: 'image/png' }), ms: f.ms }));
      const saved = await saveAnimation({ name, frames, loop: doc.loop, vectorData: encodeVector(doc) }, currentAnim);
      if (saved?.clip) {
        currentAnim = saved.clip;
        setDirty(false);
        showStatus(t('animSaved') + ': «' + saved.clip.name + '» (' + saved.clip.frames.length + ')', false);
      }
    });
  };
  const saveProjectVector = () => {
    if (!saveVector) { fileBtn.click(); return; }
    stopPlay();
    run(async () => {
      const rec = await saveVector({ name: stem(), data: encodeVector(doc) });
      if (rec) {
        setDirty(false);
        showStatus(t('vecSavedProject') + ': «' + rec.name + '»', false);
      }
    });
  };
  async function openFile(file) {
    const text = await file.text();
    if (/\.svg$/i.test(file.name) || text.trimStart().startsWith('<')) {
      const baseName = file.name.replace(/\.svg$/i, '').slice(0, 32) || 'SVG';
      loadDoc(readVector(encodeVector(importSvg(text, { name: baseName }))), true);
      showStatus(t('vecSvgImported') + ': «' + baseName + '»', false);
      return;
    }
    loadDoc(readVector(text), false);
  }

  // ---------- body parts ----------
  addPartBtn.onclick = () => {
    if (doc.parts.length >= MAX_PARTS) return;
    stopPlay();
    const parent = currentPart();
    const part = {
      id: ops.freeId(doc), name: t('vecPart') + ' ' + (doc.parts.length + 1), parent: parent?.id ?? null,
      x: parent ? 0 : doc.width / 2, y: parent ? (parent.boneLen || 16) : doc.height / 2,
      angle: 0, scaleX: 1, scaleY: 1, opacity: 1, z: (parent?.z ?? 0) + 1, boneLen: 18,
      shapes: [{ kind: 'rect', x: -5, y: -2, w: 10, h: 18, rx: 4, ...newStyle() }],
    };
    doc.parts.push(part);
    for (const kf of doc.keyframes) kf.poses[part.id] = basePose(part);
    selectedPartId = part.id; selectOne(0);
    commit();
  };
  const clonePart = mirror => {
    stopPlay();
    const copy = cloneBodyPart(doc, selectedPartId, { mirror });
    if (!copy) return;
    selectedPartId = copy.id; selectOne(0);
    commit();
  };
  dupPartBtn.onclick = () => clonePart(false);
  mirPartBtn.onclick = () => clonePart(true);
  delPartBtn.onclick = () => {
    const part = currentPart();
    if (!part || doc.parts.length <= 1) return;
    stopPlay();
    for (const p of doc.parts) if (p.parent === part.id) ops.reparentPart(doc, p.id, part.parent);
    doc.parts = doc.parts.filter(p => p !== part);
    for (const kf of doc.keyframes) delete kf.poses[part.id];
    selectedPartId = doc.parts[0].id; selectOne(0);
    commit();
  };
  partName.onchange = () => {
    const part = currentPart(), name = partName.value.trim();
    if (!part || !name) return refreshInspector();
    part.name = name.slice(0, 32);
    commit();
  };
  parentSel.onchange = () => { if (ops.reparentPart(doc, selectedPartId, parentSel.value || null)) commit(); else refreshInspector(); };
  fZ.input.onchange = () => { const p = currentPart(); if (p) { p.z = Math.round(clamp(fZ.input.valueAsNumber || 0, -20, 40)); commit(); } };
  fBone.input.onchange = () => { const p = currentPart(); if (p) { p.boneLen = clamp(fBone.input.valueAsNumber || 18, 4, 128); commit(); } };

  // ---------- shapes, style, align, boolean, path, text ----------
  function newStyle() { return { fill: fillColor, stroke: strokeColor, strokeWidth }; }
  function pathShape(nodes, closed) {
    if (closed) return { kind: 'path', nodes, closed: true, ...newStyle() };
    const stroke = strokeColor !== 'none' ? strokeColor : fillColor !== 'none' ? fillColor : '#1c2430';
    return { kind: 'path', nodes, closed: false, fill: 'none', stroke, strokeWidth: Math.max(1.5, strokeWidth) };
  }
  function addShape(shape, partId = selectedPartId) {
    const part = doc.parts.find(p => p.id === partId);
    if (!shape || !part || !ops.insertShape(doc, partId, part.shapes.length, shape)) return false;
    selectedPartId = partId;
    selectOne(part.shapes.length - 1);
    commit();
    return true;
  }
  function applyStyle(commitHistory = true) {
    fillColor = fillOn.checked ? fillInp.value : 'none';
    strokeColor = strokeOn.checked ? strokeInp.value : 'none';
    strokeWidth = clamp(swField.input.valueAsNumber || 0, 0, 16);
    const part = currentPart();
    const indices = getSelIndices();
    if (!part || !indices.length) return;
    const alpha = clamp(Number(shapeAlpha.input.value), 0, 100) / 100;
    for (const idx of indices) {
      const s = part.shapes[idx];
      if (!s) continue;
      Object.assign(s, newStyle());
      if (gradSel.value && s.fill !== 'none') { s.gradient = gradSel.value; s.fill2 = fill2Inp.value; }
      else { delete s.gradient; delete s.fill2; }
      if (dashSel.value) s.dash = dashSel.value; else delete s.dash;
      if (alpha < 1) s.opacity = alpha; else delete s.opacity;
      if (s.kind === 'rect') s.rx = clamp(rxField.input.valueAsNumber || 0, 0, 64);
    }
    fill2Inp.hidden = !gradSel.value;
    if (commitHistory) commit();
    else paint();
  }
  // Live repaint on oninput; single undo snapshot on onchange!
  for (const input of [fillInp, strokeInp, fill2Inp, swField.input, rxField.input]) {
    input.oninput = () => applyStyle(false);
    input.onchange = () => applyStyle(true);
  }
  for (const input of [fillOn, strokeOn, gradSel, dashSel]) {
    input.onchange = () => applyStyle(true);
  }
  shapeAlpha.input.oninput = () => { shapeAlpha.out.textContent = shapeAlpha.input.value + '%'; applyStyle(false); };
  shapeAlpha.input.onchange = () => applyStyle(true);
  swapColorsBtn.onclick = () => {
    const fOn = fillOn.checked, sOn = strokeOn.checked, fVal = fillInp.value, sVal = strokeInp.value;
    fillOn.checked = sOn; fillInp.value = sVal;
    strokeOn.checked = fOn; strokeInp.value = fVal;
    applyStyle(true);
  };

  // Text inspector handlers (live!)
  const applyText = commitHistory => {
    const s = currentShape();
    if (s?.kind !== 'text') return;
    s.text = (textValInp.value || ' ').slice(0, 120);
    s.fontFamily = textFontSel.value || 'sans';
    s.fontSize = clamp(textSizeField.input.valueAsNumber || 16, 6, 96);
    if (commitHistory) commit();
    else paint();
  };
  textValInp.oninput = () => applyText(false);
  textValInp.onchange = () => applyText(true);
  textFontSel.onchange = () => applyText(true);
  textSizeField.input.oninput = () => applyText(false);
  textSizeField.input.onchange = () => applyText(true);
  textBoldBtn.onclick = () => { const s = currentShape(); if (s?.kind === 'text') { s.bold = !s.bold; commit(); } };
  textItalicBtn.onclick = () => { const s = currentShape(); if (s?.kind === 'text') { s.italic = !s.italic; commit(); } };

  // Path / Node contextual actions
  toCurveBtn.onclick = () => {
    const part = currentPart();
    if (part && ops.ensurePath(doc, part.id, selectedShapeIdx)) commit();
  };
  smoothNodeBtn.onclick = () => {
    const part = currentPart(), s = currentShape();
    if (!part || s?.kind !== 'path' || selectedNodeIdx < 0) return;
    const sets = [s.nodes, ...doc.keyframes.map(kf => kf.poses?.[part.id]?.morphs?.[selectedShapeIdx])]
      .filter(set => set?.length === s.nodes.length);
    for (const set of sets) ops.toggleNodeSmooth(set, selectedNodeIdx, s.closed !== false);
    commit();
  };
  closedPathBtn.onclick = () => {
    const part = currentPart();
    if (part && ops.togglePathClosed(doc, part.id, selectedShapeIdx)) commit();
  };
  simplifyBtn.onclick = () => {
    const part = currentPart();
    if (part && ops.simplifyPathShape(doc, part.id, selectedShapeIdx, 1.8)) { selectedNodeIdx = -1; commit(); }
  };

  // Alignment & Boolean operations
  function runAlign(mode) {
    const part = currentPart();
    const indices = getSelIndices();
    if (!part || !indices.length) return;
    const st = evalNow().get(part.id);
    const inv = invertMat(st.world);
    const corners = [applyMat(inv, 0, 0), applyMat(inv, doc.width, 0), applyMat(inv, doc.width, doc.height), applyMat(inv, 0, doc.height)];
    const x0 = Math.min(...corners.map(c => c.x)), y0 = Math.min(...corners.map(c => c.y));
    const x1 = Math.max(...corners.map(c => c.x)), y1 = Math.max(...corners.map(c => c.y));
    if (ops.alignShapes(doc, part.id, indices, mode, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 })) commit();
  }
  function runBoolean(op) {
    const part = currentPart();
    const indices = getSelIndices();
    if (!part || indices.length < 2) return;
    let acc = part.shapes[indices[0]];
    for (let k = 1; k < indices.length; k++) {
      acc = booleanShapes(acc, part.shapes[indices[k]], op);
      if (!acc) { showStatus(t('vecBoolEmpty'), true); return; }
    }
    const at = indices[0];
    for (let k = indices.length - 1; k >= 0; k--) ops.removeShape(doc, part.id, indices[k]);
    ops.insertShape(doc, part.id, at, acc);
    selectOne(at);
    commit();
  }
  boolUnionBtn.onclick = () => runBoolean('union');
  boolSubBtn.onclick = () => runBoolean('subtract');
  boolIntBtn.onclick = () => runBoolean('intersect');

  const editShape = work => { if (currentShape() && work(currentPart(), selectedShapeIdx) !== false) commit(); };
  const reorder = dir => editShape((part, idx) => {
    if (!ops.reorderShape(doc, part.id, idx, dir)) return false;
    selectOne(idx + dir);
  });
  const duplicateShape = () => {
    const part = currentPart(), indices = getSelIndices();
    if (!part || !indices.length) return;
    const added = [];
    for (const idx of indices) {
      if (!ops.insertShape(doc, part.id, part.shapes.length, structuredClone(part.shapes[idx]))) break;
      const ni = part.shapes.length - 1;
      ops.transformShape(doc, part.id, ni, ops.matTranslate(4, 4));
      added.push(ni);
    }
    if (!added.length) return;
    selectedShapes = new Set(added);
    selectedShapeIdx = added[added.length - 1];
    commit();
  };
  const deleteShape = () => {
    const part = currentPart(), indices = getSelIndices();
    if (!part || !indices.length) return;
    for (let k = indices.length - 1; k >= 0; k--) ops.removeShape(doc, part.id, indices[k]);
    selectOne(Math.max(0, Math.min(indices[0] - 1, part.shapes.length - 1)));
    commit();
  };
  const flip = (sx, sy) => {
    const part = currentPart(), indices = getSelIndices();
    if (!part || !indices.length) return;
    const bb = ops.combinedBounds(part.shapes, indices);
    if (!bb) return;
    const m = ops.matScaleAbout(sx, sy, bb.x + bb.w / 2, bb.y + bb.h / 2);
    for (const idx of indices) ops.transformShape(doc, part.id, idx, m);
    commit();
  };
  shapeUpBtn.onclick = () => reorder(1);
  shapeDownBtn.onclick = () => reorder(-1);
  shapeDupBtn.onclick = duplicateShape;
  delShapeBtn.onclick = deleteShape;
  flipHBtn.onclick = () => flip(-1, 1);
  flipVBtn.onclick = () => flip(1, -1);
  detachBtn.onclick = () => editShape((part, idx) => {
    const child = ops.shapeToNewPart(doc, part.id, idx, kindName(part.shapes[idx].kind) + ' ' + (doc.parts.length + 1));
    if (!child) return false;
    selectedPartId = child.id; selectOne(0);
  });
  moveToSel.onchange = () => {
    const to = moveToSel.value;
    if (to && ops.moveShapeToPart(doc, selectedPartId, selectedShapeIdx, to)) {
      selectedPartId = to;
      selectOne(currentPart().shapes.length - 1);
      commit();
    } else refreshInspector();
  };

  // ---------- pose ----------
  const poseOf = part => livePoses[part.id] ?? (livePoses[part.id] = basePose(part));
  angle.input.oninput = () => {
    const part = currentPart();
    if (!part) return;
    const pose = poseOf(part);
    pose.angle = Number(angle.input.value) || 0;
    angle.out.textContent = signed(pose.angle) + '°';
    fAng.input.value = String(pose.angle);
    paint();
  };
  angle.input.onchange = keyIfAuto;
  poseAlpha.input.oninput = () => {
    const part = currentPart();
    if (!part) return;
    poseOf(part).opacity = Number(poseAlpha.input.value) / 100;
    poseAlpha.out.textContent = poseAlpha.input.value + '%';
    paint();
  };
  poseAlpha.input.onchange = keyIfAuto;
  const poseField = (input, apply) => {
    input.onchange = () => {
      const part = currentPart();
      if (part && Number.isFinite(input.valueAsNumber)) { apply(poseOf(part), input.valueAsNumber); keyIfAuto(); }
      refreshInspector();
      paint();
    };
  };
  poseField(fX.input, (pose, v) => { pose.x = clamp(v, -256, 512); });
  poseField(fY.input, (pose, v) => { pose.y = clamp(v, -256, 512); });
  poseField(fAng.input, (pose, v) => { pose.angle = clamp(v, -360, 360); });
  poseField(fScale.input, (pose, v) => { pose.scaleX = pose.scaleY = clamp(v, 0.1, 4); });
  resetPoseBtn.onclick = () => {
    const part = currentPart();
    if (!part) return;
    livePoses[part.id] = basePose(part);
    keyIfAuto();
    refreshInspector();
    paint();
  };

  // ---------- canvas gestures ----------
  function stagePoint(e) {
    const r = canvas.getBoundingClientRect();
    const cam = stageCamera(r.width, r.height, doc.width, doc.height, zoom, panX, panY);
    const x = (e.clientX - r.left - cam.ox) / cam.scale, y = (e.clientY - r.top - cam.oy) / cam.scale;
    return showGrid ? { x: Math.round(x / 2) * 2, y: Math.round(y / 2) * 2 } : { x, y };
  }
  const hitAt = (pt, evald) => hitVector(doc, evald, pt.x, pt.y, {
    selectedPartId, selectedShapeIdx, selectedShapeSet: selectedShapes, tool, camScale: lastCam.scale,
  });

  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const r = canvas.getBoundingClientRect();
    const sx = e.clientX - r.left, sy = e.clientY - r.top;
    const before = stageCamera(r.width, r.height, doc.width, doc.height, zoom, panX, panY);
    const wx = (sx - before.ox) / before.scale, wy = (sy - before.oy) / before.scale;
    zoom = clamp(Math.round(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15) * 100) / 100, 0.5, 6);
    const after = stageCamera(r.width, r.height, doc.width, doc.height, zoom, panX, panY);
    panX += sx - (after.ox + wx * after.scale);
    panY += sy - (after.oy + wy * after.scale);
    paint();
  }, { passive: false });

  function finishPen(closed) {
    const nodes = draftPath;
    draftPath = penCursor = null;
    penFinish.hidden = true;
    if (!nodes || nodes.length < 2 || !addShape(pathShape(nodes, closed && nodes.length > 2))) paint();
  }
  penFinish.onclick = () => finishPen(false);

  canvas.addEventListener('dblclick', e => {
    const pt = stagePoint(e), evald = evalNow();
    if (tool === 'shape') {
      const h = hitAt(pt, evald);
      if (h?.kind === 'shape-move') {
        const sh = doc.parts.find(p => p.id === h.partId)?.shapes[h.shapeIdx];
        if (sh?.kind === 'text') { textValInp.focus(); textValInp.select(); return; }
        setTool('nodes');
      }
      return;
    }
    if ((tool !== 'nodes' && tool !== 'morph') || !currentShape()) return;
    const seg = hitBezierSegment(doc, evald, pt.x, pt.y, selectedPartId, selectedShapeIdx);
    if (seg < 0 || !ops.insertNode(doc, selectedPartId, selectedShapeIdx, seg)) return;
    selectedNodeIdx = seg + 1;
    commit();
  });

  canvas.onpointerdown = e => {
    if (!e.isPrimary || drag) return;
    stopPlay();
    e.preventDefault();
    canvas.focus({ preventScroll: true });
    const begin = data => { canvas.setPointerCapture(e.pointerId); drag = { id: e.pointerId, ...data }; };
    if (e.button === 1 || (e.button === 0 && spaceDown)) {
      spaceUsed = true;
      return begin({ kind: 'pan', startX: e.clientX, startY: e.clientY, panX, panY });
    }
    if (e.button !== 0) return;
    const pt = stagePoint(e), evald = evalNow();
    const local = partId => applyMat(invertMat(evald.get(partId).world), pt.x, pt.y);
    let part = currentPart();
    if (!part) return;

    if (tool === 'text') {
      const lp = local(part.id);
      const shape = {
        kind: 'text', x: r1(lp.x), y: r1(lp.y + 6), text: t('vecTextDefault'),
        fontSize: 16, fontFamily: 'sans', bold: true, italic: false,
        fill: fillColor !== 'none' ? fillColor : '#1c2430', stroke: 'none', strokeWidth: 0,
      };
      if (addShape(shape, part.id)) {
        setTool('shape');
        textValInp.focus();
        textValInp.select();
      }
      return;
    }
    if (tool === 'pen') {
      const lp = local(part.id);
      draftPath ??= [];
      if (draftPath.length >= 3 && Math.hypot(lp.x - draftPath[0].x, lp.y - draftPath[0].y) <= 9 / lastCam.scale) return finishPen(true);
      draftPath.push(node(r1(lp.x), r1(lp.y)));
      penCursor = lp;
      penFinish.hidden = draftPath.length < 2;
      begin({ kind: 'pen', partId: part.id, nodeIdx: draftPath.length - 1 });
      return paint();
    }
    if (DRAG_SHAPES.includes(tool)) {
      const lp = local(part.id);
      return begin({ kind: 'draw', shape: tool, partId: part.id, start: lp, points: [lp] });
    }

    const hit = hitAt(pt, evald);
    if (!hit) {
      if (tool === 'shape') {
        if (!e.shiftKey) { selectedShapes = new Set(); selectedShapeIdx = -1; refreshInspector(); }
        marquee = { x0: pt.x, y0: pt.y, x1: pt.x, y1: pt.y };
        begin({ kind: 'marquee', startWorld: pt, additive: e.shiftKey });
        return paint();
      }
      if (selectedNodeIdx >= 0) { selectedNodeIdx = -1; paint(); }
      return;
    }

    if (hit.kind === 'pick') {
      const p = doc.parts.find(x => x.id === hit.partId), sh = p?.shapes[hit.shapeIdx];
      if (!sh) return;
      if (sh.fill && sh.fill !== 'none') { fillColor = fillInp.value = sh.fill; fillOn.checked = true; }
      else { fillColor = 'none'; fillOn.checked = false; }
      if (sh.stroke && sh.stroke !== 'none') { strokeColor = strokeInp.value = sh.stroke; strokeOn.checked = true; }
      else { strokeColor = 'none'; strokeOn.checked = false; }
      strokeWidth = sh.strokeWidth ?? 2;
      swField.input.value = String(strokeWidth);
      showStatus((sh.fill !== 'none' ? sh.fill : sh.stroke), false);
      return;
    }
    if (hit.kind === 'fill') {
      const p = doc.parts.find(x => x.id === hit.partId), sh = p?.shapes[hit.shapeIdx];
      if (!sh) return;
      if (e.shiftKey) {
        sh.stroke = strokeOn.checked ? strokeInp.value : 'none';
        if (sh.stroke !== 'none' && !(sh.strokeWidth > 0)) sh.strokeWidth = Math.max(1.5, strokeWidth);
      } else {
        sh.fill = fillOn.checked ? fillInp.value : 'none';
        if (gradSel.value && sh.fill !== 'none') { sh.gradient = gradSel.value; sh.fill2 = fill2Inp.value; }
        else { delete sh.gradient; delete sh.fill2; }
      }
      selectedPartId = p.id;
      selectOne(hit.shapeIdx);
      commit();
      return;
    }

    if (hit.partId !== selectedPartId) {
      selectedNodeIdx = -1;
      selectedPartId = hit.partId;
      selectOne(hit.shapeIdx ?? 0);
    } else if (hit.shapeIdx != null) {
      if (hit.kind === 'shape-move' && e.shiftKey) {
        toggleSelect(hit.shapeIdx);
        refreshInspector();
        return paint();
      }
      if (!selectedShapes.has(hit.shapeIdx) || hit.kind === 'select' || hit.kind === 'node') {
        selectOne(hit.shapeIdx);
      } else {
        selectedShapeIdx = hit.shapeIdx;
      }
    }
    part = currentPart();
    const st = evald.get(part.id), inv = invertMat(st.world), startLocal = applyMat(inv, pt.x, pt.y);

    if (hit.kind === 'select') {
      selectedNodeIdx = -1;
      if ((tool === 'nodes' || tool === 'morph') && ops.ensurePath(doc, part.id, selectedShapeIdx)) return commit();
      refreshInspector();
      return paint();
    }
    if (hit.kind.startsWith('shape-')) {
      let indices = getSelIndices().filter(i => !part.shapes[i]?.locked && !part.shapes[i]?.hidden);
      if (!indices.length) return;
      let copied = false;
      if (hit.kind === 'shape-move' && e.altKey) {
        const added = [];
        for (const i of indices) {
          if (!ops.insertShape(doc, part.id, part.shapes.length, structuredClone(part.shapes[i]))) break;
          added.push(part.shapes.length - 1);
        }
        if (added.length) {
          indices = added;
          selectedShapes = new Set(added);
          selectedShapeIdx = added[added.length - 1];
          copied = true;
        }
      }
      const bounds = ops.combinedBounds(part.shapes, indices, st.morphs);
      begin({
        moved: copied, kind: hit.kind, partId: part.id, indices, corner: hit.corner,
        world: st.world, inv, startLocal,
        snaps: indices.map(i => ops.snapshotShape(doc, part.id, i)),
        bounds,
      });
      refreshInspector();
      return paint();
    }
    if (hit.kind === 'node') {
      const shape = part.shapes[hit.shapeIdx], i = hit.nodeIdx;
      selectedNodeIdx = i;
      let sets;
      if (ws === 'draw') {
        sets = [shape.nodes, ...doc.keyframes.map(kf => kf.poses?.[part.id]?.morphs?.[hit.shapeIdx])]
          .filter(set => set?.length === shape.nodes.length);
        if (e.altKey && hit.handle === 'anchor') {
          for (const set of sets) ops.toggleNodeSmooth(set, i, shape.closed !== false);
          return commit();
        }
      } else {
        const pose = poseOf(part);
        pose.morphs ??= {};
        pose.morphs[hit.shapeIdx] ??= structuredClone(shape.nodes);
        sets = [pose.morphs[hit.shapeIdx]];
      }
      begin({ kind: 'node', handle: hit.handle, nodeIdx: i, sets, starts: sets.map(set => ({ ...set[i] })), inv, startLocal });
      refreshInspector();
      return paint();
    }
    if (hit.kind === 'pivot') {
      return begin({ kind: 'pivot', partId: part.id, base: cloneDoc(doc), inv, startLocal });
    }
    const parentSt = part.parent ? evald.get(part.parent) : null;
    begin({
      kind: hit.kind, partId: part.id, startWorld: pt, startPose: structuredClone(poseOf(part)), origin: st.origin,
      parentInv: parentSt ? invertMat(parentSt.world) : [1, 0, 0, 1, 0, 0],
      startAngle: Math.atan2(-(pt.x - st.origin.x), pt.y - st.origin.y) * RAD,
    });
    refreshInspector();
    paint();
  };

  function dragShape(e, pt) {
    const lp = applyMat(drag.inv, pt.x, pt.y), b = drag.bounds;
    smartGuides = null;
    let m;
    if (drag.kind === 'shape-move') {
      let dx = r1(lp.x - drag.startLocal.x), dy = r1(lp.y - drag.startLocal.y);
      if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; }
      if (smartSnap && !e.altKey && !showGrid) {
        const p0 = applyMat(drag.world, b.x + dx, b.y + dy);
        const p1 = applyMat(drag.world, b.x + b.w + dx, b.y + b.h + dy);
        const wb = { x: Math.min(p0.x, p1.x), y: Math.min(p0.y, p1.y), w: Math.abs(p1.x - p0.x), h: Math.abs(p1.y - p0.y) };
        const snap = ops.computeSmartGuides(doc, evalNow(), drag.partId, new Set(drag.indices), wb, 3.5 / Math.max(0.5, zoom));
        if (snap.guides.length) {
          const a = applyMat(drag.inv, 0, 0), c = applyMat(drag.inv, snap.dx, snap.dy);
          dx = r1(dx + c.x - a.x);
          dy = r1(dy + c.y - a.y);
          smartGuides = snap.guides;
        }
      }
      m = ops.matTranslate(dx, dy);
      liveBadge = { ...pt, text: `Δ ${dx}, ${dy}` };
    } else if (drag.kind === 'shape-rotate') {
      const cx = b.x + b.w / 2, cy = b.y + b.h / 2;
      let deg = (Math.atan2(lp.y - cy, lp.x - cx) - Math.atan2(drag.startLocal.y - cy, drag.startLocal.x - cx)) * RAD;
      deg = e.shiftKey ? Math.round(deg / 15) * 15 : Math.round(deg);
      deg = ((deg + 540) % 360) - 180;
      m = ops.matRotateAbout(deg, cx, cy);
      liveBadge = { ...pt, text: signed(deg) + '°' };
    } else {
      let x0 = b.x, y0 = b.y, x1 = b.x + b.w, y1 = b.y + b.h;
      const c = drag.corner;
      if (c.includes('w')) x0 = Math.min(x1 - 1, lp.x);
      if (c.includes('e')) x1 = Math.max(x0 + 1, lp.x);
      if (c.includes('n')) y0 = Math.min(y1 - 1, lp.y);
      if (c.includes('s')) y1 = Math.max(y0 + 1, lp.y);
      if (e.shiftKey && c.length === 2) {
        const k = Math.max((x1 - x0) / b.w, (y1 - y0) / b.h);
        if (c.includes('w')) x0 = x1 - b.w * k; else x1 = x0 + b.w * k;
        if (c.includes('n')) y0 = y1 - b.h * k; else y1 = y0 + b.h * k;
      }
      m = ops.matBounds(b, { x: x0, y: y0, w: x1 - x0, h: y1 - y0 });
      liveBadge = { ...pt, text: Math.round(x1 - x0) + ' × ' + Math.round(y1 - y0) };
    }
    drag.indices.forEach((idx, k) => ops.applyShapeAffine(doc, drag.partId, idx, drag.snaps[k], m));
  }
  function dragDraw(e, pt, evald) {
    const lp = applyMat(invertMat(evald.get(drag.partId).world), pt.x, pt.y), a = drag.start;
    let dx = lp.x - a.x, dy = lp.y - a.y;
    if (drag.shape === 'pencil') {
      const last = drag.points[drag.points.length - 1];
      if (Math.hypot(lp.x - last.x, lp.y - last.y) >= 0.6) drag.points.push(lp);
      draftStroke = drag.points;
      return;
    }
    if (drag.shape === 'line') {
      if (e.shiftKey) {
        const ang = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4), len = Math.hypot(dx, dy);
        dx = Math.cos(ang) * len; dy = Math.sin(ang) * len;
      }
      draftShape = Math.hypot(dx, dy) < 1 ? null : pathShape([node(r1(a.x), r1(a.y)), node(r1(a.x + dx), r1(a.y + dy))], false);
      liveBadge = { ...pt, text: String(Math.round(Math.hypot(dx, dy))) };
      return;
    }
    if (e.shiftKey) { const side = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * side; dy = Math.sign(dy || 1) * side; }
    const x = r1(Math.min(a.x, a.x + dx)), y = r1(Math.min(a.y, a.y + dy)), w = r1(Math.abs(dx)), h = r1(Math.abs(dy));
    if (drag.shape === 'poly') {
      const r = Math.hypot(dx, dy);
      draftShape = r < 3 ? null : { kind: 'poly', points: starPoints(a.x, a.y, r, r * 0.46, 5), ...newStyle() };
      liveBadge = { ...pt, text: 'R ' + Math.round(r) };
      return;
    }
    draftShape = w < 2 || h < 2 ? null : drag.shape === 'rect'
      ? { kind: 'rect', x, y, w, h, rx: Math.min(4, w / 2, h / 2), ...newStyle() }
      : { kind: 'ellipse', x: x + w / 2, y: y + h / 2, rx: w / 2, ry: h / 2, ...newStyle() };
    liveBadge = { ...pt, text: Math.round(w) + ' × ' + Math.round(h) };
  }
  const CURSORS = { rotate: 'grab', 'shape-rotate': 'grab', 'shape-move': 'move', move: 'move', pivot: 'move', ik: 'grab', node: 'move', pick: 'crosshair', fill: 'pointer' };

  canvas.onpointermove = e => {
    const pt = stagePoint(e);
    if (!drag) {
      if (playing) return;
      if (tool === 'pen' && draftPath?.length && currentPart()) {
        const st = evalNow().get(currentPart().id);
        if (st) { penCursor = applyMat(invertMat(st.world), pt.x, pt.y); paint(); }
        return;
      }
      const hit = draftPath || DRAG_SHAPES.includes(tool) || tool === 'pen' || tool === 'text' ? null : hitAt(pt, evalNow());
      canvas.style.cursor = spaceDown ? 'grab'
        : tool === 'text' ? 'text'
          : !hit ? 'crosshair'
            : hit.kind === 'shape-resize' ? ({ n: 'ns', s: 'ns', e: 'ew', w: 'ew', nw: 'nwse', se: 'nwse' }[hit.corner] ?? 'nesw') + '-resize'
              : CURSORS[hit.kind] ?? 'pointer';
      const nextPart = hit?.partId ?? null, nextShape = hit?.shapeIdx ?? null;
      if (nextPart !== hoveredPartId || nextShape !== hoveredShapeIdx) { hoveredPartId = nextPart; hoveredShapeIdx = nextShape; paint(); }
      return;
    }
    if (drag.id !== e.pointerId) return;
    drag.moved = true;
    if (drag.kind === 'pan') {
      panX = drag.panX + e.clientX - drag.startX;
      panY = drag.panY + e.clientY - drag.startY;
    } else if (drag.kind === 'marquee') {
      marquee = { x0: drag.startWorld.x, y0: drag.startWorld.y, x1: pt.x, y1: pt.y };
    } else if (drag.kind === 'pen') {
      const lp = applyMat(invertMat(evalNow().get(drag.partId).world), pt.x, pt.y), n = draftPath[drag.nodeIdx];
      n.outX = r1(lp.x); n.outY = r1(lp.y);
      n.inX = r1(n.x * 2 - lp.x); n.inY = r1(n.y * 2 - lp.y);
      penCursor = lp;
    } else if (drag.kind === 'draw') {
      dragDraw(e, pt, evalNow());
    } else if (drag.kind.startsWith('shape-')) {
      dragShape(e, pt);
    } else if (drag.kind === 'node') {
      const lp = applyMat(drag.inv, pt.x, pt.y);
      const dx = lp.x - drag.startLocal.x, dy = lp.y - drag.startLocal.y;
      drag.sets.forEach((set, k) => {
        const n = set[drag.nodeIdx], from = drag.starts[k];
        if (drag.handle === 'anchor') {
          for (const key of ['x', 'inX', 'outX']) n[key] = r1(from[key] + dx);
          for (const key of ['y', 'inY', 'outY']) n[key] = r1(from[key] + dy);
          return;
        }
        const [hx, hy, ox, oy] = drag.handle === 'in' ? ['inX', 'inY', 'outX', 'outY'] : ['outX', 'outY', 'inX', 'inY'];
        n[hx] = r1(from[hx] + dx); n[hy] = r1(from[hy] + dy);
        if (!e.altKey && Math.hypot(from[ox] - from.x, from[oy] - from.y) > 0.01) {
          n[ox] = r1(n.x * 2 - n[hx]); n[oy] = r1(n.y * 2 - n[hy]);
        }
      });
      liveBadge = { ...pt, text: `${Math.round(lp.x)}, ${Math.round(lp.y)}` };
    } else if (drag.kind === 'pivot') {
      const lp = applyMat(drag.inv, pt.x, pt.y);
      const dx = r1(lp.x - drag.startLocal.x), dy = r1(lp.y - drag.startLocal.y);
      doc = cloneDoc(drag.base);
      ops.movePivot(doc, drag.partId, dx, dy);
      liveBadge = { ...pt, text: `Δ ${dx}, ${dy}` };
    } else if (drag.kind === 'ik') {
      livePoses = solveChainIK(doc, livePoses, drag.partId, pt.x, pt.y, 3);
      liveBadge = { ...pt, text: 'IK ' + signed(Math.round(livePoses[drag.partId]?.angle ?? 0)) + '°' };
      refreshInspector();
    } else if (drag.kind === 'rotate') {
      const now = Math.atan2(-(pt.x - drag.origin.x), pt.y - drag.origin.y) * RAD;
      let delta = ((now - drag.startAngle) % 360 + 540) % 360 - 180;
      if (e.shiftKey) delta = Math.round(delta / 15) * 15;
      const pose = livePoses[drag.partId];
      pose.angle = r1(drag.startPose.angle + delta);
      liveBadge = { ...pt, text: signed(pose.angle) + '°' };
      refreshInspector();
    } else if (drag.kind === 'move') {
      const a = applyMat(drag.parentInv, drag.startWorld.x, drag.startWorld.y), b = applyMat(drag.parentInv, pt.x, pt.y);
      const pose = livePoses[drag.partId];
      pose.x = r1(drag.startPose.x + b.x - a.x);
      pose.y = r1(drag.startPose.y + b.y - a.y);
      liveBadge = { ...pt, text: `X ${pose.x}  Y ${pose.y}` };
      refreshInspector();
    }
    paint();
  };

  canvas.onpointerup = e => {
    if (!drag || drag.id !== e.pointerId) return;
    const done = drag;
    drag = liveBadge = smartGuides = null;
    if (done.kind === 'marquee') {
      const box = marquee;
      marquee = null;
      if (box && Math.hypot(box.x1 - box.x0, box.y1 - box.y0) > 2) {
        const mx0 = Math.min(box.x0, box.x1), my0 = Math.min(box.y0, box.y1);
        const mx1 = Math.max(box.x0, box.x1), my1 = Math.max(box.y0, box.y1);
        const evald = evalNow();
        const collectHits = part => {
          const st = evald.get(part.id);
          if (!st) return [];
          const found = [];
          part.shapes.forEach((sh, idx) => {
            if (sh.hidden || sh.locked) return;
            const bb = shapeBounds(sh, st.morphs?.[idx]);
            if (!bb) return;
            const pts = [
              applyMat(st.world, bb.x, bb.y), applyMat(st.world, bb.x + bb.w, bb.y),
              applyMat(st.world, bb.x + bb.w, bb.y + bb.h), applyMat(st.world, bb.x, bb.y + bb.h),
            ];
            const sx0 = Math.min(...pts.map(p => p.x)), sx1 = Math.max(...pts.map(p => p.x));
            const sy0 = Math.min(...pts.map(p => p.y)), sy1 = Math.max(...pts.map(p => p.y));
            if (sx1 >= mx0 && sx0 <= mx1 && sy1 >= my0 && sy0 <= my1) found.push(idx);
          });
          return found;
        };
        let targetPart = currentPart(), hits = targetPart ? collectHits(targetPart) : [];
        if (!hits.length) {
          for (const p of [...doc.parts].sort((a, b) => b.z - a.z)) {
            const h = collectHits(p);
            if (h.length) { targetPart = p; hits = h; break; }
          }
        }
        if (hits.length && targetPart) {
          if (targetPart.id !== selectedPartId) selectedShapes = new Set();
          selectedPartId = targetPart.id;
          if (!done.additive) selectedShapes = new Set(hits);
          else for (const i of hits) selectedShapes.add(i);
          selectedShapeIdx = hits[hits.length - 1];
        }
      }
      refreshInspector();
      return paint();
    }
    if (done.kind === 'pan' || done.kind === 'pen') return paint();
    if (done.kind === 'draw') {
      let shape = draftShape;
      if (done.shape === 'pencil') {
        const fit = ops.fitFreehand(done.points, { tolerance: 0.9, closeWithin: 7 });
        shape = fit && pathShape(fit.nodes, fit.closed);
      }
      draftShape = draftStroke = null;
      if (!addShape(shape, done.partId)) paint();
      return;
    }
    if (!done.moved) return paint();
    if (ws === 'draw') return commit();
    keyIfAuto();
    paint();
  };
  canvas.onpointercancel = () => {
    if (drag?.kind === 'pivot') doc = drag.base;
    else if (drag?.kind?.startsWith('shape-')) {
      drag.indices.forEach((idx, k) => ops.applyShapeAffine(doc, drag.partId, idx, drag.snaps[k], ops.matTranslate(0, 0)));
    }
    drag = draftShape = draftStroke = marquee = smartGuides = liveBadge = null;
    paint();
  };
  canvas.onpointerleave = () => {
    if (penCursor) { penCursor = null; paint(); }
    if (!drag && hoveredPartId) { hoveredPartId = hoveredShapeIdx = null; paint(); }
  };

  // ---------- keyboard ----------
  const onKeyUp = e => {
    if (e.code !== 'Space' || !spaceDown) return;
    spaceDown = false;
    canvas.style.cursor = 'crosshair';
    if (!spaceUsed && ws === 'anim' && !host.hidden && wrap.isConnected) togglePlay();
  };
  window.addEventListener('keyup', onKeyUp);
  const closeMenus = e => {
    for (const menu of [help, exportMenu]) if (menu.open && !menu.contains(e.target)) menu.open = false;
  };
  document.addEventListener('pointerdown', closeMenus);

  function nudge(dx, dy) {
    const part = currentPart();
    if (!part) return;
    if (ws === 'draw') {
      const indices = getSelIndices().filter(i => !part.shapes[i]?.locked);
      if (!indices.length) return;
      for (const idx of indices) ops.transformShape(doc, part.id, idx, ops.matTranslate(dx, dy));
      return commit();
    }
    const pose = poseOf(part);
    pose.x = r1(pose.x + dx); pose.y = r1(pose.y + dy);
    keyIfAuto();
    refreshInspector();
    paint();
  }
  function key(e) {
    const mod = e.ctrlKey || e.metaKey;
    const typing = e.target?.matches?.('input:not([type=range]):not([type=checkbox]):not([type=color]),select,textarea');
    if (mod && e.code === 'KeyS') {
      if (!e.repeat) saveProjectVector();
      return true;
    }
    if (e.key === 'Escape') {
      if (help.open || exportMenu.open) { help.open = exportMenu.open = false; return true; }
      if (drag) canvas.onpointercancel();
      if (cancelDraft()) { paint(); return true; }
      return false;
    }
    if (typing) return false;
    if (mod) {
      if (e.code === 'KeyZ' || e.code === 'KeyY') return undoRedo(e.shiftKey || e.code === 'KeyY');
      if (e.code === 'KeyA' && ws === 'draw') {
        const part = currentPart();
        if (part) {
          const all = part.shapes.map((s, i) => (!s.hidden && !s.locked ? i : -1)).filter(i => i >= 0);
          if (all.length) { selectedShapes = new Set(all); selectedShapeIdx = all[all.length - 1]; refreshInspector(); paint(); }
        }
        return true;
      }
      if (e.code === 'KeyC') {
        if (ws === 'draw') {
          const part = currentPart(), indices = getSelIndices();
          if (part && indices.length) clipboard = { shapes: indices.map(i => structuredClone(part.shapes[i])) };
        } else {
          clipboard = { poses: structuredClone(livePoses) };
        }
        return true;
      }
      if (e.code === 'KeyV') {
        if (ws === 'draw' && clipboard?.shapes?.length) {
          const part = currentPart();
          if (!part) return true;
          const added = [];
          for (const sh of clipboard.shapes) {
            if (!ops.insertShape(doc, part.id, part.shapes.length, ops.affineShape(structuredClone(sh), ops.matTranslate(4, 4)))) break;
            added.push(part.shapes.length - 1);
          }
          if (added.length) { selectedShapes = new Set(added); selectedShapeIdx = added[added.length - 1]; commit(); }
        } else if (ws === 'anim' && clipboard?.poses) {
          for (const part of doc.parts) if (clipboard.poses[part.id]) livePoses[part.id] = structuredClone(clipboard.poses[part.id]);
          captureKeyframe();
          refreshAll();
        }
        return true;
      }
      if (e.code === 'KeyD' && ws === 'draw') { duplicateShape(); return true; }
      return false;
    }
    if (e.altKey) return false;
    if (e.code === 'Space') {
      if (!e.repeat) { spaceDown = true; spaceUsed = false; canvas.style.cursor = 'grab'; }
      return true;
    }
    if (e.key === 'Enter') { if (draftPath?.length >= 2) finishPen(false); return true; }
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (draftPath?.length) {
        draftPath.pop();
        if (!draftPath.length) cancelDraft();
        else penFinish.hidden = draftPath.length < 2;
        paint();
        return true;
      }
      if (ws === 'anim' && tool !== 'morph') deleteKeyframe();
      else if ((tool === 'nodes' || tool === 'morph') && selectedNodeIdx >= 0) {
        if (ops.removeNode(doc, selectedPartId, selectedShapeIdx, selectedNodeIdx)) { selectedNodeIdx = -1; commit(); }
      } else if (ws === 'draw') deleteShape();
      return true;
    }
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (arrow) { const k = e.shiftKey ? 5 : 1; nudge(arrow[0] * k, arrow[1] * k); return true; }
    if (e.code === 'Digit1') { setWorkspace('draw'); return true; }
    if (e.code === 'Digit2') { setWorkspace('anim'); return true; }
    if (e.code === 'KeyG') { toggleGrid(); return true; }
    if (ws === 'draw' && e.code === 'BracketRight') { reorder(1); return true; }
    if (ws === 'draw' && e.code === 'BracketLeft') { reorder(-1); return true; }
    if (ws === 'anim' && e.code === 'Comma') { jumpKey(-1); return true; }
    if (ws === 'anim' && e.code === 'Period') { jumpKey(1); return true; }
    const found = TOOLS[ws].find(item => item && 'Key' + item[1] === e.code);
    if (found) { setTool(found[0]); return true; }
    return false;
  }

  setTool('shape');
  refreshAll();

  return {
    get dirty() { return dirty; },
    show() { refreshAll(); },
    hide() { stopPlay(); spaceDown = false; },
    stop: stopPlay,
    destroy() {
      stopPlay();
      ro.disconnect();
      window.removeEventListener('keyup', onKeyUp);
      document.removeEventListener('pointerdown', closeMenus);
    },
    openFile,
    key,
  };
}
