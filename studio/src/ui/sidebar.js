// Scene and assets use the same scrollable space. Keep the two panes mounted
// so tree expansion, scroll offsets and the asset registry retain their state.
export function mountSidebar() {
  const tabs = [...document.querySelectorAll('#sidebar-tabs [role="tab"]')];
  let active;
  function show(name, focus = false) {
    active = name;
    for (const tab of tabs) {
      const current = tab.dataset.tab === active;
      tab.tabIndex = current ? 0 : -1;
      tab.classList.toggle('is-active', current);
      tab.setAttribute('aria-selected', String(current));
      const panel = document.getElementById(tab.getAttribute('aria-controls'));
      panel.hidden = !current;
      panel.classList.toggle('is-active', current);
      if (current && focus) tab.focus({ preventScroll: true });
    }
  }
  for (const [i, tab] of tabs.entries()) {
    tab.addEventListener('click', () => show(tab.dataset.tab));
    tab.addEventListener('keydown', event => {
      const next = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i + tabs.length - 1) % tabs.length,
        Home: 0, End: tabs.length - 1 }[event.key];
      if (next == null) return;
      event.preventDefault();
      show(tabs[next].dataset.tab, true);
    });
  }
  show('scene');
  return { show };
}
