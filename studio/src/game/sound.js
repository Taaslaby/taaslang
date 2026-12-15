// Lightweight Web Audio synthesizer for built-in game sound effects.
// Safe no-op in headless/Node environments or when audio is blocked.
let audioCtx = null;
const active = new Set();

export function stopGameSounds() {
  for (const osc of active) {
    try { osc.stop(); } catch { /* already stopped */ }
    osc.disconnect();
  }
  active.clear();
}

function getContext() {
  if (typeof window === 'undefined') return null;
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    try {
      audioCtx = new Ctor();
    } catch {
      return null;
    }
  }
  if (audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
  return audioCtx;
}

function tone(ctx, start, dur, freq0, freq1, type = 'triangle', peak = 0.14) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq0, start);
  if (freq1 !== freq0) {
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, freq1), start + dur);
  }
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.linearRampToValueAtTime(peak, start + Math.min(0.012, dur * 0.25));
  gain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  osc.connect(gain);
  gain.connect(ctx.destination);
  active.add(osc);
  osc.onended = () => { active.delete(osc); osc.disconnect(); gain.disconnect(); };
  osc.start(start);
  osc.stop(start + dur + 0.01);
}

export function playGameSound(name) {
  const ctx = getContext();
  if (!ctx) return;
  const t = ctx.currentTime;
  switch (name) {
    case 'монета':
      tone(ctx, t, 0.09, 987.77, 987.77, 'sine', 0.13);
      tone(ctx, t + 0.07, 0.16, 1318.51, 1318.51, 'sine', 0.13);
      break;
    case 'ыстан':
      tone(ctx, t, 0.14, 240, 560, 'triangle', 0.14);
      break;
    case 'кыайыы':
      tone(ctx, t, 0.1, 523.25, 523.25, 'triangle', 0.13);
      tone(ctx, t + 0.09, 0.1, 659.25, 659.25, 'triangle', 0.13);
      tone(ctx, t + 0.18, 0.12, 783.99, 783.99, 'triangle', 0.13);
      tone(ctx, t + 0.28, 0.24, 1046.5, 1046.5, 'triangle', 0.15);
      break;
    case 'охтуу':
      tone(ctx, t, 0.18, 190, 75, 'sawtooth', 0.11);
      break;
    case 'баттаа':
      tone(ctx, t, 0.045, 720, 460, 'sine', 0.1);
      break;
  }
}

export function playGameSounds(list) {
  if (!Array.isArray(list) || !list.length) return;
  for (const name of list) playGameSound(name);
}
