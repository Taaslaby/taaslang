import { asBase64, decodePng, fromBase64, inspectPng, pngCrc } from '../project/png.js';
import { checkSize, MAX_SIDE, rgbaBytes, rgbaWords } from '../project/pixel-grid.js';
import { flatten, MAX_LAYERS, newArt, validLayerName } from './document.js';

const MAX_SOURCE = 3 * 1024 * 1024;
const invalid = () => { throw new Error('pixelFileError'); };

// Separate local source file: no script, URL, project link, id or editor history.
// Version 1 stores planes back to front in portable RGBA order.
export function encodeArt(art) {
  return JSON.stringify({ format: 'taas-pixel', version: 1, width: art.width, height: art.height,
    active: art.active, layers: art.layers.map(({ name, visible, opacity, pixels }) =>
      ({ name, visible, opacity, rgba: asBase64(rgbaBytes(pixels)) })) });
}
export function readArt(text) {
  try {
    if (typeof text !== 'string' || text.length > MAX_SOURCE) invalid();
    const data = JSON.parse(text);
    const { width, height, active } = data;
    checkSize(width, height);
    if (data.format !== 'taas-pixel' || data.version !== 1 || Object.keys(data).length !== 6 ||
        !Array.isArray(data.layers) || !data.layers.length || data.layers.length > MAX_LAYERS ||
        !Number.isInteger(active) || active < 0 || active >= data.layers.length) invalid();
    const layers = data.layers.map(item => {
      const { name, visible, opacity, rgba } = item;
      if (Object.keys(item).length !== 4 || !validLayerName(name) || typeof visible !== 'boolean' ||
          !Number.isInteger(opacity) || opacity < 0 || opacity > 255 ||
          typeof rgba !== 'string' || rgba.length !== Math.ceil(width * height * 4 / 3) * 4) invalid();
      const bytes = fromBase64(rgba);
      if (bytes.length !== width * height * 4) invalid();
      return { name, visible, opacity, pixels: rgbaWords(bytes) };
    });
    return { width, height, active, layers };
  } catch { invalid(); }
}

function chunk(tag, bytes) {
  const block = new Uint8Array(bytes.length + 12);
  const view = new DataView(block.buffer);
  view.setUint32(0, bytes.length);
  block.set(new TextEncoder().encode(tag), 4);
  block.set(bytes, 8);
  view.setUint32(block.length - 4, pngCrc(block, 4, block.length - 4));
  return block;
}
export async function exportPng(art) {
  // Avoid canvas.toBlob: the canvas goes through premultiplied RGBA and
  // would alter low-alpha colours after an export/import cycle.
  const { width, height } = art;
  checkSize(width, height);
  const header = new Uint8Array(13), view = new DataView(header.buffer);
  view.setUint32(0, width); view.setUint32(4, height);
  header[8] = 8; header[9] = 6;
  const rgba = rgbaBytes(flatten(art));
  const stride = width * 4, rows = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    rows.set(rgba.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  }
  const stream = new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'));
  const packed = new Uint8Array(await new Response(stream).arrayBuffer());
  return new Blob([Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10), chunk('IHDR', header),
    chunk('IDAT', packed), chunk('IEND', new Uint8Array())], { type: 'image/png' });
}

function paeth(a, b, c) {
  const p = a + b - c, x = Math.abs(p - a), y = Math.abs(p - b), z = Math.abs(p - c);
  return x <= y && x <= z ? a : y <= z ? b : c;
}

// Only the already validated 8-bit, straight-alpha, non-interlaced PNG
// fast path needs this. Respect the IHDR bound during inflate, not after.
async function straightRgba(bytes, width, height) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const parts = [];
  for (let i = 8; i < bytes.length;) {
    const length = view.getUint32(i);
    if (view.getUint32(i + 4) === 0x49444154) parts.push(bytes.subarray(i + 8, i + 8 + length));
    i += 12 + length;
  }
  const raw = new Uint8Array((4 * width + 1) * height);
  const reader = new Blob(parts).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  let length = 0;
  try {
    for (;;) {
      const step = await reader.read();
      if (step.done) break;
      if (length + step.value.length > raw.length) throw new Error('assetInvalid');
      raw.set(step.value, length);
      length += step.value.length;
    }
  } finally { await reader.cancel().catch(() => {}); }
  if (length !== raw.length) throw new Error('assetInvalid');
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0, i = 0, j = 0; y < height; y++) {
    const filter = raw[i++];
    if (filter > 4) throw new Error('assetInvalid');
    for (let x = 0; x < width * 4; x++, j++) {
      const a = x >= 4 ? rgba[j - 4] : 0;
      const b = y ? rgba[j - width * 4] : 0;
      const c = y && x >= 4 ? rgba[j - width * 4 - 4] : 0;
      const delta = [0, a, b, (a + b) >>> 1, paeth(a, b, c)][filter];
      rgba[j] = raw[i++] + delta;
    }
  }
  return rgbaWords(rgba);
}

export async function importPng(bytes, layerName, decode = decodePng) {
  const { width, height } = inspectPng(bytes);
  if (width > MAX_SIDE || height > MAX_SIDE) throw new Error('pixelSizeError');
  const image = await decode(bytes);
  try {
    if (image.width !== width || image.height !== height) throw new Error('assetInvalid');
    if (bytes[24] === 8 && bytes[25] === 6 && bytes[28] === 0) {
      return newArt(width, height, await straightRgba(bytes, width, height), layerName);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0);
    return newArt(width, height, rgbaWords(ctx.getImageData(0, 0, width, height).data), layerName);
  } catch { throw new Error('assetInvalid'); }
  finally { image.close(); }
}

export async function openArt(file, layerName) {
  if (file.size > MAX_SOURCE) invalid();
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 137) return importPng(bytes, layerName);
  try { return readArt(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { invalid(); }
}
