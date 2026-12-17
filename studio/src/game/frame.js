// The only adapter from game/preview data to the presentation layer.
// Rust owns physics, objects and camera tracking. Do not integrate motion here.
export const SCREEN = Object.freeze({ width: 420, height: 300 });
const STILL_CAMERA = Object.freeze({ ...SCREEN, x: 0, y: 0 });

const finite = n => Number.isFinite(n);

// One render model for a running frame and for the editor preview: the world,
// the camera and a flat list of objects in drawing order (by layer, then number).
function object(o) {
  if (!o || !finite(o.id) || !finite(o.x) || !finite(o.y)) return null;
  const say = typeof o.say === 'string' && o.say ? o.say
    : (typeof o.speech === 'string' && o.speech ? o.speech : '');
  return {
    id: o.id,
    shape: o.shape === 'rect' ? 'rect' : 'sprite',
    costume: typeof o.costume === 'string' ? o.costume : 'default',
    x: o.x, y: o.y,
    w: finite(o.w) && o.w > 0 ? o.w : 32,
    h: finite(o.h) && o.h > 0 ? o.h : 32,
    visible: o.visible !== false,
    blink: !!o.blink,
    flip: !!o.flip,
    click: !!o.click,
    solid: !!o.solid,
    angle: finite(o.angle) ? o.angle : 0,
    scale: finite(o.scale) && o.scale > 0 ? o.scale : 1,
    ghost: finite(o.ghost) ? Math.max(0, Math.min(100, o.ghost)) : 0,
    layer: finite(o.layer) ? o.layer : 0,
    ...(finite(o.parent) && { parent: o.parent }),
    ...(typeof o.name === 'string' && { name: o.name }),
    ...(Array.isArray(o.tags) && { tags: o.tags }),
    ...(finite(o.origin) && { origin: o.origin }),
    ...(say && { say }),
    ...(finite(o.gravity) && { gravity: o.gravity, vy: o.vy ?? 0, grounded: !!o.grounded }),
  };
}

export function gameFrame(frame) {
  const { world, camera } = frame ?? {};
  const sized = world && finite(world.width) && finite(world.height) &&
    world.width >= SCREEN.width && world.height >= SCREEN.height &&
    world.width <= 16_384 && world.height <= 16_384;
  const visible = sized && camera && finite(camera.x) && finite(camera.y) &&
    finite(camera.width) && finite(camera.height) &&
    camera.width > 0 && camera.height > 0 &&
    camera.width <= 1024 && camera.height <= 1024 &&
    camera.x >= 0 && camera.y >= 0 && camera.x + camera.width <= world.width &&
    camera.y + camera.height <= world.height;
  return {
    world: sized ? world : SCREEN,
    camera: visible ? camera : STILL_CAMERA,
    objects: Array.isArray(frame?.objects) ? frame.objects.map(object).filter(Boolean) : [],
    pen: Array.isArray(frame?.pen) ? frame.pen : [],
    ask: typeof frame?.ask === 'string' ? frame.ask : '',
    stopped: !!frame?.stopped,
    sounds: Array.isArray(frame?.sounds) ? frame.sounds : [],
    text: frame?.text ?? '',
    background: frame?.background,
    tiles: frame?.tiles?.size && typeof frame?.tiles?.data === 'string' ? frame.tiles : null,
    parallax: Array.isArray(frame?.parallax) ? frame.parallax : [],
    hud: Array.isArray(frame?.hud) ? frame.hud : [],
    scene: typeof frame?.scene === 'string' ? frame.scene : '',
    scenes: Array.isArray(frame?.scenes) ? frame.scenes : [],
  };
}
