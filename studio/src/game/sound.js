// Lightweight Web Audio synthesizer and generic PCM output bus.
// Safe no-op in headless/Node environments or when audio is blocked.
import { toAudioBuffer } from '../project/media-wav.js';

let audioCtx = null;
let masterGain = null;
let analyser = null;
let fxNodes = null;
let soundResolver = null;
const sampleCache = new WeakMap();
const active = new Map();
const listeners = new Set();
const scopeListeners = new Set();
// Loop phase belongs to the score, not to nodes scheduled by the lookahead.
// Each event has its own onset (including any delay within a phrase).
const loops = new Set();
const MAX_LOOPS = 256;
const LOOKAHEAD = 1.2;
let loopTimer = 0, paused = false;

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
  if (paused || !audioCtx || !loops.size) return;
  for (const loop of loops) {
    const due = dueRepeats(loop.next, loop.period, audioCtx.currentTime);
    for (const when of due.times) loop.play(when);
    loop.next = due.next;
  }
}

function addLoop(period, now, delay, play) {
  if (loops.size >= MAX_LOOPS) return;
  const first = now + delay;
  loops.add({ period, first, next: first, remaining: delay, play });
}

function startTimer() {
  if (!loops.size || paused) return;
  if (!loopTimer) loopTimer = setInterval(pumpLoops, 250);
  pumpLoops();
}

function stopTimer() {
  if (loopTimer) clearInterval(loopTimer);
  loopTimer = 0;
}

// A pause cancels the lookahead as well as audible notes. Compute the next
// unsounded beat from the onset, not loop.next (already up to 1.2 s ahead).
export function pauseGameSounds() {
  if (paused) return;
  paused = true;
  stopTimer();
  const now = audioCtx?.currentTime ?? 0;
  for (const loop of loops) {
    const elapsed = now - loop.first;
    loop.remaining = elapsed < 0 ? -elapsed : (loop.period - elapsed % loop.period) % loop.period;
  }
  clearVoices();
}

export function resumeGameSounds() {
  if (!paused) return;
  paused = false;
  if (!loops.size || !getContext()) return;
  const now = audioCtx.currentTime + 0.01;
  for (const loop of loops) loop.first = loop.next = now + loop.remaining;
  startTimer();
  notifyActivity();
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
  return active.size > 0 || (!paused && loops.size > 0);
}

function track(source, ...nodes) {
  const remove = () => {
    source.onended = null;
    try { source.disconnect(); } catch { /* already disconnected */ }
    for (const node of nodes) {
      try { node?.disconnect(); } catch { /* already disconnected */ }
    }
    active.delete(source);
  };
  active.set(source, remove);
  source.onended = remove;
}

function clearVoices() {
  for (const [source, remove] of active) {
    try { source.stop(); } catch { /* already stopped */ }
    remove();
  }
  notifyActivity();
}

function resetFx(ctx) {
  if (!fxNodes || !ctx) return;
  const t = ctx.currentTime;
  fxNodes.delaySend.gain.setTargetAtTime(0, t, 0.015);
  fxNodes.delayFeedback.gain.setTargetAtTime(0, t, 0.015);
  fxNodes.reverbSend.gain.setTargetAtTime(0, t, 0.015);
}

function clearScore() {
  stopTimer();
  loops.clear();
  clearVoices();
  resetFx(audioCtx);
}

export function stopGameSounds() {
  paused = false;
  clearScore();
}

function makeReverbImpulse(ctx, seconds = 2.0, decay = 2.7) {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(2, length, ctx.sampleRate);
  let seed = 0x51a7c3d1;
  const nextNoise = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < length; i++) {
      const progress = i / length;
      const env = Math.min(1, i / (ctx.sampleRate * 0.015)) * Math.pow(1 - progress, decay);
      lp = lp * 0.35 + nextNoise() * 0.65;
      data[i] = lp * env * 0.7;
    }
  }
  return buffer;
}

function buildFxBus(ctx, input, target) {
  let limiter = target;
  if (typeof ctx.createDynamicsCompressor === 'function') {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -6;
    comp.knee.value = 12;
    comp.ratio.value = 8;
    comp.attack.value = 0.003;
    comp.release.value = 0.15;
    comp.connect(target);
    limiter = comp;
  }
  input.connect(limiter);
  if (typeof ctx.createDelay !== 'function' || typeof ctx.createBiquadFilter !== 'function') {
    return null;
  }
  const delaySend = ctx.createGain();
  const delayNode = ctx.createDelay(1.5);
  const delayDamp = ctx.createBiquadFilter();
  const delayFeedback = ctx.createGain();
  delaySend.gain.value = 0;
  delayNode.delayTime.value = 0.25;
  delayDamp.type = 'lowpass';
  delayDamp.frequency.value = 4200;
  delayFeedback.gain.value = 0;
  input.connect(delaySend);
  delaySend.connect(delayNode);
  delayNode.connect(delayDamp);
  delayDamp.connect(limiter);
  delayDamp.connect(delayFeedback);
  delayFeedback.connect(delayNode);

  const reverbSend = ctx.createGain();
  reverbSend.gain.value = 0;
  if (typeof ctx.createConvolver === 'function') {
    const convolver = ctx.createConvolver();
    convolver.buffer = makeReverbImpulse(ctx);
    const reverbTone = ctx.createBiquadFilter();
    reverbTone.type = 'lowpass';
    reverbTone.frequency.value = 5800;
    input.connect(reverbSend);
    reverbSend.connect(convolver);
    convolver.connect(reverbTone);
    reverbTone.connect(limiter);
  }
  return { delaySend, delayNode, delayFeedback, reverbSend };
}

export function setMasterFx({ delayTime = 0.25, feedback = 0.35, delayMix = 0, reverbMix = 0 } = {}) {
  const ctx = getContext();
  if (!ctx || !fxNodes) return;
  const t = ctx.currentTime;
  const dt = Math.max(0.02, Math.min(1.0, Number(delayTime) || 0.25));
  const fb = Math.max(0, Math.min(0.85, Number(feedback) || 0));
  const dm = Math.max(0, Math.min(1, Number(delayMix) || 0));
  const rm = Math.max(0, Math.min(1, Number(reverbMix) || 0));
  fxNodes.delayNode.delayTime.setTargetAtTime(dt, t, 0.02);
  fxNodes.delayFeedback.gain.setTargetAtTime(dm > 0.001 ? fb : 0, t, 0.02);
  fxNodes.delaySend.gain.setTargetAtTime(dm * 0.72, t, 0.02);
  fxNodes.reverbSend.gain.setTargetAtTime(rm * 0.85, t, 0.02);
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
      fxNodes = buildFxBus(audioCtx, masterGain, analyser);
      analyser.connect(audioCtx.destination);
    } catch {
      audioCtx = masterGain = analyser = fxNodes = null;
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
  track(osc, gain);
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

const FILTERS = { lowpass: 'lowpass', highpass: 'highpass', bandpass: 'bandpass' };

function scheduleTone(ctx, now, n) {
  const rawPeak = 0.35 * n.v, start = now + (n.t || 0), end = start + n.d;
  if (!(rawPeak > 0) || !(n.d > 0) || !(n.f >= 20)) return;
  const gain = ctx.createGain();
  const extraNodes = [gain];
  let sink = gain;
  const filterType = FILTERS[n.ft];
  if (n.w === 'noise' || (filterType && typeof ctx.createBiquadFilter === 'function')) {
    const filter = ctx.createBiquadFilter();
    filter.type = filterType || 'bandpass';
    const fc = Math.max(20, Math.min(20000, typeof n.fc === 'number' ? n.fc : n.f));
    const fq = Math.max(0.1, Math.min(20, typeof n.fq === 'number' ? n.fq : 0.8));
    filter.frequency.setValueAtTime(fc, start);
    filter.Q.setValueAtTime(fq, start);
    if (typeof n.fe === 'number' && n.fe >= 20) {
      filter.frequency.exponentialRampToValueAtTime(Math.max(20, Math.min(20000, n.fe)), end);
    }
    filter.connect(gain);
    extraNodes.push(filter);
    sink = filter;
  }

  const voices = n.w === 'noise' ? 1 : Math.max(1, Math.min(3, Math.round(n.vn || 1)));
  const detune = Math.max(0, Math.min(120, Number(n.dt) || 0));
  const peak = rawPeak / Math.sqrt(voices);
  const attack = Math.min(typeof n.a === 'number' ? n.a : 0.008, n.d * 0.45);
  const release = Math.min(typeof n.r === 'number' ? n.r : Math.min(0.05, n.d * 0.3), n.d - attack);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak, start + Math.max(0.001, attack));
  if (end - release > start + attack) {
    gain.gain.setValueAtTime(peak, end - release);
  }
  gain.gain.exponentialRampToValueAtTime(0.0001, end);
  gain.connect(outputNode(ctx));

  if (n.w === 'noise') {
    const source = ctx.createBufferSource();
    const buffer = ctx.createBuffer(1, Math.max(1, Math.ceil(ctx.sampleRate * n.d)), ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    source.buffer = buffer;
    source.connect(sink);
    track(source, ...extraNodes);
    source.start(start);
    source.stop(end + 0.01);
    return;
  }

  const offsets = voices === 1 ? [detune] : voices === 2 ? [-detune, detune] : [-detune, 0, detune];
  const wave = WAVES[n.w] ?? 'square';
  offsets.forEach((cents, idx) => {
    const osc = ctx.createOscillator();
    osc.type = wave;
    osc.frequency.setValueAtTime(n.f, start);
    if (cents && osc.detune) osc.detune.setValueAtTime(cents, start);
    if (n.g >= 20) osc.frequency.exponentialRampToValueAtTime(n.g, end);
    osc.connect(sink);
    track(osc, ...(idx === 0 ? extraNodes : []));
    osc.start(start);
    osc.stop(end + 0.01);
  });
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
  track(source, gain);
  source.start(start);
}

export function setSoundResolver(fn) {
  soundResolver = fn;
}

function scheduleSample(ctx, now, hit) {
  const peak = 0.65 * (hit.v ?? 1);
  if (!(peak > 0) || typeof hit.id !== 'string') return false;
  const entry = soundResolver?.(hit.id);
  if (!entry?.wav) return false;
  let buffer = sampleCache.get(entry.record);
  if (!buffer) {
    buffer = toAudioBuffer(ctx, entry.wav);
    sampleCache.set(entry.record, buffer);
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  const start = now + (hit.t || 0);
  if (typeof hit.rt === 'number' && hit.rt >= 0.25 && hit.rt <= 4.0 && source.playbackRate) {
    source.playbackRate.setValueAtTime(hit.rt, start);
  }
  const gain = ctx.createGain();
  gain.gain.value = peak;
  source.connect(gain);
  gain.connect(outputNode(ctx));
  track(source, gain);
  source.start(start);
  return true;
}

export function previewSample(id, { volume = 0.85, delay = 0, rate = 1 } = {}) {
  const ctx = getContext();
  if (!ctx) return false;
  const ok = scheduleSample(ctx, ctx.currentTime + 0.005 + delay, { id, v: volume, t: 0, rt: rate });
  if (ok) notifyActivity();
  return ok;
}

export function previewTone({
  freq = 440, dur = 0.22, wave = 'triangle', volume = 0.45, glide = 0,
  attack = 0.006, release = 0.14, delay = 0,
  filterType = null, cutoff = 0, q = 1, filterEnd = 0, detune = 0, voices = 1,
} = {}) {
  const ctx = getContext();
  if (!ctx) return;
  const toneSpec = { f: freq, d: dur, w: wave, v: volume, t: 0, g: glide, a: attack, r: release };
  if (filterType && cutoff >= 20) {
    toneSpec.ft = filterType;
    toneSpec.fc = cutoff;
    toneSpec.fq = q;
    if (filterEnd >= 20) toneSpec.fe = filterEnd;
  }
  if (voices > 1 || detune > 0) {
    toneSpec.dt = detune;
    toneSpec.vn = voices;
  }
  scheduleTone(ctx, ctx.currentTime + 0.005 + delay, toneSpec);
  notifyActivity();
}

export function playTones(response, silent = false) {
  if (!silent && typeof response?.scope === 'boolean') {
    for (const fn of scopeListeners) {
      try { fn(response.scope); } catch { /* observer errors must not break audio */ }
    }
  }
  if (response?.tones_stop) clearScore();
  if (response?.fx && !silent) {
    setMasterFx({
      delayTime: response.fx.dt,
      feedback: response.fx.fb,
      delayMix: response.fx.dm,
      reverbMix: response.fx.rm,
    });
  }
  const list = Array.isArray(response?.tones) ? response.tones : [];
  const pcm = Array.isArray(response?.pcm) ? response.pcm : [];
  const samples = Array.isArray(response?.samples) ? response.samples : [];
  if (!list.length && !pcm.length && !samples.length) return;
  const ctx = getContext();
  if (!ctx) return;
  const now = ctx.currentTime + 0.01;
  for (const n of list.slice(0, 256)) {
    if (n.p > 0) {
      const note = { ...n, t: 0 };
      addLoop(n.p, now, n.t || 0, when => scheduleTone(ctx, when, note));
    } else if (!silent) scheduleTone(ctx, now, n);
  }
  for (const clip of pcm.slice(0, 32)) {
    if (clip.p > 0) {
      const sample = { ...clip, t: 0 };
      addLoop(clip.p, now, clip.t || 0, when => schedulePcm(ctx, when, sample));
    } else if (!silent) schedulePcm(ctx, now, clip);
  }
  for (const hit of samples.slice(0, 512)) {
    if (hit.p > 0) {
      const item = { ...hit, t: 0 };
      addLoop(hit.p, now, hit.t || 0, when => scheduleSample(ctx, when, item));
    } else if (!silent) scheduleSample(ctx, now, hit);
  }
  startTimer();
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
