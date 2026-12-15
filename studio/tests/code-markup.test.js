import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCodeLines, parseRuntimeDiagnostic } from '../src/ui/code-markup.js';

import { matchPalette } from '../src/ui/palette-finder.js';

test('Поиск палитры: слова, регистр, NFC и стабильные ссылки без изменения порядка', () => {
  const values = Object.freeze([{ text: '1: Й / 2' }, { text: '2: A B' }, { text: '3: B + A' }]);
  assert.deepEqual(matchPalette(values, '  b   A '), values.slice(1));
  assert.equal(matchPalette(values, 'И\u0306')[0], values[0]);
  assert.deepEqual(matchPalette(values, ''), []);
  assert.deepEqual(matchPalette(values, '.*'), []);
});

function reconstruct(lines) {
  return lines.map(l => l.segments.map(s => s.text).join('') + l.ending).join('');
}

test('Разметка кода сохраняет исходник байт-в-байт (саха, эмодзи, пустые строки, CRLF)', () => {
  for (const src of [
    'суруй("Дорообо, Саха 🙂")\n\nбаар арай = 170\n',
    'баар x = 1\r\nбаар y = 2',
    'өскөтүн 1 2 тэҥ буолбатах буолбатаҕына { }',
  ]) {
    const lines = buildCodeLines(src, null, []);
    assert.equal(reconstruct(lines), src);
  }
});

test('Ошибка компиляции подчёркивает весь токен по спанам лексера, не только первую букву', () => {
  const src = 'суруй("Саха 🙂")\nбаар арай = 170\n';
  const enc = new TextEncoder();
  const at = enc.encode(src.slice(0, src.indexOf('арай'))).length;
  const wordLen = enc.encode('арай').length;
  const spans = [
    { start: at, end: at + wordLen, kind: 'keyword' },
  ];
  // Rust diagnostics.rs returns a 1-char UTF-8 range (2 bytes for 'а').
  const diagnostics = [{
    severity: 'error',
    line: 2,
    column: 6,
    startByte: at,
    endByte: at + 2,
    message: 'переменнай аата наада',
  }];
  const lines = buildCodeLines(src, spans, diagnostics);
  assert.equal(reconstruct(lines), src);
  assert.equal(lines[0].error, false);
  assert.equal(lines[1].error, true);
  assert.equal(lines[1].eolError, false);
  const errSeg = lines[1].segments.find(s => s.error);
  assert.equal(errSeg.text, 'арай');
  assert.equal(errSeg.kind, 'keyword');
});

test('Ошибка на конце строки и ошибка только по номеру строки обрабатываются корректно', () => {
  const src = 'үлэ f() {\n  суруй(1 / 0)\n';
  const enc = new TextEncoder();
  const eolByte = enc.encode('үлэ f() {').length;
  const lines = buildCodeLines(src, null, [
    { severity: 'error', line: 1, column: 10, startByte: eolByte, endByte: eolByte, message: "'}' күүтүллэр" },
    { severity: 'error', line: 2, column: null, startByte: null, endByte: null, message: 'Нуулга түҥэтии сатаммат' },
  ]);
  assert.equal(reconstruct(lines), src);
  assert.equal(lines[0].error, true);
  assert.equal(lines[0].eolError, true);
  assert.equal(lines[1].error, true);
  assert.equal(lines[1].segments.find(s => s.error).text, 'суруй(1 / 0)');
});

test('Парсер runtime-ошибок извлекает строку и колонку из сообщений VM и компилятора', () => {
  assert.deepEqual(
    parseRuntimeDiagnostic('Ошибка: Нуулга түҥэтии сатаммат\n --> блоктар.taas:12:9\n  |\n12 | суруй(1 / 0)'),
    { severity: 'error', line: 12, column: 9, message: 'Нуулга түҥэтии сатаммат' },
  );
  assert.deepEqual(
    parseRuntimeDiagnostic('Синтаксис сыыһата (4:26): хос мэлдьэһии'),
    { severity: 'error', line: 4, column: 26, message: 'Синтаксис сыыһата (4:26): хос мэлдьэһии' },
  );
  assert.deepEqual(
    parseRuntimeDiagnostic('Сыыһа (строка 7): Индекс 5 кээмэй таһыгар таҕыста'),
    { severity: 'error', line: 7, column: null, message: 'Сыыһа (строка 7): Индекс 5 кээмэй таһыгар таҕыста' },
  );
  assert.equal(parseRuntimeDiagnostic('Просто текст без строки'), null);
});
