/** The same slider + exact entry in the module field and in the UI-kit demo.
 * Dragging keeps the number in sync; the final change is one caller edit. */
export function createValueSlider({ min, max, step = 'any', value, label, onChange, onClose }) {
  const root = document.createElement('div');
  root.className = 'taas-pop taas-slider-popup';
  const row = document.createElement('div');
  row.className = 'taas-slider-row';
  const range = document.createElement('input'), number = document.createElement('input');
  range.type = 'range';
  number.type = 'number';
  number.className = 'taas-slider-number ui-field';
  for (const input of [range, number]) {
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.value = String(value);
    input.setAttribute('aria-label', label);
  }
  const ends = document.createElement('div');
  ends.className = 'taas-slider-ends';
  for (const bound of [min, max]) {
    const text = document.createElement('span');
    text.textContent = String(bound);
    ends.append(text);
  }
  let committed = value;
  function commit(source) {
    if (Number.isFinite(source.valueAsNumber)) {
      const value = Math.min(max, Math.max(min, source.valueAsNumber));
      const next = onChange(value);
      committed = Number.isFinite(next) ? next : value;
    }
    range.value = number.value = String(committed);
  }
  range.addEventListener('input', () => { number.value = range.value; });
  range.addEventListener('change', () => commit(range));
  number.addEventListener('change', () => commit(number));
  for (const input of [range, number]) input.addEventListener('keydown', event => {
    if (event.key === 'Enter') { event.preventDefault(); commit(input); onClose?.(); }
    if (event.key !== 'Escape') event.stopPropagation();
  });
  row.append(range, number);
  root.append(row, ends);
  return { root, range };
}
