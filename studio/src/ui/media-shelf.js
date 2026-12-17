import { VECTOR_ID, WAV_ID } from '../project/media-registry.js';
import { animateMedia, paintMediaPicture } from './media-preview.js';
import { editMediaAnimation } from './media-animation.js';
import { createRetroSound } from './media-sfx.js';

const make = (type, klass, text) => {
  const el = document.createElement(type);
  if (klass) el.className = klass;
  if (text) el.textContent = text;
  return el;
};
const caption = (button, label) => {
  button.title = label;
  button.setAttribute('aria-label', label);
};

export function mountMediaShelf({ t, assets, canEdit, transaction, onUse, onEditVector, audio }) {
  const root = document.getElementById('media-shelf');
  if (!root) return { refresh() {}, cancel() {} };
  const toolbar = make('div', 'media-shelf-toolbar');
  const list = make('ul', 'media-shelf-list');
  list.id = 'asset-media-list';
  const file = make('input');
  file.type = 'file';
  file.accept = 'audio/wav,audio/x-wav,.wav';
  file.multiple = true;
  file.id = 'media-wav-file';
  file.hidden = true;

  let current, signature, shownProject;
  const cancel = () => {
    const before = current;
    current = null;
    before?.stop();
  };

  function button(label, type, run) {
    const el = make('button', 'ui-btn ui-btn--panel ui-btn--compact ui-btn--' + type, label);
    el.type = 'button';
    el.addEventListener('click', run);
    return el;
  }

  const wave = button('', 'secondary', () => file.click());
  const sfx = button('', 'secondary', () => openSfx());
  const animation = button('', 'secondary', () => edit());
  wave.id = 'media-import-wav';
  sfx.id = 'media-create-sfx';
  animation.id = 'media-add-animation';
  toolbar.append(wave, sfx, animation);
  root.append(toolbar, file, list);
  file.addEventListener('change', () => {
    const wavs = [...file.files];
    file.value = '';
    if (wavs.length) {
      transaction(async (project, signal) => {
        for (const wav of wavs) await project.importSound(wav, signal);
      });
    }
  });
  const visibility = new MutationObserver(() => { if (root.closest('[hidden]')) cancel(); });
  const panel = root.closest('#panel-assets');
  if (panel) visibility.observe(panel, { attributes: true, attributeFilter: ['hidden'] });

  function openSfx() {
    if (!canEdit()) return;
    transaction((project, signal, valid) => createRetroSound({
      t, opener: sfx, signal,
      save(fileObj) {
        if (!valid()) throw new Error('assetObjectLocked');
        return project.importSound(fileObj, signal);
      },
    }));
  }

  function edit(previous, opener = animation) {
    if (!canEdit()) return;
    transaction((project, signal, valid) => editMediaAnimation({
      assets: project, t, previous, opener, signal,
      save(value) {
        if (!valid()) throw new Error('assetObjectLocked');
        return project.putAnimation(value, previous);
      },
    }));
  }

  function preview(record, visual, control) {
    if (!canEdit()) return;
    const same = current?.id === record.id;
    cancel();
    if (same) return;
    function done() {
      if (current?.id === record.id) current = null;
      control.textContent = '▶';
      caption(control, t('action.preview') + ': ' + record.name);
    }
    const project = assets();
    if (WAV_ID.test(record.id)) {
      if (!audio?.play(record.id, done)) return;
      current = { id: record.id, stop: () => { audio.stop(); done(); } };
    } else {
      const picture = id => project.get(id)?.image;
      const pause = animateMedia(visual, record.frames, record.loop, picture, done);
      current = { id: record.id, stop: () => { pause(); done(); paintMediaPicture(visual, picture(record.frames[0].asset)); } };
    }
    control.textContent = '■';
    caption(control, t('game.stop') + ': ' + record.name);
  }

  function refresh() {
    const project = assets(), allowed = canEdit();
    wave.textContent = t('mediaImportWav');
    sfx.textContent = t('mediaCreateSfx');
    animation.textContent = t('mediaNewAnimation');
    wave.disabled = !allowed;
    sfx.disabled = !allowed;
    animation.disabled = !allowed || !project?.size;
    caption(animation, t(project?.size ? 'mediaNewAnimation' : 'mediaNeedPictures'));
    const next = JSON.stringify([document.documentElement.lang, allowed, project?.revision]);
    if (shownProject === project && signature === next) return;
    signature = next;
    shownProject = project;
    cancel();
    const focused = list.contains(document.activeElement) ? document.activeElement.dataset.mediaAction : null;
    const items = (project?.media ?? []).filter(record => {
      // Vector sources attached to an animation are surfaced directly on that animation row.
      if (VECTOR_ID.test(record.id) && record.animation && project.findMedia(record.animation)) return false;
      return true;
    });
    list.replaceChildren(...items.map(record => {
      const isWave = WAV_ID.test(record.id);
      const isVec = VECTOR_ID.test(record.id);
      const linkedVec = !isWave && !isVec ? project.vectorForAnimation?.(record.id) : null;
      const row = make('li');
      row.dataset.mediaId = record.id;
      const visual = isWave ? make('span', 'media-wave-icon', '♫')
        : isVec ? make('span', 'media-wave-icon media-vec-icon', '✦')
          : make('canvas', 'media-mini-frame');
      visual.setAttribute('aria-hidden', 'true');
      if (!isWave && !isVec) {
        visual.width = visual.height = 40;
        paintMediaPicture(visual, project.get(record.frames[0].asset)?.image);
      }
      const info = make('span');
      const detail = isWave
        ? t('media.sound') + ' · ' + project.findMedia(record.id).wav.seconds.toFixed(2) + ' ' + t('unit.sec')
        : isVec
          ? t('editorModeVector')
          : t('editor.animation') + ' · ' + t('editor.frame') + ': ' + record.frames.length;
      const title = make('strong', '', record.name);
      if (isVec || linkedVec) {
        const badge = make('span', 'vec-asset-badge', 'VEC');
        badge.title = t('vecLiveSource');
        title.append(' ', badge);
      }
      info.append(title, make('small', '', detail));
      if (isVec) {
        row.append(visual, info);
        if (onEditVector) {
          const editVec = button('✎', 'quiet', () => onEditVector(record, null, () =>
            list.querySelector('[data-media-vec="' + record.id + '"]')));
          editVec.dataset.mediaVec = record.id;
          editVec.dataset.mediaAction = record.id + '-vec';
          caption(editVec, t('vecEditSource') + ': ' + record.name);
          editVec.disabled = !allowed;
          row.append(editVec);
        }
        return row;
      }
      const play = button('▶', 'quiet', () => preview(record, visual, play));
      caption(play, t('action.preview') + ': ' + record.name);
      play.dataset.mediaPreview = record.id;
      play.dataset.mediaAction = record.id + '-preview';
      play.disabled = !allowed || (isWave && !audio);
      row.append(visual, info, play);
      if (!isWave) {
        if (linkedVec && onEditVector) {
          const editVec = button('✦', 'quiet', () => onEditVector(linkedVec, record, () =>
            list.querySelector('[data-media-vec="' + record.id + '"]')));
          editVec.dataset.mediaVec = record.id;
          editVec.dataset.mediaAction = record.id + '-vec';
          caption(editVec, t('vecEditSource') + ': ' + record.name);
          editVec.disabled = !allowed;
          row.append(editVec);
        }
        const change = button('✎', 'quiet', () => edit(record, () =>
          list.querySelector('[data-media-edit="' + record.id + '"]')));
        change.dataset.mediaEdit = record.id;
        change.dataset.mediaAction = record.id + '-edit';
        caption(change, t('mediaEditAnimation') + ': ' + record.name);
        change.disabled = !allowed;
        row.append(change);
      }
      if (onUse) {
        const use = button(t('mediaInsertIntoScript'), 'secondary', () => {
          if (!canEdit()) return;
          cancel();
          onUse(record.id, () => list.querySelector('[data-media-use="' + record.id + '"]'));
        });
        use.setAttribute('aria-haspopup', 'dialog');
        use.dataset.mediaUse = record.id;
        use.dataset.mediaAction = record.id + '-use';
        caption(use, t('mediaInsertIntoScript') + ': ' + record.name);
        use.disabled = !allowed;
        row.append(use);
      }
      return row;
    }));
    if (focused) list.querySelector('[data-media-action="' + focused + '"]')?.focus({ preventScroll: true });
  }
  return { refresh, cancel };
}
