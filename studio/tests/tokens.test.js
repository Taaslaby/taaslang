import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { compileTokens, syncTokens } from '../scripts/tokens.js';

const read = file => readFile(new URL('../' + file, import.meta.url), 'utf8');
const source = JSON.parse(await read('design/studio.tokens.json'));
const make = fields => compileTokens({ $schema: source.$schema, ...fields });
const number = { $type: 'number', $value: 1 };

test('DTCG: воспроизводимая генерация CSS и темы Blockly независимо от порядка ключей', async () => {
  const built = compileTokens(source);
  assert.deepEqual(compileTokens(Object.fromEntries(Object.entries(source).reverse())), built);
  assert.equal(await syncTokens(), built.count);
  assert.match(built.css, /--component-run-surface: var\(--ui-accent\)/);
  assert.match(built.css, /--ui-accent: var\(--primitive-color-golden-350\)/);
  assert.match(built.css, /--motion-popup: var\(--primitive-time-rise\)/);
  assert.match(built.css, /--positive-surface: var\(--primitive-color-mint-200\)/);
  const variants = structuredClone(source);
  variants.primitive.color['golden-350'].$value.components = [1, 0, 0];
  const result = compileTokens(variants);
  assert.ok(result.js.includes('"--category-events-block": "#ff0000"'));
  assert.ok(result.css.includes('--primitive-color-golden-350: #ff0000;'));
  assert.notEqual(result.js, built.js);
});

test('DTCG: неразрешимая и циклическая ссылка, несовместимый тип, одинаковое CSS-имя', () => {
  assert.throws(() => make({ a: { $value: '{b}' } }), /unresolved alias/);
  assert.throws(() => make({ a: { $value: '{b}' }, b: { $value: '{a}' } }), /cyclic alias/);
  assert.throws(() => make({ a: number, b: { $type: 'color', $value: '{a}' } }), /type mismatch/);
  assert.throws(() => make({ 'a-b': number, a: { b: number } }), /duplicate CSS name/);
  assert.throws(() => make({ 'bad.name': number }), /invalid key/);
});

test('DTCG: типизированные sRGB, размеры и безопасные значения семейства шрифтов', () => {
  const color = { colorSpace: 'srgb', components: [1, 0, 0.5], alpha: 0.25 };
  const makeColor = value => make({ ink: { $type: 'color', $value: value } });
  assert.match(makeColor(color).css, /--ink: #ff008040/);
  assert.throws(() => makeColor({ ...color, alpha: 2 }), /sRGB/);
  assert.throws(() => makeColor({ ...color, components: [0, -1, 0] }), /sRGB/);
  assert.throws(() => makeColor('#123456'), /sRGB/);
  assert.throws(() => make({ a: { $type: 'dimension', $value: '8px' } }), /dimension/);
  assert.throws(() => make({ a: { $type: 'fontFamily', $value: 'x; color: red' } }), /family/);
});

test('Studio: у каждой CSS-ссылки есть токен, локальное объявление или fallback', async () => {
  const styles = (await Promise.all(['styles/tokens.css', 'styles/studio.css', 'styles/blockly.css',
    'styles/ui-kit.css', 'styles/ui-preview.css', 'styles/dark.css', 'styles/workspace.css',
    'styles/assets.css', 'styles/sidebar.css', 'styles/layout.css', 'styles/pixel.css',
    'styles/text-panes.css', 'styles/value-picker.css', 'styles/palette-finder.css', 'styles/media.css', 'styles/debug.css'].map(read))).join('\n');
  const defined = new Set([...styles.matchAll(/(--[\w-]+):/g)].map(m => m[1]));
  for (const [, name, delimiter] of styles.matchAll(/var\((--[\w-]+)\s*([,)])/g)) {
    assert.ok(defined.has(name) || delimiter === ',', name);
  }
});
