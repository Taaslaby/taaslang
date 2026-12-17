// Scratch-style dynamic "My Blocks" (Үлэ / Функции) for TaasLang Studio.
// Every custom block stays a real `taas_func_def` + `taas_func_call(_stmt)` pair,
// preserving 100% .taasbundle compatibility and real Taas VM execution.
import { askPopup } from '../ui/popup.js';
import { validateVarName } from './variables.js';

export const FUNCTIONS_CATEGORY = 'TAAS_FUNCTIONS';
export const CREATE_FUNC_CALLBACK = 'TAAS_CREATE_FUNC';

const MAX_PARAMS = 12;
const fmt = (t, key, vars = {}) => String(t(key)).replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ''));
const numShadow = (n) => ({ shadow: { type: 'taas_number', fields: { NUM: n } } });
const txtShadow = (s) => ({ shadow: { type: 'taas_text', fields: { TEXT: s } } });
const slotName = (i) => (i ? 'ARG' + (i + 1) : 'ARG');

/** Parse a comma-separated parameter string into clean non-empty identifiers. */
export function parseParams(raw) {
  return String(raw ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean)
    .slice(0, MAX_PARAMS);
}

/** Validate a comma-separated parameter list; returns null or { key, name }. */
export function validateParamList(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return null;
  const parts = text.split(',');
  if (parts.length > MAX_PARAMS) return { key: 'funcErrTooManyParams', name: '' };
  const seen = new Set();
  for (const part of parts) {
    const clean = part.trim();
    if (!clean) return { key: 'funcErrParamEmpty', name: '' };
    const err = validateVarName(clean, seen);
    if (err) return { key: err === 'varErrExists' ? 'funcErrParamDup' : err, name: clean };
    seen.add(clean);
  }
  return null;
}

/** Collect every defined user function on the workspace (`taas_func_def`). */
export function workspaceFunctions(workspace) {
  const ws = workspace?.targetWorkspace ?? workspace;
  if (!ws || ws.isFlyout) return [];
  const seen = new Map();
  for (const b of ws.getTopBlocks(true)) {
    if (b.type !== 'taas_func_def') continue;
    const name = (b.getFieldValue('NAME') || '').trim();
    if (!name || seen.has(name)) continue;
    const params = parseParams(b.getFieldValue('PARAMS'));
    seen.set(name, { id: b.id, name, params });
  }
  return [...seen.values()];
}

/** Create a real `үлэ name(params)` hat block in one atomic Undo step. */
export function createFunctionBlock(B, workspace, name, params = [], withReturn = false) {
  const cleanName = String(name).trim();
  const cleanParams = Array.isArray(params) ? params.filter(Boolean) : parseParams(params);
  const group = B.Events.getGroup();
  if (!group) B.Events.setGroup(true);
  try {
    const def = workspace.newBlock('taas_func_def');
    def.setFieldValue(cleanName, 'NAME');
    def.setFieldValue(cleanParams.join(', '), 'PARAMS');
    def.initSvg?.();
    if (withReturn) {
      const ret = workspace.newBlock('taas_return');
      const num = workspace.newBlock('taas_number');
      num.setFieldValue(0, 'NUM');
      ret.initSvg?.();
      num.initSvg?.();
      ret.getInput('VAL').connection.connect(num.outputConnection);
      def.getInput('BODY').connection.connect(ret.previousConnection);
    }
    const existing = workspace.getTopBlocks(true).filter(b => b !== def);
    let x = 24;
    let y = 24;
    if (existing.length) {
      const boxes = existing.map(b => b.getBoundingRectangle?.()).filter(Boolean);
      if (boxes.length) {
        x = Math.round(Math.min(...boxes.map(r => r.left)));
        y = Math.round(Math.max(...boxes.map(r => r.bottom)) + 36);
      } else {
        y = Math.round(Math.max(...existing.map(b => b.getRelativeToSurfaceXY().y)) + 110);
      }
    }
    def.moveBy(x, y);
    def.render?.();
    return def;
  } finally {
    if (!group) B.Events.setGroup(false);
  }
}

/** Rename a function and all its call blocks in one atomic Undo step. */
export function renameFunction(B, workspace, oldName, newName) {
  const from = String(oldName).trim();
  const to = String(newName).trim();
  if (!from || !to || from === to) return 0;
  let count = 0;
  const group = B.Events.getGroup();
  if (!group) B.Events.setGroup(true);
  try {
    for (const b of workspace.getAllBlocks(false)) {
      if (['taas_func_def', 'taas_func_call', 'taas_func_call_stmt'].includes(b.type)) {
        if ((b.getFieldValue('NAME') || '').trim() === from) {
          b.setFieldValue(to, 'NAME');
          count++;
        }
      }
    }
  } finally {
    if (!group) B.Events.setGroup(false);
  }
  return count;
}

function callInputs(params) {
  const inputs = {};
  for (let i = 0; i < params.length; i++) {
    inputs[slotName(i)] = numShadow(0);
  }
  return inputs;
}

/** Build the dynamic Scratch-style flyout contents for the `Үлэ / Функции` category. */
export function buildFunctionsFlyout(workspace, t) {
  const defs = workspaceFunctions(workspace);
  const items = [
    { kind: 'label', text: t('catFunctions') },
    {
      kind: 'button',
      text: t('funcCreateBtn'),
      callbackKey: CREATE_FUNC_CALLBACK,
      'web-class': 'taas-var-create-btn',
    },
  ];

  for (const fn of defs) {
    const arity = String(fn.params.length);
    const inputs = callInputs(fn.params);
    items.push(
      { kind: 'label', text: `үлэ ${fn.name}(${fn.params.join(', ')})` },
      {
        kind: 'block',
        type: 'taas_func_call_stmt',
        fields: { NAME: fn.name, ARITY: arity },
        inputs,
        gap: 8,
      },
      {
        kind: 'block',
        type: 'taas_func_call',
        fields: { NAME: fn.name, ARITY: arity },
        inputs,
        gap: fn.params.length ? 8 : 16,
      },
    );
    for (let i = 0; i < fn.params.length; i++) {
      items.push({
        kind: 'block',
        type: 'taas_var_get',
        fields: { NAME: fn.params[i] },
        gap: i === fn.params.length - 1 ? 16 : 6,
      });
    }
  }

  items.push(
    { kind: 'label', text: t('funcReturnSection') },
    { kind: 'block', type: 'taas_return', inputs: { VAL: numShadow(0) }, gap: 14 },
    { kind: 'block', type: 'taas_func_def', gap: 10 },
    { kind: 'block', type: 'taas_func_call_stmt', inputs: { ARG: txtShadow('Дойду') }, gap: 8 },
    { kind: 'block', type: 'taas_func_call', inputs: { ARG: txtShadow('Дойду') } },
  );
  return items;
}

function selectFunctionsCategory(workspace) {
  const toolbox = workspace.getToolbox?.();
  if (!toolbox) return;
  const item = toolbox.getToolboxItems?.().find(
    it => (it.getToolboxItemDef?.() ?? it.toolboxItemDef_)?.custom === FUNCTIONS_CATEGORY,
  );
  if (!item) return;
  if (toolbox.getSelectedItem?.() === item) toolbox.clearSelection?.();
  toolbox.setSelectedItem(item);
}

function refreshFunctionsFlyout(workspace) {
  const toolbox = workspace.getToolbox?.();
  const selected = toolbox?.getSelectedItem?.();
  if (selected && selected.getToolboxItemDef?.()?.custom === FUNCTIONS_CATEGORY) {
    toolbox.refreshSelection();
  }
}

async function promptCreateFunction(B, workspace, t, opener = null) {
  const existing = new Set(workspaceFunctions(workspace).map(f => f.name));
  const wrap = document.createElement('div');
  wrap.className = 'ui-popup-stack';

  const paramLbl = document.createElement('label');
  paramLbl.className = 'ui-popup-field';
  paramLbl.textContent = t('funcParamsLabel');
  const paramInput = document.createElement('input');
  paramInput.className = 'ui-field';
  paramInput.type = 'text';
  paramInput.autocomplete = 'off';
  paramInput.spellcheck = false;
  paramInput.placeholder = t('funcParamsPlaceholder');
  paramLbl.append(paramInput);

  const paramErr = document.createElement('div');
  paramErr.className = 'ui-popup-error';
  paramErr.hidden = true;

  const retLbl = document.createElement('label');
  retLbl.className = 'ui-popup-check';
  const retBox = document.createElement('input');
  retBox.type = 'checkbox';
  const retSpan = document.createElement('span');
  retSpan.textContent = t('funcWithReturn');
  retLbl.append(retBox, retSpan);

  wrap.append(paramLbl, paramErr, retLbl);

  const answer = await askPopup({
    title: t('funcCreateTitle'),
    text: t('funcCreateHint'),
    accept: t('varCreateAccept'),
    cancel: t('popupCancel'),
    close: t('popupClose'),
    opener: () => opener,
    field: {
      label: t('funcNameLabel'),
      initial: '',
      validate(raw) {
        const err = validateVarName(raw, existing);
        if (err) return t(err === 'varErrExists' ? 'funcErrExists' : err);
        const perr = validateParamList(paramInput.value);
        if (perr) {
          paramErr.textContent = fmt(t, perr.key, { name: perr.name });
          paramErr.hidden = false;
          return paramErr.textContent;
        }
        paramErr.hidden = true;
        return '';
      },
    },
    extra: { element: wrap, order: [paramInput, retBox] },
  });
  if (!answer || typeof answer !== 'string') return null;
  const name = answer.trim();
  const params = parseParams(paramInput.value);
  createFunctionBlock(B, workspace, name, params, retBox.checked);
  selectFunctionsCategory(workspace);
  return name;
}

async function promptRenameFunction(B, workspace, oldName, t) {
  const wasOpen = workspace.getToolbox?.()?.getSelectedItem?.()?.getToolboxItemDef?.()?.custom === FUNCTIONS_CATEGORY;
  const existing = new Set(workspaceFunctions(workspace).map(f => f.name));
  const answer = await askPopup({
    title: t('funcRenameTitle'),
    text: fmt(t, 'funcRenameHint', { name: oldName }),
    accept: t('varRenameAccept'),
    cancel: t('popupCancel'),
    close: t('popupClose'),
    field: {
      label: t('funcNameLabel'),
      initial: oldName,
      validate(raw) {
        const err = validateVarName(raw, existing, oldName);
        return err ? t(err === 'varErrExists' ? 'funcErrExists' : err) : '';
      },
    },
  });
  if (!answer || typeof answer !== 'string') return;
  const next = answer.trim();
  if (next === oldName) return;
  renameFunction(B, workspace, oldName, next);
  if (wasOpen) selectFunctionsCategory(workspace);
}

const contextRegistered = new WeakSet();

export function registerFunctionsUI(B, workspace, t) {
  workspace.registerToolboxCategoryCallback(FUNCTIONS_CATEGORY, ws => buildFunctionsFlyout(ws, t));
  workspace.registerButtonCallback(CREATE_FUNC_CALLBACK, btn => {
    promptCreateFunction(B, workspace, t, btn?.getSvgRoot?.() ?? null);
  });

  let refreshQueued = false;
  workspace.addChangeListener(event => {
    if (event.isUiEvent || refreshQueued) return;
    if (event.type !== B.Events.BLOCK_CREATE && event.type !== B.Events.BLOCK_DELETE &&
        event.type !== B.Events.BLOCK_CHANGE && event.type !== B.Events.FINISHED_LOADING) return;
    refreshQueued = true;
    queueMicrotask(() => {
      refreshQueued = false;
      refreshFunctionsFlyout(workspace);
    });
  });

  if (contextRegistered.has(B) || !B.ContextMenuRegistry?.registry) return;
  contextRegistered.add(B);

  const fnNameOf = block => {
    if (!block || !['taas_func_def', 'taas_func_call', 'taas_func_call_stmt'].includes(block.type)) return null;
    const name = (block.getFieldValue('NAME') || '').trim();
    return name || null;
  };
  const targetWs = block => block.workspace?.targetWorkspace ?? block.workspace;

  B.ContextMenuRegistry.registry.register({
    id: 'taas_func_rename',
    scopeType: B.ContextMenuRegistry.ScopeType.BLOCK,
    weight: 4,
    displayText: scope => fmt(t, 'funcCtxRename', { name: fnNameOf(scope.block) ?? '' }),
    preconditionFn: scope => (fnNameOf(scope.block) ? 'enabled' : 'hidden'),
    callback: scope => {
      const name = fnNameOf(scope.block);
      if (name) promptRenameFunction(B, targetWs(scope.block), name, t);
    },
  });

  B.ContextMenuRegistry.registry.register({
    id: 'taas_func_goto',
    scopeType: B.ContextMenuRegistry.ScopeType.BLOCK,
    weight: 5,
    displayText: () => t('funcCtxGoto'),
    preconditionFn: scope => {
      const b = scope.block;
      if (!b || b.type === 'taas_func_def') return 'hidden';
      const name = fnNameOf(b);
      if (!name) return 'hidden';
      const def = workspaceFunctions(targetWs(b)).find(f => f.name === name);
      return def ? 'enabled' : 'hidden';
    },
    callback: scope => {
      const ws = targetWs(scope.block);
      const def = workspaceFunctions(ws).find(f => f.name === fnNameOf(scope.block));
      if (def) {
        ws.centerOnBlock?.(def.id, true);
        ws.getBlockById?.(def.id)?.select?.();
      }
    },
  });
}
