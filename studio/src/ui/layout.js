// Editor-only preferences. Nothing here participates in project serialization.
export const LAYOUT_KEY = 'taas.studio.layout.v1';

const defaults = () => ({ sidebar: null, stage: null, dock: null });
const valid = n => Number.isInteger(n) && n > 0 && n <= 16_384;
const clamp = (n, min, max) => Math.round(Math.max(min, Math.min(max, n)));
const labels = {
  ru: { layoutRight: 'Ширина правой панели', layoutStage: 'Высота сцены', layoutDock: 'Высота нижней панели',
    layoutReset: 'Сбросить размеры панелей' },
  sah: { layoutRight: 'Уҥа панель кэтитэ', layoutStage: 'Сцена үрдүгэ', layoutDock: 'Аллараа панель үрдүгэ',
    layoutReset: 'Панель кээмэйдэрин төннөр' },
};

export function mountLayout({ t, resize }) {
  const root = document.querySelector('.workbench');
  const editor = root.querySelector('.editor-pane');
  const field = document.getElementById('blockly-div');
  const right = root.querySelector('.right-pane');
  const stage = right.querySelector('.stage-card');
  const dock = document.getElementById('workspace-dock');
  const rails = matchMedia('(min-width: 961px)');
  const within = block => block.getBoundingClientRect();
  const selectors = ['panel-code', 'panel-output'].map(id => document.getElementById(id));
  let saved = defaults();
  let active, frame = 0, lastSize = '';

  function read(value) {
    const next = defaults();
    try {
      const parsed = JSON.parse(value);
      for (const key of Object.keys(next)) if (valid(parsed?.[key])) next[key] = parsed[key];
    } catch { /* malformed preferences are ignored */ }
    return next;
  }
  try { saved = read(localStorage.getItem(LAYOUT_KEY)); } catch { /* session only */ }

  function store() {
    try {
      if (Object.values(saved).some(valid)) localStorage.setItem(LAYOUT_KEY, JSON.stringify(saved));
      else localStorage.removeItem(LAYOUT_KEY);
    } catch { /* session only */ }
  }

  right.id ||= 'layout-right-pane';
  stage.id ||= 'layout-stage-pane';
  function grip(id, key, label, panel, axis, sign) {
    const element = document.createElement('div');
    element.id = id;
    element.className = 'layout-divider layout-divider--' + axis;
    element.tabIndex = -1;
    element.hidden = true;
    element.setAttribute('role', 'separator');
    element.setAttribute('aria-orientation', axis === 'x' ? 'vertical' : 'horizontal');
    element.setAttribute('aria-keyshortcuts', axis === 'x' ? 'ArrowLeft ArrowRight Home End' : 'ArrowUp ArrowDown Home End');
    element.setAttribute('aria-controls', panel.id);
    return { element, key, label, panel, axis, sign };
  }

  const sideGrip = grip('layout-sidebar', 'sidebar', 'layoutRight', right, 'x', -1);
  const stageGrip = grip('layout-stage', 'stage', 'layoutStage', stage, 'y', 1);
  right.before(sideGrip.element);
  stage.after(stageGrip.element);
  const dockGrips = selectors.map((panel, i) => {
    const item = grip(i === 0 ? 'layout-dock-code' : 'layout-dock-output', 'dock', 'layoutDock', panel, 'y', -1);
    panel.prepend(item.element);
    return item;
  });
  const grips = [sideGrip, stageGrip, ...dockGrips];

  const reset = document.createElement('button');
  reset.type = 'button';
  reset.id = 'layout-reset';
  reset.className = 'ui-btn ui-btn--icon ui-btn--quiet';
  reset.textContent = '↺';
  stage.querySelector('.stage-actions').append(reset);

  function translate() {
    const table = labels[document.documentElement.lang] ?? labels.sah;
    function put(element, key) {
      const value = t(key);
      const text = value && value !== key ? value : table[key];
      element.setAttribute('aria-label', text);
      element.title = text;
    }
    for (const { element, label } of grips) put(element, label);
    put(reset, 'layoutReset');
  }

  function visible(item) {
    if (!rails.matches || document.body.classList.contains('stage-expanded')) return false;
    if (item.key === 'dock') return dock.dataset.mode === 'pinned' && !item.panel.hidden;
    return item.key !== 'stage' || !stage.classList.contains('is-expanded');
  }

  function bounds(key) {
    if (key === 'sidebar') {
      const css = getComputedStyle(root);
      const n = prop => parseFloat(css.getPropertyValue(prop)) || 0;
      const usable = root.clientWidth - n('padding-inline-start') - n('padding-inline-end') - sideGrip.element.offsetWidth;
      // Preserve room for blocks and toolbar even when the sidebar is wide.
      return [300, clamp(usable - Math.max(510, usable * 0.44), 300, 680)];
    }
    if (key === 'stage') {
      const reservedTree = 144;
      return [160, Math.max(160, right.clientHeight - reservedTree - stageGrip.element.offsetHeight)];
    }
    return [80, clamp(Math.min(editor.clientHeight * 0.65,
      editor.clientHeight - dock.offsetHeight - 100), 80, 550)];
  }

  const value = item => Math.round(item.axis === 'x' ? within(item.panel).width : within(item.panel).height);
  const property = key => '--layout-' + key + '-px';
  function apply() {
    frame = 0;
    root.toggleAttribute('data-layout-desktop', rails.matches);
    root.toggleAttribute('data-layout-stage-sized', rails.matches && valid(saved.stage));
    root.toggleAttribute('data-layout-customized', rails.matches && Object.values(saved).some(valid));
    // Geometry is preserved when a temporarily narrow window clamps it.
    for (const key of Object.keys(saved)) {
      if (rails.matches && valid(saved[key])) {
        root.style.setProperty(property(key), clamp(saved[key], ...bounds(key)) + 'px');
      } else root.style.removeProperty(property(key));
    }
    for (const item of grips) {
      const [min, max] = bounds(item.key), show = visible(item) && max > min;
      item.element.hidden = !show;
      item.element.tabIndex = show ? 0 : -1;
      item.element.setAttribute('aria-valuemin', String(min));
      item.element.setAttribute('aria-valuemax', String(max));
      const size = clamp(value(item), min, max);
      item.element.setAttribute('aria-valuenow', String(size));
      item.element.setAttribute('aria-valuetext', size + ' px');
    }
    const size = field.clientWidth + '×' + field.clientHeight;
    if (size !== lastSize) {
      lastSize = size;
      resize();
    }
  }

  function enqueue() { if (!frame) frame = requestAnimationFrame(apply); }
  const pointer = (item, event) => item.axis === 'x' ? event.clientX : event.clientY;
  function set(item, size) {
    saved[item.key] = clamp(size, ...bounds(item.key));
    enqueue();
  }
  function finish(commit) {
    if (!active) return;
    const { item, id, old, moved } = active;
    active = undefined;
    delete root.dataset.layoutDragging;
    if (item.element.hasPointerCapture(id)) item.element.releasePointerCapture(id);
    if (!commit) saved[item.key] = old;
    else if (moved) store();
    enqueue();
  }

  for (const item of grips) {
    const { element, axis, key, sign } = item;
    element.addEventListener('pointerdown', event => {
      if (active || event.button !== 0 || !event.isPrimary || !visible(item)) return;
      event.preventDefault();
      element.focus({ preventScroll: true });
      element.setPointerCapture(event.pointerId);
      active = { item, id: event.pointerId, start: pointer(item, event), initial: value(item), old: saved[key], moved: false };
      root.dataset.layoutDragging = axis;
    });
    element.addEventListener('pointermove', event => {
      if (active?.item !== item || active.id !== event.pointerId) return;
      const delta = pointer(item, event) - active.start;
      if (!delta && !active.moved) return;
      active.moved = true;
      set(item, active.initial + sign * delta);
    });
    element.addEventListener('pointerup', event => {
      if (active?.item === item && active.id === event.pointerId) finish(true);
    });
    for (const type of ['pointercancel', 'lostpointercapture']) element.addEventListener(type, event => {
      if (active?.item === item && active.id === event.pointerId) finish(false);
    });
    element.addEventListener('keydown', event => {
      if (event.ctrlKey || event.metaKey || event.altKey || !visible(item)) return;
      const step = event.shiftKey ? 48 : 16;
      const direction = axis === 'x' ? { ArrowLeft: -1, ArrowRight: 1 } : { ArrowUp: -1, ArrowDown: 1 };
      const [min, max] = bounds(key);
      let next;
      if (event.key === 'Home') next = min;
      else if (event.key === 'End') next = max;
      else if (Object.hasOwn(direction, event.key)) {
        next = (saved[key] == null ? value(item) : clamp(saved[key], min, max)) + sign * direction[event.key] * step;
      }
      if (!Number.isFinite(next)) return;
      event.preventDefault();
      set(item, next);
      store();
    });
  }

  // Escape cancels a held divider before the dock treats it as close.
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !active) return;
    event.preventDefault();
    event.stopPropagation();
    finish(false);
  }, true);
  window.addEventListener('blur', () => finish(false));
  rails.addEventListener('change', () => { finish(false); enqueue(); });
  reset.addEventListener('click', () => {
    finish(false);
    saved = defaults();
    store();
    enqueue();
  });
  window.addEventListener('storage', event => {
    if (event.key !== LAYOUT_KEY && event.key !== null) return;
    finish(false);
    saved = read(event.newValue);
    enqueue();
  });
  const dimensions = new ResizeObserver(enqueue);
  dimensions.observe(root);
  dimensions.observe(editor);
  dimensions.observe(field);
  const modes = new MutationObserver(() => {
    if (active && !visible(active.item)) finish(false);
    enqueue();
  });
  modes.observe(stage, { attributes: true, attributeFilter: ['class'] });
  modes.observe(dock, { attributes: true, attributeFilter: ['data-mode'] });
  for (const panel of selectors) modes.observe(panel, { attributes: true, attributeFilter: ['hidden'] });
  translate();
  apply();
  return { translate };
}
