// Interactive mini-piano Blockly field for musical note arguments.
// Subclasses FieldDropdown so headless Node tests, Undo and bundles work identically.
import { nearestSynthContext, previewSynthNote } from './synth-preview.js';

const NAMES = ['до', 'до#', 'ре', 'ре#', 'ми', 'фа', 'фа#', 'соль', 'соль#', 'ля', 'ля#', 'си'];
const BLACK = new Set([1, 3, 6, 8, 10]);
const WHITE = [0, 2, 4, 5, 7, 9, 11];
const OCTAVES = [3, 4, 5];

export const PIANO_NOTES = OCTAVES.flatMap(oct =>
  NAMES.map((name, step) => {
    const value = oct === 4 ? name : name + oct;
    const arrow = oct === 3 ? ' ↓' : oct === 5 ? ' ↑' : '';
    const freq = Math.round(440 * Math.pow(2, ((oct - 4) * 12 + (step - 9)) / 12) * 10) / 10;
    return { value, label: name + arrow, name, oct, step, black: BLACK.has(step), freq };
  }),
);

const BY_VALUE = new Map(PIANO_NOTES.map(note => [note.value, note]));
export const PIANO_OPTIONS = PIANO_NOTES.map(note => [note.label, note.value]);
export const isPianoNote = value => BY_VALUE.has(value);
export const pianoNoteFreq = value => BY_VALUE.get(value)?.freq ?? 440;

// Physical keys (layout-independent): the home row is white keys, the row above is black.
const KEY_STEPS = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5, KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11,
};

// Arrow keys: the neighbouring note (±1) or octave (±12), clamped to the keyboard.
export function pianoNeighbour(value, shift) {
  const index = PIANO_NOTES.indexOf(BY_VALUE.get(value) ?? BY_VALUE.get('ля'));
  return PIANO_NOTES[Math.max(0, Math.min(PIANO_NOTES.length - 1, index + shift))];
}

const registered = new WeakSet();

function buildKeyboard(B, field) {
  const drop = B.DropDownDiv;
  const current = field.getValue();
  let octave = BY_VALUE.get(current)?.oct ?? 4;
  const root = document.createElement('div');
  root.className = 'taas-pop taas-piano-popup';
  root.tabIndex = 0;
  root.setAttribute('role', 'group');

  const head = document.createElement('div');
  head.className = 'taas-piano-head';
  const readout = document.createElement('span');
  readout.className = 'taas-piano-readout';
  const octaves = document.createElement('div');
  octaves.className = 'taas-piano-octaves';
  const keys = document.createElement('div');
  keys.className = 'taas-piano-keys';
  readout.setAttribute('role', 'status');
  const hint = document.createElement('div');
  hint.className = 'taas-piano-hint';
  hint.textContent = 'A W S E D F T G Y H U J · ← → ↑ ↓';
  head.append(readout, octaves);
  root.append(head, keys, hint);

  function showInfo(note) {
    readout.textContent = note ? `${note.label} · ${Math.round(note.freq)} Гц` : '';
  }

  function pick(note) {
    const patch = nearestSynthContext(field.getSourceBlock());
    previewSynthNote(note.freq, { ...patch, dur: 0.3, volume: 0.48 });
    showInfo(note);
    if (field.getValue() !== note.value) field.setValue(note.value);
    octave = note.oct;
    render();
  }

  root.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const shift = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -12, ArrowUp: 12 }[e.key];
    let note;
    if (shift) note = pianoNeighbour(field.getValue(), shift);
    else if (Object.hasOwn(KEY_STEPS, e.code)) note = PIANO_NOTES.find(n => n.oct === octave && n.step === KEY_STEPS[e.code]);
    else if (e.key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      drop.hideIfOwner(field);
      return;
    } else return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat || shift) pick(note);
  });

  const octButtons = OCTAVES.map(oct => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'taas-piano-oct';
    btn.textContent = oct === 3 ? '↓ 3' : oct === 4 ? '4' : '↑ 5';
    btn.dataset.octave = String(oct);
    btn.tabIndex = -1;
    btn.addEventListener('pointerdown', e => e.preventDefault());
    btn.addEventListener('click', () => { octave = oct; render(); root.focus({ preventScroll: true }); });
    return btn;
  });
  octaves.append(...octButtons);

  function render() {
    const selected = field.getValue();
    showInfo(BY_VALUE.get(selected));
    for (const btn of octButtons) {
      const active = Number(btn.dataset.octave) === octave;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    const octNotes = PIANO_NOTES.filter(n => n.oct === octave);
    const whiteRow = document.createElement('div');
    whiteRow.className = 'taas-piano-whites';
    for (const step of WHITE) {
      const note = octNotes[step];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'taas-piano-key is-white' + (note.value === selected ? ' is-selected' : '');
      btn.dataset.note = note.value;
      btn.tabIndex = -1;
      btn.setAttribute('aria-pressed', String(note.value === selected));
      btn.innerHTML = `<span>${note.name}</span>`;
      btn.addEventListener('pointerdown', e => { e.preventDefault(); pick(note); });
      whiteRow.append(btn);
    }

    const blackRow = document.createElement('div');
    blackRow.className = 'taas-piano-blacks';
    // Black keys sit between white keys: C#(1), D#(3), [gap], F#(6), G#(8), A#(10)
    const slots = [
      { step: 1, left: 10 },
      { step: 3, left: 24.3 },
      { step: 6, left: 52.8 },
      { step: 8, left: 67.1 },
      { step: 10, left: 81.4 },
    ];
    for (const { step, left } of slots) {
      const note = octNotes[step];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'taas-piano-key is-black' + (note.value === selected ? ' is-selected' : '');
      btn.dataset.note = note.value;
      btn.style.left = left + '%';
      btn.tabIndex = -1;
      btn.title = `${note.label} · ${Math.round(note.freq)} Гц`;
      btn.setAttribute('aria-label', note.label);
      btn.setAttribute('aria-pressed', String(note.value === selected));
      btn.textContent = '#';
      btn.addEventListener('pointerdown', e => { e.preventDefault(); pick(note); });
      blackRow.append(btn);
    }
    keys.replaceChildren(whiteRow, blackRow);
  }

  render();
  B.WidgetDiv.hide();
  drop.hideWithoutAnimation();
  drop.clearContent();
  drop.getContentDiv().append(root);
  drop.setColour('var(--ui-surface)', 'var(--ui-ink)');
  drop.showPositionedByField(field, () => {});
  root.focus({ preventScroll: true });
}

export function registerPianoField(B) {
  if (!B?.fieldRegistry || registered.has(B)) return;
  registered.add(B);
  class PianoField extends B.FieldDropdown {
    static fromJson(config) { return new PianoField(config); }
    constructor(config = {}) {
      super(() => PIANO_OPTIONS, undefined, config);
      if (config.default && isPianoNote(config.default)) this.setValue(config.default);
    }
    showEditor_(event) {
      const block = this.getSourceBlock();
      if (typeof document === 'undefined' || !block?.workspace || block.workspace.isFlyout || !this.getSvgRoot()) {
        return super.showEditor_(event);
      }
      buildKeyboard(B, this);
    }
  }
  B.fieldRegistry.register('field_taas_piano', PianoField);
}
