// Canvas2D, independent of Blockly, the VM and game object types. A frame
// needs only camera: {x, y, width, height}; painters interpret the rest.
export function fitRect(outer, inner) {
  const scale = Math.min(outer.width / inner.width, outer.height / inner.height);
  return {
    scale,
    left: (outer.width - inner.width * scale) / 2,
    top: (outer.height - inner.height * scale) / 2,
  };
}

export function project(point, camera, view) {
  return {
    x: view.left + (point.x - camera.x) * view.scale,
    y: view.top + (point.y - camera.y) * view.scale,
  };
}

// Inverse of drawFrame, including real (possibly capped) backing dimensions
// and *both* letterboxes. A point in a bar must not pick a world object.
export function worldPoint({ clientX, clientY }, rect, bitmap, screen, camera) {
  if (!rect.width || !rect.height) return null;
  const outer = fitRect(bitmap, screen), view = fitRect(screen, camera);
  const x = ((clientX - rect.left) * bitmap.width / rect.width - outer.left) / outer.scale;
  const y = ((clientY - rect.top) * bitmap.height / rect.height - outer.top) / outer.scale;
  const localX = (x - view.left) / view.scale, localY = (y - view.top) / view.scale;
  return { x: camera.x + localX, y: camera.y + localY,
    inside: localX >= 0 && localX <= camera.width && localY >= 0 && localY <= camera.height };
}

// Cap backing memory on very large displays. Never resize the game world
// or allocate a canvas in world coordinates.
export function pixelSize({ width, height }, dpr) {
  const scale = Math.min(dpr || 1, 4096 / Math.max(width, height),
    Math.sqrt(8_388_608 / (width * height)));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function enter(ctx, fit, bounds) {
  ctx.translate(fit.left, fit.top);
  ctx.scale(fit.scale, fit.scale);
  ctx.beginPath();
  ctx.rect(0, 0, bounds.width, bounds.height);
  ctx.clip();
}

// Logical screen -> backing bitmap is separate from camera -> screen.
// Each pass starts in its own coordinate system with a clean drawing state.
export function drawFrame(ctx, screen, frame, layers) {
  const { camera } = frame;
  const outer = fitRect(ctx.canvas, screen);
  const view = fitRect(screen, camera);
  ctx.save();
  try {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.fillStyle = '#213241';
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    enter(ctx, outer, screen);
    ctx.save();
    try {
      enter(ctx, view, camera);
      ctx.save();
      try {
        layers.background?.(ctx, frame); // local coordinates within the camera
      } finally {
        ctx.restore();
      }
      ctx.translate(-camera.x, -camera.y);
      layers.world?.(ctx, frame); // world coordinates, clipped to camera
    } finally {
      ctx.restore();
    }
    layers.hud?.(ctx, frame, screen, view); // logical screen, independent of camera
  } finally {
    ctx.restore();
  }
}

export class Viewport2D {
  constructor(canvas, screen, layers) {
    this.ctx = canvas.getContext('2d');
    this.screen = screen;
    this.layers = layers;
    this.resize = () => {
      const box = canvas.getBoundingClientRect();
      if (!box.width || !box.height) return;
      const { width, height } = pixelSize(box, window.devicePixelRatio);
      if (canvas.width === width && canvas.height === height) return;
      canvas.width = width;
      canvas.height = height;
      if (this.frame) this.present(this.frame, this.activeLayers);
    };
    this.observer = new ResizeObserver(this.resize);
    this.observer.observe(canvas);
    // A monitor/zoom change may change DPR without changing the CSS box.
    this.watchDensity = () => {
      this.density = window.matchMedia('(resolution: ' + window.devicePixelRatio + 'dppx)');
      this.density.addEventListener('change', this.watchDensity, { once: true });
      this.resize();
    };
    this.watchDensity();
  }

  // A story can share this canvas, DPR observer and clipping without
  // masquerading as a game. Resizes must repaint the same visible layers.
  present(frame, layers = this.layers) {
    this.frame = frame;
    this.activeLayers = layers;
    drawFrame(this.ctx, this.screen, frame, layers);
  }

  dispose() {
    this.observer.disconnect();
    this.density.removeEventListener('change', this.watchDensity);
  }
}
