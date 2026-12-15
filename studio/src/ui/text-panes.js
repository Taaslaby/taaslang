import { buildCodeLines } from './code-markup.js';

// Shared by the real dock and the local kit. Navigation and filters are
// view state; neither writes to the editor, runs code or duplicates a log.
function element(tag, style, text) {
  const el = document.createElement(tag);
  el.className = style;
  if (text) el.textContent = text;
  return el;
}
function tool(name, icon) {
  const node = element('button', 'ui-btn ui-btn--panel ui-btn--compact ui-text-action');
  node.type = 'button';
  node.dataset.textAction = name;
  if (icon) {
    const sign = element('span', 'ui-tool-sign', icon);
    sign.setAttribute('aria-hidden', 'true');
    node.append(sign);
  }
  return node;
}
function label(button, text) {
  button.title = text;
  button.setAttribute('aria-label', text);
}
function toolbar(view, type) {
  const panel = view.parentElement;
  panel.classList.add('ui-text-panel', 'ui-text-' + type);
  const bar = element('div', 'ui-text-toolbar');
  const feedback = element('span', 'ui-text-note');
  feedback.setAttribute('role', 'status');
  feedback.setAttribute('aria-live', 'polite');
  bar.append(feedback);
  view.before(bar);
  return { bar, panel, feedback };
}

// Always read the current value at user activation, not on render. Never
// request clipboard-read permission or claim success on a rejected write.
const notices = new WeakMap();
function announce(feedback, text) {
  clearTimeout(notices.get(feedback));
  feedback.textContent = text;
  notices.set(feedback, setTimeout(() => { feedback.textContent = ''; }, 1800));
}
export function copyText(button, read, t, feedback) {
  let ticket = 0;
  button.addEventListener('click', async () => {
    const current = ++ticket;
    const value = read();
    if (value == null) return;
    let message;
    try {
      await navigator.clipboard.writeText(value);
      message = t('copied');
    } catch { message = t('copyUnavailable'); }
    if (ticket !== current) return;
    announce(feedback, message);
  });
}

function renderLines(view, lines) {
  const frag = document.createDocumentFragment();
  for (const line of lines) {
    const row = element('span', 'code-line' + (line.error ? ' is-error' : '')
      + (line.eolError ? ' is-error-eol' : ''));
    row.dataset.line = String(line.lineNo);
    if (line.error) {
      row.dataset.error = line.shortMessage;
      row.title = line.message;
    }
    for (const seg of line.segments) {
      if (!seg.kind && !seg.error) row.append(document.createTextNode(seg.text));
      else {
        const part = element('span', [seg.kind ? 'hl-' + seg.kind : '',
          seg.error ? 'code-err-token' : ''].filter(Boolean).join(' '), seg.text);
        if (seg.error && seg.message) part.title = seg.message;
        row.append(part);
      }
    }
    frag.append(row);
    if (line.ending) frag.append(document.createTextNode(line.ending));
  }
  view.replaceChildren(frag);
}

export function mountCodeView({ view, t, reveal }) {
  const { panel, bar, feedback } = toolbar(view, 'source');
  const info = element('span', 'ui-text-info');
  const count = element('span', 'ui-text-count');
  const problem = tool('problem', '!');
  const index = element('span', 'ui-text-index');
  problem.append(index);
  const block = tool('block', '↗');
  const wrap = tool('wrap', '↵');
  const wrapText = element('span', 'ui-text-caption');
  wrap.append(wrapText);
  wrap.setAttribute('aria-pressed', 'false');
  problem.hidden = block.hidden = true;
  bar.append(info, count, element('span', 'ui-text-gap'), problem, block, wrap);
  let length = 0, faults = [], at = -1, timer;
  function describe() {
    count.textContent = '≡ ' + length;
    count.title = t('codeLineCount') + ': ' + length;
    count.setAttribute('aria-label', count.title);
    problem.hidden = !faults.length;
    const selected = faults[Math.max(0, at)];
    block.hidden = !selected?.blockId || !reveal;
    if (selected) {
      index.textContent = at < 0 ? faults.length : (at + 1) + '/' + faults.length;
      label(problem, t('codeNextError') + ' · ' + (at < 0 ? faults.length : selected.line));
      if (!block.hidden) label(block, t('showBlock') + ' · ' + selected.line);
    }
  }
  function translate() {
    view.setAttribute('aria-label', t('codeReadonly'));
    info.textContent = t('codeReadonly');
    wrapText.textContent = t('codeWrapShort');
    label(wrap, t('codeWrap'));
    if (!length) view.textContent = t('emptyCodeHint');
    describe();
  }
  function focus(lineNo) {
    if (!Number.isInteger(lineNo)) return;
    const row = view.querySelector('.code-line[data-line="' + lineNo + '"]');
    if (!row) return;
    const i = faults.findIndex(d => d.line === lineNo);
    if (i !== -1) { at = i; describe(); }
    if (!panel.hidden) {
      const rowRect = row.getBoundingClientRect(), outer = panel.getBoundingClientRect();
      const usable = outer.bottom - bar.getBoundingClientRect().bottom;
      const top = panel.scrollTop + rowRect.top - outer.bottom + usable / 2;
      const token = row.querySelector('.code-err-token')?.getBoundingClientRect();
      const left = token ? panel.scrollLeft + token.left - outer.left - panel.clientWidth / 3 : 0;
      panel.scrollTo({ top, left, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
    }
    view.querySelector('.code-line.is-error-focus')?.classList.remove('is-error-focus');
    row.classList.add('is-error-focus');
    clearTimeout(timer);
    timer = setTimeout(() => row.classList.remove('is-error-focus'), 1500);
  }
  problem.onclick = () => {
    const next = faults[(at + 1) % faults.length];
    if (!next) return;
    focus(next.line);
    announce(feedback, t('checkError') + ' · ' + next.line);
  };
  block.onclick = () => {
    const item = faults[Math.max(0, at)];
    if (item?.blockId) reveal?.(item);
  };
  wrap.onclick = () => {
    const on = view.classList.toggle('is-wrapped');
    wrap.setAttribute('aria-pressed', String(on));
    if (on) panel.scrollLeft = 0;
  };
  translate();
  return {
    translate, focus, feedback,
    render(code, spans, diagnostics) {
      const lines = code ? buildCodeLines(code, spans, diagnostics) : [];
      const last = lines.at(-1);
      if (lines.length > 1 && !last.segments.length && !last.ending && !last.error) lines.pop();
      length = lines.length;
      const previous = faults[at];
      faults = lines.filter(line => line.error).map(line => diagnostics.find(d =>
        d.severity === 'error' && d.line === line.lineNo && d.blockId) ?? { line: line.lineNo });
      at = previous ? faults.indexOf(previous) : -1;
      if (length) renderLines(view, lines);
      else view.textContent = t('emptyCodeHint');
      describe();
    },
  };
}

export function mountLogView({ view, count, t }) {
  const { panel, bar, feedback } = toolbar(view, 'log');
  const filters = element('div', 'ui-log-filters');
  filters.setAttribute('role', 'group');
  const options = ['all', 'print', 'error'];
  const keys = ['logAll', 'tabOutput', 'status.error'];
  const tabs = options.map(name => {
    const tab = tool(name);
    tab.dataset.logFilter = name;
    tab.onclick = () => filter(name);
    filters.append(tab);
    return tab;
  });
  const copy = tool('copy', '⧉');
  const clear = tool('clear', '⌫');
  bar.append(filters, element('span', 'ui-text-gap'), copy, clear);
  const empty = element('div', 'output-empty');
  view.replaceChildren();
  view.setAttribute('role', 'log');
  view.setAttribute('aria-relevant', 'additions');
  view.after(empty);
  let selected = 'all', errors = 0;
  function update() {
    const total = view.childElementCount;
    const sizes = [total, total - errors, errors];
    if (count) count.textContent = String(total);
    tabs.forEach((tab, i) => {
      tab.setAttribute('aria-pressed', String(options[i] === selected));
      const text = t(keys[i]) + ' ' + sizes[i];
      if (tab.textContent !== text) tab.textContent = text;
    });
    const shown = sizes[options.indexOf(selected)];
    empty.hidden = !!shown;
    if (!shown) empty.textContent = t(total ? 'logNoMatches' : 'emptyOutputHint');
    copy.disabled = !shown;
    clear.disabled = !total;
  }
  function filter(name) {
    selected = name;
    for (const item of view.children) item.hidden = selected !== 'all' && item.dataset.entry !== selected;
    update();
    panel.scrollTop = panel.scrollHeight;
  }
  function reset() {
    view.replaceChildren();
    selected = 'all'; errors = 0;
    feedback.textContent = '';
    update();
  }
  function translate() {
    label(copy, t('logCopy'));
    label(clear, t('logClear'));
    filters.setAttribute('aria-label', t('action.filter'));
    view.setAttribute('aria-label', t('tabOutput'));
    update();
  }
  function visible() {
    return Array.from(view.children).filter(row => !row.hidden).map(row => row.textContent).join('\n');
  }
  copyText(copy, visible, t, feedback);
  clear.onclick = () => {
    reset(); // Only this surface. Compiler and runtime diagnostics live elsewhere.
    tabs[0].focus({ preventScroll: true });
  };
  translate();
  return {
    reset, translate,
    show() {
      if (selected === 'print' && errors) filter('all');
      panel.scrollTop = panel.scrollHeight;
    },
    append(lines, isError = false) {
      if (!lines.length) return;
      const follow = !panel.hidden && panel.scrollHeight - panel.clientHeight - panel.scrollTop < 3;
      const frag = document.createDocumentFragment();
      const kind = isError ? 'error' : 'print';
      for (const text of lines) {
        const row = element('div', isError ? 'output-err' : 'output-line');
        row.dataset.entry = kind;
        row.hidden = selected !== 'all' && selected !== kind;
        row.textContent = String(text);
        frag.append(row);
      }
      if (isError) errors += lines.length;
      view.append(frag);
      update();
      if (follow) panel.scrollTop = panel.scrollHeight;
    },
  };
}
