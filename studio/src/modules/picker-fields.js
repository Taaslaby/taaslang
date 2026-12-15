// Picker fields for module blocks: slider, colour and a step grid (melody or
// pattern). Each lives on a small shadow block inside an ordinary value input,
// so any expression can still replace it. Headless Blockly sees plain
// number/text fields; the popups exist only in a browser workspace.
import { previewTone } from '../game/sound.js';
import { resolveText } from '../lang/messages.js';
import { chooseColour, COLOUR, contrastInk } from '../ui/color-picker.js';
import { createValueSlider } from '../ui/value-slider.js';

export { COLOUR };

const NAMES = ['до', 'до#', 'ре', 'ре#', 'ми', 'фа', 'фа#', 'соль', 'соль#', 'ля', 'ля#', 'си'];
const NOTE = /^(до#?|ре#?|ми|фа#?|соль#?|ля#?|си)([2-7])?$/;
const SCALE = ['до', 'ре', 'ми', 'фа', 'соль', 'ля', 'си', 'до5'];
const MAX_STEPS = 32;

const russian = () => typeof document !== 'undefined' && document.documentElement.lang === 'ru';
const say = pair => russian() ? pair.ru : pair.sah;

export function noteFreq(token) {
  const match = NOTE.exec(token);
  if (!match) return 0;
  const octave = match[2] ? Number(match[2]) : 4;
  return 440 * Math.pow(2, ((octave - 4) * 12 + NAMES.indexOf(match[1]) - 9) / 12);
}

// "до ре - соль5": 1–32 notes or rests separated by single spaces.
export function stepTokens(text, allowed) {
  if (typeof text !== 'string' || text.length > 400) return null;
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  if (tokens.length < 1 || tokens.length > MAX_STEPS) return null;
  const ok = allowed ? token => allowed.has(token) : token => NOTE.test(token);
  return tokens.every(token => token === '-' || ok(token)) ? tokens : null;
}

// One step holds one row; choosing the same row again makes it a rest.
export function toggleStep(tokens, column, value) {
  const next = [...tokens];
  next[column] = next[column] === value ? '-' : value;
  return next;
}

export function resizeSteps(tokens, count) {
  const size = Math.max(1, Math.min(MAX_STEPS, count));
  return size <= tokens.length ? tokens.slice(0, size) : [...tokens, ...Array(size - tokens.length).fill('-')];
}

// Rows of the melody grid, highest first: the scale (or all semitones) plus
// every other note the melody already uses.
export function noteRows(tokens, chromatic = false) {
  const rows = new Set(chromatic ? [...NAMES, 'до5'] : SCALE);
  for (const token of tokens) if (token !== '-') rows.add(token);
  return [...rows].sort((a, b) => noteFreq(b) - noteFreq(a));
}

function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(className, text, label) {
  const node = element('button', className, text);
  node.type = 'button';
  node.tabIndex = -1;
  if (label) { node.title = label; node.setAttribute('aria-label', label); }
  return node;
}

function openDrop(B, field, root, focus = root) {
  const drop = B.DropDownDiv;
  B.WidgetDiv.hide();
  drop.hideWithoutAnimation();
  drop.clearContent();
  drop.getContentDiv().append(root);
  drop.setColour('var(--ui-surface)', 'var(--ui-ink)');
  drop.showPositionedByField(field, () => {});
  focus.focus({ preventScroll: true });
}

const interactive = field => {
  const block = field.getSourceBlock();
  return typeof document !== 'undefined' && block?.workspace && !block.workspace.isFlyout && field.getSvgRoot();
};

function openSlider(B, field) {
  const { root, range } = createValueSlider({
    min: field.getMin(), max: field.getMax(), step: field.getPrecision() || 'any',
    value: field.getValue(), label: resolveText('pickerValue'),
    onChange(value) { field.setValue(value); return field.getValue(); },
    onClose: () => B.DropDownDiv.hideIfOwner(field),
  });
  openDrop(B, field, root, range);
}

async function openColour(B, field) {
  const block = field.getSourceBlock(), workspace = block.workspace, original = field.getValue();
  const manager = B.getFocusManager(), focused = manager.getFocusedNode();
  const owner = focused?.getFocusableTree() === field.getFocusableTree() ? focused : field.canBeFocused() ? field : block;
  B.WidgetDiv.hide();
  B.DropDownDiv.hideWithoutAnimation();
  const next = await chooseColour({ original, t: resolveText, opener: () => owner.getFocusableElement() });
  if (workspace.getBlockById(block.id) !== block) return;
  if (typeof next === 'string' && next !== original && field.getValue() === original) field.setValue(next);
  // A full-block shadow may lack a focusable field element. Restore the
  // owning Blockly node via its own manager rather than a bare SVG focus.
  if (document.activeElement === document.body && !document.querySelector('[aria-modal="true"]')) {
    manager.focusNode(owner);
  }
}

function openSteps(B, field) {
  const notes = field.rows_ === 'notes';
  let tokens = stepTokens(field.getValue(), field.allowed_) ?? ['-'];
  if (notes) tokens = tokens.map(token => token.replace(/^(.*\D)4$/, '$1'));
  let chromatic = notes && tokens.some(token => token.includes('#'));
  let cursor = [0, 0];
  let busyUntil = 0;

  const root = element('div', 'taas-pop taas-steps-popup');
  root.tabIndex = 0;
  root.setAttribute('role', 'group');
  const head = element('div', 'taas-steps-head');
  const readout = element('span', 'taas-steps-readout');
  readout.setAttribute('role', 'status');
  const tools = element('div', 'taas-steps-tools');
  const grid = element('div', 'taas-steps-grid');
  head.append(readout, tools);
  root.append(head, grid);

  const rows = () => notes
    ? noteRows(tokens, chromatic).map(value => ({ value, label: value }))
    : field.rows_.map(option => ({ value: option.value, label: say(option) }));

  function commit(next) {
    tokens = next;
    const text = tokens.join(' ');
    if (field.getValue() !== text) field.setValue(text);
    render();
  }

  function toggle(column, row) {
    const next = toggleStep(tokens, column, row.value);
    if (notes && next[column] !== '-') previewTone({ freq: noteFreq(row.value), dur: 0.24, volume: 0.45 });
    cursor = [column, rows().findIndex(item => item.value === row.value)];
    commit(next);
  }

  function play() {
    if (performance.now() < busyUntil) return;
    const step = 0.22;
    tokens.forEach((token, i) => {
      if (token !== '-') previewTone({ freq: noteFreq(token), dur: 0.2, volume: 0.45, delay: i * step });
    });
    busyUntil = performance.now() + tokens.length * step * 1000;
  }

  function tool(text, label, action, pressed) {
    const node = button('taas-steps-tool', text, resolveText(label));
    if (pressed !== undefined) node.setAttribute('aria-pressed', String(pressed));
    node.addEventListener('click', () => { action(); root.focus({ preventScroll: true }); });
    return node;
  }

  function render() {
    const list = rows();
    cursor = [Math.min(cursor[0], tokens.length - 1), Math.max(0, Math.min(cursor[1], list.length - 1))];
    readout.textContent = tokens.length + ' · ' + (tokens[cursor[0]] === '-' ? '—' : tokens[cursor[0]]);
    tools.replaceChildren(
      ...(notes ? [
        tool('▶', 'media.play', play),
        tool('#', 'stepsSharps', () => { chromatic = !chromatic; render(); }, chromatic),
      ] : []),
      tool('−', 'stepsShorter', () => commit(resizeSteps(tokens, tokens.length - 1))),
      tool('+', 'stepsLonger', () => commit(resizeSteps(tokens, tokens.length + 1))),
      tool('✕', 'action.clear', () => commit(tokens.map(() => '-'))),
    );
    grid.style.gridTemplateColumns = 'max-content repeat(' + tokens.length + ', max-content)';
    grid.replaceChildren(...list.flatMap((row, r) => [
      element('span', 'taas-steps-label' + (row.value.includes('#') ? ' is-sharp' : ''), row.label),
      ...tokens.map((token, column) => {
        const on = token === row.value;
        const cell = button('taas-steps-cell' + (on ? ' is-on' : '') + (column % 4 === 0 ? ' is-beat' : '') +
          (column === cursor[0] && r === cursor[1] ? ' is-cursor' : ''), '', row.label + ' · ' + (column + 1));
        cell.setAttribute('aria-pressed', String(on));
        cell.dataset.step = column;
        cell.dataset.row = row.value;
        cell.addEventListener('pointerdown', e => { e.preventDefault(); root.focus({ preventScroll: true }); toggle(column, row); });
        return cell;
      }),
    ]));
  }

  root.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.key === 'Escape' || e.key === 'Tab') return;
    const move = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    const list = rows();
    if (move) {
      cursor = [Math.max(0, Math.min(tokens.length - 1, cursor[0] + move[0])),
        Math.max(0, Math.min(list.length - 1, cursor[1] + move[1]))];
      render();
    } else if (e.key === ' ' || e.key === 'Enter') toggle(cursor[0], list[cursor[1]]);
    else if (e.key === '+' || e.key === '=') commit(resizeSteps(tokens, tokens.length + 1));
    else if (e.key === '-') commit(resizeSteps(tokens, tokens.length - 1));
    else if (e.key === 'Delete' || e.key === 'Backspace') commit(tokens.map((token, i) => i === cursor[0] ? '-' : token));
    else return;
    e.preventDefault();
    e.stopPropagation();
  });

  render();
  openDrop(B, field, root);
}

const registered = new WeakSet();

export function registerPickerFields(B) {
  if (!B?.fieldRegistry || registered.has(B)) return;
  registered.add(B);

  class SliderField extends B.FieldNumber {
    static fromJson(config) {
      return new SliderField(config.value, config.min, config.max, config.precision, undefined, config);
    }
    showEditor_(event) {
      return interactive(this) ? openSlider(B, this) : super.showEditor_(event);
    }
  }

  class ColourField extends B.FieldTextInput {
    static fromJson(config) { return new ColourField(config.text ?? '#ffffff', undefined, config); }
    doClassValidation_(value) {
      const text = String(value ?? '').trim().toLowerCase();
      return COLOUR.test(text) ? text : null;
    }
    // The field is its own swatch. Alone on a shadow block the renderer draws
    // no field rectangle and the block outline is the field, so paint that.
    paint_() {
      const value = this.getValue();
      if (!COLOUR.test(value ?? '') || !this.getSvgRoot()) return;
      const full = this.isFullBlockField?.() ? this.getSourceBlock()?.pathObject?.svgPath : null;
      (full ?? this.borderRect_)?.style.setProperty('fill', value, 'important');
      (this.getTextElement?.() ?? this.textElement_)?.style.setProperty('fill', contrastInk(value), 'important');
    }
    render_() {
      super.render_();
      this.paint_();
    }
    applyColour() {
      super.applyColour();
      this.paint_();
    }
    showEditor_(event) {
      return interactive(this) ? openColour(B, this) : super.showEditor_(event);
    }
  }

  class StepsField extends B.FieldTextInput {
    static fromJson(config) { return new StepsField(config.text ?? '-', undefined, config); }
    constructor(value, validator, config = {}) {
      // Rows are needed by the validator, which the base constructor already calls.
      super(B.Field.SKIP_SETUP, validator, config);
      this.rows_ = Array.isArray(config.rows) ? config.rows : 'notes';
      this.allowed_ = this.rows_ === 'notes' ? null : new Set(this.rows_.map(row => row.value));
      this.setValue(value);
    }
    doClassValidation_(value) {
      const tokens = stepTokens(String(value ?? ''), this.allowed_);
      return tokens ? tokens.join(' ') : null;
    }
    showEditor_(event) {
      return interactive(this) ? openSteps(B, this) : super.showEditor_(event);
    }
  }

  B.fieldRegistry.register('field_taas_slider', SliderField);
  B.fieldRegistry.register('field_taas_colour', ColourField);
  B.fieldRegistry.register('field_taas_steps', StepsField);
}
