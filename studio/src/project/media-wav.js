export const MAX_WAV_BYTES = 1024 * 1024;
export const MAX_IMPORT_WAV_BYTES = 8 * 1024 * 1024;
export const MAX_WAV_SECONDS = 5;
const fail = (key = 'mediaWavInvalid') => { throw new Error(key); };

function parseChunks(bytes, maxBytes) {
  if (bytes.length > maxBytes) fail('mediaWavLarge');
  if (bytes.length < 44) fail();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const is = (at, id) => Array.from(id).every((c, i) => bytes[at + i] === c.charCodeAt(0));
  if (!is(0, 'RIFF') || !is(8, 'WAVE') || view.getUint32(4, true) !== bytes.length - 8) fail();
  let i = 12, fmt, data, parts = 0;
  while (i < bytes.length) {
    if (i + 8 > bytes.length || ++parts > 64) fail();
    const length = view.getUint32(i + 4, true);
    const start = i + 8, end = start + length;
    if (end + (length & 1) > bytes.length) fail();
    if (is(i, 'fmt ')) {
      if (fmt) fail();
      fmt = { start, length };
    } else if (is(i, 'data')) {
      if (data || !fmt || !length) fail();
      data = { start, length };
    }
    i = end + (length & 1);
  }
  if (!fmt || !data) fail();
  return { view, fmt, data };
}

/** Accept only bounded RIFF/WAVE PCM16. Check actual sample geometry, not MIME or extension. */
export function inspectWav(bytes) {
  const { view, fmt, data } = parseChunks(bytes, MAX_WAV_BYTES);
  const { start, length } = fmt;
  if (![16, 18].includes(length) || view.getUint16(start, true) !== 1 ||
      (length === 18 && view.getUint16(start + 16, true) !== 0)) fail();
  const channels = view.getUint16(start + 2, true), rate = view.getUint32(start + 4, true);
  const align = view.getUint16(start + 12, true);
  if (![1, 2].includes(channels) || rate < 8000 || rate > 48000 || align !== channels * 2 ||
      view.getUint32(start + 8, true) !== rate * align || view.getUint16(start + 14, true) !== 16) fail();
  if (data.length % align) fail();
  const samples = data.length / align;
  const seconds = samples / rate;
  if (seconds > MAX_WAV_SECONDS) fail('mediaWavLarge');
  return { bytes, channels, rate, align, offset: data.start, samples, seconds };
}

function encodeWavPcm16(channelsData, rate) {
  const channels = channelsData.length, samples = channelsData[0].length;
  const align = channels * 2, dataLen = samples * align;
  const out = new Uint8Array(44 + dataLen);
  const view = new DataView(out.buffer);
  const put = (at, text) => { for (let i = 0; i < text.length; i++) out[at + i] = text.charCodeAt(i); };
  put(0, 'RIFF'); view.setUint32(4, 36 + dataLen, true); put(8, 'WAVE');
  put(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, 1, true);
  view.setUint16(22, channels, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * align, true); view.setUint16(32, align, true); view.setUint16(34, 16, true);
  put(36, 'data'); view.setUint32(40, dataLen, true);
  for (let i = 0, at = 44; i < samples; i++) {
    for (let ch = 0; ch < channels; ch++, at += 2) {
      const clamped = Math.max(-1, Math.min(1, channelsData[ch][i]));
      view.setInt16(at, Math.round(clamped * 32767), true);
    }
  }
  return out;
}

function resampleChannel(input, fromRate, toRate) {
  if (fromRate === toRate) return input;
  const count = Math.max(1, Math.round(input.length * toRate / fromRate));
  const out = new Float32Array(count);
  const ratio = fromRate / toRate;
  if (ratio > 1) {
    for (let i = 0; i < count; i++) {
      const lo = Math.floor(i * ratio), hi = Math.min(input.length, Math.max(lo + 1, Math.ceil((i + 1) * ratio)));
      let sum = 0;
      for (let j = lo; j < hi; j++) sum += input[j];
      out[i] = sum / (hi - lo);
    }
    return out;
  }
  for (let i = 0; i < count; i++) {
    const pos = i * ratio, idx = Math.floor(pos), frac = pos - idx;
    const a = input[Math.min(idx, input.length - 1)];
    const b = input[Math.min(idx + 1, input.length - 1)];
    out[i] = a + (b - a) * frac;
  }
  return out;
}

/** Accept real-world studio WAVs (PCM 8/16/24/32-bit, IEEE float 32-bit, up to 192 kHz) and normalize to canonical PCM16. */
export function normalizeWavForImport(bytes) {
  const { view, fmt, data } = parseChunks(bytes, MAX_IMPORT_WAV_BYTES);
  const { start, length } = fmt;
  if (![16, 18, 40].includes(length)) fail();
  let tag = view.getUint16(start, true);
  if (tag === 0xfffe) {
    if (length !== 40) fail();
    tag = view.getUint16(start + 24, true);
  }
  const channels = view.getUint16(start + 2, true), rate = view.getUint32(start + 4, true);
  const align = view.getUint16(start + 12, true), bits = view.getUint16(start + 14, true);
  const validBits = (tag === 1 && [8, 16, 24, 32].includes(bits)) || (tag === 3 && bits === 32);
  if (!validBits || ![1, 2].includes(channels) || rate < 8000 || rate > 192000 ||
      align !== channels * (bits / 8) || view.getUint32(start + 8, true) !== rate * align) fail();
  if (data.length % align) fail();
  const samples = data.length / align, seconds = samples / rate;
  if (seconds > MAX_WAV_SECONDS) fail('mediaWavLarge');
  if (tag === 1 && bits === 16 && rate <= 48000 && bytes.length <= MAX_WAV_BYTES &&
      (length === 16 || (length === 18 && view.getUint16(start + 16, true) === 0))) {
    return { bytes, wav: inspectWav(bytes) };
  }
  const step = bits / 8;
  const decoded = Array.from({ length: channels }, () => new Float32Array(samples));
  for (let ch = 0; ch < channels; ch++) {
    const out = decoded[ch];
    for (let i = 0, at = data.start + ch * step; i < samples; i++, at += align) {
      let value = 0;
      if (tag === 3) value = view.getFloat32(at, true);
      else if (bits === 8) value = (bytes[at] - 128) / 128;
      else if (bits === 16) value = view.getInt16(at, true) / 32768;
      else if (bits === 24) value = (((bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16)) << 8) >> 8) / 8388608;
      else value = view.getInt32(at, true) / 2147483648;
      out[i] = Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
    }
  }
  let targetRate = rate > 48000 ? 48000 : rate;
  let tracks = decoded;
  const fits = (r, chCount) => 44 + Math.max(1, Math.round(samples * r / rate)) * chCount * 2 <= MAX_WAV_BYTES;
  if (!fits(targetRate, tracks.length) && targetRate > 44100) targetRate = 44100;
  if (!fits(targetRate, tracks.length) && tracks.length === 2) {
    const mono = new Float32Array(samples);
    for (let i = 0; i < samples; i++) mono[i] = (tracks[0][i] + tracks[1][i]) * 0.5;
    tracks = [mono];
  }
  const resampled = tracks.map(ch => resampleChannel(ch, rate, targetRate));
  const normalized = encodeWavPcm16(resampled, targetRate);
  return { bytes: normalized, wav: inspectWav(normalized) };
}

/** Decode the already-validated bytes to exactly the WAV channels; no native sniffing. */
export function toAudioBuffer(ctx, wav) {
  const { bytes, channels, align, rate, offset, samples } = wav;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const buffer = ctx.createBuffer(channels, samples, rate);
  for (let channel = 0; channel < channels; channel++) {
    const out = buffer.getChannelData(channel);
    for (let i = 0, at = offset + channel * 2; i < samples; i++, at += align) {
      out[i] = view.getInt16(at, true) / 32768;
    }
  }
  return buffer;
}
