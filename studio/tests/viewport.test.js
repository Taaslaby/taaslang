import test from 'node:test';
import assert from 'node:assert/strict';
import { gameFrame, SCREEN } from '../src/game/frame.js';
import { drawFrame, fitRect, pixelSize, project } from '../src/render/viewport.js';

const world = { width: 1280, height: 480 };
const camera = { x: 350, y: 90, width: 420, height: 300 };

test('Кадр без мира или с битой камерой показывает исходный экран, а не прошлую камеру', () => {
  const big = gameFrame({ world, camera, objects: [] });
  assert.deepEqual(big.camera, camera);
  const old = gameFrame({ objects: [] });
  assert.deepEqual(old.camera, { x: 0, y: 0, width: 420, height: 300 });
  assert.deepEqual(old.world, SCREEN);
  assert.deepEqual(old.objects, []);
  assert.equal(old.text, '');
  assert.deepEqual(gameFrame({}).objects, []);
  assert.equal(gameFrame({ world, camera: { ...camera, width: 0 } }).camera.width, 420);
  assert.equal(gameFrame({ world, camera: { ...camera, x: Infinity } }).camera.x, 0);
});

test('Камера проецируется в фиксированный экран, масштаб не меняет мировую точку', () => {
  const hero = Object.freeze({ x: 560, y: 240 });
  assert.deepEqual(project(hero, camera, fitRect(SCREEN, camera)), { x: 210, y: 150 });
  const square = { x: 460, y: 140, width: 200, height: 200 };
  const fit = fitRect(SCREEN, square);
  assert.deepEqual(fit, { left: 60, top: 0, scale: 1.5 });
  assert.deepEqual(project(hero, square, fit), { x: 210, y: 150 });
  assert.deepEqual(project({ x: 460, y: 140 }, square, fit), { x: 60, y: 0 });
  assert.deepEqual(pixelSize(SCREEN, 2), { width: 840, height: 600 });
  assert.deepEqual(pixelSize({ width: 336, height: 240 }, 1.25), SCREEN);
  const large = pixelSize({ width: 7680, height: 4320 }, 3);
  assert.ok(large.width <= 4096 && large.height <= 4096 && large.width * large.height < 8_400_000);
});

// A tiny recording context for transforms only. Actual pixels, text, controls
// and resizing are tested against the static WASM build in Chrome.
function recordingContext(width, height) {
  const stack = [];
  return {
    canvas: { width, height },
    state: { x: 0, y: 0, scale: 1, clips: 0 },
    save() { stack.push({ ...this.state }); },
    restore() { this.state = stack.pop(); },
    setTransform(scale, _, __, ___, x, y) { this.state = { x, y, scale, clips: 0 }; },
    translate(x, y) { this.state.x += this.state.scale * x; this.state.y += this.state.scale * y; },
    scale(k) { this.state.scale *= k; },
    beginPath() {}, rect() {}, fillRect() {}, clip() { this.state.clips++; },
  };
}

test('Слои: фон → мир → HUD; только мир сдвигается на координаты камеры', () => {
  const ctx = recordingContext(1000, 600);
  const initial = { ...ctx.state };
  const layers = [];
  const capture = name => c => {
    layers.push([name, { ...c.state }]);
    c.translate(123, 123); // Must not leak to the next painter.
  };
  drawFrame(ctx, SCREEN, { camera }, {
    hud: capture('HUD'), world: capture('мир'), background: capture('фон'),
  });
  assert.deepEqual(layers, [
    ['фон', { x: 80, y: 0, scale: 2, clips: 2 }],
    ['мир', { x: -620, y: -180, scale: 2, clips: 2 }],
    ['HUD', { x: 80, y: 0, scale: 2, clips: 1 }],
  ]);
  assert.deepEqual(ctx.state, initial);
  assert.throws(() => drawFrame(ctx, SCREEN, { camera }, {
    background() { throw new Error('test'); },
  }), /test/);
  assert.deepEqual(ctx.state, initial);
});
