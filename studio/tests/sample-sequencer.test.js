import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectWav, normalizeWavForImport } from '../src/project/media-wav.js';
import {
  normalizeSamplePattern,
  parseSamplePattern,
  resizeSampleTracks,
  samplePatternIds,
  serializeSamplePattern,
  toggleSampleCell,
} from '../src/modules/sample-pattern.js';
import { checkPicture } from '../src/blockly/asset-fields.js';
import { buildChordNotes, detectChordInfo } from '../src/modules/synth-preview.js';
import { ProjectAssets } from '../src/project/assets.js';
import { buildStandaloneHtml } from '../src/project/export-html.js';
import { wavFixture } from './media-fixture.js';

function makeRawWav({ tag = 1, bits = 16, channels = 2, rate = 44100, samples = 200 }) {
  const step = bits / 8;
  const align = channels * step;
  const dataLen = samples * align;
  const out = new Uint8Array(44 + dataLen);
  const view = new DataView(out.buffer);
  const put = (at, s) => { for (let i = 0; i < s.length; i++) out[at + i] = s.charCodeAt(i); };
  put(0, 'RIFF'); view.setUint32(4, 36 + dataLen, true); put(8, 'WAVE');
  put(12, 'fmt '); view.setUint32(16, 16, true); view.setUint16(20, tag, true);
  view.setUint16(22, channels, true); view.setUint32(24, rate, true);
  view.setUint32(28, rate * align, true); view.setUint16(32, align, true); view.setUint16(34, bits, true);
  put(36, 'data'); view.setUint32(40, dataLen, true);
  for (let i = 0; i < samples; i++) {
    const val = Math.sin((2 * Math.PI * 440 * i) / rate) * 0.6;
    for (let ch = 0; ch < channels; ch++) {
      const at = 44 + i * align + ch * step;
      if (tag === 3 && bits === 32) view.setFloat32(at, val, true);
      else if (bits === 24) {
        const n = Math.round(val * 8388607);
        out[at] = n & 0xff;
        out[at + 1] = (n >> 8) & 0xff;
        out[at + 2] = (n >> 16) & 0xff;
      } else if (bits === 16) {
        view.setInt16(at, Math.round(val * 32767), true);
      }
    }
  }
  return out;
}

test('normalizeWavForImport converts 24-bit PCM, 32-bit float and 192 kHz WAV to canonical PCM16', () => {
  const wav24 = makeRawWav({ tag: 1, bits: 24, channels: 2, rate: 44100, samples: 400 });
  const n24 = normalizeWavForImport(wav24);
  assert.equal(n24.wav.rate, 44100);
  assert.equal(n24.wav.channels, 2);
  assert.equal(n24.wav.samples, 400);
  assert.doesNotThrow(() => inspectWav(n24.bytes));

  const wav32f = makeRawWav({ tag: 3, bits: 32, channels: 1, rate: 48000, samples: 300 });
  const n32f = normalizeWavForImport(wav32f);
  assert.equal(n32f.wav.rate, 48000);
  assert.equal(n32f.wav.channels, 1);
  assert.doesNotThrow(() => inspectWav(n32f.bytes));

  const wav192 = makeRawWav({ tag: 1, bits: 16, channels: 2, rate: 192000, samples: 1920 });
  const n192 = normalizeWavForImport(wav192);
  assert.equal(n192.wav.rate, 48000);
  assert.equal(n192.wav.samples, 480);
  assert.doesNotThrow(() => inspectWav(n192.bytes));

  // Invalid float 16-bit is still rejected.
  assert.throws(() => normalizeWavForImport(wavFixture({ encoding: 3 })), /mediaWavInvalid/);
});

test('sample-pattern parses, toggles accents, resizes and validates multi-track WAV beats', () => {
  const kick = 'wav_0123456789abcdef';
  const snare = 'wav_fedcba9876543210';

  assert.deepEqual(parseSamplePattern(''), { steps: 16, swing: 0, tracks: [] });
  assert.equal(normalizeSamplePattern('  '), '');

  const raw = `${kick}:x...x...|${snare}:..X.`;
  const parsed = parseSamplePattern(raw);
  assert.equal(parsed.steps, 8);
  assert.equal(parsed.swing, 0);
  assert.equal(parsed.tracks.length, 2);
  assert.equal(parsed.tracks[1].steps.join(''), '..X.....');
  assert.deepEqual(samplePatternIds(raw), [kick, snare]);

  const toggled = toggleSampleCell(parsed.tracks, 0, 2, true);
  assert.equal(toggled[0].steps[2], 'X');
  const resized = resizeSampleTracks(toggled, 16);
  assert.equal(resized[0].steps.length, 16);
  assert.equal(serializeSamplePattern(resized, 16), `${kick}:x.X.x...........|${snare}:..X.............`);

  // Extended pattern: swing + per-track gain & semitone pitch round-trip cleanly.
  const swung = `~32|${kick}@85,+3:x...X...|${snare}@70,-5:..x...x.`;
  const pSwung = parseSamplePattern(swung);
  assert.equal(pSwung.swing, 32);
  assert.equal(pSwung.tracks[0].gain, 85);
  assert.equal(pSwung.tracks[0].pitch, 3);
  assert.equal(pSwung.tracks[1].gain, 70);
  assert.equal(pSwung.tracks[1].pitch, -5);
  assert.equal(serializeSamplePattern(pSwung.tracks, pSwung.steps, pSwung.swing), swung);
  assert.deepEqual(samplePatternIds(swung), [kick, snare]);

  // Rejects bad IDs, duplicates, bad step symbols, out-of-range swing/gain/pitch.
  assert.equal(parseSamplePattern('bad_id:x...'), null);
  assert.equal(parseSamplePattern(`${kick}:x...|${kick}:..x.`), null);
  assert.equal(parseSamplePattern(`${kick}:x?x.`), null);
  assert.equal(parseSamplePattern(`~90|${kick}:x...`), null);
  assert.equal(parseSamplePattern(`${kick}@120,0:x...`), null);
  assert.equal(parseSamplePattern(`${kick}@80,+24:x...`), null);
});

test('chord builder generates and recognizes musical chords across octaves', () => {
  assert.deepEqual(buildChordNotes('до', 4, 'maj'), ['до', 'ми', 'соль']);
  assert.deepEqual(buildChordNotes('ля', 3, 'min'), ['ля3', 'до', 'ми']);
  assert.deepEqual(buildChordNotes('соль', 4, '7'), ['соль', 'си', 'ре5', 'фа5']);
  assert.deepEqual(detectChordInfo('ля3 до ми'), { root: 'ля', octave: 3, quality: 'min' });
  assert.deepEqual(detectChordInfo('до ми соль си'), { root: 'до', octave: 4, quality: 'maj7' });
});

test('checkPicture verifies WAV references inside sample sequencer and sample hit shadow blocks', async () => {
  const assets = new ProjectAssets();
  const wav = await assets.importSound(new File([wavFixture()], 'Kick.wav', { type: 'audio/wav' }));
  const okBlock = { type: 'taas_mod_synth_sample_seq__pattern', fields: { TEXT: `${wav.id}:x...x...` } };
  assert.doesNotThrow(() => checkPicture(okBlock, assets));

  const missingBlock = { type: 'taas_mod_synth_sample_seq__pattern', fields: { TEXT: 'wav_1111111111111111:x...' } };
  assert.throws(() => checkPicture(missingBlock, assets), /mediaMissing/);

  const missingSingle = { type: 'taas_mod_synth_sample_hit__sound', fields: { TEXT: 'wav_1111111111111111' } };
  assert.throws(() => checkPicture(missingSingle, assets), /mediaMissing/);

  const emptySeq = { type: 'taas_mod_synth_sample_seq__pattern', fields: { TEXT: '' } };
  assert.doesNotThrow(() => checkPicture(emptySeq, assets));
  assets.dispose();
});

test('standalone HTML export wires res.samples playback and sound pre-warming', () => {
  const html = buildStandaloneHtml({
    title: 'Beat',
    code: 'киллэр "синтез" с курдук\nс.секвенсор_эргит("wav_0123456789abcdef:x...x...")',
    wasmBase64: 'AGFzbQE=',
    sounds: { wav_0123456789abcdef: 'UklGRg==' },
    lang: 'ru',
  });
  assert.ok(html.includes('function playSample('));
  assert.ok(html.includes('res.samples'));
  assert.ok(html.includes('warmSounds()'));
  assert.ok(html.includes('wav_0123456789abcdef'));
  assert.ok(html.includes('createDynamicsCompressor'));
  assert.ok(html.includes('createConvolver'));
  assert.ok(html.includes('applyFx('));
  assert.ok(html.includes('playbackRate'));
});
