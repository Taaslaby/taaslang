import { assetsFor, refreshPictureFields } from '../blockly/asset-fields.js';
import { STORY_BLOCKS } from '../story/blocks.js';

// Edit the actual portable blocks, never a hidden "current background" flag.
// A direct insertion preserves the whole previous stack, including its IDs.
export function applyBackground(B, workspace, id, selected) {
  if (!assetsFor(workspace)?.get(id)) throw new Error('assetMissing');
  const enabled = b => b.isEnabled() && !b.getInheritedDisabled();
  const story = workspace.getAllBlocks(false).some(b => STORY_BLOCKS.includes(b.type) && enabled(b));
  const type = story ? 'taas_story_place' : 'taas_game_background';
  const slot = story ? 'PLACE' : 'ASSET';
  let start = workspace.getBlocksByType('taas_on_start', true).find(enabled);
  let target = selected?.workspace === workspace && selected.type === type && enabled(selected) ? selected : null;
  for (let b = start?.getInputTargetBlock('BODY'); b && !target; b = b.getNextBlock()) {
    if (b.type === type && enabled(b)) target = b;
    if (story && b.type === 'taas_story_line') break;
  }
  function create(type) {
    const b = workspace.newBlock(type);
    b.initSvg?.();
    b.render?.();
    return b;
  }
  B.Events.setGroup(true);
  try {
    if (!target) {
      if (!start) {
        start = create('taas_on_start');
        start.moveBy(24, 24);
      }
      target = create(type);
      const input = start.getInput('BODY').connection;
      const previous = input.targetConnection;
      if (previous) {
        input.disconnect();
        target.nextConnection.connect(previous);
      }
      input.connect(target.previousConnection);
    }
    const field = target.getField(slot);
    field.getOptions(false); // refresh Blockly's cached menu after a new import
    field.setValue(id);
  } finally {
    B.Events.setGroup(false);
  }
  return target;
}

export function mountAssetPicker({ B, workspace, onError, t, cancelOpen, onChange, onApply, onAssets }) {
  const button = document.getElementById('btn-asset');
  const input = document.getElementById('asset-file');
  const select = document.getElementById('asset-select');
  const apply = document.getElementById('btn-asset-apply');
  let task;

  function cancel() {
    task?.abort();
    task = undefined;
    button.disabled = false;
  }

  function translate() {
    button.title = t('assetImport');
    select.setAttribute('aria-label', t('assetList'));
    apply.title = t('assetApply');
  }

  function refresh(id = select.value) {
    const records = assetsFor(workspace).records;
    select.replaceChildren(...records.map(file => new Option(file.name, file.id)));
    select.hidden = apply.hidden = !records.length;
    refreshPictureFields(workspace);
    if (records.some(record => record.id === id)) select.value = id;
    translate();
  }

  button.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file || button.disabled) return;
    cancelOpen();
    const pending = new AbortController();
    task = pending;
    button.disabled = true;
    try {
      const record = await assetsFor(workspace).importFile(file, pending.signal);
      if (pending !== task) return;
      refresh(record.id);
      onAssets();
      onChange(); // A file alone is a project edit even before a block uses it.
    } catch (error) {
      if (pending === task) onError(error);
    } finally {
      if (pending === task) cancel();
    }
  });

  apply.addEventListener('click', () => {
    cancelOpen();
    try {
      applyBackground(B, workspace, select.value, B.common.getSelected());
      onApply(B.serialization.workspaces.save(workspace));
    } catch (error) {
      onError(error);
    }
  });
  return { refresh, translate, cancel };
}
