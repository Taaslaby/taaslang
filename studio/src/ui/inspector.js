import { parseRuntimeDiagnostic } from './code-markup.js';
import { mountCodeView, mountLogView } from './text-panes.js';
import { mountDock } from './dock.js';

// The inspector owns current source/diagnostics and their lifetimes. The
// text views own only presentation, the log entries and local controls.
export function mountInspector({ closeStage, t }) {
  const dock = mountDock();
  const log = mountLogView({
    view: document.getElementById('output-view'), count: document.getElementById('out-count'), t,
  });
  const code = mountCodeView({
    view: document.getElementById('code-view'), t,
    reveal(item) {
      // Only a diagnostic from this revision can select a Blockly block.
      if (lint.includes(item)) {
        document.dispatchEvent(new CustomEvent('taas:diagnostic-reveal', { detail: item }));
      }
    },
  });
  let source = '', spans = null, lint = [], runtimeError = null;
  function paint() {
    code.render(source, spans, runtimeError ? [...lint, runtimeError] : lint);
  }
  function show() {
    closeStage();
    dock.show('output');
    log.show();
  }

  document.addEventListener('taas:diagnostics', event => {
    lint = Array.isArray(event.detail?.items) ? event.detail.items : [];
    paint();
  });
  document.addEventListener('taas:diagnostic-focus', event => {
    if (event.detail?.openCode) dock.show('code');
    code.focus(event.detail?.line);
  });

  function clear() {
    log.reset();
    if (runtimeError) { runtimeError = null; paint(); }
  }
  return {
    source(text, highlights) {
      if (text !== source) runtimeError = null;
      source = text || '';
      spans = highlights ?? null;
      paint();
    },
    showScene: dock.leavePreview,
    feedback: code.feedback,
    translate() { code.translate(); log.translate(); },
    reset() { clear(); dock.dismiss(); },
    output: {
      append: log.append, clear, show,
      error(message) {
        runtimeError = parseRuntimeDiagnostic(message);
        paint();
        log.append([message], true);
        show();
      },
    },
  };
}
