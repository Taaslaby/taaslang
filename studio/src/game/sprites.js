import { foxImage } from './fox.js';

// Game art lives in world coordinates. Costumes fit a fixed box and have
// no influence on collision bounds. Thumbnails use this same painter.
export const spriteSize = id => id === 0 ? 24 : 40;

function drawHero(ctx, x, y, dx, dy) {
  const lookX = Math.max(-2.5, Math.min(2.5, dx * 0.6));
  const lookY = Math.max(-2.5, Math.min(2.5, dy * 0.6));

  // Камешек в тех же цветах и с тем же силуэтом, что на значке Studio.
  ctx.save();
  ctx.translate(Math.round(x), Math.round(y));
  ctx.fillStyle = '#243b5433';
  ctx.fillRect(-10, 10, 21, 4);
  ctx.fillStyle = '#21334a';
  ctx.fillRect(-12, -5, 24, 14);
  ctx.fillRect(-9, -9, 18, 20);
  ctx.fillRect(-6, -12, 12, 4);
  ctx.fillStyle = '#3b75d5';
  ctx.fillRect(-10, -3, 20, 10);
  ctx.fillRect(-7, -7, 14, 16);
  ctx.fillRect(-4, -10, 8, 4);
  ctx.fillStyle = '#7accff';
  ctx.fillRect(-4, -10, 8, 2);
  ctx.fillRect(-7, -7, 3, 3);
  ctx.fillStyle = '#23468b';
  ctx.fillRect(-7, 6, 14, 3);
  for (const ox of [-5, 3]) {
    ctx.fillStyle = 'white';
    ctx.fillRect(ox - 1, -3, 5, 6);
    ctx.fillStyle = '#20324c';
    ctx.fillRect(ox + Math.round(lookX * 0.4), -2 + Math.round(lookY * 0.4), 3, 3);
  }
  ctx.restore();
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

function box(item, image) {
  const size = spriteSize(item.id);
  const scale = size / Math.max(image.width, image.height);
  const width = image.width * scale, height = image.height * scale;
  return { left: item.x - width / 2, top: item.y - height / 2, width, height, scale };
}

export function paintSprite(ctx, item, image, dx = 0, dy = 0) {
  image ??= foxImage(item.asset);
  if (!image) return item.id === 0
    ? drawHero(ctx, item.x, item.y, dx, dy) : drawTree(ctx, item.x, item.y);
  const { left, top, width, height, scale } = box(item, image);
  ctx.save();
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.drawImage(image, left, top, width, height);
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
  const half = spriteSize(item.id) / 2;
  if (Math.abs(point.x - item.x) > half || Math.abs(point.y - item.y) > half) return false;
  const image = picture(item.asset)?.image ?? foxImage(item.asset);
  if (!image) return true;
  const { left, top, width, height } = box(item, image);
  const u = (point.x - left) / width, v = (point.y - top) / height;
  return u >= 0 && u < 1 && v >= 0 && v < 1 && opaque(image, u, v);
}

export function hitSprite(items, point, picture) {
  if (!point?.inside) return;
  // Only actor 0 paints above every decoration. With no hero, item 0 of
  // the array is the *bottom* decoration, or there may be no items at all.
  const hero = items[0]?.id === 0;
  if (hero && hit(items[0], point, picture)) return items[0];
  for (let i = items.length - 1; i >= (hero ? 1 : 0); i--) {
    if (hit(items[i], point, picture)) return items[i];
  }
}

// Match the actual draw order, not the set of listeners. A visible
// non-interactive object blocks clicks through it. A blink keeps ownership
// for its short duration, so a double click cannot trigger the object below.
export function clickTarget(frame, point, picture) {
  if (!point?.inside) return;
  const { actors, sprites, coins } = frame;
  const clicked = id => actors[id]?.click && !actors[id]?.blink ? id : undefined;
  const hero = { id: 0, x: frame.x, y: frame.y, asset: frame.costume };
  if (!actors[0]?.hidden && hit(hero, point, picture)) return clicked(0);
  for (const coin of coins) {
    if (!coin.collected && Math.hypot(point.x - coin.x, point.y - coin.y) <= 12) return;
  }
  for (let i = sprites.length - 1; i >= 0; i--) {
    const item = sprites[i];
    if (!actors[item.id]?.hidden && hit(item, point, picture)) return clicked(item.id);
  }
}

export function dragPoint(source, from, to, world) {
  const axis = (n, extent) => Math.round(Math.max(12, Math.min(extent - 12, n)));
  return {
    x: axis(source.x + to.x - from.x, world.width),
    y: axis(source.y + to.y - from.y, world.height),
  };
}

export function nextSprite(plan) {
  const { camera } = plan.level;
  let id = 1;
  while (plan.items.some(o => o.id === id)) id++;
  if (id > 16) return null;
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
