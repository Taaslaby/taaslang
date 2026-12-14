import { worldPoint } from '../render/viewport.js';
import { SCREEN } from './frame.js';
import { clickTarget } from './sprites.js';
import { mountStory } from '../story/view.js';
import { mountStageSize } from './fullscreen.js';
import { previewLevel } from './preview.js';
import { playGameSounds } from './sound.js';
import { drawOverview, StageView } from './stage.js';

// Game-specific preview, scene and labels. No runner, input or timer here.
export function mountStagePanel(t, picture) {
  const blank = { coins: [], actors: { 0: { hidden: true } } };
  const canvas = document.getElementById('stage-canvas');
  const stage = new StageView(canvas, t('stageIdle'), picture);
  const story = mountStory({ t, viewport: stage.viewport, canvas, picture });
  const scoreBadge = document.getElementById('score-badge');
  const worldInfo = document.getElementById('world-info');
  const heroPosition = document.getElementById('hero-position');
  const cameraPosition = document.getElementById('camera-position');
  const worldMap = document.getElementById('world-map');
  const stageHint = document.querySelector('.stage-controls .hint');
  const btnRun = document.getElementById('btn-run');
  const btnStop = document.getElementById('btn-stop');
  const stageSize = mountStageSize({
    card: document.querySelector('.stage-card'), button: document.getElementById('btn-expand'),
    run: btnRun, stop: btnStop, t,
  });

  function updateSceneLabels() {
    const { coins, score, gravity, world, camera } = stage.state;
    const showMap = world.width !== camera.width || world.height !== camera.height;
    if (worldInfo.hidden === showMap) worldInfo.hidden = !showMap;
    if (showMap) {
      heroPosition.parentElement.hidden = !!stage.state.actors[0]?.hidden;
      const position = ({ x, y }) => Math.round(x) + ', ' + Math.round(y);
      const hero = position(stage.state), origin = position(camera);
      if (heroPosition.textContent !== hero || cameraPosition.textContent !== origin) {
        heroPosition.textContent = hero;
        cameraPosition.textContent = origin;
      }
      drawOverview(worldMap, stage.state);
    }
    const badge = score + ' / ' + coins.length;
    if (scoreBadge.textContent !== badge) scoreBadge.textContent = badge;
    if (scoreBadge.hidden !== (coins.length === 0)) scoreBadge.hidden = coins.length === 0;
    const label = t(gravity > 0 ? 'jumpHint' : 'stageHint');
    if (stageHint.textContent !== label) stageHint.textContent = label;
  }

  return {
    story,
    leaveStory() {
      if (story.hide()) {
        stage.reset(t('stageIdle'));
        updateSceneLabels();
      }
    },
    close: stageSize.close,
    focus() { canvas.focus(); },
    edit: (item, colours) => stage.edit(item, colours),
    pick(event) {
      const frame = stage.state;
      const point = worldPoint(event, canvas.getBoundingClientRect(), canvas, SCREEN, frame.camera);
      return clickTarget(frame, point, picture);
    },
    preview(state, initial) {
      if (story.preview(state)) return;
      // Unknown/dynamic layouts must not borrow the old frame fallback.
      const level = initial ?? (state && previewLevel(state));
      stage.reset(level ? t('stageIdle') : '', level ?? blank);
      updateSceneLabels();
    },
    frame(data) {
      stage.update(data);
      playGameSounds(data?.sounds);
      updateSceneLabels();
    },
    translate(playing) {
      stageSize.label();
      if (story.translate()) return;
      if (!playing && stage.state.score === 0) stage.reset(stage.preview === blank ? '' : t('stageIdle'));
      updateSceneLabels();
    },
  };
}
