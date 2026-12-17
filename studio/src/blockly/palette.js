import { mountFinder } from '../ui/palette-finder.js';
import { toggleVariableWatcher, watchedVariables } from './variables.js';

// Keep Blockly responsible for focus, selection, dragging and flyout closing.
// The catalogue itself stays data-only: labels exist only in the rendered copy.
export function labelledToolbox(toolbox) {
  return {
    ...toolbox,
    contents: toolbox.contents.map(category => {
      const base = {
        ...category,
        cssconfig: category.cssconfig ?? { icon: 'taas-icon-module' },
      };
      if (category.custom) {
        delete base.contents;
        return base;
      }
      base.contents = [{ kind: 'label', text: category.name }, ...category.contents];
      return base;
    }),
  };
}

const CATEGORY_KEYS = {
  'taas-icon-events': 'catEvents',
  'taas-icon-motion': 'catMotion',
  'taas-icon-looks': 'catLooks',
  'taas-icon-control': 'catControl',
  'taas-icon-sensing': 'catSensing',
  'taas-icon-operators': 'catOperators',
  'taas-icon-variables': 'catVariables',
  'taas-icon-functions': 'catFunctions',
  'taas-icon-output': 'catOutput',
};

const SECTION_RU = {
  'Оонньуу уонна сценалар': 'Игра и сцены',
  'Объект түбэлтэлэрэ': 'События объекта',
  'Хамсааһын': 'Движение',
  'Физика уонна платформа': 'Физика и платформы',
  'Көстүү': 'Внешность',
  'Фон уонна медиа': 'Фон и медиа',
  'Көстүү уонна медиа': 'Внешность и медиа',
  'Эйгэ уонна тутул': 'Мир и иерархия',
  'Усулуобуйа': 'Условия',
  'Эргиир': 'Циклы',
  'Кэм, сигнал уонна копия': 'Пауза, сигналы и копии',
  'Клавиатура уонна мышка': 'Клавиши и мышь',
  'Ыйытыы уонна таймер': 'Вопрос и таймер',
  'Координата уонна турук': 'Координаты и состояние',
  'Объектар уонна таарыйыы': 'Объекты и касания',
  'Тиэкис': 'Текст',
  'Биллэрии': 'Объявление',
  'Тиһиктэр': 'Списки',
  'Экран (HUD)': 'Экран (HUD)',
  'Консоль': 'Консоль',
  'Кэпсээн': 'История',
};
const SECTION_SAH = Object.fromEntries(Object.entries(SECTION_RU).map(([s, r]) => [r, s]));

function translateFlyoutSections(flyout) {
  const isRu = typeof document !== 'undefined' && document.documentElement.lang === 'ru';
  const labels = [...flyout.querySelectorAll('.blocklyFlyoutLabel text')];
  for (let i = 1; i < labels.length; i++) {
    const el = labels[i];
    const current = el.textContent;
    const mapped = isRu ? SECTION_RU[current] : SECTION_SAH[current];
    if (mapped && mapped !== current) el.textContent = mapped;
  }
}

export function mountPalette(root, workspace, t) {
  const rail = root.querySelector('.blocklyToolbox');
  const flyout = root.querySelector('.blocklyToolboxFlyout');
  const finder = flyoutFinder(root, workspace, flyout, t);
  const rows = () => [...rail.querySelectorAll('[role="treeitem"]')];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let selection;
  let reveal;

  function categoryKey(row) {
    const icon = row.querySelector('[class*="taas-icon-"]');
    if (!icon) return null;
    for (const cls of icon.classList) if (cls in CATEGORY_KEYS) return CATEGORY_KEYS[cls];
    return null;
  }

  function applyCategoryLabels() {
    for (const row of rows()) {
      const label = row.querySelector('.blocklyToolboxCategoryLabel');
      const key = categoryKey(row);
      if (label && key) {
        const text = t(key);
        if (text && text !== key && label.textContent !== text) label.textContent = text;
      }
      row.title = label?.textContent ?? '';
    }
    const active = rows().find(row => row.getAttribute('aria-selected') === 'true');
    const title = flyout.querySelector('.blocklyFlyoutLabel text');
    if (active && title) {
      const key = categoryKey(active);
      const text = key && t(key);
      if (text && text !== key && title.textContent !== text) {
        title.textContent = text;
        requestAnimationFrame(centerTitle);
      }
    }
    translateFlyoutSections(flyout);
  }

  function cancelReveal() {
    reveal?.cancel();
    reveal = undefined;
  }

  reducedMotion.addEventListener('change', event => {
    if (event.matches) cancelReveal();
  });

  function decorateVariableWatchers() {
    const canvas = flyout.querySelector('.blocklyBlockCanvas');
    if (!canvas) return;
    canvas.querySelector('.taas-var-watch-layer')?.remove();
    if (!selection || categoryKey(selection) !== 'catVariables') return;
    const flyWs = workspace.getFlyout()?.getWorkspace?.();
    if (!flyWs) return;
    const watched = watchedVariables(workspace);
    const SVG = 'http://www.w3.org/2000/svg';
    const layer = document.createElementNS(SVG, 'g');
    layer.setAttribute('class', 'taas-var-watch-layer');
    for (const blk of flyWs.getTopBlocks(true)) {
      if (blk.type !== 'taas_var_get') continue;
      const name = (blk.getFieldValue('NAME') || '').trim();
      if (!name) continue;
      if (!blk.taasVarShifted_) {
        blk.moveBy(26, 0);
        blk.taasVarShifted_ = true;
      }
      const xy = blk.getRelativeToSurfaceXY();
      const hw = blk.getHeightWidth();
      const checked = watched.has(name);
      const box = document.createElementNS(SVG, 'g');
      box.setAttribute('class', 'taas-var-watch-box' + (checked ? ' is-checked' : ''));
      box.setAttribute('role', 'checkbox');
      box.setAttribute('aria-checked', String(checked));
      const tipText = String(t('varWatchTip')).replace('{name}', name);
      box.setAttribute('aria-label', tipText);
      box.dataset.varWatch = name;
      box.setAttribute('transform', `translate(${Math.round(xy.x - 26)},${Math.round(xy.y + (hw.height - 18) / 2)})`);
      const tip = document.createElementNS(SVG, 'title');
      tip.textContent = tipText;
      const rect = document.createElementNS(SVG, 'rect');
      rect.setAttribute('width', '18');
      rect.setAttribute('height', '18');
      rect.setAttribute('rx', '4');
      const mark = document.createElementNS(SVG, 'path');
      mark.setAttribute('d', 'M4 9.5 L7.5 13 L14 5.5');
      box.append(tip, rect, mark);
      box.addEventListener('pointerdown', e => {
        e.stopPropagation();
        e.preventDefault();
        const now = toggleVariableWatcher(window.Blockly, workspace, name);
        box.classList.toggle('is-checked', now);
        box.setAttribute('aria-checked', String(now));
      });
      layer.append(box);
    }
    if (layer.childNodes.length) canvas.append(layer);
  }

  function centerTitle() {
    // Adjust only the native label, never a block or the workspace scroll.
    const title = flyout.querySelector('.blocklyFlyoutLabel text');
    if (title && selection) {
      const key = categoryKey(selection);
      const text = key && t(key);
      if (text && text !== key && title.textContent !== text) title.textContent = text;
    }
    translateFlyoutSections(flyout);
    decorateVariableWatchers();
    finder.position();
    if (!title || !flyout.getBoundingClientRect().width) return;
    const matrix = title.parentNode.getScreenCTM();
    if (!matrix?.a) return;
    const box = flyout.getBoundingClientRect();
    title.setAttribute('text-anchor', 'middle');
    title.setAttribute('x', String((box.left + box.width / 2 - matrix.e) / matrix.a));
  }

  function sync() {
    const items = rows();
    const active = items.find(row => row.getAttribute('aria-selected') === 'true');
    applyCategoryLabels();
    for (const row of items) {
      row.tabIndex = row === (active || items[0]) ? 0 : -1;
    }
    const changed = selection !== active;
    selection = active;
    if (changed) cancelReveal();
    finder.sync(active, changed);
    if (!active) return;
    const style = getComputedStyle(active);
    root.style.setProperty('--selected-tab', style.getPropertyValue('--swatch'));
    if (changed && !reducedMotion.matches && flyout.animate) {
      const time = style.getPropertyValue('--component-palette-reveal').trim();
      const duration = Number.parseFloat(time) * (time.endsWith('ms') ? 1 : 1000);
      if (Number.isFinite(duration) && duration > 0) {
        // Opacity only: Blockly still owns display, clipping, SVG geometry and drag hit testing.
        reveal = flyout.animate([{ opacity: 0.78 }, { opacity: 1 }], { duration, easing: 'ease-out' });
      }
    }
    requestAnimationFrame(centerTitle);
  }
  sync();
  new MutationObserver(sync).observe(rail, {
    attributes: true, attributeFilter: ['aria-selected'], childList: true, subtree: true,
  });
  new ResizeObserver(centerTitle).observe(flyout);
  const flyCanvas = flyout.querySelector('.blocklyBlockCanvas');
  if (flyCanvas) {
    new MutationObserver(records => {
      if (records.some(r => [...r.addedNodes, ...r.removedNodes].some(n => !n.classList?.contains('taas-var-watch-layer')))) {
        requestAnimationFrame(centerTitle);
      }
    }).observe(flyCanvas, { childList: true });
  }
  root.addEventListener('keydown', event => {
    if (finder.key(event)) return;
    if (event.key !== 'Escape' || !workspace.getToolbox().getSelectedItem()) return;
    cancelReveal();
    workspace.getToolbox().clearSelection();
    event.preventDefault();
    event.stopPropagation();
  }, true);
  return {
    ...finder,
    translate() {
      applyCategoryLabels();
      finder.translate();
    },
  };
}

// This narrow bridge searches what Blockly actually rendered, including
// registered modules. No XML cloning, new blocks or edits in the workspace.
function flyoutFinder(root, workspace, flyout, t) {
  const host = document.createElement('div');
  host.id = 'palette-find';
  host.hidden = true;
  root.append(host);
  const fly = workspace.getFlyout();
  const space = fly.getWorkspace();
  let active, autoClose, title, frame;
  const finder = mountFinder(host, {
    t,
    entries: () => space.getTopBlocks(true).map(block => ({
      text: block.toString() + ' ' + (block.getTooltip() || ''),
      node: block.getSvgRoot(),
    })),
    // Blockly normally dismisses a flyout as soon as focus enters a
    // non-Blockly input. Suspend only during search, restore before drag.
    activate() { autoClose = fly.autoClose; fly.autoClose = false; },
    release() { fly.autoClose = autoClose; queuePosition(); },
    restore() { active?.focus({ preventScroll: true }); },
    reveal(node) {
      const area = flyout.getBoundingClientRect();
      const bounds = node.getBoundingClientRect();
      const bottom = document.querySelector('#workspace-dock .inspect-panel.is-active')?.getBoundingClientRect().top;
      const available = Math.min(area.bottom, bottom ?? area.bottom) - area.top;
      const y = Math.max(host.offsetHeight + 8, (available - bounds.height) / 2);
      space.scroll(space.scrollX, space.scrollY + y - (bounds.top - area.top), false);
    },
  });
  function position() {
    frame = undefined;
    if (!active) return;
    const box = flyout.getBoundingClientRect(), parent = root.getBoundingClientRect();
    const left = box.left - parent.left, top = box.top - parent.top;
    const width = Math.min(box.width - 14, parent.width - left - 2);
    host.style.left = left + 'px';
    host.style.top = top + 'px';
    host.style.width = Math.max(0, width) + 'px';
    const bounds = title?.getBoundingClientRect();
    host.hidden = width < 100 || !bounds || (!finder.active && (bounds.top < box.top - 2 || bounds.height === 0));
    // Keep long translated category names intact; the block count is optional.
    host.classList.toggle('is-tight', !!bounds && bounds.right > parent.left + left + width - 29);
  }
  function queuePosition() {
    if (active && !frame) frame = requestAnimationFrame(position);
  }
  const observer = new MutationObserver(queuePosition);
  new ResizeObserver(queuePosition).observe(root);
  return {
    sync(row, changed) {
      if (changed) {
        finder.close();
        observer.disconnect();
        active = row;
        host.hidden = true;
      }
      if (!active) return;
      title = flyout.querySelector('.blocklyFlyoutLabel text');
      const canvas = flyout.querySelector('.blocklyBlockCanvas');
      if (canvas) observer.observe(canvas, { attributes: true, attributeFilter: ['transform'] });
      finder.count(space.getTopBlocks(false).length);
      queuePosition();
    },
    position: queuePosition,
    translate: finder.translate,
    key(event) {
      if (host.contains(event.target)) return true;
      if (!active || !(active === event.target || active.contains(event.target))) return false;
      if (event.key !== '/' || event.ctrlKey || event.metaKey || event.altKey) return false;
      event.preventDefault();
      event.stopPropagation();
      host.hidden = false;
      finder.open();
      return true;
    },
  };
}
