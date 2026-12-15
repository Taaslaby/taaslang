// Lightweight Web Audio synthesizer and generic PCM output bus.
// Safe no-op in headless/Node environments or when audio is blocked.
let audioCtx = null;
let masterGain = null;
let analyser = null;
const active = new Set();
const listeners = new Set();
const scopeListeners = new Set();
// Repeat groups of the host module: {period, next, play(when)}.
const loops = new Set();
const MAX_LOOPS = 256;
const LOOKAHEAD = 1.2;
let loopTimer = 0;

function notifyActivity() {
  for (const fn of listeners) {
    try { fn(); } catch { /* observer errors must not break audio */ }
  }
}

export function onAudioActivity(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// The program asked to show or hide the signal view (host «дорҕоон.көрдөр»).
export function onScopeRequest(fn) {
  scopeListeners.add(fn);
  return () => scopeListeners.delete(fn);
}

// The next start times of a repeating sound that fall inside the lookahead
// window; a late timer (hidden tab) skips missed repeats instead of bunching them.
export function dueRepeats(next, period, now, horizon = LOOKAHEAD) {
  const times = [];
  if (!(period > 0)) return { times, next };
  if (next < now) next += Math.ceil((now - next) / period) * period;
  while (next < now + horizon && times.length < 64) {
    times.push(next);
    next += period;
  }
  return { times, next };
}

function pumpLoops() {
  if (!audioCtx || !loops.size) return;
  for (const loop of loops) {
    const due = dueRepeats(loop.next, loop.period, audioCtx.currentTime);
    for (const when of due.times) loop.play(when);
    loop.next = due.next;
  }
}

function addLoop(period, first, play) {
  if (loops.size >= MAX_LOOPS) return;
  loops.add({ period, next: first + period, play });
  if (!loopTimer) loopTimer = setInterval(pumpLoops, 250);
  pumpLoops();
}

function clearLoops() {
  loops.clear();
  if (loopTimer) clearInterval(loopTimer);
  loopTimer = 0;
}

export function hasAudioLoops() {
  return loops.size > 0;
}

export function getAudioAnalyser() {
  return analyser;
}

export function getAudioSampleRate() {
  return audioCtx?.sampleRate ?? 44100;
}

export function hasActiveAudio() {
  return active.size > 0 || loops.size > 0;
}

export function stopGameSounds() {
  clearLoops();
  for (const osc of active) {
    try { osc.stop(); } catch { /* already stopped */ }
    osc.disconnect();
  }
  active.clear();
  notifyActivity();
}

function getContext() {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = 1;
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.72;
      masterGain.connect(analyser);
      analyser.connect(audioCtx.destination);
    } catch {
      audioCtx = masterGain = analyser = null;
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function outputNode(ctx) {
  return masterGain ?? ctx.destination;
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
  gain.connect(outputNode(ctx));
  active.add(osc);
  osc.onended = () => { active.delete(osc); osc.disconnect(); gain.disconnect(); };
  osc.start(start);
  osc.stop(start + dur + 0.01);
  notifyActivity();
}

// Tones and PCM clips queued by the host module «дорҕоон» (used by library and
// compiled modules such as «синтез»): {f, d, w, v, t, g[, a, r]} and {sr, v, t, b}.
const WAVES = { sine: 'sine', square: 'square', saw: 'sawtooth', triangle: 'triangle' };

function decodePcm16Base64(b64) {
  const bin = atob(b64);
  const count = Math.floor(bin.length / 2);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    let s = bin.charCodeAt(i * 2) | (bin.charCodeAt(i * 2 + 1) << 8);
    if (s >= 0x8000) s -= 0x10000;
    out[i] = s / 32768;
  }
  return out;
}

function scheduleTone(ctx, now, n) {
  const peak = 0.35 * n.v, start = now + (n.t || 0), end = start + n.d;
  if (!(peak > 0) || !(n.d > 0) || !(n.f >= 20)) return;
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
  const attack = Math.min(typeof n.a === 'number' ? n.a : 0.008, n.d * 0.45);
  const release = Math.min(typeof n.r === 'number' ? n.r : Math.min(0.05, n.d * 0.3), n.d - attack);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak, start + Math.max(0.001, attack));
  if (end - release > start + attack) {
    gain.gain.setValueAtTime(peak, end - release);
  }
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  gain.connect(outputNode(ctx));
  active.add(source);
  source.onended = () => { active.delete(source); source.disconnect(); gain.disconnect(); };
  source.start(start);
  source.stop(end + 0.01);
}

function schedulePcm(ctx, now, clip) {
  const peak = 0.5 * (clip.v ?? 1);
  if (!(peak > 0) || !clip.b || !(clip.sr >= 4000)) return;
  const samples = decodePcm16Base64(clip.b);
  if (!samples.length) return;
  const buffer = ctx.createBuffer(1, samples.length, clip.sr);
  buffer.copyToChannel(samples, 0);
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const gain = ctx.createGain();
  gain.gain.value = peak;
  source.connect(gain);
  gain.connect(outputNode(ctx));
  const start = now + (clip.t || 0);
  active.add(source);
  source.onended = () => { active.delete(source); source.disconnect(); gain.disconnect(); };
  source.start(start);
}

export function previewTone({ freq = 440, dur = 0.22, wave = 'triangle', volume = 0.45, attack = 0.006, release = 0.14, delay = 0 } = {}) {
  const ctx = getContext();
  if (!ctx) return;
  scheduleTone(ctx, ctx.currentTime + 0.005 + delay, { f: freq, d: dur, w: wave, v: volume, t: 0, g: 0, a: attack, r: release });
  notifyActivity();
}

export function playTones(response) {
  if (typeof response?.scope === 'boolean') {
    for (const fn of scopeListeners) {
      try { fn(response.scope); } catch { /* observer errors must not break audio */ }
    }
  }
  if (response?.tones_stop) stopGameSounds();
  const list = Array.isArray(response?.tones) ? response.tones : [];
  const pcm = Array.isArray(response?.pcm) ? response.pcm : [];
  if (!list.length && !pcm.length) return;
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime + 0.01;
  for (const n of list.slice(0, 256)) {
    scheduleTone(ctx, now, n);
    if (n.p > 0) addLoop(n.p, now, when => scheduleTone(ctx, when, n));
  }
  for (const clip of pcm.slice(0, 32)) {
    schedulePcm(ctx, now, clip);
    if (clip.p > 0) addLoop(clip.p, now, when => schedulePcm(ctx, when, clip));
  }
  notifyActivity();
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
