import { LIBRARY, libraryExample, libraryModuleOf, libraryStyles } from './library.js';
import { composeToolbox, enableLibrary, libraryEnabled } from './toolbox.js';

const KEY = 'taas.library';

// A module is switched on from this menu, or automatically when an opened
// project already uses its blocks. Turning it off never deletes blocks.
export function mountLibraryMenu({ workspace, toolbox, t, toast, isBusy, open }) {
  const menu = document.getElementById('library-menu');
  const list = document.getElementById('library-list');
  const style = document.createElement('style');
  style.id = 'library-style';
  style.textContent = libraryStyles();
  document.head.append(style);
  const say = pair => document.documentElement.lang === 'ru' ? pair.ru : pair.sah;
  const inUse = module => workspace.getAllBlocks(false).some(block => libraryModuleOf(block.type) === module);

  try {
    for (const id of JSON.parse(localStorage.getItem(KEY) ?? '[]')) {
      if (LIBRARY.some(module => module.id === id)) enableLibrary(id, true);
    }
  } catch { /* a damaged preference only resets the menu */ }

  function remember() {
    try {
      localStorage.setItem(KEY, JSON.stringify(LIBRARY.filter(m => libraryEnabled(m.id)).map(m => m.id)));
    } catch { /* private mode */ }
  }

  function show() {
    workspace.updateToolbox(composeToolbox(toolbox));
    render();
  }

  function render() {
    menu.querySelector('summary').textContent = t('libraryTitle');
    list.replaceChildren(...LIBRARY.flatMap(module => {
      const item = document.createElement('button');
      item.type = 'button';
      item.className = 'ui-btn ui-btn--quiet library-item';
      item.dataset.library = module.id;
      item.setAttribute('role', 'menuitemcheckbox');
      item.setAttribute('aria-checked', String(libraryEnabled(module.id)));
      const icon = document.createElement('img');
      icon.alt = '';
      icon.width = icon.height = 28;
      icon.src = 'data:image/svg+xml,' + encodeURIComponent(module.icon);
      icon.style.background = module.colour;
      const label = document.createElement('span');
      const title = document.createElement('strong');
      title.textContent = say(module.title);
      const about = document.createElement('small');
      about.textContent = say(module.about);
      label.append(title, about);
      item.append(icon, label);
      item.title = module.name + ' v' + module.version + ' · ' + say(module.about);
      item.addEventListener('click', () => {
        if (isBusy()) return;
        const on = !libraryEnabled(module.id);
        if (!on && inUse(module)) return toast(t('libraryInUse'));
        enableLibrary(module.id, on);
        remember();
        show();
      });
      if (!module.example || !open) return [item];
      // A ready program made of this module's blocks.
      const demo = document.createElement('button');
      demo.type = 'button';
      demo.className = 'ui-btn ui-btn--compact library-example';
      demo.dataset.libraryExample = module.id;
      demo.textContent = t('libraryExample');
      demo.title = t('libraryExampleTip');
      demo.addEventListener('click', () => {
        if (isBusy()) return;
        menu.open = false;
        open(libraryExample(module));
      });
      return [item, demo];
    }));
  }

  // Opening a project that uses a module reveals its category.
  function sync() {
    let changed = false;
    for (const module of LIBRARY) {
      if (!libraryEnabled(module.id) && inUse(module)) changed = enableLibrary(module.id, true) || changed;
    }
    if (changed) {
      remember();
      show();
    }
  }

  let queued = false;
  workspace.addChangeListener(event => {
    if (event.isUiEvent || queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; sync(); });
  });
  menu.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || !menu.open) return;
    event.preventDefault();
    menu.open = false;
    menu.firstElementChild.focus();
  });
  document.addEventListener('pointerdown', event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });

  if (LIBRARY.some(module => libraryEnabled(module.id))) show();
  else render();
  sync();
  return { translate: show, sync };
}
