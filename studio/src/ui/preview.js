import { askPopup } from './popup.js';
import { resolveText } from '../lang/messages.js';
import { mountValuePickerDemo } from './value-picker.js';
import { mountColourPickerDemo } from './color-picker.js';
import { createValueSlider } from './value-slider.js';
import { mountCodeView, mountLogView } from './text-panes.js';
import { mountFinder } from './palette-finder.js';

const byId = id => document.getElementById(id);
let timer;

function announce(value) {
  const note = byId('note');
  clearTimeout(timer);
  note.textContent = value;
  timer = setTimeout(() => { note.textContent = ''; }, 1800);
}

for (const button of document.querySelectorAll('[data-note]')) {
  button.addEventListener('click', () => announce(button.dataset.note));
}
for (const group of document.querySelectorAll('[data-group]')) {
  group.addEventListener('click', event => {
    const next = event.target.closest('button');
    if (!next) return;
    for (const button of group.querySelectorAll('button')) {
      button.setAttribute('aria-pressed', String(button === next));
    }
  });
}
byId('letters').addEventListener('click', event => {
  const key = event.target.closest('button');
  if (!key) return;
  if (key.dataset.letter) return announce(key.textContent);
  const upper = key.getAttribute('aria-pressed') !== 'true';
  key.setAttribute('aria-pressed', String(upper));
  for (const letter of document.querySelectorAll('[data-letter]')) {
    letter.textContent = upper ? letter.dataset.letter.toUpperCase() : letter.dataset.letter;
  }
});
function run(on) {
  const current = on ? 'start' : 'stop';
  const next = on ? 'stop' : 'start';
  const keyboard = byId(current).matches(':focus-visible');
  byId(current).disabled = true;
  byId(next).disabled = false;
  byId('state').classList.toggle('ui-pill--success', on);
  byId('state').textContent = on ? '▶ Игра идёт' : '■ Стоп';
  if (keyboard) byId(next).focus();
}
byId('start').addEventListener('click', () => run(true));
byId('stop').addEventListener('click', () => run(false));
byId('show').addEventListener('click', async () => {
  const yes = await askPopup({
    title: 'Заменить черновик?',
    text: 'Пример окна Studio. Даже при подтверждении ваши проекты останутся без изменений.',
    accept: 'Заменить', cancel: 'Отмена', close: 'Закрыть', opener: byId('show'),
  });
  byId('answer').textContent = yes ? 'Подтверждено' : 'Отменено';
});

// The same controls as the editor, with local sample data only. Spans
// use the real highlighter's UTF-8 byte coordinates, not JS offsets.
const t = key => resolveText(key, 'ru');
mountValuePickerDemo({ root: byId('value-picker-demo'), t });
mountColourPickerDemo({ root: byId('kit-colour'), t });
const sliderDemo = byId('kit-slider');
sliderDemo.append(createValueSlider({ min: -180, max: 180, step: 1, value: 45,
  label: t('game.angle'), onChange: value => value }).root);
const code = mountCodeView({ view: byId('kit-code'), t });
const log = mountLogView({ view: byId('kit-output'), t });
let source = '';
const spans = [], encoder = new TextEncoder();
function token(kind, text) {
  const start = encoder.encode(source).length;
  source += text;
  if (kind) spans.push({ start, end: start + encoder.encode(text).length, kind });
}
token('comment', '// Пример · переключи перенос длинных строк\n');
token('keyword', 'суруй'); token('punct', '(');
token('str', '"1 → 2 → 3 → 4 → 5 → 6 → 7 → 8 → 9 → 10 → 11 → 12"');
token('punct', ')\n');
token('keyword', 'суруй'); token('punct', '('); token('number', '42');
code.render(source, spans, [{ severity: 'error', line: 3, column: 9, message: 'Нужна закрывающая скобка )' }]);
function appendSample() {
  log.append(['1 → 2 → 3', '<b>42</b>']);
  log.append(['Строка 3: нужна закрывающая скобка )'], true);
}
appendSample();
byId('kit-log-more').onclick = appendSample;
const demo = byId('kit-finder');
const finderHost = document.createElement('div');
const items = ['Камера следует за спрайтом', 'Сдвинуть по X', 'Камера: X, Y'].map(text => {
  const node = document.createElement('div');
  node.className = 'kit-find-item';
  node.textContent = text;
  return { text, node };
});
demo.append(finderHost, ...items.map(item => item.node));
mountFinder(finderHost, { t, entries: () => items }).count(items.length);
