import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const CATEGORIES = ['events', 'motion', 'looks', 'control', 'sensing', 'operators', 'variables', 'functions', 'output'];
const PIXEL_SHAPE = /^<(?:polygon|rect|path)(?: (?:fill="#[0-9a-fA-F]{3,6}"|(?:x|y|width|height|points)="[-0-9. ]+"|d="[MmZzLlHhVvCcSsQqTtAa0-9. ,+-]+"))+\/>$/;

test('Палитра: все 9 категорий используют единые пиксельные 16×16 SVG и привязаны в blockly.css', async () => {
  const css = await read('styles/blockly.css');
  assert.ok(css.includes('image-rendering: pixelated;'));
  for (const name of CATEGORIES) {
    const svg = (await read('assets/icons/' + name + '.svg')).trim();
    const [root, ...body] = svg.split(/\r?\n/);
    const match = root.match(/^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" id="taas-category-([a-z]+)" viewBox="0 0 16 16" shape-rendering="crispEdges">$/);
    assert.ok(match, name);
    assert.equal(match[1], name);
    assert.equal(body.pop(), '</svg>');
    assert.ok(body.length >= 1 && body.length <= 24, name);
    for (const line of body.map(line => line.trim())) {
      assert.match(line, PIXEL_SHAPE, `${name}: ${line}`);
    }
    assert.ok(css.includes('.taas-icon-' + name + " { --category-art: url('../assets/icons/" + name + ".svg'); }"), name);
  }
});

test('Icon Kits: каталог содержит 48 пиксельных иконок на будущее и сохранённые наборы duotone/jewel', async () => {
  const catalog = JSON.parse(await read('assets/icon-kits/catalog.json'));
  assert.equal(catalog.active, 'pixel');
  assert.equal(catalog.items.length, 48);
  let duotoneCount = 0;
  let jewelCount = 0;
  for (const item of catalog.items) {
    assert.match(item.id, /^[a-z0-9-]+$/);
    assert.ok(item.styles.includes('pixel'), item.id);
    for (const style of item.styles) {
      const svg = (await read(`assets/icon-kits/${style}/${item.id}.svg`)).trim();
      assert.ok(svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg"') && svg.endsWith('</svg>'), `${style}/${item.id}`);
      assert.ok(!/<script|on[a-z]+\s*=|javascript:|href\s*=|url\(\s*['"]?https?:/i.test(svg), `unsafe SVG: ${style}/${item.id}`);
      const box = svg.match(/viewBox="0 0 (\d+) (\d+)"/);
      assert.ok(box && box[1] === box[2], `square viewBox: ${style}/${item.id}`);
      if (style === 'pixel') {
        assert.equal(box[1], '16', item.id);
        assert.ok(svg.includes('shape-rendering="crispEdges"'), item.id);
      }
      if (style === 'duotone') duotoneCount++;
      if (style === 'jewel') jewelCount++;
    }
  }
  assert.equal(duotoneCount, 18);
  assert.equal(jewelCount, 18);
});

test('UI Controls: пиксельный спрайт ui-controls.svg содержит символы open, save и базовые контролы', async () => {
  const sprite = await read('assets/icons/ui-controls.svg');
  for (const id of ['open', 'save', 'play', 'stop', 'pause', 'step', 'folder', 'scope', 'search', 'undo', 'trash']) {
    assert.ok(sprite.includes(`id="${id}"`), id);
  }
});
