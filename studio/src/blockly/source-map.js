// Temporary boundaries travel with Blockly fragments through indentation,
// nested values and the final function / start / tick reordering. No block
// ID, marker or metadata goes into exported source or the workspace.
const tags = /\0(\d+|-)?\0/g;
const utf8 = new TextEncoder();

export class BlockSourceMap {
  ids = [];

  // Text is the only arbitrary literal not already identifier-filtered
  // or JSON-escaped. Quote NUL so user text can never forge a tag.
  literal(text) { return text.replaceAll('\0', '\0\0'); }
  plain(text) { return text.replace(tags, (_, tag) => tag === undefined ? '\0' : ''); }

  mark(block, code) {
    if (!code) return code;
    const index = this.ids.push(block.id) - 1;
    const newline = code.endsWith('\n');
    return '\0' + index + '\0' + (newline ? code.slice(0, -1) : code) + '\0-\0' + (newline ? '\n' : '');
  }

  finish(text) {
    const stack = [], ranges = [], pieces = [];
    let cursor = 0, bytes = 0;
    function write(part) {
      if (!part) return;
      pieces.push(part);
      bytes += utf8.encode(part).length;
    }
    for (const match of text.matchAll(tags)) {
      write(text.slice(cursor, match.index));
      cursor = match.index + match[0].length;
      const tag = match[1];
      if (tag === undefined) write('\0');
      else if (tag === '-') {
        const entry = stack.pop();
        ranges.push({ ...entry, endByte: bytes });
      } else {
        stack.push({ blockId: this.ids[Number(tag)], startByte: bytes });
      }
    }
    write(text.slice(cursor));
    return { code: pieces.join(''), ranges };
  }
}

// Ranges are emitted on closing: children precede parents, even when
// the first and last statement have exactly the span of their event hat.
export function blockAt(ranges, byte) {
  if (!Number.isSafeInteger(byte) || byte < 0) return null;
  const hit = ranges.find(r => r.startByte <= byte && byte < r.endByte)
    ?? ranges.find(r => r.endByte === byte && r.endByte > r.startByte);
  return hit?.blockId ?? null;
}
