// Pure PCM16 RIFF/WAVE retro sound synthesizer (22050 Hz, mono).
// Zero DOM dependencies so Node tests can validate every generated WAV.
const RATE = 22050;

export const SFX_PRESETS = {
  jump: { wave: 'square', startHz: 260, endHz: 740, ms: 220, steps: 1 },
  coin: { wave: 'square', startHz: 660, endHz: 1320, ms: 240, steps: 2 },
  laser: { wave: 'sawtooth', startHz: 980, endHz: 180, ms: 200, steps: 1 },
  hit: { wave: 'noise', startHz: 240, endHz: 60, ms: 180, steps: 1 },
  powerup: { wave: 'triangle', startHz: 330, endHz: 990, ms: 360, steps: 4 },
};

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Number.isFinite(n) ? n : lo));

export function synthesizeSamples(spec = {}) {
  const wave = ['square', 'triangle', 'sawtooth', 'sine', 'noise'].includes(spec.wave) ? spec.wave : 'square';
  const startHz = clamp(Number(spec.startHz ?? 440), 50, 2400);
  const endHz = clamp(Number(spec.endHz ?? 880), 50, 2400);
  const ms = clamp(Number(spec.ms ?? 220), 40, 2000);
  const steps = clamp(Math.round(Number(spec.steps ?? 1)), 1, 6);
  const count = Math.max(1, Math.round(RATE * ms / 1000));
  const out = new Int16Array(count);
  let phase = 0;
  let noise = 0x51a7;
  let hold = 0;
  const attack = Math.min(count, Math.round(RATE * 0.005));

  for (let i = 0; i < count; i++) {
    const t = i / count;
    const progress = steps > 1 ? Math.floor(t * steps) / Math.max(1, steps - 1) : t;
    const freq = startHz + (endHz - startHz) * Math.min(1, progress);
    phase += freq / RATE;
    if (phase >= 1) {
      phase -= Math.floor(phase);
      // Deterministic LFSR noise so generated WAV bytes are reproducible.
      noise = ((noise >> 1) ^ (-(noise & 1) & 0xb400)) & 0xffff;
      hold = (noise / 32767.5) - 1;
    }
    let sample = 0;
    if (wave === 'square') sample = phase < 0.5 ? 1 : -1;
    else if (wave === 'sawtooth') sample = 2 * phase - 1;
    else if (wave === 'triangle') sample = 4 * Math.abs(phase - 0.5) - 1;
    else if (wave === 'sine') sample = Math.sin(phase * Math.PI * 2);
    else sample = hold;

    const envIn = i < attack ? i / attack : 1;
    const envOut = Math.pow(1 - t, 1.35);
    out[i] = Math.max(-32767, Math.min(32767, Math.round(sample * envIn * envOut * 22000)));
  }
  return out;
}

export function encodeWav(samples, rate = RATE) {
  const dataBytes = samples.length * 2;
  const bytes = new Uint8Array(44 + dataBytes);
  const view = new DataView(bytes.buffer);
  const ascii = (at, text) => { for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i); };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, dataBytes, true);
  for (let i = 0; i < samples.length; i++) view.setInt16(44 + i * 2, samples[i], true);
  return bytes;
}

export function synthesizeWav(spec) {
  return encodeWav(synthesizeSamples(spec), RATE);
}
