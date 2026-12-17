import { asBase64, fromBase64 } from './png.js';
import { inspectWav, MAX_IMPORT_WAV_BYTES, normalizeWavForImport } from './media-wav.js';
import { readVector } from '../vector/model.js';

export const MAX_FRAMES = 64;
export const MIN_FRAME_MS = 30;
export const MAX_FRAME_MS = 5000;
export const MAX_MEDIA = 32;
export const MAX_VECTOR_BYTES = 256 * 1024;
export const WAV_ID = /^wav_[0-9a-f]{16}$/;
export const ANIMATION_ID = /^anim_[0-9a-f]{16}$/;
export const VECTOR_ID = /^vec_[0-9a-f]{16}$/;
export const VECTOR_MIME = 'application/vnd.taas.vector+json';
const PNG_ID = /^png_[0-9a-f]{16}$/;
const NAME = /^[\p{L}\p{M}\p{N} ()_-]{1,32}$/u;
const utf8 = new TextEncoder();
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = key => { throw new Error(key); };
const keys = (value, names) => record(value) && Object.keys(value).length === names.length &&
  names.every(name => Object.hasOwn(value, name));
const allowedKeys = (value, req, opt = []) => record(value) &&
  req.every(name => Object.hasOwn(value, name)) &&
  Object.keys(value).every(name => req.includes(name) || opt.includes(name));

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
    if (!Array.isArray(records) || records.length > 3 * MAX_MEDIA) fail('mediaFull');
    const vectors = [];
    for (const r of records) {
      if (WAV_ID.test(r?.id)) {
        if (!keys(r, ['id', 'name', 'mime', 'data']) || r.mime !== 'audio/wav') fail('mediaWavInvalid');
        let bytes;
        try { bytes = fromBase64(r.data); } catch (error) {
          fail(error.message === 'assetLarge' ? 'mediaWavLarge' : 'mediaWavInvalid');
        }
        this.#install(r, inspectWav(bytes));
      } else if (VECTOR_ID.test(r?.id)) {
        vectors.push(r);
      } else {
        this.#install(this.#animation(r));
      }
    }
    for (const r of vectors) {
      const { clean, bytes } = this.#vector(r);
      this.#install(clean, null, undefined, bytes);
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

  putVector(value, previous) {
    if (!allowedKeys(value, ['name', 'data'], ['asset', 'animation']) || (previous &&
        (!VECTOR_ID.test(previous.id) || this.get(previous.id)?.record !== previous))) fail('assetInvalid');
    const id = previous?.id ?? makeId('vec_');
    const safe = String(value.name ?? '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N} ()_-]/gu, '')
      .replace(/\s+/g, ' ').trim();
    const base = [...safe].slice(0, 24).join('').trim() || 'Vector';
    const others = this.records.filter(other => other !== previous && VECTOR_ID.test(other.id));
    let name = base, n = 1;
    while (others.some(other => other.name.toLowerCase() === name.toLowerCase())) name = base + ' (' + ++n + ')';
    const raw = {
      id, name, mime: VECTOR_MIME, data: value.data,
      ...(value.asset ? { asset: value.asset } : {}),
      ...(value.animation ? { animation: value.animation } : {}),
    };
    const { clean, bytes } = this.#vector(raw);
    return this.#install(clean, null, previous, bytes);
  }

  vectorForAsset(assetId) {
    if (!PNG_ID.test(assetId)) return null;
    const direct = this.records.find(r => VECTOR_ID.test(r.id) && r.asset === assetId);
    if (direct) return direct;
    const clip = this.records.find(r => ANIMATION_ID.test(r.id) && r.frames.some(f => f.asset === assetId));
    return clip ? this.vectorForAnimation(clip.id) : null;
  }

  vectorForAnimation(animId) {
    if (!ANIMATION_ID.test(animId)) return null;
    return this.records.find(r => VECTOR_ID.test(r.id) && r.animation === animId) ?? null;
  }

  #vector(r) {
    if (!allowedKeys(r, ['id', 'name', 'mime', 'data'], ['asset', 'animation']) ||
        !VECTOR_ID.test(r.id) || r.mime !== VECTOR_MIME || typeof r.data !== 'string') fail('assetInvalid');
    const bytes = utf8.encode(r.data).length;
    if (bytes === 0 || bytes > MAX_VECTOR_BYTES) fail('assetLarge');
    try { readVector(r.data); } catch { fail('assetInvalid'); }
    if (r.asset != null) {
      if (typeof r.asset !== 'string' || !PNG_ID.test(r.asset)) fail('assetInvalid');
      if (!this.#picture(r.asset)) fail('assetMissing');
    }
    if (r.animation != null) {
      if (typeof r.animation !== 'string' || !ANIMATION_ID.test(r.animation) || !this.get(r.animation)) fail('mediaAnimationInvalid');
    }
    return { clean: { ...r }, bytes };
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

  #install(r, wav, previous, extraBytes = 0) {
    if (this.#closed || this.get(r.id)?.record !== previous || typeof r.id !== 'string') fail('assetInvalid');
    if (typeof r.name !== 'string' || !NAME.test(r.name) || r.name.trim() !== r.name) fail('mediaNameInvalid');
    const family = wav ? WAV_ID : VECTOR_ID.test(r.id) ? VECTOR_ID : ANIMATION_ID;
    const related = this.records.filter(other => other !== previous && family.test(other.id));
    if (related.some(other => other.name.toLowerCase() === r.name.toLowerCase())) fail('mediaNameTaken');
    if (wav && related.some(other => other.data === r.data)) fail('mediaWavInvalid');
    const prevBytes = previous ? (this.get(previous.id)?.bytes ?? 0) : 0;
    const size = wav?.bytes.length ?? extraBytes;
    const delta = size - prevBytes;
    if (related.length >= MAX_MEDIA || this.#bytes + delta > this.#availableBytes()) fail('mediaFull');
    const immutable = Object.freeze({ ...r });
    this.#entries.set(r.id, { record: immutable, wav, bytes: size });
    this.#bytes += delta;
    this.#revision++;
    return immutable;
  }

  dispose() {
    this.#closed = true;
    this.#entries.clear();
    this.#bytes = 0;
  }
}
