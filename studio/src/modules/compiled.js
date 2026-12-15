import { addModule, compiledModuleStyles, registeredModules } from './registry.js';
import { composeToolbox } from './toolbox.js';

const LIMIT = 256 * 1024;

function example({ type, fields, inputs, blockKind }) {
  const node = { type, ...(fields && Object.keys(fields).length && { fields }), ...(inputs && Object.keys(inputs).length && { inputs }) };
  const body = blockKind === 'statement'
    ? node
    : { type: 'taas_print', inputs: { VAL: { block: node } } };
  const hat = { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: body } } };
  return { blocks: { languageVersion: 0, blocks: [hat] } };
}

function syncStyles() {
  if (typeof document === 'undefined') return;
  let el = document.getElementById('compiled-module-style');
  const css = compiledModuleStyles();
  if (!css) { el?.remove(); return; }
  if (!el) {
    el = document.createElement('style');
    el.id = 'compiled-module-style';
    document.head.append(el);
  }
  el.textContent = css;
}

export function mountModulePicker({ B, workspace, toolbox, generator, runtime, t, isBusy, open, onError }) {
  const picker = document.getElementById('module-picker');
  if (!runtime.cancel) return null;
  picker.hidden = false;
  const input = document.getElementById('module-file');
  const choose = document.getElementById('btn-module');
  const demo = document.getElementById('btn-module-example');
  let selected;
  let pending;

  function cancelPending() {
    if (!pending) return;
    pending.abort();
    pending = undefined;
    choose.disabled = demo.disabled = false;
  }

  function displayToolbox() {
    syncStyles();
    workspace.updateToolbox(composeToolbox(toolbox));
  }

  function showConnected() {
    const all = registeredModules();
    if (!all.includes(selected)) selected = all.at(-1);
    document.getElementById('module-name').textContent = all.map(m => m.info.name).join(' · ');
    demo.hidden = !selected;
  }

  // Inspection is read-only. A file import may still be rejected or superseded.
  async function inspect(bytes, expectedName, signal, current = () => true) {
    if (isBusy()) throw new Error('moduleStop');
    if (bytes.length > LIMIT) throw new Error('moduleLarge');
    if (!globalThis.crypto?.subtle) throw new Error('moduleSecure');
    const [info, hash] = await Promise.all([
      runtime.request('inspectModule', bytes, signal),
      crypto.subtle.digest('SHA-256', bytes),
    ]);
    const sha256 = Array.from(new Uint8Array(hash), x => x.toString(16).padStart(2, '0')).join('');
    if (!current()) return undefined;
    if (!info.ok) throw new Error(info.error);
    if (expectedName && info.name !== expectedName) throw new Error('bundleInvalid');
    return () => {
      if (isBusy()) throw new Error('moduleStop');
      return addModule(B, generator, { ...info, sha256 }, bytes);
    };
  }

  function refresh() {
    displayToolbox();
    showConnected();
  }

  async function accept(bytes, ticket) {
    const register = await inspect(bytes, null, ticket.signal, () => ticket === pending);
    if (!register || ticket !== pending) return;
    const { entry, undo } = register();
    try {
      displayToolbox();
    } catch (error) {
      undo();
      displayToolbox();
      throw error;
    }
    selected = entry;
    showConnected();
  }

  choose.addEventListener('click', () => input.click());
  input.addEventListener('change', async () => {
    const file = input.files[0];
    input.value = '';
    if (!file) return;
    cancelPending();
    const ticket = new AbortController();
    pending = ticket;
    choose.disabled = demo.disabled = true;
    try {
      if (file.size > LIMIT) throw new Error('moduleLarge');
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (ticket !== pending) return;
      await accept(bytes, ticket);
    } catch (error) {
      if (ticket === pending) onError(t(error.message));
    } finally {
      if (ticket === pending) {
        pending = undefined;
        choose.disabled = demo.disabled = false;
      }
    }
  });
  demo.addEventListener('click', () => open(selected.example ? selected.example() : example(selected.blocks[0])));
  return {
    cancelPending,
    inspect, refresh,
    async prepare(signal) {
      // A stopped Worker loses its module cache. Rehydrate only accepted bytes.
      for (const { info, bytes } of registeredModules()) {
        const result = await runtime.request('installModule', bytes, signal);
        if (!result.ok || result.name !== info.name || result.fingerprint !== info.fingerprint) {
          throw new Error(result.error ?? t('moduleInvalid'));
        }
      }
    },
  };
}
