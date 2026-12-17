import { assetsFor, refreshPictureFields } from '../blockly/asset-fields.js';
import { syncBookmarks } from '../blockly/bookmarks.js';
import { sceneOf, setScene } from '../game/scene-store.js';
import { mountAssetShelf } from './asset-shelf.js';
import { drawAsset } from './pixel-editor.js';
import { mountVectorEditor } from '../vector/editor.js';
import { mountMediaShelf } from '../ui/media-shelf.js';
import { chooseMediaScript } from '../ui/media-use.js';
import { connectMedia, mediaScripts } from '../blockly/sprite-events.js';

// Edit the actual portable blocks, never a hidden "current background" flag.
// A direct insertion preserves the whole previous stack, including its IDs.
export function applyBackground(B, workspace, id, selected) {
  if (!assetsFor(workspace)?.get(id)) throw new Error('assetMissing');
  const enabled = b => b.isEnabled() && !b.getInheritedDisabled();
  const type = 'taas_game_background';
  const slot = 'ASSET';
  let start = workspace.getBlocksByType('taas_on_start', true).find(enabled);
  let target = selected?.workspace === workspace && selected.type === type && enabled(selected) ? selected : null;
  for (let b = start?.getInputTargetBlock('BODY'); b && !target; b = b.getNextBlock()) {
    if (b.type === type && enabled(b)) target = b;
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

export function mountAssetPicker({ B, workspace, onError, t, cancelOpen, onChange, onApply, onAssets, sprites, isBusy,
  mediaAudio }) {
  const button = document.getElementById('btn-asset');
  const input = document.getElementById('asset-file');
  const select = document.getElementById('asset-select');
  const apply = document.getElementById('btn-asset-apply');
  const objectInput = document.getElementById('asset-object-file');
  const canvas = document.getElementById('stage-canvas');
  let task;
  const canPlace = () => !task && !isBusy() && sprites.canPlaceAsset();
  const canEdit = () => !task && !isBusy();
  const shelf = mountAssetShelf({ workspace, t, canPlace, canEdit,
    onPick: () => objectInput.click(),
    onDraw: opener => editDrawing(opener),
    onEdit: (source, uses, opener) => editDrawing(opener, source, uses),
    place: (record, role = 'sprite') => {
      if (!canPlace()) return;
      cancelOpen();
      try {
        const id = sprites.placeAsset(record, undefined, record.name, role);
        if (!id) throw new Error('assetObjectLocked');
        sprites.revealAssetObject(id);
        shelf.refresh();
        onChange();
      } catch (error) { onError(error); }
    },
    setBackground: record => {
      if (!canEdit()) return;
      cancelOpen();
      try {
        const enabled = b => b.isEnabled() && !b.getInheritedDisabled();
        const hasBgBlock = workspace.getBlocksByType('taas_game_background', false).some(enabled);
        const scene = sceneOf(workspace);
        if (!hasBgBlock && scene.nodes.length) {
          setScene(B, workspace, { ...scene, background: record.id });
          sprites.refresh(true);
          shelf.refresh();
          onChange();
        } else {
          const block = applyBackground(B, workspace, record.id, B.common?.getSelected?.());
          onApply(block);
          shelf.refresh();
        }
      } catch (error) { onError(error); }
    },
  });
  const media = mountMediaShelf({ t, canEdit,
    assets: () => assetsFor(workspace), audio: mediaAudio, onUse: useMedia,
    onEditVector: (vec, clip, opener) => {
      const src = vec?.asset ? assetsFor(workspace)?.get(vec.asset)?.record : undefined;
      const uses = src ? { objects: [], references: 0, background: false, animations: clip ? [clip.name] : [] } : undefined;
      return editDrawing(opener, src, uses, { initialMode: 'vector', vectorRecord: vec, animationRecord: clip });
    },
    transaction: mediaTransaction,
  });
  let shelfQueued = false;
  function refreshShelf() {
    if (shelfQueued) return;
    shelfQueued = true;
    queueMicrotask(() => { shelfQueued = false; shelf.refresh(); media.refresh(); });
  }
  workspace.addChangeListener(event => { if (!event.isUiEvent) refreshShelf(); });

  function cancel() {
    task?.abort();
    task = undefined;
    button.disabled = false;
    delete canvas.dataset.assetDrop;
    media.cancel();
    refreshShelf();
  }

  function translate() {
    button.title = t('assetImport');
    select.setAttribute('aria-label', t('assetList'));
    apply.title = t('assetApply');
    shelf.refresh();
    media.refresh();
  }

  function refresh(id = select.value) {
    const records = assetsFor(workspace).records;
    select.replaceChildren(...records.map(file => new Option(file.name, file.id)));
    select.hidden = apply.hidden = !records.length;
    refreshPictureFields(workspace);
    if (records.some(record => record.id === id)) select.value = id;
    translate();
  }

  function useMedia(id, opener) {
    return mediaTransaction(async (project, signal, current) => {
      const record = project.findMedia(id)?.record;
      if (!record) throw new Error('mediaMissing');
      const { unchanged: sameWorkspace, ...context } = sprites.mediaContext();
      const unchanged = () => current() && project.findMedia(id)?.record === record && sameWorkspace();
      const target = await chooseMediaScript({
        ...context, t, opener, signal, name: record.name, unchanged,
        scripts: (owner, event) => mediaScripts(workspace, owner, event),
      });
      if (!target || !current()) return false;
      if (!unchanged()) throw new Error('mediaInsertStale');
      sprites.revealMedia(connectMedia(B, workspace, target, id));
      return true;
    }, false);
  }

  async function mediaTransaction(operation, editsAssets = true) {
    if (!canEdit()) return;
    cancelOpen();
    const project = assetsFor(workspace);
    const pending = new AbortController();
    task = pending;
    button.disabled = true;
    refreshShelf();
    const current = () => task === pending && project === assetsFor(workspace) && !isBusy();
    try {
      const result = await operation(project, pending.signal, current);
      if (!current() || !result) return;
      if (editsAssets) {
        refresh();
        onAssets(); // clip data may change generated setup without a Blockly event
      }
      onChange();
    } catch (error) {
      if (current()) onError(error);
    } finally {
      if (pending === task) cancel();
    }
  }

  button.addEventListener('click', () => input.click());
  async function editDrawing(opener, source, uses, opts = {}) {
    if (!canEdit() || (!source && !opts.vectorRecord && !canPlace())) return;
    cancelOpen();
    const project = assetsFor(workspace);
    const pending = new AbortController();
    task = pending;
    button.disabled = true;
    shelf.refresh();
    const current = () => pending === task && assetsFor(workspace) === project && !isBusy();
    let activeVec = opts.vectorRecord ?? (source ? project.vectorForAsset(source.id) : null);
    let activeAnim = opts.animationRecord ?? (activeVec?.animation ? project.findMedia(activeVec.animation)?.record ?? null : null);
    const openInVector = opts.initialMode === 'vector' || !!activeVec;
    try {
      const result = await drawAsset({
        t, signal: pending.signal, opener, source, uses, assets: project,
        mountVector: mountVectorEditor,
        initialMode: openInVector ? 'vector' : 'pixel',
        initialVector: activeVec?.data ?? null,
        animationRecord: activeAnim,
        initialName: activeAnim?.name || activeVec?.name || '',
        async save(file, mode, meta) {
          if (!current()) throw new Error('assetObjectLocked');
          if (mode === 'replace') {
            let record = source;
            try { record = await project.replaceFile(source, file, pending.signal); }
            catch (err) {
              if (err?.message !== 'pixelDuplicateImage' || !meta?.vectorData) throw err;
            }
            if (meta?.vectorData) {
              activeVec = project.putVector({
                name: record.name, data: meta.vectorData, asset: record.id,
                ...(activeAnim ? { animation: activeAnim.id } : {}),
              }, activeVec || undefined);
            }
            return { record, replaced: true };
          }
          let id;
          const original = new Set(project.records);
          const record = await project.importFile(file, pending.signal, entry => {
            if (!current()) throw new Error('assetObjectLocked');
            if (source) {
              if (original.has(entry)) throw new Error('pixelDuplicateImage');
            } else if (!sprites.canPlaceAsset() ||
                !(id = sprites.placeAsset(entry, undefined, file.name.replace(/\.png$/i, '')))) {
              throw new Error('assetObjectLocked');
            }
          });
          if (meta?.vectorData) {
            activeVec = project.putVector({ name: record.name, data: meta.vectorData, asset: record.id }, activeVec || undefined);
          }
          return { record, id };
        },
        async saveVector({ name, data }) {
          if (!current()) throw new Error('assetObjectLocked');
          activeVec = project.putVector({
            name, data,
            ...(source ? { asset: source.id } : activeVec?.asset ? { asset: activeVec.asset } : {}),
            ...(activeAnim ? { animation: activeAnim.id } : {}),
          }, activeVec || undefined);
          refresh();
          onAssets();
          onChange();
          return activeVec;
        },
        async saveAnimation({ name, frames, loop, vectorData }, previous) {
          if (!current()) throw new Error('assetObjectLocked');
          const refs = [];
          let firstRecord = null;
          for (const item of frames) {
            const rec = await project.importFile(item.file, pending.signal);
            if (!firstRecord) firstRecord = rec;
            refs.push({ asset: rec.id, ms: item.ms });
          }
          let clipName = name;
          const prevAnim = previous || null;
          const taken = new Set(project.media.filter(m => m !== prevAnim && Array.isArray(m.frames)).map(m => m.name.toLowerCase()));
          if (taken.has(clipName.toLowerCase())) {
            let n = 2;
            while (taken.has((clipName + ' ' + n).toLowerCase())) n++;
            clipName = (clipName + ' ' + n).slice(0, 32).trim();
          }
          const clip = project.putAnimation({ name: clipName, frames: refs, loop }, prevAnim || undefined);
          if (vectorData) {
            activeAnim = clip;
            activeVec = project.putVector({
              name: clip.name, data: vectorData, animation: clip.id,
              ...(firstRecord ? { asset: firstRecord.id } : {}),
            }, activeVec || undefined);
          }
          let id;
          if (!source && !prevAnim && firstRecord && sprites.canPlaceAsset()) {
            id = sprites.placeAsset(firstRecord, undefined, clip.name);
          }
          refresh(firstRecord?.id);
          onAssets();
          onChange();
          return { record: firstRecord, clip, id, closeAfter: false };
        },
      });
      if (!current() || !result) return;
      if (result.record) refresh(result.record.id);
      if (result.id) sprites.revealAssetObject(result.id);
      else if (result.replaced) {
        syncBookmarks(workspace, workspace.getAllBlocks(false));
        sprites.refresh(true);
      } else onAssets();
      onChange();
    } catch (error) {
      if (current()) onError(error);
    } finally {
      if (pending === task) cancel();
    }
  }

  async function importAsset(getFile, create, point) {
    if (task || (create && !canPlace())) return;
    cancelOpen();
    const pending = new AbortController();
    task = pending;
    button.disabled = true;
    shelf.refresh();
    try {
      const file = await getFile(pending.signal);
      if (!file || pending !== task) return;
      let id;
      const record = await assetsFor(workspace).importFile(file, pending.signal, create ? entry => {
        if (isBusy() || !sprites.canPlaceAsset() ||
            !(id = sprites.placeAsset(entry, point, file.name.replace(/\.png$/i, '')))) {
          throw new Error('assetObjectLocked');
        }
      } : undefined);
      if (pending !== task) return;
      refresh(record.id);
      if (id) sprites.revealAssetObject(id);
      else onAssets();
      onChange();
    } catch (error) {
      if (pending === task) onError(error);
    } finally {
      if (pending === task) cancel();
    }
  }

  for (const [control, create] of [[input, false], [objectInput, true]]) {
    control.addEventListener('change', () => {
      const file = control.files[0];
      control.value = '';
      if (file) importAsset(() => file, create);
    });
  }

  const hasFiles = event => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  canvas.addEventListener('dragover', event => {
    if (!hasFiles(event)) return;
    event.preventDefault(); // Don't navigate to a dropped file.
    const allowed = canPlace() && !!sprites.assetDropPoint(event);
    event.dataTransfer.dropEffect = allowed ? 'copy' : 'none';
    canvas.toggleAttribute('data-asset-drop', allowed);
  });
  canvas.addEventListener('dragleave', () => { delete canvas.dataset.assetDrop; });
  canvas.addEventListener('drop', event => {
    delete canvas.dataset.assetDrop;
    if (!hasFiles(event)) return;
    event.preventDefault();
    event.stopPropagation();
    if (!canPlace()) return onError(new Error('assetObjectLocked'));
    const point = sprites.assetDropPoint(event);
    if (!point) return onError(new Error('assetDropOutside'));
    const [file] = event.dataTransfer.files;
    if (!file || event.dataTransfer.files.length !== 1) return onError(new Error('assetDropOne'));
    importAsset(() => file, true, point);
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
  return { refresh, translate, cancel, refreshShelf };
}
