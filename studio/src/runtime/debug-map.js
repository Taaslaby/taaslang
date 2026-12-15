// Blockly ranges use UTF-8 byte offsets while Taas bytecode currently identifies
// calls by source line. A unique (line, command kind) is required for highlighting.
// Two identical sensors on one line remain unhighlighted rather than guessed.
export function indexDebugCalls(program, typeOf) {
  const starts = [0];
  const bytes = new TextEncoder().encode(program.code);
  for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) starts.push(i + 1);
  const lookup = new Map();
  for (const { blockId, startByte, endByte } of program.ranges ?? []) {
    if (startByte < 0 || startByte >= endByte || endByte > bytes.length) continue;
    const type = typeOf(blockId);
    if (!type) continue;
    let low = 0, high = starts.length;
    while (low < high) {
      const mid = (low + high) >>> 1;
      if (starts[mid] <= startByte) low = mid + 1;
      else high = mid;
    }
    const key = low + ':' + type;
    const unique = !lookup.has(key) || lookup.get(key) === blockId;
    lookup.set(key, unique ? blockId : null);
  }
  return call => lookup.get(call.line + ':' + call.block) ?? null;
}

export function sameDebugProgram(a, b) {
  return a.code === b.code && a.ranges.length === b.ranges.length &&
    a.ranges.every(({ blockId, startByte, endByte }, i) => {
      const next = b.ranges[i];
      return next.blockId === blockId && next.startByte === startByte && next.endByte === endByte;
    });
}
