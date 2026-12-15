import { createChecker } from './checker.js';
import { revealBlock } from '../blockly/reveal.js';

export function mountDiagnostics({ B, workspace, runtime, t }) {
  const panel = document.getElementById('diagnostics');
  let items = [];

  function reveal(id) {
    const block = workspace.getBlockById(id);
    revealBlock(B, workspace, block);
  }

  document.addEventListener('taas:diagnostic-reveal', event => {
    const item = event.detail;
    if (items.includes(item) && item.blockId) reveal(item.blockId);
  });

  function row(item) {
    const block = item.blockId && workspace.getBlockById(item.blockId);
    const hasLine = Number.isInteger(item.line);
    const el = document.createElement(block || hasLine ? 'button' : 'div');
    el.className = 'diagnostic diagnostic-' + item.severity;
    const prefix = item.severity === 'error' ? t('checkError') : t('checkWarning');
    const location = item.line ? ' ' + item.line + (item.column ? ':' + item.column : '') : '';
    const count = item.count > 1 ? ' (' + item.count + ')' : '';
    let message = item.hint ? t(item.hint) : item.message;
    if (item.values) message = message.replace(/\{(\w+)\}/g, (_, key) => item.values[key]);
    // Keep the original compiler detail in the title. Give a first-time
    // learner an action instead of the parser's internal token name.
    if (/^(переменнай|функция|параметр) аата наада/.test(item.message || '')) {
      message = t('checkName');
      el.title = item.message;
    }
    el.textContent = prefix + location + ': ' + message + count;
    if (block || hasLine) {
      el.type = 'button';
      if (block) {
        el.dataset.blockId = item.blockId;
        const link = document.createElement('span');
        link.textContent = t('showBlock') + ' →';
        el.appendChild(link);
      }
      el.addEventListener('click', () => {
        if (block) reveal(item.blockId);
        if (hasLine) {
          panel.dispatchEvent(new CustomEvent('taas:diagnostic-focus', {
            bubbles: true,
            detail: { line: item.line, column: item.column, openCode: !block },
          }));
        }
      });
    }
    return el;
  }

  function render() {
    panel.replaceChildren(...items.map(row));
    panel.hidden = !items.length;
  }

  const checker = createChecker({
    request: (code, signal) => runtime.request('check', code, signal),
    dragging: () => workspace.isDragging(),
    publish(next, busy) {
      panel.setAttribute('aria-busy', String(busy));
      if (!items.length && !next.length) return;
      items = next;
      render();
      panel.dispatchEvent(new CustomEvent('taas:diagnostics', {
        bubbles: true,
        detail: { items },
      }));
    },
  });
  return { ...checker, render };
}
