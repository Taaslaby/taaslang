// Fixed local SVG paths, not project data or an icon dependency.
const paths = {
  pencil: 'M4 16 16 4l4 4L8 20H4Z M13 7l4 4 M4 16l4 4',
  eraser: 'M3 14 14 3l7 7-10 10H8Z M8 9l8 8 M11 20h10',
  fill: 'M3 13 13 3l7 7-10 10Z M6 3l7 7 M4 13h12 M20 15q-4 5 0 6 4-1 0-6Z',
  line: 'M4 17h3v3H4Z M17 4h3v3h-3Z M7 17 17 7',
  rect: 'M3 5h18v14H3Z M7 9h10v6H7Z',
  circle: 'M12 4a8 8 0 1 0 0 16 8 8 0 1 0 0-16Z',
  outline: 'M4 4h16v16H4Z M9 9h6v6H9Z',
  mirror: 'M12 3v18 M5 7l4 5-4 5 M19 7l-4 5 4 5',
  pick: 'm4 20 1-5L16 4q2-2 4 0t0 4L9 19Z M11 6l7 7 M7 14l3 3',
  select: 'M4 8V4h4 M11 4h2 M16 4h4v4 M20 11v2 M20 16v4h-4 M13 20h-2 M8 20H4v-4 M4 13v-2',
  move: 'M12 2v20 M2 12h20 M9 5l3-3 3 3 M9 19l3 3 3-3 M5 9l-3 3 3 3 M19 9l3 3-3 3',
  pan: 'M6 14V7a1.5 1.5 0 0 1 3 0v5-8a1.5 1.5 0 0 1 3 0v8-7a1.5 1.5 0 0 1 3 0v7-4a1.5 1.5 0 0 1 3 0v7l-2 6H9l-6-7q-1-3 3 0Z',
  left: 'M9 5 3 11l6 6 M4 11h10q6 0 6 7',
  right: 'M15 5l6 6-6 6 M20 11H10q-6 0-6 7',
  grid: 'M3 3h18v18H3Z M9 3v18 M15 3v18 M3 9h18 M3 15h18',
  flipX: 'M12 3v18 M3 18h5V6Z M21 18h-5V6Z',
  flipY: 'M3 12h18 M6 3v5h12Z M6 21v-5h12Z',
  duplicate: 'M8 8h12v12H8Z M4 15V4h11',
  trash: 'M4 6h16 M6 6l1 15h10l1-15 M9 6V3h6v3 M10 10v7 M14 10v7',
  open: 'M3 8V5h7l2 3h8v3 M3 8v11h15l4-8H6l-3 8',
  save: 'M12 3v12 M7 10l5 5 5-5 M4 15v5h16v-5',
  layers: 'M3 7l9-4 9 4-9 4Z M3 12l9 4 9-4 M3 17l9 4 9-4',
  eye: 'M2 12Q12-2 22 12 12 26 2 12Z M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
  off: 'M3 3l18 18 M3 11q5-6 7-5 M14 6q6 3 7 6l-3 3 M5 14q5 5 9 4',
  full: 'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5',
  resize: 'M6 20l14-14 M12 20l8-8 M18 20l2-2',
};
export const toolKeys = { pencil: 'P', eraser: 'E', fill: 'F', line: 'L', rect: 'R', circle: 'O', pick: 'I',
  select: 'S', move: 'V', pan: 'H' };

export function el(tag, className = '', text = '') {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', paths[name]);
  svg.append(path);
  return svg;
}
export function control(label, drawing, text, tip = label) {
  const b = el('button', 'ui-btn ui-btn--compact');
  b.type = 'button';
  b.title = tip;
  b.setAttribute('aria-label', label);
  if (drawing) b.append(icon(drawing));
  if (text) b.append(el('span', '', text));
  return b;
}

export function buildView(panel, t, source, uses) {
  panel.classList.add('px-window');
  panel.parentElement.classList.add('px-shade');
  panel.setAttribute('aria-labelledby', 'px-title');
  panel.setAttribute('aria-describedby', 'px-status');
  const v = {};
  const add = (name, node) => {
    node.id = 'px-' + name;
    v[name] = node;
    return node;
  };
  const button = (name, key, drawing, text) => add(name, control(t(key), drawing, text));
  const group = name => add(name, el('div', 'px-' + name));
  const field = (name, type, key, value, min, max) => {
    const input = add(name, el('input', 'ui-field'));
    input.type = type;
    input.setAttribute('aria-label', t(key));
    if (min != null) { input.min = min; input.max = max; }
    input.value = value;
    return input;
  };
  const action = (name, key) => {
    const b = button(name, key, null, t(key));
    b.dataset.popupAction = name;
    return b;
  };
  const header = group('header');
  const title = add('title', el('h2', '', t('pixelTitle')));
  const modes = group('modes');
  modes.setAttribute('role', 'tablist');
  const modePixel = add('modePixel', el('button', 'ui-btn ui-btn--compact ui-btn--toggle', t('editorModePixel')));
  modePixel.type = 'button'; modePixel.role = 'tab'; modePixel.setAttribute('aria-selected', 'true'); modePixel.setAttribute('aria-pressed', 'true');
  const modeVector = add('modeVector', el('button', 'ui-btn ui-btn--compact ui-btn--toggle', t('editorModeVector')));
  modeVector.type = 'button'; modeVector.role = 'tab'; modeVector.setAttribute('aria-selected', 'false'); modeVector.setAttribute('aria-pressed', 'false');
  modes.append(modePixel, modeVector);
  const name = field('name', 'text', 'pixelName', source?.name ?? t('pixelDefault'));
  name.autocomplete = 'off';
  name.spellcheck = false;
  name.setAttribute('aria-describedby', 'px-status');
  const file = add('file', el('input'));
  file.type = 'file';
  file.accept = '.png,.taaspixel,.taasvec,.svg';
  file.hidden = true;
  header.append(title, modes, name, file, button('open', 'pixelOpen', 'open', t('pixelOpenShort')),
    button('png', 'pixelExport', 'save', 'PNG'), button('source', 'pixelSource', 'layers', '↓ .taaspixel'),
    button('max', 'pixelMax', 'full'), action('close', 'popupClose'));
  v.close.textContent = '×';
  v.close.classList.add('ui-btn--quiet');
  const commands = group('commands');
  const brush = add('brush', el('select', 'ui-field px-brush-sel'));
  brush.setAttribute('aria-label', t('pixelBrush'));
  brush.title = t('pixelBrush');
  for (const s of [1, 2, 3, 4]) brush.append(new Option(s + ' px', String(s)));
  const mirrorBtn = button('mirror', 'pixelMirror', 'mirror');
  mirrorBtn.classList.add('ui-btn--toggle');
  mirrorBtn.setAttribute('aria-pressed', 'false');
  commands.append(button('undo', 'pixelUndo', 'left'), button('redo', 'pixelRedo', 'right'),
    button('size', 'pixelSize', null, '32 × 32'), brush, mirrorBtn, button('flipX', 'pixelFlipX', 'flipX'),
    button('flipY', 'pixelFlipY', 'flipY'), button('outline', 'pixelOutline', 'outline'), button('clear', 'pixelClear', 'trash'),
    button('deselect', 'pixelDeselect', null, '⌧'), el('span', 'px-space'),
    button('grid', 'pixelGrid', 'grid'), button('out', 'pixelZoomOut', null, '−'),
    button('fit', 'pixelFit', null, '1×'), button('in', 'pixelZoomIn', null, '+'));
  const sizing = group('sizing');
  sizing.hidden = true;
  v.size.setAttribute('aria-controls', sizing.id);
  v.size.setAttribute('aria-expanded', 'false');
  const scale = el('label', 'px-scale');
  scale.append(field('scale', 'checkbox', 'pixelScale', 'on'), t('pixelScale'));
  sizing.append(field('w', 'number', 'pixelWidth', 32, 1, 256), ' × ', field('h', 'number', 'pixelHeight', 32, 1, 256),
    scale, button('resize', 'pixelApply', null, t('pixelApply')));
  const body = group('body');
  const tools = group('tools');
  tools.setAttribute('role', 'group');
  tools.setAttribute('aria-label', t('pixelTools'));
  v.toolsList = new Map();
  for (const [mode, shortcut] of Object.entries(toolKeys)) {
    const label = t('pixel' + mode[0].toUpperCase() + mode.slice(1));
    const b = control(label, mode, label, label + ' (' + shortcut + ')');
    b.dataset.pixelTool = mode;
    b.classList.add('ui-btn--toggle');
    tools.append(b);
    v.toolsList.set(mode, b);
  }

  const centre = group('centre'), viewport = group('viewport'), mat = group('mat'), board = group('board');
  const onion = add('onionCanvas', el('canvas', 'px-onion-canvas'));
  onion.setAttribute('aria-hidden', 'true');
  const canvas = v.canvas = el('canvas');
  canvas.id = 'pixel-canvas';
  canvas.tabIndex = 0;
  canvas.setAttribute('aria-label', t('pixelCanvas'));
  const outline = group('selection'), cursor = group('cursor');
  outline.hidden = true;
  board.append(onion, canvas, outline, cursor);
  mat.append(board);
  viewport.append(mat);
  const coords = group('coords');
  const fill = el('label', 'px-solid');
  fill.append(field('filled', 'checkbox', 'pixelSolid', 'on'), t('pixelSolid'));
  fill.hidden = true;
  v.solid = fill;
  coords.append(add('pos', el('span')), add('area', el('span')), fill);
  const timeline = group('timeline');
  centre.append(viewport, coords, timeline);

  const side = group('side'), tabs = group('tabs');
  tabs.append(button('coloursTab', 'pixelColour', null, t('pixelColour')),
    button('layersTab', 'pixelLayers', null, t('pixelLayers')));
  const colours = group('colours'), proof = group('proof');
  const preview = add('preview', el('canvas'));
  preview.setAttribute('aria-label', t('pixelPreview') + ' 1:1');
  proof.append(preview);
  const stats = group('stats'), ink = group('ink');
  const info = el('strong', '', t('pixelPreview') + ' 1:1');
  const code = field('hex', 'search', 'pixelHex', '#ca3b50');
  code.maxLength = 7; code.spellcheck = false;
  ink.append(field('colour', 'color', 'pixelColour', '#ca3b50'), code);
  const alphaRow = el('label', 'px-line', t('pixelAlpha'));
  alphaRow.append(add('value', el('output', '', '255')));
  stats.append(info, ink, alphaRow, field('alpha', 'range', 'pixelAlpha', 255, 0, 255));
  colours.append(proof, stats, group('swatches'));
  const layers = group('layers'), head = group('layerTitle');
  head.append(el('strong', '', t('pixelLayers')), el('span', 'px-space'), button('add', 'pixelAdd', null, '+'),
    button('duplicate', 'pixelDuplicate', 'duplicate'), button('remove', 'pixelDelete', 'trash'));
  const layerName = field('layerName', 'search', 'pixelLayerName', '');
  layerName.maxLength = 48;
  const order = group('order');
  order.append(layerName, button('up', 'pixelUp', null, '↑'), button('down', 'pixelDown', null, '↓'));
  const opacity = el('label', 'px-line', t('pixelOpacity'));
  opacity.append(field('opacity', 'range', 'pixelOpacity', 255, 0, 255));
  layers.append(head, group('list'), order, opacity);
  side.append(tabs, colours, layers);
  body.append(tools, centre, side);

  const footer = group('footer');
  const status = add('status', el('span', 'ui-popup-error'));
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  const count = source ? (uses?.objects?.length ?? 0) + (uses?.references ?? 0) + Number(uses?.background ?? false) + (uses?.animations?.length ?? 0) : 0;
  footer.append(status, action('cancel', 'popupCancel'));
  if (source) {
    const label = t('pixelReplace') + ' · ' + count;
    footer.append(add('replace', control(label, null, label)));
  }
  footer.append(action('accept', source ? 'pixelCopy' : 'assetCreate'), button('grip', 'pixelGrip', 'resize'));
  v.accept.classList.add('ui-btn--primary');
  v.grip.classList.add('ui-btn--quiet');
  v.grip.setAttribute('aria-keyshortcuts', 'ArrowUp ArrowDown ArrowLeft ArrowRight');
  const confirm = group('confirm');
  confirm.hidden = true;
  confirm.append(add('question', el('strong')), button('back', 'popupCancel', null, t('popupCancel')),
    button('yes', 'pixelConfirm', null, t('pixelConfirm')));
  v.yes.classList.add('ui-btn--danger');
  const vectorHost = group('vectorHost');
  vectorHost.hidden = true;
  panel.append(header, commands, sizing, body, vectorHost, footer, confirm);
  return v;
}
