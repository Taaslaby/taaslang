const HTTP_PATHS = Object.freeze({
  highlight: '/api/highlight',
  check: '/api/check',
  run: '/api/run',
  start: '/api/game/start',
  debugStart: '/api/game/start?trace=1',
  step: '/api/game/step',
  stop: '/api/game/stop',
  storyStart: '/api/story/start',
  storyNext: '/api/story/next',
  storyStop: '/api/story/stop',
});

function canceled(signal) {
  return signal?.reason ?? new DOMException('Выполнение остановлено', 'AbortError');
}

function workerRuntime() {
  let worker;
  let nextId = 0;
  const pending = new Map();

  function dispose(reason) {
    worker?.terminate();
    worker = undefined;
    for (const task of pending.values()) {
      task.cleanup();
      task.reject(reason);
    }
    pending.clear();
  }

  function getWorker() {
    if (worker) return worker;
    const created = new Worker(new URL('./vm-worker.js', import.meta.url), { type: 'module' });
    worker = created;
    created.onmessage = ({ data: { id, result, error } }) => {
      if (worker !== created) return;
      const task = pending.get(id);
      if (!task) return;
      pending.delete(id);
      task.cleanup();
      if (error) task.reject(new Error(error));
      else task.resolve(result);
    };
    created.onerror = (event) => {
      if (worker === created) dispose(new Error(event.message || 'Не удалось запустить Worker'));
    };
    return created;
  }

  return {
    request(op, payload = '', signal) {
      return new Promise((resolve, reject) => {
        if (signal?.aborted) {
          reject(canceled(signal));
          return;
        }
        const receiver = getWorker();
        const id = ++nextId;
        function cleanup() {
          signal?.removeEventListener('abort', abort);
        }
        function abort() {
          cleanup();
          pending.delete(id);
          reject(canceled(signal));
        }
        signal?.addEventListener('abort', abort, { once: true });
        pending.set(id, { resolve, reject, cleanup });
        try {
          receiver.postMessage({ id, op, payload });
        } catch (error) {
          cleanup();
          pending.delete(id);
          reject(error);
        }
      });
    },
    cancel() {
      dispose(canceled());
    },
  };
}

// The native HTTP server owns one active game or story. Fetch abort cannot undo a
// mutation already sent to it: serialize all session requests in this tab, skipping
// abandoned requests before dispatch. Highlight/check never join this queue.
export function httpRuntime(send = fetch) {
  let sessionTail = Promise.resolve();

  async function post(op, body, signal) {
    const res = await send(HTTP_PATHS[op], { method: 'POST', body, signal });
    if (!res.ok) throw new Error(`Taas Studio: HTTP ${res.status}`);
    return res.json();
  }

  return {
    request(op, body = '', signal) {
      if (op === 'run' || op === 'check' || op === 'highlight') return post(op, body, signal);
      const next = sessionTail.then(() => {
        if (signal?.aborted) throw canceled(signal);
        return post(op, body);
      });
      sessionTail = next.catch(() => {});
      return next;
    },
  };
}

export function createRuntime(useWasm) {
  return useWasm ? workerRuntime() : httpRuntime();
}
