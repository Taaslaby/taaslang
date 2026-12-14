// The only adapter from game/preview data to the presentation layer.
// Rust owns physics and camera tracking. Do not integrate motion here.
export const SCREEN = Object.freeze({ width: 420, height: 300 });
const STILL_CAMERA = Object.freeze({ ...SCREEN, x: 0, y: 0 });
export const DEFAULT_COINS = [
  { x: 115, y: 150, collected: false },
  { x: 185, y: 60, collected: false },
  { x: 260, y: 150, collected: false },
  { x: 345, y: 220, collected: false },
  { x: 390, y: 95, collected: false },
];

const finite = (n, fallback) => Number.isFinite(n) ? n : fallback;

export function gameFrame(frame, previous) {
  const x = finite(frame.x, previous?.x ?? 50);
  const y = finite(frame.y, previous?.y ?? 150);
  const { world, camera } = frame;
  // Old frames have neither world nor camera. A missing camera means
  // a fixed original screen, not the last level's moving camera.
  const sized = world && Number.isFinite(world.width) && Number.isFinite(world.height) &&
    world.width >= SCREEN.width && world.height >= SCREEN.height &&
    world.width <= 16_384 && world.height <= 16_384;
  const visible = sized && camera && Number.isFinite(camera.x) && Number.isFinite(camera.y) &&
    Number.isFinite(camera.width) && Number.isFinite(camera.height) &&
    camera.width > 0 && camera.height > 0 &&
    camera.width <= 1024 && camera.height <= 1024 &&
    camera.x >= 0 && camera.y >= 0 && camera.x + camera.width <= world.width &&
    camera.y + camera.height <= world.height;
  return {
    world: sized ? world : SCREEN,
    camera: visible ? camera : STILL_CAMERA,
    x, y,
    dx: previous ? x - previous.x : 0,
    dy: previous ? y - previous.y : 0,
    coins: Array.isArray(frame.coins) ? frame.coins : previous?.coins ?? DEFAULT_COINS,
    platforms: Array.isArray(frame.platforms) ? frame.platforms : [],
    sounds: Array.isArray(frame.sounds) ? frame.sounds : [],
    score: frame.score ?? 0,
    gravity: frame.gravity ?? 0,
    text: frame.text ?? '',
    background: frame.background,
    costume: frame.costume ?? 'default',
    sprites: frame.sprites ?? [],
    actors: frame.actors ?? {},
  };
}
