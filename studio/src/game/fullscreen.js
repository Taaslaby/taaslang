// Grow the existing stage, never clone the canvas or start another game.
// If the browser disallows Fullscreen, the exact same layout fills the tab.
export function mountStageSize({ card, button, run, stop, t }) {
  const home = run.parentElement;
  const slot = card.querySelector('.stage-actions');
  const canvas = card.querySelector('#stage-canvas');
  const panels = document.querySelectorAll('.topbar, .editor-pane, .inspect-card');
  let expanded = false;

  function label() {
    button.title = t(expanded ? 'restoreStage' : 'expandStage');
    button.setAttribute('aria-label', button.title);
    button.setAttribute('aria-pressed', String(expanded));
  }

  function display(on) {
    if (expanded === on) return;
    expanded = on;
    card.classList.toggle('is-expanded', on);
    document.body.classList.toggle('stage-expanded', on);
    // Keep the original controls, keyboard handlers and Run/Stop state.
    (on ? slot : home).prepend(run, stop);
    for (const panel of panels) panel.inert = on;
    label();
    (on ? canvas : button).focus({ preventScroll: true });
  }

  function close() {
    if (document.fullscreenElement === card) {
      document.exitFullscreen().catch(() => display(document.fullscreenElement === card));
    } else {
      display(false);
    }
  }

  button.addEventListener('click', async () => {
    if (expanded) return close();
    if (document.fullscreenEnabled && card.requestFullscreen) {
      try {
        await card.requestFullscreen();
        return;
      } catch {
        // Embedded browsers can expose the API but reject the request.
      }
    }
    display(true);
  });
  document.addEventListener('fullscreenchange', () => display(document.fullscreenElement === card));
  window.addEventListener('keydown', event => {
    if (expanded && event.key === 'Escape') close();
  });
  label();
  return { close, label };
}
