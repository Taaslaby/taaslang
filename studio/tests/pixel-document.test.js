import test from 'node:test';
import assert from 'node:assert/strict';
import { blankPixels, box, ellipsePixels, fillPixels, outlinePixels, replacePixels, full, linePixels, rectPixels, resizePixels, transformPixels,
  rgbaBytes, rgbaWords } from '../src/project/pixel-grid.js';
import { PixelDocument, newArt, flatten, MAX_STEPS, MAX_LAYERS } from '../src/pixel/document.js';
import { encodeArt, readArt, exportPng, importPng } from '../src/pixel/codec.js';
import { ProjectAssets } from '../src/project/assets.js';
import { inspectPng } from '../src/project/png.js';

const red = 0xff0000ff, blue = 0x0000ffff;
const fakeBitmap = async bytes => ({ ...inspectPng(bytes), close() { this.closed = true; } });
const file = async (art, name = 'Саһыл') => new File([await exportPng(art)], name + '.png', { type: 'image/png' });

test('Pixels: clipped rectangles, flood and immutable overlap at the right/bottom edges', () => {
  const pixels = blankPixels(6, 4);
  const a = { x: 1, y: 1 }, b = { x: 4, y: 3 }, r = box(b, a);
  rectPixels(pixels, b, a, red, 6);
  assert.equal(pixels.filter(Boolean).length, 10);
  fillPixels(pixels, 2, 2, blue, 6, r);
  assert.equal(pixels.filter(v => v === blue).length, 2);
  rectPixels(pixels, a, b, 0, 6, { x: 1, y: 1, w: 1, h: 1 }, true);
  assert.equal(pixels[7], 0);
  assert.equal(pixels[8], red);
  const moved = transformPixels(pixels, 6, r, { dx: 99, dy: 20 });
  assert.deepEqual(moved.area, { x: 2, y: 1, w: 4, h: 3 });
  assert.deepEqual([...moved.pixels.slice(12, 18)], [0, 0, red, blue, blue, red]);
  assert.equal(pixels[13], red);
  assert.throws(() => transformPixels(pixels, 6, { ...r, x: -1 }), /pixelSelectionError/);
  const flipped = transformPixels(pixels, 6, r, { flipX: true, flipY: true });
  assert.equal(flipped.pixels[22], 0);
  assert.equal(flipped.pixels[7], red);
  assert.ok(!transformPixels(pixels, 6, full({ width: 6, height: 4 }), { clear: true }).pixels.some(Boolean));
});

test('Pixels: canvas crop/pad differs from nearest-neighbour scaling and can be undone', () => {
  const pixels = Uint32Array.of(1, 2, 3, 4);
  assert.deepEqual([...resizePixels(pixels, 2, 2, 3, 1, false)], [1, 2, 0]);
  assert.deepEqual([...resizePixels(pixels, 2, 2, 4, 2, true)], [1, 1, 2, 2, 3, 3, 4, 4]);
  const doc = new PixelDocument(newArt(2, 2, pixels));
  doc.add('B', true);
  doc.resize(1, 1);
  assert.deepEqual(doc.art.layers.map(l => [...l.pixels]), [[1], [1]]);
  assert.ok(doc.undo());
  assert.deepEqual(doc.current.pixels, pixels);
  for (const n of [-1, 0, 1.1, 257, NaN]) assert.throws(() => doc.resize(n, 2), /pixelSizeError/);
  assert.equal(doc.resize(2, 2), false);
  assert.equal(doc.canRedo, true);
});

test('Pixels: alpha compositing, visibility, duplicate and reorder do not mutate history', () => {
  const doc = new PixelDocument(newArt(1, 1, Uint32Array.of(blue)));
  assert.equal(doc.remove(), false);
  doc.add('Red'); const scratch = Uint32Array.of(red);
  assert.ok(doc.commit(scratch));
  scratch[0] = 0;
  doc.opacity(128);
  assert.equal(flatten(doc.art)[0], 0x80007fff);
  doc.reorder(-1);
  assert.equal(flatten(doc.art)[0], blue);
  doc.select(1); doc.toggle();
  assert.equal(flatten(doc.art)[0], 0xff000080);
  assert.equal(doc.commit(scratch), false);
  assert.equal(doc.rename('   '), false);
  assert.equal(doc.opacity(256), false);
  while (doc.undo()) { /* drain history */ }
  assert.equal(doc.dirty, false);
  assert.deepEqual([...doc.current.pixels], [blue]);
  assert.ok(doc.redo());
  doc.add('New');
  assert.equal(doc.canRedo, false);
  while (doc.add('More')) { /* bounded */ }
  assert.equal(doc.art.layers.length, MAX_LAYERS);
  assert.equal(doc.add('One too many'), false);
  for (let i = 0; i < MAX_STEPS + 11; i++) doc.commit(Uint32Array.of(i + 1));
  let n = 0; while (doc.undo()) n++;
  assert.equal(n, MAX_STEPS);
});

test('Pixels: .taaspixel keeps all planes and rejects malformed input before replacing state', () => {
  const doc = new PixelDocument(newArt(256, 256));
  doc.add('Түннүк'); doc.opacity(127); doc.toggle();
  while (doc.add('Layer', true)) { /* max-size source */ }
  const text = encodeArt(doc.art);
  assert.ok(text.length <= 3 * 1024 * 1024);
  assert.deepEqual(readArt(text), doc.art);
  const bad = JSON.parse(encodeArt(newArt(2, 3)));
  for (const patch of [{ format: 'png' }, { version: 2 }, { active: 3 }, { layers: [] },
    { width: 0 }, { url: 'no' }, { layers: [{ ...bad.layers[0], rgba: 'AAAA' }] },
    { layers: [{ ...bad.layers[0], opacity: 256 }] }, { layers: [{ ...bad.layers[0], name: '' }] }]) {
    assert.throws(() => readArt(JSON.stringify({ ...bad, ...patch })), /pixelFileError/);
  }
  assert.throws(() => readArt('not json'), /pixelFileError/);
});

test('Pixels: RGBA (including alpha 1) and non-square PNG survive export/import exactly', async () => {
  const pixels = Uint32Array.of(0x6123ff01, 0, 0x12ff34cc, red, blue, 0x4781af7f);
  assert.deepEqual(rgbaWords(rgbaBytes(pixels)), pixels);
  const art = newArt(3, 2, pixels, 'RGBA');
  const bytes = new Uint8Array(await (await exportPng(art)).arrayBuffer());
  assert.deepEqual(await importPng(bytes, 'RGBA', fakeBitmap), art);
  bytes[bytes.length - 1] ^= 1;
  await assert.rejects(importPng(bytes, 'RGBA', fakeBitmap), /assetInvalid/);
});

test('Project PNG: explicit replacement preserves id and name, rejects duplicates, cancellation and stale writes', async () => {
  const art = colour => newArt(1, 1, Uint32Array.of(colour));
  let pending;
  const registry = new ProjectAssets(async bytes => {
    const next = await fakeBitmap(bytes);
    if (pending) await pending(next);
    return next;
  });
  const a = await registry.importFile(await file(art(red)));
  const b = await registry.importFile(await file(art(blue)));
  const first = registry.get(a.id);
  const controller = new AbortController();
  const update = await file(art(0x122334ff), 'Саҥа');
  await assert.rejects(registry.replaceFile(a, await file(art(blue))), /pixelDuplicateImage/);
  let dropped;
  pending = image => { dropped = image; controller.abort(); };
  await assert.rejects(registry.replaceFile(a, update, controller.signal), /assetInvalid/);
  assert.equal(dropped.closed, true);
  assert.equal(first.image.closed, undefined);
  assert.equal(registry.get(a.id), first);
  assert.equal(registry.revision, 2);
  pending = null;
  const after = await registry.replaceFile(a, update);
  assert.equal(registry.revision, 3);
  assert.equal(first.image.closed, true);
  assert.equal(after.id, a.id);
  assert.equal(after.name, a.name);
  assert.notEqual(after.data, a.data);
  assert.equal(registry.get(b.id).record, b);
  await assert.rejects(registry.replaceFile(a, await file(art(red))), /assetInvalid/);
  const reopened = await ProjectAssets.open(JSON.parse(JSON.stringify(registry.records)), fakeBitmap);
  assert.equal(reopened.get(a.id).record.data, after.data);
  assert.equal(reopened.size, 2);
  registry.dispose(); reopened.dispose();
});

test('FrameTimeline: frames, duplicate, reorder, onion-skinning, FPS, resizeAll and sprite sheet', async () => {
  const { FrameTimeline } = await import('../src/pixel/animator.js');
  const d0 = new PixelDocument(newArt(4, 4, null, 'L1'));
  const p0 = d0.current.pixels.slice();
  p0[0] = 0xff0000ff;
  d0.commit(p0);
  const tl = new FrameTimeline(d0, 125);
  assert.equal(tl.length, 1);
  assert.equal(tl.fps, 8);
  assert.equal(tl.onionPixels(), null);

  assert.ok(tl.duplicate());
  assert.equal(tl.length, 2);
  assert.equal(tl.active, 1);
  // Modify frame 2 at (3, 3) without mutating frame 1
  const p1 = tl.doc.current.pixels.slice();
  p1[15] = 0x00ff00ff;
  tl.doc.commit(p1);
  assert.equal(tl.frames[0].doc.current.pixels[15], 0);
  assert.equal(tl.frames[1].doc.current.pixels[15], 0x00ff00ff);

  // Add blank frame 3 and enable onion-skinning
  assert.ok(tl.addBlank('L1', 100));
  assert.equal(tl.length, 3);
  assert.equal(tl.active, 2);
  tl.onion = true;
  const ghost = tl.onionPixels();
  assert.ok(ghost && (ghost[15] & 255) > 0 && (ghost[0] & 255) > 0);

  // Reorder & FPS & resizeAll
  assert.ok(tl.move(2, -1));
  assert.equal(tl.active, 1);
  assert.ok(tl.setFps(10));
  assert.equal(tl.frames[0].ms, 100);
  assert.ok(tl.resizeAll(6, 4, false));
  assert.deepEqual(tl.frames.map(f => [f.doc.art.width, f.doc.art.height]), [[6, 4], [6, 4], [6, 4]]);

  // Sprite sheet PNG has width = 6 * 3 = 18, height = 4
  const sheetBlob = await tl.exportSpriteSheet();
  const sheetArt = await importPng(new Uint8Array(await sheetBlob.arrayBuffer()), 'sheet', fakeBitmap);
  assert.equal(sheetArt.width, 18);
  assert.equal(sheetArt.height, 4);

  assert.ok(tl.remove(1));
  assert.equal(tl.length, 2);
});

test('Pixel grid: brush size 1–4px, horizontal mirror symmetry, and filled/outline ellipse', () => {
  const w = 16;
  const p = blankPixels(w, w);
  // 3px brush + horizontal mirror at (3, 4) paints both left & mirrored right 3x3 blocks
  linePixels(p, { x: 3, y: 4 }, { x: 3, y: 4 }, red, w, null, 3, true);
  assert.equal(p[4 * w + 3], red);
  assert.equal(p[3 * w + 2], red);
  assert.equal(p[4 * w + (w - 1 - 3)], red);
  assert.equal(p[3 * w + (w - 1 - 2)], red);

  // Outline ellipse leaves interior hollow; filled ellipse fills center
  const eOutline = blankPixels(w, w);
  ellipsePixels(eOutline, { x: 2, y: 2 }, { x: 13, y: 13 }, blue, w, null, false, false);
  assert.equal(eOutline[7 * w + 7], 0, 'outline ellipse interior should stay transparent');
  assert.equal(eOutline[2 * w + 7], blue, 'top edge should be painted');

  const eFilled = blankPixels(w, w);
  ellipsePixels(eFilled, { x: 2, y: 2 }, { x: 13, y: 13 }, blue, w, null, true, false);
  assert.equal(eFilled[7 * w + 7], blue, 'filled ellipse center should be painted');
});

test('Pixel grid: one-click sprite outline and replace-colour-everywhere stay inside the selection', () => {
  const w = 6, p = blankPixels(w, w);
  p[2 * w + 2] = red; p[2 * w + 3] = red; p[5 * w + 5] = red;
  const rim = outlinePixels(p, w, blue);
  assert.equal(rim[2 * w + 2], red);
  assert.deepEqual([rim[1 * w + 2], rim[3 * w + 3], rim[2 * w + 1], rim[2 * w + 4], rim[4 * w + 5]], [blue, blue, blue, blue, blue]);
  assert.equal(rim[1 * w + 1], 0, 'corners stay open: the rim is 4-connected');
  assert.equal(p[1 * w + 2], 0, 'the source is not mutated');
  const part = outlinePixels(p, w, blue, { x: 0, y: 0, w: 3, h: 3 });
  assert.equal(part[1 * w + 2], blue);
  assert.equal(part[1 * w + 3], 0);
  replacePixels(rim, 2, 2, 0x00ff00ff, w);
  assert.deepEqual([rim[2 * w + 2], rim[2 * w + 3], rim[5 * w + 5], rim[1 * w + 2]], [0x00ff00ff, 0x00ff00ff, 0x00ff00ff, blue]);
});
