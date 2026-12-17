export const BACKGROUND_THEMES = ['алаас', 'түүн', 'куйаар', 'хаар', 'хаспах'];
export const PARALLAX_KINDS = ['хайалар', 'сыырдар', 'ойуур', 'былыттар', 'куорат', 'сулустар'];
export const MAX_PARALLAX = 8;
export const isHexColor = value => typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value);
export const isPictureRef = value => typeof value === 'string' && /^png_[0-9a-f]{16}$/.test(value);
export const isValidBackground = value =>
  value === 'default' || BACKGROUND_THEMES.includes(value) || isHexColor(value) || isPictureRef(value);
export const isValidParallaxLayer = layer =>
  !!layer && typeof layer === 'object' &&
  (PARALLAX_KINDS.includes(layer.kind) || isPictureRef(layer.kind)) &&
  Number.isFinite(layer.speed) && layer.speed >= 0 && layer.speed <= 2 &&
  isHexColor(layer.color) &&
  Number.isFinite(layer.y) && layer.y >= 0 && layer.y <= 100 &&
  Number.isFinite(layer.opacity) && layer.opacity >= 0 && layer.opacity <= 100;

// Screen-local, behind all world objects. The viewport already clips this
// pass to the camera. In large worlds, wide/tall PNGs pan smoothly with camera.
export function drawBackground(ctx, camera, image, world) {
  const scale = Math.max(camera.width / image.width, camera.height / image.height);
  const width = image.width * scale, height = image.height * scale;
  const tx = world && world.width > camera.width ? camera.x / (world.width - camera.width) : 0.5;
  const ty = world && world.height > camera.height ? camera.y / (world.height - camera.height) : 0.5;
  ctx.imageSmoothingEnabled = scale < 1;
  ctx.drawImage(image, (camera.width - width) * tx, (camera.height - height) * ty, width, height);
}

function fillSky(ctx, w, h, top, bottom) {
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, top);
  grad.addColorStop(1, bottom);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);
}

function drawHills(ctx, w, h, view, horizon, layers) {
  for (const [speed, offset, amp1, amp2, colour] of layers) {
    ctx.fillStyle = colour;
    for (let x = 0; x < w; x += 4) {
      const u = x + view.x * speed + offset;
      const y = horizon + offset + Math.sin(u / 54) * amp1 + Math.sin(u / 23) * amp2;
      ctx.fillRect(x, Math.round(y / 4) * 4, 4, h + 150);
    }
  }
}

function drawStars(ctx, w, h, view, count, speed, colour, size = 2) {
  ctx.fillStyle = colour;
  for (let i = 0; i < count; i++) {
    const sx = ((i * 73 + 19 - Math.floor(view.x * speed)) % (w + 20) + w + 20) % (w + 20) - 10;
    const sy = ((i * 41 + 13 - Math.floor(view.y * speed * 0.5)) % Math.max(40, Math.round(h * 0.72)) + Math.round(h * 0.72)) % Math.round(h * 0.72);
    ctx.fillRect(Math.round(sx), Math.round(sy), size, size);
  }
}

export function drawBackdropTheme(ctx, bg, view, world) {
  const { width: w, height: h } = view;
  const ww = Math.max(w, world?.width ?? w);
  const wh = Math.max(h, world?.height ?? h);
  if (isHexColor(bg)) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    return true;
  }
  const horizon = h * 0.58 - view.y * 0.12;
  if (bg === 'алаас') {
    fillSky(ctx, w, h, '#bfe9f7', '#f4f3d7');
    ctx.fillStyle = '#ffe07d';
    const sx = Math.round(w * 0.82 - (view.x / ww) * w * 0.2);
    const sy = Math.round(h * 0.2 - (view.y / wh) * 20);
    ctx.fillRect(sx - 16, sy - 16, 32, 32);
    ctx.fillRect(sx - 20, sy - 10, 40, 20);
    ctx.fillStyle = '#fffef4';
    for (let i = -1; i < w / 145 + 1; i++) {
      const cx = Math.round(90 + 145 * i - (view.x * 0.12) % 290);
      const cy = Math.round(horizon * (i % 2 ? 0.3 : 0.52));
      ctx.fillRect(cx, cy, 56, 6);
      ctx.fillRect(cx + 10, cy - 6, 32, 6);
    }
    drawHills(ctx, w, h, view, horizon, [
      [0.18, 0, 20, 8, '#a7d6a8'],
      [0.36, 32, 18, 9, '#73b87e'],
      [0.6, 68, 14, 6, '#488d5d'],
    ]);
    return true;
  }
  if (bg === 'түүн') {
    fillSky(ctx, w, h, '#0c1328', '#1f2e54');
    drawStars(ctx, w, h, view, 34, 0.06, 'rgba(255, 249, 224, 0.85)', 2);
    drawStars(ctx, w, h, view, 16, 0.12, 'rgba(182, 214, 255, 0.65)', 1);
    const mx = Math.round(w * 0.8 - (view.x / ww) * w * 0.16);
    const my = Math.round(h * 0.22 - (view.y / wh) * 18);
    ctx.fillStyle = '#fff1b8';
    ctx.beginPath(); ctx.arc(mx, my, 16, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#131d3a';
    ctx.beginPath(); ctx.arc(mx + 6, my - 3, 13, 0, Math.PI * 2); ctx.fill();
    drawHills(ctx, w, h, view, horizon, [
      [0.18, 0, 22, 9, '#1b2b4a'],
      [0.36, 34, 18, 8, '#14213b'],
      [0.6, 70, 14, 6, '#0d1629'],
    ]);
    return true;
  }
  if (bg === 'куйаар') {
    fillSky(ctx, w, h, '#060916', '#151836');
    ctx.fillStyle = 'rgba(116, 78, 198, 0.18)';
    ctx.beginPath(); ctx.ellipse(w * 0.32 - (view.x * 0.04) % 90, h * 0.38, 150, 52, -0.3, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(42, 162, 198, 0.14)';
    ctx.beginPath(); ctx.ellipse(w * 0.72 - (view.x * 0.05) % 90, h * 0.64, 140, 46, 0.25, 0, Math.PI * 2); ctx.fill();
    drawStars(ctx, w, h, view, 42, 0.05, 'rgba(215, 228, 255, 0.55)', 1);
    drawStars(ctx, w, h, view, 24, 0.14, 'rgba(255, 250, 232, 0.92)', 2);
    const px = Math.round(w * 0.78 - (view.x / ww) * w * 0.18);
    const py = Math.round(h * 0.26 - (view.y / wh) * 16);
    ctx.strokeStyle = 'rgba(244, 211, 146, 0.7)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(px, py, 32, 9, -0.25, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = '#d98a5b';
    ctx.beginPath(); ctx.arc(px, py, 16, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#b96942';
    ctx.beginPath(); ctx.arc(px + 4, py + 3, 12, 0, Math.PI * 2); ctx.fill();
    return true;
  }
  if (bg === 'хаар') {
    fillSky(ctx, w, h, '#c3dcf0', '#eef6fc');
    const sx = Math.round(w * 0.78 - (view.x / ww) * w * 0.16);
    const sy = Math.round(h * 0.21 - (view.y / wh) * 16);
    ctx.fillStyle = 'rgba(255, 250, 230, 0.45)';
    ctx.beginPath(); ctx.arc(sx, sy, 26, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff9df';
    ctx.beginPath(); ctx.arc(sx, sy, 14, 0, Math.PI * 2); ctx.fill();
    drawHills(ctx, w, h, view, horizon - 10, [
      [0.16, 0, 30, 12, '#a8c6de'],
      [0.34, 34, 22, 9, '#cfe3f2'],
      [0.58, 68, 14, 6, '#eef5fa'],
    ]);
    drawStars(ctx, w, h, view, 24, 0.2, 'rgba(255, 255, 255, 0.85)', 2);
    return true;
  }
  if (bg === 'хаспах') {
    fillSky(ctx, w, h, '#191522', '#292235');
    const span = 84;
    const shift = ((Math.floor(view.x * 0.35) % span) + span) % span;
    ctx.fillStyle = '#211c2d';
    for (let x = -shift; x < w + span; x += span) {
      ctx.fillRect(x, 0, 22, h);
      ctx.fillStyle = '#332b45';
      ctx.fillRect(x + 2, 0, 4, h);
      ctx.fillStyle = '#211c2d';
    }
    ctx.fillStyle = 'rgba(255, 174, 66, 0.16)';
    for (let x = -shift + 42; x < w + span; x += span * 2) {
      const ty = Math.round(h * 0.38 - view.y * 0.08);
      ctx.beginPath(); ctx.arc(x, ty, 24, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#ffae42';
      ctx.fillRect(x - 3, ty - 4, 6, 8);
      ctx.fillStyle = '#ffe28a';
      ctx.fillRect(x - 2, ty - 6, 4, 4);
      ctx.fillStyle = '#5c4738';
      ctx.fillRect(x - 2, ty + 4, 4, 10);
      ctx.fillStyle = 'rgba(255, 174, 66, 0.16)';
    }
    ctx.fillStyle = '#14101c';
    ctx.fillRect(0, h - 18, w, 18);
    return true;
  }
  return false;
}

/** Screen-local parallax layers drawn over the base backdrop, behind world tiles & objects. */
export function drawParallaxLayers(ctx, layers, view, world, picture = () => null) {
  if (!Array.isArray(layers) || !layers.length) return;
  const { width: w, height: h } = view;
  for (const layer of layers) {
    if (!isValidParallaxLayer(layer)) continue;
    const alpha = Math.max(0, Math.min(1, layer.opacity / 100));
    if (alpha <= 0) continue;
    const baseY = Math.round(h * (layer.y / 100) - view.y * layer.speed * 0.14);
    ctx.save();
    ctx.globalAlpha *= alpha;
    if (isPictureRef(layer.kind)) {
      const img = picture(layer.kind)?.image;
      if (img && img.width > 0 && img.height > 0) {
        const targetH = Math.max(24, Math.min(h, Math.round(h * 0.55)));
        const scale = targetH / img.height;
        const tileW = Math.max(16, Math.round(img.width * scale));
        const shift = ((Math.floor(view.x * layer.speed) % tileW) + tileW) % tileW;
        ctx.imageSmoothingEnabled = scale < 1;
        for (let x = -shift; x < w + tileW; x += tileW) {
          ctx.drawImage(img, x, baseY - targetH / 2, tileW, targetH);
        }
      }
      ctx.restore();
      continue;
    }
    ctx.fillStyle = layer.color;
    if (layer.kind === 'хайалар') {
      const span = 120;
      const shift = ((Math.floor(view.x * layer.speed) % span) + span) % span;
      ctx.beginPath();
      ctx.moveTo(-span, h + 40);
      for (let x = -shift - span, i = Math.floor((view.x * layer.speed) / span) - 1; x <= w + span; x += span, i++) {
        const peak = 48 + Math.abs((i * 37) % 38);
        ctx.lineTo(x, baseY + 12);
        ctx.lineTo(x + span * 0.48, baseY - peak);
        ctx.lineTo(x + span, baseY + 12);
      }
      ctx.lineTo(w + span, h + 40);
      ctx.closePath();
      ctx.fill();
      // Subtle snow caps on tall peaks
      ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
      for (let x = -shift - span, i = Math.floor((view.x * layer.speed) / span) - 1; x <= w + span; x += span, i++) {
        const peak = 48 + Math.abs((i * 37) % 38);
        const px = x + span * 0.48, py = baseY - peak;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px - 14, py + 16);
        ctx.lineTo(px + 14, py + 16);
        ctx.closePath();
        ctx.fill();
      }
    } else if (layer.kind === 'сыырдар') {
      for (let x = 0; x < w; x += 4) {
        const u = x + view.x * layer.speed;
        const y = baseY + Math.sin(u / 56) * 22 + Math.sin(u / 24) * 9;
        ctx.fillRect(x, Math.round(y / 2) * 2, 4, h - y + 60);
      }
    } else if (layer.kind === 'ойуур') {
      const span = 28;
      const shift = ((Math.floor(view.x * layer.speed) % span) + span) % span;
      ctx.fillRect(0, baseY + 8, w, h - baseY + 40);
      for (let x = -shift - span, i = Math.floor((view.x * layer.speed) / span) - 1; x < w + span; x += span, i++) {
        const th = 22 + Math.abs((i * 19) % 18);
        const cx = x + span * 0.5;
        ctx.beginPath();
        ctx.moveTo(cx, baseY + 8 - th);
        ctx.lineTo(cx - 12, baseY + 10);
        ctx.lineTo(cx + 12, baseY + 10);
        ctx.closePath();
        ctx.fill();
      }
    } else if (layer.kind === 'былыттар') {
      const span = 148;
      const shift = ((Math.floor(view.x * layer.speed) % span) + span) % span;
      for (let x = -shift - span, i = Math.floor((view.x * layer.speed) / span) - 1; x < w + span; x += span, i++) {
        const cy = baseY + ((i & 1) ? -14 : 10);
        ctx.fillRect(x + 12, cy, 56, 10);
        ctx.fillRect(x + 22, cy - 8, 34, 8);
        ctx.fillRect(x + 30, cy - 14, 18, 6);
      }
    } else if (layer.kind === 'куорат') {
      const span = 44;
      const shift = ((Math.floor(view.x * layer.speed) % span) + span) % span;
      for (let x = -shift - span, i = Math.floor((view.x * layer.speed) / span) - 1; x < w + span; x += span, i++) {
        const bh = 28 + Math.abs((i * 29) % 52);
        const bw = 30 + Math.abs((i * 7) % 10);
        ctx.fillStyle = layer.color;
        ctx.fillRect(x, baseY + 24 - bh, bw, h - (baseY + 24 - bh) + 40);
        ctx.fillStyle = 'rgba(255, 236, 168, 0.35)';
        for (let wy = baseY + 30 - bh; wy < baseY + 18; wy += 9) {
          for (let wx = x + 5; wx < x + bw - 6; wx += 8) ctx.fillRect(wx, wy, 4, 5);
        }
      }
    } else if (layer.kind === 'сулустар') {
      drawStars(ctx, w, Math.max(40, Math.round(h * (layer.y / 100))), view, 42, layer.speed, layer.color, 2);
    }
    ctx.restore();
  }
}
