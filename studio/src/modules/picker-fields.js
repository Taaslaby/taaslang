// Picker fields for module blocks: slider, colour and a step grid (melody or
// pattern). Each lives on a small shadow block inside an ordinary value input,
// so any expression can still replace it. Headless Blockly sees plain
// number/text fields; the popups exist only in a browser workspace.
import { assetsFor } from '../blockly/asset-fields.js';
import { resolveText } from '../lang/messages.js';
import { WAV_ID } from '../project/media-registry.js';
import { chooseColour, COLOUR, contrastInk } from '../ui/color-picker.js';
import { createValueSlider } from '../ui/value-slider.js';
import { normalizeSamplePattern, parseSamplePattern, WAV_PATTERN_ID } from './sample-pattern.js';
import { openSampleSequencer } from './sample-sequencer.js';
import {
  buildChordNotes,
  CHORD_QUALITIES,
  detectChordInfo,
  nearestSynthContext,
  NOTE_NAMES,
  previewSynthChord,
  previewSynthNote,
} from './synth-preview.js';

export { COLOUR };

let mediaImportedHook = null;
export function setSampleMediaHook(fn) { mediaImportedHook = fn; }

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

// Rows of the melody grid, highest first: the scale (or all semitones) in the
// chosen octave plus every other note the melody already uses.
export function noteRows(tokens, chromatic = false, octave = 4) {
  const oct = Math.max(3, Math.min(5, octave));
  const suffix = oct === 4 ? '' : String(oct);
  const top = 'до' + (oct + 1);
  const base = chromatic
    ? [...NAMES.map(n => n + suffix), top]
    : [...['до', 'ре', 'ми', 'фа', 'соль', 'ля', 'си'].map(n => n + suffix), top];
  const rows = new Set(base);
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
  const synthCtx = nearestSynthContext(field.getSourceBlock());
  let tokens = stepTokens(field.getValue(), field.allowed_) ?? ['-'];
  if (notes) tokens = tokens.map(token => token.replace(/^(.*\D)4$/, '$1'));
  let chromatic = notes && tokens.some(token => token.includes('#'));
  let octave = 4;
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
    ? noteRows(tokens, chromatic, octave).map(value => ({ value, label: value }))
    : field.rows_.map(option => ({ value: option.value, label: say(option) }));

  function commit(next) {
    tokens = next;
    const text = tokens.join(' ');
    if (field.getValue() !== text) field.setValue(text);
    render();
  }

  function toggle(column, row) {
    const next = toggleStep(tokens, column, row.value);
    if (notes && next[column] !== '-') {
      previewSynthNote(noteFreq(row.value), { ...synthCtx, dur: 0.24, volume: 0.45 });
    }
    cursor = [column, rows().findIndex(item => item.value === row.value)];
    commit(next);
  }

  function play() {
    if (performance.now() < busyUntil) return;
    const step = Math.max(0.12, Math.min(0.32, 30 / (synthCtx.bpm || 120)));
    tokens.forEach((token, i) => {
      if (token !== '-') {
        previewSynthNote(noteFreq(token), { ...synthCtx, dur: step * 0.9, volume: 0.45, delay: i * step });
      }
      setTimeout(() => {
        for (const el of grid.querySelectorAll('.is-playhead')) el.classList.remove('is-playhead');
        for (const el of grid.querySelectorAll('[data-step="' + i + '"]')) el.classList.add('is-playhead');
      }, Math.round(i * step * 1000));
    });
    const totalMs = Math.round(tokens.length * step * 1000);
    setTimeout(() => {
      for (const el of grid.querySelectorAll('.is-playhead')) el.classList.remove('is-playhead');
    }, totalMs + 60);
    busyUntil = performance.now() + totalMs;
  }

  function tool(text, label, action) {
    const node = button('taas-steps-tool', text, resolveText(label));
    node.addEventListener('pointerdown', e => e.preventDefault());
    node.addEventListener('click', () => { action(); root.focus({ preventScroll: true }); });
    return node;
  }

  let octDownBtn = null;
  let octLabelBtn = null;
  let octUpBtn = null;
  let sharpBtn = null;
  tools.append(
    ...(notes ? [
      tool('▶', 'media.play', play),
      (octDownBtn = tool('↓', 'synthOctDown', () => { octave = Math.max(3, octave - 1); render(); })),
      (octLabelBtn = tool('O' + octave, 'synthOctave', () => { octave = octave >= 5 ? 3 : octave + 1; render(); })),
      (octUpBtn = tool('↑', 'synthOctUp', () => { octave = Math.min(5, octave + 1); render(); })),
      (sharpBtn = tool('#', 'stepsSharps', () => { chromatic = !chromatic; render(); })),
    ] : []),
    tool('−', 'stepsShorter', () => commit(resizeSteps(tokens, tokens.length - 1))),
    tool('+', 'stepsLonger', () => commit(resizeSteps(tokens, tokens.length + 1))),
    tool('✕', 'action.clear', () => commit(tokens.map(() => '-'))),
  );

  function render() {
    const list = rows();
    cursor = [Math.min(cursor[0], tokens.length - 1), Math.max(0, Math.min(cursor[1], list.length - 1))];
    readout.textContent = tokens.length + ' · ' + (tokens[cursor[0]] === '-' ? '—' : tokens[cursor[0]]);
    if (notes) {
      octLabelBtn.textContent = 'O' + octave;
      octDownBtn.disabled = octave <= 3;
      octUpBtn.disabled = octave >= 5;
      sharpBtn.classList.toggle('is-active', chromatic);
      sharpBtn.setAttribute('aria-pressed', String(chromatic));
    }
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

function openChord(B, field) {
  const synthCtx = nearestSynthContext(field.getSourceBlock());
  const detected = detectChordInfo(field.getValue());
  let rootNote = detected.root;
  let octave = detected.octave;
  let quality = detected.quality ?? 'maj';

  const root = element('div', 'taas-pop taas-chord-popup');
  root.tabIndex = 0;
  root.setAttribute('role', 'group');

  const head = element('div', 'taas-chord-head');
  const readout = element('span', 'taas-chord-readout');
  readout.setAttribute('role', 'status');
  const headTools = element('div', 'taas-chord-head-tools');
  head.append(readout, headTools);

  const roots = element('div', 'taas-chord-roots');
  const quals = element('div', 'taas-chord-quals');
  root.append(head, roots, quals);

  function audition(notes) {
    previewSynthChord(notes.map(noteFreq), { ...synthCtx, dur: 0.55, volume: 0.5 });
  }

  function apply(playSound = true) {
    const notes = buildChordNotes(rootNote, octave, quality);
    const text = notes.join(' ');
    if (field.getValue() !== text) field.setValue(text);
    if (playSound) audition(notes);
    render();
  }

  const playBtn = button('taas-steps-tool', '▶', resolveText('media.play'));
  playBtn.addEventListener('pointerdown', e => e.preventDefault());
  playBtn.addEventListener('click', () => {
    const tokens = stepTokens(field.getValue()) ?? buildChordNotes(rootNote, octave, quality);
    audition(tokens);
    root.focus({ preventScroll: true });
  });
  const octButtons = [3, 4, 5].map(oct => {
    const b = button('taas-steps-tool', 'O' + oct, resolveText('synthOctave'));
    b.dataset.octave = String(oct);
    b.addEventListener('pointerdown', e => e.preventDefault());
    b.addEventListener('click', () => { octave = oct; apply(true); root.focus({ preventScroll: true }); });
    return b;
  });
  headTools.append(playBtn, ...octButtons);

  const rootButtons = NOTE_NAMES.map(name => {
    const b = button('taas-chord-btn' + (name.includes('#') ? ' is-sharp' : ''), name, name);
    b.dataset.root = name;
    b.addEventListener('pointerdown', e => e.preventDefault());
    b.addEventListener('click', () => { rootNote = name; apply(true); root.focus({ preventScroll: true }); });
    return b;
  });
  roots.append(...rootButtons);

  const qualButtons = CHORD_QUALITIES.map(q => {
    const b = button('taas-chord-qual', say(q), say(q));
    b.dataset.quality = q.id;
    b.addEventListener('pointerdown', e => e.preventDefault());
    b.addEventListener('click', () => { quality = q.id; apply(true); root.focus({ preventScroll: true }); });
    return b;
  });
  quals.append(...qualButtons);

  function render() {
    readout.textContent = field.getValue();
    for (const b of octButtons) {
      const active = Number(b.dataset.octave) === octave;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    }
    for (const b of rootButtons) {
      const active = b.dataset.root === rootNote;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    }
    for (const b of qualButtons) {
      const active = b.dataset.quality === quality;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-pressed', String(active));
    }
  }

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

function nearestBpm(block) {
  let cursor = block?.getParent?.() ?? block;
  while (cursor) {
    if (cursor.type === 'taas_synth_tempo') {
      const target = cursor.getInputTargetBlock?.('BPM');
      const num = Number(target?.getFieldValue?.('NUM'));
      if (Number.isFinite(num) && num >= 40 && num <= 240) return num;
    }
    cursor = cursor.getPreviousBlock?.() ?? cursor.getSurroundParent?.();
  }
  return 120;
}

async function openSamples(B, field) {
  const block = field.getSourceBlock(), workspace = block.workspace, original = field.getValue();
  const manager = B.getFocusManager(), focused = manager.getFocusedNode();
  const owner = focused?.getFocusableTree() === field.getFocusableTree() ? focused : field.canBeFocused() ? field : block;
  B.WidgetDiv.hide();
  B.DropDownDiv.hideWithoutAnimation();
  const next = await openSampleSequencer({
    original,
    assets: assetsFor(workspace),
    onImported: () => mediaImportedHook?.(),
    initialBpm: nearestBpm(block),
    t: resolveText,
    opener: () => owner.getFocusableElement(),
  });
  if (workspace.getBlockById(block.id) !== block) return;
  if (typeof next === 'string' && next !== original && field.getValue() === original) field.setValue(next);
  if (document.activeElement === document.body && !document.querySelector('[aria-modal="true"]')) {
    manager.focusNode(owner);
  }
}

  class ChordField extends B.FieldTextInput {
    static fromJson(config) { return new ChordField(config.text ?? 'до ми соль', undefined, config); }
    doClassValidation_(value) {
      const tokens = stepTokens(String(value ?? ''));
      if (!tokens || tokens.length > 8 || tokens.includes('-')) return null;
      return tokens.join(' ');
    }
    showEditor_(event) {
      return interactive(this) ? openChord(B, this) : super.showEditor_(event);
    }
  }

  B.fieldRegistry.register('field_taas_slider', SliderField);
  B.fieldRegistry.register('field_taas_colour', ColourField);
  B.fieldRegistry.register('field_taas_steps', StepsField);
  B.fieldRegistry.register('field_taas_chord', ChordField);

  class SamplesField extends B.FieldTextInput {
    isSampleMediaField_ = true;
    static fromJson(config) { return new SamplesField(config.text ?? '', undefined, config); }
    doClassValidation_(value) {
      return normalizeSamplePattern(String(value ?? ''));
    }
    getText_() {
      const value = this.getValue();
      const parsed = parseSamplePattern(value);
      if (!parsed || !parsed.tracks.length) return '♫ ' + resolveText('sampleSeqEmptyPill');
      const project = assetsFor(this.getSourceBlock()?.workspace);
      const first = project?.findMedia(parsed.tracks[0].id)?.record.name ?? 'WAV';
      const more = parsed.tracks.length > 1 ? ' +' + (parsed.tracks.length - 1) : '';
      return '♫ ' + first + more + ' · ' + parsed.steps;
    }
    showEditor_(event) {
      return interactive(this) ? openSamples(B, this) : super.showEditor_(event);
    }
  }

  class WavField extends B.FieldDropdown {
    isSampleMediaField_ = true;
    static fromJson(config) {
      return new WavField(function () {
        const project = assetsFor(this.getSourceBlock()?.workspace);
        const wavs = (project?.media ?? []).filter(r => WAV_ID.test(r.id)).map(r => [r.name, r.id]);
        return [['— WAV —', ''], ...wavs];
      }, undefined, config);
    }
    doClassValidation_(value) {
      const text = String(value ?? '');
      if (text === '' || WAV_PATTERN_ID.test(text)) return text;
      return '';
    }
    getText_() {
      const value = this.getValue();
      if (!value) return '— WAV —';
      const project = assetsFor(this.getSourceBlock()?.workspace);
      return project?.findMedia(value)?.record.name ?? super.getText_();
    }
  }

  B.fieldRegistry.register('field_taas_samples', SamplesField);
  B.fieldRegistry.register('field_taas_wav', WavField);
}
