import { blankPixels, checkSize, PIXELS, resizePixels } from '../project/pixel-grid.js';

export const MAX_LAYERS = 8;
export const MAX_STEPS = 64;
const HISTORY_BYTES = 24 * 1024 * 1024;
const layer = (pixels, name) => ({ pixels, name, visible: true, opacity: 255 });
export function newArt(width = PIXELS, height = width, pixels, name = '1') {
  checkSize(width, height);
  if (pixels && (!(pixels instanceof Uint32Array) || pixels.length !== width * height)) {
    throw new Error('pixelFileError');
  }
  return { width, height, active: 0, layers: [layer(pixels ?? blankPixels(width, height), name)] };
}

// Straight-alpha source-over. The document and exported RGBA do not pass
// through the browser's premultiplied preview backing store.
export function flatten({ width, height, layers, active }, scratch) {
  const result = blankPixels(width, height);
  layers.forEach(({ visible, opacity, pixels }, index) => {
    if (!visible || !opacity) return;
    const source = index === active && scratch ? scratch : pixels;
    for (let i = 0; i < result.length; i++) {
      const c = source[i], a = Math.round((c & 255) * opacity / 255);
      if (!a) continue;
      const below = result[i], b = below & 255;
      if (a === 255 || !b) {
        result[i] = (c & 0xffffff00) | a;
        continue;
      }
      const top = a * 255, bottom = b * (255 - a), weight = top + bottom;
      const blend = n => Math.round((((c >>> n) & 255) * top + ((below >>> n) & 255) * bottom) / weight);
      result[i] = (blend(24) << 24) | (blend(16) << 16) | (blend(8) << 8) | Math.round(weight / 255);
    }
  });
  return result;
}

const equal = (a, b) => a.length === b.length && a.every((value, i) => value === b[i]);

// Copy on write: a stroke changes one plane. A document state only shares
// immutable pixel buffers with earlier states, never the temporary brush.
export class PixelDocument {
  #past = [];
  #future = [];
  #state;
  #original;
  constructor(state = newArt()) { this.#original = this.#state = state; }
  get art() { return this.#state; }
  get current() { return this.art.layers[this.art.active]; }
  get dirty() { return this.#original.layers !== this.art.layers; }
  get canUndo() { return this.#past.length > 0; }
  get canRedo() { return this.#future.length > 0; }
  undo() {
    if (!this.canUndo) return false;
    this.#future.push(this.art);
    this.#state = this.#past.pop();
    return true;
  }
  redo() {
    if (!this.canRedo) return false;
    this.#past.push(this.art);
    this.#state = this.#future.pop();
    return true;
  }
  replace(next) {
    this.#past.push(this.art);
    this.#future.length = 0;
    this.#state = next;
    // Count each shared RGBA buffer only once. Never retain a partial step.
    const seen = new Set();
    let bytes = 0;
    for (let i = this.#past.length - 1; i >= 0; i--) {
      for (const { pixels } of this.#past[i].layers) if (!seen.has(pixels)) {
        seen.add(pixels);
        bytes += pixels.byteLength;
      }
      if (bytes > HISTORY_BYTES || this.#past.length - i > MAX_STEPS) {
        this.#past.splice(0, i + 1);
        break;
      }
    }
    return true;
  }
  select(index) {
    if (!Number.isInteger(index) || !this.art.layers[index]) return false;
    this.#state = { ...this.art, active: index };
    return true;
  }
  #patch(changes) {
    const layers = this.art.layers.slice();
    layers[this.art.active] = { ...this.current, ...changes };
    return this.replace({ ...this.art, layers });
  }
  commit(pixels) {
    if (!this.current.visible || !(pixels instanceof Uint32Array) ||
        pixels.length !== this.current.pixels.length || equal(pixels, this.current.pixels)) return false;
    return this.#patch({ pixels: pixels.slice() });
  }
  resize(width, height, scale = false) {
    checkSize(width, height);
    const art = this.art;
    if (width === art.width && height === art.height) return false;
    const layers = art.layers.map(item => ({ ...item,
      pixels: resizePixels(item.pixels, art.width, art.height, width, height, scale) }));
    return this.replace({ ...art, layers, width, height });
  }
  add(name, duplicate = false) {
    if (this.art.layers.length === MAX_LAYERS) return false;
    const { width, height } = this.art;
    const layers = this.art.layers.slice(), active = this.art.active + 1;
    const next = duplicate ? { ...this.current, name } : layer(blankPixels(width, height), name);
    layers.splice(active, 0, next);
    return this.replace({ ...this.art, layers, active });
  }
  remove() {
    const { active, layers } = this.art;
    if (layers.length === 1) return false;
    return this.replace({ ...this.art, active: Math.min(active, layers.length - 2),
      layers: layers.filter((_, i) => i !== active) });
  }
  reorder(delta) {
    const layers = this.art.layers.slice(), from = this.art.active, to = from + delta;
    if (Math.abs(delta) !== 1 || !layers[to]) return false;
    [layers[from], layers[to]] = [layers[to], layers[from]];
    return this.replace({ ...this.art, layers, active: to });
  }
  toggle() { return this.#patch({ visible: !this.current.visible }); }
  opacity(value) {
    if (!Number.isInteger(value) || value < 0 || value > 255 || value === this.current.opacity) return false;
    return this.#patch({ opacity: value });
  }
  rename(name) {
    if (!validLayerName(name) || name === this.current.name) return false;
    return this.#patch({ name });
  }
}
export const validLayerName = name => typeof name === 'string' && name.trim() === name &&
  name.length > 0 && name.length <= 48 && !/[\x00-\x1f\x7f]/.test(name);
