// Script folders for TaasLang Studio: keeps large workspaces tidy without
// altering generated .taas code. Stored beside "blocks" and "scene" in the
// workspace state, so Undo/Redo, drafts and .taasbundle v1/v2/v3 preserve it.
import { askPopup } from '../ui/popup.js';

export const FOLDER_COLORS = Object.freeze([
  '#2d7dd2', '#2e9d68', '#d99b1e', '#d94f45', '#7c4dab', '#0e7490',
]);
export const MAX_FOLDERS = 32;
export const MAX_FOLDER_NAME = 40;
const FOLDER_ID_RE = /^f[a-z0-9_-]{1,24}$/;
const HEX_RE = /^#[0-9a-f]{6}$/;

const store = new WeakMap();
const activeViews = new WeakMap();
const viewListeners = new WeakMap();
const owner = ws => ws?.targetWorkspace ?? ws;

export const emptyFolders = () => ({ items: [], map: {} });
export const foldersOf = ws => store.get(owner(ws)) ?? emptyFolders();
export const activeFolderOf = ws => activeViews.get(owner(ws)) ?? 'all';

const fmt = (t, key, vars = {}) => String(t(key)).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

function record(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

/** Validate and normalize a folders structure. Throws on corrupt input. */
export function checkFolders(raw, allowedBlockIds = null) {
  if (!record(raw)) throw new Error('Invalid folders');
  for (const key of Object.keys(raw)) {
    if (key !== 'items' && key !== 'map') throw new Error('Unknown folders field');
  }
  if (!Array.isArray(raw.items) || raw.items.length > MAX_FOLDERS) throw new Error('Invalid folder list');
  const seen = new Set();
  const items = [];
  for (const item of raw.items) {
    if (!record(item)) throw new Error('Invalid folder item');
    for (const key of Object.keys(item)) {
      if (!['id', 'name', 'color'].includes(key)) throw new Error('Unknown folder item field');
    }
    if (typeof item.id !== 'string' || !FOLDER_ID_RE.test(item.id) || seen.has(item.id)) {
      throw new Error('Invalid folder id');
    }
    if (typeof item.name !== 'string') throw new Error('Invalid folder name');
    const name = item.name.trim();
    if (!name || name.length > MAX_FOLDER_NAME) throw new Error('Invalid folder name length');
    const color = typeof item.color === 'string' ? item.color.toLowerCase() : FOLDER_COLORS[0];
    if (!HEX_RE.test(color)) throw new Error('Invalid folder color');
    seen.add(item.id);
    items.push({ id: item.id, name, color });
  }
  const map = {};
  if (raw.map !== undefined) {
    if (!record(raw.map)) throw new Error('Invalid folder map');
    const entries = Object.entries(raw.map);
    if (entries.length > 512) throw new Error('Too many folder assignments');
    for (const [blockId, folderId] of entries) {
      if (typeof blockId !== 'string' || !blockId || blockId.length > 128 ||
          /[\s\x00-\x1f"'<>]/.test(blockId) || Object.hasOwn(Object.prototype, blockId)) {
        throw new Error('Invalid block id in folder map');
      }
      if (typeof folderId !== 'string' || !seen.has(folderId)) {
        throw new Error('Unknown folder id in folder map');
      }
      if (allowedBlockIds && !allowedBlockIds.has(blockId)) {
        throw new Error('Unknown block id in folder map');
      }
      map[blockId] = folderId;
    }
  }
  return { items, map };
}

function notify(workspace) {
  const ws = owner(workspace);
  const set = viewListeners.get(ws);
  if (!set) return;
  for (const fn of set) fn();
}

export function onFolderViewChange(workspace, listener) {
  const ws = owner(workspace);
  let set = viewListeners.get(ws);
  if (!set) {
    set = new Set();
    viewListeners.set(ws, set);
  }
  set.add(listener);
  return () => set.delete(listener);
}

let FoldersChange;

/** Register the workspace serializer and undoable change event once per Blockly. */
export function registerFolders(B) {
  if (FoldersChange) return;
  FoldersChange = class extends B.Events.Abstract {
    constructor(workspace, before, after) {
      super();
      this.type = 'taas_folders';
      this.isBlank = !workspace;
      if (!workspace) return;
      this.workspaceId = workspace.id;
      this.recordUndo = B.Events.getRecordUndo();
      this.group = B.Events.getGroup();
      this.before = before;
      this.after = after;
    }
    isNull() { return JSON.stringify(this.before) === JSON.stringify(this.after); }
    run(forward) {
      const workspace = this.getEventWorkspace_();
      const [from, to] = forward ? [this.before, this.after] : [this.after, this.before];
      store.set(workspace, structuredClone(to));
      sanitizeActive(workspace);
      applyFolderVisibility(workspace);
      B.Events.fire(new FoldersChange(workspace, from, to));
    }
  };
  FoldersChange.prototype.isUiEvent = false;
  B.serialization.registry.register('folders', {
    priority: 6,
    save(workspace) {
      const data = foldersOf(workspace);
      if (!data.items.length) return null;
      const topIds = new Set(workspace.getTopBlocks(false).map(b => b.id));
      const validIds = new Set(data.items.map(f => f.id));
      const map = {};
      for (const [bid, fid] of Object.entries(data.map)) {
        if (topIds.has(bid) && validIds.has(fid)) map[bid] = fid;
      }
      return { items: structuredClone(data.items), map };
    },
    load(state, workspace) {
      const ws = owner(workspace);
      store.set(ws, structuredClone(checkFolders(state)));
      activeViews.set(ws, 'all');
    },
    clear(workspace) {
      const ws = owner(workspace);
      store.delete(ws);
      activeViews.set(ws, 'all');
    },
  });
}

function sanitizeActive(workspace) {
  const ws = owner(workspace);
  const active = activeFolderOf(ws);
  if (active === 'all') return;
  const data = foldersOf(ws);
  if (active === 'unfiled') {
    if (!data.items.length) activeViews.set(ws, 'all');
    return;
  }
  if (!data.items.some(f => f.id === active)) {
    activeViews.set(ws, 'all');
  }
}

/** Replace folder metadata as one atomic Undo step. */
export function setFolders(B, workspace, next) {
  const ws = owner(workspace);
  const before = foldersOf(ws);
  const after = structuredClone(checkFolders(next));
  if (JSON.stringify(before) === JSON.stringify(after)) return false;
  store.set(ws, after);
  sanitizeActive(ws);
  applyFolderVisibility(ws);
  if (B.Events.isEnabled()) {
    B.Events.fire(new FoldersChange(ws, before, after));
  }
  return true;
}

function nextFolderId(items) {
  const used = new Set(items.map(f => f.id));
  let n = items.length + 1;
  while (used.has('f' + n)) n++;
  return 'f' + n;
}

export function createFolder(B, workspace, name, color) {
  const data = foldersOf(workspace);
  if (data.items.length >= MAX_FOLDERS) return null;
  const clean = String(name ?? '').trim().slice(0, MAX_FOLDER_NAME);
  if (!clean) return null;
  const id = nextFolderId(data.items);
  const chosen = HEX_RE.test(String(color ?? '').toLowerCase())
    ? String(color).toLowerCase()
    : FOLDER_COLORS[data.items.length % FOLDER_COLORS.length];
  const item = { id, name: clean, color: chosen };
  setFolders(B, workspace, { items: [...data.items, item], map: { ...data.map } });
  return item;
}

export function renameFolder(B, workspace, folderId, name, color) {
  const data = foldersOf(workspace);
  const clean = String(name ?? '').trim().slice(0, MAX_FOLDER_NAME);
  if (!clean) return false;
  const items = data.items.map(f => {
    if (f.id !== folderId) return f;
    const nextColor = color && HEX_RE.test(color.toLowerCase()) ? color.toLowerCase() : f.color;
    return { ...f, name: clean, color: nextColor };
  });
  return setFolders(B, workspace, { items, map: { ...data.map } });
}

export function deleteFolder(B, workspace, folderId) {
  const data = foldersOf(workspace);
  if (!data.items.some(f => f.id === folderId)) return false;
  const items = data.items.filter(f => f.id !== folderId);
  const map = {};
  for (const [bid, fid] of Object.entries(data.map)) {
    if (fid !== folderId) map[bid] = fid;
  }
  return setFolders(B, workspace, { items, map });
}

export function folderOfBlock(workspace, blockId) {
  if (!blockId) return null;
  const data = foldersOf(workspace);
  const fid = data.map[blockId];
  return fid && data.items.some(f => f.id === fid) ? fid : null;
}

export function assignBlockToFolder(B, workspace, blockId, folderId) {
  if (!blockId) return false;
  const ws = owner(workspace);
  const block = ws?.getBlockById?.(blockId);
  const rootId = block ? block.getRootBlock().id : blockId;
  const data = foldersOf(ws);
  if (folderId && !data.items.some(f => f.id === folderId)) return false;
  const map = { ...data.map };
  if (folderId) map[rootId] = folderId;
  else delete map[rootId];
  return setFolders(B, ws, { items: [...data.items], map });
}

/** Count top-level scripts per folder and unfiled. */
export function folderCounts(workspace) {
  const ws = owner(workspace);
  const data = foldersOf(ws);
  const counts = Object.fromEntries(data.items.map(f => [f.id, 0]));
  let total = 0;
  let unfiled = 0;
  const valid = new Set(data.items.map(f => f.id));
  for (const top of ws?.getTopBlocks?.(false) ?? []) {
    if (top.isShadow?.()) continue;
    total++;
    const fid = data.map[top.id];
    if (fid && valid.has(fid)) counts[fid]++;
    else unfiled++;
  }
  return { total, unfiled, counts };
}

/** Hide top-level stacks outside the active folder without touching codegen. */
export function applyFolderVisibility(workspace) {
  const ws = owner(workspace);
  if (!ws || ws.isFlyout) return;
  sanitizeActive(ws);
  const active = activeFolderOf(ws);
  const data = foldersOf(ws);
  const valid = new Set(data.items.map(f => f.id));
  for (const top of ws.getTopBlocks(false)) {
    const svg = top.getSvgRoot?.();
    if (!svg) continue;
    const raw = data.map[top.id];
    const fid = raw && valid.has(raw) ? raw : null;
    const visible = active === 'all'
      ? true
      : active === 'unfiled'
        ? !fid
        : fid === active;
    svg.classList.toggle('taas-folder-hidden', !visible);
    if (!visible && top.isSelected?.()) {
      top.unselect?.();
    }
  }
  notify(ws);
}

/** Switch the active folder tab ('all', 'unfiled', or a folder id). */
export function setActiveFolder(workspace, nextId, center = false) {
  const ws = owner(workspace);
  if (!ws) return;
  const data = foldersOf(ws);
  const target = nextId === 'all' || (nextId === 'unfiled' && data.items.length) ||
    data.items.some(f => f.id === nextId)
    ? nextId
    : 'all';
  activeViews.set(ws, target);
  applyFolderVisibility(ws);
  if (center && target !== 'all' && ws.rendered) {
    const valid = new Set(data.items.map(f => f.id));
    const visible = ws.getTopBlocks(true).filter(top => {
      const raw = data.map[top.id];
      const fid = raw && valid.has(raw) ? raw : null;
      return target === 'unfiled' ? !fid : fid === target;
    });
    if (visible.length) {
      const metrics = ws.getMetrics?.();
      const first = visible[0];
      const box = first.getBoundingRectangle?.();
      if (metrics && box) {
        const outOfView =
          box.right * ws.scale < metrics.viewLeft + 40 ||
          box.left * ws.scale > metrics.viewLeft + metrics.viewWidth - 40 ||
          box.bottom * ws.scale < metrics.viewTop + 40 ||
          box.top * ws.scale > metrics.viewTop + metrics.viewHeight - 40;
        if (outOfView) ws.centerOnBlock(first.id, true);
      }
    }
  }
}

/** Guarantee that `block` is visible in the current folder view before revealing it. */
export function ensureBlockVisible(workspace, block) {
  const ws = owner(workspace);
  if (!ws || !block) return;
  const active = activeFolderOf(ws);
  if (active === 'all') return;
  const root = block.getRootBlock?.() ?? block;
  const fid = folderOfBlock(ws, root.id);
  const visible = active === 'unfiled' ? !fid : fid === active;
  if (!visible) {
    setActiveFolder(ws, fid ?? 'unfiled', false);
  }
}

/** Validate a folder name; returns translation key or null. */
export function validateFolderName(raw, existingNames = new Set(), currentName = null) {
  const name = String(raw ?? '').trim();
  if (!name) return 'folderErrEmpty';
  if (name.length > MAX_FOLDER_NAME) return 'folderErrLong';
  if (name !== currentName && existingNames.has(name.toLowerCase())) return 'folderErrExists';
  return null;
}

/** Open the Create / Edit folder popup with color swatches. */
export async function promptFolderDialog(B, workspace, t, { folder = null, opener = null, onDelete = null } = {}) {
  const data = foldersOf(workspace);
  if (!folder && data.items.length >= MAX_FOLDERS) return null;
  const existing = new Set(data.items.map(f => f.name.toLowerCase()));
  let chosenColor = folder?.color ?? FOLDER_COLORS[data.items.length % FOLDER_COLORS.length];

  const wrap = document.createElement('div');
  wrap.className = 'ui-popup-stack';
  const swatchRow = document.createElement('div');
  swatchRow.className = 'folder-swatches';
  swatchRow.setAttribute('role', 'radiogroup');
  swatchRow.setAttribute('aria-label', t('folderColorLabel'));
  const swatchBtns = FOLDER_COLORS.map(hex => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'folder-swatch' + (hex === chosenColor ? ' is-selected' : '');
    btn.style.setProperty('--swatch-color', hex);
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(hex === chosenColor));
    btn.setAttribute('aria-label', hex);
    btn.addEventListener('click', () => {
      chosenColor = hex;
      for (const b of swatchBtns) {
        const active = b === btn;
        b.classList.toggle('is-selected', active);
        b.setAttribute('aria-checked', String(active));
      }
    });
    swatchRow.append(btn);
    return btn;
  });
  wrap.append(swatchRow);

  let deleteRequested = false;
  let delBtn = null;
  if (folder && onDelete) {
    delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'ui-btn ui-btn--danger ui-btn--compact folder-delete-btn';
    delBtn.textContent = t('folderDeleteBtn');
    wrap.append(delBtn);
  }

  let abortController;
  const popupPromise = askPopup({
    title: t(folder ? 'folderEditTitle' : 'folderCreateTitle'),
    text: t(folder ? 'folderEditHint' : 'folderCreateHint'),
    accept: t(folder ? 'folderSaveAccept' : 'varCreateAccept'),
    cancel: t('popupCancel'),
    close: t('popupClose'),
    opener: () => opener,
    field: {
      label: t('folderNameLabel'),
      initial: folder?.name ?? '',
      validate(raw) {
        if (deleteRequested) return '';
        const err = validateFolderName(raw, existing, folder?.name ?? null);
        return err ? t(err) : '';
      },
    },
    extra: { element: wrap, order: delBtn ? [...swatchBtns, delBtn] : swatchBtns },
  });

  if (delBtn) {
    delBtn.addEventListener('click', () => {
      deleteRequested = true;
      const closeBtn = delBtn.closest('.ui-popup')?.querySelector('.ui-popup-close');
      closeBtn?.click();
      onDelete(folder);
    });
  }
  void abortController;

  const answer = await popupPromise;
  if (deleteRequested || !answer || typeof answer !== 'string') return null;
  const clean = answer.trim();
  if (folder) {
    renameFolder(B, workspace, folder.id, clean, chosenColor);
    return { ...folder, name: clean, color: chosenColor };
  }
  return createFolder(B, workspace, clean, chosenColor);
}

async function promptMoveBlockToFolder(B, workspace, block, t) {
  const root = block.getRootBlock();
  const data = foldersOf(workspace);
  const current = folderOfBlock(workspace, root.id);
  let chosen = current ?? '';

  const list = document.createElement('div');
  list.className = 'folder-pick-list';
  list.setAttribute('role', 'radiogroup');
  const options = [
    { id: '', name: t('folderUnfiled'), color: '' },
    ...data.items,
  ];
  const btns = options.map(opt => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ui-btn ui-btn--quiet folder-pick-item' + (opt.id === chosen ? ' is-selected' : '');
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(opt.id === chosen));
    if (opt.color) {
      const dot = document.createElement('span');
      dot.className = 'folder-dot';
      dot.style.setProperty('--folder-color', opt.color);
      btn.append(dot);
    }
    const span = document.createElement('span');
    span.textContent = opt.name;
    btn.append(span);
    btn.addEventListener('click', () => {
      chosen = opt.id;
      for (const b of btns) {
        const on = b === btn;
        b.classList.toggle('is-selected', on);
        b.setAttribute('aria-checked', String(on));
      }
    });
    list.append(btn);
    return btn;
  });

  const ok = await askPopup({
    title: t('folderMoveTitle'),
    text: t('folderMoveHint'),
    accept: t('folderMoveAccept'),
    cancel: t('popupCancel'),
    close: t('popupClose'),
    extra: { element: list, order: btns },
  });
  if (!ok) return;
  assignBlockToFolder(B, workspace, root.id, chosen || null);
}

const contextRegistered = new WeakSet();

/** Wire live canvas visibility, auto-assignment on drop, and block context menu. */
export function registerFoldersUI(B, workspace, t) {
  workspace.addChangeListener(event => {
    if (event.type === B.Events.FINISHED_LOADING) {
      activeViews.set(owner(workspace), 'all');
      queueMicrotask(() => applyFolderVisibility(workspace));
      return;
    }
    if (event.type === 'taas_folders') {
      queueMicrotask(() => applyFolderVisibility(workspace));
      return;
    }
    if (event.type === B.Events.BLOCK_CREATE && !event.isUiEvent) {
      const active = activeFolderOf(workspace);
      if (active !== 'all' && active !== 'unfiled') {
        const block = workspace.getBlockById(event.blockId);
        if (block && !block.getParent() && !block.isShadow() && !folderOfBlock(workspace, block.id)) {
          assignBlockToFolder(B, workspace, block.id, active);
        }
      }
      queueMicrotask(() => applyFolderVisibility(workspace));
      return;
    }
    if (event.type === B.Events.BLOCK_DELETE || event.type === B.Events.BLOCK_MOVE) {
      queueMicrotask(() => applyFolderVisibility(workspace));
    }
  });

  if (contextRegistered.has(B) || !B.ContextMenuRegistry?.registry) return;
  contextRegistered.add(B);

  const realBlock = scope => {
    const b = scope.block;
    if (!b || b.isShadow?.() || b.workspace?.isFlyout) return null;
    return b.getRootBlock?.() ?? b;
  };

  B.ContextMenuRegistry.registry.register({
    id: 'taas_folder_move_block',
    scopeType: B.ContextMenuRegistry.ScopeType.BLOCK,
    weight: 6,
    displayText: () => t('folderCtxMove'),
    preconditionFn: scope => {
      const root = realBlock(scope);
      if (!root) return 'hidden';
      return foldersOf(root.workspace).items.length ? 'enabled' : 'hidden';
    },
    callback: scope => {
      const root = realBlock(scope);
      if (root) promptMoveBlockToFolder(B, root.workspace, root, t);
    },
  });

  B.ContextMenuRegistry.registry.register({
    id: 'taas_folder_new_for_block',
    scopeType: B.ContextMenuRegistry.ScopeType.BLOCK,
    weight: 7,
    displayText: () => t('folderCtxNew'),
    preconditionFn: scope => {
      const root = realBlock(scope);
      if (!root) return 'hidden';
      return foldersOf(root.workspace).items.length < MAX_FOLDERS ? 'enabled' : 'hidden';
    },
    callback: async scope => {
      const root = realBlock(scope);
      if (!root) return;
      const group = B.Events.getGroup();
      if (!group) B.Events.setGroup(true);
      try {
        const created = await promptFolderDialog(B, root.workspace, t);
        if (created) {
          assignBlockToFolder(B, root.workspace, root.id, created.id);
          setActiveFolder(root.workspace, created.id, false);
        }
      } finally {
        if (!group) B.Events.setGroup(false);
      }
    },
  });

  B.ContextMenuRegistry.registry.register({
    id: 'taas_folder_unassign',
    scopeType: B.ContextMenuRegistry.ScopeType.BLOCK,
    weight: 8,
    displayText: scope => {
      const root = realBlock(scope);
      const fid = root && folderOfBlock(root.workspace, root.id);
      const item = fid && foldersOf(root.workspace).items.find(f => f.id === fid);
      return fmt(t, 'folderCtxRemove', { name: item?.name ?? '' });
    },
    preconditionFn: scope => {
      const root = realBlock(scope);
      return root && folderOfBlock(root.workspace, root.id) ? 'enabled' : 'hidden';
    },
    callback: scope => {
      const root = realBlock(scope);
      if (root) assignBlockToFolder(B, root.workspace, root.id, null);
    },
  });
}
