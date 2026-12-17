import { SCREEN } from './frame.js';

// Screen-space projection matching Viewport2D's letterboxed 420×300 stage.
export function screenPoint(event, rect, canvas, screen = SCREEN) {
  if (!rect || !rect.width || !rect.height) return null;
  const cw = canvas?.width || rect.width, ch = canvas?.height || rect.height;
  const scale = Math.min(cw / screen.width, ch / screen.height);
  const viewW = screen.width * scale, viewH = screen.height * scale;
  const offX = (cw - viewW) / 2, offY = (ch - viewH) / 2;
  const px = (event.clientX - rect.left) * (cw / rect.width);
  const py = (event.clientY - rect.top) * (ch / rect.height);
  const x = (px - offX) / scale, y = (py - offY) / scale;
  return { x, y, inside: x >= 0 && x <= screen.width && y >= 0 && y <= screen.height };
}

function isLightColor(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return false;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return (r * 299 + g * 587 + b * 114) / 1000 > 186;
}

function hexToRgba(hex, alpha) {
  if (typeof hex !== 'string' || !/^#[0-9a-f]{6}$/i.test(hex)) return `rgba(28, 36, 48, ${alpha})`;
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function hudBox(item) {
  if (item.kind === 'button') {
    return { x: item.x, y: item.y, w: item.w ?? 120, h: item.h ?? 34 };
  }
  if (item.kind === 'panel') {
    return { x: item.x, y: item.y, w: item.w ?? 200, h: item.h ?? 80 };
  }
  if (item.kind === 'bar') {
    return { x: item.x, y: item.y, w: item.w ?? 120, h: 14 };
  }
  const font = Math.max(8, Math.min(36, item.font ?? 13));
  const text = String(item.text ?? '');
  const w = Math.max(48, Math.min(400, text.length * (font * 0.62) + 18));
  const h = Math.max(22, Math.round(font * 1.65 + 4));
  return { x: item.x, y: item.y, w, h };
}

export function hitHud(hud, point, editable = false) {
  if (!Array.isArray(hud) || !hud.length || !point?.inside) return null;
  for (let i = hud.length - 1; i >= 0; i--) {
    const item = hud[i];
    if (editable && !item.block) continue;
    const { x, y, w, h } = hudBox(item);
    const pad = editable ? 6 : 0;
    if (point.x < x - pad || point.x > x + w + pad || point.y < y - pad || point.y > y + h + pad) continue;
    if (!editable) return { item, mode: 'click' };
    if (item.kind === 'button' || item.kind === 'panel') {
      const nearE = Math.abs(point.x - (x + w)) <= 8;
      const nearS = Math.abs(point.y - (y + h)) <= 8;
      if (nearE && nearS) return { item, mode: 'se' };
      if (nearE) return { item, mode: 'e' };
      if (nearS) return { item, mode: 's' };
    } else if (item.kind === 'bar' && Math.abs(point.x - (x + w)) <= 7) {
      return { item, mode: 'e' };
    }
    return { item, mode: 'move' };
  }
  return null;
}

export function hudClickTarget(frame, point) {
  const hit = hitHud(frame?.hud, point, false);
  if (hit?.item?.kind !== 'button') return undefined;
  return 'h=' + String(hit.item.id).replace(/ /g, '%20');
}

function drawStyledBox(ctx, x, y, w, h, { bg, radius, border, style }) {
  const r = style === 'pixel' ? 0 : Math.max(0, Math.min(radius, Math.min(w, h) / 2));
  if (style === 'pixel') {
    // Crisp stepped pixel bevel + drop shadow
    ctx.fillStyle = 'rgba(10, 12, 18, 0.45)';
    ctx.fillRect(Math.round(x + 2), Math.round(y + 2), Math.round(w), Math.round(h));
    ctx.fillStyle = bg;
    ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
    ctx.fillRect(Math.round(x + 2), Math.round(y + 2), Math.max(0, Math.round(w - 4)), 2);
    ctx.fillRect(Math.round(x + 2), Math.round(y + 2), 2, Math.max(0, Math.round(h - 4)));
    ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
    ctx.fillRect(Math.round(x + 2), Math.round(y + h - 4), Math.max(0, Math.round(w - 4)), 2);
    if (border > 0) {
      ctx.strokeStyle = isLightColor(bg) ? '#141419' : 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = Math.max(1, Math.round(border));
      const off = ctx.lineWidth / 2;
      ctx.strokeRect(Math.round(x) + off, Math.round(y) + off, Math.round(w) - ctx.lineWidth, Math.round(h) - ctx.lineWidth);
    }
    return;
  }
  if (style === 'outline') {
    ctx.fillStyle = hexToRgba(bg, 0.14);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
    ctx.strokeStyle = bg;
    ctx.lineWidth = Math.max(1.5, border || 2);
    const off = ctx.lineWidth / 2;
    ctx.beginPath();
    ctx.roundRect(x + off, y + off, Math.max(0, w - ctx.lineWidth), Math.max(0, h - ctx.lineWidth), Math.max(0, r - off));
    ctx.stroke();
    return;
  }
  if (style === 'glass') {
    ctx.fillStyle = 'rgba(8, 10, 16, 0.28)';
    ctx.beginPath();
    ctx.roundRect(x, y + 2, w, h, r);
    ctx.fill();
    ctx.fillStyle = hexToRgba(bg, 0.56);
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, r);
    ctx.fill();
    const grad = ctx.createLinearGradient(x, y, x, y + h);
    grad.addColorStop(0, 'rgba(255, 255, 255, 0.24)');
    grad.addColorStop(0.45, 'rgba(255, 255, 255, 0.05)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.roundRect(x + 1, y + 1, Math.max(0, w - 2), Math.max(0, h - 2), Math.max(0, r - 1));
    ctx.fill();
    if (border > 0) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.lineWidth = border;
      const off = border / 2;
      ctx.beginPath();
      ctx.roundRect(x + off, y + off, Math.max(0, w - border), Math.max(0, h - border), Math.max(0, r - off));
      ctx.stroke();
    }
    return;
  }
  // solid (default)
  ctx.fillStyle = 'rgba(18, 25, 34, 0.34)';
  ctx.beginPath();
  ctx.roundRect(x, y + 2, w, h, r);
  ctx.fill();
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.14)';
  ctx.beginPath();
  ctx.roundRect(x + 2, y + 2, Math.max(0, w - 4), Math.max(4, h * 0.35), Math.max(0, r - 2));
  ctx.fill();
  if (border > 0) {
    ctx.strokeStyle = isLightColor(bg) ? 'rgba(28, 36, 48, 0.35)' : 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = border;
    const off = border / 2;
    ctx.beginPath();
    ctx.roundRect(x + off, y + off, Math.max(0, w - border), Math.max(0, h - border), Math.max(0, r - off));
    ctx.stroke();
  }
}

export function paintHudItems(ctx, hud, selection) {
  if (!Array.isArray(hud) || !hud.length) return;
  for (const item of hud) {
    ctx.save();
    const style = item.style || 'solid';
    const alpha = item.alpha != null ? Math.max(0, Math.min(1, item.alpha / 100)) : 1;
    ctx.globalAlpha *= alpha;
    if (item.kind === 'panel') {
      const w = item.w ?? 200, h = item.h ?? 80;
      const bg = item.bg || item.color || '#191920';
      const radius = item.radius ?? 10;
      const border = item.border ?? 1.5;
      drawStyledBox(ctx, item.x, item.y, w, h, { bg, radius, border, style });
    } else if (item.kind === 'text') {
      const label = String(item.text ?? '');
      const font = Math.max(8, Math.min(36, item.font ?? 13));
      const family = style === 'pixel' ? 'ui-monospace, Consolas, monospace' : '"Segoe UI", system-ui, sans-serif';
      ctx.font = `700 ${font}px ${family}`;
      const measured = Math.min(384, ctx.measureText(label).width);
      const padX = 8, boxW = Math.max(24, measured + padX * 2), boxH = Math.max(22, Math.round(font * 1.65 + 4));
      const fg = item.fg || item.color || '#ffffff';
      const radius = style === 'pixel' ? 0 : (item.radius ?? 6);
      if (item.bg) {
        drawStyledBox(ctx, item.x, item.y, boxW, boxH, { bg: item.bg, radius, border: item.border ?? 1, style });
      } else {
        ctx.fillStyle = isLightColor(fg) ? 'rgba(20, 29, 39, 0.72)' : 'rgba(255, 253, 248, 0.86)';
        ctx.beginPath();
        ctx.roundRect(item.x, item.y, boxW, boxH, radius);
        ctx.fill();
      }
      ctx.fillStyle = fg;
      ctx.textBaseline = 'middle';
      ctx.fillText(label, item.x + padX, item.y + boxH / 2 + 0.5, 384);
    } else if (item.kind === 'bar') {
      const w = item.w ?? 120, h = 14;
      const r = style === 'pixel' ? 0 : (item.radius ?? 7);
      const max = Math.max(0.0001, item.max ?? 100);
      const ratio = Math.max(0, Math.min(1, (item.value ?? 0) / max));
      ctx.fillStyle = 'rgba(20, 29, 39, 0.82)';
      ctx.beginPath();
      ctx.roundRect(item.x, item.y, w, h, r);
      ctx.fill();
      const fillW = Math.max(ratio > 0 ? 4 : 0, Math.round((w - 4) * ratio));
      if (fillW > 0) {
        ctx.fillStyle = item.bg || item.color || '#2e9d68';
        ctx.beginPath();
        ctx.roundRect(item.x + 2, item.y + 2, fillW, h - 4, Math.max(0, r - 2));
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.fillRect(item.x + 4, item.y + 3, Math.max(0, fillW - 4), 2);
      }
      const border = item.border ?? 1;
      if (border > 0) {
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = border;
        ctx.beginPath();
        ctx.roundRect(item.x + 0.5, item.y + 0.5, w - 1, h - 1, r);
        ctx.stroke();
      }
    } else if (item.kind === 'button') {
      const w = item.w ?? 120, h = item.h ?? 34;
      const bg = item.bg || item.color || '#2c6f65';
      const radius = item.radius ?? 8;
      const border = item.border ?? 1.5;
      const font = Math.max(8, Math.min(36, item.font ?? 13));
      drawStyledBox(ctx, item.x, item.y, w, h, { bg, radius, border, style });
      const family = style === 'pixel' ? 'ui-monospace, Consolas, monospace' : '"Segoe UI", system-ui, sans-serif';
      ctx.font = `700 ${font}px ${family}`;
      const autoFg = style === 'outline' ? bg : (isLightColor(bg) ? '#141419' : '#ffffff');
      ctx.fillStyle = item.fg || autoFg;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(item.text ?? ''), item.x + w / 2, item.y + h / 2 + 0.5, Math.max(16, w - 14));
    }
    ctx.globalAlpha = 1;
    if (selection?.hud && selection.hud.id === item.id) {
      const box = hudBox(item);
      ctx.strokeStyle = selection.paper || '#ffffff';
      ctx.lineWidth = 4;
      ctx.strokeRect(box.x - 2, box.y - 2, box.w + 4, box.h + 4);
      ctx.strokeStyle = selection.focus || '#2d7dd2';
      ctx.lineWidth = 2;
      ctx.strokeRect(box.x - 2, box.y - 2, box.w + 4, box.h + 4);
      ctx.fillStyle = selection.focus || '#2d7dd2';
      if (item.kind === 'button' || item.kind === 'panel' || item.kind === 'bar') {
        ctx.fillRect(box.x + box.w - 1, box.y + box.h / 2 - 4, 6, 8);
      }
      if (item.kind === 'button' || item.kind === 'panel') {
        ctx.fillRect(box.x + box.w / 2 - 4, box.y + box.h - 1, 8, 6);
        ctx.fillRect(box.x + box.w - 2, box.y + box.h - 2, 8, 8);
      }
    }
    ctx.restore();
  }
}

export function paintSpriteSpeech(ctx, o) {
  if (!o?.say) return;
  ctx.save();
  ctx.font = '600 11.5px "Segoe UI", system-ui, sans-serif';
  const text = String(o.say);
  const textW = Math.min(180, ctx.measureText(text).width);
  const padX = 8, boxW = Math.max(28, textW + padX * 2), boxH = 22;
  const topY = o.y - Math.max(22, (o.h ?? 32) / 2) - boxH - 8;
  const boxX = o.x - boxW / 2;
  ctx.fillStyle = 'rgba(255, 253, 248, 0.96)';
  ctx.strokeStyle = '#1c2430';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(boxX, topY, boxW, boxH, 7);
  ctx.fill();
  ctx.stroke();
  // Speech pointer tail
  ctx.beginPath();
  ctx.moveTo(o.x - 4, topY + boxH - 0.5);
  ctx.lineTo(o.x, topY + boxH + 5);
  ctx.lineTo(o.x + 4, topY + boxH - 0.5);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#1c2430';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, o.x, topY + boxH / 2 + 0.5, 180);
  ctx.restore();
}
