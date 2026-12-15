// One copy of the generated text and the log. Hover/focus expose a
// temporary view; pressing the handle pins it. Neither changes Blockly size.
export function mountDock() {
  const root = document.getElementById('workspace-dock');
  const controls = [...root.querySelectorAll('[data-tab]')];
  const copy = document.getElementById('btn-copy');
  const close = document.getElementById('dock-close');
  let active, pinned = false, restoring = false, previewTimer, fromPointer = false;

  function show(tab, pin = true, hover = false) {
    clearTimeout(previewTimer);
    fromPointer = hover;
    active = tab;
    pinned = Boolean(tab && pin);
    root.dataset.mode = !active ? 'closed' : pinned ? 'pinned' : 'peek';
    for (const button of controls) {
      const current = button.dataset.tab === active;
      button.setAttribute('aria-expanded', String(current));
      button.setAttribute('aria-pressed', String(current && pinned));
      const panel = document.getElementById(button.getAttribute('aria-controls'));
      panel.hidden = !current;
      panel.classList.toggle('is-active', current);
    }
    copy.hidden = tab !== 'code';
    close.hidden = !active;
  }
  function dismiss(restore = false) {
    const opener = controls.find(b => b.dataset.tab === active);
    show();
    if (restore && opener) {
      restoring = true;
      opener.focus({ preventScroll: true });
      restoring = false;
    }
  }
  for (const button of controls) {
    const tab = button.dataset.tab;
    button.addEventListener('pointerenter', event => {
      if (pinned || event.pointerType !== 'mouse' || event.buttons) return;
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => {
        if (!pinned && button.matches(':hover') && (!active || !root.matches(':focus-within'))) {
          show(tab, false, true);
        }
      }, 160);
    });
    button.addEventListener('pointerleave', () => clearTimeout(previewTimer));
    button.addEventListener('focus', () => {
      if (!restoring && !pinned) show(tab, false);
    });
    button.addEventListener('click', () => {
      if (pinned && active === tab) dismiss();
      else show(tab);
    });
  }
  // The actual panels are children of the dock. Crossing the edge from
  // a handle to the text is not a pointerleave, even on a diagonal path.
  root.addEventListener('pointerleave', () => {
    clearTimeout(previewTimer);
    if (!pinned && (fromPointer || !root.matches(':focus-within'))) dismiss();
  });
  root.addEventListener('focusin', () => { fromPointer = false; });
  root.addEventListener('focusout', event => {
    if (!pinned && !root.contains(event.relatedTarget) && !root.matches(':hover')) dismiss();
  });
  close.addEventListener('click', () => dismiss(true));
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.defaultPrevented || !active) return;
    if (document.body.classList.contains('stage-expanded') || document.querySelector('[aria-modal="true"]')) return;
    const inside = root.contains(event.target);
    if (!inside && event.target.closest?.('input,textarea,select,[contenteditable=true],.blocklyWidgetDiv,.disclosure')) return;
    dismiss(inside);
    if (inside) event.preventDefault();
  });
  document.querySelector('[data-tab=scene]').addEventListener('click', () => {
    dismiss();
    const tree = document.getElementById('scene-tree');
    const buttons = [...tree.querySelectorAll('button')].filter(b => !b.closest('[hidden]'));
    const target = buttons.find(b => b.hasAttribute('aria-current')) ??
      buttons.find(b => b.getAttribute('aria-pressed') === 'true') ?? buttons[0];
    target?.focus({ preventScroll: true });
  });
  show();
  return { show, dismiss, leavePreview() { if (!pinned) dismiss(); } };
}
