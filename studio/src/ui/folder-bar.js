// Horizontal folder tab strip above the Blockly canvas.
// Filters visible top-level stacks without ever altering generated .taas code.
import {
  MAX_FOLDERS,
  activeFolderOf,
  assignBlockToFolder,
  deleteFolder,
  folderCounts,
  foldersOf,
  onFolderViewChange,
  promptFolderDialog,
  setActiveFolder,
} from '../blockly/folders.js';

export const SCRIPT_DRAG_MIME = 'application/x-taas-script';

export function mountFolderBar({ B, workspace, t }) {
  const bar = document.getElementById('folder-bar');
  if (!bar) return { render() {}, translate() {} };

  let lastSig = '';
  let locked = false;

  function makeTab({ id, label, count, color = '', editable = false, active = false }) {
    const wrap = document.createElement('div');
    wrap.className = 'folder-tab-wrap' + (active ? ' is-active' : '');
    wrap.dataset.folderTarget = id;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.role = 'tab';
    btn.className = 'folder-tab' + (active ? ' is-active' : '');
    btn.dataset.folder = id;
    btn.setAttribute('aria-selected', String(active));
    btn.tabIndex = active ? 0 : -1;
    btn.title = label;

    if (color) {
      const dot = document.createElement('span');
      dot.className = 'folder-dot';
      dot.style.setProperty('--folder-color', color);
      dot.setAttribute('aria-hidden', 'true');
      btn.append(dot);
    }

    const nameEl = document.createElement('span');
    nameEl.className = 'folder-name';
    nameEl.textContent = label;
    btn.append(nameEl);

    const badge = document.createElement('span');
    badge.className = 'folder-count';
    badge.textContent = String(count);
    btn.append(badge);

    wrap.append(btn);

    if (editable) {
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'folder-edit';
      edit.dataset.folderEdit = id;
      edit.title = t('folderEditTip');
      edit.setAttribute('aria-label', t('folderEditTip') + ': ' + label);
      edit.textContent = '✎';
      wrap.append(edit);
    }
    return wrap;
  }

  function render(force = false) {
    const data = foldersOf(workspace);
    const active = activeFolderOf(workspace);
    const { total, unfiled, counts } = folderCounts(workspace);
    const sig = JSON.stringify([data.items, active, total, unfiled, counts, t('folderAll'), t('folderNewBtn'), locked]);
    if (sig === lastSig && !force) return;
    lastSig = sig;

    const frag = document.createDocumentFragment();
    frag.append(makeTab({
      id: 'all',
      label: t('folderAll'),
      count: total,
      active: active === 'all',
    }));

    for (const folder of data.items) {
      frag.append(makeTab({
        id: folder.id,
        label: folder.name,
        count: counts[folder.id] ?? 0,
        color: folder.color,
        editable: true,
        active: active === folder.id,
      }));
    }

    if (data.items.length && (unfiled > 0 || active === 'unfiled')) {
      frag.append(makeTab({
        id: 'unfiled',
        label: t('folderUnfiled'),
        count: unfiled,
        active: active === 'unfiled',
      }));
    }

    const add = document.createElement('button');
    add.type = 'button';
    add.id = 'btn-add-folder';
    add.className = 'ui-btn ui-btn--compact ui-btn--quiet folder-add-btn';
    add.textContent = t('folderNewBtn');
    add.title = t('folderCreateTitle');
    add.disabled = locked || data.items.length >= MAX_FOLDERS;
    frag.append(add);

    bar.replaceChildren(frag);
    bar.setAttribute('aria-label', t('foldersAria'));
  }

  async function editFolderById(folderId, opener) {
    if (locked) return;
    const folder = foldersOf(workspace).items.find(f => f.id === folderId);
    if (!folder) return;
    await promptFolderDialog(B, workspace, t, {
      folder,
      opener,
      onDelete(f) {
        deleteFolder(B, workspace, f.id);
      },
    });
  }

  bar.addEventListener('click', async event => {
    if (locked) return;
    const addBtn = event.target.closest('#btn-add-folder');
    if (addBtn) {
      const created = await promptFolderDialog(B, workspace, t, { opener: addBtn });
      if (created) setActiveFolder(workspace, created.id, false);
      return;
    }
    const editBtn = event.target.closest('[data-folder-edit]');
    if (editBtn) {
      await editFolderById(editBtn.dataset.folderEdit, editBtn);
      return;
    }
    const tab = event.target.closest('[data-folder]');
    if (tab) {
      setActiveFolder(workspace, tab.dataset.folder, true);
    }
  });

  bar.addEventListener('dblclick', event => {
    if (locked) return;
    const tab = event.target.closest('[data-folder]');
    const id = tab?.dataset.folder;
    if (id && id !== 'all' && id !== 'unfiled') {
      editFolderById(id, tab);
    }
  });

  bar.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const tabs = [...bar.querySelectorAll('[role="tab"]')];
    const index = tabs.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? tabs.length - 1
      : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
    const target = tabs[next];
    if (target) {
      target.focus();
      setActiveFolder(workspace, target.dataset.folder, true);
    }
  });

  // Accept scripts dragged from the right-hand Scene Tree onto any folder tab.
  const dropWrap = event => {
    const wrap = event.target.closest?.('[data-folder-target]');
    const id = wrap?.dataset.folderTarget;
    if (!id || id === 'all') return null;
    return { wrap, id };
  };
  let overWrap = null;
  const clearOver = () => {
    overWrap?.classList.remove('is-drop-target');
    overWrap = null;
  };
  bar.addEventListener('dragover', event => {
    if (locked) return;
    if (!event.dataTransfer?.types?.includes(SCRIPT_DRAG_MIME)) return;
    const hit = dropWrap(event);
    if (!hit) return clearOver();
    event.preventDefault();
    event.dataTransfer.dropEffect = 'move';
    if (overWrap !== hit.wrap) {
      clearOver();
      overWrap = hit.wrap;
      overWrap.classList.add('is-drop-target');
    }
  });
  bar.addEventListener('dragleave', event => {
    if (overWrap && !overWrap.contains(event.relatedTarget)) clearOver();
  });
  bar.addEventListener('drop', event => {
    const hit = dropWrap(event);
    clearOver();
    if (locked || !hit) return;
    const blockId = event.dataTransfer?.getData(SCRIPT_DRAG_MIME);
    if (!blockId) return;
    event.preventDefault();
    assignBlockToFolder(B, workspace, blockId, hit.id === 'unfiled' ? null : hit.id);
  });

  onFolderViewChange(workspace, () => render(false));
  render(true);

  return {
    render: () => render(true),
    translate: () => render(true),
    running(on) {
      locked = !!on;
      render(false);
    },
  };
}
