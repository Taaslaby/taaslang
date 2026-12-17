import { worldPoint } from '../render/viewport.js';
import { SCREEN } from './frame.js';
import { hudClickTarget, screenPoint } from './hud.js';
import { clickTarget } from './sprites.js';
import { mountStageSize } from './fullscreen.js';
import { previewLevel } from './preview.js';
import { hasAudioLoops, pauseGameSounds, playGameSounds, playTones, resumeGameSounds, stopGameSounds } from './sound.js';
import { drawOverview, StageView } from './stage.js';

// Game-specific preview, scene and labels. No runner, input or timer here.
export function mountStagePanel(t, picture, mediaAudio) {
  const blank = { objects: [] };
  const canvas = document.getElementById('stage-canvas');
  const stage = new StageView(canvas, t('stageIdle'), picture);
  const worldInfo = document.getElementById('world-info');
  const cameraPosition = document.getElementById('camera-position');
  const worldSize = document.getElementById('world-size');
  const worldMap = document.getElementById('world-map');
  const sceneTabs = document.getElementById('stage-scenes');
  const hudStrip = document.getElementById('stage-hud-strip');
  const stageHint = document.querySelector('.stage-controls .hint');
  const askForm = document.getElementById('stage-ask');
  const askPrompt = document.getElementById('stage-ask-prompt');
  const askInput = document.getElementById('stage-ask-input');
  const btnRun = document.getElementById('btn-run');
  const btnStop = document.getElementById('btn-stop');
  let onAnswer = null;
  let lastAsk = '';
  let answeredAsk = false;

  function clearAsk() {
    lastAsk = '';
    answeredAsk = false;
    if (!askForm) return;
    askForm.hidden = true;
    if (askInput) askInput.value = '';
  }

  function syncAsk(prompt) {
    if (!askForm || !askPrompt || !askInput) return;
    if (!prompt) {
      clearAsk();
      return;
    }
    if (prompt === lastAsk && answeredAsk) return;
    const opening = askForm.hidden || prompt !== lastAsk;
    lastAsk = prompt;
    answeredAsk = false;
    askPrompt.textContent = prompt;
    askForm.hidden = false;
    if (opening) {
      askInput.value = '';
      askInput.placeholder = t('askPlaceholder');
      askInput.focus();
    }
  }

  askForm?.addEventListener('submit', event => {
    event.preventDefault();
    if (askForm.hidden) return;
    const value = askInput?.value ?? '';
    answeredAsk = true;
    askForm.hidden = true;
    if (askInput) askInput.value = '';
    onAnswer?.(value);
    canvas.focus();
  });

  const stageSize = mountStageSize({
    card: document.querySelector('.stage-card'), button: document.getElementById('btn-expand'),
    run: btnRun, stop: btnStop, t,
  });

  function updateSceneLabels() {
    const { world, camera, objects } = stage.state;
    const showMap = world.width !== camera.width || world.height !== camera.height || worldInfo?.dataset.forceOpen === '1';
    if (worldInfo.hidden === showMap) worldInfo.hidden = !showMap;
    if (showMap) {
      const origin = Math.round(camera.x) + ', ' + Math.round(camera.y);
      if (cameraPosition.textContent !== origin) cameraPosition.textContent = origin;
      const dims = world.width + '×' + world.height;
      if (worldSize && worldSize.textContent !== dims) worldSize.textContent = dims;
      drawOverview(worldMap, stage.state);
    }
    const label = t(objects.some(o => o.gravity > 0) ? 'jumpHint' : 'stageHint');
    if (stageHint.textContent !== label) stageHint.textContent = label;
    if (sceneTabs && stage.state.scene) {
      if (hudStrip) hudStrip.hidden = false;
      sceneTabs.hidden = false;
      for (const btn of sceneTabs.querySelectorAll('[data-scene-name]')) {
        btn.setAttribute('aria-selected', String(btn.dataset.sceneName === stage.state.scene));
      }
    }
  }

  function panToMapEvent(event) {
    if (!btnStop.disabled) return;
    const rect = worldMap.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const { world, camera } = stage.state;
    const wx = ((event.clientX - rect.left) / rect.width) * world.width;
    const wy = ((event.clientY - rect.top) / rect.height) * world.height;
    if (stage.pan(wx - camera.width / 2, wy - camera.height / 2)) updateSceneLabels();
  }
  let panning = false;
  worldMap?.addEventListener('pointerdown', event => {
    if (event.button !== 0 || !btnStop.disabled) return;
    panning = true;
    worldMap.setPointerCapture?.(event.pointerId);
    panToMapEvent(event);
  });
  worldMap?.addEventListener('pointermove', event => {
    if (panning) panToMapEvent(event);
  });
  for (const type of ['pointerup', 'pointercancel']) {
    worldMap?.addEventListener(type, event => {
      if (!panning) return;
      panning = false;
      if (worldMap.hasPointerCapture?.(event.pointerId)) worldMap.releasePointerCapture(event.pointerId);
    });
  }

  return {
    close: stageSize.close,
    // The presented render model (world, camera, objects). Read-only.
    state: () => stage.state,
    panned: () => !!stage.panned,
    grid: step => stage.setGrid(step),
    tileOverlay: overlay => stage.setTileOverlay(overlay),
    previewTiles(tiles) { stage.previewTiles(tiles); updateSceneLabels(); },
    syncOverview: updateSceneLabels,
    pan(x, y) {
      if (stage.pan(x, y)) updateSceneLabels();
    },
    focus() { canvas.focus(); },
    edit: (item, colours) => stage.edit(item, colours),
    pick(event) {
      const frame = stage.state;
      const rect = canvas.getBoundingClientRect();
      const hudHit = hudClickTarget(frame, screenPoint(event, rect, canvas, SCREEN));
      if (hudHit) return hudHit;
      const point = worldPoint(event, rect, canvas, SCREEN, frame.camera);
      return clickTarget(frame, point, picture);
    },
    locate(event) {
      const { camera } = stage.state;
      const point = worldPoint(event, canvas.getBoundingClientRect(), canvas, SCREEN, camera);
      if (!point) return null;
      const clamp = (n, low, size) => Math.max(low, Math.min(low + size, n));
      return { x: clamp(point.x, camera.x, camera.width), y: clamp(point.y, camera.y, camera.height) };
    },
    setAnswerHandler(fn) { onAnswer = fn; },
    clearAsk,
    preview(state, initial) {
      clearAsk();
      // Unknown/dynamic layouts must not borrow the old frame fallback.
      const level = initial ?? (state && previewLevel(state));
      stage.reset(level ? t('stageIdle') : '', level ?? blank);
      updateSceneLabels();
    },
    silence() { clearAsk(); stopGameSounds(); },
    pauseSounds: pauseGameSounds, resumeSounds: resumeGameSounds,
    looping: hasAudioLoops,
    tones: playTones,
    frame(data, silent = false) {
      stage.update(data);
      syncAsk(stage.state.ask);
      if (!silent && data?.sounds?.length) {
        playGameSounds(data.sounds.filter(id => !id.startsWith('wav_')));
        for (const id of data.sounds) if (id.startsWith('wav_')) mediaAudio?.play(id);
      }
      // In-flight frames can change the score even when effects are muted.
      playTones(data, silent);
      updateSceneLabels();
    },
    translate(playing) {
      stageSize.label();
      if (!playing) stage.reset(stage.preview === blank ? '' : t('stageIdle'));
      updateSceneLabels();
    },
  };
}
