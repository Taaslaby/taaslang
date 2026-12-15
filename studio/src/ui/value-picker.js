import { angleOptions, createValueWheel } from './value-picker-wheel.js';

const mounted = new WeakMap();
const registered = new WeakSet();
const keyTokens = {
  Left: ['←', 'input.left'], Right: ['→', 'input.right'], Up: ['↑', 'input.up'],
  Down: ['↓', 'input.down'], Space: ['␣', 'input.space'],
};
const sideKeys = ['Left', 'Right'];

function optionLabel(t, key, fallback) {
  const token = keyTokens[key];
  return token ? token[0] + ' ' + t(token[1]) : fallback;
}

export function mountValuePicker({ B, workspace, t }) {
  mounted.set(workspace, { B, t });
}

function openBlocklyWheel(field, kind, menu) {
  const block = field.getSourceBlock();
  const context = mounted.get(block?.workspace);
  if (!context || block.workspace.isFlyout || !field.getSvgRoot()) return false;
  const { B, t } = context;
  const drop = B.DropDownDiv;
  const original = field.getValue();
  const numeric = kind === 'angle';
  if (numeric && !Number.isFinite(original)) return false;
  const options = numeric ? angleOptions(original) : menu.map(([label, value], index) => ({
    value, label: optionLabel(t, kind === 'side' ? sideKeys[index] : value, label),
  }));
  if (!options.length || !options.every(option => typeof option.label === 'string')) return false;
  const title = t(numeric ? 'game.angle' : kind === 'side' ? 'game.direction' : 'input.key');
  const close = () => drop.hideIfOwner(field, true);
  const wheel = createValueWheel({
    title, options, original, numeric, text: t, cancel: close,
    accept(value) {
      // The visible project/field may have been replaced while reading the picker.
      if (block.workspace.getBlockById(block.id) === block && field.getValue() === original && value !== original) {
        // Exactly the stock Blockly field edit, and thus exactly one undo event.
        field.setValue(value);
      }
      close();
    },
  });
  B.WidgetDiv.hide();
  drop.hideWithoutAnimation();
  drop.clearContent();
  const content = drop.getContentDiv();
  const root = content.parentElement;
  root.classList.add('taas-value-popup');
  content.append(wheel.panel);
  const viewport = window.visualViewport;
  function fit() {
    if (!viewport) return;
    root.style.setProperty('--value-viewport-height', Math.round(viewport.height) + 'px');
    root.style.setProperty('--value-viewport-bottom',
      Math.round(Math.max(0, innerHeight - viewport.offsetTop - viewport.height)) + 'px');
  }
  viewport?.addEventListener('resize', fit);
  viewport?.addEventListener('scroll', fit);
  fit();
  drop.setColour('var(--ui-surface)', 'var(--ui-ink)');
  drop.showPositionedByField(field, () => {
    wheel.dispose();
    viewport?.removeEventListener('resize', fit);
    viewport?.removeEventListener('scroll', fit);
    root.style.removeProperty('--value-viewport-height');
    root.style.removeProperty('--value-viewport-bottom');
    root.classList.remove('taas-value-popup');
  });
  wheel.start();
  return true;
}

/** Register only Taas field types; preserve Blockly's headless support. */
export function registerValuePickerFields(B) {
  if (registered.has(B)) return;
  registered.add(B);
  class Choice extends B.FieldDropdown {
    static fromJson(config) { return new Choice(config.options, config); }
    constructor(menu, config) {
      super(menu, undefined, config);
      this.kind = config.picker;
    }
    showEditor_(event) {
      if (!openBlocklyWheel(this, this.kind, this.getOptions(false))) super.showEditor_(event);
    }
  }
  class ContextNumber extends B.FieldNumber {
    static fromJson(config) {
      return new ContextNumber(config.value, config.min, config.max, config.precision, undefined, config);
    }
    showEditor_(event) {
      const number = this.getSourceBlock(), parent = number?.getParent();
      if (parent?.type === 'taas_game_turn' && parent.getInputTargetBlock('DEGREES') === number &&
          openBlocklyWheel(this, 'angle')) return;
      super.showEditor_(event);
    }
  }
  B.fieldRegistry.register('field_taas_choice', Choice);
  B.fieldRegistry.register('field_taas_context_number', ContextNumber);
}

/** Same wheel outside Blockly for the UI-kit sample; no project state. */
export function mountValuePickerDemo({ root, t }) {
  if (!root) return { translate() {} };
  const host = document.createElement('div');
  host.className = 'value-picker-demo-popover';
  if (host.showPopover) host.popover = 'auto';
  const values = [{ kind: 'key', value: 'Right' }, { kind: 'angle', value: 45 }];
  const keyOptions = ['Left', 'Right', 'Up', 'Down', 'Space', 'W', 'A', 'S', 'D'];
  let active;
  function close(focus = true) {
    if (!active) return;
    const previous = active;
    active = null;
    previous.wheel.dispose();
    host.replaceChildren();
    if (host.matches(':popover-open')) host.hidePopover();
    host.hidden = true;
    if (focus) previous.button.focus({ preventScroll: true });
  }
  host.addEventListener('toggle', event => { if (event.newState === 'closed') close(); });
  for (const item of values) {
    item.button = document.createElement('button');
    item.button.type = 'button';
    item.button.className = 'ui-btn ui-btn--compact ui-btn--toggle';
    item.button.setAttribute('aria-haspopup', 'dialog');
    item.button.addEventListener('click', () => {
      close(false);
      const numeric = item.kind === 'angle';
      const options = numeric ? angleOptions(item.value) :
        keyOptions.map(value => ({ value, label: optionLabel(t, value, value) }));
      const title = t(numeric ? 'game.angle' : 'input.key');
      const wheel = createValueWheel({ title, options, original: item.value, numeric, text: t,
        cancel: () => close(),
        accept(value) { item.value = value; close(); translate(); },
      });
      active = { wheel, button: item.button };
      host.hidden = false;
      host.append(wheel.panel);
      host.showPopover?.();
      wheel.start();
    });
    root.append(item.button);
  }
  host.hidden = true;
  root.append(host);
  function translate() {
    for (const item of values) {
      const angle = item.kind === 'angle';
      item.button.textContent = angle ? item.value + '°' : optionLabel(t, item.value, item.value);
      item.button.setAttribute('aria-label', t(angle ? 'game.angle' : 'input.key') + ': ' + item.button.textContent);
    }
  }
  translate();
  return { translate };
}
