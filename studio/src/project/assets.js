import { MAX_IMAGE_BYTES, asBase64, decodePng, fromBase64, inspectPng } from './png.js';

const MAX_ASSETS = 32;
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
  #bytes = 0;
  #pixels = 0;
  #closed = false;
  #decode;

  constructor(decode = decodePng) { this.#decode = decode; }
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

  async importFile(file, signal) {
    if (file.size > MAX_IMAGE_BYTES) throw new Error('assetLarge');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes.length !== file.size || this.#closed || signal?.aborted) invalid();
    const data = asBase64(bytes);
    const duplicate = this.records.find(r => r.data === data);
    if (duplicate) return duplicate;
    const record = { id: newId(), name: displayName(file.name, this.records), mime: 'image/png', data };
    return this.#add(record, bytes, signal);
  }

  async #add(record, bytes, signal) {
    const { width, height } = inspectPng(bytes);
    const check = () => {
      if (this.#closed || signal?.aborted || this.get(record.id)) invalid();
      if (this.size >= MAX_ASSETS || this.#bytes + bytes.length > MAX_BYTES ||
          this.#pixels + width * height > MAX_PIXELS) full();
    };
    check();
    const image = await this.#decode(bytes);
    try {
      check();
      if (image.width !== width || image.height !== height) invalid();
      this.#entries.set(record.id, { record: Object.freeze(record), image });
      this.#pixels += width * height;
      this.#bytes += bytes.length;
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
  }
}
