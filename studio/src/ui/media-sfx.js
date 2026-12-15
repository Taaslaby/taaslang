import { popupSurface } from './popup.js';
import { SFX_PRESETS, synthesizeSamples, encodeWav } from '../project/media-synth.js';
import { inspectWav, toAudioBuffer } from '../project/media-wav.js';

const make = (tag, klass, text) => {
  const el = document.createElement(tag);
  if (klass) el.className = klass;
  if (text) el.textContent = text;
  return el;
};

function drawWave(canvas, samples) {
  const ctx = canvas.getContext('2d');
  const { width: w, height: h } = canvas;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = getComputedStyle(canvas).getPropertyValue('--ui-accent').trim() || '#e6b800';
  ctx.lineWidth = 2;
  ctx.beginPath();
  const mid = h / 2;
  for (let x = 0; x < w; x++) {
    const idx = Math.min(samples.length - 1, Math.floor((x / w) * samples.length));
    const y = mid - (samples[idx] / 32768) * (h * 0.42);
    if (x === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
}

export function createRetroSound({ t, opener, signal, save }) {
  const state = { ...SFX_PRESETS.jump };
  let ctx, source;
  const stopAudio = () => {
    try { source?.stop(); } catch { /* ignore */ }
    source = null;
  };
  return popupSurface({ opener, signal }, (panel, finish) => {
    panel.classList.add('media-sfx-popup');
    panel.setAttribute('aria-labelledby', 'media-sfx-title');
    const heading = make('h2', '', t('mediaCreateSfx'));
    heading.id = 'media-sfx-title';

    const nameLabel = make('label', 'media-name', t('dialog.enterName'));
    const name = make('input', 'ui-field');
    name.type = 'text';
    name.maxLength = 32;
    name.autocomplete = 'off';
    name.value = t('sfxJump');
    nameLabel.append(name);

    const presetRow = make('div', 'media-sfx-presets');
    const presetDefs = [
      ['jump', 'sfxJump'], ['coin', 'sfxCoin'], ['laser', 'sfxLaser'],
      ['hit', 'sfxHit'], ['powerup', 'sfxPowerup'],
    ];

    const waveCanvas = make('canvas', 'media-sfx-wave');
    waveCanvas.width = 320;
    waveCanvas.height = 56;
    waveCanvas.setAttribute('aria-hidden', 'true');

    const controls = make('div', 'media-sfx-grid');
    const waveLabel = make('label', 'media-sfx-field', t('sfxWave'));
    const waveSelect = make('select', 'ui-field');
    for (const [id, key] of [
      ['square', 'sfxSquare'], ['triangle', 'sfxTriangle'],
      ['sawtooth', 'sfxSaw'], ['sine', 'sfxSine'], ['noise', 'sfxNoise'],
    ]) waveSelect.append(new Option(t(key), id));
    waveLabel.append(waveSelect);

    function slider(labelKey, min, max, step, key, suffix) {
      const box = make('label', 'media-sfx-field');
      const head = make('span', 'media-sfx-label');
      const out = make('strong', '', '');
      head.append(document.createTextNode(t(labelKey) + ' '), out);
      const input = make('input');
      input.type = 'range';
      input.min = String(min);
      input.max = String(max);
      input.step = String(step);
      box.append(head, input);
      const sync = () => { input.value = String(state[key]); out.textContent = state[key] + suffix; };
      input.addEventListener('input', () => {
        state[key] = Number(input.value);
        out.textContent = state[key] + suffix;
        renderWave();
      });
      return { box, sync };
    }

    const startS = slider('sfxStartHz', 60, 2000, 10, 'startHz', ' Hz');
    const endS = slider('sfxEndHz', 60, 2000, 10, 'endHz', ' Hz');
    const durS = slider('sfxDuration', 50, 1200, 10, 'ms', ' ' + t('unit.ms'));
    controls.append(waveLabel, startS.box, endS.box, durS.box);

    const error = make('p', 'ui-popup-error');
    error.setAttribute('role', 'alert');

    function renderWave() {
      drawWave(waveCanvas, synthesizeSamples(state));
    }

    function play() {
      stopAudio();
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      ctx ??= new AudioCtx();
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});
      const bytes = encodeWav(synthesizeSamples(state));
      const buffer = toAudioBuffer(ctx, inspectWav(bytes));
      source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      source.start();
    }

    function applyPreset(id, labelKey) {
      Object.assign(state, SFX_PRESETS[id]);
      name.value = t(labelKey);
      waveSelect.value = state.wave;
      startS.sync();
      endS.sync();
      durS.sync();
      renderWave();
      play();
    }

    for (const [id, key] of presetDefs) {
      const btn = make('button', 'ui-btn ui-btn--compact ui-btn--secondary', t(key));
      btn.type = 'button';
      btn.dataset.sfxPreset = id;
      btn.addEventListener('click', () => applyPreset(id, key));
      presetRow.append(btn);
    }

    waveSelect.value = state.wave;
    waveSelect.addEventListener('change', () => { state.wave = waveSelect.value; renderWave(); });
    startS.sync();
    endS.sync();
    durS.sync();
    renderWave();

    const footer = make('div', 'ui-popup-actions');
    const listen = make('button', 'ui-btn ui-btn--compact ui-btn--secondary', '▶ ' + t('action.preview'));
    listen.type = 'button';
    listen.addEventListener('click', play);
    const cancel = make('button', 'ui-btn ui-btn--compact ui-btn--quiet', t('action.cancel'));
    cancel.type = 'button';
    const commit = make('button', 'ui-btn ui-btn--compact ui-btn--primary', t('action.save'));
    commit.type = 'button';

    const done = value => {
      stopAudio();
      ctx?.close?.().catch(() => {});
      finish(value);
    };
    cancel.addEventListener('click', () => done(false));
    commit.addEventListener('click', async () => {
      error.textContent = '';
      const raw = name.value.trim();
      if (!raw) { error.textContent = t('mediaNameInvalid'); name.focus(); return; }
      const bytes = encodeWav(synthesizeSamples(state));
      const fileName = raw.endsWith('.wav') ? raw : raw + '.wav';
      const file = new File([bytes], fileName, { type: 'audio/wav' });
      try {
        await save(file);
        done(true);
      } catch (err) {
        error.textContent = t(err?.message || 'mediaWavInvalid');
      }
    });
    footer.append(listen, cancel, commit);
    panel.append(heading, presetRow, nameLabel, waveCanvas, controls, error, footer);
    return { focus: name, onCancel: () => { stopAudio(); ctx?.close?.().catch(() => {}); } };
  });
}
