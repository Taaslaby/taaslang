// PNG is the first local asset codec. Check the container and bounds before
// asking the browser to allocate any pixels. Never use a filename as a URL.
export const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_SIDE = 2048;
const MAX_PIXELS = 2 * 1024 * 1024;
const signature = [137, 80, 78, 71, 13, 10, 26, 10];
const depths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
const bad = () => { throw new Error('assetInvalid'); };

const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});

export function pngCrc(bytes, start, end) {
  let crc = 0xffffffff;
  for (let j = start; j < end; j++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[j]) & 255];
  return (crc ^ 0xffffffff) >>> 0;
}

export function inspectPng(bytes) {
  if (bytes.length > MAX_IMAGE_BYTES) throw new Error('assetLarge');
  if (signature.some((b, i) => bytes[i] !== b)) bad();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width, height, colour, depth, palette = false, started = false, ended = false;
  let pieces = 0;
  for (let i = 8; i + 12 <= bytes.length;) {
    const length = view.getUint32(i);
    const start = i + 8, end = start + length;
    if (end + 4 > bytes.length || ++pieces > 4096) bad();
    const type = String.fromCharCode(...bytes.subarray(i + 4, start));
    if (!/^[A-Za-z]{2}[A-Z][A-Za-z]$/.test(type)) bad();
    if (pngCrc(bytes, i + 4, end) !== view.getUint32(end)) bad();

    if (type === 'IHDR') {
      if (i !== 8 || length !== 13) bad();
      width = view.getUint32(start);
      height = view.getUint32(start + 4);
      if (!width || !height) bad();
      if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) throw new Error('assetLarge');
      depth = bytes[start + 8];
      colour = bytes[start + 9];
      if (!depths[colour]?.includes(depth) || bytes[start + 10] || bytes[start + 11] ||
          bytes[start + 12] > 1) bad();
    } else if (!width) {
      bad();
    } else if (type === 'PLTE') {
      if (palette || started || !length || length % 3 || length > 768 || colour === 0 || colour === 4 ||
          (colour === 3 && length > 3 * 2 ** depth)) bad();
      palette = true;
    } else if (type === 'IDAT') {
      if (ended || (colour === 3 && !palette)) bad();
      started = true;
    } else if (type === 'IEND') {
      if (length || !started || end + 4 !== bytes.length) bad();
      return { width, height };
    } else {
      // Only a single static PNG. Reject APNG, unknown critical chunks,
      // non-contiguous IDAT sequences and bytes after IEND.
      if (['acTL', 'fcTL', 'fdAT'].includes(type) || /^[A-Z]/.test(type)) bad();
      if (started) ended = true;
    }
    i = end + 4;
  }
  bad();
}

export async function decodePng(bytes) {
  try {
    return await createImageBitmap(new Blob([bytes], { type: 'image/png' }), { imageOrientation: 'none' });
  } catch {
    bad();
  }
}

export function asBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x4000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x4000));
  }
  return btoa(binary);
}

export function fromBase64(text) {
  if (typeof text !== 'string' || !text.length) bad();
  if (text.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) throw new Error('assetLarge');
  let binary;
  try { binary = atob(text); } catch { bad(); }
  if (btoa(binary) !== text) bad();
  return Uint8Array.from(binary, c => c.charCodeAt(0));
}
