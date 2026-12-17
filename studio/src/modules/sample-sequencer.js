// Interactive multi-track step sequencer for project WAV samples.
// Supports live loop preview with playhead + groove swing, real-time
// drag-painting, Shift/right-click accents, per-track volume & semitone pitch,
// 8/16/32 steps, and direct multi-WAV import.
import { previewSample, stopGameSounds } from '../game/sound.js';
import { WAV_ID } from '../project/media-registry.js';
import { popupSurface } from '../ui/popup.js';
import {
  DEFAULT_SAMPLE_STEPS,
  MAX_SAMPLE_SWING,
  MAX_SAMPLE_TRACKS,
  parseSamplePattern,
  resizeSampleTracks,
  serializeSamplePattern,
} from './sample-pattern.js';

const STEP_PRESETS = [8, 16, 32];
const TRACK_COLOURS = ['#d4523b', '#d98218', '#0f8a7c', '#2b6cb0', '#8a4fd3', '#2e8b57', '#c53b78', '#9f6b1c'];
const pitchRate = semi => Math.pow(2, (Number(semi) || 0) / 12);

const make = (tag, klass = '', text) => {
  const el = document.createElement(tag);
  if (klass) el.className = klass;
  if (text !== undefined) el.textContent = text;
  return el;
};

function projectWavs(assets) {
  return (assets?.media ?? []).filter(record => WAV_ID.test(record.id));
}

export function openSampleSequencer({ original = '', assets, onImported, initialBpm = 120, t, opener, signal }) {
  return popupSurface({ opener, signal }, (panel, finish) => {
    panel.classList.add('sample-seq-popup');
    panel.setAttribute('aria-labelledby', 'sample-seq-title');

    const initial = parseSamplePattern(original) ?? { steps: DEFAULT_SAMPLE_STEPS, swing: 0, tracks: [] };
    let steps = STEP_PRESETS.includes(initial.steps) ? initial.steps : initial.steps || DEFAULT_SAMPLE_STEPS;
    let swing = initial.swing ?? 0;
    let tracks = initial.tracks.map(track => ({
      id: track.id,
      gain: track.gain ?? 100,
      pitch: track.pitch ?? 0,
      steps: [...track.steps],
    }));
    if (!tracks.length && !original.trim()) {
      const existing = projectWavs(assets).slice(0, 8);
      tracks = existing.map(record => ({ id: record.id, gain: 100, pitch: 0, steps: Array(steps).fill('.') }));
    }
    const muted = new Set();
    let selectedMix = null;
    let bpm = Math.max(40, Math.min(240, Math.round(Number(initialBpm) || 120)));
    let playing = false;
    let playStep = -1;
    let timer = 0;
    let nextAt = 0;
    let paintMode = null;

    const header = make('div', 'sample-seq-head');
    const titleWrap = make('div', 'sample-seq-titles');
    const heading = make('h2', '', t('sampleSeqTitle'));
    heading.id = 'sample-seq-title';
    const summary = make('span', 'sample-seq-summary');
    summary.setAttribute('role', 'status');
    titleWrap.append(heading, summary);

    const closeBtn = make('button', 'ui-btn ui-btn--icon ui-popup-close', '×');
    closeBtn.type = 'button';
    closeBtn.dataset.popupAction = 'close';
    closeBtn.setAttribute('aria-label', t('action.close'));
    closeBtn.addEventListener('click', () => done(false));
    header.append(titleWrap, closeBtn);

    // Transport & controls bar
    const bar = make('div', 'sample-seq-bar');
    const playBtn = make('button', 'ui-btn ui-btn--compact ui-btn--secondary sample-seq-play', '▶ ' + t('media.play'));
    playBtn.type = 'button';
    playBtn.id = 'sample-seq-play';
    playBtn.addEventListener('click', () => (playing ? stopPreview() : startPreview()));

    const bpmWrap = make('label', 'sample-seq-bpm');
    const bpmText = make('span', 'sample-seq-bpm-val', bpm + ' BPM');
    const bpmRange = make('input');
    bpmRange.type = 'range';
    bpmRange.min = '40';
    bpmRange.max = '240';
    bpmRange.step = '1';
    bpmRange.value = String(bpm);
    bpmRange.setAttribute('aria-label', 'BPM');
    bpmRange.addEventListener('input', () => {
      bpm = Number(bpmRange.value);
      bpmText.textContent = bpm + ' BPM';
    });
    bpmWrap.append(bpmRange, bpmText);

    const swingWrap = make('label', 'sample-seq-swing');
    const swingLabel = make('span', 'sample-seq-swing-lbl', t('sampleSeqSwing'));
    const swingText = make('span', 'sample-seq-swing-val', swing + '%');
    const swingRange = make('input');
    swingRange.type = 'range';
    swingRange.id = 'sample-seq-swing';
    swingRange.min = '0';
    swingRange.max = String(MAX_SAMPLE_SWING);
    swingRange.step = '1';
    swingRange.value = String(swing);
    swingRange.setAttribute('aria-label', t('sampleSeqSwing'));
    swingRange.addEventListener('input', () => {
      swing = Number(swingRange.value);
      swingText.textContent = swing + '%';
    });
    swingWrap.append(swingLabel, swingRange, swingText);

    const lenWrap = make('div', 'sample-seq-lengths');
    lenWrap.setAttribute('role', 'group');
    lenWrap.setAttribute('aria-label', t('sampleSeqSteps'));
    const lenButtons = STEP_PRESETS.map(count => {
      const btn = make('button', 'ui-btn ui-btn--compact ui-btn--quiet', String(count));
      btn.type = 'button';
      btn.dataset.steps = String(count);
      btn.addEventListener('click', () => {
        if (steps === count) return;
        steps = count;
        tracks = resizeSampleTracks(tracks, steps);
        if (playStep >= steps) playStep = 0;
        render();
      });
      lenWrap.append(btn);
      return btn;
    });

    const fileInput = make('input');
    fileInput.type = 'file';
    fileInput.accept = 'audio/wav,audio/x-wav,.wav';
    fileInput.multiple = true;
    fileInput.hidden = true;
    fileInput.id = 'sample-seq-file';

    const uploadBtn = make('button', 'ui-btn ui-btn--compact ui-btn--secondary', '+ WAV…');
    uploadBtn.type = 'button';
    uploadBtn.id = 'sample-seq-upload';
    uploadBtn.addEventListener('click', () => fileInput.click());

    const addSelect = make('select', 'ui-field sample-seq-add');
    addSelect.id = 'sample-seq-add-track';
    addSelect.setAttribute('aria-label', t('sampleSeqAddTrack'));
    addSelect.addEventListener('change', () => {
      const value = addSelect.value;
      addSelect.value = '';
      if (!value) return;
      if (value === '__all__') addMissingWavs();
      else addTrack(value);
    });

    bar.append(playBtn, bpmWrap, swingWrap, lenWrap, uploadBtn, addSelect, fileInput);

    const mixerBar = make('div', 'sample-seq-mixer');
    mixerBar.hidden = true;

    const body = make('div', 'sample-seq-body');
    const errorEl = make('p', 'ui-popup-error sample-seq-error');
    errorEl.setAttribute('role', 'alert');

    const footer = make('div', 'sample-seq-foot');
    const hint = make('span', 'sample-seq-hint', t('sampleSeqHint'));
    const actions = make('div', 'ui-popup-actions');
    const clearBtn = make('button', 'ui-btn ui-btn--compact ui-btn--quiet', t('action.clear'));
    clearBtn.type = 'button';
    clearBtn.id = 'sample-seq-clear';
    clearBtn.addEventListener('click', () => {
      tracks = tracks.map(tr => ({ ...tr, steps: Array(steps).fill('.') }));
      render();
    });
    const cancelBtn = make('button', 'ui-btn ui-btn--secondary', t('action.cancel'));
    cancelBtn.type = 'button';
    cancelBtn.dataset.popupAction = 'cancel';
    cancelBtn.addEventListener('click', () => done(false));
    const applyBtn = make('button', 'ui-btn ui-btn--primary', t('pixelApply'));
    applyBtn.type = 'button';
    applyBtn.id = 'sample-seq-apply';
    applyBtn.addEventListener('click', () => done(serializeSamplePattern(tracks, steps, swing)));
    actions.append(clearBtn, cancelBtn, applyBtn);
    footer.append(hint, actions);

    panel.append(header, bar, mixerBar, body, errorEl, footer);

    const stopPaint = () => { paintMode = null; };
    window.addEventListener('pointerup', stopPaint);
    window.addEventListener('pointercancel', stopPaint);

    function cleanup() {
      stopPreview(false);
      window.removeEventListener('pointerup', stopPaint);
      window.removeEventListener('pointercancel', stopPaint);
    }

    function done(result) {
      cleanup();
      finish(result);
    }

    signal?.addEventListener('abort', cleanup, { once: true });

    function wavName(id) {
      return assets?.findMedia(id)?.record.name ?? id;
    }

    function fireTrack(track, accent = false) {
      const gain = (track.gain ?? 100) / 100;
      if (gain <= 0) return;
      previewSample(track.id, {
        volume: (accent ? 1.0 : 0.78) * gain,
        rate: pitchRate(track.pitch),
      });
    }

    function addTrack(id) {
      if (!WAV_ID.test(id) || tracks.some(tr => tr.id === id) || tracks.length >= MAX_SAMPLE_TRACKS) return;
      const track = { id, gain: 100, pitch: 0, steps: Array(steps).fill('.') };
      tracks = [...tracks, track];
      fireTrack(track, true);
      render();
    }

    function addMissingWavs() {
      let added = false;
      for (const rec of projectWavs(assets)) {
        if (tracks.length >= MAX_SAMPLE_TRACKS) break;
        if (tracks.some(tr => tr.id === rec.id)) continue;
        tracks = [...tracks, { id: rec.id, gain: 100, pitch: 0, steps: Array(steps).fill('.') }];
        added = true;
      }
      if (added) render();
    }

    fileInput.addEventListener('change', async () => {
      const files = [...fileInput.files];
      fileInput.value = '';
      if (!files.length || !assets) return;
      errorEl.textContent = '';
      let importedAny = false;
      for (const file of files) {
        try {
          const rec = await assets.importSound(file, signal);
          importedAny = true;
          if (!tracks.some(tr => tr.id === rec.id) && tracks.length < MAX_SAMPLE_TRACKS) {
            tracks = [...tracks, { id: rec.id, gain: 100, pitch: 0, steps: Array(steps).fill('.') }];
          }
        } catch (err) {
          errorEl.textContent = t(err?.message || 'mediaWavInvalid');
        }
      }
      if (importedAny) {
        onImported?.();
        render();
      }
    });

    function paintPlayhead(step) {
      for (const el of body.querySelectorAll('.is-playhead')) el.classList.remove('is-playhead');
      if (step < 0) return;
      for (const el of body.querySelectorAll('[data-col="' + step + '"]')) el.classList.add('is-playhead');
    }

    function fireStep(step) {
      playStep = step;
      paintPlayhead(step);
      for (const track of tracks) {
        if (muted.has(track.id)) continue;
        const mark = track.steps[step];
        if (mark === 'x' || mark === 'X') fireTrack(track, mark === 'X');
      }
    }

    function tick() {
      if (!playing) return;
      const now = performance.now();
      const baseMs = 15000 / bpm;
      if (now >= nextAt) {
        const nextStep = (playStep + 1) % steps;
        fireStep(nextStep);
        const factor = nextStep % 2 === 0 ? 1 + (swing / 100) * 0.5 : 1 - (swing / 100) * 0.5;
        nextAt = Math.max(now + 10, nextAt + baseMs * factor);
      }
      timer = requestAnimationFrame(tick);
    }

    function startPreview() {
      if (!tracks.length) return;
      playing = true;
      playStep = -1;
      nextAt = performance.now();
      playBtn.textContent = '■ ' + t('game.stop');
      playBtn.classList.remove('ui-btn--secondary');
      playBtn.classList.add('ui-btn--primary');
      tick();
    }

    function stopPreview(silence = true) {
      playing = false;
      if (timer) cancelAnimationFrame(timer);
      timer = 0;
      playStep = -1;
      paintPlayhead(-1);
      if (silence) stopGameSounds();
      playBtn.textContent = '▶ ' + t('media.play');
      playBtn.classList.remove('ui-btn--primary');
      playBtn.classList.add('ui-btn--secondary');
    }

    function updateCellDom(cell, value) {
      cell.classList.toggle('is-on', value === 'x' || value === 'X');
      cell.classList.toggle('is-accent', value === 'X');
      cell.setAttribute('aria-pressed', String(value !== '.'));
    }

    function applyCell(trackIndex, stepIndex, value, cell) {
      const track = tracks[trackIndex];
      if (!track || track.steps[stepIndex] === value) return;
      track.steps[stepIndex] = value;
      updateCellDom(cell, value);
      if (value === 'x' || value === 'X') fireTrack(track, value === 'X');
    }

    function renderMixer() {
      const track = tracks.find(tr => tr.id === selectedMix);
      if (!track) {
        selectedMix = null;
        mixerBar.hidden = true;
        mixerBar.replaceChildren();
        return;
      }
      mixerBar.hidden = false;
      const idx = tracks.indexOf(track);
      mixerBar.style.setProperty('--track-accent', TRACK_COLOURS[idx % TRACK_COLOURS.length]);
      const name = make('strong', 'sample-seq-mixer-name', wavName(track.id));

      const volWrap = make('label', 'sample-seq-mixer-ctl');
      const volVal = make('span', 'sample-seq-mixer-val', track.gain + '%');
      const volInput = make('input');
      volInput.type = 'range';
      volInput.id = 'sample-seq-track-gain';
      volInput.min = '0';
      volInput.max = '100';
      volInput.step = '1';
      volInput.value = String(track.gain);
      volInput.addEventListener('input', () => {
        track.gain = Number(volInput.value);
        volVal.textContent = track.gain + '%';
        updateMixPill(track);
      });
      volInput.addEventListener('change', () => fireTrack(track, true));
      volWrap.append(make('span', '', t('sampleSeqGain')), volInput, volVal);

      const pitchWrap = make('label', 'sample-seq-mixer-ctl');
      const fmtPitch = p => (p > 0 ? '+' + p : String(p)) + ' st';
      const pitchVal = make('span', 'sample-seq-mixer-val', fmtPitch(track.pitch));
      const pitchInput = make('input');
      pitchInput.type = 'range';
      pitchInput.id = 'sample-seq-track-pitch';
      pitchInput.min = '-12';
      pitchInput.max = '12';
      pitchInput.step = '1';
      pitchInput.value = String(track.pitch);
      pitchInput.addEventListener('input', () => {
        track.pitch = Number(pitchInput.value);
        pitchVal.textContent = fmtPitch(track.pitch);
        updateMixPill(track);
      });
      pitchInput.addEventListener('change', () => fireTrack(track, true));
      pitchWrap.append(make('span', '', t('sampleSeqPitch')), pitchInput, pitchVal);

      const resetBtn = make('button', 'ui-btn ui-btn--compact ui-btn--quiet', '0');
      resetBtn.type = 'button';
      resetBtn.title = t('sampleSeqResetTrack');
      resetBtn.addEventListener('click', () => {
        track.gain = 100;
        track.pitch = 0;
        fireTrack(track, true);
        render();
      });

      const doneBtn = make('button', 'ui-btn ui-btn--compact ui-btn--quiet', '×');
      doneBtn.type = 'button';
      doneBtn.setAttribute('aria-label', t('action.close'));
      doneBtn.addEventListener('click', () => { selectedMix = null; render(); });

      mixerBar.replaceChildren(name, volWrap, pitchWrap, resetBtn, doneBtn);
    }

    function mixPillLabel(track) {
      if (track.pitch !== 0) return (track.pitch > 0 ? '+' : '') + track.pitch;
      if (track.gain !== 100) return track.gain + '%';
      return '±0';
    }

    function updateMixPill(track) {
      const btn = body.querySelector('[data-mix="' + track.id + '"]');
      if (!btn) return;
      btn.textContent = mixPillLabel(track);
      btn.classList.toggle('is-tuned', track.gain !== 100 || track.pitch !== 0);
    }

    function refreshControls() {
      const wavs = projectWavs(assets);
      const available = wavs.filter(rec => !tracks.some(tr => tr.id === rec.id));
      summary.textContent = tracks.length
        ? tracks.length + ' · ' + steps + ' ' + t('sampleSeqStepsShort')
        : t('sampleSeqEmptyPill');
      playBtn.disabled = !tracks.length;
      clearBtn.disabled = !tracks.length;
      for (const btn of lenButtons) {
        const active = Number(btn.dataset.steps) === steps;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-pressed', String(active));
      }
      addSelect.replaceChildren();
      addSelect.append(new Option('+ ' + t('sampleSeqAddTrack'), ''));
      if (available.length > 1 && tracks.length < MAX_SAMPLE_TRACKS) {
        addSelect.append(new Option('+ ' + t('sampleSeqAddAll') + ' (' + available.length + ')', '__all__'));
      }
      for (const rec of available) addSelect.append(new Option(rec.name, rec.id));
      addSelect.hidden = !available.length || tracks.length >= MAX_SAMPLE_TRACKS;
    }

    function render() {
      refreshControls();
      renderMixer();
      body.replaceChildren();
      if (!tracks.length) {
        const empty = make('div', 'sample-seq-empty');
        const wavs = projectWavs(assets);
        empty.append(make('p', '', t(wavs.length ? 'sampleSeqEmptyHasWavs' : 'sampleSeqEmptyNoWavs')));
        const cta = make('div', 'sample-seq-empty-actions');
        if (wavs.length) {
          const useAll = make('button', 'ui-btn ui-btn--primary', '+ ' + t('sampleSeqAddAll') + ' (' + wavs.length + ')');
          useAll.type = 'button';
          useAll.addEventListener('click', addMissingWavs);
          cta.append(useAll);
        }
        const pick = make('button', 'ui-btn ' + (wavs.length ? 'ui-btn--secondary' : 'ui-btn--primary'), t('mediaImportWav'));
        pick.type = 'button';
        pick.addEventListener('click', () => fileInput.click());
        cta.append(pick);
        empty.append(cta);
        body.append(empty);
        return;
      }

      const grid = make('div', 'sample-seq-grid');
      grid.style.gridTemplateColumns = 'minmax(170px, 212px) repeat(' + steps + ', minmax(24px, 1fr))';

      // Ruler row
      grid.append(make('span', 'sample-seq-corner', t('media.sound')));
      for (let col = 0; col < steps; col++) {
        const isBeat = col % 4 === 0;
        const mark = make('span', 'sample-seq-ruler' + (isBeat ? ' is-beat' : '') + (col === playStep ? ' is-playhead' : ''),
          isBeat ? String(col / 4 + 1) : '·');
        mark.dataset.col = String(col);
        grid.append(mark);
      }

      // Track rows
      tracks.forEach((track, r) => {
        const colour = TRACK_COLOURS[r % TRACK_COLOURS.length];
        const head = make('div', 'sample-seq-track');
        head.style.setProperty('--track-accent', colour);
        const name = wavName(track.id);
        const pad = make('button', 'sample-seq-name', name);
        pad.type = 'button';
        pad.title = t('action.preview') + ': ' + name;
        pad.addEventListener('click', () => {
          fireTrack(track, true);
          pad.classList.add('is-hit');
          setTimeout(() => pad.classList.remove('is-hit'), 140);
        });

        const tuned = track.gain !== 100 || track.pitch !== 0;
        const mix = make('button', 'sample-seq-mini sample-seq-mix' +
          (tuned ? ' is-tuned' : '') + (selectedMix === track.id ? ' is-open' : ''), mixPillLabel(track));
        mix.type = 'button';
        mix.dataset.mix = track.id;
        mix.title = t('sampleSeqTrackMix');
        mix.setAttribute('aria-label', t('sampleSeqTrackMix') + ': ' + name);
        mix.setAttribute('aria-pressed', String(selectedMix === track.id));
        mix.addEventListener('click', () => {
          selectedMix = selectedMix === track.id ? null : track.id;
          render();
        });

        const isMuted = muted.has(track.id);
        const mute = make('button', 'sample-seq-mini' + (isMuted ? ' is-muted' : ''), 'M');
        mute.type = 'button';
        mute.title = t('sampleSeqMute');
        mute.setAttribute('aria-label', t('sampleSeqMute') + ': ' + name);
        mute.setAttribute('aria-pressed', String(isMuted));
        mute.addEventListener('click', () => {
          if (muted.has(track.id)) muted.delete(track.id);
          else muted.add(track.id);
          render();
        });

        const del = make('button', 'sample-seq-mini', '✕');
        del.type = 'button';
        del.title = t('shortDelete');
        del.setAttribute('aria-label', t('shortDelete') + ': ' + name);
        del.addEventListener('click', () => {
          tracks = tracks.filter((_, idx) => idx !== r);
          muted.delete(track.id);
          if (selectedMix === track.id) selectedMix = null;
          if (!tracks.length && playing) stopPreview();
          render();
        });

        head.append(pad, mix, mute, del);
        grid.append(head);

        for (let col = 0; col < steps; col++) {
          const val = track.steps[col] || '.';
          const barAlt = Math.floor(col / 4) % 2 === 1;
          const cell = make('button', 'sample-seq-cell' +
            (barAlt ? ' is-alt' : '') +
            (col % 4 === 0 ? ' is-beat' : '') +
            (val !== '.' ? ' is-on' : '') +
            (val === 'X' ? ' is-accent' : '') +
            (col === playStep ? ' is-playhead' : ''));
          cell.type = 'button';
          cell.style.setProperty('--track-accent', colour);
          cell.dataset.track = track.id;
          cell.dataset.col = String(col);
          cell.setAttribute('aria-label', name + ' · ' + (col + 1));
          cell.setAttribute('aria-pressed', String(val !== '.'));
          cell.addEventListener('pointerdown', e => {
            if (e.button === 2 || e.shiftKey) {
              e.preventDefault();
              const next = track.steps[col] === 'X' ? '.' : 'X';
              applyCell(r, col, next, cell);
              return;
            }
            if (e.button !== 0) return;
            e.preventDefault();
            paintMode = track.steps[col] === '.' ? 'x' : '.';
            applyCell(r, col, paintMode, cell);
          });
          cell.addEventListener('pointerenter', () => {
            if (paintMode !== null) applyCell(r, col, paintMode, cell);
          });
          cell.addEventListener('contextmenu', e => e.preventDefault());
          cell.addEventListener('keydown', e => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              const next = e.shiftKey ? (track.steps[col] === 'X' ? '.' : 'X') : (track.steps[col] === '.' ? 'x' : '.');
              applyCell(r, col, next, cell);
            }
          });
          grid.append(cell);
        }
      });

      body.append(grid);
    }

    render();

    return {
      initial: () => (tracks.length ? playBtn : uploadBtn),
      key(event) {
        if (event.key === ' ' && !['INPUT', 'SELECT', 'TEXTAREA'].includes(event.target?.tagName)) {
          event.preventDefault();
          if (playing) stopPreview();
          else startPreview();
          return true;
        }
        return false;
      },
    };
  });
}
