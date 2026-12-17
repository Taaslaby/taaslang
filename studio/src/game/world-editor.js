import { worldPoint } from '../render/viewport.js';
import { assetsFor } from '../blockly/asset-fields.js';
import { MAX_PARALLAX, PARALLAX_KINDS } from '../render/background.js';
import { SCREEN } from './frame.js';
import { sceneOf, setScene } from './scene-store.js';
import {
  cellKey, clipTilemapToWorld, drawTileCell, encodeTileCells, mergeSolidTileRects,
  parseTileData, TILE_DEFS, TILE_SIZES, tileBounds,
} from './tilemap.js';

const PARALLAX_PRESETS = {
  'хайалар': { key: 'parallaxMountains', speed: 0.2, color: '#4b7288', y: 62, opacity: 88 },
  'сыырдар': { key: 'parallaxHills', speed: 0.35, color: '#4e8a6b', y: 72, opacity: 92 },
  'ойуур': { key: 'parallaxTrees', speed: 0.52, color: '#2b5e4c', y: 76, opacity: 96 },
  'былыттар': { key: 'parallaxClouds', speed: 0.14, color: '#ffffff', y: 26, opacity: 78 },
  'куорат': { key: 'parallaxCity', speed: 0.3, color: '#394661', y: 72, opacity: 92 },
  'сулустар': { key: 'parallaxStars', speed: 0.08, color: '#fff6d6', y: 65, opacity: 90 },
};

const WORLD_PRESETS = [
  ['1×1', 420, 300],
  ['2×1', 840, 300],
  ['3×1', 1260, 300],
  ['4×1', 1680, 300],
  ['2×2', 840, 600],
  ['4×2', 1680, 600],
];

const el = (tag, cls, text) => {
  const node = document.createElement(tag);
  if (cls) node.className = cls;
  if (text != null) node.textContent = text;
  return node;
};

/** Interactive 2D world editor: tilemap brush/eraser with auto-collision preview,
 *  parallax layers and world/camera overview presets. Every edit commits one
 *  undoable change to `scene` via `setScene`. */
export function mountWorldEditor({ B, workspace, stage, canvas, t }) {
  const toggleBtn = document.getElementById('btn-world-editor');
  const host = document.getElementById('world-editor');
  const worldInfo = document.getElementById('world-info');
  if (!toggleBtn || !host) {
    return {
      capturesPointer: () => false,
      refresh() {},
      translate() {},
      running() {},
      open: () => false,
    };
  }

  let open = false;
  let playing = false;
  let allowed = true;
  let activeTab = 'tiles'; // 'tiles' | 'parallax' | 'world'
  let tool = 'select'; // 'select' | 'brush' | 'erase'
  let brushKind = 'g';
  let tileSize = 24;
  let showCollisions = true;
  let hoverCell = null;
  let stroke = null; // { pointerId, erase, cells, size, world, last, changed }

  const canPaint = () => open && !playing && allowed && (tool === 'brush' || tool === 'erase');

  const writeScene = next => {
    try { return setScene(B, workspace, next); } catch { return false; }
  };

  function currentCells(scene) {
    const size = scene.tiles?.size || tileSize;
    if (!scene.tiles?.data) return { size, cells: new Map() };
    try {
      return { size, cells: parseTileData(scene.tiles.data, size, scene.world) };
    } catch {
      return { size, cells: new Map() };
    }
  }

  function syncOverlay() {
    if (!stage.tileOverlay) return;
    if (!open || playing || !allowed) {
      stage.tileOverlay(null);
      canvas.removeAttribute('data-tile-tool');
      return;
    }
    const scene = sceneOf(workspace);
    const active = tool === 'brush' || tool === 'erase';
    canvas.dataset.tileTool = active ? tool : '';
    if (!active) canvas.removeAttribute('data-tile-tool');
    stage.tileOverlay({
      active,
      tool,
      kind: brushKind,
      size: scene.tiles?.size || tileSize,
      showCollisions: showCollisions && activeTab === 'tiles',
      hover: active ? hoverCell : null,
    });
  }

  function syncWorldInfoVisibility() {
    if (!worldInfo) return;
    worldInfo.dataset.forceOpen = open && !playing ? '1' : '';
    stage.syncOverview?.();
  }

  function setOpen(next) {
    open = !!next && !playing && allowed;
    host.hidden = !open;
    toggleBtn.setAttribute('aria-expanded', String(open));
    toggleBtn.setAttribute('aria-pressed', String(open));
    if (!open) {
      tool = 'select';
      hoverCell = null;
    }
    syncOverlay();
    syncWorldInfoVisibility();
    if (open) renderPanel();
  }

  toggleBtn.addEventListener('click', () => {
    if (playing || !allowed) return;
    setOpen(!open);
  });

  // ---------- Canvas tile painting (with Bresenham line interpolation) ----------
  function cellFromEvent(event) {
    const frame = stage.state();
    const p = worldPoint(event, canvas.getBoundingClientRect(), canvas, SCREEN, frame.camera);
    if (!p?.inside) return null;
    const scene = sceneOf(workspace);
    const size = stroke?.size ?? scene.tiles?.size ?? tileSize;
    const { cols, rows } = tileBounds(scene.world, size);
    const col = Math.floor(p.x / size);
    const row = Math.floor(p.y / size);
    if (col < 0 || row < 0 || col >= cols || row >= rows) return null;
    return { col, row };
  }

  function applyCell(s, col, row) {
    const key = cellKey(col, row);
    const prev = s.cells.get(key);
    if (s.erase) {
      if (prev === undefined) return false;
      s.cells.delete(key);
      return true;
    }
    if (prev === brushKind) return false;
    s.cells.set(key, brushKind);
    return true;
  }

  function paintLine(s, a, b) {
    let x0 = a.col, y0 = a.row, x1 = b.col, y1 = b.row;
    const dx = Math.abs(x1 - x0), sx = x0 < x1 ? 1 : -1;
    const dy = -Math.abs(y1 - y0), sy = y0 < y1 ? 1 : -1;
    let err = dx + dy, mutated = false;
    while (true) {
      if (applyCell(s, x0, y0)) mutated = true;
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
    return mutated;
  }

  function previewStroke() {
    if (!stroke) return;
    const data = encodeTileCells(stroke.cells);
    stage.previewTiles?.(data ? { size: stroke.size, data } : null);
  }

  function finishStroke(commit) {
    const s = stroke;
    stroke = null;
    if (!s) return;
    if (canvas.hasPointerCapture?.(s.pointerId)) canvas.releasePointerCapture(s.pointerId);
    if (!commit || !s.changed) {
      stage.previewTiles?.(sceneOf(workspace).tiles ?? null);
      return;
    }
    const scene = sceneOf(workspace);
    const data = encodeTileCells(s.cells);
    const next = { ...scene };
    if (data) next.tiles = { size: s.size, data };
    else delete next.tiles;
    if (!writeScene(next)) stage.previewTiles?.(scene.tiles ?? null);
    renderPanel();
  }

  canvas.addEventListener('contextmenu', event => {
    if (canPaint()) event.preventDefault();
  });

  canvas.addEventListener('pointerdown', event => {
    if (!canPaint() || !event.isPrimary) return;
    if (event.button !== 0 && event.button !== 2) return;
    const cell = cellFromEvent(event);
    if (!cell) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    canvas.focus({ preventScroll: true });
    const scene = sceneOf(workspace);
    const { size, cells } = currentCells(scene);
    const erase = tool === 'erase' || event.button === 2;
    stroke = {
      pointerId: event.pointerId, erase, cells: new Map(cells), size,
      world: scene.world, last: cell, changed: false,
    };
    canvas.setPointerCapture?.(event.pointerId);
    if (applyCell(stroke, cell.col, cell.row)) {
      stroke.changed = true;
      previewStroke();
    }
  }, true);

  canvas.addEventListener('pointermove', event => {
    if (!canPaint()) return;
    const cell = cellFromEvent(event);
    if (!cell) {
      if (hoverCell) { hoverCell = null; syncOverlay(); }
      return;
    }
    if (!hoverCell || hoverCell.col !== cell.col || hoverCell.row !== cell.row) {
      hoverCell = cell;
      if (!stroke) syncOverlay();
    }
    if (stroke && stroke.pointerId === event.pointerId) {
      event.preventDefault();
      if (paintLine(stroke, stroke.last, cell)) {
        stroke.changed = true;
        previewStroke();
      }
      stroke.last = cell;
    }
  });

  canvas.addEventListener('pointerleave', () => {
    if (hoverCell && !stroke) { hoverCell = null; syncOverlay(); }
  });

  canvas.addEventListener('pointerup', event => {
    if (stroke && stroke.pointerId === event.pointerId) finishStroke(true);
  });
  for (const type of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(type, event => {
      if (stroke && stroke.pointerId === event.pointerId) finishStroke(false);
    });
  }

  // ---------- Panel UI ----------
  const head = el('div', 'we-head');
  const tabs = el('div', 'we-tabs');
  tabs.setAttribute('role', 'tablist');
  const tabBtns = {};
  for (const [id, key] of [['tiles', 'worldTabTiles'], ['parallax', 'worldTabParallax'], ['world', 'worldTabSize']]) {
    const b = el('button', 'ui-btn ui-btn--compact ui-btn--quiet we-tab');
    b.type = 'button';
    b.role = 'tab';
    b.dataset.weTab = id;
    b.onclick = () => {
      activeTab = id;
      if (id !== 'tiles' && tool !== 'select') tool = 'select';
      renderPanel();
      syncOverlay();
    };
    tabBtns[id] = { btn: b, key };
    tabs.append(b);
  }
  const closeBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet we-close', '×');
  closeBtn.type = 'button';
  closeBtn.onclick = () => setOpen(false);
  head.append(tabs, closeBtn);

  const body = el('div', 'we-body');
  host.replaceChildren(head, body);

  function renderTilesTab(scene) {
    const { size, cells } = currentCells(scene);
    tileSize = size;
    const rects = mergeSolidTileRects(cells, size, scene.world);

    const bar = el('div', 'we-row');
    const modeGroup = el('div', 'we-seg');
    modeGroup.setAttribute('role', 'group');
    for (const [id, icon, key] of [
      ['select', '↖', 'worldToolSelect'],
      ['brush', '🖌', 'worldToolBrush'],
      ['erase', '⌫', 'worldToolErase'],
    ]) {
      const b = el('button', 'ui-btn ui-btn--compact ui-btn--quiet' + (tool === id ? ' is-active' : ''));
      b.type = 'button';
      b.dataset.tileTool = id;
      b.setAttribute('aria-pressed', String(tool === id));
      b.textContent = icon + ' ' + t(key);
      b.onclick = () => { tool = id; renderPanel(); syncOverlay(); };
      modeGroup.append(b);
    }

    const sizeSel = el('select', 'ui-input ui-input--compact we-size');
    sizeSel.setAttribute('aria-label', t('worldTileSize'));
    for (const s of TILE_SIZES) {
      const opt = new Option(s + ' px', String(s));
      sizeSel.append(opt);
    }
    sizeSel.value = String(size);
    sizeSel.onchange = () => {
      const nextSize = Number(sizeSel.value);
      if (!TILE_SIZES.includes(nextSize)) return;
      tileSize = nextSize;
      if (scene.tiles?.data) {
        const clipped = clipTilemapToWorld({ size: nextSize, data: scene.tiles.data }, scene.world);
        const next = { ...scene };
        if (clipped) next.tiles = clipped;
        else delete next.tiles;
        writeScene(next);
      }
      renderPanel();
      syncOverlay();
    };

    const colBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet ui-btn--toggle');
    colBtn.type = 'button';
    colBtn.dataset.tileCollisions = '1';
    colBtn.setAttribute('aria-pressed', String(showCollisions));
    colBtn.textContent = t('worldCollisions');
    colBtn.onclick = () => { showCollisions = !showCollisions; renderPanel(); syncOverlay(); };

    const clearBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet');
    clearBtn.type = 'button';
    clearBtn.dataset.tileClear = '1';
    clearBtn.textContent = t('worldTileClear');
    clearBtn.disabled = cells.size === 0;
    clearBtn.onclick = () => {
      if (!scene.tiles) return;
      const next = { ...scene };
      delete next.tiles;
      writeScene(next);
      renderPanel();
      syncOverlay();
    };

    bar.append(modeGroup, sizeSel, colBtn, clearBtn);

    const palette = el('div', 'we-palette');
    palette.setAttribute('role', 'group');
    palette.setAttribute('aria-label', t('worldTabTiles'));
    for (const def of TILE_DEFS) {
      const b = el('button', 'we-swatch' + (brushKind === def.ch && tool === 'brush' ? ' is-active' : ''));
      b.type = 'button';
      b.dataset.tileKind = def.ch;
      b.setAttribute('aria-pressed', String(brushKind === def.ch && tool === 'brush'));
      b.title = t(def.key) + ' · ' + t(def.solid ? 'worldTileSolid' : 'worldTileDeco');
      const preview = document.createElement('canvas');
      preview.width = preview.height = 20;
      preview.setAttribute('aria-hidden', 'true');
      drawTileCell(preview.getContext('2d'), def.ch, 0, 0, 20);
      const label = el('span', 'we-swatch-lbl', t(def.key));
      const tag = el('small', 'we-swatch-tag' + (def.solid ? ' is-solid' : ''), def.solid ? '■' : '○');
      b.append(preview, label, tag);
      b.onclick = () => {
        brushKind = def.ch;
        tool = 'brush';
        renderPanel();
        syncOverlay();
      };
      palette.append(b);
    }

    const stat = el('div', 'we-stat');
    stat.dataset.tileStats = '1';
    stat.textContent = `${cells.size} ${t('worldStatTiles')} · ${rects.length} ${t('worldStatCollisions')} · ${t('worldTileHint')}`;
    body.replaceChildren(bar, palette, stat);
  }

  function renderParallaxTab(scene) {
    const layers = scene.parallax ?? [];
    const pngs = assetsFor(workspace)?.records ?? [];
    const addBar = el('div', 'we-row we-parallax-add');
    for (const kind of PARALLAX_KINDS) {
      const preset = PARALLAX_PRESETS[kind];
      const b = el('button', 'ui-btn ui-btn--compact ui-btn--quiet');
      b.type = 'button';
      b.dataset.parallaxAdd = kind;
      b.disabled = layers.length >= MAX_PARALLAX;
      b.textContent = '+ ' + t(preset.key);
      b.onclick = () => {
        if (layers.length >= MAX_PARALLAX) return;
        const nextLayer = { kind, speed: preset.speed, color: preset.color, y: preset.y, opacity: preset.opacity };
        writeScene({ ...scene, parallax: [...layers, nextLayer] });
        renderPanel();
      };
      addBar.append(b);
    }
    if (pngs.length) {
      const sel = el('select', 'ui-input ui-input--compact');
      sel.disabled = layers.length >= MAX_PARALLAX;
      sel.append(new Option('+ PNG…', ''));
      for (const rec of pngs) sel.append(new Option('PNG · ' + rec.name, rec.id));
      sel.onchange = () => {
        const id = sel.value;
        sel.value = '';
        if (!id || layers.length >= MAX_PARALLAX) return;
        writeScene({ ...scene, parallax: [...layers, { kind: id, speed: 0.3, color: '#ffffff', y: 60, opacity: 100 }] });
        renderPanel();
      };
      addBar.append(sel);
    }

    const list = el('div', 'we-parallax-list');
    if (!layers.length) {
      list.append(el('p', 'we-empty', t('worldParallaxEmpty')));
    } else {
      layers.forEach((layer, idx) => {
        const row = el('div', 'we-parallax-row');
        row.dataset.parallaxIndex = String(idx);

        const kindSel = el('select', 'ui-input ui-input--compact');
        for (const k of PARALLAX_KINDS) kindSel.append(new Option(t(PARALLAX_PRESETS[k].key), k));
        for (const rec of pngs) kindSel.append(new Option('PNG · ' + rec.name, rec.id));
        kindSel.value = layer.kind;
        kindSel.onchange = () => updateLayer(idx, { kind: kindSel.value });

        const color = el('input', 'we-color');
        color.type = 'color';
        color.value = layer.color;
        color.title = t('hudColor');
        color.hidden = layer.kind.startsWith('png_');
        color.onchange = () => updateLayer(idx, { color: color.value.toLowerCase() });

        const speedWrap = el('label', 'we-slider');
        const speedVal = el('span', '', `${t('worldParallaxSpeed')} ${layer.speed.toFixed(2)}`);
        const speed = el('input');
        speed.type = 'range'; speed.min = '0'; speed.max = '1.5'; speed.step = '0.05';
        speed.value = String(layer.speed);
        speed.oninput = () => { speedVal.textContent = `${t('worldParallaxSpeed')} ${Number(speed.value).toFixed(2)}`; };
        speed.onchange = () => updateLayer(idx, { speed: Math.round(Number(speed.value) * 100) / 100 });
        speedWrap.append(speedVal, speed);

        const yWrap = el('label', 'we-slider');
        const yVal = el('span', '', `Y ${Math.round(layer.y)}%`);
        const yIn = el('input');
        yIn.type = 'range'; yIn.min = '10'; yIn.max = '95'; yIn.step = '2';
        yIn.value = String(Math.round(layer.y));
        yIn.oninput = () => { yVal.textContent = `Y ${yIn.value}%`; };
        yIn.onchange = () => updateLayer(idx, { y: Number(yIn.value) });
        yWrap.append(yVal, yIn);

        const opWrap = el('label', 'we-slider');
        const opVal = el('span', '', `${Math.round(layer.opacity)}%`);
        const opIn = el('input');
        opIn.type = 'range'; opIn.min = '15'; opIn.max = '100'; opIn.step = '5';
        opIn.value = String(Math.round(layer.opacity));
        opIn.oninput = () => { opVal.textContent = `${opIn.value}%`; };
        opIn.onchange = () => updateLayer(idx, { opacity: Number(opIn.value) });
        opWrap.append(opVal, opIn);

        const upBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet', '↑');
        upBtn.type = 'button';
        upBtn.disabled = idx === 0;
        upBtn.onclick = () => moveLayer(idx, idx - 1);

        const delBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet', '×');
        delBtn.type = 'button';
        delBtn.dataset.parallaxRemove = String(idx);
        delBtn.setAttribute('aria-label', t('shortDelete'));
        delBtn.onclick = () => {
          const rest = layers.filter((_, i) => i !== idx);
          const next = { ...scene };
          if (rest.length) next.parallax = rest;
          else delete next.parallax;
          writeScene(next);
          renderPanel();
        };

        row.append(kindSel, color, speedWrap, yWrap, opWrap, upBtn, delBtn);
        list.append(row);
      });
    }

    function updateLayer(idx, patch) {
      const cur = sceneOf(workspace);
      const next = (cur.parallax ?? []).map((l, i) => i === idx ? { ...l, ...patch } : l);
      writeScene({ ...cur, parallax: next });
      renderPanel();
    }
    function moveLayer(from, to) {
      const cur = sceneOf(workspace);
      const arr = [...(cur.parallax ?? [])];
      const [moved] = arr.splice(from, 1);
      arr.splice(to, 0, moved);
      writeScene({ ...cur, parallax: arr });
      renderPanel();
    }

    body.replaceChildren(addBar, list);
  }

  function renderWorldTab(scene) {
    const row = el('div', 'we-row');
    for (const [label, ww, wh] of WORLD_PRESETS) {
      const active = scene.world.width === ww && scene.world.height === wh;
      const b = el('button', 'ui-btn ui-btn--compact ui-btn--quiet' + (active ? ' is-active' : ''));
      b.type = 'button';
      b.dataset.worldPreset = `${ww}x${wh}`;
      b.setAttribute('aria-pressed', String(active));
      b.textContent = `${label} (${ww}×${wh})`;
      b.onclick = () => {
        const cur = sceneOf(workspace);
        const world = { width: ww, height: wh };
        const clipped = clipTilemapToWorld(cur.tiles, world);
        const nodes = cur.nodes.map(n => ({
          ...n,
          x: Math.max(12, Math.min(ww - 12, n.x)),
          y: Math.max(12, Math.min(wh - 12, n.y)),
        }));
        const next = {
          ...cur,
          world,
          camera: { ...cur.camera, width: Math.min(cur.camera.width, ww), height: Math.min(cur.camera.height, wh) },
          nodes,
        };
        if (clipped) next.tiles = clipped;
        else delete next.tiles;
        writeScene(next);
        renderPanel();
        syncWorldInfoVisibility();
      };
      row.append(b);
    }

    const camRow = el('div', 'we-row');
    const homeBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet', '⏮ 0, 0');
    homeBtn.type = 'button';
    homeBtn.onclick = () => stage.pan?.(0, 0);

    const centerBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet', '⌖ ' + t('worldCenterCamera'));
    centerBtn.type = 'button';
    centerBtn.onclick = () => {
      const cur = sceneOf(workspace);
      const target = cur.nodes.find(n => n.id === cur.camera.follow) ?? cur.nodes[0];
      if (target) stage.pan?.(target.x - cur.camera.width / 2, target.y - cur.camera.height / 2);
      else stage.pan?.((cur.world.width - cur.camera.width) / 2, (cur.world.height - cur.camera.height) / 2);
    };

    const hint = el('span', 'we-stat', t('worldOverviewHint'));
    camRow.append(homeBtn, centerBtn, hint);
    body.replaceChildren(row, camRow);
  }

  function renderPanel() {
    for (const [id, { btn, key }] of Object.entries(tabBtns)) {
      btn.textContent = t(key);
      btn.classList.toggle('is-active', activeTab === id);
      btn.setAttribute('aria-selected', String(activeTab === id));
    }
    closeBtn.title = t('action.close');
    closeBtn.setAttribute('aria-label', t('action.close'));
    if (!open) return;
    const scene = sceneOf(workspace);
    if (activeTab === 'tiles') renderTilesTab(scene);
    else if (activeTab === 'parallax') renderParallaxTab(scene);
    else renderWorldTab(scene);
  }

  function translate() {
    toggleBtn.textContent = t('worldEditorBtn');
    toggleBtn.title = t('worldEditorHint');
    toggleBtn.setAttribute('aria-label', t('worldEditorHint'));
    renderPanel();
  }
  translate();

  return {
    capturesPointer: canPaint,
    open: () => open,
    refresh(canEditScene = true) {
      allowed = !!canEditScene;
      toggleBtn.hidden = !allowed;
      toggleBtn.disabled = playing || !allowed;
      if (!allowed && open) setOpen(false);
      else if (open) { renderPanel(); syncOverlay(); syncWorldInfoVisibility(); }
    },
    running(on) {
      playing = !!on;
      toggleBtn.disabled = playing || !allowed;
      if (playing && stroke) finishStroke(false);
      if (playing && open) {
        host.hidden = true;
        tool = 'select';
        hoverCell = null;
        syncOverlay();
        syncWorldInfoVisibility();
      } else if (!playing && open && allowed) {
        host.hidden = false;
        renderPanel();
        syncOverlay();
        syncWorldInfoVisibility();
      }
    },
    translate,
  };
}
