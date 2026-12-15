import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { BLOCKLY_MSG, TOOLTIPS, UI_TEXT, blockTip } from '../src/lang/messages.js';

const read = path => readFile(new URL(path, import.meta.url), 'utf8');

test('Локализация: sah.json и ru.json имеют одинаковые непустые ключи', () => {
  for (const [name, pair] of [['ui', UI_TEXT], ['blockly', BLOCKLY_MSG], ['tooltips', TOOLTIPS]]) {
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
});

test('Локализация: все ссылки в index.html и blockTip(...) существуют в словарях', async () => {
  const html = await read('../index.html');
  for (const match of html.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)) {
    const key = match[1];
    assert.ok(key in UI_TEXT.sah, `index.html ссылается на неизвестный ключ ui.${key}`);
  }
  for (const file of ['../src/blockly/blocks.js', '../src/blockly/function-calls.js', '../src/story/blocks.js']) {
    const source = await read(file);
    for (const match of source.matchAll(/blockTip\('([^']+)'\)/g)) {
      const key = match[1];
      assert.ok(key in TOOLTIPS.sah, `${file} ссылается на неизвестный ключ tooltips.${key}`);
      assert.equal(blockTip(key)(), TOOLTIPS.sah[key]);
    }
  }
});
