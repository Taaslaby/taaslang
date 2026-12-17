// Shared musical presets, chord builder, and instrument-accurate Web Audio
// preview matching modules/синтез/синтез.taas 1-to-1.
import { previewTone } from '../game/sound.js';

export const NOTE_NAMES = ['до', 'до#', 'ре', 'ре#', 'ми', 'фа', 'фа#', 'соль', 'соль#', 'ля', 'ля#', 'си'];

export const SYNTH_INSTRUMENTS = [
  { id: 'чиптюн', sah: 'чиптюн', ru: 'чиптюн' },
  { id: 'пианино', sah: 'пианино', ru: 'пианино' },
  { id: 'бас', sah: 'бас', ru: 'бас' },
  { id: 'орган', sah: 'орган', ru: 'орган' },
  { id: 'хомус', sah: 'хомус', ru: 'хомус' },
  { id: 'пэд', sah: 'пэд', ru: 'пэд' },
  { id: 'лид', sah: 'лид', ru: 'лид' },
  { id: 'плак', sah: 'плак', ru: 'плак' },
  { id: 'колокол', sah: 'чуораан', ru: 'колокол' },
  { id: '808', sah: '808 бас', ru: '808 бас' },
];

export const CHORD_QUALITIES = [
  { id: 'maj', sah: 'Мажор', ru: 'Мажор', steps: [0, 4, 7] },
  { id: 'min', sah: 'Минор', ru: 'Минор', steps: [0, 3, 7] },
  { id: '7', sah: 'Септ 7', ru: 'Септ 7', steps: [0, 4, 7, 10] },
  { id: 'maj7', sah: 'Maj7', ru: 'Maj7', steps: [0, 4, 7, 11] },
  { id: 'm7', sah: 'Мин7', ru: 'Мин7', steps: [0, 3, 7, 10] },
  { id: 'sus4', sah: 'Sus4', ru: 'Sus4', steps: [0, 5, 7] },
  { id: 'dim', sah: 'Ум', ru: 'Ум', steps: [0, 3, 6] },
  { id: '5', sah: 'Квинта 5', ru: 'Квинта 5', steps: [0, 7, 12] },
];

const WAVE_MAP = {
  'синус': 'sine',
  'квадрат': 'square',
  'эрбии': 'saw',
  'үс муннук': 'triangle',
  'шум': 'noise',
};

const FILTER_MAP = {
  'выкл': 'off',
  'нч': 'lowpass',
  'вч': 'highpass',
  'полоса': 'bandpass',
  off: 'off',
  lowpass: 'lowpass',
  highpass: 'highpass',
  bandpass: 'bandpass',
};

export function midiToNoteName(midi) {
  const clamped = Math.max(36, Math.min(107, Math.round(midi)));
  const step = ((clamped % 12) + 12) % 12;
  const oct = Math.floor(clamped / 12) - 1;
  return NOTE_NAMES[step] + (oct === 4 ? '' : String(oct));
}

export function noteToMidi(token) {
  const match = /^(до#?|ре#?|ми|фа#?|соль#?|ля#?|си)([2-7])?$/.exec(String(token || '').trim());
  if (!match) return -1;
  const step = NOTE_NAMES.indexOf(match[1]);
  const oct = match[2] ? Number(match[2]) : 4;
  return (oct + 1) * 12 + step;
}

export function buildChordNotes(rootName, octave = 4, qualityId = 'maj') {
  const step = NOTE_NAMES.indexOf(rootName);
  const quality = CHORD_QUALITIES.find(q => q.id === qualityId) ?? CHORD_QUALITIES[0];
  if (step < 0) return ['до', 'ми', 'соль'];
  const baseMidi = (octave + 1) * 12 + step;
  return quality.steps.map(semi => midiToNoteName(baseMidi + semi));
}

export function detectChordInfo(text) {
  const tokens = String(text || '').trim().split(/\s+/).filter(Boolean);
  const midis = tokens.map(noteToMidi).filter(m => m >= 0);
  if (!midis.length) return { root: 'до', octave: 4, quality: 'maj' };
  const first = midis[0];
  const root = NOTE_NAMES[((first % 12) + 12) % 12];
  const octave = Math.max(3, Math.min(5, Math.floor(first / 12) - 1));
  const intervals = midis.map(m => m - first);
  const matched = CHORD_QUALITIES.find(q =>
    q.steps.length === intervals.length && q.steps.every((s, i) => s === intervals[i]),
  );
  return { root, octave, quality: matched?.id ?? null };
}

function resolveFilter(user, fallback) {
  const type = FILTER_MAP[user?.filterType] ?? 'off';
  if (type !== 'off') {
    return { filterType: type, cutoff: user.cutoff || 1800, q: user.q || 1.5, filterEnd: 0 };
  }
  return fallback;
}

function resolveUnison(user, detune, voices) {
  const dt = Number(user?.detune) || 0;
  if (dt > 0) return { detune: dt, voices: 3 };
  return { detune, voices };
}

export function previewSynthNote(freq, patch = {}) {
  if (!(freq >= 20)) return;
  const inst = patch.instrument || 'пианино';
  const dur = patch.dur ?? (inst === 'пэд' ? 0.65 : inst === 'колокол' ? 0.6 : 0.32);
  const volume = patch.volume ?? 0.48;
  const delay = patch.delay ?? 0;

  const fire = (spec, fallbackFilter, defDetune = 0, defVoices = 1) => {
    const flt = resolveFilter(patch, fallbackFilter);
    const uni = resolveUnison(patch, defDetune, defVoices);
    previewTone({ delay, ...spec, ...flt, ...uni });
  };

  if (inst === 'пианино') {
    const flt = { filterType: 'lowpass', cutoff: Math.min(12000, freq * 8), q: 1.1, filterEnd: Math.max(320, Math.min(4000, freq * 2.4)) };
    fire({ freq, dur, wave: 'triangle', volume, attack: 0.004, release: Math.min(0.24, dur * 0.7) }, flt);
    if (freq * 2 <= 18000) fire({ freq: freq * 2, dur: dur * 0.65, wave: 'sine', volume: volume * 0.34, attack: 0.003, release: 0.16 }, flt);
    return;
  }
  if (inst === 'бас') {
    fire({ freq, dur, wave: 'saw', volume: volume * 0.72, attack: 0.005, release: 0.14 },
      { filterType: 'lowpass', cutoff: 1650, q: 4.2, filterEnd: 240 }, 6, 2);
    if (freq / 2 >= 25) {
      fire({ freq: freq / 2, dur, wave: 'sine', volume: volume * 0.85, attack: 0.005, release: 0.14 },
        { filterType: 'lowpass', cutoff: 420, q: 1, filterEnd: 0 }, 0, 1);
    }
    return;
  }
  if (inst === 'орган') {
    const flt = { filterType: 'lowpass', cutoff: 2800, q: 0.9, filterEnd: 0 };
    fire({ freq, dur, wave: 'sine', volume: volume * 0.72, attack: 0.022, release: 0.12 }, flt, 7, 2);
    if (freq * 2 <= 18000) fire({ freq: freq * 2, dur, wave: 'triangle', volume: volume * 0.34, attack: 0.022, release: 0.12 }, flt, 7, 2);
    if (freq * 3 <= 18000) fire({ freq: freq * 3, dur, wave: 'sine', volume: volume * 0.2, attack: 0.022, release: 0.12 }, flt, 7, 2);
    return;
  }
  if (inst === 'хомус') {
    const base = freq / 2 < 55 ? freq : freq / 2;
    const o1 = base * 3, o2 = Math.min(14000, base * 7);
    fire({ freq: base, dur, wave: 'saw', volume: volume * 0.68, attack: 0.004, release: 0.24 },
      { filterType: 'bandpass', cutoff: o1, q: 5.2, filterEnd: o2 });
    fire({ freq: o1, dur, wave: 'sine', volume: volume * 0.42, glide: o2, attack: 0.015, release: 0.24 },
      { filterType: 'lowpass', cutoff: 4200, q: 1.4, filterEnd: 0 });
    return;
  }
  if (inst === 'пэд') {
    const flt = { filterType: 'lowpass', cutoff: 1550, q: 1.4, filterEnd: 820 };
    fire({ freq, dur, wave: 'saw', volume: volume * 0.68, attack: 0.14, release: 0.32 }, flt, 18, 3);
    if (freq * 2 <= 16000) fire({ freq: freq * 2, dur, wave: 'triangle', volume: volume * 0.24, attack: 0.14, release: 0.32 }, flt, 18, 3);
    return;
  }
  if (inst === 'лид') {
    fire({ freq, dur, wave: 'saw', volume: volume * 0.82, attack: 0.008, release: 0.14 },
      { filterType: 'lowpass', cutoff: 4400, q: 3.2, filterEnd: 1600 }, 11, 3);
    return;
  }
  if (inst === 'плак') {
    const flt = { filterType: 'lowpass', cutoff: 5200, q: 2.4, filterEnd: 280 };
    fire({ freq, dur, wave: 'saw', volume: volume * 0.72, attack: 0.002, release: 0.22 }, flt, 5, 2);
    fire({ freq, dur: dur * 0.75, wave: 'triangle', volume: volume * 0.4, attack: 0.002, release: 0.2 }, flt, 5, 2);
    return;
  }
  if (inst === 'колокол') {
    const flt = { filterType: 'highpass', cutoff: 220, q: 0.8, filterEnd: 0 };
    fire({ freq, dur, wave: 'sine', volume: volume * 0.72, attack: 0.002, release: Math.min(0.45, dur * 0.85) }, flt, 4, 2);
    if (freq * 2.756 <= 18000) fire({ freq: freq * 2.756, dur: dur * 0.72, wave: 'sine', volume: volume * 0.36, attack: 0.002, release: 0.35 }, flt, 4, 2);
    if (freq * 5.404 <= 18000) fire({ freq: freq * 5.404, dur: dur * 0.45, wave: 'sine', volume: volume * 0.16, attack: 0.001, release: 0.22 }, flt, 4, 2);
    return;
  }
  if (inst === '808') {
    const sub = freq / 2 < 36 ? freq : freq / 2;
    const flt = { filterType: 'lowpass', cutoff: 340, q: 1.8, filterEnd: 120 };
    fire({ freq: sub, dur, wave: 'sine', volume: volume * 0.95, attack: 0.003, release: 0.26 }, flt);
    fire({ freq: Math.min(240, sub * 2.4), dur: Math.min(0.075, dur), wave: 'triangle', volume: volume * 0.65, glide: sub, attack: 0.001, release: 0.04 }, flt);
    return;
  }
  const wave = WAVE_MAP[patch.wave] || patch.wave || 'square';
  fire({ freq, dur, wave, volume: volume * 0.75, attack: 0.006, release: 0.08 }, { filterType: null });
}

export function previewSynthChord(freqs, patch = {}) {
  const list = (freqs || []).filter(f => f >= 20);
  if (!list.length) return;
  const scale = 1 / Math.sqrt(list.length);
  const volume = (patch.volume ?? 0.48) * scale;
  for (const freq of list) {
    previewSynthNote(freq, { ...patch, dur: patch.dur ?? 0.55, volume });
  }
}

function inputNumber(block, slot) {
  const target = block?.getInputTargetBlock?.(slot);
  const num = Number(target?.getFieldValue?.('NUM'));
  return Number.isFinite(num) ? num : null;
}

// Walks upward through the Blockly stack to detect the active synth patch
// (instrument, wave, filter, unison, tempo) right before the edited block.
export function nearestSynthContext(block) {
  const ctx = {
    instrument: null,
    wave: null,
    filterType: 'off',
    cutoff: 1800,
    q: 1.5,
    detune: 0,
    bpm: 120,
  };
  let foundInst = false, foundFilter = false, foundUnison = false, foundBpm = false;
  let cursor = block?.getParent?.() ?? block;
  while (cursor) {
    if (!foundInst && cursor.type === 'taas_synth_instrument') {
      ctx.instrument = cursor.getFieldValue?.('NAME') || 'пианино';
      foundInst = true;
    } else if (!foundInst && cursor.type === 'taas_synth_wave') {
      ctx.instrument = 'чиптюн';
      ctx.wave = cursor.getFieldValue?.('WAVE') || 'квадрат';
      foundInst = true;
    }
    if (!foundFilter && cursor.type === 'taas_synth_filter') {
      ctx.filterType = cursor.getFieldValue?.('TYPE') || 'выкл';
      ctx.cutoff = inputNumber(cursor, 'CUTOFF') ?? 1800;
      ctx.q = inputNumber(cursor, 'RES') ?? 2;
      foundFilter = true;
    }
    if (!foundUnison && cursor.type === 'taas_synth_unison') {
      ctx.detune = inputNumber(cursor, 'DETUNE') ?? 0;
      foundUnison = true;
    }
    if (!foundBpm && cursor.type === 'taas_synth_tempo') {
      const bpm = inputNumber(cursor, 'BPM');
      if (bpm !== null && bpm >= 40 && bpm <= 240) {
        ctx.bpm = bpm;
        foundBpm = true;
      }
    }
    cursor = cursor.getPreviousBlock?.() ?? cursor.getSurroundParent?.();
  }
  if (!ctx.instrument) ctx.instrument = 'пианино';
  return ctx;
}
