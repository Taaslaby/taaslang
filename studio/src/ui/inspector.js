import { buildCodeLines, parseRuntimeDiagnostic } from './code-markup.js';

// The generated source is always rendered as text, even when highlighting
// fails. Span bounds are UTF-8 bytes from the compiler, not JS offsets.
export function mountInspector({ closeStage, t }) {
  const codeView = document.getElementById('code-view');
  const outputView = document.getElementById('output-view');
  const outCount = document.getElementById('out-count');
  let empty = false;
  let lastCode = '';
  let lastSpans = null;
  let lintDiagnostics = [];
  let runtimeDiagnostic = null;
  let focusTimer = null;

  function switchTab(tab) {
    if (tab === 'output') closeStage();
    document.querySelectorAll('.tab-btn').forEach((b) => {
      b.classList.toggle('is-active', b.dataset.tab === tab);
      b.setAttribute('aria-pressed', String(b.dataset.tab === tab));
      document.getElementById('panel-' + b.dataset.tab).classList.toggle('is-active', b.dataset.tab === tab);
    });
    document.getElementById('btn-copy').hidden = tab !== 'code';
  }

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  function activeDiagnostics() {
    return runtimeDiagnostic ? [...lintDiagnostics, runtimeDiagnostic] : lintDiagnostics;
  }

  function renderCode() {
    if (empty) {
      codeView.textContent = t('emptyCodeHint');
      return;
    }
    const lines = buildCodeLines(lastCode, lastSpans, activeDiagnostics());
    const frag = document.createDocumentFragment();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const trailingEmpty = i === lines.length - 1 && lines.length > 1
        && !line.segments.length && !line.ending && !line.error;
      if (trailingEmpty) continue;
      const row = document.createElement('span');
      row.className = 'code-line'
        + (line.error ? ' is-error' : '')
        + (line.eolError ? ' is-error-eol' : '');
      row.dataset.line = String(line.lineNo);
      if (line.error) {
        row.dataset.error = line.shortMessage;
        row.title = line.message;
      }
      for (const seg of line.segments) {
        if (!seg.kind && !seg.error) {
          row.appendChild(document.createTextNode(seg.text));
        } else {
          const el = document.createElement('span');
          el.className = [
            seg.kind ? `hl-${seg.kind}` : '',
            seg.error ? 'code-err-token' : '',
          ].filter(Boolean).join(' ');
          if (seg.error && seg.message) el.title = seg.message;
          el.textContent = seg.text;
          row.appendChild(el);
        }
      }
      frag.appendChild(row);
      if (line.ending) frag.appendChild(document.createTextNode(line.ending));
    }
    codeView.replaceChildren(frag);
  }

  function focusLine(lineNo, openCode = false) {
    if (!Number.isInteger(lineNo)) return;
    if (openCode) switchTab('code');
    const row = codeView.querySelector(`.code-line[data-line="${lineNo}"]`);
    if (!row) return;
    row.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    codeView.querySelectorAll('.code-line.is-error-focus').forEach(el => el.classList.remove('is-error-focus'));
    row.classList.add('is-error-focus');
    clearTimeout(focusTimer);
    focusTimer = setTimeout(() => row.classList.remove('is-error-focus'), 1200);
  }

  document.addEventListener('taas:diagnostics', (event) => {
    lintDiagnostics = Array.isArray(event.detail?.items) ? event.detail.items : [];
    renderCode();
  });

  document.addEventListener('taas:diagnostic-focus', (event) => {
    focusLine(event.detail?.line, Boolean(event.detail?.openCode));
  });

  function clearOutput() {
    outputView.replaceChildren();
    outCount.textContent = '0';
    if (runtimeDiagnostic) {
      runtimeDiagnostic = null;
      renderCode();
    }
  }

  function appendOutput(lines, isError = false) {
    for (const line of lines) {
      const div = document.createElement('div');
      div.className = isError ? 'output-err' : 'output-line';
      div.textContent = line;
      outputView.appendChild(div);
    }
    outCount.textContent = String(outputView.children.length);
    outputView.scrollTop = outputView.scrollHeight;
  }

  function source(code, spans) {
    const changed = code !== lastCode;
    empty = !code;
    lastCode = code || '';
    lastSpans = spans ?? null;
    if (changed) runtimeDiagnostic = null;
    renderCode();
  }

  return {
    source,
    showScene() { switchTab('scene'); },
    translate() { if (empty) codeView.textContent = t('emptyCodeHint'); },
    reset() {
      runtimeDiagnostic = null;
      clearOutput();
      switchTab('scene');
    },
    output: {
      append: appendOutput,
      clear: clearOutput,
      show() { switchTab('output'); },
      error(message) {
        runtimeDiagnostic = parseRuntimeDiagnostic(message);
        if (runtimeDiagnostic) renderCode();
        appendOutput([message], true);
        switchTab('output');
      },
    },
  };
}
