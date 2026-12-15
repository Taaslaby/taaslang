import test from 'node:test';
import assert from 'node:assert/strict';

// Minimal DOM: one canvas, window listeners, no pad buttons.
function dom() {
  const listeners = new Map();
  const on = target => (type, fn) => {
    const key = target + ':' + type;
    listeners.set(key, [...(listeners.get(key) ?? []), fn]);
  };
  const canvas = { addEventListener: on('canvas'), hasPointerCapture: () => false, style: {},
    setPointerCapture() {}, releasePointerCapture() {} };
  globalThis.document = { getElementById: () => canvas, querySelectorAll: () => [],
    addEventListener: on('document'), activeElement: null };
  globalThis.window = { addEventListener: on('window') };
  return (target, type, event) => (listeners.get(target + ':' + type) ?? []).forEach(fn => fn(event));
}

test('Указатель: проекция через текущую камеру на каждом шаге, сброс при Stop и отмене касания', async () => {
  const fire = dom();
  const { mountStageInput } = await import('../src/game/input.js');
  let cameraX = 0;
  const input = mountStageInput(() => undefined, e => ({ x: e.clientX + cameraX, y: e.clientY }));
  input.enable(true);
  assert.equal(input.pointer(), '');
  const at = { isPrimary: true, button: 0, pointerId: 1, clientX: 10, clientY: 20 };
  fire('canvas', 'pointermove', at);
  assert.equal(input.pointer(), 'p=10.0,20.0,0');
  // The camera moves under a still cursor: the world point follows.
  cameraX = 300;
  assert.equal(input.pointer(), 'p=310.0,20.0,0');
  fire('canvas', 'pointerdown', at);
  assert.equal(input.pointer(), 'p=310.0,20.0,1');
  fire('canvas', 'pointercancel', at);
  assert.equal(input.pointer(), 'p=310.0,20.0,0');
  fire('canvas', 'pointerdown', at);
  input.enable(false);
  input.enable(true);
  assert.equal(input.pointer(), '');
});
