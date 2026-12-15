import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasActiveAudio, hasAudioLoops, pauseGameSounds, playTones, resumeGameSounds, stopGameSounds,
} from '../src/game/sound.js';

test('Музыка: пауза сохраняет фазу звуков и PCM, а не позицию опережающего планировщика', t => {
  const starts = [], timers = new Set(), voices = new Set();
  const control = { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} };
  const time = { currentTime: 0 };
  const node = () => ({ connect() {}, disconnect() {} });
  function voice(kind) {
    return {
      ...node(), frequency: control,
      start(at) { starts.push([kind, Number(at.toFixed(3))]); voices.add(this); },
      stop(at) { if (at == null) voices.delete(this); },
      disconnect() { voices.delete(this); },
    };
  }
  globalThis.window = { AudioContext: class {
    get currentTime() { return time.currentTime; }
    createGain() { return { ...node(), gain: { ...control } }; }
    createAnalyser() { return node(); }
    createOscillator() { return voice('tone'); }
    createBufferSource() { return voice('pcm'); }
    createBuffer() { return { copyToChannel() {} }; }
  } };
  t.mock.method(globalThis, 'setInterval', fn => { timers.add(fn); return fn; });
  t.mock.method(globalThis, 'clearInterval', fn => timers.delete(fn));
  t.after(() => { stopGameSounds(); delete globalThis.window; });
  const note = { f: 420, d: 0.05, v: 0.4, w: 'sine' };
  const score = { tones: [{ ...note, p: 0.5 }], pcm: [{ b: 'AAAAAA==', sr: 8000, t: 0.25, p: 0.5 }] };
  playTones(score);
  assert.deepEqual(starts, [['tone', 0.01], ['tone', 0.51], ['tone', 1.01], ['pcm', 0.26], ['pcm', 0.76]]);
  time.currentTime = 0.16;
  pauseGameSounds();
  assert.equal(voices.size, 0);
  assert.equal(timers.size, 0);
  assert.ok(hasAudioLoops() && !hasActiveAudio());
  starts.length = 0;
  time.currentTime = 200;
  resumeGameSounds();
  resumeGameSounds();
  assert.deepEqual(starts, [['tone', 200.36], ['tone', 200.86], ['pcm', 200.11], ['pcm', 200.61], ['pcm', 201.11]]);
  assert.equal(timers.size, 1);
  assert.equal(voices.size, 5);
  time.currentTime += 0.2;
  pauseGameSounds();
  starts.length = 0;
  playTones({ tones_stop: true, tones: [note, { ...note, p: 1 }] }, true);
  assert.deepEqual(starts, [], 'запоздалый кадр не звучит, но меняет партитуру');
  playTones({ tones: [note] });
  assert.equal(starts.length, 1, 'одиночный звук шага');
  time.currentTime = 237;
  resumeGameSounds();
  assert.deepEqual(starts.slice(1), [['tone', 237.01], ['tone', 238.01]]);
  pauseGameSounds();
  stopGameSounds();
  resumeGameSounds();
  assert.equal(timers.size, 0);
  assert.equal(voices.size, 0);
  assert.equal(hasAudioLoops(), false);
});
