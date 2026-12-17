import { MAX_IMAGE_BYTES, asBase64, decodePng, fromBase64, inspectPng } from './png.js';
import { ProjectMedia } from './media-registry.js';

const MAX_ASSETS = 128;
const MAX_BYTES = 8 * 1024 * 1024;
const MAX_PIXELS = 16 * 1024 * 1024;
const invalid = () => { throw new Error('assetInvalid'); };
const full = () => { throw new Error('assetFull'); };

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return 'png_' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

function displayName(file, existing) {
  // Retain a short project label only. No path, URL or extension.
  const safe = file.replace(/\.png$/i, '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N} ()_-]/gu, '')
    .replace(/\s+/g, ' ').trim();
  const base = Array.from(safe).slice(0, 24).join('').trim() || 'PNG';
  let name = base, n = 1;
  while (existing.some(entry => entry.name === name)) name = base + ' (' + ++n + ')';
  return name;
}

// An active project (not a run or a Worker) owns its images. A candidate
// being opened has a different registry, including during scratch Blockly load.
export class ProjectAssets {
  #entries = new Map();
  #version = 0;
  get revision() { return this.#version + this.#media.revision; }
  #bytes = 0;
  #pixels = 0;
  #closed = false;
  #decode;
  #media = new ProjectMedia(id => this.get(id), () => MAX_BYTES - this.#bytes);

  constructor(decode = decodePng) { this.#decode = decode; }
  get media() { return this.#media.records; }
  findMedia(id) { return this.#media.get(id); }
  loadMedia(records) { this.#media.load(records); }
  importSound(file, signal) { return this.#media.importSound(file, signal); }
  putAnimation(value, previous) { return this.#media.putAnimation(value, previous); }
  putVector(value, previous) { return this.#media.putVector(value, previous); }
  vectorForAsset(id) { return this.#media.vectorForAsset(id); }
  vectorForAnimation(id) { return this.#media.vectorForAnimation(id); }
  get size() { return this.#entries.size; }
  get records() { return [...this.#entries.values()].map(item => item.record); }
  get(id) { return this.#entries.get(id); }

  static async open(records, decode) {
    if (!Array.isArray(records) || !records.length) invalid();
    if (records.length > MAX_ASSETS) full();
    const project = new ProjectAssets(decode);
    try {
      for (const record of records) {
        if (!record || typeof record !== 'object' || Object.keys(record).length !== 4 ||
            typeof record.id !== 'string' || !/^png_[0-9a-f]{16}$/.test(record.id) ||
            typeof record.name !== 'string' || !/^[\p{L}\p{M}\p{N} ()_-]{1,32}$/u.test(record.name) ||
            record.name.trim() !== record.name || record.mime !== 'image/png' ||
            project.get(record.id) || project.records.some(r => r.name === record.name || r.data === record.data)) {
          invalid();
        }
        await project.#add(record, fromBase64(record.data));
      }
      return project;
    } catch (error) {
      project.dispose();
      throw error;
    }
  }

  async importFile(file, signal, accept) {
    if (file.size > MAX_IMAGE_BYTES) throw new Error('assetLarge');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== file.size || this.#closed || signal?.aborted) invalid();
    const data = asBase64(bytes);
    const duplicate = this.records.find(r => r.data === data);
    if (duplicate) { accept?.(duplicate); return duplicate; }
    const record = { id: newId(), name: displayName(file.name, this.records), mime: 'image/png', data };
    return this.#add(record, bytes, signal, accept);
  }

  // Pixel edits replace the image, never its portable identity. Reject a
  // stale edit or colliding image before changing any consumer or total.
  async replaceFile(source, file, signal) {
    if (file.size > MAX_IMAGE_BYTES) throw new Error('assetLarge');
    const before = this.get(source.id);
    if (!before || before.record !== source || this.#closed || signal?.aborted) invalid();
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== file.size) invalid();
    return this.#add({ ...source, data: asBase64(bytes) }, bytes, signal, undefined, before);
  }

  async #add(record, bytes, signal, accept, before) {
    const { width, height } = inspectPng(bytes);
    const delta = bytes.length - (before?.bytes ?? 0);
    const pixels = width * height - (before ? before.image.width * before.image.height : 0);
    const check = () => {
      if (this.#closed || signal?.aborted || this.get(record.id) !== before) invalid();
      if (this.records.some(r => r.data === record.data)) throw new Error('pixelDuplicateImage');
      if ((!before && this.size >= MAX_ASSETS) || this.#bytes + delta + this.#media.bytes > MAX_BYTES ||
          this.#pixels + pixels > MAX_PIXELS) full();
    };
    check();
    const image = await this.#decode(bytes);
    try {
      check();
      if (image.width !== width || image.height !== height) invalid();
      this.#entries.set(record.id, { record: Object.freeze(record), image, bytes: bytes.length, version: this.#version + 1 });
      // Make the decoded record available to a synchronous scene edit. If
      // placement rejects (full scene, stale project), publish neither part.
      try { accept?.(record); }
      catch (error) { this.#entries.delete(record.id); throw error; }
      this.#pixels += pixels;
      this.#bytes += delta;
      this.#version++;
      before?.image.close();
      return record;
    } catch (error) {
      image.close();
      throw error;
    }
  }

  dispose() {
    this.#closed = true;
    for (const { image } of this.#entries.values()) image.close();
    this.#entries.clear();
    this.#media.dispose();
  }
}
