import { SCRIPT_DRAG_MIME } from './folder-bar.js';

// A view of the existing workspace, not a second store. Nested lists and
// real buttons keep Tab/Enter, native focus and screen reader semantics.
export function mountSceneTree({ t, icon, choose, reveal, reparent, openFolder, moveToFolder, createFolder }) {
  const root = document.getElementById('scene-tree');
  let signature, owner, script;
  const collapsed = new Set(); // This project's view only. Never written to workspace.scene.
  const panel = document.getElementById('panel-scene');
  function element(tag, name, text) {
    const node = document.createElement(tag);
    if (name) node.className = name;
    if (text) node.textContent = text;
    return node;
  }
  function entry(parent, text, key, value, picture) {
    const row = element('li');
    const button = element('button', 'ui-btn ui-btn--panel ui-btn--compact');
    button.type = 'button';
    button.title = text;
    button.dataset[key] = value;
    if (picture) button.append(icon(picture));
    button.append(element('span', null, text));
    row.append(button);
    parent.append(row);
    return row;
  }

  function expand(button, open) {
    document.getElementById(button.getAttribute('aria-controls')).hidden = !open;
    button.setAttribute('aria-expanded', String(open));
    if (open) collapsed.delete(button.dataset.group);
    else collapsed.add(button.dataset.group);
  }
  function group(parent, key, title, rows, heading = parent) {
    if (!rows.length) return;
    const toggle = element('button', 'ui-btn ui-btn--panel ui-btn--compact tree-toggle');
    toggle.type = 'button';
    toggle.dataset.group = key;
    toggle.textContent = title + ' · ' + rows.length;
    const actor = heading.querySelector('[data-tree-owner]');
    if (actor) toggle.setAttribute('aria-label', actor.title + ': ' + toggle.textContent);
    const list = element('ul', actor ? 'tree-scripts' : 'tree-shared');
    list.id = 'scripts-' + key;
    list.hidden = collapsed.has(key);
    toggle.setAttribute('aria-controls', list.id);
    toggle.setAttribute('aria-expanded', String(!list.hidden));
    heading.append(toggle);
    for (const row of rows) {
      const button = entry(list, row.label, 'treeBlock', row.id).firstElementChild;
      button.draggable = true;
      if (row.folderName && !key.startsWith('folder-')) {
        const chip = element('span', 'tree-folder-badge', row.folderName);
        chip.style.setProperty('--folder-color', row.folderColor);
        button.append(chip);
      }
      if (!row.warning) continue;
      button.dataset.orphan = 'true';
      button.title = row.warning;
      button.setAttribute('aria-label', row.label + '. ' + row.warning);
    }
    parent.append(list);
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || root.inert) return;
    if (button.dataset.treeNewFolder) createFolder?.(button);
    else if (button.dataset.group) expand(button, button.getAttribute('aria-expanded') !== 'true');
    else if (button.dataset.treeFolder) openFolder?.(button.dataset.treeFolder);
    else if (button.dataset.treeBlock) reveal(button.dataset.treeBlock);
    else choose(Number(button.dataset.treeOwner));
  });
  // Scene objects can be dragged onto another object (child) or onto the
  // list heading (root). Scripts can be dragged onto folders (in tree or bar).
  let dragged, draggedScript;
  root.addEventListener('dragstart', event => {
    const scriptBtn = event.target.closest?.('[data-tree-block][draggable="true"]');
    if (scriptBtn && !root.inert) {
      draggedScript = scriptBtn.dataset.treeBlock;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(SCRIPT_DRAG_MIME, draggedScript);
      event.dataTransfer.setData('text/plain', draggedScript);
      return;
    }
    const button = event.target.closest?.('[data-tree-owner][draggable="true"]');
    if (!button || root.inert) return event.preventDefault();
    dragged = Number(button.dataset.treeOwner);
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', String(dragged));
  });
  const target = event => event.target.closest?.('[data-tree-owner][draggable="true"], .tree-heading');
  const folderDropTarget = event => event.target.closest?.('[data-tree-folder-drop]');
  let overFolderEl = null;
  const clearOverFolder = () => {
    overFolderEl?.classList.remove('is-drop-target');
    overFolderEl = null;
  };
  root.addEventListener('dragover', event => {
    if (draggedScript || event.dataTransfer?.types?.includes(SCRIPT_DRAG_MIME)) {
      const fHit = folderDropTarget(event);
      if (fHit) {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (overFolderEl !== fHit) {
          clearOverFolder();
          overFolderEl = fHit;
          overFolderEl.classList.add('is-drop-target');
        }
        return;
      }
      clearOverFolder();
    }
    if (dragged != null && target(event)) event.preventDefault();
  });
  root.addEventListener('dragleave', event => {
    if (overFolderEl && !overFolderEl.contains(event.relatedTarget)) clearOverFolder();
  });
  root.addEventListener('drop', event => {
    const fHit = folderDropTarget(event);
    clearOverFolder();
    const bid = draggedScript || event.dataTransfer?.getData(SCRIPT_DRAG_MIME);
    if (bid && fHit) {
      event.preventDefault();
      const fid = fHit.dataset.treeFolderDrop;
      moveToFolder?.(bid, fid === 'unfiled' ? null : fid);
      draggedScript = undefined;
      return;
    }
    const into = target(event);
    if (dragged == null || !into) return;
    event.preventDefault();
    const parent = into.dataset.treeOwner ? Number(into.dataset.treeOwner) : 0;
    if (parent !== dragged) reparent?.(dragged, parent);
    dragged = undefined;
  });
  root.addEventListener('dragend', () => { dragged = undefined; draggedScript = undefined; clearOverFolder(); });

  root.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = [...root.querySelectorAll('button')].filter(b => !b.closest('[hidden]'));
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      index + (event.key === 'ArrowDown' ? 1 : -1);
    buttons[next]?.focus();
  });

  function select(id, blockId, reveal = false) {
    owner = id;
    script = blockId;
    let active;
    for (const button of root.querySelectorAll('[data-tree-owner], [data-tree-block]')) {
      const actor = button.hasAttribute('data-tree-owner');
      const current = actor ? Number(button.dataset.treeOwner) === id : button.dataset.treeBlock === blockId;
      button.classList.toggle('is-active', current);
      if (actor) button.setAttribute('aria-pressed', String(current));
      else if (current) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
      if (current && (!actor || !blockId)) active = button;
    }
    if (!active || !reveal) return;
    // Only the script list folds. A child actor never disappears into a
    // parent's scripts. Scroll this list, not the page or the Blockly field.
    const list = blockId && active.closest('ul');
    if (list?.hidden) expand(root.querySelector('[aria-controls="' + list.id + '"]'), true);
    const bounds = panel.getBoundingClientRect(), rect = active.getBoundingClientRect();
    if (rect.top < bounds.top) panel.scrollTop += rect.top - bounds.top;
    else if (rect.bottom > bounds.bottom) panel.scrollTop += rect.bottom - bounds.bottom;
  }

  function update(items, scripts, reset = false, folders = []) {
    // Movement and most field edits don't change this outline. Never rebuild it
    // on selection, a pointermove, or a runtime frame.
    const next = JSON.stringify([items, scripts, folders, t('spriteList'), t('foldersHeading')]);
    if (signature === next && !reset) return;
    signature = next;
    if (reset) collapsed.clear();
    root.setAttribute('aria-label', t('tabScene'));
    const children = document.createDocumentFragment();
    if (folders.length) {
      const box = element('li', 'tree-folders');
      const head = element('div', 'tree-folders-head');
      head.append(element('span', 'tree-heading', t('foldersHeading') + ' · ' + folders.length));
      if (createFolder) {
        const addBtn = element('button', 'ui-btn ui-btn--panel ui-btn--compact tree-folder-add', '+');
        addBtn.type = 'button';
        addBtn.dataset.treeNewFolder = 'true';
        addBtn.title = t('folderCreateTitle');
        addBtn.setAttribute('aria-label', t('folderCreateTitle'));
        head.append(addBtn);
      }
      box.append(head);
      const list = element('ul', 'tree-folder-list');
      for (const f of folders) {
        const node = element('li', 'tree-folder-node');
        node.dataset.treeFolderDrop = f.id;
        const line = element('div', 'tree-line tree-folder-line');
        const btn = element('button', 'ui-btn ui-btn--panel ui-btn--compact tree-folder-btn');
        btn.type = 'button';
        btn.dataset.treeFolder = f.id;
        btn.title = f.name;
        const dot = element('span', 'folder-dot');
        dot.style.setProperty('--folder-color', f.color);
        btn.append(dot, element('span', null, f.name));
        line.append(btn);
        node.append(line);
        const fRows = scripts.filter(s => s.folder === f.id);
        if (fRows.length) {
          group(node, 'folder-' + f.id, t('scopeScripts'), fRows, line);
        } else {
          line.append(element('span', 'tree-folder-empty', '0'));
        }
        list.append(node);
      }
      const unfiledRows = scripts.filter(s => !s.folder);
      if (unfiledRows.length) {
        const unode = element('li', 'tree-folder-node');
        unode.dataset.treeFolderDrop = 'unfiled';
        const uline = element('div', 'tree-line tree-folder-line');
        const ubtn = element('button', 'ui-btn ui-btn--panel ui-btn--compact tree-folder-btn');
        ubtn.type = 'button';
        ubtn.dataset.treeFolder = 'unfiled';
        ubtn.append(element('span', null, t('folderUnfiled')));
        uline.append(ubtn);
        unode.append(uline);
        group(unode, 'folder-unfiled', t('scopeScripts'), unfiledRows, uline);
        list.append(unode);
      }
      box.append(list);
      children.append(box);
    }
    for (const key of ['scene', 'orphans']) {
      const rows = scripts.filter(s => s.group === key);
      if (!rows.length) continue;
      const shared = element('li', 'tree-common');
      group(shared, key, key === 'scene' ? t('spriteMain') : '⚠ ' + t('scopeMissing'), rows);
      children.append(shared);
    }
    if (items.length) {
      const actors = element('li'), sprites = element('ul');
      actors.append(element('div', 'tree-heading', t('spriteList') + ' · ' + items.length), sprites);
      const nodes = new Map();
      // Children are listed under their parent; roots and blocks-only objects at the top.
      const known = new Set(items.map(o => o.id));
      const parentOf = o => known.has(o.parent) ? o.parent : 0;
      const ordered = [], visit = p => items.filter(o => parentOf(o) === p)
        .forEach(o => { ordered.push(o); visit(o.id); });
      visit(0);
      for (const actor of ordered) {
        const parent = parentOf(actor) ? nodes.get(actor.parent)?.querySelector(':scope > .tree-children') : null;
        const node = entry(parent ?? sprites, actor.label, 'treeOwner', actor.id, actor);
        const button = node.querySelector('button');
        button.dataset.spriteId = String(actor.id);
        button.setAttribute('aria-label', actor.label);
        const line = element('div', 'tree-line');
        line.append(button);
        node.append(line);
        if (actor.scene) {
          button.draggable = true;
          button.dataset.scene = 'true';
        }
        group(node, String(actor.id), t('scopeScripts'), scripts.filter(s => s.owner === actor.id), line);
        node.append(element('ul', 'tree-children'));
        nodes.set(actor.id, node);
      }
      for (const list of sprites.querySelectorAll('.tree-children:empty')) list.remove();
      children.append(actors);
    } else if (!scripts.length) {
      children.append(element('li', 'tree-empty', t('noSprites')));
    }
    root.replaceChildren(children);
    select(owner, script);
  }

  return { update, select, running(on) { root.inert = on; } };
}
