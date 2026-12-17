import test from 'node:test';
import assert from 'node:assert/strict';
import { PNG_GREEN, PNG_AMBER, wavFixture } from './media-fixture.js';
import { ProjectAssets } from '../src/project/assets.js';
import { inspectWav } from '../src/project/media-wav.js';
import { createMediaAudio } from '../src/project/media-audio.js';
import { encodeProject, parseProject, checkManifest } from '../src/project/bundle-format.js';

const decoder = async () => ({ width: 2, height: 1, close() {} });
const clip = (bytes = wavFixture()) => new File([bytes], 'Сигнал.wav', { type: 'audio/wav' });
const image = (data, name) => new File([Buffer.from(data, 'base64')], name + '.png', { type: 'image/png' });

test('WAV preflight validates PCM metadata, chunk bounds and sample duration', () => {
  const wav = inspectWav(wavFixture({ channels: 2 }));
  assert.deepEqual([wav.channels, wav.rate, wav.offset, wav.samples], [2, 8000, 44, 450]);
  assert.throws(() => inspectWav(wavFixture({ encoding: 3 })), /mediaWavInvalid/);
  assert.throws(() => inspectWav(wavFixture({ rate: 7999 })), /mediaWavInvalid/);
  assert.throws(() => inspectWav(wavFixture({ count: 40_001 })), /mediaWavLarge/);
  const bytes = wavFixture();
  const fake = Buffer.from(bytes);
  fake.writeUInt32LE(0x7fff_ffff, 40);
  assert.throws(() => inspectWav(fake), /mediaWavInvalid/);
  assert.throws(() => inspectWav(bytes.subarray(0, -1)), /mediaWavInvalid/);
});

test('Media registry: one WAV reused, immutable exact frames, stale edits rejected', async () => {
  const assets = new ProjectAssets(decoder);
  const wav = await assets.importSound(clip());
  assert.equal((await assets.importSound(clip())).id, wav.id);
  assert.equal(assets.findMedia(wav.id).wav.samples, 450);
  assert.equal(assets.records.length, 0);
  const a = await assets.importFile(image(PNG_GREEN, 'Зелёный'));
  const b = await assets.importFile(image(PNG_AMBER, 'Янтарный'));
  const frames = [{ asset: a.id, ms: 310 }, { asset: b.id, ms: 120 }];
  assert.throws(() => assets.putAnimation({ name: 'Проба', frames: [{ asset: 'png_0000000000000000', ms: 100 }], loop: true }),
    /assetMissing/);
  assert.throws(() => assets.putAnimation({ name: 'Проба', frames: [{ asset: a.id, ms: 29 }], loop: true }),
    /mediaAnimationInvalid/);
  let roll = assets.putAnimation({ name: 'Проба', frames, loop: true });
  assert.ok(Object.isFrozen(roll.frames[0]));
  const before = roll;
  roll = assets.putAnimation({ name: 'Проба', frames: [...frames].reverse(), loop: false }, roll);
  assert.equal(roll.id, before.id);
  assert.deepEqual(roll.frames, [...frames].reverse());
  assert.equal(roll.loop, false);
  assert.throws(() => assets.putAnimation({ name: 'Проба', frames, loop: true }, before), /mediaAnimationInvalid/);
  assert.deepEqual(assets.media, [wav, roll]);

  const copy = await ProjectAssets.open(assets.records, decoder);
  copy.loadMedia(assets.media);
  assert.deepEqual(copy.media, assets.media);
  await assert.rejects(assets.importSound(clip(wavFixture({ encoding: 3 }))), /mediaWavInvalid/);
  assert.deepEqual(assets.media, [wav, roll]);
  copy.dispose();
  assets.dispose();
});

test('Media v3 envelope preserves old v1/v2 and reopens validated PNG references', async () => {
  const assets = new ProjectAssets(decoder);
  const workspace = { blocks: { languageVersion: 0, blocks: [] } };
  const needs = { modules: [] };
  assert.equal(parseProject(encodeProject(workspace, needs)).manifest.version, 1);
  const pic = await assets.importFile(image(PNG_GREEN, 'Кадр'));
  const legacy = parseProject(encodeProject(workspace, needs, assets.records));
  assert.equal(legacy.manifest.version, 2);
  assert.ok(!Object.hasOwn(legacy.manifest, 'media'));
  await assets.importSound(clip());
  assets.putAnimation({ name: 'Проба', frames: [{ asset: pic.id, ms: 108 }], loop: false });
  const result = parseProject(encodeProject(workspace, needs, assets.records, assets.media));
  assert.equal(result.manifest.version, 3);
  assert.deepEqual(result.manifest.media, assets.media);
  checkManifest(result, needs, assets.records, assets.media);
  assert.throws(() => checkManifest(result, needs, assets.records, []), /bundleInvalid/);
  assert.throws(() => parseProject(JSON.stringify({ ...result, manifest: { ...result.manifest, version: 2 } })), /bundleVersion/);
  assert.throws(() => parseProject(JSON.stringify({ ...result, manifest: { ...result.manifest, media: [] } })), /bundleInvalid/);
});

test('Web Audio makes sample-accurate buffers, reuses decode and can stop them', async t => {
  const before = globalThis.AudioContext;
  const started = [], decoded = [];
  class AudioContext {
    state = 'running';
    destination = {};
    createBuffer(channels, samples, rate) {
      const data = Array.from({ length: channels }, () => new Float32Array(samples));
      decoded.push({ data, rate });
      return { getChannelData: ch => data[ch] };
    }
    createGain() { return { gain: { value: 0 }, connect() {}, disconnect() {} }; }
    createBufferSource() { return { connect() {}, disconnect() {},
      start() { started.push(this); }, stop() { this.stopped = true; } }; }
  }
  globalThis.AudioContext = AudioContext;
  t.after(() => { if (before) globalThis.AudioContext = before; else delete globalThis.AudioContext; });
  const assets = new ProjectAssets(decoder);
  const wav = await assets.importSound(clip());
  const audio = createMediaAudio({ assets: () => assets });
  assert.equal(audio.unlock(), true);
  let completed = 0;
  assert.equal(audio.play(wav.id, () => completed++), true);
  assert.equal(audio.play(wav.id, () => completed++), true);
  assert.equal(audio.play('wav_0000000000000000'), false);
  assert.equal(decoded.length, 1);
  assert.deepEqual([...decoded[0].data[0].subarray(0, 2)], [-0.25, 0.5]);
  assert.equal(decoded[0].rate, 8000);
  audio.stop();
  assert.ok(started.every(source => source.stopped === true));
  assert.equal(completed, 2);
});

test('Retro SFX synth builds valid PCM16 WAV for every preset and imports into ProjectAssets', async () => {
  const { SFX_PRESETS, synthesizeWav } = await import('../src/project/media-synth.js');
  const assets = new ProjectAssets(decoder);
  for (const [name, spec] of Object.entries(SFX_PRESETS)) {
    const bytes = synthesizeWav(spec);
    const info = inspectWav(bytes);
    assert.equal(info.channels, 1);
    assert.equal(info.rate, 22050);
    assert.ok(info.seconds > 0.1 && info.seconds < 1);
    const entry = await assets.importSound({ name: name + '.wav', size: bytes.length, arrayBuffer: async () => bytes.buffer });
    assert.match(entry.id, /^wav_/);
  }
  assert.equal(assets.media.length, Object.keys(SFX_PRESETS).length);
});

test('Non-destructive vector (.taasvec): stores in ProjectAssets, links PNG & animation, updates in place and round-trips in v3 bundle', async () => {
  const { encodeVector, presetRig, readVector } = await import('../src/vector/model.js');
  const { VECTOR_ID, VECTOR_MIME } = await import('../src/project/media-registry.js');

  const assets = new ProjectAssets(decoder);
  const png = await assets.importFile(image(PNG_GREEN, 'fox'));
  const clip = assets.putAnimation({ name: 'FoxWalk', frames: [{ asset: png.id, ms: 120 }], loop: true });
  const foxJson = encodeVector(presetRig('fox', 'sah'));
  const vec = assets.putVector({ name: 'FoxRig', data: foxJson, asset: png.id, animation: clip.id });
  assert.match(vec.id, VECTOR_ID);
  assert.equal(vec.mime, VECTOR_MIME);
  assert.equal(assets.vectorForAsset(png.id), vec);
  assert.equal(assets.vectorForAnimation(clip.id), vec);

  // Update in place keeps the same vec_ ID and updates live curves/rig.
  const birdJson = encodeVector(presetRig('bird', 'ru'));
  const updated = assets.putVector({ name: 'BirdRig', data: birdJson, asset: png.id, animation: clip.id }, vec);
  assert.equal(updated.id, vec.id);
  assert.equal(readVector(assets.vectorForAsset(png.id).data).parts.length, presetRig('bird', 'ru').parts.length);

  // Validation rejects invalid JSON, broken asset refs, and broken animation refs.
  assert.throws(() => assets.putVector({ name: 'Bad', data: '{not valid vector' }), /assetInvalid/);
  assert.throws(() => assets.putVector({ name: 'BadRef', data: foxJson, asset: 'png_0000000000000000' }), /assetMissing/);
  assert.throws(() => assets.putVector({ name: 'BadAnim', data: foxJson, animation: 'anim_0000000000000000' }), /mediaAnimationInvalid/);

  // Round-trip through .taasbundle v3 keeps editable .taasvec intact.
  const raw = encodeProject({ blocks: { languageVersion: 0, blocks: [] } }, { modules: [] }, assets.records, assets.media);
  const parsed = parseProject(raw);
  assert.equal(parsed.manifest.version, 3);
  const reopened = await ProjectAssets.open(parsed.manifest.assets, decoder);
  reopened.loadMedia(parsed.manifest.media);
  const restoredVec = reopened.vectorForAsset(png.id);
  assert.equal(restoredVec?.id, vec.id);
  assert.equal(reopened.vectorForAnimation(clip.id)?.id, vec.id);
  assert.equal(readVector(restoredVec.data).parts.length, presetRig('bird', 'ru').parts.length);
  assets.dispose();
  reopened.dispose();
});
