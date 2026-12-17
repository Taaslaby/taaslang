// Live playable synthesizer rack tucked directly under the oscilloscope.
// Lets the user audition all 10 instruments, tweak Filter / Unison / Echo /
// Reverb in real time while watching the waveform & FFT spectrum, and insert
// the resulting patch as real Taas Blockly blocks in one click.
import { setMasterFx } from '../game/sound.js';
import { NOTE_NAMES, previewSynthNote, SYNTH_INSTRUMENTS } from '../modules/synth-preview.js';

const WHITE_STEPS = [0, 2, 4, 5, 7, 9, 11, 12];
const BLACK_SLOTS = [
  { step: 1, left: 8.8 },
  { step: 3, left: 21.3 },
  { step: 6, left: 46.3 },
  { step: 8, left: 58.8 },
  { step: 10, left: 71.3 },
];
const KEY_MAP = {
  KeyA: 0, KeyW: 1, KeyS: 2, KeyE: 3, KeyD: 4, KeyF: 5,
  KeyT: 6, KeyG: 7, KeyY: 8, KeyH: 9, KeyU: 10, KeyJ: 11, KeyK: 12,
};
const FILTER_OPTIONS = [
  { value: 'выкл', sah: 'Араар', ru: 'Выкл' },
  { value: 'нч', sah: 'НЧ', ru: 'НЧ' },
  { value: 'вч', sah: 'ВЧ', ru: 'ВЧ' },
  { value: 'полоса', sah: 'Полоса', ru: 'Полоса' },
];

const isRu = () => typeof document !== 'undefined' && document.documentElement.lang === 'ru';
const say = pair => (isRu() ? pair.ru : pair.sah);
const make = (tag, cls = '', text) => {
  const el = document.createElement(tag);
  if (cls) el.className = cls;
  if (text !== undefined) el.textContent = text;
  return el;
};

export function mountSynthRack({ t, onInsertPatch, openScope }) {
  const panel = document.getElementById('synth-rack');
  const toggle = document.getElementById('btn-synth-rack');
  if (!panel || !toggle) return { open: () => {}, close: () => {}, translate: () => {}, state: () => ({ open: false }) };

  const state = {
    open: false,
    instrument: 'бас',
    octave: 4,
    filterType: 'выкл',
    cutoff: 1800,
    q: 2.5,
    detune: 0,
    echo: 0,
    reverb: 0,
  };

  function syncFx() {
    setMasterFx({
      delayTime: 0.375,
      feedback: 0.4,
      delayMix: state.echo / 100,
      reverbMix: state.reverb / 100,
    });
  }

  function stepFreq(step) {
    const oct = state.octave + (step >= 12 ? 1 : 0);
    const semi = step % 12;
    return 440 * Math.pow(2, ((oct - 4) * 12 + semi - 9) / 12);
  }

  function playStep(step, keyBtn) {
    openScope?.();
    syncFx();
    previewSynthNote(stepFreq(step), {
      instrument: state.instrument,
      filterType: state.filterType,
      cutoff: state.cutoff,
      q: state.q,
      detune: state.detune,
      volume: 0.52,
    });
    if (keyBtn) {
      keyBtn.classList.add('is-active');
      setTimeout(() => keyBtn.classList.remove('is-active'), 160);
    }
  }

  function makeSlider({ id, label, min, max, step, value, unit, onInput }) {
    const wrap = make('label', 'synth-knob');
    const top = make('span', 'synth-knob-top');
    const nameEl = make('span', '', label);
    const valEl = make('span', 'synth-knob-val', value + unit);
    top.append(nameEl, valEl);
    const input = make('input');
    input.type = 'range';
    input.id = id;
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.addEventListener('input', () => {
      const next = Number(input.value);
      valEl.textContent = next + unit;
      onInput(next);
    });
    wrap.append(top, input);
    return wrap;
  }

  function render() {
    panel.replaceChildren();
    if (!state.open) return;

    const instRow = make('div', 'synth-rack-insts');
    instRow.setAttribute('role', 'group');
    instRow.setAttribute('aria-label', t('synthRackInstrument'));
    for (const item of SYNTH_INSTRUMENTS) {
      const btn = make('button', 'ui-btn ui-btn--compact ui-btn--quiet synth-inst-btn' + (state.instrument === item.id ? ' is-active' : ''), say(item));
      btn.type = 'button';
      btn.dataset.synthInst = item.id;
      btn.setAttribute('aria-pressed', String(state.instrument === item.id));
      btn.addEventListener('click', () => {
        state.instrument = item.id;
        render();
        playStep(0);
      });
      instRow.append(btn);
    }

    const knobs = make('div', 'synth-rack-knobs');
    const fltWrap = make('label', 'synth-knob synth-knob--select');
    fltWrap.append(make('span', 'synth-knob-top', t('synthRackFilter')));
    const fltSel = make('select', 'ui-field');
    fltSel.id = 'synth-rack-filter';
    for (const opt of FILTER_OPTIONS) fltSel.append(new Option(say(opt), opt.value, false, state.filterType === opt.value));
    fltSel.addEventListener('change', () => { state.filterType = fltSel.value; });
    fltWrap.append(fltSel);

    knobs.append(
      fltWrap,
      makeSlider({
        id: 'synth-rack-cutoff', label: t('synthRackCutoff'), min: 80, max: 12000, step: 20,
        value: state.cutoff, unit: ' Гц',
        onInput: v => { state.cutoff = v; if (state.filterType === 'выкл') { state.filterType = 'нч'; fltSel.value = 'нч'; } },
      }),
      makeSlider({
        id: 'synth-rack-q', label: 'Q', min: 0.5, max: 14, step: 0.5,
        value: state.q, unit: '',
        onInput: v => { state.q = v; if (state.filterType === 'выкл') { state.filterType = 'нч'; fltSel.value = 'нч'; } },
      }),
      makeSlider({
        id: 'synth-rack-detune', label: t('synthRackUnison'), min: 0, max: 50, step: 1,
        value: state.detune, unit: ' c',
        onInput: v => { state.detune = v; },
      }),
      makeSlider({
        id: 'synth-rack-echo', label: t('synthRackEcho'), min: 0, max: 100, step: 1,
        value: state.echo, unit: '%',
        onInput: v => { state.echo = v; syncFx(); },
      }),
      makeSlider({
        id: 'synth-rack-reverb', label: t('synthRackReverb'), min: 0, max: 100, step: 1,
        value: state.reverb, unit: '%',
        onInput: v => { state.reverb = v; syncFx(); },
      }),
    );

    const kbdRow = make('div', 'synth-rack-kbd-row');
    const kbd = make('div', 'synth-rack-keys');
    kbd.tabIndex = 0;
    kbd.setAttribute('role', 'group');
    kbd.setAttribute('aria-label', t('synthRackKeys'));
    const whites = make('div', 'synth-rack-whites');
    const keyButtons = new Map();
    for (const step of WHITE_STEPS) {
      const label = NOTE_NAMES[step % 12] + (step === 12 ? String(state.octave + 1) : '');
      const btn = make('button', 'synth-key is-white', label);
      btn.type = 'button';
      btn.dataset.step = String(step);
      btn.addEventListener('pointerdown', e => { e.preventDefault(); kbd.focus({ preventScroll: true }); playStep(step, btn); });
      whites.append(btn);
      keyButtons.set(step, btn);
    }
    const blacks = make('div', 'synth-rack-blacks');
    for (const { step, left } of BLACK_SLOTS) {
      const btn = make('button', 'synth-key is-black', '#');
      btn.type = 'button';
      btn.style.left = left + '%';
      btn.dataset.step = String(step);
      btn.setAttribute('aria-label', NOTE_NAMES[step]);
      btn.addEventListener('pointerdown', e => { e.preventDefault(); kbd.focus({ preventScroll: true }); playStep(step, btn); });
      blacks.append(btn);
      keyButtons.set(step, btn);
    }
    kbd.append(whites, blacks);
    kbd.addEventListener('keydown', e => {
      if (e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (Object.hasOwn(KEY_MAP, e.code)) {
        e.preventDefault();
        const step = KEY_MAP[e.code];
        playStep(step, keyButtons.get(step));
      } else if (e.key === 'ArrowDown' && state.octave > 3) {
        e.preventDefault(); state.octave--; render();
      } else if (e.key === 'ArrowUp' && state.octave < 5) {
        e.preventDefault(); state.octave++; render();
      }
    });

    const side = make('div', 'synth-rack-actions');
    const octs = make('div', 'synth-rack-octs');
    for (const oct of [3, 4, 5]) {
      const btn = make('button', 'ui-btn ui-btn--compact ui-btn--quiet' + (state.octave === oct ? ' is-active' : ''), 'O' + oct);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', String(state.octave === oct));
      btn.addEventListener('click', () => { state.octave = oct; render(); });
      octs.append(btn);
    }
    const insertBtn = make('button', 'ui-btn ui-btn--compact ui-btn--primary', '+ ' + t('synthRackInsert'));
    insertBtn.type = 'button';
    insertBtn.id = 'synth-rack-insert';
    insertBtn.title = t('synthRackInsertTip');
    insertBtn.addEventListener('click', () => onInsertPatch?.({ ...state }));
    side.append(octs, insertBtn);

    kbdRow.append(kbd, side);
    panel.append(instRow, knobs, kbdRow);
  }

  function setOpen(next) {
    state.open = Boolean(next);
    panel.hidden = !state.open;
    toggle.setAttribute('aria-pressed', String(state.open));
    toggle.classList.toggle('is-active', state.open);
    render();
  }

  toggle.addEventListener('click', () => setOpen(!state.open));

  return {
    open: () => setOpen(true),
    close: () => setOpen(false),
    translate: () => { if (state.open) render(); },
    state: () => ({ ...state }),
  };
}
