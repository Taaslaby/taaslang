import { popupSurface } from './popup.js';
import { animateMedia, paintMediaPicture } from './media-preview.js';
import { MIN_FRAME_MS, MAX_FRAME_MS, MAX_FRAMES } from '../project/media-registry.js';

const make = (name, klass, label) => {
  const el = document.createElement(name);
  if (klass) el.className = klass;
  if (label) el.textContent = label;
  return el;
};

export function editMediaAnimation({ assets, t, previous, opener, signal, save }) {
  const pictures = assets.records;
  if (!pictures.length) return false;
  const initial = previous?.frames ?? [{ asset: pictures[0].id, ms: 100 }];
  const frames = initial.map(f => ({ asset: f.asset, ms: String(f.ms) }));
  const image = id => assets.get(id)?.image;
  return popupSurface({ opener, signal }, (panel, finish) => {
    panel.classList.add('media-animation-popup');
    panel.setAttribute('aria-labelledby', 'media-animation-title');
    const heading = make('h2', '', t(previous ? 'mediaEditAnimation' : 'mediaNewAnimation'));
    heading.id = 'media-animation-title';
    const nameLabel = make('label', 'media-name', t('dialog.enterName'));
    const name = make('input', 'ui-field');
    name.type = 'text';
    name.maxLength = 32;
    name.autocomplete = 'off';
    name.value = previous?.name ?? '';
    nameLabel.append(name);
    const loopLabel = make('label', 'media-loop');
    const loop = make('input');
    loop.type = 'checkbox';
    loop.checked = previous?.loop ?? true;
    loopLabel.append(loop, document.createTextNode(t('media.loop')));
    const canvas = make('canvas', 'media-preview');
    canvas.id = 'media-animation-preview';
    canvas.width = canvas.height = 96;
    canvas.setAttribute('aria-label', t('action.preview'));
    const rows = make('ol', 'media-frame-list');
    const error = make('p', 'ui-popup-error');
    error.setAttribute('role', 'alert');

    function action(text, style, run) {
      const button = make('button', 'ui-btn ui-btn--compact ui-btn--' + style, text);
      button.type = 'button';
      button.addEventListener('click', run);
      return button;
    }
    const toolbar = make('div', 'media-animation-toolbar');
    const add = action(t('mediaAddFrame'), 'secondary', () => {
      if (frames.length >= MAX_FRAMES) return;
      frames.push({ asset: frames.at(-1)?.asset ?? pictures[0].id, ms: frames.at(-1)?.ms ?? '100' });
      changed();
      render(frames.length - 1);
    });
    let pause;
    const preview = action(t('action.preview'), 'secondary', () => {
      if (pause) return stopPreview();
      const model = timeline();
      if (!model) return;
      preview.textContent = t('game.stop');
      pause = animateMedia(canvas, model, loop.checked, image, stopPreview);
    });
    add.id = 'media-animation-add-frame';
    preview.id = 'media-animation-play';
    toolbar.append(loopLabel, add, preview);
    const footer = make('div', 'ui-popup-actions');
    const cancel = action(t('action.cancel'), 'secondary', () => finish(false));
    const apply = action(t('action.apply'), 'primary', commit);
    apply.id = 'media-animation-save';
    footer.append(cancel, apply);
    const legend = make('small', 'media-duration', t('media.duration') + ': ' +
      MIN_FRAME_MS + '–' + MAX_FRAME_MS + ' ' + t('unit.ms'));
    panel.append(heading, nameLabel, canvas, toolbar, legend, rows, error, footer);

    function stopPreview() {
      pause?.();
      pause = undefined;
      preview.textContent = t('action.preview');
    }
    function changed() {
      stopPreview();
      error.textContent = '';
      paintMediaPicture(canvas, image(frames[0]?.asset));
    }
    loop.addEventListener('change', changed);
    name.addEventListener('input', () => { error.textContent = ''; name.removeAttribute('aria-invalid'); });

    function timeline() {
      const result = frames.map(({ asset, ms }) => ({ asset, ms: Number(ms) }));
      const bad = result.findIndex(f => !image(f.asset) || !Number.isInteger(f.ms) ||
        f.ms < MIN_FRAME_MS || f.ms > MAX_FRAME_MS);
      if (bad >= 0) {
        error.textContent = t('mediaAnimationInvalid');
        const duration = rows.children[bad].querySelector('input');
        duration.setAttribute('aria-invalid', 'true');
        duration.focus();
        return null;
      }
      return result;
    }
    function commit() {
      const model = timeline();
      if (!model) return;
      try {
        const saved = save({ name: name.value.trim().normalize('NFC'), frames: model, loop: loop.checked });
        finish(saved);
      } catch (problem) {
        error.textContent = t(problem.message);
        if (['mediaNameInvalid', 'mediaNameTaken'].includes(problem.message)) {
          name.setAttribute('aria-invalid', 'true');
          name.focus();
        }
      }
    }

    function render(focus) {
      rows.replaceChildren(...frames.map((frame, i) => {
        const row = make('li');
        row.dataset.mediaFrameIndex = String(i);
        const label = t('editor.frame') + ' ' + (i + 1);
        const pick = make('select', 'ui-field');
        pick.setAttribute('aria-label', label);
        pick.replaceChildren(...pictures.map(pic => new Option(pic.name, pic.id)));
        pick.value = frame.asset;
        pick.addEventListener('change', () => { frame.asset = pick.value; changed(); });
        const time = make('input', 'ui-field');
        time.type = 'number';
        time.min = String(MIN_FRAME_MS);
        time.max = String(MAX_FRAME_MS);
        time.step = '1';
        time.value = frame.ms;
        time.setAttribute('aria-label', t('mediaFrameMs') + ' · ' + (i + 1));
        time.addEventListener('input', () => {
          frame.ms = time.value;
          time.removeAttribute('aria-invalid');
          changed();
        });
        function move(step) {
          const index = i + step;
          if (!frames[index]) return;
          [frames[i], frames[index]] = [frames[index], frames[i]];
          changed();
          render(index);
        }
        const up = action('↑', 'quiet', () => move(-1));
        const down = action('↓', 'quiet', () => move(1));
        const remove = action('×', 'danger', () => {
          if (frames.length <= 1) return;
          frames.splice(i, 1);
          changed();
          render(Math.min(i, frames.length - 1));
        });
        up.setAttribute('aria-label', t('input.up') + ': ' + label);
        down.setAttribute('aria-label', t('input.down') + ': ' + label);
        remove.setAttribute('aria-label', t('action.delete') + ': ' + label);
        up.dataset.mediaFrameUp = '';
        down.dataset.mediaFrameDown = '';
        remove.dataset.mediaFrameRemove = '';
        up.disabled = i === 0;
        down.disabled = i === frames.length - 1;
        remove.disabled = frames.length <= 1;
        row.append(pick, time, up, down, remove);
        return row;
      }));
      add.disabled = frames.length >= MAX_FRAMES;
      if (focus != null) rows.children[focus]?.querySelector('select').focus();
    }
    render();
    changed();
    return {
      initial: () => name, order: () => [...panel.querySelectorAll('button:enabled,input:enabled,select:enabled')],
      destroy: stopPreview,
    };
  });
}
