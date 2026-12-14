import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';

const read = path => readFile(new URL('../' + path, import.meta.url), 'utf8');
const icons = { events: 6, motion: 6, control: 4, operators: 18, functions: 23 };

test('Палитра: пять авторских SVG содержат только статические фигуры и исходные заливки', async () => {
  const css = await read('styles/blockly.css');
  for (const [name, count] of Object.entries(icons)) {
    const svg = (await read('assets/icons/' + name + '.svg')).trim();
    const [root, ...body] = svg.split(/\r?\n/);
    const match = root.match(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" id="taas-category-([a-z]+)" viewBox="([0-9. -]+)">$/);
    assert.ok(match, name);
    assert.equal(match[1], name);
    const box = match[2].split(' ').map(Number);
    assert.ok(box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[2] === box[3]);
    assert.equal(body.pop(), '</svg>');
    let level = 0, shapes = 0;
    for (const line of body.map(line => line.trim())) {
      if (line === '<g>') level++;
      else if (line === '</g>') level--;
      else {
        assert.match(line, /^<(?:polygon|rect|path)(?: (?:fill="#(?:fff|4f4f4f|3a3a3a|939393|2b2b2b)"|(?:x|y|width|height|points)="[-0-9. ]+"|d="[MmZzLlHhVvCcSsQqTtAa0-9. ,+-]+"|transform="translate\([-0-9. ,]+\) rotate\([-0-9. ,]+\)"))+\/>$/);
        shapes++;
      }
      assert.ok(level >= 0);
    }
    assert.equal(level, 0);
    assert.equal(shapes, count, name);
    assert.ok(css.includes('.taas-icon-' + name + " { --category-art: url('../assets/icons/" + name + ".svg'); }"));
  }
  for (const name of ['sensing', 'variables', 'output']) {
    assert.ok(css.includes('.taas-icon-' + name + ' { --offset:'));
  }
});
