import { popupSurface } from '../ui/popup.js';
import { download } from '../ui/download.js';
import { buildView, toolKeys } from '../pixel/view.js';
import { mountBoard } from '../pixel/board.js';
import { mountWindow } from '../pixel/window.js';
import { mountInk, mountLayers } from '../pixel/panels.js';
import { FrameTimeline, mountAnimator } from '../pixel/animator.js';
import { PixelDocument, newArt, flatten } from '../pixel/document.js';
import { encodeArt, openArt, importPng, exportPng } from '../pixel/codec.js';
import { fromBase64 } from './png.js';

const knownErrors = new Set(['pixelSizeError', 'pixelEmpty', 'pixelFileError', 'pixelDuplicateImage',
  'assetNameInvalid', 'assetInvalid', 'assetLarge', 'assetFull', 'assetObjectLocked',
  'mediaNameInvalid', 'mediaNameTaken', 'mediaAnimationInvalid', 'mediaFull']);

// All edits, imports and history are private to this surface. Only an
// explicit final action crosses the async project/registry boundary.
export async function drawAsset({ t, opener, signal, source, uses, assets, save, saveAnimation, saveVector, mountVector,
  initialMode = 'pixel', initialVector = null, animationRecord = null, initialName = '' }) {
  const layer = t('pixelLayer') + ' 1';
  let original;
  if (source) {
    try { original = await importPng(fromBase64(source.data), layer); }
    catch (err) {
      if (initialVector && err?.message === 'pixelSizeError') original = newArt(32, 32, null, layer);
      else throw err;
    }
  } else {
    original = newArt(32, 32, null, layer);
  }
  const timeline = new FrameTimeline(new PixelDocument(original), 120);
  const getDoc = () => timeline.doc;
  return popupSurface({ opener, signal }, (panel, finish) => {
    const v = buildView(panel, t, source, uses);
    if (initialName && !source) v.name.value = initialName;
    const geometry = mountWindow(panel, v, t);
    let disposed = false, busy = false, confirm, returnTo, editorMode = 'pixel', vectorCtrl = null;
    const locked = () => busy || !!confirm || disposed;
    const base = [v.header, v.commands, v.sizing, v.body, v.vectorHost, v.footer];
    const error = key => {
      const d = getDoc();
      const fallback = editorMode === 'vector' ? 'vecFooterHint' : (d.art.layers.length > 1 ? 'pixelFlat' : 'pixelHint');
      v.status.textContent = t(key || fallback);
      v.status.toggleAttribute('data-error', !!key);
    };
    const updateTitle = () => {
      const isVec = editorMode === 'vector';
      v.title.textContent = (isVec ? t('editorModeVector') : t('pixelTitle')) + (timeline.dirty || vectorCtrl?.dirty ? ' *' : '');
    };
    const board = mountBoard(v, getDoc, {
      ...mountInk(v, t),
      changed,
      error,
      locked: () => locked() || animator.playing,
      onion: () => timeline.onionPixels(),
    });
    const layers = mountLayers(v, getDoc, { t, operate });
    const animator = mountAnimator(v, timeline, {
      t, assets, changed, board, run, stem, saveAnimation, error, finish,
    });
    function setMode(next) {
      if (next === editorMode) return;
      if (next === 'vector' && !mountVector) return;
      animator.stop();
      board.cancel();
      editorMode = next;
      const isVec = next === 'vector';
      v.modePixel.setAttribute('aria-selected', String(!isVec));
      v.modePixel.setAttribute('aria-pressed', String(!isVec));
      v.modeVector.setAttribute('aria-selected', String(isVec));
      v.modeVector.setAttribute('aria-pressed', String(isVec));
      v.commands.hidden = isVec;
      v.sizing.hidden = true;
      v.body.hidden = isVec;
      v.vectorHost.hidden = !isVec;
      v.source.hidden = isVec;
      v.png.hidden = isVec;
      v.accept.hidden = isVec;
      if (v.replace) v.replace.hidden = isVec;
      panel.toggleAttribute('data-vector', isVec);
      updateTitle();
      if (isVec) {
        if (!vectorCtrl) {
          vectorCtrl = mountVector(v.vectorHost, {
            t, stem, run, error, save, saveAnimation, saveVector, finish,
            onDirty: updateTitle,
            initialVector,
            editingAnim: animationRecord,
            hasSource: !!source,
            sendToPixel(artFrames, clipName) {
              if (!artFrames?.length) return;
              const items = artFrames.map(f => ({ doc: new PixelDocument(f.art), ms: f.ms }));
              timeline.replaceAll(items, null, true);
              if (clipName) v.name.value = clipName;
              setMode('pixel');
              changed(true);
            },
          });
        }
        error('');
        vectorCtrl?.show?.();
      } else {
        vectorCtrl?.hide?.();
        changed(false);
      }
    }
    v.modePixel.onclick = () => setMode('pixel');
    v.modeVector.onclick = () => setMode('vector');
    v.modeVector.hidden = !mountVector;

    function changed(reset) {
      const d = getDoc();
      v.undo.disabled = !d.canUndo;
      v.redo.disabled = !d.canRedo;
      v.size.textContent = d.art.width + ' × ' + d.art.height;
      v.canvas.setAttribute('aria-label', t('pixelCanvas') + ', ' + v.size.textContent);
      v.title.textContent = t('pixelTitle') + (timeline.dirty ? ' *' : '');
      error('');
      layers();
      board.refresh(reset);
      animator.refresh();
    }
    function operate(callback, reset = false) {
      if (locked() || board.active) return;
      animator.stop();
      if (callback()) changed(reset);
    }
    function history(redo) {
      if (board.cancel()) return;
      operate(() => {
        board.deselect();
        const d = getDoc();
        return redo ? d.redo() : d.undo();
      });
    }
    v.undo.onclick = () => history(false);
    v.redo.onclick = () => history(true);

    function sizing(visible) {
      v.sizing.hidden = !visible;
      v.size.setAttribute('aria-expanded', String(visible));
      if (visible) {
        const d = getDoc();
        v.w.value = d.art.width; v.h.value = d.art.height;
        v.w.focus(); v.w.select();
      } else v.size.focus();
    }
    v.size.onclick = () => sizing(v.sizing.hidden);
    v.resize.onclick = () => {
      try {
        operate(() => timeline.resizeAll(v.w.valueAsNumber, v.h.valueAsNumber, v.scale.checked), true);
        sizing(false);
      } catch {
        error('pixelSizeError');
        (!v.w.value || !v.w.validity.valid ? v.w : v.h).focus();
      }
    };
    panel.addEventListener('pointerdown', event => {
      if (!v.sizing.hidden && !v.sizing.contains(event.target) && !v.size.contains(event.target)) sizing(false);
    }, true);

    // In-editor confirmation: safe default, one focus loop. Never nest
    // modal roots or let shortcuts edit Blockly behind the window.
    function ask(question, yes, callback) {
      if (locked()) return;
      returnTo = document.activeElement;
      confirm = callback;
      v.question.textContent = question;
      v.yes.textContent = v.yes.title = yes;
      v.yes.setAttribute('aria-label', yes);
      v.confirm.hidden = false;
      v.back.setAttribute('aria-describedby', v.question.id);
      for (const zone of base) zone.inert = true;
      v.back.focus();
    }
    function answer(yes) {
      const action = confirm;
      confirm = undefined;
      v.confirm.hidden = true;
      for (const zone of base) zone.inert = false;
      if (returnTo?.isConnected) returnTo.focus({ preventScroll: true });
      if (yes) action?.();
    }
    v.back.onclick = () => answer(false);
    v.yes.onclick = () => answer(true);
    function close() {
      if (locked()) return;
      animator.stop();
      vectorCtrl?.stop?.();
      board.cancel();
      if (!timeline.dirty && !vectorCtrl?.dirty) finish(false);
      else ask(t('pixelDiscard'), t('pixelLeave'), () => finish(false));
    }
    v.close.onclick = v.cancel.onclick = close;

    async function run(job) {
      if (locked() || board.active) return;
      const focus = document.activeElement;
      busy = true;
      panel.setAttribute('aria-busy', 'true');
      for (const zone of base) zone.inert = true;
      try { await job(); }
      catch (e) { if (!disposed) error(knownErrors.has(e.message) ? e.message : 'pixelFileError'); }
      finally {
        busy = false;
        if (!disposed) {
          panel.removeAttribute('aria-busy');
          for (const zone of base) zone.inert = false;
          if (focus?.isConnected) focus.focus({ preventScroll: true });
        }
      }
    }
    v.open.onclick = () => v.file.click();
    v.file.onchange = () => {
      const file = v.file.files[0];
      v.file.value = '';
      if (!file) return;
      if (/\.(taasvec|svg)$/i.test(file.name) && mountVector) {
        setMode('vector');
        run(async () => { await vectorCtrl?.openFile?.(file); });
        return;
      }
      run(async () => {
        const next = await openArt(file, layer);
        if (disposed) return;
        getDoc().replace(next);
        changed(true);
      });
    };

    function stem() {
      const name = v.name.value.trim().normalize('NFC');
      if (!name || (name !== source?.name && Array.from(name).length > 24) ||
          !/^[\p{L}\p{M}\p{N} ()_-]+$/u.test(name)) {
        throw new Error('assetNameInvalid');
      }
      return name;
    }
    v.png.onclick = () => run(async () => {
      const filename = stem() + '.png';
      const blob = await exportPng(getDoc().art);
      if (!disposed) download(blob, filename, 'image/png');
    });
    v.source.onclick = () => run(async () => download(encodeArt(getDoc().art), stem() + '.taaspixel', 'application/json'));

    function commit(mode) {
      animator.stop();
      run(async () => {
        const d = getDoc();
        const name = mode === 'replace' ? source.name : stem();
        const pixels = flatten(d.art);
        if (!pixels.some(c => c & 255)) throw new Error('pixelEmpty');
        if (source && original.width === d.art.width && original.height === d.art.height) {
          const prior = flatten(original);
          if (pixels.every((c, i) => c === prior[i])) throw new Error('pixelDuplicateImage');
        }
        const blob = await exportPng(d.art);
        if (disposed || signal?.aborted) return;
        const result = await save(new File([blob], name + '.png', { type: 'image/png' }), mode);
        if (!disposed) finish(result);
      });
    }
    v.accept.onclick = () => commit(source ? 'copy' : 'create');
    if (v.replace) {
      v.replace.onclick = () => ask('«' + source.name + '» · ' + v.replace.textContent + '. ' + t('pixelReplaceWarning'),
        t('pixelReplace'), () => commit('replace'));
    }

    return {
      initial: () => confirm ? v.back : v.canvas,
      order: () => Array.from(panel.querySelectorAll('button:enabled,input:enabled,select:enabled,[tabindex="0"]'))
        .filter(el => !el.closest('[inert]') && el.getClientRects().length > 0),
      start() {
        geometry.start();
        board.start();
        changed();
        if (initialMode === 'vector' && mountVector) setMode('vector');
      },
      destroy() { disposed = true; animator.destroy(); vectorCtrl?.destroy?.(); board.destroy(); geometry.destroy(); },
      key(e) {
        if (busy) return true;
        if (confirm) {
          if (e.key === 'Escape') { answer(false); return true; }
          return (e.ctrlKey || e.metaKey) && e.code === 'KeyS';
        }
        if (geometry.key(e)) return true;
        if (editorMode === 'vector') {
          if (vectorCtrl?.key?.(e)) return true;
          if (e.key === 'Escape') { close(); return true; }
          return false;
        }
        if (e.key === 'Escape') {
          if (!v.sizing.hidden) sizing(false);
          else if (!board.cancel() && !board.deselect()) close();
          return true;
        }
        const text = e.target.matches('input[type=text],input[type=search],input[type=number],select');
        if (e.ctrlKey || e.metaKey) {
          if (e.code === 'KeyS') { if (!e.repeat) v.source.click(); return true; }
          if (!text && ['KeyZ', 'KeyY'].includes(e.code)) {
            history(e.shiftKey || e.code === 'KeyY');
            return true;
          }
          return false;
        }
        if (text) {
          if (e.key !== 'Enter') return false;
          if (e.target === v.w || e.target === v.h) v.resize.click();
          else if (e.target === v.name) v.accept.click();
          else v.canvas.focus({ preventScroll: true });
          return true;
        }
        if (board.key(e)) return true;
        if (e.altKey || e.target.matches('input,select')) return false;
        if (timeline.length > 1 && (e.code === 'Comma' || e.code === 'Period')) {
          animator.stop();
          const step = e.code === 'Comma' ? -1 : 1;
          const next = (timeline.active + step + timeline.length) % timeline.length;
          if (timeline.select(next)) changed(false);
          return true;
        }
        const key = Object.keys(toolKeys).find(k => 'Key' + toolKeys[k] === e.code);
        if (key) { board.tool(key); v.canvas.focus({ preventScroll: true }); return true; }
        return false;
      },
    };
  });
}
