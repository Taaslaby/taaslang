import test from 'node:test';
import assert from 'node:assert/strict';
import { createProgram } from '../src/blockly/program.js';

function setup() {
  let order = 'A B';
  let code = 'x';
  let reads = 0;
  const requests = [], displayed = [], checked = [];
  const program = createProgram({
    generate: () => ({ code, revision: ++reads }),
    order: () => order,
    display: (text, spans) => displayed.push([text, spans]),
    diagnostics: { update: program => checked.push(program.revision), reset: () => checked.push('reset') },
    highlight: (text, signal) => new Promise((resolve, reject) => {
      requests.push({ text, signal, resolve, reject });
    }),
  });
  return {
    program, requests, displayed, checked, reads: () => reads,
    reorder() { order = 'B A'; program.change(true); },
    edit(text) { code = text; program.change(false); },
  };
}

test('Одна генерация на серию, сдвиг без генерации, порядок и синхронный экспорт', async () => {
  const { program, edit, requests, reads, checked, reorder } = setup();
  edit('a');
  edit('b');
  edit('c');
  await Promise.resolve();
  assert.deepEqual(requests.map(r => r.text), ['c']);
  program.change(true);
  await Promise.resolve();
  assert.equal(reads(), 1);
  reorder();
  await Promise.resolve();
  assert.equal(reads(), 2);
  assert.deepEqual(checked, [1, 2], 'тот же текст может иметь другие ID блоков');
  assert.equal(requests.length, 1, 'те же байты не требуют второй подсветки');
  edit('latest');
  assert.equal(program.read().code, 'latest');
  await Promise.resolve();
  assert.equal(reads(), 3);
});

test('Подсветка: поздний ответ старого проекта не замещает даже идентичный новый исходник', async () => {
  const { program, requests, checked, displayed } = setup();
  program.read();
  program.reset();
  program.read();
  assert.ok(requests[0].signal.aborted);
  requests[1].resolve({ spans: ['fresh'] });
  await Promise.resolve();
  requests[0].resolve({ spans: ['stale'] });
  await Promise.resolve();
  assert.deepEqual(displayed.at(-1), ['x', ['fresh']]);
  assert.deepEqual(checked, [1, 'reset', 2]);
});

test('После остановки Worker подсветка повторяется только для актуального запроса и один раз', async () => {
  const { program, requests, displayed, edit } = setup();
  const cancelled = new DOMException('Worker stopped', 'AbortError');
  program.read();
  requests[0].reject(cancelled);
  await Promise.resolve();
  requests[1].reject(cancelled);
  await Promise.resolve();
  assert.equal(requests.length, 2);
  assert.deepEqual(displayed, [['x', undefined]]);
  edit('y');
  await Promise.resolve();
  edit('');
  await Promise.resolve();
  requests[2].reject(cancelled);
  await Promise.resolve();
  assert.equal(requests.length, 3);
  assert.deepEqual(displayed.at(-1), ['', undefined]);
});
