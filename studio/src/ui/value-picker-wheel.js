let nextId = 0;

const parseExact = raw => {
  const clean = raw.trim();
  if (!/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(clean)) return null;
  const n = Number(clean.replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

export function angleOptions(original) {
  // Presets are bounded and evenly spaced. A legacy fractional or unusual
  // literal remains a real row; the direct entry retains Blockly's precision.
  const values = Array.from({ length: 49 }, (_, index) => -360 + index * 15);
  if (!values.includes(original)) values.push(original);
  return values.sort((a, b) => a - b).map(value => ({ value, label: value + '°' }));
}

/** A local wheel. Scrolling/typing only changes draft; accept owns the commit. */
export function createValueWheel({ title, options, original, numeric, text, accept, cancel }) {
  const id = 'taas-value-picker-' + ++nextId;
  const panel = document.createElement('section');
  panel.className = 'value-picker';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-labelledby', id + '-title');
  panel.dataset.valuePicker = numeric ? 'angle' : 'choice';

  const header = document.createElement('header');
  const heading = document.createElement('h2');
  heading.id = id + '-title';
  heading.textContent = title;
  const value = document.createElement('span');
  value.className = 'ui-pill value-picker-current';
  header.append(heading, value);
  const clip = document.createElement('div');
  clip.className = 'value-picker-clip';
  const track = document.createElement('div');
  track.className = 'value-picker-track';
  track.setAttribute('role', 'listbox');
  track.setAttribute('aria-label', title);
  track.tabIndex = 0;
  clip.append(track);

  const rows = options.map(({ value, label }, index) => {
    const row = document.createElement('div');
    row.className = 'value-picker-option';
    row.id = id + '-option-' + index;
    row.dataset.option = String(value);
    row.setAttribute('role', 'option');
    row.textContent = label;
    row.addEventListener('click', () => {
      choose(index, true);
      track.focus({ preventScroll: true });
    });
    return row;
  });
  track.append(...rows);
  const actions = document.createElement('footer');
  function button(label, type, action) {
    const element = document.createElement('button');
    element.type = 'button';
    element.className = 'ui-btn ui-btn--' + type;
    element.textContent = label;
    element.addEventListener('click', action);
    actions.append(element);
    return element;
  }
  const no = button(text('action.cancel'), 'secondary', cancel);
  no.dataset.valueCancel = '';
  const yes = button(text('action.apply'), 'primary', commit);
  yes.dataset.valueApply = '';

  panel.append(header, clip);
  let exact, error;
  if (numeric) {
    const label = document.createElement('label');
    label.className = 'value-picker-exact';
    label.textContent = text('valuePickerExact');
    exact = document.createElement('input');
    exact.className = 'ui-field';
    exact.type = 'text';
    exact.inputMode = 'decimal';
    exact.autocomplete = 'off';
    exact.spellcheck = false;
    exact.setAttribute('aria-describedby', id + '-error');
    label.append(exact);
    error = document.createElement('small');
    error.id = id + '-error';
    error.className = 'value-picker-error';
    error.setAttribute('role', 'alert');
    panel.append(label, error);
    exact.addEventListener('input', () => {
      manual = true;
      panel.dataset.manual = '';
      value.textContent = exact.value.trim() ? exact.value.trim() + '°' : '—';
      exact.removeAttribute('aria-invalid');
      error.textContent = '';
    });
  }
  panel.append(actions);

  let selected = Math.max(0, options.findIndex(item => item.value === original));
  let manual = false, disposed = false, ignoreScroll;
  function show() {
    track.setAttribute('aria-activedescendant', rows[selected].id);
    rows.forEach((row, i) => {
      row.setAttribute('aria-selected', String(i === selected));
      row.dataset.distance = String(Math.min(2, Math.abs(i - selected)));
    });
    value.textContent = options[selected].label;
    if (exact) {
      exact.value = String(options[selected].value);
      exact.removeAttribute('aria-invalid');
      error.textContent = '';
    }
  }

  const stride = () => rows[0].getBoundingClientRect().height;
  function choose(index, align) {
    selected = Math.max(0, Math.min(options.length - 1, index));
    manual = false;
    delete panel.dataset.manual;
    show();
    if (align) {
      const row = stride();
      if (row > 0) {
        ignoreScroll = selected;
        track.scrollTo({ top: selected * row, behavior: 'instant' });
      }
    }
  }

  function commit() {
    if (disposed) return;
    if (manual) {
      const draft = parseExact(exact.value);
      if (draft === null) {
        exact.setAttribute('aria-invalid', 'true');
        error.textContent = text('valuePickerInvalid');
        exact.focus();
        return;
      }
      accept(draft);
    } else accept(options[selected].value);
  }
  track.addEventListener('scroll', () => {
    const row = stride();
    if (row <= 0) return;
    const index = Math.round(track.scrollTop / row);
    if (index === ignoreScroll) { ignoreScroll = undefined; return; }
    if (index !== selected) choose(index, false);
  });

  // One line per wheel notch; accumulate tiny trackpad deltas. Real touch uses
  // ordinary native scrolling/snap, not a document-wide gesture recognizer.
  let wheel = 0, lastWheel = 0;
  track.addEventListener('wheel', event => {
    if (event.ctrlKey || !event.deltaY) return;
    event.preventDefault();
    event.stopPropagation();
    const now = performance.now();
    if (now - lastWheel > 180) wheel = 0;
    lastWheel = now;
    wheel += event.deltaMode ? Math.sign(event.deltaY) * 28 : event.deltaY;
    if (Math.abs(wheel) < 24) return;
    const delta = Math.sign(wheel) * Math.min(4, Math.max(1, Math.floor(Math.abs(wheel) / 40)));
    wheel = 0;
    choose(selected + delta, true);
  }, { passive: false });

  panel.addEventListener('keydown', event => {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    let handled = true;
    if (event.key === 'Escape') cancel();
    else if ((event.target === track || event.target === exact) && event.key === 'Enter') commit();
    else if (event.target === track && event.code === 'Space') commit();
    else if (event.target === track) {
      const delta = { ArrowUp: -1, ArrowDown: 1, PageUp: -4, PageDown: 4 }[event.key];
      if (delta) choose(selected + delta, true);
      else if (event.key === 'Home') choose(0, true);
      else if (event.key === 'End') choose(options.length - 1, true);
      else handled = false;
    } else handled = false;
    if (handled) event.preventDefault();
    // Tab can leave this non-modal popup naturally, and typing isn't a game input.
    event.stopPropagation();
  });
  panel.addEventListener('keyup', event => event.stopPropagation());
  panel.addEventListener('focusout', event => {
    if (event.relatedTarget && !panel.contains(event.relatedTarget)) cancel();
  });

  show();
  return {
    panel,
    start() { choose(selected, true); track.focus({ preventScroll: true }); },
    dispose() { disposed = true; },
  };
}
