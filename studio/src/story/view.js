import { drawBackground } from '../render/background.js';
import { caption } from './alaas.js';
import { STORY_BLOCKS } from './blocks.js';
import { drawAlaas } from './art.js';

const locations = { 'алаас': 'storyField', 'ойуур': 'storyForest', 'дьиэ': 'storyHome' };
const camera = { x: 0, y: 0, width: 420, height: 300 };

// Only peek at literal blocks on the starting stack. Never evaluate Taas
// or peek into either branch to produce a preview.
function firstPlace(state) {
  for (const root of state.blocks?.blocks ?? []) {
    if (root.disabledReasons?.length) continue;
    let block = root.type === 'taas_on_start' ? root.inputs?.BODY?.block : root;
    for (; block; block = block.next?.block) {
      if (block.disabledReasons?.length || !STORY_BLOCKS.includes(block.type)) continue;
      return block.type === 'taas_story_place' ? block.fields?.PLACE : 'алаас';
    }
  }
  return null;
}

export function mountStory({ t, viewport, canvas, picture }) {
  const layers = {
    background(ctx, frame) {
      const item = picture(frame.place);
      if (item) drawBackground(ctx, frame.camera, item.image);
      else drawAlaas(ctx, frame);
    },
  };
  const card = canvas.closest('.stage-card');
  const title = card.querySelector('[data-i18n="stageTitle"]');
  const line = card.querySelector('#story-line');
  const actions = card.querySelector('#story-actions');
  const end = card.querySelector('#story-end');
  const run = document.getElementById('btn-run');
  const originalLabel = card.getAttribute('aria-label');
  const local = text => caption(text, document.documentElement.lang);
  let page;
  let initial = 'алаас';
  let buttons = [];

  function translate() {
    if (!page) return false;
    const location = picture(page.place)?.record.name ?? t(locations[page.place]);
    title.textContent = t('storyTitle') + ' · ' + location;
    card.setAttribute('aria-label', title.textContent);
    line.textContent = page.idle ? t('stageIdle') : local(page.line);
    for (const { label, text } of buttons) {
      label.textContent = text ? local(text) : t(page.done ? 'storyAgain' : 'storyNext');
    }
    return true;
  }

  function present(next, choose) {
    page = next;
    card.classList.add('is-story');
    viewport.present({ camera, place: page.place }, layers);
    line.hidden = false;
    end.hidden = !page.done;
    actions.hidden = !!page.idle;
    actions.replaceChildren();
    buttons = [];

    function button(action, text) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'ui-btn ui-btn--secondary';
      el.dataset.storyAction = action;
      if (text) {
        const key = document.createElement('kbd');
        key.setAttribute('aria-hidden', 'true');
        key.textContent = action;
        el.setAttribute('aria-keyshortcuts', action);
        el.append(key);
      }
      const label = document.createElement('span');
      el.append(label);
      el.addEventListener('click', () => {
        if (page !== next || el.disabled || !el.isConnected) return;
        for (const b of buttons) b.el.disabled = true;
        if (next.done) run.click();
        else choose(action);
      });
      actions.append(el);
      buttons.push({ el, label, text });
    }

    if (page.done) button('again');
    else if (page.more) button('next');
    else page.choices?.forEach((text, i) => button(String(i + 1), text));
    translate();
    // Keyboard users can immediately pick the first option with Enter or
    // use Tab. A passive project open must not steal Blockly focus.
    if (!page.idle) buttons[0]?.el.focus();
  }

  card.addEventListener('keydown', event => {
    if (!page || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
    if (event.key === '1' || event.key === '2') {
      const button = actions.querySelector('[data-story-action="' + event.key + '"]');
      if (button) { event.preventDefault(); button.click(); }
    }
  });

  function hide() {
    if (!page) return false;
    page = null;
    buttons = [];
    actions.replaceChildren();
    line.textContent = '';
    actions.hidden = line.hidden = end.hidden = true;
    card.classList.remove('is-story');
    card.setAttribute('aria-label', originalLabel);
    title.textContent = t('stageTitle');
    return true;
  }

  function stop() {
    present({ place: initial, idle: true });
  }

  return {
    preview(state) {
      const place = firstPlace(state);
      if (!place) { hide(); return false; }
      initial = place;
      stop();
      return true;
    },
    present, translate, hide, stop,
  };
}
