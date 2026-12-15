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

export function hudBox(item) {
  if (item.kind === 'button') {
    return { x: item.x, y: item.y, w: item.w ?? 120, h: item.h ?? 34 };
  }
  if (item.kind === 'bar') {
    return { x: item.x, y: item.y, w: item.w ?? 120, h: 14 };
  }
  const text = String(item.text ?? '');
  const w = Math.max(48, Math.min(380, text.length * 7.8 + 18));
  return { x: item.x, y: item.y, w, h: 24 };
}

export function hitHud(hud, point, editable = false) {
  if (!Array.isArray(hud) || !hud.length || !point?.inside) return null;
  for (let i = hud.length - 1; i >= 0; i--) {
    const item = hud[i];
    if (editable && !item.block) continue;
    const { x, y, w, h } = hudBox(item);
    const pad = editable ? 5 : 0;
    if (point.x < x - pad || point.x > x + w + pad || point.y < y - pad || point.y > y + h + pad) continue;
    if (!editable) return { item, mode: 'click' };
    if (item.kind === 'button') {
      if (Math.abs(point.x - (x + w)) <= 7) return { item, mode: 'e' };
      if (Math.abs(point.y - (y + h)) <= 7) return { item, mode: 's' };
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

export function paintHudItems(ctx, hud, selection) {
  if (!Array.isArray(hud) || !hud.length) return;
  for (const item of hud) {
    ctx.save();
    if (item.kind === 'text') {
      const label = String(item.text ?? '');
      ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
      const measured = Math.min(380, ctx.measureText(label).width);
      const padX = 8, boxW = Math.max(24, measured + padX * 2), boxH = 24;
      const light = isLightColor(item.color || '#ffffff');
      ctx.fillStyle = light ? 'rgba(20, 29, 39, 0.72)' : 'rgba(255, 253, 248, 0.86)';
      ctx.beginPath();
      ctx.roundRect(item.x, item.y, boxW, boxH, 6);
      ctx.fill();
      ctx.fillStyle = item.color || '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, item.x + padX, item.y + boxH / 2 + 0.5, 380);
    } else if (item.kind === 'bar') {
      const w = item.w ?? 120, h = 14;
      const max = Math.max(0.0001, item.max ?? 100);
      const ratio = Math.max(0, Math.min(1, (item.value ?? 0) / max));
      ctx.fillStyle = 'rgba(20, 29, 39, 0.82)';
      ctx.beginPath();
      ctx.roundRect(item.x, item.y, w, h, 7);
      ctx.fill();
      const fillW = Math.max(ratio > 0 ? 4 : 0, Math.round((w - 4) * ratio));
      if (fillW > 0) {
        ctx.fillStyle = item.color || '#2e9d68';
        ctx.beginPath();
        ctx.roundRect(item.x + 2, item.y + 2, fillW, h - 4, 5);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
        ctx.fillRect(item.x + 4, item.y + 3, Math.max(0, fillW - 4), 2);
      }
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(item.x + 0.5, item.y + 0.5, w - 1, h - 1, 7);
      ctx.stroke();
    } else if (item.kind === 'button') {
      const w = item.w ?? 120, h = item.h ?? 34;
      const color = item.color || '#2c6f65';
      // Subtle drop shadow + tactile bottom edge
      ctx.fillStyle = 'rgba(18, 25, 34, 0.34)';
      ctx.beginPath();
      ctx.roundRect(item.x, item.y + 2, w, h, 8);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.roundRect(item.x, item.y, w, h, 8);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.beginPath();
      ctx.roundRect(item.x + 2, item.y + 2, Math.max(0, w - 4), Math.max(4, h * 0.36), 6);
      ctx.fill();
      ctx.strokeStyle = isLightColor(color) ? 'rgba(28, 36, 48, 0.35)' : 'rgba(255, 255, 255, 0.35)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(item.x + 0.75, item.y + 0.75, w - 1.5, h - 1.5, 8);
      ctx.stroke();
      ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = isLightColor(color) ? '#1c2430' : '#ffffff';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(item.text ?? ''), item.x + w / 2, item.y + h / 2 + 0.5, Math.max(16, w - 14));
    }
    if (selection?.hud && selection.hud.id === item.id) {
      const box = hudBox(item);
      ctx.strokeStyle = selection.paper || '#ffffff';
      ctx.lineWidth = 4;
      ctx.strokeRect(box.x - 2, box.y - 2, box.w + 4, box.h + 4);
      ctx.strokeStyle = selection.focus || '#2d7dd2';
      ctx.lineWidth = 2;
      ctx.strokeRect(box.x - 2, box.y - 2, box.w + 4, box.h + 4);
      ctx.fillStyle = selection.focus || '#2d7dd2';
      if (item.kind === 'button' || item.kind === 'bar') {
        ctx.fillRect(box.x + box.w - 1, box.y + box.h / 2 - 4, 6, 8);
      }
      if (item.kind === 'button') {
        ctx.fillRect(box.x + box.w / 2 - 4, box.y + box.h - 1, 8, 6);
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
