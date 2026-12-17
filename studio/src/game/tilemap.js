// Sparse run-length 2D tilemap shared by scene data, StageView preview/runtime,
// overview minimap and the interactive world editor. Matches Rust `tiles.rs`.
export const TILE_SIZES = [16, 24, 32];
export const MAX_TILES = 8192;

export const TILE_DEFS = [
  { ch: 'g', key: 'tileGrass', solid: true, top: '#8ad45e', fill: '#7c5538', accent: '#5a3b25', map: '#5aa64b' },
  { ch: 'd', key: 'tileDirt', solid: true, top: '#8b6242', fill: '#734d31', accent: '#533520', map: '#734d31' },
  { ch: 's', key: 'tileStone', solid: true, top: '#94a2b3', fill: '#6c7989', accent: '#4c5765', map: '#6c7989' },
  { ch: 'w', key: 'tileWood', solid: true, top: '#c48d53', fill: '#9f6a37', accent: '#6d441f', map: '#9f6a37' },
  { ch: 'i', key: 'tileSnow', solid: true, top: '#f0f8ff', fill: '#9ec5e6', accent: '#6e9ec7', map: '#c7e3f7' },
  { ch: 'b', key: 'tileBrick', solid: true, top: '#c9624c', fill: '#a64734', accent: '#6f2e21', map: '#a64734' },
  { ch: '~', key: 'tileWater', solid: false, top: '#88e0ff', fill: '#2c88c4', accent: '#1d6294', map: '#2c88c4' },
  { ch: 'f', key: 'tileFoliage', solid: false, top: '#9ae072', fill: '#3f8c54', accent: '#27613a', map: '#3f8c54' },
];

export const TILE_BY_CHAR = new Map(TILE_DEFS.map(d => [d.ch, d]));
export const isTileChar = ch => TILE_BY_CHAR.has(ch);
export const isSolidTile = ch => !!TILE_BY_CHAR.get(ch)?.solid;
export const cellKey = (col, row) => col + ',' + row;

export function tileBounds(world, size) {
  return {
    cols: Math.ceil((world?.width ?? 420) / size),
    rows: Math.ceil((world?.height ?? 300) / size),
  };
}

/** Strict parser matching Rust `tiles::TileMap::set`. Throws 'sceneInvalid' on malformed input. */
export function parseTileData(raw, size, world) {
  if (!TILE_SIZES.includes(size) || typeof raw !== 'string') throw new Error('sceneInvalid');
  const cells = new Map();
  const trimmed = raw.trim();
  if (!trimmed) return cells;
  const { cols: maxCols, rows: maxRows } = tileBounds(world, size);
  for (const part of trimmed.split(';')) {
    const seg = part.trim();
    if (!seg) continue;
    const colon = seg.indexOf(':');
    if (colon < 0) throw new Error('sceneInvalid');
    const pos = seg.slice(0, colon);
    const spec = seg.slice(colon + 1);
    const comma = pos.indexOf(',');
    if (comma < 0) throw new Error('sceneInvalid');
    const col = Number(pos.slice(0, comma).trim());
    const row = Number(pos.slice(comma + 1).trim());
    if (!Number.isInteger(col) || !Number.isInteger(row) || col < 0 || row < 0) throw new Error('sceneInvalid');
    const star = spec.indexOf('*');
    const ch = star < 0 ? spec : spec.slice(0, star);
    const count = star < 0 ? 1 : Number(spec.slice(star + 1).trim());
    if (!isTileChar(ch) || !Number.isInteger(count) || count < 1) throw new Error('sceneInvalid');
    if (row >= maxRows || col + count > maxCols) throw new Error('sceneInvalid');
    for (let dc = 0; dc < count; dc++) {
      cells.set(cellKey(col + dc, row), ch);
      if (cells.size > MAX_TILES) throw new Error('sceneInvalid');
    }
  }
  return cells;
}

/** Canonical sparse RLE encoder matching Rust `encode_cells`. */
export function encodeTileCells(cells) {
  if (!cells?.size) return '';
  const entries = [];
  for (const [k, ch] of cells) {
    const [col, row] = k.split(',').map(Number);
    entries.push({ col, row, ch });
  }
  entries.sort((a, b) => a.row - b.row || a.col - b.col);
  const runs = [];
  for (let i = 0; i < entries.length;) {
    const { col, row, ch } = entries[i];
    let count = 1;
    while (i + count < entries.length &&
        entries[i + count].row === row &&
        entries[i + count].col === col + count &&
        entries[i + count].ch === ch) {
      count++;
    }
    runs.push(count > 1 ? `${col},${row}:${ch}*${count}` : `${col},${row}:${ch}`);
    i += count;
  }
  return runs.join(';');
}

/** Greedy 2D maximal rectangle merging matching Rust `merge_solid_rects`. */
export function mergeSolidTileRects(cells, size, world) {
  if (!cells?.size) return [];
  const pending = new Set();
  const rowsCols = [];
  for (const [k, ch] of cells) {
    if (!isSolidTile(ch)) continue;
    pending.add(k);
    const [col, row] = k.split(',').map(Number);
    rowsCols.push({ col, row });
  }
  rowsCols.sort((a, b) => a.row - b.row || a.col - b.col);
  const rects = [];
  const ww = world?.width ?? 420, wh = world?.height ?? 300;
  for (const { col, row } of rowsCols) {
    if (!pending.has(cellKey(col, row))) continue;
    let w = 1;
    while (pending.has(cellKey(col + w, row))) w++;
    let h = 1;
    outer: while (true) {
      for (let dc = 0; dc < w; dc++) {
        if (!pending.has(cellKey(col + dc, row + h))) break outer;
      }
      h++;
    }
    for (let dr = 0; dr < h; dr++) {
      for (let dc = 0; dc < w; dc++) pending.delete(cellKey(col + dc, row + dr));
    }
    const x = col * size, y = row * size;
    const width = Math.min(w * size, Math.max(0, ww - x));
    const height = Math.min(h * size, Math.max(0, wh - y));
    if (width > 0 && height > 0) rects.push({ x, y, width, height });
  }
  return rects;
}

/** Drop any cells that would fall outside a resized world. */
export function clipTilemapToWorld(tiles, world) {
  if (!tiles?.data || !TILE_SIZES.includes(tiles.size)) return undefined;
  const { cols: maxCols, rows: maxRows } = tileBounds(world, tiles.size);
  const kept = new Map();
  for (const part of tiles.data.split(';')) {
    const seg = part.trim();
    if (!seg) continue;
    const colon = seg.indexOf(':');
    if (colon < 0) continue;
    const [col, row] = seg.slice(0, colon).split(',').map(Number);
    const spec = seg.slice(colon + 1);
    const star = spec.indexOf('*');
    const ch = star < 0 ? spec : spec.slice(0, star);
    const count = star < 0 ? 1 : Number(spec.slice(star + 1));
    if (!isTileChar(ch) || !Number.isInteger(col) || !Number.isInteger(row) || !Number.isInteger(count)) continue;
    if (row < 0 || row >= maxRows) continue;
    for (let dc = 0; dc < count; dc++) {
      const c = col + dc;
      if (c >= 0 && c < maxCols) kept.set(cellKey(c, row), ch);
    }
  }
  const data = encodeTileCells(kept);
  return data ? { size: tiles.size, data } : undefined;
}

// Small per-data cache so StageView renders at 60 FPS without reparsing on every frame.
let cachedKey = '', cachedCells = null, cachedRects = null;
function decoded(tiles, world) {
  const key = `${tiles.size}|${world?.width ?? 0}x${world?.height ?? 0}|${tiles.data}`;
  if (key === cachedKey && cachedCells) return { cells: cachedCells, rects: cachedRects };
  try {
    const cells = parseTileData(tiles.data, tiles.size, world);
    cachedKey = key;
    cachedCells = cells;
    cachedRects = null;
    return { cells, rects: null };
  } catch {
    return { cells: null, rects: null };
  }
}

export function drawTileCell(ctx, ch, x, y, s, cells = null, col = 0, row = 0) {
  const def = TILE_BY_CHAR.get(ch);
  if (!def) return;
  const hasAbove = cells ? cells.get(cellKey(col, row - 1)) === ch : false;
  if (ch === 'g') {
    ctx.fillStyle = def.fill;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = def.accent;
    ctx.fillRect(x + 2, y + Math.round(s * 0.58), Math.max(2, Math.round(s * 0.2)), Math.max(2, Math.round(s * 0.16)));
    ctx.fillRect(x + Math.round(s * 0.62), y + Math.round(s * 0.72), Math.max(2, Math.round(s * 0.22)), Math.max(2, Math.round(s * 0.14)));
    ctx.fillStyle = '#4f9c42';
    ctx.fillRect(x, y, s, Math.max(4, Math.round(s * 0.3)));
    ctx.fillStyle = def.top;
    ctx.fillRect(x, y, s, Math.max(2, Math.round(s * 0.18)));
    if (!hasAbove) {
      for (let gx = 2; gx < s - 3; gx += 6) ctx.fillRect(x + gx, y - 2, 2, 2);
    }
    return;
  }
  if (ch === 'd') {
    ctx.fillStyle = def.fill;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = def.top;
    ctx.fillRect(x + 3, y + 3, Math.max(2, Math.round(s * 0.2)), Math.max(2, Math.round(s * 0.14)));
    ctx.fillStyle = def.accent;
    ctx.fillRect(x + Math.round(s * 0.55), y + Math.round(s * 0.45), Math.max(2, Math.round(s * 0.24)), Math.max(2, Math.round(s * 0.18)));
    ctx.fillRect(x + Math.round(s * 0.18), y + Math.round(s * 0.74), Math.max(2, Math.round(s * 0.2)), Math.max(2, Math.round(s * 0.14)));
    return;
  }
  if (ch === 's') {
    ctx.fillStyle = def.fill;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = def.top;
    ctx.fillRect(x + 1, y + 1, s - 2, 2);
    ctx.fillStyle = def.accent;
    ctx.fillRect(x, y + Math.floor(s / 2), s, 1);
    ctx.fillRect(x + Math.floor(s / 2), y, 1, Math.floor(s / 2));
    ctx.fillRect(x + Math.floor(s / 4), y + Math.floor(s / 2), 1, Math.ceil(s / 2));
    ctx.fillRect(x, y + s - 2, s, 2);
    return;
  }
  if (ch === 'w') {
    ctx.fillStyle = def.fill;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = def.top;
    ctx.fillRect(x, y, s, 2);
    ctx.fillRect(x, y + Math.floor(s / 2), s, 2);
    ctx.fillStyle = def.accent;
    ctx.fillRect(x, y + Math.floor(s / 2) - 1, s, 1);
    ctx.fillRect(x, y + s - 1, s, 1);
    ctx.fillRect(x + Math.round(s * 0.35), y + 1, 1, Math.floor(s / 2) - 2);
    ctx.fillRect(x + Math.round(s * 0.72), y + Math.floor(s / 2) + 1, 1, Math.ceil(s / 2) - 2);
    return;
  }
  if (ch === 'i') {
    ctx.fillStyle = def.fill;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = def.accent;
    ctx.fillRect(x, y + s - 3, s, 3);
    ctx.fillStyle = def.top;
    ctx.fillRect(x, y, s, Math.max(4, Math.round(s * 0.34)));
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x + 2, y + 2, Math.round(s * 0.38), 2);
    ctx.fillRect(x + Math.round(s * 0.52), y + Math.round(s * 0.5), Math.round(s * 0.25), 2);
    return;
  }
  if (ch === 'b') {
    ctx.fillStyle = def.fill;
    ctx.fillRect(x, y, s, s);
    ctx.fillStyle = def.top;
    ctx.fillRect(x + 1, y + 1, Math.floor(s / 2) - 2, Math.floor(s / 2) - 2);
    ctx.fillRect(x + Math.floor(s / 2) + 1, y + 1, Math.ceil(s / 2) - 2, Math.floor(s / 2) - 2);
    ctx.fillStyle = def.accent;
    ctx.fillRect(x, y + Math.floor(s / 2), s, 1);
    ctx.fillRect(x, y + s - 1, s, 1);
    ctx.fillRect(x + Math.floor(s / 2), y, 1, Math.floor(s / 2));
    ctx.fillRect(x + Math.floor(s / 4), y + Math.floor(s / 2), 1, Math.ceil(s / 2));
    ctx.fillRect(x + Math.floor(s * 0.75), y + Math.floor(s / 2), 1, Math.ceil(s / 2));
    return;
  }
  if (ch === '~') {
    ctx.save();
    ctx.globalAlpha *= 0.78;
    ctx.fillStyle = def.fill;
    ctx.fillRect(x, y + (hasAbove ? 0 : 2), s, s - (hasAbove ? 0 : 2));
    ctx.fillStyle = def.accent;
    ctx.fillRect(x, y + Math.round(s * 0.65), s, Math.round(s * 0.35));
    if (!hasAbove) {
      ctx.fillStyle = def.top;
      ctx.fillRect(x, y + 2, s, 2);
      ctx.fillRect(x + 2, y + 1, Math.round(s * 0.35), 2);
      ctx.fillRect(x + Math.round(s * 0.56), y + 1, Math.round(s * 0.32), 2);
    } else {
      ctx.fillStyle = 'rgba(136, 224, 255, 0.35)';
      ctx.fillRect(x + 3, y + Math.round(s * 0.35), Math.round(s * 0.4), 2);
    }
    ctx.restore();
    return;
  }
  if (ch === 'f') {
    const r = Math.max(4, Math.round(s * 0.32));
    ctx.fillStyle = def.accent;
    ctx.beginPath();
    ctx.arc(x + s * 0.5, y + s * 0.64, r * 1.15, 0, Math.PI * 2);
    ctx.arc(x + s * 0.28, y + s * 0.72, r * 0.85, 0, Math.PI * 2);
    ctx.arc(x + s * 0.74, y + s * 0.72, r * 0.85, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = def.fill;
    ctx.beginPath();
    ctx.arc(x + s * 0.5, y + s * 0.56, r * 1.05, 0, Math.PI * 2);
    ctx.arc(x + s * 0.3, y + s * 0.64, r * 0.75, 0, Math.PI * 2);
    ctx.arc(x + s * 0.7, y + s * 0.64, r * 0.75, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = def.top;
    ctx.beginPath();
    ctx.arc(x + s * 0.44, y + s * 0.46, r * 0.52, 0, Math.PI * 2);
    ctx.arc(x + s * 0.64, y + s * 0.52, r * 0.36, 0, Math.PI * 2);
    ctx.fill();
  }
}

export function drawTilemap(ctx, tiles, camera, world, overlay = null) {
  const s = tiles?.size || overlay?.size || 24;
  if (tiles?.size && tiles?.data) {
    const { cells } = decoded(tiles, world);
    if (cells?.size) {
      const c0 = Math.max(0, Math.floor(camera.x / s) - 1);
      const c1 = Math.ceil((camera.x + camera.width) / s);
      const r0 = Math.max(0, Math.floor(camera.y / s) - 1);
      const r1 = Math.ceil((camera.y + camera.height) / s);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          const ch = cells.get(cellKey(c, r));
          if (ch) drawTileCell(ctx, ch, c * s, r * s, s, cells, c, r);
        }
      }
      if (overlay?.showCollisions) {
        if (!cachedRects) cachedRects = mergeSolidTileRects(cells, s, world);
        ctx.save();
        ctx.strokeStyle = '#ff9f1c';
        ctx.fillStyle = 'rgba(255, 159, 28, 0.14)';
        ctx.lineWidth = 1.5;
        ctx.setLineDash([4, 3]);
        for (const rect of cachedRects) {
          if (rect.x + rect.width < camera.x || rect.x > camera.x + camera.width ||
              rect.y + rect.height < camera.y || rect.y > camera.y + camera.height) continue;
          ctx.fillRect(rect.x, rect.y, rect.width, rect.height);
          ctx.strokeRect(rect.x + 0.75, rect.y + 0.75, Math.max(1, rect.width - 1.5), Math.max(1, rect.height - 1.5));
        }
        ctx.restore();
      }
    }
  }
  if (overlay?.active) {
    // Subtle tile grid when tile brush/eraser is armed.
    ctx.save();
    ctx.strokeStyle = 'rgba(28, 36, 48, 0.16)';
    ctx.lineWidth = 1;
    const x0 = Math.floor(camera.x / s) * s, x1 = Math.min(world.width, camera.x + camera.width);
    const y0 = Math.floor(camera.y / s) * s, y1 = Math.min(world.height, camera.y + camera.height);
    ctx.beginPath();
    for (let x = x0; x <= x1; x += s) { ctx.moveTo(x + 0.5, camera.y); ctx.lineTo(x + 0.5, y1); }
    for (let y = y0; y <= y1; y += s) { ctx.moveTo(camera.x, y + 0.5); ctx.lineTo(x1, y + 0.5); }
    ctx.stroke();
    if (overlay.hover) {
      const { col, row } = overlay.hover;
      const hx = col * s, hy = row * s;
      if (overlay.tool === 'brush' && overlay.kind) {
        ctx.save();
        ctx.globalAlpha = 0.55;
        drawTileCell(ctx, overlay.kind, hx, hy, s);
        ctx.restore();
      }
      ctx.strokeStyle = overlay.tool === 'erase' ? '#e5484d' : '#1b7f79';
      ctx.lineWidth = 2;
      ctx.strokeRect(hx + 1, hy + 1, s - 2, s - 2);
    }
    ctx.restore();
  }
}

export function drawTilemapOverview(ctx, tiles, world, sx, sy) {
  if (!tiles?.size || !tiles?.data) return;
  const { cells } = decoded(tiles, world);
  if (!cells?.size) return;
  const s = tiles.size;
  const tw = Math.max(1.5, s * sx), th = Math.max(1.5, s * sy);
  for (const [k, ch] of cells) {
    const def = TILE_BY_CHAR.get(ch);
    if (!def) continue;
    const [col, row] = k.split(',').map(Number);
    ctx.fillStyle = def.map;
    ctx.fillRect(col * s * sx, row * s * sy, tw, th);
  }
}
