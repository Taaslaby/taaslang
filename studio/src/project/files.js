import { askPopup } from '../ui/popup.js';
import { mountAssetPicker } from './asset-picker.js';
import { assetsFor } from '../blockly/asset-fields.js';
import { MAX_PROJECT_BYTES, prepareProject, saveBundle } from '../blockly/bundle.js';
import { createSession, DRAFT_KEY } from './session.js';
import { localProject, projectTitle, readLocalProject, sameTitle, suggestCopy } from './title.js';
import { download } from '../ui/download.js';

export { download }; // Compatibility for callers of the old project API.

export function mountProject({ B, workspace, open, onError, onApply, onAssets, t, toast, sprites, isBusy,
  mediaAudio, onExportHtml, modules }) {
  const session = createSession(() => window.localStorage);
  const openButton = document.getElementById('btn-open-project');
  const fileMenu = document.getElementById('btn-file');
  const heading = document.getElementById('project-name');
  const indicator = document.getElementById('project-changes');
  const input = document.getElementById('project-file');
  const resume = document.getElementById('btn-continue');
  const replace = document.getElementById('btn-replace-draft');
  const message = document.getElementById('draft-status');
  let title = '';
  let fallback = 'untitled';
  const name = () => title || projectTitle(t(fallback)) || t('untitled');
  let ready = false;
  let queued = false;
  let opening = 0;
  let pending;
  let revision = 0;
  const picker = mountAssetPicker({ B, workspace, onError, onApply, onAssets, t, cancelOpen, onChange: flush, sprites, isBusy,
    mediaAudio });

  function cancelOpen() {
    pending?.abort();
    picker.cancel();
    opening++;
    openButton.disabled = false;
  }

  function display(state = session.state()) {
    picker.translate();
    const stem = name();
    const label = heading.firstElementChild;
    if (label.textContent !== stem) label.textContent = stem;
    heading.title = t('renameProject') + ': ' + stem;
    heading.setAttribute('aria-label', heading.title);
    const status = state.changed ? t('projectChanged') : state.requested ? t('requestSent') : '';
    if (indicator.textContent !== status) indicator.textContent = status;
    indicator.toggleAttribute('data-changed', !!state.changed);
    resume.hidden = !state.continue;
    replace.hidden = !state.replace;
    const value = state.message ? t(state.message) : '';
    if (message.textContent !== value) message.textContent = value;
    message.classList.toggle('is-warning', state.dirty);
    return state;
  }

  function encode() {
    try { return localProject(saveBundle(B, workspace), title); } catch { return null; }
  }

  function flush() {
    queued = false;
    if (ready) return display(session.change(encode()));
  }

  // No destructive transition while a different question is on screen.
  // Never apply an answer to a project, import ticket or local slot that
  // changed while the user was reading the question.
  async function decide(kind, opener, apply, question) {
    if (pending) return false;
    const controller = new AbortController();
    const ticket = opening;
    const version = revision;
    const previous = session.current();
    const snapshot = encode();
    const replaceDraft = kind === 'replace';
    pending = controller;
    try {
      const yes = await askPopup({
        ...(question ?? {
          title: t(replaceDraft ? 'draftReplace' : 'draftLeave'),
          text: t(replaceDraft ? 'draftReplaceConfirm' : 'draftDiscardConfirm'),
          accept: t(replaceDraft ? 'draftReplace' : 'draftSwitch'),
        }),
        cancel: t('popupCancel'), close: t('popupClose'),
        opener, signal: controller.signal,
      });
      if (!yes || controller.signal.aborted || ticket !== opening ||
          previous !== session.current() || snapshot !== encode() ||
          (snapshot === null && version !== revision)) return false;
      pending = null;
      return apply(snapshot, yes);
    } finally {
      if (pending === controller) pending = null;
    }
  }

  // Include top-level stack moves, but coalesce all events from one edit.
  workspace.addChangeListener(event => {
    if (event.isUiEvent || !ready) return;
    revision++;
    if (queued) return;
    queued = true;
    queueMicrotask(() => { if (queued) flush(); });
  });
  window.addEventListener('pagehide', flush);
  window.addEventListener('storage', event => {
    if (event.key === DRAFT_KEY || event.key === null) {
      pending?.abort();
      session.current();
      display();
    }
  });

  // No writable handle: the browser chooses the final name and destination.
  // Never claim a write to disk or use a copy to mark the original clean.
  function save(stem, copy = false) {
    try {
      const text = saveBundle(B, workspace);
      const filename = stem + '.taasbundle';
      download(text, filename, 'application/json');
      if (!copy) {
        const snapshot = localProject(text, title);
        session.change(snapshot);
        display(session.downloaded(snapshot));
      }
      toast(t('checkDownloads') + filename);
    } catch (error) {
      onError(error);
    }
  }

  function askName(copy) {
    const current = name();
    return decide('name', copy ? fileMenu : heading, (_snapshot, value) => {
      const next = projectTitle(value);
      if (copy) return save(next, true);
      if (next !== current) {
        title = next;
        flush();
      }
    }, {
      title: t(copy ? 'saveCopy' : 'renameProject'),
      text: copy ? t('copyDetails') + ' «' + current + '».' : t('renameDetails'),
      accept: t(copy ? 'downloadCopy' : 'applyName'),
      field: {
        label: t('nameLabel'),
        initial: copy ? suggestCopy(current, t('copySuffix')) : current,
        validate(value) {
          if (!projectTitle(value)) return t('invalidName');
          if (copy && sameTitle(current, value)) return t('sameName');
          return '';
        },
      },
    });
  }

  heading.addEventListener('click', () => askName(false));
  function command(action) {
    if (pending) return;
    if (action === 'new') return open('empty', undefined, undefined, fileMenu);
    if (action === 'open' && !openButton.disabled) return input.click();
    if (action === 'save') return save(name());
    if (action === 'copy') return askName(true);
    if (action === 'html') return onExportHtml?.(name());
  }

  async function load(kind, readText, filename) {
    cancelOpen();
    const ticket = ++opening;
    openButton.disabled = true;
    let candidate;
    try {
      const text = await readText();
      if (!text || ticket !== opening) {
        if (kind === 'project' && ticket === opening) throw new Error('bundleInvalid');
        return;
      }
      const file = kind === 'draft' ? readLocalProject(text) : { text, name: projectTitle(filename) };
      candidate = await prepareProject(B, file.text, modules);
      if (ticket !== opening) return;
      const trigger = kind === 'draft' ? resume : fileMenu;
      // After a version upgrade the normalized snapshot differs from the
      // original draft. Claim only the exact slot we just read, never a file.
      const draft = kind === 'draft' ? text : undefined;
      if (draft && session.current() !== draft) return;
      if (await open(kind, candidate.workspace, candidate.assets, trigger, file.name, draft, candidate.commit)) {
        toast(t(candidate.migrated ? 'projectMigrated' : kind === 'draft' ? 'draftRestored' : 'projectOpened'));
      }
    } catch (error) {
      if (ticket === opening) onError(error);
    } finally {
      if (candidate && candidate.assets !== assetsFor(workspace)) candidate.assets.dispose();
      if (ticket === opening) openButton.disabled = false;
    }
  }
  input.addEventListener('change', () => {
    const file = input.files[0];
    input.value = '';
    if (!file || openButton.disabled) return;
    load('project', async () => {
      if (file.size > MAX_PROJECT_BYTES) throw new Error('bundleLarge');
      return new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer());
    }, file.name);
  });
  resume.addEventListener('click', () => load('draft', session.current));
  replace.addEventListener('click', () => {
    if (!pending && flush()?.replace) {
      decide('replace', replace, text => display(session.change(text, true)));
    }
  });

  return {
    display, command, name, assetsChanged: picker.refreshShelf,
    mediaImported() {
      picker.refresh();
      onAssets?.();
      flush();
    },
    cancelOpen,
    switchWhenSafe(apply, opener) {
      if (pending) return false;
      if (!ready || !flush().dirty) return apply();
      return decide('switch', opener, apply);
    },
    loaded(kind, stem, draft) {
      cancelOpen();
      title = stem || (kind === 'module' ? 'taas_project' : '');
      const preset = document.querySelector('.preset-btn[data-preset="' + kind + '"]');
      fallback = kind !== 'empty' && preset ? preset.dataset.i18n : 'untitled';
      picker.refresh();
      queued = false;
      ready = true;
      display(session.start(encode(), draft));
    },
  };
}
