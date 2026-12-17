import { download } from '../ui/download.js';
import { WAV_ID } from './media-registry.js';
import { SCREEN } from '../game/frame.js';
import { screenPoint } from '../game/hud.js';
import { drawBackground } from '../render/background.js';
import { fitRect, enter, worldPoint, drawFrame } from '../render/viewport.js';

// file:// has no module server. Inline only these trusted, unbundled Studio
// functions (including drawFrame's helpers), not code or data from a project.
// Project data always crosses the separate, escaped JSON boundary below.
const projection = [fitRect, enter, worldPoint, screenPoint, drawBackground, drawFrame]
  .map(fn => Function.prototype.toString.call(fn)).join('\n');

function escapeHtml(text) {
  return String(text ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function safeJson(value) {
  return JSON.stringify(value)
    .replaceAll('</', '<\\/')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function bytesToBase64(bytes) {
  let out = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    out += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(out);
}

let cachedWasmBase64 = null;

async function fetchWasmBase64() {
  if (cachedWasmBase64) return cachedWasmBase64;
  const res = await fetch(new URL('../../wasm/taas_studio_runtime.wasm', import.meta.url));
  if (!res.ok) throw new Error('exportHtmlNoWasm');
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length < 4 || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) {
    throw new Error('exportHtmlNoWasm');
  }
  cachedWasmBase64 = bytesToBase64(bytes);
  return cachedWasmBase64;
}

export function buildStandaloneHtml({ title, code, usesGame, wasmBase64, images = {}, sounds = {}, modules = [], lang = 'sah' }) {
  const isRu = lang === 'ru';
  const safeTitle = escapeHtml(title || 'TaasLang');
  const labels = isRu
    ? { run: '▶ Пуск', stop: '■ Стоп', hint: 'Стрелки, WASD, пробел или мышь', restart: 'Сначала', badge: 'Сделано в TaasLang Studio', loading: 'Загрузка…', askPlaceholder: 'Введи ответ…' }
    : { run: '▶ Ыыт', stop: '■ Тохтот', hint: 'Стрелкалар, WASD, пробел эбэтэр кутуйах', restart: 'Саҥаттан', badge: 'TaasLang Studio оҥоһуга', loading: 'Арылла турар…', askPlaceholder: 'Хоруйу суруй…' };
  const payload = safeJson({ title: title || 'TaasLang', code, usesGame: !!usesGame, images, sounds, modules, wasmBase64, labels });
  return `<!DOCTYPE html>
<html lang="${isRu ? 'ru' : 'sah'}">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeTitle} — TaasLang</title>
<style>
  :root { color-scheme: light; --paper: #faf7f0; --card: #fffdf8; --ink: #1c2430; --muted: #5a6675; --line: #dfd7c7; --accent: #2c6f65; --danger: #b5453c; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 16px; background: var(--paper); color: var(--ink); font: 15px/1.45 "Segoe UI", system-ui, -apple-system, sans-serif; }
  .shell { width: min(760px, 100%); background: var(--card); border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 12px 30px rgba(28, 36, 48, 0.08); overflow: hidden; }
  header { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  h1 { margin: 0; font-size: 17px; font-weight: 700; }
  .actions { display: flex; gap: 8px; }
  button { font: inherit; font-weight: 600; border-radius: 8px; padding: 7px 14px; border: 1px solid var(--line); background: #fff; color: var(--ink); cursor: pointer; }
  button:disabled { opacity: .45; cursor: default; }
  .btn-run { background: var(--accent); border-color: var(--accent); color: #fff; }
  .btn-stop { color: var(--danger); }
  main { padding: 14px 16px 16px; display: flex; flex-direction: column; gap: 12px; }
  .stage-wrap { position: relative; width: 100%; aspect-ratio: 420 / 300; background: #e1f3f5; border-radius: 10px; overflow: hidden; border: 1px solid var(--line); }
  .ask-bar { position: absolute; left: 10px; right: 10px; bottom: 10px; display: flex; flex-direction: column; gap: 4px; padding: 8px 10px; border-radius: 10px; border: 2px solid var(--accent); background: rgba(255, 253, 248, 0.96); box-shadow: 0 6px 18px rgba(28, 36, 48, 0.16); }
  .ask-bar[hidden] { display: none; }
  .ask-prompt { font-size: 13px; font-weight: 700; color: var(--ink); }
  .ask-row { display: flex; gap: 6px; }
  .ask-row input { flex: 1; min-width: 0; font: inherit; padding: 5px 9px; border-radius: 6px; border: 1px solid var(--line); background: #fff; color: var(--ink); }
  canvas { display: block; width: 100%; height: 100%; image-rendering: pixelated; touch-action: none; }
  canvas.scope { height: 56px; border-radius: 10px; image-rendering: auto; background: #0d1321; }
  canvas.scope[hidden] { display: none; }
  .pad { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
  .pad-keys { display: flex; gap: 6px; flex-wrap: wrap; }
  .pad-btn { min-width: 42px; min-height: 40px; padding: 6px 10px; user-select: none; touch-action: none; }
  .pad-btn.is-pressed { background: var(--accent); border-color: var(--accent); color: #fff; }
  .hint { color: var(--muted); font-size: 13px; }
  .console { margin: 0; padding: 12px 14px; border-radius: 10px; background: #18212d; color: #edf3f8; font: 13px/1.5 Consolas, "Cascadia Mono", monospace; white-space: pre-wrap; max-height: 220px; overflow: auto; }
  .console.is-error { color: #ff9c94; }
  footer { padding: 8px 16px 12px; color: var(--muted); font-size: 12px; text-align: right; }
</style>
</head>
<body>
<div class="shell">
  <header>
    <h1>${safeTitle}</h1>
    <div class="actions">
      <button type="button" class="btn-run" id="btn-run">${labels.run}</button>
      <button type="button" class="btn-stop" id="btn-stop" disabled>${labels.stop}</button>
    </div>
  </header>
  <main>
    <div class="stage-wrap" id="stage-wrap" hidden><canvas id="stage" width="420" height="300"></canvas><form id="ask-bar" class="ask-bar" hidden><label id="ask-prompt" class="ask-prompt" for="ask-input"></label><div class="ask-row"><input id="ask-input" type="text" autocomplete="off" maxlength="200" placeholder="${escapeHtml(labels.askPlaceholder)}" /><button type="submit" class="btn-run">↵</button></div></form></div>
    <canvas id="scope" class="scope" width="420" height="56" hidden></canvas>
    <div class="pad" id="pad-wrap" hidden>
      <div class="pad-keys">
        <button type="button" class="pad-btn" data-key="Left">←</button>
        <button type="button" class="pad-btn" data-key="Up">↑</button>
        <button type="button" class="pad-btn" data-key="Down">↓</button>
        <button type="button" class="pad-btn" data-key="Right">→</button>
        <button type="button" class="pad-btn" data-key="Space">␣</button>
      </div>
      <span class="hint">${labels.hint}</span>
    </div>
    <pre class="console" id="console" hidden>${labels.loading}</pre>
  </main>
  <footer>${labels.badge}</footer>
</div>
<script id="taas-game-data" type="application/json">${payload}</script>
<script>
(() => {
  const DATA = JSON.parse(document.getElementById('taas-game-data').textContent);
  const OPS = { run: 1, start: 2, step: 3, stop: 4, installModule: 5 };
  const KEY_LIST = ['Left','Right','Up','Down','Space','W','A','S','D','E','Q','R','F','Z','X','C','Enter','Shift','0','1','2','3','4','5','6','7','8','9'];
  const KEY_BITS = Object.fromEntries(KEY_LIST.map((k, i) => [k, 1 << i]));
  const KEY_MAP = { ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Space: 'Space', KeyW: 'W', KeyA: 'A', KeyS: 'S', KeyD: 'D', KeyE: 'E', KeyQ: 'Q', KeyR: 'R', KeyF: 'F', KeyZ: 'Z', KeyX: 'X', KeyC: 'C', Enter: 'Enter', NumpadEnter: 'Enter', ShiftLeft: 'Shift', ShiftRight: 'Shift', Digit0: '0', Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Digit5: '5', Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9', Numpad0: '0', Numpad1: '1', Numpad2: '2', Numpad3: '3', Numpad4: '4', Numpad5: '5', Numpad6: '6', Numpad7: '7', Numpad8: '8', Numpad9: '9' };
  const enc = new TextEncoder(), dec = new TextDecoder('utf-8', { fatal: true });
  const btnRun = document.getElementById('btn-run'), btnStop = document.getElementById('btn-stop');
  const stageWrap = document.getElementById('stage-wrap'), padWrap = document.getElementById('pad-wrap');
  const outEl = document.getElementById('console');
  const canvas = document.getElementById('stage'), ctx = canvas.getContext('2d');
  const SCREEN = ${safeJson(SCREEN)};
  ${projection}
  const FOX_PIX = ['..AA........AA..','.ABBA......ABBA.','.ABCBAAAAAABCBA.','.ABDBBBBBBBBDBA.','.ABBBCCCBBBBBBA.','..ABBBCCCBBBBA..','.ABBBABBBBABBBA.','.ADDBABBBBABDDA.','..ADDDDAADDDDA..','...AADDDDDDAA..A','...AEAAAAAAAEAAD','...AEEEEEEEEADCA','...ABBDDDDBBABA.','...ABBDDDDABBA..','...AAABBBBAAA...','....AA....AA....'];
  const sprites = new Map();
  function makeFox(id) {
    const pal = id === 'fox' ? { A: '#272243', B: '#ef6a38', C: '#ffb346', D: '#ffedd7', E: '#d6504c' } : { A: '#262456', B: '#9bcdff', C: '#eafcff', D: '#ffffff', E: '#6554cc' };
    const c = document.createElement('canvas'); c.width = c.height = 16;
    const g = c.getContext('2d');
    FOX_PIX.forEach((row, y) => { for (let x = 0; x < row.length; x++) if (row[x] !== '.') { g.fillStyle = pal[row[x]]; g.fillRect(x, y, 1, 1); } });
    return c;
  }
  sprites.set('fox', makeFox('fox'));
  sprites.set('snowfox', makeFox('snowfox'));
  function b64Bytes(b64) { const bin = atob(b64), out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
  const imgReady = Promise.all(Object.entries(DATA.images || {}).map(([id, b64]) => new Promise(res => {
    const img = new Image(); img.onload = () => { sprites.set(id, img); res(); }; img.onerror = res; img.src = 'data:image/png;base64,' + b64;
  })));
  let audioCtx = null, master = null, analyser = null;
  const wavBuffers = new Map();
  let fxBus = null;
  function makeReverb(c) {
    const len = Math.max(1, Math.floor(c.sampleRate * 2.0)), buf = c.createBuffer(2, len, c.sampleRate);
    let seed = 0x51a7c3d1;
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch); let lp = 0;
      for (let i = 0; i < len; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const env = Math.min(1, i / (c.sampleRate * 0.015)) * Math.pow(1 - i / len, 2.7);
        lp = lp * 0.35 + ((seed / 0xffffffff) * 2 - 1) * 0.65;
        d[i] = lp * env * 0.7;
      }
    }
    return buf;
  }
  function getAudio() {
    const Ctor = window.AudioContext || window.webkitAudioContext;
    if (!Ctor) return null;
    if (!audioCtx) try {
      audioCtx = new Ctor(); master = audioCtx.createGain(); analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      let lim = analyser;
      if (typeof audioCtx.createDynamicsCompressor === 'function') {
        const cp = audioCtx.createDynamicsCompressor();
        cp.threshold.value = -6; cp.knee.value = 12; cp.ratio.value = 8; cp.attack.value = 0.003; cp.release.value = 0.15;
        cp.connect(analyser); lim = cp;
      }
      master.connect(lim);
      if (typeof audioCtx.createDelay === 'function' && typeof audioCtx.createBiquadFilter === 'function') {
        const ds = audioCtx.createGain(), dn = audioCtx.createDelay(1.5), dd = audioCtx.createBiquadFilter(), df = audioCtx.createGain(), rs = audioCtx.createGain();
        ds.gain.value = 0; dn.delayTime.value = 0.25; dd.type = 'lowpass'; dd.frequency.value = 4200; df.gain.value = 0; rs.gain.value = 0;
        master.connect(ds); ds.connect(dn); dn.connect(dd); dd.connect(lim); dd.connect(df); df.connect(dn);
        if (typeof audioCtx.createConvolver === 'function') {
          const cv = audioCtx.createConvolver(), rt = audioCtx.createBiquadFilter();
          cv.buffer = makeReverb(audioCtx); rt.type = 'lowpass'; rt.frequency.value = 5800;
          master.connect(rs); rs.connect(cv); cv.connect(rt); rt.connect(lim);
        }
        fxBus = { ds, dn, df, rs };
      }
      analyser.connect(audioCtx.destination);
    } catch { audioCtx = null; fxBus = null; return null; }
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }
  function applyFx(c, fx) {
    if (!fxBus || !c || !fx) return;
    const t = c.currentTime, dt = Math.max(0.02, Math.min(1, Number(fx.dt) || 0.25));
    const fb = Math.max(0, Math.min(0.85, Number(fx.fb) || 0)), dm = Math.max(0, Math.min(1, Number(fx.dm) || 0)), rm = Math.max(0, Math.min(1, Number(fx.rm) || 0));
    fxBus.dn.delayTime.setTargetAtTime(dt, t, 0.02);
    fxBus.df.gain.setTargetAtTime(dm > 0.001 ? fb : 0, t, 0.02);
    fxBus.ds.gain.setTargetAtTime(dm * 0.72, t, 0.02);
    fxBus.rs.gain.setTargetAtTime(rm * 0.85, t, 0.02);
  }
  function tone(c, t, d, f0, f1, type, peak) {
    const o = c.createOscillator(), g = c.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + d);
    g.gain.setValueAtTime(0.0001, t); g.gain.linearRampToValueAtTime(peak, t + Math.min(0.012, d * 0.25)); g.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + d + 0.01);
  }
  const live = new Set(), loops = new Set();
  let loopTimer = 0;
  const KINDS = { sine: 'sine', square: 'square', saw: 'sawtooth', triangle: 'triangle' };
  const FLTS = { lowpass: 'lowpass', highpass: 'highpass', bandpass: 'bandpass' };
  function playTone(c, now, n) {
    const raw = 0.35 * n.v, t0 = now + n.t, t1 = t0 + n.d;
    if (!(raw > 0) || !(n.d > 0) || !(n.f >= 20)) return;
    const g = c.createGain(); let sink = g;
    const ft = FLTS[n.ft];
    if (n.w === 'noise' || (ft && typeof c.createBiquadFilter === 'function')) {
      const flt = c.createBiquadFilter(); flt.type = ft || 'bandpass';
      flt.frequency.setValueAtTime(Math.max(20, Math.min(20000, typeof n.fc === 'number' ? n.fc : n.f)), t0);
      flt.Q.setValueAtTime(Math.max(0.1, Math.min(20, typeof n.fq === 'number' ? n.fq : 0.8)), t0);
      if (typeof n.fe === 'number' && n.fe >= 20) flt.frequency.exponentialRampToValueAtTime(Math.max(20, Math.min(20000, n.fe)), t1);
      flt.connect(g); sink = flt;
    }
    const vn = n.w === 'noise' ? 1 : Math.max(1, Math.min(3, Math.round(n.vn || 1))), dt = Math.max(0, Math.min(120, Number(n.dt) || 0));
    const peak = raw / Math.sqrt(vn);
    const att = Math.min(typeof n.a === 'number' ? n.a : 0.008, n.d * 0.45);
    const rel = Math.min(typeof n.r === 'number' ? n.r : Math.min(0.05, n.d * 0.3), n.d - att);
    g.gain.setValueAtTime(0.0001, t0); g.gain.linearRampToValueAtTime(peak, t0 + Math.max(0.001, att));
    if (t1 - rel > t0 + att) g.gain.setValueAtTime(peak, t1 - rel);
    g.gain.exponentialRampToValueAtTime(0.0001, t1);
    g.connect(master);
    if (n.w === 'noise') {
      const s = c.createBufferSource(), buf = c.createBuffer(1, Math.max(1, Math.ceil(c.sampleRate * n.d)), c.sampleRate), d = buf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      s.buffer = buf; s.connect(sink); live.add(s); s.onended = () => live.delete(s); s.start(t0); s.stop(t1 + 0.01); return;
    }
    const offs = vn === 1 ? [dt] : vn === 2 ? [-dt, dt] : [-dt, 0, dt];
    for (const cents of offs) {
      const s = c.createOscillator(); s.type = KINDS[n.w] || 'square'; s.frequency.setValueAtTime(n.f, t0);
      if (cents && s.detune) s.detune.setValueAtTime(cents, t0);
      if (n.g >= 20) s.frequency.exponentialRampToValueAtTime(n.g, t1);
      s.connect(sink); live.add(s); s.onended = () => live.delete(s); s.start(t0); s.stop(t1 + 0.01);
    }
  }
  function playClip(c, now, clip) {
    const peak = 0.5 * (clip.v ?? 1);
    if (!(peak > 0) || !clip.b || !(clip.sr >= 4000)) return;
    const raw = b64Bytes(clip.b), count = Math.floor(raw.length / 2);
    if (!count) return;
    const buf = c.createBuffer(1, count, clip.sr), ch = buf.getChannelData(0);
    for (let i = 0; i < count; i++) { let v = raw[i * 2] | (raw[i * 2 + 1] << 8); if (v >= 0x8000) v -= 0x10000; ch[i] = v / 32768; }
    const s = c.createBufferSource(), g = c.createGain();
    s.buffer = buf; g.gain.value = peak; s.connect(g); g.connect(master);
    live.add(s); s.onended = () => live.delete(s); s.start(now + (clip.t || 0));
  }
  // Repeat groups: schedule a little ahead; a late timer skips missed repeats.
  function pumpLoops() {
    if (!audioCtx) return;
    const now = audioCtx.currentTime;
    for (const loop of loops) {
      if (loop.next < now) loop.next += Math.ceil((now - loop.next) / loop.period) * loop.period;
      for (let i = 0; loop.next < now + 1.2 && i < 64; i++) { loop.play(loop.next); loop.next += loop.period; }
    }
  }
  function addLoop(period, first, play) {
    if (loops.size >= 256) return;
    loops.add({ period, next: first + period, play });
    if (!loopTimer) loopTimer = setInterval(pumpLoops, 250);
    pumpLoops();
  }
  function silence() {
    loops.clear(); if (loopTimer) { clearInterval(loopTimer); loopTimer = 0; }
    for (const s of live) { try { s.stop(); } catch {} } live.clear();
    if (fxBus && audioCtx) { const t = audioCtx.currentTime; fxBus.ds.gain.setTargetAtTime(0, t, 0.015); fxBus.df.gain.setTargetAtTime(0, t, 0.015); fxBus.rs.gain.setTargetAtTime(0, t, 0.015); }
  }
  const scopeEl = document.getElementById('scope'), scopeCtx = scopeEl.getContext('2d');
  let scopeFrame = 0, scopeBuf = null;
  function drawScope() {
    scopeFrame = 0;
    if (scopeEl.hidden) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1), w = scopeEl.clientWidth, h = scopeEl.clientHeight;
    if (scopeEl.width !== Math.round(w * dpr) || scopeEl.height !== Math.round(h * dpr)) { scopeEl.width = Math.round(w * dpr); scopeEl.height = Math.round(h * dpr); }
    scopeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    scopeCtx.fillStyle = '#0d1321'; scopeCtx.fillRect(0, 0, w, h);
    scopeCtx.strokeStyle = 'rgba(138, 170, 229, 0.28)'; scopeCtx.lineWidth = 1;
    scopeCtx.beginPath(); scopeCtx.moveTo(0, h / 2); scopeCtx.lineTo(w, h / 2); scopeCtx.stroke();
    if (analyser) {
      if (!scopeBuf) scopeBuf = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(scopeBuf);
      const size = 600; let from = 0, peak = 0;
      for (let i = 1; i < scopeBuf.length - size; i++) if (scopeBuf[i - 1] < 0 && scopeBuf[i] >= 0) { from = i; break; }
      for (let i = 0; i < scopeBuf.length; i++) peak = Math.max(peak, Math.abs(scopeBuf[i]));
      let gain = 1; while (peak > 0.01 && gain < 8 && peak * gain * 2 <= 0.95) gain *= 2;
      scopeCtx.strokeStyle = '#5eead4'; scopeCtx.lineWidth = 2; scopeCtx.beginPath();
      for (let i = 0; i < size; i++) {
        const x = i / (size - 1) * w, y = h / 2 - Math.max(-1, Math.min(1, scopeBuf[from + i] * gain)) * h * 0.44;
        if (i) scopeCtx.lineTo(x, y); else scopeCtx.moveTo(x, y);
      }
      scopeCtx.stroke();
    }
    scopeFrame = requestAnimationFrame(drawScope);
  }
  function showScope(show) {
    scopeEl.hidden = !show;
    if (show && !scopeFrame) scopeFrame = requestAnimationFrame(drawScope);
  }
  function playSample(c, now, hit) {
    const peak = 0.65 * (hit.v ?? 1);
    if (!(peak > 0) || !hit.id || !DATA.sounds || !DATA.sounds[hit.id]) return;
    const fire = buf => {
      const s = c.createBufferSource(), g = c.createGain(), when = Math.max(c.currentTime, now + (hit.t || 0));
      s.buffer = buf;
      if (typeof hit.rt === 'number' && hit.rt >= 0.25 && hit.rt <= 4 && s.playbackRate) s.playbackRate.setValueAtTime(hit.rt, when);
      g.gain.value = peak; s.connect(g); g.connect(master);
      live.add(s); s.onended = () => live.delete(s); s.start(when);
    };
    const cached = wavBuffers.get(hit.id);
    if (cached) { fire(cached); return; }
    c.decodeAudioData(b64Bytes(DATA.sounds[hit.id]).buffer.slice(0)).then(buf => { wavBuffers.set(hit.id, buf); fire(buf); }).catch(() => {});
  }
  function warmSounds() {
    if (!DATA.sounds) return Promise.resolve();
    const ids = Object.keys(DATA.sounds);
    if (!ids.length) return Promise.resolve();
    const c = getAudio(); if (!c) return Promise.resolve();
    return Promise.all(ids.map(id => wavBuffers.has(id) ? null
      : c.decodeAudioData(b64Bytes(DATA.sounds[id]).buffer.slice(0)).then(buf => wavBuffers.set(id, buf)).catch(() => {})));
  }
  function playTones(res) {
    if (res && typeof res.scope === 'boolean') showScope(res.scope);
    if (res && res.tones_stop) silence();
    if (res && res.fx) { const c = getAudio(); if (c) applyFx(c, res.fx); }
    const list = res && Array.isArray(res.tones) ? res.tones : [];
    const pcm = res && Array.isArray(res.pcm) ? res.pcm : [];
    const samples = res && Array.isArray(res.samples) ? res.samples : [];
    if (!list.length && !pcm.length && !samples.length) return;
    const c = getAudio(); if (!c) return;
    const now = c.currentTime + 0.01;
    for (const n of list.slice(0, 256)) { playTone(c, now, n); if (n.p > 0) addLoop(n.p, now, when => playTone(c, when, n)); }
    for (const clip of pcm.slice(0, 32)) { playClip(c, now, clip); if (clip.p > 0) addLoop(clip.p, now, when => playClip(c, when, clip)); }
    for (const hit of samples.slice(0, 512)) { playSample(c, now, hit); if (hit.p > 0) addLoop(hit.p, now, when => playSample(c, when, hit)); }
    if (loops.size) btnStop.disabled = false;
  }
  async function playSound(name) {
    const c = getAudio(); if (!c) return;
    if (DATA.sounds && DATA.sounds[name]) {
      let buf = wavBuffers.get(name);
      if (!buf) { buf = await c.decodeAudioData(b64Bytes(DATA.sounds[name]).buffer.slice(0)); wavBuffers.set(name, buf); }
      const s = c.createBufferSource(); s.buffer = buf; s.connect(master); s.start(); return;
    }
    const t = c.currentTime;
    if (name === 'монета') { tone(c, t, 0.09, 987.77, 987.77, 'sine', 0.13); tone(c, t + 0.07, 0.16, 1318.51, 1318.51, 'sine', 0.13); }
    else if (name === 'ыстан') tone(c, t, 0.14, 240, 560, 'triangle', 0.14);
    else if (name === 'кыайыы') { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, t + i * 0.09, i === 3 ? 0.24 : 0.1, f, f, 'triangle', 0.14)); }
    else if (name === 'охтуу') tone(c, t, 0.18, 190, 75, 'sawtooth', 0.11);
    else if (name === 'баттаа') tone(c, t, 0.045, 720, 460, 'sine', 0.1);
  }
  let vm = null;
  async function bootVm() {
    if (vm) return vm;
    const { instance } = await WebAssembly.instantiate(b64Bytes(DATA.wasmBase64), { taas_host: { now_millis: Date.now } });
    vm = instance.exports;
    // Compiled modules of the project travel inside the file; the VM verifies each one.
    for (const b64 of DATA.modules || []) {
      const res = callVm('installModule', b64Bytes(b64));
      if (!res.ok) throw new Error(res.error || 'module');
    }
    return vm;
  }
  function callVm(op, payload) {
    const input = typeof payload === 'string' ? enc.encode(payload) : payload;
    const ptr = vm.taas_input(input.length);
    new Uint8Array(vm.memory.buffer, ptr >>> 0, input.length).set(input);
    vm.taas_dispatch(OPS[op]);
    const out = new Uint8Array(vm.memory.buffer, vm.taas_output() >>> 0, vm.taas_output_len());
    return JSON.parse(dec.decode(out));
  }
  const backdrop = (() => {
    const bg = document.createElement('canvas'); bg.width = 420; bg.height = 300; const g = bg.getContext('2d');
    g.fillStyle = '#e1f3f5'; g.fillRect(0, 0, 420, 300);
    g.fillStyle = '#ffdb81'; g.fillRect(343, 21, 28, 36); g.fillRect(339, 25, 36, 28);
    g.fillStyle = '#fffdf1'; for (const [x, y] of [[256, 39], [327, 56], [42, 87]]) { g.fillRect(x, y, 53, 5); g.fillRect(x + 8, y - 5, 29, 5); }
    const ridge = (pts, col) => { g.fillStyle = col; for (let i = 1; i < pts.length; i++) { const [x0, y0] = pts[i - 1], [x1, y1] = pts[i]; for (let x = x0; x < x1; x += 4) g.fillRect(x, Math.round((y0 + (y1 - y0) * (x - x0) / (x1 - x0)) / 4) * 4, 4, 300); } };
    ridge([[0,205],[88,171],[194,193],[344,174],[420,218]], '#c1dfe5');
    ridge([[0,236],[184,236],[360,244],[420,226]], '#89bdb8');
    ridge([[0,270],[228,268],[420,253]], '#6eaba1');
    return bg;
  })();
  function drawBgTheme(bg, cam, world) {
    const { width: w, height: h } = cam;
    if (/^#[0-9a-fA-F]{6}$/.test(bg)) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); return true; }
    const ww = Math.max(w, world.width), wh = Math.max(h, world.height);
    const sky = (a, b) => { const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, a); g.addColorStop(1, b); ctx.fillStyle = g; ctx.fillRect(0, 0, w, h); };
    const hills = (hz, ls) => { for (const [sp, off, a1, a2, col] of ls) { ctx.fillStyle = col; for (let x = 0; x < w; x += 4) { const u = x + cam.x * sp + off; ctx.fillRect(x, Math.round((hz + off + Math.sin(u / 54) * a1 + Math.sin(u / 23) * a2) / 4) * 4, 4, h + 150); } } };
    const stars = (n, sp, col, sz) => { ctx.fillStyle = col; const mh = Math.round(h * 0.72); for (let i = 0; i < n; i++) { const sx = ((i * 73 + 19 - Math.floor(cam.x * sp)) % (w + 20) + w + 20) % (w + 20) - 10; const sy = ((i * 41 + 13 - Math.floor(cam.y * sp * 0.5)) % mh + mh) % mh; ctx.fillRect(Math.round(sx), Math.round(sy), sz, sz); } };
    const hz = h * 0.58 - cam.y * 0.12;
    if (bg === 'алаас') { sky('#bfe9f7', '#f4f3d7'); ctx.fillStyle = '#ffe07d'; ctx.fillRect(Math.round(w * 0.82 - (cam.x / ww) * 84) - 16, Math.round(60 - (cam.y / wh) * 20) - 16, 32, 32); hills(hz, [[0.18, 0, 20, 8, '#a7d6a8'], [0.36, 32, 18, 9, '#73b87e'], [0.6, 68, 14, 6, '#488d5d']]); return true; }
    if (bg === 'түүн') { sky('#0c1328', '#1f2e54'); stars(34, 0.06, 'rgba(255,249,224,.85)', 2); const mx = Math.round(w * 0.8 - (cam.x / ww) * 68), my = Math.round(66 - (cam.y / wh) * 18); ctx.fillStyle = '#fff1b8'; ctx.beginPath(); ctx.arc(mx, my, 16, 0, Math.PI * 2); ctx.fill(); ctx.fillStyle = '#131d3a'; ctx.beginPath(); ctx.arc(mx + 6, my - 3, 13, 0, Math.PI * 2); ctx.fill(); hills(hz, [[0.18, 0, 22, 9, '#1b2b4a'], [0.36, 34, 18, 8, '#14213b'], [0.6, 70, 14, 6, '#0d1629']]); return true; }
    if (bg === 'куйаар') { sky('#060916', '#151836'); stars(42, 0.05, 'rgba(215,228,255,.55)', 1); stars(24, 0.14, 'rgba(255,250,232,.92)', 2); const px = Math.round(w * 0.78 - (cam.x / ww) * 76), py = Math.round(78 - (cam.y / wh) * 16); ctx.strokeStyle = 'rgba(244,211,146,.7)'; ctx.lineWidth = 3; ctx.beginPath(); ctx.ellipse(px, py, 32, 9, -0.25, 0, Math.PI * 2); ctx.stroke(); ctx.fillStyle = '#d98a5b'; ctx.beginPath(); ctx.arc(px, py, 16, 0, Math.PI * 2); ctx.fill(); return true; }
    if (bg === 'хаар') { sky('#c3dcf0', '#eef6fc'); hills(hz - 10, [[0.16, 0, 30, 12, '#a8c6de'], [0.34, 34, 22, 9, '#cfe3f2'], [0.58, 68, 14, 6, '#eef5fa']]); stars(24, 0.2, 'rgba(255,255,255,.85)', 2); return true; }
    if (bg === 'хаспах') { sky('#191522', '#292235'); const sp = 84, sh = ((Math.floor(cam.x * 0.35) % sp) + sp) % sp; ctx.fillStyle = '#211c2d'; for (let x = -sh; x < w + sp; x += sp) ctx.fillRect(x, 0, 22, h); ctx.fillStyle = '#14101c'; ctx.fillRect(0, h - 18, w, 18); return true; }
    return false;
  }
  function drawParallax(ctx, layers, cam) {
    if (!Array.isArray(layers) || !layers.length) return;
    const { width: w, height: h } = cam;
    for (const l of layers) {
      const a = Math.max(0, Math.min(1, (l.opacity ?? 100) / 100));
      if (a <= 0) continue;
      const by = Math.round(h * ((l.y ?? 65) / 100) - cam.y * (l.speed ?? 0.2) * 0.14);
      ctx.save(); ctx.globalAlpha *= a;
      const img = typeof l.kind === 'string' && l.kind.startsWith('png_') && sprites.get(l.kind);
      if (img) {
        const th = Math.max(24, Math.min(h, Math.round(h * 0.55))), tw = Math.max(16, Math.round(img.width * (th / img.height)));
        const sh = ((Math.floor(cam.x * l.speed) % tw) + tw) % tw;
        for (let x = -sh; x < w + tw; x += tw) ctx.drawImage(img, x, by - th / 2, tw, th);
        ctx.restore(); continue;
      }
      ctx.fillStyle = l.color || '#4b7288';
      if (l.kind === 'хайалар') {
        const sp = 120, sh = ((Math.floor(cam.x * l.speed) % sp) + sp) % sp;
        ctx.beginPath(); ctx.moveTo(-sp, h + 40);
        for (let x = -sh - sp, i = Math.floor((cam.x * l.speed) / sp) - 1; x <= w + sp; x += sp, i++) {
          ctx.lineTo(x, by + 12); ctx.lineTo(x + sp * 0.48, by - (48 + Math.abs((i * 37) % 38))); ctx.lineTo(x + sp, by + 12);
        }
        ctx.lineTo(w + sp, h + 40); ctx.closePath(); ctx.fill();
      } else if (l.kind === 'сыырдар') {
        for (let x = 0; x < w; x += 4) { const u = x + cam.x * l.speed; ctx.fillRect(x, Math.round((by + Math.sin(u / 56) * 22) / 2) * 2, 4, h + 80); }
      } else if (l.kind === 'ойуур') {
        const sp = 28, sh = ((Math.floor(cam.x * l.speed) % sp) + sp) % sp;
        ctx.fillRect(0, by + 8, w, h - by + 40);
        for (let x = -sh - sp, i = Math.floor((cam.x * l.speed) / sp) - 1; x < w + sp; x += sp, i++) {
          const th = 22 + Math.abs((i * 19) % 18), cx = x + sp * 0.5;
          ctx.beginPath(); ctx.moveTo(cx, by + 8 - th); ctx.lineTo(cx - 12, by + 10); ctx.lineTo(cx + 12, by + 10); ctx.closePath(); ctx.fill();
        }
      } else if (l.kind === 'былыттар') {
        const sp = 148, sh = ((Math.floor(cam.x * l.speed) % sp) + sp) % sp;
        for (let x = -sh - sp, i = Math.floor((cam.x * l.speed) / sp) - 1; x < w + sp; x += sp, i++) {
          const cy = by + ((i & 1) ? -14 : 10); ctx.fillRect(x + 12, cy, 56, 10); ctx.fillRect(x + 22, cy - 8, 34, 8);
        }
      } else if (l.kind === 'куорат') {
        const sp = 44, sh = ((Math.floor(cam.x * l.speed) % sp) + sp) % sp;
        for (let x = -sh - sp, i = Math.floor((cam.x * l.speed) / sp) - 1; x < w + sp; x += sp, i++) {
          const bh = 28 + Math.abs((i * 29) % 52); ctx.fillRect(x, by + 24 - bh, 32, h + 60);
        }
      } else if (l.kind === 'сулустар') {
        for (let i = 0; i < 42; i++) {
          const sx = ((i * 73 + 19 - Math.floor(cam.x * l.speed)) % (w + 20) + w + 20) % (w + 20) - 10;
          const sy = ((i * 41 + 13) % Math.max(40, Math.round(h * (l.y / 100)))); ctx.fillRect(sx, sy, 2, 2);
        }
      }
      ctx.restore();
    }
  }
  function drawTiles(ctx, tiles, cam) {
    if (!tiles || !tiles.size || !tiles.data) return;
    const s = tiles.size;
    const colors = { g: ['#8ad45e', '#7c5538'], d: ['#8b6242', '#734d31'], s: ['#94a2b3', '#6c7989'],
      w: ['#c48d53', '#9f6a37'], i: ['#f0f8ff', '#9ec5e6'], b: ['#c9624c', '#a64734'], '~': ['#88e0ff', '#2c88c4'], f: ['#9ae072', '#3f8c54'] };
    for (const seg of tiles.data.split(';')) {
      const ci = seg.indexOf(':'); if (ci < 0) continue;
      const [col, row] = seg.slice(0, ci).split(',').map(Number);
      const spec = seg.slice(ci + 1), si = spec.indexOf('*');
      const ch = si < 0 ? spec : spec.slice(0, si), count = si < 0 ? 1 : Number(spec.slice(si + 1));
      const pal = colors[ch]; if (!pal) continue;
      const y = row * s; if (y + s < cam.y || y > cam.y + cam.height) continue;
      for (let dc = 0; dc < count; dc++) {
        const x = (col + dc) * s; if (x + s < cam.x || x > cam.x + cam.width) continue;
        ctx.save(); if (ch === '~') ctx.globalAlpha *= 0.78;
        ctx.fillStyle = pal[1]; ctx.fillRect(x, y, s, s);
        ctx.fillStyle = pal[0]; ctx.fillRect(x, y, s, Math.max(3, Math.round(s * 0.25)));
        ctx.restore();
      }
    }
  }
  function backgroundLayer(ctx, { world, camera: cam, background, parallax }) {
    const bgImg = background && sprites.get(background);
    if (bgImg) drawBackground(ctx, cam, bgImg, world);
    else if (!background || !drawBgTheme(background, cam, world)) {
      if (world.width === SCREEN.width && world.height === SCREEN.height &&
          cam.width === SCREEN.width && cam.height === SCREEN.height) {
        ctx.drawImage(backdrop, 0, 0);
      } else {
        const { width: w, height: h } = cam;
        ctx.fillStyle = '#d7eff3'; ctx.fillRect(0, 0, w, h);
        const horizon = h * 0.59 - cam.y * 0.13;
        for (const [sp, off, col] of [[0.19, 0, '#a5ceda'], [0.36, 37, '#7bb8bf'], [0.62, 78, '#509e9a']]) {
          ctx.fillStyle = col;
          for (let x = 0; x < w; x += 4) { const u = x + cam.x * sp + off; ctx.fillRect(x, Math.round((horizon + off + Math.sin(u / 51) * 23) / 4) * 4, 4, h + 150); }
        }
      }
    }
    drawParallax(ctx, parallax, cam);
  }
  function worldLayer(ctx, f) {
    const { world, camera: cam } = f;
    drawTiles(ctx, f.tiles, cam);
    const objs = f.objects || [];
    if (objs.some(o => o.gravity > 0)) {
      ctx.fillStyle = '#295853'; ctx.fillRect(cam.x, world.height - 4, cam.width, 4);
      ctx.fillStyle = '#a4ce69'; ctx.fillRect(cam.x, world.height - 5, cam.width, 2);
    }
    if (Array.isArray(f.pen) && f.pen.length) {
      ctx.save(); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      for (const s of f.pen) {
        if (!Array.isArray(s) || s.length < 6) continue;
        ctx.strokeStyle = s[4] || '#2459b5'; ctx.lineWidth = s[5] > 0 ? s[5] : 2;
        ctx.beginPath(); ctx.moveTo(s[0], s[1]); ctx.lineTo(s[2], s[3]); ctx.stroke();
      }
      ctx.restore();
    }
    for (const o of objs) {
      if (o.visible === false || o.blink) continue;
      const alpha = Math.max(0, Math.min(1, 1 - (o.ghost || 0) / 100));
      if (alpha <= 0) continue;
      ctx.save();
      if (alpha < 1) ctx.globalAlpha *= alpha;
      if (o.shape === 'rect') {
        const x = o.x - o.w / 2, y = o.y - o.h / 2;
        ctx.fillStyle = '#3f6e68'; ctx.fillRect(x, y, o.w, o.h);
        ctx.fillStyle = '#295853'; ctx.fillRect(x, y + o.h - Math.min(4, o.h), o.w, Math.min(4, o.h));
        ctx.fillStyle = '#a4ce69'; ctx.fillRect(x, y, o.w, Math.min(3, o.h));
      } else {
        if (o.angle || (o.scale && o.scale !== 1)) { ctx.translate(o.x, o.y); ctx.rotate((o.angle || 0) * Math.PI / 180); ctx.scale(o.scale || 1, o.scale || 1); ctx.translate(-o.x, -o.y); }
        if (o.flip) { ctx.translate(2 * o.x, 0); ctx.scale(-1, 1); }
        const img = sprites.get(o.costume);
        const sizedPlat = o.solid && o.w && o.h && (o.w !== 32 || o.h !== 32);
        if (img && sizedPlat) {
          const s = Math.min(o.w / img.width, o.h / img.height);
          ctx.imageSmoothingEnabled = s < 1; ctx.drawImage(img, o.x - o.w / 2, o.y - o.h / 2, o.w, o.h);
        } else if (img) {
          const s = 40 / Math.max(img.width, img.height), w = img.width * s, h = img.height * s;
          ctx.imageSmoothingEnabled = s < 1; ctx.drawImage(img, o.x - w / 2, o.y - h / 2, w, h);
        } else if (sizedPlat) {
          const x = o.x - o.w / 2, y = o.y - o.h / 2;
          ctx.fillStyle = '#3f6e68'; ctx.fillRect(x, y, o.w, o.h);
          ctx.fillStyle = '#a4ce69'; ctx.fillRect(x, y, o.w, Math.min(3, o.h));
        } else if (o.costume === 'coin') {
          ctx.beginPath(); ctx.arc(o.x, o.y, 11, 0, Math.PI * 2); ctx.fillStyle = '#ffc943'; ctx.fill();
          ctx.lineWidth = 2; ctx.strokeStyle = '#875128'; ctx.stroke();
        } else {
          ctx.fillStyle = '#533940'; ctx.fillRect(o.x - 3, o.y + 5, 6, 14);
          ctx.fillStyle = '#237359'; ctx.fillRect(o.x - 12, o.y - 12, 24, 18);
        }
      }
      ctx.restore();
    }
    for (const o of objs) {
      const say = o.say || o.speech;
      if (o.visible === false || o.blink || !say) continue;
      ctx.save(); ctx.font = '600 11.5px "Segoe UI", system-ui, sans-serif';
      const tw = Math.min(180, ctx.measureText(say).width), bw = Math.max(28, tw + 16), bh = 22;
      const ty = o.y - Math.max(22, (o.h || 32) / 2) - bh - 8, bx = o.x - bw / 2;
      ctx.fillStyle = 'rgba(255,253,248,0.96)'; ctx.strokeStyle = '#1c2430'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.roundRect(bx, ty, bw, bh, 7); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#1c2430'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(say, o.x, ty + bh / 2 + 0.5, 180); ctx.restore();
    }
  }
  function hudLayer(ctx, f) {
    const isLight = hex => typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex) && (parseInt(hex.slice(1, 3), 16) * 299 + parseInt(hex.slice(3, 5), 16) * 587 + parseInt(hex.slice(5, 7), 16) * 114) / 1000 > 186;
    const rgba = (hex, a) => typeof hex === 'string' && /^#[0-9a-f]{6}$/i.test(hex)
      ? 'rgba(' + parseInt(hex.slice(1, 3), 16) + ',' + parseInt(hex.slice(3, 5), 16) + ',' + parseInt(hex.slice(5, 7), 16) + ',' + a + ')'
      : 'rgba(28,36,48,' + a + ')';
    const box = (x, y, w, bh, bg, radius, border, st) => {
      const r = st === 'pixel' ? 0 : Math.max(0, Math.min(radius, Math.min(w, bh) / 2));
      if (st === 'pixel') {
        ctx.fillStyle = 'rgba(10,12,18,0.45)'; ctx.fillRect(Math.round(x + 2), Math.round(y + 2), Math.round(w), Math.round(bh));
        ctx.fillStyle = bg; ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(bh));
        ctx.fillStyle = 'rgba(255,255,255,0.24)'; ctx.fillRect(Math.round(x + 2), Math.round(y + 2), Math.max(0, Math.round(w - 4)), 2);
        if (border > 0) { ctx.strokeStyle = isLight(bg) ? '#141419' : 'rgba(255,255,255,0.72)'; ctx.lineWidth = Math.max(1, Math.round(border)); ctx.strokeRect(Math.round(x) + ctx.lineWidth / 2, Math.round(y) + ctx.lineWidth / 2, Math.round(w) - ctx.lineWidth, Math.round(bh) - ctx.lineWidth); }
        return;
      }
      if (st === 'outline') {
        ctx.fillStyle = rgba(bg, 0.14); ctx.beginPath(); ctx.roundRect(x, y, w, bh, r); ctx.fill();
        ctx.strokeStyle = bg; ctx.lineWidth = Math.max(1.5, border || 2);
        ctx.beginPath(); ctx.roundRect(x + ctx.lineWidth / 2, y + ctx.lineWidth / 2, Math.max(0, w - ctx.lineWidth), Math.max(0, bh - ctx.lineWidth), Math.max(0, r - ctx.lineWidth / 2)); ctx.stroke();
        return;
      }
      if (st === 'glass') {
        ctx.fillStyle = rgba(bg, 0.56); ctx.beginPath(); ctx.roundRect(x, y, w, bh, r); ctx.fill();
        if (border > 0) { ctx.strokeStyle = 'rgba(255,255,255,0.36)'; ctx.lineWidth = border; ctx.beginPath(); ctx.roundRect(x + border / 2, y + border / 2, Math.max(0, w - border), Math.max(0, bh - border), Math.max(0, r - border / 2)); ctx.stroke(); }
        return;
      }
      ctx.fillStyle = 'rgba(18,25,34,0.34)'; ctx.beginPath(); ctx.roundRect(x, y + 2, w, bh, r); ctx.fill();
      ctx.fillStyle = bg; ctx.beginPath(); ctx.roundRect(x, y, w, bh, r); ctx.fill();
      if (border > 0) { ctx.strokeStyle = isLight(bg) ? 'rgba(28,36,48,0.35)' : 'rgba(255,255,255,0.35)'; ctx.lineWidth = border; ctx.beginPath(); ctx.roundRect(x + border / 2, y + border / 2, Math.max(0, w - border), Math.max(0, bh - border), Math.max(0, r - border / 2)); ctx.stroke(); }
    };
    const hud = Array.isArray(f.hud) ? f.hud : [];
    for (const h of hud) {
      ctx.save();
      const st = h.style || 'solid';
      if (h.alpha != null) ctx.globalAlpha *= Math.max(0, Math.min(1, h.alpha / 100));
      if (h.kind === 'panel') {
        box(h.x, h.y, h.w || 200, h.h || 80, h.bg || h.color || '#191920', h.radius ?? 10, h.border ?? 1.5, st);
      } else if (h.kind === 'text') {
        const label = String(h.text || ''), fs = Math.max(8, Math.min(36, h.font || 13));
        ctx.font = '700 ' + fs + 'px ' + (st === 'pixel' ? 'ui-monospace,Consolas,monospace' : '"Segoe UI",system-ui,sans-serif');
        const bw = Math.max(24, Math.min(384, ctx.measureText(label).width) + 16), bh = Math.max(22, Math.round(fs * 1.65 + 4));
        const fg = h.fg || h.color || '#ffffff';
        if (h.bg) box(h.x, h.y, bw, bh, h.bg, h.radius ?? 6, h.border ?? 1, st);
        else { ctx.fillStyle = isLight(fg) ? 'rgba(20,29,39,0.72)' : 'rgba(255,253,248,0.86)'; ctx.beginPath(); ctx.roundRect(h.x, h.y, bw, bh, st === 'pixel' ? 0 : (h.radius ?? 6)); ctx.fill(); }
        ctx.fillStyle = fg; ctx.textBaseline = 'middle';
        ctx.fillText(label, h.x + 8, h.y + bh / 2 + 0.5, 384);
      } else if (h.kind === 'bar') {
        const w = h.w || 120, br = st === 'pixel' ? 0 : (h.radius ?? 7), r = Math.max(0, Math.min(1, (h.value || 0) / Math.max(0.0001, h.max || 100)));
        ctx.fillStyle = 'rgba(20,29,39,0.82)'; ctx.beginPath(); ctx.roundRect(h.x, h.y, w, 14, br); ctx.fill();
        const fw = Math.max(r > 0 ? 4 : 0, Math.round((w - 4) * r));
        if (fw > 0) { ctx.fillStyle = h.bg || h.color || '#2e9d68'; ctx.beginPath(); ctx.roundRect(h.x + 2, h.y + 2, fw, 10, Math.max(0, br - 2)); ctx.fill(); }
      } else if (h.kind === 'button') {
        const w = h.w || 120, bh = h.h || 34, bg = h.bg || h.color || '#2c6f65', fs = Math.max(8, Math.min(36, h.font || 13));
        box(h.x, h.y, w, bh, bg, h.radius ?? 8, h.border ?? 1.5, st);
        ctx.font = '700 ' + fs + 'px ' + (st === 'pixel' ? 'ui-monospace,Consolas,monospace' : '"Segoe UI",system-ui,sans-serif');
        ctx.fillStyle = h.fg || (st === 'outline' ? bg : (isLight(bg) ? '#141419' : '#ffffff'));
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(String(h.text || ''), h.x + w / 2, h.y + bh / 2 + 0.5, Math.max(16, w - 14));
      }
      ctx.restore();
    }
    if (f.text) {
      ctx.save(); ctx.font = '600 12.5px "Segoe UI", system-ui, sans-serif';
      const w = Math.min(384, ctx.measureText(f.text).width) + 24, by = hud.length ? 262 : 10;
      ctx.fillStyle = 'rgba(23, 33, 43, 0.88)'; ctx.beginPath(); ctx.roundRect(12, by, w, 28, 5); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.textBaseline = 'middle'; ctx.fillText(f.text, 24, by + 14.5, 384); ctx.restore();
    }
  }
  const layers = { background: backgroundLayer, world: worldLayer, hud: hudLayer };
  const askBar = document.getElementById('ask-bar'), askPrompt = document.getElementById('ask-prompt'), askInput = document.getElementById('ask-input');
  let queuedAnswer = null, lastAsk = '', answeredAsk = false;
  function clearAsk() { lastAsk = ''; answeredAsk = false; if (askBar) askBar.hidden = true; if (askInput) askInput.value = ''; }
  askBar?.addEventListener('submit', e => {
    e.preventDefault(); if (askBar.hidden) return;
    queuedAnswer = String(askInput.value || '').slice(0, 200);
    answeredAsk = true; askBar.hidden = true; askInput.value = ''; canvas.focus();
  });
  function present(f) {
    lastFrame = { ...f, world: f.world || SCREEN, camera: f.camera || { ...SCREEN, x: 0, y: 0 } };
    drawFrame(ctx, SCREEN, lastFrame, layers);
    if (f.ask) {
      if (!(f.ask === lastAsk && answeredAsk)) {
        const opening = askBar.hidden || f.ask !== lastAsk;
        lastAsk = f.ask; answeredAsk = false; askPrompt.textContent = f.ask; askBar.hidden = false;
        if (opening) { askInput.value = ''; askInput.focus(); }
      }
    } else clearAsk();
    if (Array.isArray(f.sounds)) f.sounds.forEach(s => playSound(s).catch(() => {}));
  }
  const held = new Map();
  let mask = 0, timer = null, lastFrame = null, lastTick = 0, queuedClick = null, pointerClient = null, pointerDown = false, lastPoint = null;
  function syncKeys() {
    mask = 0; for (const k of held.values()) mask |= KEY_BITS[k];
    document.querySelectorAll('.pad-btn').forEach(b => b.classList.toggle('is-pressed', !!(mask & KEY_BITS[b.dataset.key])));
  }
  window.addEventListener('keydown', e => {
    if (document.activeElement?.matches?.('input, textarea, select')) return;
    const k = KEY_MAP[e.code]; if (k && timer) { e.preventDefault(); held.set(e.code, k); syncKeys(); }
  });
  window.addEventListener('keyup', e => { if (held.delete(e.code)) syncKeys(); });
  window.addEventListener('blur', () => { held.clear(); syncKeys(); pointerDown = false; });
  document.querySelectorAll('.pad-btn').forEach(b => {
    const id = 'pad:' + b.dataset.key;
    b.addEventListener('pointerdown', e => { e.preventDefault(); getAudio(); held.set(id, b.dataset.key); syncKeys(); });
    const up = () => { if (held.delete(id)) syncKeys(); };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('pointerleave', up);
  });
  function toWorld(ev) {
    return lastFrame && worldPoint(ev, canvas.getBoundingClientRect(), canvas, SCREEN, lastFrame.camera);
  }
  function hitHudBtn(ev) {
    const hud = (lastFrame && lastFrame.hud) || [];
    const s = screenPoint(ev, canvas.getBoundingClientRect(), canvas, SCREEN);
    if (!s?.inside) return null;
    for (let i = hud.length - 1; i >= 0; i--) {
      const h = hud[i];
      if (h.kind === 'button' && s.x >= h.x && s.x <= h.x + (h.w || 120) && s.y >= h.y && s.y <= h.y + (h.h || 34)) return h.id;
    }
    return null;
  }
  canvas.addEventListener('pointermove', e => {
    pointerClient = e;
    canvas.style.cursor = timer && hitHudBtn(e) ? 'pointer' : '';
  });
  canvas.addEventListener('pointerdown', e => {
    if (!lastFrame || !timer || !e.isPrimary || e.button !== 0) return;
    getAudio(); pointerClient = e; pointerDown = false;
    const hudId = hitHudBtn(e);
    if (hudId) { queuedClick = 'h=' + String(hudId).replace(/ /g, '%20'); return; }
    const p = toWorld(e);
    if (!p?.inside) return;
    pointerDown = true;
    if (!lastFrame.objects) return;
    for (let i = lastFrame.objects.length - 1; i >= 0; i--) {
      const o = lastFrame.objects[i]; if (o.visible === false) continue;
      const sizedPlat = o.solid && o.w && o.h && (o.w !== 32 || o.h !== 32);
      const hw = o.shape === 'rect' || sizedPlat ? o.w / 2 : 20 * (o.scale || 1);
      const hh = o.shape === 'rect' || sizedPlat ? o.h / 2 : 20 * (o.scale || 1);
      if (Math.abs(p.x - o.x) <= hw && Math.abs(p.y - o.y) <= hh) { if (o.click && !o.blink) queuedClick = o.id; break; }
    }
  });
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, e => { if (e.isPrimary) pointerDown = false; });
  }
  function appendOut(res) {
    playTones(res);
    const lines = [...(res.output || []), ...(res.error_output || [])];
    if (lines.length) { outEl.hidden = false; outEl.textContent = (outEl.textContent ? outEl.textContent + '\\n' : '') + lines.join('\\n'); }
  }
  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
    held.clear(); syncKeys(); btnStop.disabled = true;
    lastFrame = pointerClient = lastPoint = queuedClick = queuedAnswer = null;
    pointerDown = false;
    clearAsk();
    canvas.style.cursor = '';
    silence(); showScope(false);
    if (vm && DATA.usesGame) try { callVm('stop', ''); } catch {}
  }
  async function start() {
    stop();
    outEl.textContent = ''; outEl.classList.remove('is-error'); outEl.hidden = true;
    await Promise.all([bootVm(), imgReady, warmSounds()]);
    const op = DATA.usesGame ? 'start' : 'run';
    const res = callVm(op, DATA.code);
    appendOut(res);
    if (!res.ok) { outEl.hidden = false; outEl.classList.add('is-error'); outEl.textContent = res.error || 'Error'; return; }
    if (DATA.usesGame) {
      stageWrap.hidden = padWrap.hidden = false;
      present(res);
      if (res.has_loop) {
        btnStop.disabled = false; lastTick = performance.now();
        timer = setInterval(() => {
          const now = performance.now(), dt = Math.min(0.1, Math.max(0.016, (now - lastTick) / 1000)); lastTick = now;
          const id = queuedClick; queuedClick = null;
          const ans = queuedAnswer; queuedAnswer = null;
          let pt = '';
          // Reproject on each frame even with a stationary pointer. A press
          // leaving the view must release the previous point in the VM.
          const p = pointerClient && toWorld(pointerClient);
          if (p?.inside) lastPoint = p;
          if (lastPoint) pt = ' p=' + lastPoint.x.toFixed(1) + ',' + lastPoint.y.toFixed(1) + ',' + (p?.inside && pointerDown ? 1 : 0);
          const payload = mask + ' ' + dt.toFixed(4) + (id == null ? '' : ' ' + id) + (ans == null ? '' : ' a=' + encodeURIComponent(ans)) + pt;
          const fr = callVm('step', payload); appendOut(fr);
          if (!fr.ok) { stop(); outEl.hidden = false; outEl.classList.add('is-error'); outEl.textContent = fr.error || 'Error'; return; }
          present(fr);
          if (fr.stopped) { clearInterval(timer); timer = null; held.clear(); syncKeys(); btnStop.disabled = true; clearAsk(); }
        }, 40);
      }
      return;
    }
    stageWrap.hidden = padWrap.hidden = true; outEl.hidden = false;
  }
  btnRun.addEventListener('click', () => { getAudio(); start(); });
  btnStop.addEventListener('click', stop);
  start().catch(e => { outEl.hidden = false; outEl.classList.add('is-error'); outEl.textContent = String(e); });
})();
</script>
</body>
</html>`;
}

export async function exportStandaloneHtml({ title, program, assets, modules = [], lang, t, toast, onError }) {
  if (!program?.code?.trim()) {
    onError(new Error('exportHtmlEmpty'));
    return false;
  }
  try {
    const wasmBase64 = await fetchWasmBase64();
    const images = {};
    for (const item of assets?.records ?? assets?.list ?? []) {
      if (item.id && item.data) images[item.id] = item.data;
    }
    const sounds = {};
    for (const item of assets?.media ?? []) {
      if (WAV_ID.test(item.id) && item.data) sounds[item.id] = item.data;
    }
    const html = buildStandaloneHtml({
      title,
      code: program.code,
      usesGame: program.usesGame,
      wasmBase64,
      images,
      sounds,
      modules: modules.map(bytesToBase64),
      lang,
    });
    const safe = (title || 'taas_game').replace(/[\\/:*?"<>|]/g, '_');
    download(html, safe + '.html', 'text/html');
    toast(t('exportHtmlDone'));
    return true;
  } catch (error) {
    onError(error);
    return false;
  }
}
