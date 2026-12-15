// Real-time Web Audio oscilloscope & FFT spectrum analyser.
// Reads live PCM frames from sound.js's shared master AnalyserNode with
// rising-edge zero-crossing trigger and autocorrelation pitch detection.
import { getAudioAnalyser, getAudioSampleRate, hasActiveAudio, onAudioActivity, onScopeRequest } from './sound.js';

const NOTE_NAMES = ['до', 'до#', 'ре', 'ре#', 'ми', 'фа', 'фа#', 'соль', 'соль#', 'ля', 'ля#', 'си'];

export function freqToNote(hz) {
  if (!Number.isFinite(hz) || hz < 30 || hz > 8000) return '';
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  const step = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  return NOTE_NAMES[step] + (oct === 4 ? '' : String(oct));
}

// Rising-edge zero-crossing trigger so periodic waves stay rock-steady.
export function findTriggerIndex(samples, windowSize) {
  const limit = Math.max(0, samples.length - windowSize);
  for (let i = 1; i < limit; i++) {
    if (samples[i - 1] < 0 && samples[i] >= 0 && samples[i] - samples[i - 1] > 0.002) {
      return i;
    }
  }
  return 0;
}

// First-peak autocorrelation pitch estimator (50..2000 Hz) to avoid subharmonic
// locks; the peak is refined by parabolic interpolation between lags.
export function detectPitch(samples, sampleRate) {
  let rms = 0;
  for (let i = 0; i < samples.length; i++) rms += samples[i] * samples[i];
  rms = Math.sqrt(rms / samples.length);
  if (rms < 0.015) return 0;

  const minLag = Math.max(8, Math.floor(sampleRate / 2000));
  const maxLag = Math.min(Math.floor(samples.length / 2), Math.floor(sampleRate / 50));
  let norm0 = 0;
  for (let i = 0; i < maxLag; i++) norm0 += samples[i] * samples[i];
  if (norm0 < 1e-6) return 0;

  const corrAt = lag => {
    let sum = 0;
    for (let i = 0; i < maxLag; i++) sum += samples[i] * samples[i + lag];
    return sum / norm0;
  };
  const refine = lag => {
    if (lag <= minLag || lag >= maxLag) return sampleRate / lag;
    const a = corrAt(lag - 1), b = corrAt(lag), c = corrAt(lag + 1);
    const curve = a - 2 * b + c;
    const shift = curve < 0 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * curve))) : 0;
    return sampleRate / (lag + shift);
  };

  let dipped = false;
  let peakLag = -1;
  let peakCorr = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    const corr = corrAt(lag);
    if (!dipped) {
      if (corr < 0.2) dipped = true;
      continue;
    }
    if (corr > peakCorr) {
      peakCorr = corr;
      peakLag = lag;
    } else if (peakCorr > 0.72 && corr < peakCorr - 0.05) {
      return refine(peakLag);
    }
  }
  if (peakLag <= 0 || peakCorr < 0.55) return 0;
  return refine(peakLag);
}

// About three periods of the detected note, so low and high notes are equally readable.
export function waveWindow(hz, sampleRate, available) {
  const most = Math.max(64, Math.floor(available * 0.75));
  if (!(hz > 0)) return Math.min(512, most);
  return Math.max(96, Math.min(most, Math.round((sampleRate / hz) * 3)));
}

// Logarithmic FFT bands [start, end) between two frequencies: one octave is
// equally wide everywhere, as the ear hears it.
export function spectrumBands(binCount, sampleRate, bars, low = 40, high = 12000) {
  const hzPerBin = sampleRate / 2 / binCount;
  const top = Math.min(high, sampleRate / 2);
  const bands = [];
  let previous = Math.max(1, Math.floor(low / hzPerBin));
  for (let i = 0; i < bars; i++) {
    const edge = low * Math.pow(top / low, (i + 1) / bars);
    const end = Math.min(binCount, Math.max(previous + 1, Math.round(edge / hzPerBin)));
    bands.push([previous, end]);
    previous = end;
  }
  return bands;
}

// Display gain in steps of two so a quiet signal fills the screen without flicker.
export function displayGain(peak) {
  if (!(peak > 0.01)) return 1;
  let gain = 1;
  while (gain < 8 && peak * gain * 2 <= 0.95) gain *= 2;
  return gain;
}

export function mountOscilloscope({ t }) {
  const panel = document.getElementById('audio-scope');
  const toggle = document.getElementById('btn-scope');
  const canvas = document.getElementById('scope-canvas');
  const readout = document.getElementById('scope-readout');
  const vuFill = document.getElementById('scope-vu-fill');
  const freezeBtn = document.getElementById('scope-freeze');
  const modeBtns = [...panel.querySelectorAll('[data-scope-mode]')];
  const ctx = canvas.getContext('2d');

  let mode = 'both';
  let frozen = false;
  let open = false;
  let userClosed = false;
  let rafId = 0;
  let quietFrames = 0;
  let peak = 0;
  let lastHz = 0;
  let framesDrawn = 0;
  let timeBuf = new Float32Array(2048);
  let freqBuf = new Uint8Array(1024);

  function setOpen(next, manual = false) {
    open = Boolean(next);
    if (manual) userClosed = !open;
    panel.hidden = !open;
    toggle.setAttribute('aria-pressed', String(open));
    if (open) {
      drawFrame();
      wake();
    } else if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function setMode(next) {
    mode = next;
    for (const btn of modeBtns) {
      const active = btn.dataset.scopeMode === mode;
      btn.setAttribute('aria-pressed', String(active));
      btn.classList.toggle('is-active', active);
    }
    if (open) drawFrame();
  }

  function setFrozen(next) {
    frozen = Boolean(next);
    freezeBtn.setAttribute('aria-pressed', String(frozen));
    freezeBtn.classList.toggle('is-active', frozen);
    freezeBtn.textContent = frozen ? '\u25b6' : '\u23f8';
    if (!frozen && open) wake();
  }

  const BARS = 56;
  const caps = new Float32Array(BARS);
  let bands = [];
  let bandsKey = '';
  let width = canvas.width;
  let height = canvas.height;
  let gain = 1;

  // Backing store follows the CSS box and device pixel ratio: sharp on any screen.
  function fit() {
    const cssW = canvas.clientWidth, cssH = canvas.clientHeight;
    if (!cssW || !cssH) return;
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const pxW = Math.round(cssW * dpr), pxH = Math.round(cssH * dpr);
    if (canvas.width !== pxW || canvas.height !== pxH) {
      canvas.width = pxW;
      canvas.height = pxH;
    }
    ctx.setTransform(pxW / cssW, 0, 0, pxH / cssH, 0, 0);
    width = cssW;
    height = cssH;
  }

  function drawGrid(w, h) {
    ctx.fillStyle = '#0d1321';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(138, 170, 229, 0.12)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let x = 1; x < 10; x++) {
      const px = Math.round((w * x) / 10) + 0.5;
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
    }
    for (let y = 1; y < 4; y++) {
      const py = Math.round((h * y) / 4) + 0.5;
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
    }
    ctx.stroke();
    ctx.strokeStyle = 'rgba(138, 170, 229, 0.28)';
    ctx.beginPath();
    ctx.moveTo(0, Math.round(h / 2) + 0.5);
    ctx.lineTo(w, Math.round(h / 2) + 0.5);
    ctx.stroke();
  }

  function drawSpectrum(w, h, sampleRate) {
    const key = freqBuf.length + ':' + sampleRate;
    if (key !== bandsKey) {
      bands = spectrumBands(freqBuf.length, sampleRate, BARS);
      bandsKey = key;
    }
    const barW = w / BARS;
    const solo = mode === 'spectrum';
    for (let i = 0; i < BARS; i++) {
      const [start, end] = bands[i];
      let top = 0;
      for (let bin = start; bin < end; bin++) if (freqBuf[bin] > top) top = freqBuf[bin];
      const mag = top / 255;
      if (!frozen) caps[i] = Math.max(mag, caps[i] - 0.012);
      const bh = mag * (h - 12);
      ctx.fillStyle = solo ? 'rgba(167, 114, 245, 0.85)' : 'rgba(138, 79, 211, 0.42)';
      ctx.fillRect(i * barW + 1, h - bh, Math.max(1, barW - 2), bh);
      if (caps[i] > 0.02) {
        ctx.fillStyle = solo ? '#e9d5ff' : 'rgba(233, 213, 255, 0.55)';
        ctx.fillRect(i * barW + 1, h - caps[i] * (h - 12) - 2, Math.max(1, barW - 2), 2);
      }
    }
    // Frequency marks on the logarithmic axis.
    const top = Math.min(12000, sampleRate / 2);
    ctx.fillStyle = 'rgba(203, 213, 225, 0.7)';
    ctx.font = '9px ui-monospace, monospace';
    ctx.textBaseline = 'top';
    for (const [hz, label] of [[100, '100'], [1000, '1k'], [10000, '10k']]) {
      if (hz >= top) continue;
      const x = (Math.log(hz / 40) / Math.log(top / 40)) * w;
      ctx.fillRect(Math.round(x), 0, 1, 4);
      const fits = x + 3 + ctx.measureText(label).width < w;
      ctx.textAlign = fits ? 'left' : 'right';
      ctx.fillText(label, Math.round(x) + (fits ? 3 : -3), 1);
      ctx.textAlign = 'left';
    }
  }

  function drawWave(w, h, sampleRate) {
    const windowSize = Math.min(waveWindow(lastHz, sampleRate, timeBuf.length), timeBuf.length);
    const offset = findTriggerIndex(timeBuf, windowSize);
    ctx.save();
    ctx.strokeStyle = '#5eead4';
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.shadowColor = 'rgba(94, 234, 212, 0.55)';
    ctx.shadowBlur = 5;
    ctx.beginPath();
    for (let i = 0; i < windowSize; i++) {
      const x = (i / (windowSize - 1)) * w;
      const y = h / 2 - Math.max(-1, Math.min(1, timeBuf[offset + i] * gain)) * (h * 0.44);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.restore();
    if (gain > 1) {
      ctx.fillStyle = 'rgba(94, 234, 212, 0.8)';
      ctx.font = '9px ui-monospace, monospace';
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'right';
      ctx.fillText('\u00d7' + gain, w - 4, h - 2);
      ctx.textAlign = 'left';
    }
  }

  function drawFrame() {
    fit();
    const w = width;
    const h = height;
    const analyser = getAudioAnalyser();
    const sampleRate = getAudioSampleRate();
    if (analyser && !frozen) {
      if (timeBuf.length !== analyser.fftSize) timeBuf = new Float32Array(analyser.fftSize);
      if (freqBuf.length !== analyser.frequencyBinCount) freqBuf = new Uint8Array(analyser.frequencyBinCount);
      analyser.getFloatTimeDomainData(timeBuf);
      analyser.getByteFrequencyData(freqBuf);
    }

    // Peak amplitude for the VU meter, display gain and silence detection.
    let currentPeak = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      const a = Math.abs(timeBuf[i]);
      if (a > currentPeak) currentPeak = a;
    }
    if (!frozen) {
      peak = Math.max(currentPeak, peak * 0.86);
      gain = displayGain(peak);
      const hz = currentPeak > 0.015 ? detectPitch(timeBuf, sampleRate) : 0;
      if (hz > 0) lastHz = hz;
      else if (currentPeak < 0.008) lastHz = 0;
    }
    const pct = Math.min(100, Math.round(peak * 140));
    vuFill.style.width = pct + '%';
    vuFill.dataset.hot = pct > 82 ? '1' : '0';

    drawGrid(w, h);
    if (mode === 'spectrum' || mode === 'both') drawSpectrum(w, h, sampleRate);
    if (mode === 'wave' || mode === 'both') drawWave(w, h, sampleRate);

    if (lastHz > 0) {
      const note = freqToNote(lastHz);
      readout.textContent = `${note ? note + ' \u00b7 ' : ''}${Math.round(lastHz)} \u0413\u0446`;
    } else {
      readout.textContent = t('scopeSilent');
    }
    framesDrawn++;
    return currentPeak;
  }

  function loop() {
    rafId = 0;
    if (!open || frozen) return;
    const level = drawFrame();
    if (hasActiveAudio() || level > 0.004) {
      quietFrames = 0;
      rafId = requestAnimationFrame(loop);
    } else if (++quietFrames < 45) {
      rafId = requestAnimationFrame(loop);
    } else {
      // Going idle: do not leave peak marks of the last sound on screen.
      caps.fill(0);
      drawFrame();
    }
  }

  function wake() {
    if (!open || frozen || rafId) return;
    quietFrames = 0;
    rafId = requestAnimationFrame(loop);
  }

  toggle.addEventListener('click', () => setOpen(!open, true));
  freezeBtn.addEventListener('click', () => setFrozen(!frozen));
  for (const btn of modeBtns) {
    btn.addEventListener('click', () => setMode(btn.dataset.scopeMode));
  }

  const unsub = onAudioActivity(() => {
    if (open) wake();
  });
  // An explicit request of the running program wins over the remembered manual choice.
  const unrequest = onScopeRequest(show => setOpen(show, false));
  const resize = typeof ResizeObserver === 'function'
    ? new ResizeObserver(() => { if (open) drawFrame(); })
    : null;
  resize?.observe(canvas);

  setMode('both');
  drawFrame();

  return {
    open(auto = false) {
      if (auto && userClosed) return;
      setOpen(true, !auto);
    },
    close() { setOpen(false, false); },
    translate() {
      if (lastHz <= 0) readout.textContent = t('scopeSilent');
    },
    state() {
      return {
        open, mode, frozen, gain, peak: Math.round(peak * 1000) / 1000, hz: Math.round(lastHz), framesDrawn,
      };
    },
    dispose() {
      unsub();
      unrequest();
      resize?.disconnect();
      if (rafId) cancelAnimationFrame(rafId);
    },
  };
}
