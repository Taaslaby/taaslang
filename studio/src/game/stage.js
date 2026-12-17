import { paintRect, paintSprite, spriteSize } from './sprites.js';
import { paintHudItems, paintSpriteSpeech } from './hud.js';
import { drawBackdropTheme, drawBackground, drawParallaxLayers } from '../render/background.js';
import { drawTilemap, drawTilemapOverview } from './tilemap.js';
import { Viewport2D } from '../render/viewport.js';
import { gameFrame, SCREEN } from './frame.js';

// Одна статичная подложка для всех кадров вместо отрисовки пейзажа на каждом тике.
function makeBackdrop(w, h) {
  const bg = document.createElement('canvas');
  bg.width = w;
  bg.height = h;
  const ctx = bg.getContext('2d');
  ctx.fillStyle = '#e1f3f5';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#a8d1d8';
  for (let x = 15; x < w; x += 30) {
    for (let y = 15; y < h; y += 30) ctx.fillRect(x, y, 2, 2);
  }

  ctx.fillStyle = '#ffdb81';
  ctx.fillRect(343, 21, 28, 36);
  ctx.fillRect(339, 25, 36, 28);
  ctx.fillStyle = '#fffdf1';
  for (const [x, y] of [[256, 39], [327, 56], [42, 87]]) {
    ctx.fillRect(x, y, 53, 5);
    ctx.fillRect(x + 8, y - 5, 29, 5);
    ctx.fillRect(x + 12, y - 10, 14, 5);
  }

  function ridge(points, colour) {
    ctx.fillStyle = colour;
    for (let i = 1; i < points.length; i++) {
      const [x0, y0] = points[i - 1];
      const [x1, y1] = points[i];
      for (let x = x0; x < x1; x += 4) {
        const y = y0 + (y1 - y0) * (x - x0) / (x1 - x0);
        ctx.fillRect(x, Math.round(y / 4) * 4, 4, h);
      }
    }
  }
  ridge([[0,205],[32,218],[88,171],[152,224],[194,193],[270,234],[344,174],[420,218]], '#c1dfe5');
  ridge([[0,221],[72,194],[120,232],[208,220],[314,247],[392,202],[420,210]], '#aacfd7');
  ridge([[0,236],[80,257],[184,236],[288,265],[360,244],[420,226]], '#89bdb8');
  ridge([[0,270],[124,283],[228,268],[332,292],[420,253]], '#6eaba1');
  for (const [x, y] of [[8,246], [33,263], [60,268], [196,270], [382,271], [404,253]]) {
    ctx.fillStyle = '#518f89';
    ctx.fillRect(x - 2, y - 28, 4, 31);
    for (let i = 1; i <= 3; i++) ctx.fillRect(x - i * 3, y - 28 + i * 6, i * 6, 6);
  }
  return bg;
}

// Only the visible strip is drawn, never a bitmap the size of the whole world.
// Distant hills move with parallax; every foreground object comes from the scene.
function panorama(ctx, view, world) {
  const { width: w, height: h } = view;
  ctx.fillStyle = '#d7eff3';
  ctx.fillRect(0, 0, w, h);
  const horizon = h * 0.59 - view.y * 0.13;
  ctx.fillStyle = '#ffdb81';
  const sunX = Math.round(w * 0.85 - (view.x / world.width) * w * 0.22);
  const sunY = Math.round(h * 0.19 - (view.y / world.height) * 28);
  ctx.fillRect(sunX - 18, sunY - 12, 36, 24);
  ctx.fillRect(sunX - 14, sunY - 16, 28, 32);
  ctx.fillRect(sunX - 10, sunY - 18, 20, 36);
  ctx.fillStyle = '#fffdf1';
  for (let i = -1; i < w / 152 + 1; i++) {
    const x = Math.round(112 + 152 * i - (view.x * 0.11) % 304);
    const y = Math.round(horizon * (i % 2 ? 0.32 : 0.56));
    ctx.fillRect(x, y, 61, 5);
    ctx.fillRect(x + 8, y - 5, 35, 5);
    ctx.fillRect(x + 13, y - 10, 20, 5);
  }
  for (const [speed, offset, colour] of [
    [0.19, 0, '#a5ceda'], [0.36, 37, '#7bb8bf'], [0.62, 78, '#509e9a'],
  ]) {
    ctx.fillStyle = colour;
    for (let x = 0; x < w; x += 4) {
      const u = x + view.x * speed + offset;
      const y = horizon + offset + Math.sin(u / 51) * 23 + Math.sin(u / 23) * 10;
      ctx.fillRect(x, Math.round(y / 4) * 4, 4, h + 150);
    }
  }
}

export function drawOverview(canvas, { world, camera, objects, tiles, background }) {
  const { width, height } = canvas;
  const ctx = canvas.getContext('2d');
  const sx = width / world.width, sy = height / world.height;
  ctx.fillStyle = background === 'түүн' ? '#17233f'
    : background === 'куйаар' ? '#10142b'
    : background === 'хаспах' ? '#241e30'
    : background === 'хаар' ? '#d4e6f4'
    : /^#[0-9a-f]{6}$/i.test(background || '') ? background
    : '#c9e6e5';
  ctx.fillRect(0, 0, width, height);
  // Subtle world grid divisions per screen
  ctx.fillStyle = 'rgba(128, 148, 168, 0.22)';
  for (let gx = SCREEN.width; gx < world.width; gx += SCREEN.width) ctx.fillRect(Math.round(gx * sx), 0, 1, height);
  for (let gy = SCREEN.height; gy < world.height; gy += SCREEN.height) ctx.fillRect(0, Math.round(gy * sy), width, 1);
  // Painted tiles
  drawTilemapOverview(ctx, tiles, world, sx, sy);
  // Camera viewport highlight
  ctx.fillStyle = 'rgba(255, 254, 249, 0.28)';
  ctx.fillRect(camera.x * sx, camera.y * sy, camera.width * sx, camera.height * sy);
  for (const o of objects) {
    if (!o.visible) continue;
    if (o.shape === 'rect') {
      ctx.fillStyle = '#295853';
      ctx.fillRect(Math.round((o.x - o.w / 2) * sx), Math.round((o.y - o.h / 2) * sy),
        Math.max(2, Math.round(o.w * sx)), Math.max(2, Math.round(o.h * sy)));
    } else {
      ctx.fillStyle = o.costume === 'coin' ? '#e59a24' : '#3a78e0';
      ctx.fillRect(Math.round(o.x * sx) - 2, Math.round(o.y * sy) - 2, 4, 4);
    }
  }
  ctx.strokeStyle = '#ff9f1c';
  ctx.lineWidth = 2;
  ctx.strokeRect(camera.x * sx + 1, camera.y * sy + 1,
    Math.max(2, camera.width * sx - 2), Math.max(2, camera.height * sy - 2));
}

function drawGrid(ctx, camera, world, step) {
  ctx.save();
  ctx.fillStyle = 'rgba(28, 36, 48, 0.16)';
  const right = Math.min(world.width, camera.x + camera.width), bottom = Math.min(world.height, camera.y + camera.height);
  for (let x = Math.ceil(camera.x / step) * step; x <= right; x += step) ctx.fillRect(x, camera.y, x % (step * 4) ? 0.5 : 1, camera.height);
  for (let y = Math.ceil(camera.y / step) * step; y <= bottom; y += step) ctx.fillRect(camera.x, y, camera.width, y % (step * 4) ? 0.5 : 1);
  ctx.restore();
}

function drawWorld(ctx, { camera, world, objects, tiles, pen, selection }, picture, grid = 0, tileOverlay = null) {
  if (grid) drawGrid(ctx, camera, world, grid);
  if (tiles || tileOverlay) drawTilemap(ctx, tiles, camera, world, tileOverlay);
  if (objects.some(o => o.gravity > 0)) {
    ctx.fillStyle = '#295853';
    ctx.fillRect(camera.x, world.height - 4, camera.width, 4);
    ctx.fillStyle = '#a4ce69';
    ctx.fillRect(camera.x, world.height - 5, camera.width, 2);
    const end = camera.x + camera.width;
    for (let x = Math.floor(camera.x / 16) * 16 + 5; x < end; x += 16) {
      ctx.fillRect(x, world.height - 7, 3, 2);
    }
  }
  if (Array.isArray(pen) && pen.length) {
    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const s of pen) {
      if (!Array.isArray(s) || s.length < 6) continue;
      ctx.strokeStyle = s[4] || '#2459b5';
      ctx.lineWidth = s[5] > 0 ? s[5] : 2;
      ctx.beginPath();
      ctx.moveTo(s[0], s[1]);
      ctx.lineTo(s[2], s[3]);
      ctx.stroke();
    }
    ctx.restore();
  }
  for (const o of objects) {
    if (!o.visible || o.blink) continue;
    // Editor only: a template is drawn as a ghost; the running frame hides it.
    const alpha = (o.template ? 0.4 : 1) * Math.max(0, Math.min(1, 1 - (o.ghost ?? 0) / 100));
    if (alpha <= 0) continue;
    if (alpha < 1) { ctx.save(); ctx.globalAlpha *= alpha; }
    if (o.shape === 'rect') paintRect(ctx, o);
    else paintSprite(ctx, o, picture(o.costume)?.image);
    if (alpha < 1) ctx.restore();
  }
  for (const o of objects) {
    if (o.visible && !o.blink && o.say) paintSpriteSpeech(ctx, o);
  }
  if (selection?.item) {
    // A transient affordance only. No selection outline in a running frame.
    const { item, focus, paper } = selection;
    ctx.save();
    ctx.translate(item.x, item.y);
    ctx.beginPath();
    if (item.shape === 'rect' || (item.scene && item.solid)) {
      const w = item.w ?? 32, h = item.h ?? 32;
      const hw = w / 2 + 2, hh = h / 2 + 2;
      ctx.rect(-hw, -hh, hw * 2, hh * 2);
      ctx.lineWidth = 4;
      ctx.strokeStyle = paper;
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = focus;
      ctx.stroke();
      ctx.fillStyle = focus;
      for (const sx of [-hw, hw]) ctx.fillRect(sx - 3, -4, 6, 8);
      if (item.scene && item.solid) {
        for (const sy of [-hh, hh]) ctx.fillRect(-4, sy - 3, 8, 6);
      }
    } else {
      const r = spriteSize() * (item.scale ?? 1) / 2 + 3;
      ctx.rotate((item.angle ?? 0) * Math.PI / 180);
      for (let i = 0; i < 4; i++) {
        ctx.moveTo(-r + 6, -r);
        ctx.lineTo(-r, -r);
        ctx.lineTo(-r, -r + 6);
        ctx.rotate(Math.PI / 2);
      }
      ctx.lineWidth = 4;
      ctx.strokeStyle = paper;
      ctx.stroke();
      ctx.lineWidth = 2;
      ctx.strokeStyle = focus;
      ctx.stroke();
    }
    ctx.restore();
  }
}

function drawSpeech(ctx, frame, { width: w, height: h }) {
  // Экранный HUD (текст, шкалы, кнопки) от о.худ_*
  paintHudItems(ctx, frame.hud, frame.selection);
  // Облачко надписи от о.суруй(...)
  if (frame.text) {
    ctx.save();
    ctx.font = '600 12.5px "Segoe UI", system-ui, sans-serif';
    const padX = 12;
    const textWidth = Math.min(w - 36, ctx.measureText(frame.text).width);
    const boxW = textWidth + padX * 2;
    const boxH = 28;
    const topLeftHud = frame.hud?.some(it => it.x < 220 && it.y < 48);
    const boxX = 12, boxY = topLeftHud ? h - boxH - 10 : 10;
    ctx.fillStyle = 'rgba(23, 33, 43, 0.88)';
    ctx.beginPath();
    ctx.roundRect(boxX, boxY, boxW, boxH, 5);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.fillText(frame.text, boxX + padX, boxY + boxH / 2 + 0.5, w - 36);
    ctx.restore();
  }
}

export class StageView {
  constructor(canvas, idleText = 'Саҕалыырга «Ыыт» диэни баттаа', picture = () => null) {
    const backdrop = makeBackdrop(SCREEN.width, SCREEN.height);
    this.viewport = new Viewport2D(canvas, SCREEN, {
      background(ctx, { world, camera, background, parallax }) {
        const image = background && picture(background)?.image;
        if (image) drawBackground(ctx, camera, image, world);
        else if (!background || !drawBackdropTheme(ctx, background, camera, world)) {
          if (world.width === SCREEN.width && world.height === SCREEN.height &&
              camera.width === SCREEN.width && camera.height === SCREEN.height) {
            ctx.drawImage(backdrop, 0, 0);
          } else {
            panorama(ctx, camera, world);
          }
        }
        if (parallax?.length) drawParallaxLayers(ctx, parallax, camera, world, picture);
      },
      world: (ctx, frame) => drawWorld(ctx, frame, picture, this.editing ? this.grid : 0, this.editing ? this.tileOverlay : null),
      hud: drawSpeech,
    });
    this.reset(idleText);
  }

  setGrid(step) {
    this.grid = step;
    this.viewport.present(this.state);
  }

  setTileOverlay(overlay) {
    this.tileOverlay = overlay;
    this.viewport.present(this.state);
  }

  previewTiles(tiles) {
    this.state = { ...this.state, tiles: tiles ?? null };
    this.viewport.present(this.state);
  }

  reset(idleText, level = this.preview) {
    this.editing = true;
    this.preview = level;
    this.panned = false;
    this.state = gameFrame({ ...level, text: idleText });
    this.viewport.present(this.state);
  }

  pan(x, y) {
    const { world, camera } = this.state;
    const maxX = Math.max(0, world.width - camera.width);
    const maxY = Math.max(0, world.height - camera.height);
    const nx = Math.round(Math.max(0, Math.min(maxX, x)));
    const ny = Math.round(Math.max(0, Math.min(maxY, y)));
    this.panned = true;
    if (nx === camera.x && ny === camera.y) return false;
    this.state = { ...this.state, camera: { ...camera, x: nx, y: ny } };
    this.viewport.present(this.state);
    return true;
  }

  // Paint drag feedback against a fixed camera without changing the level or
  // writing to Blockly. Recenter from the new blocks only on commit.
  edit(item, colours) {
    if (!item) return this.viewport.present(this.state);
    if (item.hud) {
      const hudItem = item.hud;
      const frame = {
        ...this.state,
        selection: { hud: hudItem, ...colours },
        hud: (this.state.hud ?? []).map(h => h.id === hudItem.id ? { ...h, ...hudItem } : h),
      };
      return this.viewport.present(frame);
    }
    const frame = { ...this.state, selection: { item, ...colours } };
    frame.objects = frame.objects.map(o => o.id === item.id
      ? { ...o, x: item.x, y: item.y, ...(item.w != null && { w: item.w, h: item.h }) } : o);
    this.viewport.present(frame);
  }

  update(frame) {
    this.editing = false;
    this.panned = false;
    this.state = gameFrame(frame);
    this.viewport.present(this.state);
  }
}
