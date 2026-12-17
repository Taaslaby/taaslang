// Pure parser/serializer for multi-track WAV sample step-sequencer patterns.
// Format: "[~swing|]wav_<16hex>[@gain,pitch]:x...X...|wav_<16hex>:....x..."
// Empty string "" is a valid empty pattern. Default gain=100, pitch=0, swing=0
// are omitted so legacy patterns stay byte-identical.
export const MAX_SAMPLE_TRACKS = 16;
export const MAX_SAMPLE_STEPS = 32;
export const DEFAULT_SAMPLE_STEPS = 16;
export const MAX_SAMPLE_SWING = 60;
export const WAV_PATTERN_ID = /^wav_[0-9a-f]{16}$/;
const SWING_RE = /^~(\d{1,2})$/;
const TRACK_HEAD_RE = /^(wav_[0-9a-f]{16})(?:@(\d{1,3}),([+-]?\d{1,2}))?$/;
const STEPS_RE = /^[.xX]{1,32}$/;

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(n)));

export function parseSamplePattern(text) {
  if (typeof text !== 'string' || text.length > 1536) return null;
  const trimmed = text.trim();
  if (!trimmed) return { steps: DEFAULT_SAMPLE_STEPS, swing: 0, tracks: [] };
  const parts = trimmed.split('|');
  let swing = 0;
  let start = 0;
  const swMatch = SWING_RE.exec(parts[0].trim());
  if (swMatch) {
    const val = Number(swMatch[1]);
    if (val > MAX_SAMPLE_SWING) return null;
    swing = val;
    start = 1;
  }
  const trackParts = parts.slice(start);
  if (trackParts.length > MAX_SAMPLE_TRACKS) return null;
  if (!trackParts.length) return { steps: DEFAULT_SAMPLE_STEPS, swing, tracks: [] };
  const seen = new Set();
  const raw = [];
  let steps = 0;
  for (const part of trackParts) {
    const colon = part.indexOf(':');
    if (colon <= 0 || colon !== part.lastIndexOf(':')) return null;
    const head = TRACK_HEAD_RE.exec(part.slice(0, colon).trim());
    const row = part.slice(colon + 1).trim();
    if (!head || !STEPS_RE.test(row) || seen.has(head[1])) return null;
    const id = head[1];
    const gain = head[2] !== undefined ? Number(head[2]) : 100;
    const pitch = head[3] !== undefined ? Number(head[3]) : 0;
    if (gain < 0 || gain > 100 || pitch < -12 || pitch > 12) return null;
    seen.add(id);
    if (row.length > steps) steps = row.length;
    raw.push({ id, gain, pitch, row });
  }
  return {
    steps,
    swing,
    tracks: raw.map(({ id, gain, pitch, row }) => ({
      id,
      gain,
      pitch,
      steps: Array.from({ length: steps }, (_, i) => row[i] || '.'),
    })),
  };
}

export function serializeSamplePattern(tracks, steps = DEFAULT_SAMPLE_STEPS, swing = 0) {
  const count = clamp(steps, 1, MAX_SAMPLE_STEPS);
  const sw = clamp(Number(swing) || 0, 0, MAX_SAMPLE_SWING);
  const out = [];
  const seen = new Set();
  for (const track of tracks ?? []) {
    if (!track || !WAV_PATTERN_ID.test(track.id) || seen.has(track.id)) continue;
    seen.add(track.id);
    const gain = clamp(track.gain ?? 100, 0, 100);
    const pitch = clamp(track.pitch ?? 0, -12, 12);
    const cells = Array.from({ length: count }, (_, i) => {
      const c = track.steps?.[i];
      return c === 'x' || c === 'X' ? c : '.';
    }).join('');
    const meta = gain === 100 && pitch === 0
      ? ''
      : '@' + gain + ',' + (pitch > 0 ? '+' + pitch : String(pitch));
    out.push(track.id + meta + ':' + cells);
    if (out.length >= MAX_SAMPLE_TRACKS) break;
  }
  if (!out.length) return '';
  return (sw > 0 ? '~' + sw + '|' : '') + out.join('|');
}

export function normalizeSamplePattern(text) {
  const parsed = parseSamplePattern(text);
  return parsed ? serializeSamplePattern(parsed.tracks, parsed.steps, parsed.swing) : null;
}

export function samplePatternIds(text) {
  const parsed = parseSamplePattern(text);
  return parsed ? parsed.tracks.map(track => track.id) : [];
}

export function toggleSampleCell(tracks, trackIndex, stepIndex, accent = false) {
  return tracks.map((track, i) => {
    if (i !== trackIndex) return track;
    const steps = [...track.steps];
    const current = steps[stepIndex] || '.';
    if (accent) steps[stepIndex] = current === 'X' ? '.' : 'X';
    else steps[stepIndex] = current === '.' ? 'x' : '.';
    return { ...track, steps };
  });
}

export function resizeSampleTracks(tracks, nextSteps) {
  const count = clamp(nextSteps, 1, MAX_SAMPLE_STEPS);
  return tracks.map(track => ({
    ...track,
    steps: Array.from({ length: count }, (_, i) => track.steps[i] || '.'),
  }));
}
