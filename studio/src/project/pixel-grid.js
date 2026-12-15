// Pixel words are 0xRRGGBBAA, independent of CPU byte order. The default 32
// keeps the original blank sprite and its keyboard origin (15, 15).
export const PIXELS = 32;
export const MAX_SIDE = 256;
export function checkSize(width, height) {
  if (![width, height].every(n => Number.isInteger(n) && n > 0 && n <= MAX_SIDE)) throw new Error('pixelSizeError');
}
export function blankPixels(width = PIXELS, height = width) {
  checkSize(width, height);
  return new Uint32Array(width * height);
}
export function inside(p, w, h) {
  return Number.isInteger(p.x) && Number.isInteger(p.y) && p.x >= 0 && p.x < w && p.y >= 0 && p.y < h;
}
export function box(a, b) {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x) + 1, h: Math.abs(b.y - a.y) + 1 };
}
export const full = ({ width, height }) => ({ x: 0, y: 0, w: width, h: height });
const contains = (area, x, y) => !area ||
  (x >= area.x && x < area.x + area.w && y >= area.y && y < area.y + area.h);

// Iterative 4-connected flood. The typed queue has at most one entry per pixel.
export function fillPixels(pixels, x, y, colour, w = PIXELS, area) {
  const h = pixels.length / w;
  if (!inside({ x, y }, w, h) || !contains(area, x, y)) return;
  const before = pixels[y * w + x];
  if (before === colour) return;
  const queue = new Uint32Array(pixels.length);
  let length = 0;
  function visit(x, y) {
    if (x < 0 || x >= w || y < 0 || y >= h || !contains(area, x, y)) return;
    const i = y * w + x;
    if (pixels[i] !== before) return;
    pixels[i] = colour;
    queue[length++] = i;
  }
  visit(x, y);
  for (let i = 0; i < length; i++) {
    const x = queue[i] % w, y = Math.floor(queue[i] / w);
    visit(x - 1, y); visit(x + 1, y); visit(x, y - 1); visit(x, y + 1);
  }
}

export function linePixels(pixels, a, b, colour, w = PIXELS, area) {
  if (![a, b].every(p => inside(p, w, pixels.length / w))) return;
  let { x, y } = a;
  const dx = Math.abs(b.x - x), sx = x < b.x ? 1 : -1;
  const dy = -Math.abs(b.y - y), sy = y < b.y ? 1 : -1;
  let error = dx + dy;
  for (;;) {
    if (contains(area, x, y)) pixels[y * w + x] = colour;
    if (x === b.x && y === b.y) return;
    const e = error * 2;
    if (e >= dy) { error += dy; x += sx; }
    if (e <= dx) { error += dx; y += sy; }
  }
}

export function rectPixels(pixels, a, b, colour, width, area, filled) {
  if (![a, b].every(p => inside(p, width, pixels.length / width))) return;
  const r = box(a, b);
  for (let y = r.y; y < r.y + r.h; y++) {
    for (let x = r.x; x < r.x + r.w; x++) {
      if ((filled || x === r.x || y === r.y || x === r.x + r.w - 1 || y === r.y + r.h - 1) &&
          contains(area, x, y)) pixels[y * width + x] = colour;
    }
  }
}

// Read from an immutable source: overlapping moves cannot eat the next row.
export function transformPixels(source, width, region, { dx = 0, dy = 0, flipX, flipY, clear } = {}) {
  const height = source.length / width;
  const { x, y, w, h } = region;
  if (![x, y, w, h, dx, dy].every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1 ||
      x + w > width || y + h > height) throw new Error('pixelSelectionError');
  const to = { ...region, x: Math.max(0, Math.min(width - w, x + dx)),
    y: Math.max(0, Math.min(height - h, y + dy)) };
  const pixels = source.slice();
  for (let j = 0; j < h; j++) pixels.fill(0, (y + j) * width + x, (y + j) * width + x + w);
  if (!clear) {
    for (let j = 0; j < h; j++) {
      for (let i = 0; i < w; i++) {
        const col = x + (flipX ? w - 1 - i : i), row = y + (flipY ? h - 1 - j : j);
        pixels[(to.y + j) * width + to.x + i] = source[row * width + col];
      }
    }
  }
  return { pixels, area: to };
}

export function resizePixels(source, w, h, width, height, scale) {
  const next = blankPixels(width, height);
  for (let y = 0; y < height; y++) {
    const j = scale ? Math.min(h - 1, Math.floor((y + 0.5) * h / height)) : y;
    for (let x = 0; x < width; x++) {
      const i = scale ? Math.min(w - 1, Math.floor((x + 0.5) * w / width)) : x;
      if (j < h && i < w) next[y * width + x] = source[j * w + i];
    }
  }
  return next;
}

export function rgbaBytes(pixels) {
  const bytes = new Uint8Array(pixels.length * 4);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < pixels.length; i++) view.setUint32(i * 4, pixels[i]);
  return bytes;
}
export function rgbaWords(bytes) {
  if (bytes.length % 4) throw new Error('assetInvalid');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return Uint32Array.from({ length: bytes.length / 4 }, (_, i) => view.getUint32(i * 4));
}
export function paintPixels(ctx, pixels, width = PIXELS) {
  const image = ctx.createImageData(width, pixels.length / width);
  image.data.set(rgbaBytes(pixels));
  ctx.putImageData(image, 0, 0);
}
