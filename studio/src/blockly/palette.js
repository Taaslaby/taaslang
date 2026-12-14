// Keep Blockly responsible for focus, selection, dragging and flyout closing.
// The catalogue itself stays data-only: labels exist only in the rendered copy.
export function labelledToolbox(toolbox) {
  return {
    ...toolbox,
    contents: toolbox.contents.map(category => ({
      ...category,
      cssconfig: category.cssconfig ?? { icon: 'taas-icon-module' },
      contents: [{ kind: 'label', text: category.name }, ...category.contents],
    })),
  };
}

export function mountPalette(root, workspace) {
  const rail = root.querySelector('.blocklyToolbox');
  const flyout = root.querySelector('.blocklyToolboxFlyout');
  const rows = () => [...rail.querySelectorAll('[role="treeitem"]')];
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let selection;
  let reveal;

  function cancelReveal() {
    reveal?.cancel();
    reveal = undefined;
  }

  reducedMotion.addEventListener('change', event => {
    if (event.matches) cancelReveal();
  });

  function centerTitle() {
    // Adjust only the native label, never a block or the workspace scroll.
    const title = flyout.querySelector('.blocklyFlyoutLabel text');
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
    for (const row of items) {
      row.title = row.querySelector('.blocklyToolboxCategoryLabel')?.textContent ?? '';
      row.tabIndex = row === (active || items[0]) ? 0 : -1;
    }
    const changed = selection !== active;
    selection = active;
    if (changed) cancelReveal();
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
  root.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !workspace.getToolbox().getSelectedItem()) return;
    cancelReveal();
    workspace.getToolbox().clearSelection();
    event.preventDefault();
    event.stopPropagation();
  }, true);
}
