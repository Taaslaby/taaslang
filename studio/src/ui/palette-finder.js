// A navigator, not a second list: callers supply references to existing
// selectable rows or blocks only while the search is open.
export function matchPalette(words, query) {
  const clean = text => String(text).normalize('NFC').toLowerCase().trim();
  const tokens = clean(query).split(/\s+/).filter(Boolean);
  return tokens.length ? words.filter(item => {
    const phrase = clean(item.text);
    return tokens.every(token => phrase.includes(token));
  }) : [];
}

export function mountFinder(host, { t, entries, activate, release, reveal, restore }) {
  host.classList.add('ui-finder');
  function button(action, sign) {
    const el = document.createElement('button');
    el.className = 'ui-btn ui-btn--compact ui-finder-action';
    el.type = 'button';
    el.dataset.find = action;
    el.textContent = sign;
    // Keep the text cursor when stepping with a pointer. Keyboard activation
    // stays native and can move forward and backward through all controls.
    el.addEventListener('pointerdown', e => { e.preventDefault(); e.stopPropagation(); });
    return el;
  }
  const openButton = button('open', '');
  const badge = document.createElement('span');
  badge.className = 'ui-finder-count';
  const form = document.createElement('div');
  form.className = 'ui-finder-controls';
  form.setAttribute('role', 'search');
  const input = document.createElement('input');
  input.type = 'search';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.maxLength = 100;
  const status = document.createElement('span');
  status.className = 'ui-finder-status';
  status.setAttribute('role', 'status');
  const previous = button('prev', '↑');
  const next = button('next', '↓');
  const cancel = button('close', '×');
  form.append(input, status, previous, next, cancel);
  host.append(openButton, badge, form);
  form.hidden = true;
  let catalogue = [], matches = [], current, at, size = 0;
  function update() {
    const count = matches.length;
    previous.disabled = next.disabled = count < 2;
    const none = input.value.trim() && count === 0;
    status.textContent = count ? (at + 1) + '/' + count : none ? '0' : '';
    status.title = none ? t('error.notFound') : status.textContent;
    status.setAttribute('aria-label', status.title);
    status.classList.toggle('is-empty', Boolean(none));
  }
  function mark(delta) {
    current?.node.removeAttribute('data-found');
    at = matches.length ? (at + delta + matches.length) % matches.length : 0;
    current = matches[at];
    if (current) {
      current.node.setAttribute('data-found', 'true');
      reveal?.(current.node);
    }
    update();
  }
  function search() {
    matches = matchPalette(catalogue, input.value);
    at = 0;
    mark(0);
  }
  function open() {
    if (form.hidden) {
      catalogue = entries();
      activate?.();
      host.classList.add('is-searching');
      form.hidden = false;
      openButton.setAttribute('aria-expanded', 'true');
      search();
    }
    input.focus({ preventScroll: true });
  }
  function close(focus = false) {
    if (form.hidden) return;
    current?.node.removeAttribute('data-found');
    current = undefined;
    input.value = '';
    catalogue = matches = [];
    form.hidden = true;
    openButton.setAttribute('aria-expanded', 'false');
    host.classList.remove('is-searching');
    if (focus) {
      if (restore) restore();
      else openButton.focus({ preventScroll: true });
    }
    release?.();
  }
  function count(n) {
    size = n;
    badge.textContent = String(n);
    badge.title = t('editor.blocks') + ': ' + n;
    badge.setAttribute('aria-label', badge.title);
  }
  function translate() {
    for (const [el, key] of [[openButton, 'action.search'], [input, 'action.search'],
      [previous, 'action.back'], [next, 'action.next'], [cancel, 'action.close']]) {
      el.title = t(key);
      el.setAttribute('aria-label', el.title);
    }
    input.placeholder = t('action.search');
    count(size);
    update();
  }
  openButton.setAttribute('aria-expanded', 'false');
  openButton.onclick = open;
  next.onclick = () => mark(1);
  previous.onclick = () => mark(-1);
  cancel.onclick = () => close(true);
  input.oninput = search;
  host.addEventListener('pointerdown', e => e.stopPropagation());
  host.addEventListener('keydown', e => {
    e.stopPropagation();
    if (e.isComposing || form.hidden) return;
    if (e.key === 'Escape') { e.preventDefault(); close(true); }
    else if (e.target === input && ['Enter', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      e.preventDefault();
      mark(e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey) ? -1 : 1);
    }
  });
  document.addEventListener('pointerdown', e => {
    if (!host.contains(e.target)) close();
  }, true);
  host.addEventListener('focusout', e => {
    if (!host.contains(e.relatedTarget)) close();
  });
  translate();
  return { count, translate, open, close, get active() { return !form.hidden; } };
}
