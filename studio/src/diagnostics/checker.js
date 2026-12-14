import { blockAt } from '../blockly/source-map.js';

// A request and its source map always belong to the same generation, even
// when two different projects happen to emit byte-for-byte identical code.
export function createChecker({ request, publish, dragging, clock = globalThis, delay = 300 }) {
  let revision = 0;
  let timer;
  let controller;

  function reset() {
    revision++;
    clock.clearTimeout(timer);
    controller?.abort();
    controller = null;
    publish([], false);
  }

  function update({ code, ranges, ignored, callIssues = [] }) {
    reset();
    const version = revision;
    let retried = false;
    const unused = ignored.length
      ? [{ severity: 'warning', blockId: ignored[0], hint: 'ignoredExpression', count: ignored.length }]
      : [];
    const warnings = [...callIssues, ...unused];
    if (!code && !warnings.length) return;
    publish(warnings, true);

    async function check() {
      if (version !== revision) return;
      if (dragging()) return schedule();
      if (!code.trim()) return publish(warnings, false);
      controller = new AbortController();
      let response;
      try {
        response = await request(code, controller.signal);
        if (!Array.isArray(response.diagnostics)) throw new Error('Invalid check result');
      } catch (error) {
        if (version !== revision) return;
        // Stop may terminate the Worker while a valid check is in flight.
        if (error.name === 'AbortError' && !retried) {
          retried = true;
          return schedule();
        }
        publish([...warnings, { severity: 'warning', hint: 'checkUnavailable' }], false);
        return;
      }
      if (version !== revision) return;
      if (dragging()) return schedule();
      const errors = response.diagnostics.map(item => ({
        ...item, blockId: blockAt(ranges, item.startByte),
      }));
      publish([...errors, ...warnings], false);
    }

    function schedule() {
      timer = clock.setTimeout(check, delay);
    }
    schedule();
  }

  return { update, reset };
}
