// A single, local decision. No browser prompt, HTML strings or framework.
// Callers own the transaction; this component only returns an answer.
let active = false;

export function askPopup({ title, text, accept, cancel, close, opener, signal, field, extra }) {
  return popupSurface({ opener, signal }, (panel, finish) => {
    panel.setAttribute('aria-labelledby', 'ui-popup-title');
    panel.setAttribute('aria-describedby', 'ui-popup-text');
    const heading = document.createElement('h2');
    heading.id = 'ui-popup-title';
    heading.textContent = title;
    const message = document.createElement('p');
    message.id = 'ui-popup-text';
    message.textContent = text;
    const footer = document.createElement('div');
    footer.className = 'ui-popup-actions';

    let input, errorText;
    function submit() {
      if (!input) return finish(true);
      const error = field.validate(input.value);
      if (!error) return finish(input.value);
      input.setAttribute('aria-invalid', 'true');
      errorText.textContent = error;
      input.focus();
    }

    function action(name, label, style) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'ui-btn ' + style;
      button.dataset.popupAction = name;
      button.textContent = label;
      button.addEventListener('click', () => name === 'accept' ? submit() : finish(false));
      return button;
    }

    const cross = action('close', '×', 'ui-btn--icon ui-popup-close');
    cross.setAttribute('aria-label', close);
    const no = action('cancel', cancel, 'ui-btn--secondary');
    const yes = action('accept', accept, 'ui-btn--primary');
    footer.append(no, yes);
    panel.append(heading, cross, message, footer);
    if (field) {
      const label = document.createElement('label');
      label.className = 'ui-popup-field';
      label.textContent = field.label;
      input = document.createElement('input');
      input.className = 'ui-field';
      input.type = 'text';
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.value = field.initial;
      input.setAttribute('aria-describedby', 'ui-popup-error');
      errorText = document.createElement('span');
      errorText.className = 'ui-popup-error';
      errorText.id = 'ui-popup-error';
      errorText.setAttribute('role', 'alert');
      input.addEventListener('input', () => {
        input.removeAttribute('aria-invalid');
        errorText.textContent = '';
      });
      label.append(input);
      footer.before(label, errorText);
    }
    if (extra) footer.before(extra.element);
    const order = [cross, input, ...(extra?.order ?? []), no, yes].filter(Boolean);

    return {
      initial: () => input || no, order: () => order, start: () => input?.select(),
      key(event) {
        if (extra?.key?.(event)) return true;
        if (event.key !== 'Enter' || event.target !== input) return false;
        if (!event.repeat) submit();
        return true;
      },
    };
  });
}

// Dialogs and the drawing window share one focus boundary. Custom content
// owns only its controls; the opener, inert siblings and Escape live here.
export function popupSurface({ opener, signal }, render) {
  if (active || signal?.aborted) return Promise.resolve(false);
  active = true;
  return new Promise(resolve => {
    const returnTo = opener ?? document.activeElement;
    const root = document.createElement('div');
    root.className = 'ui-overlay';
    const panel = document.createElement('section');
    panel.className = 'ui-popup';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    root.append(panel);
    let answered = false;
    let content;
    try { content = render(panel, finish); }
    catch (error) { active = false; throw error; }
    // Preserve pre-existing inert regions. New Blockly popovers should not
    // become keyboard targets while the project decision is outstanding.
    const muted = new Set();
    function mute() {
      for (const element of document.body.children) {
        if (element === root || element.hasAttribute('inert')) continue;
        element.setAttribute('inert', '');
        muted.add(element);
      }
    }
    const observer = new MutationObserver(mute);

    function key(event) {
      // Do not leak shortcuts, arrow keys or Ctrl+Z to the game or Blockly.
      event.stopImmediatePropagation();
      if (event.type !== 'keydown' || event.isComposing) return;
      if (content.key?.(event)) {
        event.preventDefault();
      } else if ((event.ctrlKey || event.metaKey) && event.code === 'KeyS') {
        event.preventDefault();
      } else if (event.key === 'Escape') {
        event.preventDefault();
        finish(false);
      } else if (event.key === 'Tab') {
        event.preventDefault();
        const order = content.order();
        if (!order.length) return;
        const i = order.indexOf(document.activeElement);
        order[(i + (event.shiftKey ? -1 : 1) + order.length) % order.length].focus();
      } else if (!event.target.matches?.('input,textarea') && event.repeat && (event.key === 'Enter' || event.key === ' ')) {
        event.preventDefault();
      }
    }
    function stay(event) {
      if (!panel.contains(event.target)) content.initial().focus({ preventScroll: true });
    }
    const abort = () => finish(false);
    function finish(answer) {
      if (answered) return;
      answered = true;
      signal?.removeEventListener('abort', abort);
      observer.disconnect();
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('keyup', key, true);
      document.removeEventListener('focusin', stay, true);
      document.documentElement.removeAttribute('data-ui-blocked');
      for (const element of muted) element.removeAttribute('inert');
      content.destroy?.();
      root.remove();
      active = false;
      resolve(answer);
      // A file button may still be disabled until the caller's finally.
      // Do not steal focus if the caller explicitly moved it elsewhere.
      requestAnimationFrame(() => {
        if (active || document.activeElement !== document.body) return;
        const source = typeof returnTo === 'function' ? returnTo() : returnTo;
        const target = source?.isConnected && !source.matches(':disabled,[hidden]') ? source :
          document.getElementById('btn-file');
        target?.focus({ preventScroll: true });
      });
    }

    signal?.addEventListener('abort', abort, { once: true });
    document.dispatchEvent(new Event('taas:popup-open'));
    document.body.append(root);
    document.documentElement.setAttribute('data-ui-blocked', '');
    mute();
    observer.observe(document.body, { childList: true });
    window.addEventListener('keydown', key, true);
    window.addEventListener('keyup', key, true);
    document.addEventListener('focusin', stay, true);
    content.initial().focus({ preventScroll: true });
    content.start?.();
  });
}
