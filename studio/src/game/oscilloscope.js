// Real-time Web Audio oscilloscope & FFT spectrum analyser.
// Reads live PCM frames from sound.js's shared master AnalyserNode with
// rising-edge zero-crossing trigger and autocorrelation pitch detection.
import { getAudioAnalyser, getAudioSampleRate, hasActiveAudio, onAudioActivity } from './sound.js';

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

// First-peak autocorrelation pitch estimator (50..2000 Hz) to avoid subharmonic locks.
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

  let dipped = false;
  let peakLag = -1;
  let peakCorr = 0;
  for (let lag = minLag; lag <= maxLag; lag++) {
    let sum = 0;
    for (let i = 0; i < maxLag; i++) sum += samples[i] * samples[i + lag];
    const corr = sum / norm0;
    if (!dipped) {
      if (corr < 0.2) dipped = true;
      continue;
    }
    if (corr > peakCorr) {
      peakCorr = corr;
      peakLag = lag;
    } else if (peakCorr > 0.72 && corr < peakCorr - 0.05) {
      return sampleRate / peakLag;
    }
  }
  if (peakLag <= 0 || peakCorr < 0.55) return 0;
  return sampleRate / peakLag;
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
    if (!frozen && open) wake();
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

  function drawFrame() {
    const w = canvas.width;
    const h = canvas.height;
    const analyser = getAudioAnalyser();
    if (analyser && !frozen) {
      if (timeBuf.length !== analyser.fftSize) timeBuf = new Float32Array(analyser.fftSize);
      if (freqBuf.length !== analyser.frequencyBinCount) freqBuf = new Uint8Array(analyser.frequencyBinCount);
      analyser.getFloatTimeDomainData(timeBuf);
      analyser.getByteFrequencyData(freqBuf);
    }

    drawGrid(w, h);

    // Compute peak amplitude for VU meter and silence detection.
    let currentPeak = 0;
    for (let i = 0; i < timeBuf.length; i++) {
      const a = Math.abs(timeBuf[i]);
      if (a > currentPeak) currentPeak = a;
    }
    if (!frozen) peak = Math.max(currentPeak, peak * 0.86);
    const pct = Math.min(100, Math.round(peak * 140));
    vuFill.style.width = pct + '%';
    vuFill.dataset.hot = pct > 82 ? '1' : '0';

    // Spectrum layer
    if (mode === 'spectrum' || mode === 'both') {
      const bars = 48;
      const maxBin = Math.min(freqBuf.length, 256);
      const barW = w / bars;
      ctx.fillStyle = mode === 'both' ? 'rgba(138, 79, 211, 0.42)' : 'rgba(167, 114, 245, 0.85)';
      for (let i = 0; i < bars; i++) {
        const start = Math.floor((i * maxBin) / bars);
        const end = Math.max(start + 1, Math.floor(((i + 1) * maxBin) / bars));
        let sum = 0;
        for (let b = start; b < end; b++) sum += freqBuf[b];
        const mag = sum / (end - start) / 255;
        const bh = Math.max(0, mag * (h - 6));
        ctx.fillRect(i * barW + 1, h - bh, Math.max(1, barW - 2), bh);
      }
    }

    // Trigger-locked waveform layer
    if (mode === 'wave' || mode === 'both') {
      const windowSize = Math.min(512, timeBuf.length);
      const offset = findTriggerIndex(timeBuf, windowSize);
      ctx.save();
      ctx.strokeStyle = '#5eead4';
      ctx.lineWidth = 2;
      ctx.shadowColor = 'rgba(94, 234, 212, 0.55)';
      ctx.shadowBlur = 5;
      ctx.beginPath();
      for (let i = 0; i < windowSize; i++) {
        const x = (i / (windowSize - 1)) * w;
        const y = h / 2 - Math.max(-1, Math.min(1, timeBuf[offset + i])) * (h * 0.42);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();
    }

    if (!frozen) {
      const hz = currentPeak > 0.015 ? detectPitch(timeBuf, getAudioSampleRate()) : 0;
      if (hz > 0) lastHz = hz;
      else if (currentPeak < 0.008) lastHz = 0;
    }
    if (lastHz > 0) {
      const note = freqToNote(lastHz);
      readout.textContent = `${note ? note + ' · ' : ''}${Math.round(lastHz)} Гц`;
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
      return { open, mode, frozen, peak: Math.round(peak * 1000) / 1000, hz: Math.round(lastHz), framesDrawn };
    },
    dispose() {
      unsub();
      if (rafId) cancelAnimationFrame(rafId);
    },
  };
}
