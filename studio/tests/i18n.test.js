import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BLOCKLY_MSG, TOKENS, TOOLTIPS, UI_TEXT, blockTip, resolveText, tok } from '../src/lang/messages.js';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('Локализация: только явный null в ui подключает русский вариант, набор ключей не меняется', async () => {
  const { ui } = JSON.parse(await read('../src/lang/sah.json'));
  assert.deepEqual(Object.keys(ui).sort(), Object.keys(UI_TEXT.ru).sort());
  for (const [key, text] of Object.entries(ui)) {
    assert.equal(resolveText(key, 'sah'), text === null ? UI_TEXT.ru[key] : text, key);
  }
  for (const key of ['action.apply', 'input.key', 'input.down', 'game.direction',
    'codeReadonly', 'logCopy', 'valuePickerExact', 'valuePickerInvalid']) {
    assert.notEqual(resolveText(key, 'sah'), key);
    assert.notEqual(resolveText(key, 'ru'), key);
  }
});

test('Локализация: sah.json и ru.json имеют одинаковые непустые ключи', () => {
  for (const [name, pair] of [['ui', UI_TEXT], ['tokens', TOKENS], ['blockly', BLOCKLY_MSG], ['tooltips', TOOLTIPS]]) {
    const sahKeys = Object.keys(pair.sah).sort();
    const ruKeys = Object.keys(pair.ru).sort();
    assert.deepEqual(sahKeys, ruKeys, `Ключи ${name} в sah.json и ru.json не совпадают`);
    for (const key of sahKeys) {
      assert.equal(typeof pair.sah[key], 'string', `${name}.sah.${key}`);
      assert.equal(typeof pair.ru[key], 'string', `${name}.ru.${key}`);
      assert.ok(pair.sah[key].trim().length > 0, `${name}.sah.${key} пустой`);
      assert.ok(pair.ru[key].trim().length > 0, `${name}.ru.${key} пустой`);
    }
  }
  assert.equal(tok('action.save', 'sah'), 'Уур');
  assert.equal(tok('action.save', 'ru'), 'Сохранить');
  assert.equal(resolveText('editor.grid', 'sah'), 'Сиэккэ');
  assert.equal(resolveText('editor.grid', 'ru'), 'Сетка');
});

test('Локализация: все ссылки в index.html и blockTip(...) существуют в словарях', async () => {
  const html = await read('../index.html');
  for (const match of html.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)) {
    const key = match[1];
    assert.ok(key in UI_TEXT.sah || key in TOKENS.sah, `index.html ссылается на неизвестный ключ ${key}`);
  }
  for (const file of ['../src/blockly/blocks.js', '../src/blockly/function-calls.js', '../src/blockly/data-blocks.js']) {
    const source = await read(file);
    for (const match of source.matchAll(/blockTip\('([^']+)'\)/g)) {
      const key = match[1];
      assert.ok(key in TOOLTIPS.sah, `${file} ссылается на неизвестный ключ tooltips.${key}`);
      assert.equal(blockTip(key)(), TOOLTIPS.sah[key]);
    }
  }
});

test('Локализация: в sah.json нет известных сломанных слов и калек', () => {
  const forbidden = [
    /Сиэтим/u,
    /баатыр/u,
    /лаппат/u,
    /\bтахс\b/u,
    /Үөһээ/u,
    /сахна/iu,
    /Скрипттар/u,
    /Спрайттар/u,
    /Объекттар/u,
    /тыытыллабат/u,
    /Билээччи/u,
    /запятойынан/u,
    /строкаҕа/u,
    /көнө муннук/u,
    /\bБаста\s/u,
    /билэни|билэҕэ/u,
    /Куоппуйа|куоппуйа/u,
    /төгүллээ/u,
    /туппа/u,
    /холус/u,
    /үөһээҥи/u,
    /Скриби/u,
    /кнопка/iu,
    /элеменин|элемены/u,
    /Хатыытын/u,
    /скругление/u,
    /1-гы/u,
  ];
  for (const [section, dict] of [['ui', UI_TEXT.sah], ['tokens', TOKENS.sah], ['blockly', BLOCKLY_MSG.sah], ['tooltips', TOOLTIPS.sah]]) {
    for (const [key, value] of Object.entries(dict)) {
      if (key === 'langTitle') continue;
      for (const bad of forbidden) {
        assert.doesNotMatch(value, bad, `${section}.${key} содержит неверное написание: "${value}"`);
      }
    }
  }
});
