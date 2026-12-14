// Pure line/span/diagnostic overlay for #code-view.
// Keeps rendered textContent byte-for-byte identical to the generated .taas source.

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function compactMessage(message) {
  if (!message) return '';
  const first = String(message).split('\n')[0].trim();
  return first.length > 72 ? first.slice(0, 71) + '…' : first;
}

export function parseRuntimeDiagnostic(text) {
  if (!text) return null;
  const raw = String(text);
  const firstLine = raw.split('\n')[0].trim();
  const arrow = raw.match(/-->\s+[^\n:]+:(\d+)(?::(\d+))?/);
  if (arrow) {
    return {
      severity: 'error',
      line: Number(arrow[1]),
      column: arrow[2] ? Number(arrow[2]) : null,
      message: firstLine.replace(/^Ошибка:\s*/, ''),
    };
  }
  const paren = firstLine.match(/\((\d+):(\d+)\)/);
  if (paren) {
    return {
      severity: 'error',
      line: Number(paren[1]),
      column: Number(paren[2]),
      message: firstLine,
    };
  }
  const row = firstLine.match(/строка\s+(\d+)/i);
  if (row) {
    return {
      severity: 'error',
      line: Number(row[1]),
      column: null,
      message: firstLine,
    };
  }
  return null;
}

function charColumnToBytes(lineText, lineStart, column) {
  let col = 1;
  let offset = 0;
  for (const ch of lineText) {
    const len = encoder.encode(ch).length;
    if (col === column) return [lineStart + offset, lineStart + offset + len];
    offset += len;
    col++;
  }
  const end = lineStart + offset;
  return [end, end];
}

function splitLines(src, bytes) {
  const lines = [];
  let lineNo = 1;
  let start = 0;
  for (let i = 0; i <= bytes.length; i++) {
    const atEnd = i === bytes.length;
    if (!atEnd && bytes[i] !== 0x0a) continue;
    const end = i > start && bytes[i - 1] === 0x0d ? i - 1 : i;
    const ending = atEnd ? '' : decoder.decode(bytes.subarray(end, i + 1));
    lines.push({
      lineNo,
      start,
      end,
      text: decoder.decode(bytes.subarray(start, end)),
      ending,
    });
    lineNo++;
    start = i + 1;
    if (atEnd) break;
  }
  return lines;
}

function expandToToken(start, end, lineEnd, spans) {
  if (!spans?.length) return [start, end];
  for (const span of spans) {
    if (span.start <= start && span.end > start) {
      return [span.start, Math.min(Math.max(end, span.end), lineEnd)];
    }
    if (span.start > start) break;
  }
  return [start, end];
}

export function buildCodeLines(src, spans = null, diagnostics = []) {
  const bytes = encoder.encode(src);
  const rawLines = splitLines(src, bytes);
  const validSpans = Array.isArray(spans)
    ? spans.filter(s => s && s.start < s.end && s.start >= 0 && s.end <= bytes.length)
    : [];
  const errors = (diagnostics || []).filter(d => d && d.severity === 'error');

  const byLine = new Map();
  for (const diag of errors) {
    let target = null;
    if (Number.isInteger(diag.line) && diag.line >= 1 && diag.line <= rawLines.length) {
      target = rawLines[diag.line - 1];
    } else if (Number.isInteger(diag.startByte)) {
      target = rawLines.find(l => diag.startByte >= l.start && diag.startByte <= l.end) ?? null;
    }
    if (!target) continue;
    let list = byLine.get(target.lineNo);
    if (!list) {
      list = [];
      byLine.set(target.lineNo, list);
    }
    list.push(diag);
  }

  return rawLines.map(line => {
    const lineSpans = validSpans.filter(s => s.end > line.start && s.start < line.end)
      .map(s => ({
        start: Math.max(s.start, line.start),
        end: Math.min(s.end, line.end),
        kind: s.kind,
      }));
    const lineErrors = byLine.get(line.lineNo) ?? [];
    const errorRanges = [];
    let eolError = false;

    for (const diag of lineErrors) {
      let s = null;
      let e = null;
      if (Number.isInteger(diag.startByte)) {
        s = Math.max(line.start, Math.min(line.end, diag.startByte));
        e = Number.isInteger(diag.endByte)
          ? Math.max(s, Math.min(line.end, diag.endByte))
          : s;
      } else if (Number.isInteger(diag.column) && diag.column >= 1) {
        [s, e] = charColumnToBytes(line.text, line.start, diag.column);
      } else {
        const trimmedStart = line.text.length - line.text.trimStart().length;
        const leadBytes = encoder.encode(line.text.slice(0, trimmedStart)).length;
        s = line.start + leadBytes;
        e = line.end;
      }

      if (s === e) {
        eolError = true;
      } else {
        const [xs, xe] = expandToToken(s, e, line.end, lineSpans);
        errorRanges.push({ start: xs, end: xe, message: diag.message || '' });
      }
    }

    const cuts = new Set([line.start, line.end]);
    for (const s of lineSpans) {
      cuts.add(s.start);
      cuts.add(s.end);
    }
    for (const r of errorRanges) {
      cuts.add(r.start);
      cuts.add(r.end);
    }
    const points = [...cuts].sort((a, b) => a - b);
    const segments = [];
    for (let i = 0; i + 1 < points.length; i++) {
      const a = points[i];
      const b = points[i + 1];
      if (a >= b) continue;
      const span = lineSpans.find(s => s.start <= a && s.end >= b);
      const err = errorRanges.find(r => r.start <= a && r.end >= b);
      segments.push({
        text: decoder.decode(bytes.subarray(a, b)),
        kind: span ? span.kind : null,
        error: Boolean(err),
        message: err?.message || '',
      });
    }

    const fullMessage = lineErrors.map(d => d.message).filter(Boolean).join('\n');
    return {
      lineNo: line.lineNo,
      error: lineErrors.length > 0,
      eolError,
      message: fullMessage,
      shortMessage: compactMessage(lineErrors[0]?.message || ''),
      segments,
      ending: line.ending,
    };
  });
}
