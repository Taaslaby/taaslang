// Lightweight Web Audio synthesizer for built-in game sound effects.
// Safe no-op in headless/Node environments or when audio is blocked.
let audioCtx = null;
const active = new Set();

export function stopGameSounds() {
  for (const osc of active) {
    try { osc.stop(); } catch { /* already stopped */ }
    osc.disconnect();
  }
  active.clear();
}

function getContext() {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function tone(ctx, start, dur, freq0, freq1, type = 'triangle', peak = 0.14) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq0, start);
  if (freq1 !== freq0) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq1), start + dur);
  }
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.012, dur * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  active.add(osc);
  osc.onended = () => { active.delete(osc); osc.disconnect(); gain.disconnect(); };
  osc.start(start);
  osc.stop(start + dur + 0.01);
}

// Tones queued by the host module «дорҕоон» (used by library modules such as
// «синтез»): {f: Hz, d: seconds, w: wave, v: 0..1, t: delay, g: glide target}.
const WAVES = { sine: 'sine', square: 'square', saw: 'sawtooth', triangle: 'triangle' };
export function playTones(response) {
  if (response?.tones_stop) stopGameSounds();
  const list = response?.tones;
  if (!Array.isArray(list) || !list.length) return;
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime + 0.01;
  for (const n of list.slice(0, 256)) {
    const peak = 0.35 * n.v, start = now + n.t, end = start + n.d;
    if (!(peak > 0) || !(n.d > 0) || !(n.f >= 20)) continue;
    let source;
    const gain = ctx.createGain();
    if (n.w === 'noise') {
      source = ctx.createBufferSource();
      const buffer = ctx.createBuffer(1, Math.max(1, Math.ceil(ctx.sampleRate * n.d)), ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
      source.buffer = buffer;
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.value = n.f;
      filter.Q.value = 0.8;
      source.connect(filter);
      filter.connect(gain);
    } else {
      source = ctx.createOscillator();
      source.type = WAVES[n.w] ?? 'square';
      source.frequency.setValueAtTime(n.f, start);
      if (n.g >= 20) source.frequency.exponentialRampToValueAtTime(n.g, end);
      source.connect(gain);
    }
    const release = Math.min(0.05, n.d * 0.3);
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.008, n.d * 0.2));
    gain.gain.setValueAtTime(peak, end - release);
    gain.gain.linearRampToValueAtTime(0.0001, end);
    gain.connect(ctx.destination);
    active.add(source);
    source.onended = () => { active.delete(source); source.disconnect(); gain.disconnect(); };
    source.start(start);
    source.stop(end + 0.01);
  }
}

export function playGameSound(name) {
  const ctx = getContext();
  if (!ctx) return;
  const t = ctx.currentTime;
  switch (name) {
    case 'монета':
      tone(ctx, t, 0.09, 987.77, 987.77, 'sine', 0.13);
      tone(ctx, t + 0.07, 0.16, 1318.51, 1318.51, 'sine', 0.13);
      break;
    case 'ыстан':
      tone(ctx, t, 0.14, 240, 560, 'triangle', 0.14);
      break;
    case 'кыайыы':
      tone(ctx, t, 0.1, 523.25, 523.25, 'triangle', 0.13);
      tone(ctx, t + 0.09, 0.1, 659.25, 659.25, 'triangle', 0.13);
      tone(ctx, t + 0.18, 0.12, 783.99, 783.99, 'triangle', 0.13);
      tone(ctx, t + 0.28, 0.24, 1046.5, 1046.5, 'triangle', 0.15);
      break;
    case 'охтуу':
      tone(ctx, t, 0.18, 190, 75, 'sawtooth', 0.11);
      break;
    case 'баттаа':
      tone(ctx, t, 0.045, 720, 460, 'sine', 0.1);
      break;
  }
}

export function playGameSounds(list) {
  if (!Array.isArray(list) || !list.length) return;
  for (const name of list) playGameSound(name);
}
