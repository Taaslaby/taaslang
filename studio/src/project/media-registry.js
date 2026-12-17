import { asBase64, fromBase64 } from './png.js';
import { inspectWav, MAX_IMPORT_WAV_BYTES, normalizeWavForImport } from './media-wav.js';

export const MAX_FRAMES = 64;
export const MIN_FRAME_MS = 30;
export const MAX_FRAME_MS = 5000;
export const MAX_MEDIA = 32;
export const WAV_ID = /^wav_[0-9a-f]{16}$/;
export const ANIMATION_ID = /^anim_[0-9a-f]{16}$/;
const PNG_ID = /^png_[0-9a-f]{16}$/;
const NAME = /^[\p{L}\p{M}\p{N} ()_-]{1,32}$/u;
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = key => { throw new Error(key); };
const keys = (value, names) => record(value) && Object.keys(value).length === names.length &&
  names.every(name => Object.hasOwn(value, name));

function makeId(prefix) {
  return prefix + Array.from(crypto.getRandomValues(new Uint8Array(8)), n => n.toString(16).padStart(2, '0')).join('');
}

function soundName(name, records) {
  const safe = name.replace(/\.wav$/i, '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N} ()_-]/gu, '')
    .replace(/\s+/g, ' ').trim();
  const base = [...safe].slice(0, 24).join('').trim() || 'WAV';
  let result = base, n = 1;
  while (records.some(r => r.name === result)) result = base + ' (' + ++n + ')';
  return result;
}

export class ProjectMedia {
  #entries = new Map();
  #closed = false;
  #bytes = 0;
  #revision = 0;
  #picture;
  #availableBytes;
  constructor(picture, availableBytes) {
    this.#picture = picture;
    this.#availableBytes = availableBytes;
  }
  get revision() { return this.#revision; }
  get bytes() { return this.#bytes; }
  get records() { return [...this.#entries.values()].map(item => item.record); }
  get(id) { return this.#entries.get(id); }

  load(records) {
    if (!Array.isArray(records) || records.length > 2 * MAX_MEDIA) fail('mediaFull');
    for (const r of records) {
      if (WAV_ID.test(r?.id)) {
        if (!keys(r, ['id', 'name', 'mime', 'data']) || r.mime !== 'audio/wav') fail('mediaWavInvalid');
        let bytes;
        try { bytes = fromBase64(r.data); } catch (error) {
          fail(error.message === 'assetLarge' ? 'mediaWavLarge' : 'mediaWavInvalid');
        }
        this.#install(r, inspectWav(bytes));
      } else {
        this.#install(this.#animation(r));
      }
    }
  }

  async importSound(file, signal) {
    if (file.size > MAX_IMPORT_WAV_BYTES) fail('mediaWavLarge');
    const raw = new Uint8Array(await file.arrayBuffer());
    if (raw.length !== file.size || this.#closed || signal?.aborted) fail('mediaWavInvalid');
    const { bytes, wav } = normalizeWavForImport(raw);
    const data = asBase64(bytes);
    const sounds = this.records.filter(r => WAV_ID.test(r.id));
    const duplicate = sounds.find(r => r.data === data);
    if (duplicate) return duplicate;
    return this.#install({ id: makeId('wav_'), name: soundName(file.name, sounds), mime: 'audio/wav', data }, wav);
  }

  putAnimation(value, previous) {
    if (!keys(value, ['name', 'frames', 'loop']) || (previous &&
        (!ANIMATION_ID.test(previous.id) || this.get(previous.id)?.record !== previous))) fail('mediaAnimationInvalid');
    const id = previous?.id ?? makeId('anim_');
    return this.#install(this.#animation({ id, ...value }), null, previous);
  }

  #animation(r) {
    if (!keys(r, ['id', 'name', 'frames', 'loop']) || !ANIMATION_ID.test(r.id) ||
        typeof r.loop !== 'boolean' || !Array.isArray(r.frames) ||
        r.frames.length < 1 || r.frames.length > MAX_FRAMES) fail('mediaAnimationInvalid');
    const frames = r.frames.map(frame => {
      if (!keys(frame, ['asset', 'ms']) || typeof frame.asset !== 'string' || !PNG_ID.test(frame.asset) ||
          !Number.isInteger(frame.ms) || frame.ms < MIN_FRAME_MS || frame.ms > MAX_FRAME_MS) {
        fail('mediaAnimationInvalid');
      }
      if (!this.#picture(frame.asset)) fail('assetMissing');
      return Object.freeze({ ...frame });
    });
    return { ...r, frames: Object.freeze(frames) };
  }

  #install(r, wav, previous) {
    if (this.#closed || this.get(r.id)?.record !== previous || typeof r.id !== 'string') fail('assetInvalid');
    if (typeof r.name !== 'string' || !NAME.test(r.name) || r.name.trim() !== r.name) fail('mediaNameInvalid');
    const family = wav ? WAV_ID : ANIMATION_ID;
    const related = this.records.filter(other => other !== previous && family.test(other.id));
    if (related.some(other => other.name.toLowerCase() === r.name.toLowerCase())) fail('mediaNameTaken');
    if (wav && related.some(other => other.data === r.data)) fail('mediaWavInvalid');
    const size = wav?.bytes.length ?? 0;
    if (related.length >= MAX_MEDIA || this.#bytes + size > this.#availableBytes()) fail('mediaFull');
    const immutable = Object.freeze({ ...r });
    this.#entries.set(r.id, { record: immutable, wav });
    this.#bytes += size;
    this.#revision++;
    return immutable;
  }

  dispose() {
    this.#closed = true;
    this.#entries.clear();
    this.#bytes = 0;
  }
}
