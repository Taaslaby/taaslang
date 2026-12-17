// Scratch-style dynamic variables for TaasLang Studio.
// Every variable is still a real Taas block (`taas_var_decl` / `taas_const_decl`),
// so projects keep full .taasbundle v1/v2/v3 compatibility and real VM execution.
import { askPopup } from '../ui/popup.js';

const IDENT_RE = /^[A-Za-zА-Яа-яЁёҔҕҤҥӨөҺһҮү_][0-9A-Za-zА-Яа-яЁёҔҕҤҥӨөҺһҮү_]*$/;
const RESERVED = new Set([
  'баар', 'тыытыллыбат', 'үлэ', 'өскөтүн', 'буоллаҕына', 'атыннык',
  'хас', 'биирдии', 'иһигэр', 'эргит', 'арай', 'биэр', 'тохтоо', 'салҕаа',
  'киллэр', 'курдук', 'кырдьык', 'сымыйа', 'кураанах', 'уонна', 'эбэтэр',
  'буолбатах', 'суох', 'тэҥ', 'улахан', 'кыра', 'саҕырат', 'о', 'к', 'dt',
]);

export const WATCHER_PREFIX = 'var_';
export const VARIABLES_CATEGORY = 'TAAS_VARIABLES';
export const CREATE_VAR_CALLBACK = 'TAAS_CREATE_VAR';
export const CREATE_LIST_CALLBACK = 'TAAS_CREATE_LIST';

const numShadow = (n) => ({ shadow: { type: 'taas_number', fields: { NUM: n } } });
const fmt = (t, key, vars = {}) => String(t(key)).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));

/** Collect every variable present on the workspace, declared ones first. */
export function workspaceVariables(workspace) {
  const ws = workspace?.targetWorkspace ?? workspace;
  const declared = new Map();
  const extra = new Set();
  if (!ws || ws.isFlyout) return [];
  for (const b of ws.getAllBlocks(true)) {
    if (b.type === 'taas_var_decl' || b.type === 'taas_const_decl') {
      const name = (b.getFieldValue('NAME') || '').trim();
      if (!name || declared.has(name)) continue;
      const val = b.getInputTargetBlock('VAL');
      const isList = val?.type === 'taas_list_empty' || val?.type === 'taas_list_new';
      declared.set(name, { name, isConst: b.type === 'taas_const_decl', isList, declared: true });
    } else if (b.type === 'taas_var_set' || b.type === 'taas_var_get' || b.type === 'taas_list_set') {
      const name = (b.getFieldValue('NAME') || '').trim();
      if (name) extra.add(name);
    } else if (b.type === 'taas_for_range' || b.type === 'taas_for_each') {
      const name = (b.getFieldValue('VAR') || '').trim();
      if (name) extra.add(name);
    } else if (b.type === 'taas_func_def') {
      const raw = (b.getFieldValue('PARAMS') || '').trim();
      for (const p of raw.split(',')) {
        const clean = p.trim();
        if (clean) extra.add(clean);
      }
    }
  }
  const out = [...declared.values()];
  for (const name of extra) {
    if (!declared.has(name)) out.push({ name, isConst: false, isList: false, declared: false });
  }
  return out;
}

/** Validate a Taas variable name; returns null if valid or a translation key. */
export function validateVarName(raw, existing = new Set(), currentName = null) {
  const name = String(raw ?? '').trim();
  if (!name) return 'varErrEmpty';
  if (name.length > 48) return 'varErrLong';
  if (!IDENT_RE.test(name)) return 'varErrIdent';
  if (RESERVED.has(name)) return 'varErrReserved';
  if (name !== currentName && existing.has(name)) return 'varErrExists';
  return null;
}

function findWatcherBlocks(workspace, name) {
  const id = WATCHER_PREFIX + name;
  return workspace.getAllBlocks(false).filter(
    b => b.type === 'taas_game_hud_text' && b.getFieldValue('ID') === id,
  );
}

export function watchedVariables(workspace) {
  const watched = new Set();
  if (!workspace || workspace.isFlyout) return watched;
  for (const b of workspace.getAllBlocks(false)) {
    if (b.type !== 'taas_game_hud_text') continue;
    const id = b.getFieldValue('ID') || '';
    if (id.startsWith(WATCHER_PREFIX) && id.length > WATCHER_PREFIX.length) {
      watched.add(id.slice(WATCHER_PREFIX.length));
    }
  }
  return watched;
}

function makeValueBlock(B, workspace, initial) {
  if (initial === '__list__') {
    const b = workspace.newBlock('taas_list_empty');
    b.initSvg?.();
    b.render?.();
    return b;
  }
  const trimmed = String(initial ?? '0').trim();
  const num = trimmed !== '' ? Number(trimmed) : 0;
  if (Number.isFinite(num)) {
    const b = workspace.newBlock('taas_number');
    b.setFieldValue(num, 'NUM');
    b.initSvg?.();
    b.render?.();
    return b;
  }
  const b = workspace.newBlock('taas_text');
  b.setFieldValue(trimmed, 'TEXT');
  b.initSvg?.();
  b.render?.();
  return b;
}

/** Create a real `баар <name> = <initial>` block in one atomic Undo step. */
export function createVariableBlock(B, workspace, name, initial = '0') {
  const clean = String(name).trim();
  const group = B.Events.getGroup();
  if (!group) B.Events.setGroup(true);
  try {
    const decl = workspace.newBlock('taas_var_decl');
    decl.setFieldValue(clean, 'NAME');
    decl.initSvg?.();
    const val = makeValueBlock(B, workspace, initial);
    decl.getInput('VAL').connection.connect(val.outputConnection);

    const startHat = workspace.getTopBlocks(true).find(b => b.type === 'taas_on_start');
    if (startHat) {
      const body = startHat.getInput('BODY').connection;
      let cursor = body.targetBlock();
      let after = null;
      while (cursor && (cursor.type === 'taas_var_decl' || cursor.type === 'taas_const_decl')) {
        after = cursor;
        cursor = cursor.getNextBlock();
      }
      if (after) {
        const next = after.nextConnection.targetBlock();
        after.nextConnection.connect(decl.previousConnection);
        if (next) decl.nextConnection.connect(next.previousConnection);
      } else {
        const first = body.targetBlock();
        body.connect(decl.previousConnection);
        if (first) decl.nextConnection.connect(first.previousConnection);
      }
    } else {
      const topDecls = workspace.getTopBlocks(true).filter(
        b => b !== decl && (b.type === 'taas_var_decl' || b.type === 'taas_const_decl'),
      );
      if (topDecls.length) {
        let tail = topDecls[0];
        while (tail.getNextBlock() &&
          (tail.getNextBlock().type === 'taas_var_decl' || tail.getNextBlock().type === 'taas_const_decl')) {
          tail = tail.getNextBlock();
        }
        const next = tail.nextConnection.targetBlock();
        tail.nextConnection.connect(decl.previousConnection);
        if (next) decl.nextConnection.connect(next.previousConnection);
      } else {
        const tops = workspace.getTopBlocks(true).filter(b => b !== decl);
        const y = tops.length ? Math.max(24, Math.min(...tops.map(b => b.getRelativeToSurfaceXY().y)) - 48) : 24;
        decl.moveBy(24, y);
      }
    }
    decl.render?.();
    return decl;
  } finally {
    if (!group) B.Events.setGroup(false);
  }
}

/** Rename a variable across every block (and its stage watcher) in one Undo step. */
export function renameVariable(B, workspace, oldName, newName) {
  const from = String(oldName).trim();
  const to = String(newName).trim();
  if (!from || !to || from === to) return 0;
  let count = 0;
  const group = B.Events.getGroup();
  if (!group) B.Events.setGroup(true);
  try {
    for (const b of workspace.getAllBlocks(false)) {
      if (['taas_var_decl', 'taas_const_decl', 'taas_var_set', 'taas_var_get', 'taas_list_set'].includes(b.type)) {
        if ((b.getFieldValue('NAME') || '').trim() === from) {
          b.setFieldValue(to, 'NAME');
          count++;
        }
      } else if (b.type === 'taas_game_hud_text' && b.getFieldValue('ID') === WATCHER_PREFIX + from) {
        b.setFieldValue(WATCHER_PREFIX + to, 'ID');
        const join = b.getInputTargetBlock('TEXT');
        const label = join?.type === 'taas_join' ? join.getInputTargetBlock('A') : null;
        if (label?.type === 'taas_text' && label.getFieldValue('TEXT') === from + ': ') {
          label.setFieldValue(to + ': ', 'TEXT');
        }
        count++;
      }
    }
  } finally {
    if (!group) B.Events.setGroup(false);
  }
  return count;
}

/** Count non-declaration usages of a variable across the workspace. */
export function variableUsageCount(workspace, name) {
  let count = 0;
  for (const b of workspace.getAllBlocks(false)) {
    if (['taas_var_set', 'taas_var_get', 'taas_list_set'].includes(b.type) &&
        (b.getFieldValue('NAME') || '').trim() === name) {
      count++;
    }
  }
  return count;
}

/** Delete variable declarations, watchers and optionally all usages in one Undo step. */
export function deleteVariable(B, workspace, name, removeUsages = true) {
  const target = String(name).trim();
  if (!target) return 0;
  let removed = 0;
  const group = B.Events.getGroup();
  if (!group) B.Events.setGroup(true);
  try {
    for (const w of findWatcherBlocks(workspace, target)) {
      w.dispose(true);
      removed++;
    }
    const blocks = [...workspace.getAllBlocks(false)];
    for (const b of blocks) {
      if (b.disposed) continue;
      if ((b.type === 'taas_var_decl' || b.type === 'taas_const_decl') &&
          (b.getFieldValue('NAME') || '').trim() === target) {
        b.dispose(true);
        removed++;
      } else if (removeUsages && ['taas_var_set', 'taas_var_get', 'taas_list_set'].includes(b.type) &&
          (b.getFieldValue('NAME') || '').trim() === target) {
        b.dispose(true);
        removed++;
      }
    }
  } finally {
    if (!group) B.Events.setGroup(false);
  }
  return removed;
}

/** Toggle a live Scratch-style stage HUD watcher (`о.худ_суруй("var_<name>", ...)`). */
export function toggleVariableWatcher(B, workspace, name) {
  const target = String(name).trim();
  if (!target) return false;
  const existing = findWatcherBlocks(workspace, target);
  const group = B.Events.getGroup();
  if (!group) B.Events.setGroup(true);
  try {
    if (existing.length) {
      for (const b of existing) b.dispose(true);
      return false;
    }
    const usedY = new Set();
    for (const b of workspace.getAllBlocks(false)) {
      if (b.type !== 'taas_game_hud_text') continue;
      const id = b.getFieldValue('ID') || '';
      if (!id.startsWith(WATCHER_PREFIX)) continue;
      const yBlk = b.getInputTargetBlock('Y');
      const yNum = Number(yBlk?.getFieldValue?.('NUM'));
      if (Number.isFinite(yNum)) usedY.add(yNum);
    }
    let y = 16;
    while (usedY.has(y)) y += 28;

    const hud = workspace.newBlock('taas_game_hud_text');
    hud.setFieldValue(WATCHER_PREFIX + target, 'ID');
    const join = workspace.newBlock('taas_join');
    const lbl = workspace.newBlock('taas_text');
    lbl.setFieldValue(target + ': ', 'TEXT');
    const vget = workspace.newBlock('taas_var_get');
    vget.setFieldValue(target, 'NAME');
    const xBlk = workspace.newBlock('taas_number');
    xBlk.setFieldValue(16, 'NUM');
    const yBlk = workspace.newBlock('taas_number');
    yBlk.setFieldValue(y, 'NUM');

    for (const n of [hud, join, lbl, vget, xBlk, yBlk]) n.initSvg?.();
    join.getInput('A').connection.connect(lbl.outputConnection);
    join.getInput('B').connection.connect(vget.outputConnection);
    hud.getInput('TEXT').connection.connect(join.outputConnection);
    hud.getInput('X').connection.connect(xBlk.outputConnection);
    hud.getInput('Y').connection.connect(yBlk.outputConnection);

    let tick = workspace.getTopBlocks(true).find(b => b.type === 'taas_on_tick');
    if (!tick) {
      tick = workspace.newBlock('taas_on_tick');
      tick.initSvg?.();
      const box = workspace.getBlocksBoundingBox?.();
      tick.moveBy(24, box ? Math.round(box.bottom + 28) : 140);
    }
    const body = tick.getInput('BODY').connection;
    let tail = body.targetBlock();
    if (!tail) {
      body.connect(hud.previousConnection);
    } else {
      while (tail.getNextBlock()) tail = tail.getNextBlock();
      tail.nextConnection.connect(hud.previousConnection);
    }
    tick.render?.();
    return true;
  } finally {
    if (!group) B.Events.setGroup(false);
  }
}

/** Build the dynamic Scratch-style flyout contents for the `Баардар` category. */
export function buildVariablesFlyout(workspace, t) {
  const vars = workspaceVariables(workspace);
  const firstVar = vars.find(v => !v.isList)?.name ?? vars[0]?.name ?? 'ахсаан';
  const firstList = vars.find(v => v.isList)?.name ?? 'тиһик';

  const items = [
    { kind: 'label', text: t('catVariables') },
    {
      kind: 'button',
      text: t('varCreateBtn'),
      callbackKey: CREATE_VAR_CALLBACK,
      'web-class': 'taas-var-create-btn',
    },
  ];

  // Scratch-style vertical list of every variable pill in the project.
  for (const v of vars) {
    items.push({
      kind: 'block',
      type: 'taas_var_get',
      fields: { NAME: v.name },
      gap: 10,
    });
  }
  if (!vars.length) {
    items.push({ kind: 'block', type: 'taas_var_get', gap: 10 });
  }

  // Scratch-style set & change blocks right below the variable pills.
  items.push(
    {
      kind: 'block',
      type: 'taas_var_set',
      fields: { NAME: firstVar, OP: '=' },
      inputs: { VAL: numShadow(0) },
      gap: 10,
    },
    {
      kind: 'block',
      type: 'taas_var_set',
      fields: { NAME: firstVar, OP: '+=' },
      inputs: { VAL: numShadow(1) },
      gap: 16,
    },
    { kind: 'label', text: 'Биллэрии' },
    { kind: 'block', type: 'taas_var_decl', inputs: { VAL: numShadow(0) }, gap: 10 },
    { kind: 'block', type: 'taas_const_decl', inputs: { VAL: numShadow(5) }, gap: 18 },
    { kind: 'label', text: 'Тиһиктэр' },
    {
      kind: 'button',
      text: t('listCreateBtn'),
      callbackKey: CREATE_LIST_CALLBACK,
      'web-class': 'taas-var-create-btn',
    },
    { kind: 'block', type: 'taas_list_empty' },
    { kind: 'block', type: 'taas_list_new', inputs: { ITEM0: numShadow(1), ITEM1: numShadow(2), ITEM2: numShadow(3) } },
    { kind: 'block', type: 'taas_list_add', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: firstList } } }, VAL: numShadow(4) } },
    { kind: 'block', type: 'taas_list_insert', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: firstList } } }, INDEX: numShadow(0), VAL: numShadow(4) } },
    { kind: 'block', type: 'taas_list_remove', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: firstList } } }, INDEX: numShadow(0) } },
    { kind: 'block', type: 'taas_list_clear', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: firstList } } } } },
    { kind: 'block', type: 'taas_list_get', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: firstList } } }, INDEX: numShadow(0) } },
    { kind: 'block', type: 'taas_list_set', fields: { NAME: firstList }, inputs: { INDEX: numShadow(0), VAL: numShadow(10) } },
    { kind: 'block', type: 'taas_list_index', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: firstList } } }, ITEM: numShadow(2) } },
    { kind: 'block', type: 'taas_length', inputs: { VAL: { block: { type: 'taas_var_get', fields: { NAME: firstList } } } } },
    { kind: 'block', type: 'taas_contains', inputs: { ITEM: numShadow(2), LIST: { block: { type: 'taas_var_get', fields: { NAME: firstList } } } } },
  );

  return items;
}

function selectVariablesCategory(workspace) {
  const toolbox = workspace.getToolbox?.();
  if (!toolbox) return;
  const item = toolbox.getToolboxItems?.().find(
    it => (it.getToolboxItemDef?.() ?? it.toolboxItemDef_)?.custom === VARIABLES_CATEGORY,
  );
  if (!item) return;
  if (toolbox.getSelectedItem?.() === item) toolbox.clearSelection?.();
  toolbox.setSelectedItem(item);
}

function refreshVariablesFlyout(workspace) {
  const toolbox = workspace.getToolbox?.();
  const selected = toolbox?.getSelectedItem?.();
  if (selected && selected.getToolboxItemDef?.()?.custom === VARIABLES_CATEGORY) {
    toolbox.refreshSelection();
  }
}

async function promptCreateVariable(B, workspace, t, isList = false, opener = null) {
  const existing = new Set(workspaceVariables(workspace).filter(v => v.declared).map(v => v.name));
  let valInput = null;
  let extra = null;
  if (!isList) {
    const wrap = document.createElement('label');
    wrap.className = 'ui-popup-field';
    wrap.textContent = t('varInitLabel');
    valInput = document.createElement('input');
    valInput.className = 'ui-field';
    valInput.type = 'text';
    valInput.autocomplete = 'off';
    valInput.spellcheck = false;
    valInput.value = '0';
    wrap.append(valInput);
    extra = { element: wrap, order: [valInput] };
  }
  const answer = await askPopup({
    title: t(isList ? 'listCreateTitle' : 'varCreateTitle'),
    text: t(isList ? 'listCreateHint' : 'varCreateHint'),
    accept: t('varCreateAccept'),
    cancel: t('popupCancel'),
    close: t('popupClose'),
    opener: () => opener,
    field: {
      label: t('varNameLabel'),
      initial: '',
      validate(raw) {
        const err = validateVarName(raw, existing);
        return err ? t(err) : '';
      },
    },
    extra,
  });
  if (!answer || typeof answer !== 'string') return null;
  const name = answer.trim();
  createVariableBlock(B, workspace, name, isList ? '__list__' : (valInput?.value ?? '0'));
  selectVariablesCategory(workspace);
  return name;
}

async function promptRenameVariable(B, workspace, oldName, t) {
  const wasOpen = workspace.getToolbox?.()?.getSelectedItem?.()?.getToolboxItemDef?.()?.custom === VARIABLES_CATEGORY;
  const existing = new Set(workspaceVariables(workspace).filter(v => v.declared).map(v => v.name));
  const answer = await askPopup({
    title: t('varRenameTitle'),
    text: fmt(t, 'varRenameHint', { name: oldName }),
    accept: t('varRenameAccept'),
    cancel: t('popupCancel'),
    close: t('popupClose'),
    field: {
      label: t('varNameLabel'),
      initial: oldName,
      validate(raw) {
        const err = validateVarName(raw, existing, oldName);
        return err ? t(err) : '';
      },
    },
  });
  if (!answer || typeof answer !== 'string') return;
  const next = answer.trim();
  if (next === oldName) return;
  renameVariable(B, workspace, oldName, next);
  if (wasOpen) selectVariablesCategory(workspace);
}

async function promptDeleteVariable(B, workspace, name, t) {
  const wasOpen = workspace.getToolbox?.()?.getSelectedItem?.()?.getToolboxItemDef?.()?.custom === VARIABLES_CATEGORY;
  const uses = variableUsageCount(workspace, name);
  if (uses > 0) {
    const ok = await askPopup({
      title: t('varDeleteTitle'),
      text: fmt(t, 'varDeleteConfirm', { name, count: uses }),
      accept: t('varDeleteAccept'),
      cancel: t('popupCancel'),
      close: t('popupClose'),
    });
    if (!ok) return;
  }
  deleteVariable(B, workspace, name, true);
  if (wasOpen) selectVariablesCategory(workspace);
}

const contextRegistered = new WeakSet();

/** Register Scratch-style variable flyout, create buttons and right-click menu. */
export function registerVariablesUI(B, workspace, t) {
  workspace.registerToolboxCategoryCallback(VARIABLES_CATEGORY, ws => buildVariablesFlyout(ws, t));
  workspace.registerButtonCallback(CREATE_VAR_CALLBACK, btn => {
    promptCreateVariable(B, workspace, t, false, btn?.getSvgRoot?.() ?? null);
  });
  workspace.registerButtonCallback(CREATE_LIST_CALLBACK, btn => {
    promptCreateVariable(B, workspace, t, true, btn?.getSvgRoot?.() ?? null);
  });

  // Keep the open Variables flyout live when variables are added/edited/undone.
  let refreshQueued = false;
  workspace.addChangeListener(event => {
    if (event.isUiEvent || refreshQueued) return;
    if (event.type !== B.Events.BLOCK_CREATE && event.type !== B.Events.BLOCK_DELETE &&
        event.type !== B.Events.BLOCK_CHANGE && event.type !== B.Events.FINISHED_LOADING) return;
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      refreshVariablesFlyout(workspace);
    });
  });

  if (contextRegistered.has(B) || !B.ContextMenuRegistry?.registry) return;
  contextRegistered.add(B);

  const VAR_BLOCKS = new Set(['taas_var_get', 'taas_var_set', 'taas_var_decl', 'taas_const_decl']);
  const varNameOf = scope => {
    const b = scope?.block;
    if (!b || !VAR_BLOCKS.has(b.type)) return null;
    const name = (b.getFieldValue('NAME') || '').trim();
    return name || null;
  };
  const targetWs = scope => scope?.block?.workspace?.targetWorkspace ?? scope?.block?.workspace;

  B.ContextMenuRegistry.registry.register({
    id: 'taas_var_rename',
    scopeType: B.ContextMenuRegistry.ScopeType.BLOCK,
    weight: 10,
    preconditionFn: scope => varNameOf(scope) ? 'enabled' : 'hidden',
    displayText: scope => fmt(t, 'varCtxRename', { name: varNameOf(scope) }),
    callback: scope => {
      const ws = targetWs(scope);
      const name = varNameOf(scope);
      if (ws && name) promptRenameVariable(B, ws, name, t);
    },
  });

  B.ContextMenuRegistry.registry.register({
    id: 'taas_var_watch',
    scopeType: B.ContextMenuRegistry.ScopeType.BLOCK,
    weight: 11,
    preconditionFn: scope => varNameOf(scope) ? 'enabled' : 'hidden',
    displayText: scope => {
      const ws = targetWs(scope);
      const name = varNameOf(scope);
      return fmt(t, watchedVariables(ws).has(name) ? 'varCtxHide' : 'varCtxShow', { name });
    },
    callback: scope => {
      const ws = targetWs(scope);
      const name = varNameOf(scope);
      if (!ws || !name) return;
      toggleVariableWatcher(B, ws, name);
      refreshVariablesFlyout(ws);
    },
  });

  B.ContextMenuRegistry.registry.register({
    id: 'taas_var_delete',
    scopeType: B.ContextMenuRegistry.ScopeType.BLOCK,
    weight: 12,
    preconditionFn: scope => varNameOf(scope) ? 'enabled' : 'hidden',
    displayText: scope => fmt(t, 'varCtxDelete', { name: varNameOf(scope) }),
    callback: scope => {
      const ws = targetWs(scope);
      const name = varNameOf(scope);
      if (ws && name) promptDeleteVariable(B, ws, name, t);
    },
  });
}
