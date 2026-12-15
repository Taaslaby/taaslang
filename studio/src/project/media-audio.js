import { toAudioBuffer } from './media-wav.js';

/** One custom-audio player per Studio. Decoding only uses vetted project PCM. */
export function createMediaAudio({ assets, error = () => {} }) {
  let context, warned = false;
  const voices = new Set(), cache = new WeakMap();
  function unavailable() {
    if (!warned) { warned = true; error('mediaAudioUnavailable'); }
    return false;
  }
  function unlock() {
    if (!context) {
      const Audio = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!Audio) return false;
      try { context = new Audio(); } catch { return false; }
    }
    if (context.state === 'suspended') context.resume().catch(unavailable);
    return true;
  }
  function end(voice, stop = false) {
    if (!voices.delete(voice)) return;
    if (stop) try { voice.source.stop(); } catch { /* already stopped */ }
    voice.source.disconnect();
    voice.gain.disconnect();
    voice.ended?.();
  }
  function stop() { for (const voice of [...voices]) end(voice, true); }
  function play(id, ended) {
    const entry = assets()?.findMedia(id);
    if (!entry?.wav) return false;
    if (!unlock()) return unavailable();
    const { record, wav } = entry;
    try {
      let buffer = cache.get(record);
      if (!buffer) {
        buffer = toAudioBuffer(context, wav);
        cache.set(record, buffer);
      }
      if (voices.size >= 8) end(voices.values().next().value, true);
      const source = context.createBufferSource(), gain = context.createGain();
      source.buffer = buffer;
      gain.gain.value = 0.6;
      source.connect(gain);
      gain.connect(context.destination);
      const voice = { source, gain, ended };
      voices.add(voice);
      source.onended = () => end(voice);
      try { source.start(); } catch { end(voice); return unavailable(); }
      return true;
    } catch { return unavailable(); }
  }
  return { unlock, play, stop };
}
