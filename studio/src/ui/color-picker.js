import { popupSurface } from './popup.js';

export const COLOUR = /^#[0-9a-f]{6}$/;
const SWATCHES = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308', '#84cc16', '#22c55e', '#14b8a6', '#06b6d4',
  '#3b82f6', '#6366f1', '#8b5cf6', '#d946ef', '#ec4899', '#ffffff', '#94a3b8', '#16213e',
];
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

export function normalizeColour(raw) {
  const hex = String(raw ?? '').trim().toLowerCase();
  return COLOUR.test(hex) ? hex : null;
}

function rgb(hex) { return [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255); }

export function contrastInk(hex) {
  const linear = rgb(hex).map(v => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const luminance = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
  return luminance > Math.sqrt(0.05 * 1.05) - 0.05 ? '#000000' : '#ffffff';
}

function toHsv(hex, fallbackHue) {
  const [r, g, b] = rgb(hex), v = Math.max(r, g, b), delta = v - Math.min(r, g, b);
  const h = delta ? 60 * (v === r ? (g - b) / delta : v === g ? 2 + (b - r) / delta : 4 + (r - g) / delta) : fallbackHue;
  return { h: (h + 360) % 360, s: v ? delta / v : 0, v };
}

function toHex({ h, s, v }) {
  const channel = n => {
    const k = (n + h / 60) % 6;
    return Math.round(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1)))).toString(16).padStart(2, '0');
  };
  return '#' + channel(5) + channel(3) + channel(1);
}

function node(tag, className, label) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (label) el.textContent = label;
  return el;
}

function action(label, style, run) {
  const button = node('button', 'ui-btn ui-btn--' + style, label);
  button.type = 'button';
  button.addEventListener('click', run);
  return button;
}

function paintSample(sample, hex) {
  sample.dataset.colour = hex;
  sample.style.backgroundColor = hex;
  sample.style.color = contrastInk(hex);
  sample.textContent = hex.toUpperCase();
}

/** One draft per popup. A swatch, pointer drag or slider never changes its caller. */
export function chooseColour({ original, t, opener, signal }) {
  const initial = normalizeColour(original) ?? '#16213e';
  return popupSurface({ opener, signal }, (panel, finish) => {
    panel.classList.add('taas-colour-popup');
    panel.setAttribute('aria-labelledby', 'taas-colour-title');
    const heading = node('h2', '', t('editor.colour'));
    heading.id = 'taas-colour-title';
    const samples = node('div', 'taas-colour-samples');
    const preview = node('span', 'taas-colour-sample');
    for (const [label, sample] of [[t('editor.colour'), node('span', 'taas-colour-sample')], [t('action.preview'), preview]]) {
      const item = node('div');
      item.append(node('span', 'taas-colour-caption', label), sample);
      samples.append(item);
      paintSample(sample, initial);
    }
    preview.id = 'taas-colour-preview';

    const plane = node('div', 'taas-colour-plane');
    plane.setAttribute('aria-hidden', 'true');
    const target = node('i', 'taas-colour-target');
    plane.append(target);
    const channels = node('div', 'taas-colour-channels');

    const grid = node('div', 'taas-colour-grid');
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', t('editor.colours'));
    const label = node('label', 'taas-colour-exact', t('pixelHex'));
    const exact = node('input', 'ui-field taas-colour-hex');
    exact.type = 'text';
    exact.autocomplete = 'off';
    exact.autocapitalize = 'none';
    exact.spellcheck = false;
    exact.maxLength = 7;
    exact.setAttribute('aria-describedby', 'taas-colour-error');
    label.append(exact);
    const error = node('small', 'ui-popup-error');
    error.id = 'taas-colour-error';
    error.setAttribute('role', 'alert');

    let draft = initial, hsv = toHsv(initial, 0), cursor = Math.max(0, SWATCHES.indexOf(initial)), pointer;
    const controls = [];
    for (const [channel, key, max] of [
      ['h', 'colourHue', 359], ['s', 'colourSaturation', 100], ['v', 'colourBrightness', 100],
    ]) {
      const wrap = node('label', 'taas-colour-channel', t(key));
      const slider = node('input');
      slider.type = 'range';
      slider.min = '0';
      slider.max = String(max);
      slider.step = '1';
      slider.dataset.colourChannel = channel;
      slider.addEventListener('input', () => {
        hsv[channel] = slider.valueAsNumber / (channel === 'h' ? 1 : 100);
        update(toHex(hsv), true);
      });
      wrap.append(slider);
      channels.append(wrap);
      controls.push(slider);
    }

    const swatches = SWATCHES.map((hex, i) => {
      const button = node('button', 'taas-colour-swatch');
      button.type = 'button';
      button.dataset.colour = hex;
      button.title = hex.toUpperCase();
      button.setAttribute('aria-label', button.title);
      button.style.backgroundColor = hex;
      button.style.color = contrastInk(hex);
      button.addEventListener('click', () => {
        cursor = i;
        setHex(hex);
      });
      grid.append(button);
      return button;
    });
    exact.addEventListener('input', () => {
      exact.removeAttribute('aria-invalid');
      error.textContent = '';
      const hex = normalizeColour(exact.value);
      if (hex) setHex(hex, false);
    });

    function update(hex, writeText) {
      draft = hex;
      paintSample(preview, hex);
      plane.style.setProperty('--picker-pure', 'hsl(' + hsv.h + ' 100% 50%)');
      target.style.left = (hsv.s * 100) + '%';
      target.style.top = ((1 - hsv.v) * 100) + '%';
      for (const input of controls) {
        const channel = input.dataset.colourChannel;
        input.value = String(Math.round(hsv[channel] * (channel === 'h' ? 1 : 100)));
      }
      swatches.forEach((s, i) => {
        s.tabIndex = i === cursor ? 0 : -1;
        s.setAttribute('aria-pressed', String(SWATCHES[i] === hex));
      });
      if (writeText) exact.value = draft;
      exact.removeAttribute('aria-invalid');
      error.textContent = '';
    }
    function setHex(hex, writeText = true) {
      hsv = toHsv(hex, hsv.h);
      update(hex, writeText);
    }
    function point(event) {
      const box = plane.getBoundingClientRect();
      if (!box.width || !box.height) return;
      hsv.s = clamp((event.clientX - box.left) / box.width, 0, 1);
      hsv.v = clamp(1 - (event.clientY - box.top) / box.height, 0, 1);
      update(toHex(hsv), true);
    }
    plane.addEventListener('pointerdown', event => {
      if (!event.isPrimary || event.button !== 0 || pointer != null) return;
      event.preventDefault();
      pointer = event.pointerId;
      plane.setPointerCapture(pointer);
      point(event);
    });
    plane.addEventListener('pointermove', event => { if (pointer === event.pointerId) point(event); });
    for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) {
      plane.addEventListener(event, e => { if (pointer === e.pointerId) pointer = undefined; });
    }

    function commit() {
      const hex = normalizeColour(exact.value);
      if (hex) finish(hex);
      else {
        exact.setAttribute('aria-invalid', 'true');
        error.textContent = t('colourInvalid');
        exact.focus();
      }
    }
    const footer = node('div', 'ui-popup-actions');
    const cancel = action(t('action.cancel'), 'secondary', () => finish(false));
    const apply = action(t('action.apply'), 'primary', commit);
    cancel.dataset.colourCancel = '';
    apply.dataset.colourApply = '';
    footer.append(cancel, apply);
    panel.append(heading, samples, plane, channels, grid, label, error, footer);
    update(initial, true);
    return {
      initial: () => swatches[cursor],
      order: () => [...controls, swatches[cursor], exact, cancel, apply],
      key(event) {
        if (event.target === exact && event.key === 'Enter') { if (!event.repeat) commit(); return true; }
        if (!swatches.includes(event.target)) return false;
        const cols = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
        const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -cols, ArrowDown: cols }[event.key];
        if (event.key === 'Home') cursor = 0;
        else if (event.key === 'End') cursor = swatches.length - 1;
        else if (offset) cursor = clamp(cursor + offset, 0, swatches.length - 1);
        else return false;
        setHex(SWATCHES[cursor]);
        swatches[cursor].focus();
        return true;
      },
    };
  });
}

export function mountColourPickerDemo({ root, t }) {
  if (!root) return;
  let colour = '#6366f1';
  const swatch = action('', 'secondary', async () => {
    const next = await chooseColour({ original: colour, t, opener: swatch });
    if (typeof next === 'string') { colour = next; show(); }
  });
  swatch.id = 'kit-colour-open';
  swatch.classList.add('taas-colour-chip');
  swatch.setAttribute('aria-haspopup', 'dialog');
  function show() {
    paintSample(swatch, colour);
    swatch.setAttribute('aria-label', t('editor.colour') + ' ' + colour.toUpperCase());
  }
  show();
  root.append(swatch);
}
