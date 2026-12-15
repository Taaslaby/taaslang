import { foxImage } from './fox.js';

// Game art lives in world coordinates. A costume fits a fixed 40 px box and
// has no influence on the touch box (set with о.рамка). Thumbnails share it.
export const SPRITE_ART = 40;
export const spriteSize = () => SPRITE_ART;

function drawCoin(ctx, x, y) {
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 11, 0, Math.PI * 2);
  ctx.fillStyle = '#ffc943';
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = '#875128';
  ctx.stroke();
  ctx.fillStyle = '#ab691b';
  ctx.fillRect(x - 1, y - 5, 3, 10);
  ctx.fillStyle = '#fffaaf';
  ctx.fillRect(x - 6, y - 5, 3, 6);
  ctx.fillRect(x - 3, y - 7, 5, 2);
  ctx.restore();
}

// Platforms and other rectangle objects: grass on top, shade below.
export function paintRect(ctx, o) {
  const x = o.x - o.w / 2, y = o.y - o.h / 2;
  ctx.fillStyle = '#3f6e68';
  ctx.fillRect(x, y, o.w, o.h);
  ctx.fillStyle = '#295853';
  ctx.fillRect(x, y + o.h - Math.min(4, o.h), o.w, Math.min(4, o.h));
  ctx.fillStyle = '#a4ce69';
  ctx.fillRect(x, y, o.w, Math.min(3, o.h));
  for (let gx = x + 6; gx < x + o.w - 4; gx += 16) ctx.fillRect(gx, y - 2, 3, 2);
}

function drawTree(ctx, x, y) {
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.fillStyle = '#533940';
  ctx.fillRect(-3, 5, 6, 14);
  ctx.fillStyle = '#bd8258';
  ctx.fillRect(-1, 10, 3, 8);
  for (let i = 3; i >= 0; i--) {
    const width = 6 + 3 * i, top = -19 + i * 6;
    ctx.fillStyle = '#164345';
    ctx.fillRect(-width, top + 8, 2 * width, 5);
    ctx.fillRect(-width + 4, top + 3, 2 * width - 8, 6);
    ctx.fillStyle = i % 2 ? '#237359' : '#2c886a';
    ctx.fillRect(-width + 2, top + 8, 2 * width - 4, 3);
    ctx.fillStyle = '#95d66f';
    ctx.fillRect(-width + 4, top + 5, width - 2, 4);
  }
  ctx.fillStyle = '#164345';
  ctx.fillRect(-2, -19, 4, 7);
  ctx.restore();
}

export const isSizedPlatform = item =>
  !!(item?.solid && item.w && item.h && (item.w !== 32 || item.h !== 32));

function box(item, image) {
  if (isSizedPlatform(item)) {
    const scale = Math.min(item.w / image.width, item.h / image.height);
    return { left: item.x - item.w / 2, top: item.y - item.h / 2, width: item.w, height: item.h, scale };
  }
  const size = SPRITE_ART;
  const scale = size / Math.max(image.width, image.height);
  const width = image.width * scale, height = image.height * scale;
  return { left: item.x - width / 2, top: item.y - height / 2, width, height, scale };
}

export function paintSprite(ctx, item, image) {
  const costume = item.costume ?? item.asset;
  image ??= foxImage(costume);
  ctx.save();
  // Rotate, scale and mirror around the object's own centre; world
  // coordinates and the axis-aligned touch box are unchanged.
  if (item.angle || (item.scale && item.scale !== 1)) {
    ctx.translate(item.x, item.y);
    ctx.rotate((item.angle ?? 0) * Math.PI / 180);
    ctx.scale(item.scale ?? 1, item.scale ?? 1);
    ctx.translate(-item.x, -item.y);
  }
  if (item.flip) {
    ctx.translate(2 * item.x, 0);
    ctx.scale(-1, 1);
  }
  if (!image) {
    if (isSizedPlatform(item)) paintRect(ctx, item);
    else if (costume === 'coin') drawCoin(ctx, item.x, item.y);
    else drawTree(ctx, item.x, item.y);
  } else {
    const { left, top, width, height, scale } = box(item, image);
    ctx.imageSmoothingEnabled = scale < 1;
    ctx.drawImage(image, left, top, width, height);
  }
  ctx.restore();
}

// A small pick mask per decoded image, allocated on first pointer hit only.
// An empty part of a transparent costume must not steal a click underneath.
const masks = new WeakMap();
function opaque(image, u, v) {
  let mask = masks.get(image);
  if (!mask) {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.drawImage(image, 0, 0, 64, 64);
    mask = ctx.getImageData(0, 0, 64, 64).data;
    masks.set(image, mask);
  }
  return mask[(Math.floor(v * 64) * 64 + Math.floor(u * 64)) * 4 + 3] > 8;
}

function hit(item, point, picture) {
  if (item.shape === 'rect') {
    return Math.abs(point.x - item.x) <= item.w / 2 && Math.abs(point.y - item.y) <= item.h / 2;
  }
  // Inverse of paintSprite. Picking follows the picture (including parent
  // transforms); physics and contacts still use the unrotated body in Rust.
  const radians = (item.angle ?? 0) * Math.PI / 180;
  const cos = Math.cos(radians), sin = Math.sin(radians), scale = item.scale ?? 1;
  const dx = point.x - item.x, dy = point.y - item.y;
  const x = (dx * cos + dy * sin) / scale, y = (-dx * sin + dy * cos) / scale;
  if (isSizedPlatform(item)) {
    return Math.abs(x) <= item.w / 2 && Math.abs(y) <= item.h / 2;
  }
  const half = SPRITE_ART / 2;
  if (Math.abs(x) > half || Math.abs(y) > half) return false;
  const costume = item.costume ?? item.asset;
  const image = picture(costume)?.image ?? foxImage(costume);
  if (!image) return true;
  const { left, top, width, height } = box(item, image);
  const across = (item.x + x - left) / width, v = (item.y + y - top) / height;
  const u = item.flip ? 1 - across : across;
  return u >= 0 && u < 1 && v >= 0 && v < 1 && opaque(image, u, v);
}

// Editor picking: the topmost (highest-numbered) declared item under the point.
export function hitSprite(items, point, picture) {
  if (!point?.inside) return;
  for (let i = items.length - 1; i >= 0; i--) {
    if (hit(items[i], point, picture)) return items[i];
  }
}

// Match the actual draw order. A visible non-interactive object blocks clicks
// through it; a blinking object keeps ownership for its short duration.
export function clickTarget(frame, point, picture) {
  if (!point?.inside) return;
  for (let i = frame.objects.length - 1; i >= 0; i--) {
    const o = frame.objects[i];
    if (!o.visible || !hit(o, point, picture)) continue;
    return o.click && !o.blink ? o.id : undefined;
  }
}

export function dragPoint(source, from, to, world) {
  const axis = (n, extent) => Math.round(Math.max(12, Math.min(extent - 12, n)));
  return {
    x: axis(source.x + to.x - from.x, world.width),
    y: axis(source.y + to.y - from.y, world.height),
  };
}

// Matches the scene tree limit (scene.js MAX_NODES); the runtime allows more.
export const MAX_ITEMS = 256;

export function nextSprite(plan) {
  const { camera } = plan.level;
  let id = 1;
  while (plan.reserved?.includes(id) || plan.items.some(o => o.id === id)) id++;
  if (id > MAX_ITEMS) return null;
  const center = { x: camera.x + camera.width / 2, y: camera.y + camera.height / 2 };
  const cell = Math.min(54, Math.floor(Math.min(camera.width, camera.height) / 4));
  for (const row of [0, -1, 1, -2, 2]) {
    for (const column of [0, 1, -1, 2, -2, 3, -3]) {
      const x = Math.round(center.x + column * cell), y = Math.round(center.y + row * cell);
      if (Math.abs(x - center.x) + 12 > camera.width / 2 ||
          Math.abs(y - center.y) + 12 > camera.height / 2) continue;
      if (plan.items.every(item => Math.abs(item.x - x) >= cell || Math.abs(item.y - y) >= cell)) {
        return { id, point: { x, y } };
      }
    }
  }
  return { id, point: { x: Math.round(center.x), y: Math.round(center.y) } };
}
