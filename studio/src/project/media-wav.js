export const MAX_WAV_BYTES = 1024 * 1024;
export const MAX_WAV_SECONDS = 5;
const fail = (key = 'mediaWavInvalid') => { throw new Error(key); };

/** Accept only bounded RIFF/WAVE PCM16. Check actual sample geometry, not MIME or extension. */
export function inspectWav(bytes) {
  if (bytes.length > MAX_WAV_BYTES) fail('mediaWavLarge');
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
      if (fmt || ![16, 18].includes(length) || view.getUint16(start, true) !== 1 ||
          (length === 18 && view.getUint16(start + 16, true) !== 0)) fail();
      const channels = view.getUint16(start + 2, true), rate = view.getUint32(start + 4, true);
      const align = view.getUint16(start + 12, true);
      if (![1, 2].includes(channels) || rate < 8000 || rate > 48000 || align !== channels * 2 ||
          view.getUint32(start + 8, true) !== rate * align || view.getUint16(start + 14, true) !== 16) fail();
      fmt = { channels, rate, align };
    } else if (is(i, 'data')) {
      if (data || !fmt || !length || length % fmt.align) fail();
      data = { start, length };
    }
    i = end + (length & 1);
  }
  if (!fmt || !data) fail();
  const samples = data.length / fmt.align;
  const seconds = samples / fmt.rate;
  if (seconds > MAX_WAV_SECONDS) fail('mediaWavLarge');
  return { bytes, ...fmt, offset: data.start, samples, seconds };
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
