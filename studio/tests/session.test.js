import test from 'node:test';
import assert from 'node:assert/strict';
import { createRunSession } from '../src/runtime/session.js';
import { httpRuntime } from '../src/runtime/client.js';

const game = { code: 'game', usesGame: true };
const consoleProgram = { code: 'print', usesGame: false };
const loop = { ok: true, has_loop: true, id: 'start' };

function setup() {
  const events = [], requests = [], intervals = new Map();
  let time = 0, seq = 0;
  const clock = {
    performance: { now: () => time },
    setInterval(fn, ms) { assert.equal(ms, 40); intervals.set(++seq, fn); return seq; },
    clearInterval(id) { intervals.delete(id); },
  };
  function tick(ms = 40) {
    time += ms;
    assert.equal(intervals.size, 1, 'ровно один цикл игры');
    return [...intervals.values()][0]();
  }
  // Deliberately ignore AbortSignal: late replies must be harmless by identity.
  const runtime = {
    cancel() { events.push('terminate'); },
    request(op, body, signal) {
      return new Promise((resolve, reject) => requests.push({ op, body, signal, resolve, reject }));
    },
  };
  const session = createRunSession({
    clock, runtime, t: key => key, status: (name, stop = false) => events.push([name, stop]),
    stage: { frame: frame => events.push(frame.id), focus: () => events.push('focus') },
    input: { enable: on => events.push('input:' + on), mask: () => 6 },
    output: {
      append: (lines, error = false) => events.push([lines, error]),
      clear: () => events.push('clear'), show: () => events.push('show'),
      error: text => events.push('error:' + text),
    },
  });
  return { session, events, requests, tick, intervals };
}

test('Run/Stop/Run: ответ старого Start и ошибка старой установки не меняют новый запуск', async () => {
  const { session, events, requests, intervals } = setup();
  const first = session.run(game);
  assert.ok(session.busy());
  assert.equal(session.playing(), false);
  assert.deepEqual(events.at(-1), ['running', true]);
  session.stop();
  assert.ok(requests[0].signal.aborted);
  let rejectModule;
  const second = session.run(consoleProgram, () => new Promise((_, reject) => { rejectModule = reject; }));
  const current = session.run(game);
  requests[1].resolve(loop);
  await current;
  assert.ok(session.playing());
  assert.equal(events.at(-1), 'focus');
  const before = [...events];
  requests[0].resolve({ ...loop, id: 'old', output: ['stale'] });
  rejectModule(new Error('late install'));
  await Promise.all([first, second]);
  assert.deepEqual(events, before);
  assert.equal(requests.length, 2);
  assert.equal(intervals.size, 1);
  session.stop();
  assert.equal(intervals.size, 0);
  assert.equal(session.busy(), false);
  assert.deepEqual(events.slice(-2), [['idle', false], 'terminate']);
});

test('Шаг: поздний ответ старой игры не разрешает два параллельных шага новой', async () => {
  const { session, events, requests, tick, intervals } = setup();
  const first = session.run(game);
  requests[0].resolve(loop);
  await first;
  const old = tick(4000);
  assert.equal(requests[1].body, '6 0.1000');
  await tick();
  assert.equal(requests.length, 2);

  const next = session.run(game);
  requests[2].resolve(loop);
  await next;
  const current = tick(2);
  assert.equal(requests[3].body, '6 0.0160');
  const before = [...events];
  requests[1].reject(new Error('stale'));
  await old;
  await tick();
  assert.equal(requests.length, 4);
  assert.deepEqual(events, before);
  requests[3].resolve({ ok: true, id: 'current' });
  await current;
  assert.equal(events.at(-1), 'current');
  const failed = tick();
  requests[4].resolve({ ok: false, error: 'bad step' });
  await failed;
  assert.equal(intervals.size, 0);
  assert.equal(requests[5].op, 'stop');
  requests[5].resolve({ ok: true });
  assert.equal(events.at(-1), 'error:bad step');
  assert.equal(session.busy(), false);
});

test('Консоль: только актуальный вывод, пустая программа и ошибки без зависания в Running', async () => {
  const { session, requests, events } = setup();
  const old = session.run(consoleProgram);
  const next = session.run(consoleProgram);
  requests[1].resolve({ ok: true, output: ['42'], error_output: ['warn'] });
  await next;
  assert.deepEqual(events.slice(-5), [[['42'], false], [['warn'], true], 'show', 'input:false', ['idle', false]]);
  const before = [...events];
  requests[0].resolve({ ok: false, error: 'stale' });
  await old;
  assert.deepEqual(events, before);
  await session.run({ code: '  ' });
  assert.equal(requests.length, 2);
  assert.equal(events.at(-1), 'error:emptyWorkspaceErr');
  const failed = session.run(consoleProgram);
  requests[2].reject(new Error('offline'));
  await failed;
  assert.match(events.at(-1), /offline/);
  assert.equal(session.busy(), false);
});

test('HTTP: Start → Stop → Start строго по порядку, без блокировки подсветки и проверки', async () => {
  const sent = [];
  const runtime = httpRuntime((url, { body }) => new Promise((resolve, reject) => {
    sent.push({ url, body, resolve: () => resolve({ ok: true, json: () => ({}) }), reject });
  }));
  const tick = () => new Promise(resolve => setImmediate(resolve));
  const owner = new AbortController();
  const first = runtime.request('start', 'one', owner.signal);
  await tick();
  const abandoned = runtime.request('step', '1 0.04', owner.signal);
  const skipped = assert.rejects(abandoned, { name: 'AbortError' });
  owner.abort();
  const stop = runtime.request('stop');
  const next = runtime.request('start', 'two');
  const check = runtime.request('check', 'two');
  const highlight = runtime.request('highlight', 'two');
  await tick();
  assert.deepEqual(sent.map(r => r.url), ['/api/game/start', '/api/check', '/api/highlight']);
  for (const task of sent) task.resolve();
  await Promise.all([first, check, highlight, skipped]);
  await tick();
  assert.equal(sent.length, 4);
  assert.equal(sent[3].url, '/api/game/stop');
  sent[3].reject(new Error('failed stop'));
  await assert.rejects(stop, /failed stop/);
  await tick();
  assert.deepEqual([sent[4].url, sent[4].body], ['/api/game/start', 'two']);
  sent[4].resolve();
  await next;
});
