import assert from 'node:assert/strict';
import test from 'node:test';
import { blankPixels, fillPixels, linePixels, PIXELS } from '../src/project/pixel-grid.js';

const red = 0xff0000ff, cyan = 0x00ffffff;
const cell = (x, y) => y * PIXELS + x;

test('small drawing uses bounded continuous strokes and transparent erase', () => {
  const pixels = blankPixels();
  linePixels(pixels, { x: 0, y: 0 }, { x: 31, y: 31 }, red);
  for (let i = 0; i < PIXELS; i++) assert.equal(pixels[cell(i, i)], red);
  assert.equal(pixels.filter(Boolean).length, PIXELS);
  linePixels(pixels, { x: 31, y: 31 }, { x: 15, y: 15 }, 0);
  assert.equal(pixels.filter(Boolean).length, 15);
  linePixels(pixels, { x: 1, y: 1 }, { x: -1, y: 1 }, cyan);
  assert.equal(pixels.filter(Boolean).length, 15);
});

test('fill stops at single-pixel boundaries; equal colour is a no-op', () => {
  const pixels = blankPixels();
  linePixels(pixels, { x: 15, y: 0 }, { x: 15, y: 31 }, red);
  fillPixels(pixels, 0, 0, cyan);
  assert.equal(pixels.filter(c => c === cyan).length, 15 * PIXELS);
  assert.equal(pixels[cell(15, 15)], red);
  assert.equal(pixels[cell(16, 15)], 0);
  const old = pixels.slice();
  fillPixels(pixels, 0, 0, cyan);
  fillPixels(pixels, 32, 0, cyan);
  assert.deepEqual(pixels, old);
});
