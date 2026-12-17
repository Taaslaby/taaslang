// Independent disclosures, not an ARIA menubar. Buttons keep native
// Tab/Shift+Tab and Enter/Space; arrows are optional navigation shortcuts.
export function mountTopbar({ t, open, edits, files }) {
  const root = document.querySelector('.topbar-menus');
  const buttons = [...root.querySelectorAll('button[aria-controls]')];
  const edit = document.getElementById('btn-edit');
  const editBox = edit.parentElement;
  const actions = [...editBox.querySelectorAll('button[data-edit]')];
  const label = document.getElementById('edit-target');
  let current;
  const panel = button => document.getElementById(button.getAttribute('aria-controls'));
  const onMac = /Mac|iPad|iPhone/.test(navigator.platform);
  if (onMac) {
    document.querySelector('#btn-save-project kbd').textContent = '⌘S';
    for (const action of actions) {
      const hint = action.querySelector('kbd');
      hint.textContent = hint.textContent.replace('Ctrl+Y · ', '').replaceAll('Ctrl+', '⌘');
    }
  }

  function refresh() {
    if (current !== edit) return;
    label.textContent = edits.label() || t('editChoose');
    for (const action of actions) action.disabled = !edits.enabled(action.dataset.edit);
  }
  function fit() {
    if (!current) return;
    const drop = panel(current);
    const anchor = current.getBoundingClientRect();
    const shift = Math.min(0, document.documentElement.clientWidth - anchor.left - drop.offsetWidth - 10);
    drop.style.setProperty('--drop-shift', shift + 'px');
    drop.style.setProperty('--drop-height', (innerHeight - drop.getBoundingClientRect().top - 12) + 'px');
  }
  function close(restore = false) {
    if (!current) return;
    const previous = current;
    current = null;
    panel(previous).hidden = true;
    previous.setAttribute('aria-expanded', 'false');
    if (restore) previous.focus({ preventScroll: true });
  }
  function show(button) {
    close();
    current = button;
    document.dispatchEvent(new Event('taas:topbar-open'));
    button.setAttribute('aria-expanded', 'true');
    const drop = panel(button);
    drop.hidden = false;
    drop.scrollTop = 0;
    refresh();
    fit();
  }

  for (const button of buttons) {
    button.addEventListener('click', () => current === button ? close(true) : show(button));
    const drop = panel(button);
    drop.addEventListener('click', event => {
      const row = event.target.closest('button');
      if (current !== button || !row || row.disabled) return;
      close(true);
      if (button === edit) edits.run(row.dataset.edit, event);
      else if (row.dataset.file) files.command(row.dataset.file);
      else if (row.dataset.preset) open(row.dataset.preset, undefined, undefined, button);
    });
  }

  // Capture before the focus change: Blockly clears its selection on blur.
  document.addEventListener('pointerdown', event => {
    if (current && !current.parentElement.contains(event.target)) close();
    if (!editBox.contains(event.target)) edits.forget();
    else if (!editBox.contains(document.activeElement)) edits.capture();
  }, true);
  document.addEventListener('focusout', event => {
    if (event.target.closest('#blockly-div') && event.relatedTarget &&
        !event.target.matches('input,textarea,select') && !event.target.isContentEditable) edits.capture();
  }, true);
  document.addEventListener('focusin', event => {
    if (current && !current.parentElement.contains(event.target)) close();
  });
  document.addEventListener('taas:popup-open', () => close());
  window.addEventListener('blur', () => close());
  window.addEventListener('resize', fit);

  document.addEventListener('keydown', event => {
    if (event.code !== 'KeyS' || !(event.ctrlKey || event.metaKey) ||
        event.altKey || event.shiftKey || event.isComposing || event.defaultPrevented ||
        document.documentElement.hasAttribute('data-ui-blocked') ||
        event.target.matches('input, textarea, select') || event.target.isContentEditable) return;
    event.preventDefault();
    event.stopPropagation();
    close(true);
    if (!event.repeat) files.command('save');
  }, true);

  root.addEventListener('keydown', event => {
    const trigger = event.target.closest('.disclosure')?.querySelector('[aria-controls]');
    if (!trigger) return;
    const { key, code, ctrlKey, metaKey, shiftKey, altKey } = event;
    if (trigger === edit && !altKey && window.getSelection()?.isCollapsed) {
      const names = { KeyZ: shiftKey ? 'redo' : 'undo', KeyY: ctrlKey && 'redo',
        KeyX: 'cut', KeyC: 'copy', KeyV: 'paste' };
      const name = ctrlKey || metaKey ? (!shiftKey || code === 'KeyZ') && names[code] :
        current && code === 'Delete' && 'delete';
      if (name && edits.enabled(name)) {
        event.preventDefault();
        event.stopPropagation();
        close(true);
        edits.run(name, event);
        return;
      }
    }
    if (current) event.stopPropagation();
    if (key === 'Escape' && current) {
      event.preventDefault();
      close(true);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key) || ctrlKey || metaKey || altKey) return;
    event.preventDefault();
    event.stopPropagation();
    if (!current) show(trigger);
    const rows = [...panel(trigger).querySelectorAll('button:enabled')];
    if (!rows.length) return;
    const index = rows.indexOf(event.target);
    const last = rows.length - 1;
    const next = key === 'Home' ? 0 : key === 'End' ? last :
      key === 'ArrowUp' ? (index <= 0 ? last : index - 1) : (index + 1) % rows.length;
    rows[next].focus();
  });
  return { refresh };
}
