// A document edit is not a Run. Keep generation independent of the UI and
// runtime transport. Draft persistence listens separately, including layout.
export function createProgram({ generate, order, highlight, diagnostics, display }) {
  let topOrder;
  let queued = false;
  let displayed;
  let highlighting;

  async function colour(code, signal) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const data = await highlight(code, signal);
        if (!signal.aborted && Array.isArray(data.spans)) display(code, data.spans);
        return;
      } catch (error) {
        // Stop may terminate the Worker while this source is still current.
        // Retry only that case, never a superseded edit or a transport error.
        if (signal.aborted || error.name !== 'AbortError') return;
      }
    }
  }

  function read() {
    // Run, copy and download must see a synchronous field edit even before
    // Blockly delivers its events. A pending microtask then becomes a no-op.
    const edited = queued;
    queued = false;
    topOrder = order();
    const program = generate();
    const { code } = program;
    if (edited || code !== displayed) diagnostics.update(program);
    if (code === displayed) return program;
    displayed = code;
    highlighting?.abort();
    display(code);
    if (code) {
      highlighting = new AbortController();
      colour(code, highlighting.signal);
    }
    return program;
  }

  function change(layoutOnly) {
    if (queued || (layoutOnly && order() === topOrder)) return;
    queued = true;
    queueMicrotask(() => { if (queued) read(); });
  }

  function reset() {
    queued = false;
    displayed = topOrder = undefined;
    highlighting?.abort();
    diagnostics.reset();
  }

  return { read, change, reset };
}
