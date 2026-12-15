const OPS = Object.freeze({ highlight: 0, run: 1, start: 2, step: 3, stop: 4, installModule: 5, check: 6,
  storyStart: 7, storyNext: 8, inspectModule: 9, debugStart: 10 });
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

let boot;

function loadVm() {
  boot ??= (async () => {
    const res = await fetch(new URL('../../wasm/taas_studio_runtime.wasm', import.meta.url));
    if (!res.ok) throw new Error(`WebAssembly: HTTP ${res.status}`);
    const { instance } = await WebAssembly.instantiate(await res.arrayBuffer(), {
      taas_host: { now_millis: Date.now },
    });
    return instance.exports;
  })().catch((error) => {
    boot = undefined;
    throw error;
  });
  return boot;
}

self.onmessage = async ({ data: { id, op, payload } }) => {
  try {
    if (!Object.hasOwn(OPS, op)) throw new Error('Неизвестная команда Studio');
    const vm = await loadVm();
    const input = ['installModule', 'inspectModule'].includes(op) ? payload : encoder.encode(payload);
    if (!(input instanceof Uint8Array)) throw new Error('Ожидался файл .taasm');
    const ptr = vm.taas_input(input.length);
    if (!ptr) throw new Error('Слишком большой исходник');
    new Uint8Array(vm.memory.buffer, ptr >>> 0, input.length).set(input);
    vm.taas_dispatch(OPS[op]);
    const output = new Uint8Array(vm.memory.buffer, vm.taas_output() >>> 0, vm.taas_output_len());
    self.postMessage({ id, result: JSON.parse(decoder.decode(output)) });
  } catch (error) {
    // A trap may leave Rust RefCell borrows active; start a fresh Wasm instance.
    if (error instanceof WebAssembly.RuntimeError) boot = undefined;
    self.postMessage({ id, error: error.message || String(error) });
  }
};
