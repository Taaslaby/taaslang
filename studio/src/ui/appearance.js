// Loaded synchronously before styles so a saved choice is applied on the
// very first paint. Projects and VM state never read this preference.
(() => {
  const root = document.documentElement;
  const key = 'taas.studio.appearance';
  const normal = choice => choice === 'dark' ? 'dark' : 'light';
  let choice;
  try { choice = localStorage.getItem(key); } catch { /* private browsing */ }
  root.dataset.appearance = normal(choice);

  document.addEventListener('DOMContentLoaded', () => {
    const control = document.getElementById('studio-appearance');
    if (!control) return;
    control.value = root.dataset.appearance;
    control.addEventListener('change', () => {
      const mode = normal(control.value);
      if (mode === root.dataset.appearance) return;
      root.dataset.appearance = mode;
      try { localStorage.setItem(key, mode); } catch { /* choice still applies on this page */ }
      document.dispatchEvent(new Event('taas:appearance'));
    });
  }, { once: true });
})();
