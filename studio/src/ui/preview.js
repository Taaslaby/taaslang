import { askPopup } from './popup.js';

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
