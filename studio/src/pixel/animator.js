import { PixelDocument, flatten, newArt } from './document.js';
import { exportPng, importPng } from './codec.js';
import { fromBase64 } from '../project/png.js';
import { paintPixels } from '../project/pixel-grid.js';
import { download } from '../ui/download.js';
import { MAX_FRAMES, MIN_FRAME_MS, MAX_FRAME_MS } from '../project/media-registry.js';
import { el } from './view.js';

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, Math.round(n)));

function cloneArt(art) {
  return {
    width: art.width,
    height: art.height,
    active: art.active,
    layers: art.layers.map(l => ({
      name: l.name,
      visible: l.visible,
      opacity: l.opacity,
      pixels: l.pixels.slice(),
    })),
  };
}

// Blend a tinted ghost frame into an RGBA Uint32 buffer (R<<24 | G<<16 | B<<8 | A).
function blendTint(out, src, tr, tg, tb, strength) {
  for (let i = 0; i < src.length; i++) {
    const p = src[i];
    const sa = p & 255;
    if (!sa) continue;
    const sr = (p >>> 24) & 255;
    const sg = (p >>> 16) & 255;
    const sb = (p >>> 8) & 255;
    const r = Math.round(sr * 0.42 + tr * 0.58);
    const g = Math.round(sg * 0.42 + tg * 0.58);
    const b = Math.round(sb * 0.42 + tb * 0.58);
    const a = clamp(sa * strength, 1, 255);
    const dst = out[i];
    const da = dst & 255;
    if (!da) {
      out[i] = ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;
    } else {
      const dr = (dst >>> 24) & 255;
      const dg = (dst >>> 16) & 255;
      const db = (dst >>> 8) & 255;
      const na = clamp(a + da * (1 - a / 255), 1, 255);
      const nr = clamp((r * a + dr * da * (1 - a / 255)) / na, 0, 255);
      const ng = clamp((g * a + dg * da * (1 - a / 255)) / na, 0, 255);
      const nb = clamp((b * a + db * da * (1 - a / 255)) / na, 0, 255);
      out[i] = ((nr << 24) | (ng << 16) | (nb << 8) | na) >>> 0;
    }
  }
}

export class FrameTimeline {
  #touched = false;

  constructor(initialDoc, ms = 120) {
    this.frames = [{ doc: initialDoc, ms: clamp(ms, MIN_FRAME_MS, MAX_FRAME_MS) }];
    this.active = 0;
    this.loop = true;
    this.onion = false;
    this.clipRecord = null;
  }

  get doc() { return this.frames[this.active].doc; }
  get current() { return this.frames[this.active]; }
  get length() { return this.frames.length; }
  get width() { return this.doc.art.width; }
  get height() { return this.doc.art.height; }
  get dirty() { return this.#touched || this.frames.some(f => f.doc.dirty); }
  get fps() { return clamp(1000 / Math.max(MIN_FRAME_MS, this.current.ms), 1, 30); }

  select(index) {
    if (index < 0 || index >= this.frames.length || index === this.active) return false;
    this.active = index;
    return true;
  }

  addBlank(layerName, ms = this.current.ms) {
    if (this.frames.length >= MAX_FRAMES) return false;
    const art = newArt(this.width, this.height, null, layerName);
    const doc = new PixelDocument(art);
    this.frames.splice(this.active + 1, 0, { doc, ms: clamp(ms, MIN_FRAME_MS, MAX_FRAME_MS) });
    this.active++;
    this.#touched = true;
    return true;
  }

  duplicate(ms = this.current.ms) {
    if (this.frames.length >= MAX_FRAMES) return false;
    const doc = new PixelDocument(cloneArt(this.doc.art));
    this.frames.splice(this.active + 1, 0, { doc, ms: clamp(ms, MIN_FRAME_MS, MAX_FRAME_MS) });
    this.active++;
    this.#touched = true;
    return true;
  }

  remove(index = this.active) {
    if (this.frames.length <= 1 || index < 0 || index >= this.frames.length) return false;
    this.frames.splice(index, 1);
    if (this.active >= this.frames.length) this.active = this.frames.length - 1;
    else if (index < this.active) this.active--;
    this.#touched = true;
    return true;
  }

  move(index, delta) {
    const next = index + delta;
    if (index < 0 || index >= this.frames.length || next < 0 || next >= this.frames.length) return false;
    const [item] = this.frames.splice(index, 1);
    this.frames.splice(next, 0, item);
    if (this.active === index) this.active = next;
    else if (this.active === next) this.active = index;
    this.#touched = true;
    return true;
  }

  setMs(index, ms) {
    if (!this.frames[index] || !Number.isFinite(ms)) return false;
    this.frames[index].ms = clamp(ms, MIN_FRAME_MS, MAX_FRAME_MS);
    this.#touched = true;
    return true;
  }

  setFps(fps) {
    if (!Number.isFinite(fps) || fps < 1 || fps > 30) return false;
    const ms = clamp(1000 / fps, MIN_FRAME_MS, MAX_FRAME_MS);
    for (const f of this.frames) f.ms = ms;
    this.#touched = true;
    return true;
  }

  resizeAll(w, h, scale) {
    let any = false;
    for (const f of this.frames) {
      if (f.doc.resize(w, h, scale)) any = true;
    }
    return any;
  }

  replaceAll(items, clipRecord = null, loop = true) {
    if (!items.length) return false;
    this.frames = items.slice(0, MAX_FRAMES).map(({ doc, ms }) => ({
      doc, ms: clamp(ms, MIN_FRAME_MS, MAX_FRAME_MS),
    }));
    this.active = 0;
    this.loop = !!loop;
    this.clipRecord = clipRecord;
    this.#touched = false;
    return true;
  }

  onionPixels() {
    if (!this.onion || this.frames.length < 2) return null;
    const w = this.width, h = this.height;
    const out = new Uint32Array(w * h);
    let has = false;
    const prev = this.active > 0 ? this.frames[this.active - 1] : (this.loop ? this.frames[this.frames.length - 1] : null);
    const next = this.active + 1 < this.frames.length ? this.frames[this.active + 1] : (this.loop ? this.frames[0] : null);
    if (prev && prev !== this.current && prev.doc.art.width === w && prev.doc.art.height === h) {
      blendTint(out, flatten(prev.doc.art), 232, 74, 118, 0.34);
      has = true;
    }
    if (next && next !== this.current && next !== prev && next.doc.art.width === w && next.doc.art.height === h) {
      blendTint(out, flatten(next.doc.art), 62, 206, 214, 0.26);
      has = true;
    }
    return has ? out : null;
  }

  async exportSpriteSheet() {
    const w = this.width, h = this.height, n = this.frames.length;
    const pixels = new Uint32Array(w * n * h);
    for (let i = 0; i < n; i++) {
      const flat = flatten(this.frames[i].doc.art);
      for (let y = 0; y < h; y++) {
        pixels.set(flat.subarray(y * w, (y + 1) * w), y * (w * n) + i * w);
      }
    }
    return exportPng({ width: w * n, height: h, active: 0, layers: [{ name: 'sheet', visible: true, opacity: 255, pixels }] });
  }
}

export function mountAnimator(v, timeline, { t, assets, changed, board, run, stem, saveAnimation, error, finish }) {
  const root = v.timeline;
  let playing = false, raf = 0, lastAt = 0, elapsed = 0;

  const bar = el('div', 'px-tl-bar');
  const playBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet', '▶');
  playBtn.type = 'button'; playBtn.id = 'px-anim-play';
  playBtn.title = playBtn.ariaLabel = t('animPlay');

  const countBadge = el('span', 'px-tl-count', '1 / 1');
  countBadge.id = 'px-anim-count';

  const addBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet', '+ ' + t('animFrame'));
  addBtn.type = 'button'; addBtn.id = 'px-anim-add';
  addBtn.title = t('animAddFrame');

  const dupBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet', '⧉ ' + t('animDup'));
  dupBtn.type = 'button'; dupBtn.id = 'px-anim-dup';
  dupBtn.title = t('animDupFrame');

  const onionBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet ui-btn--toggle', t('animOnion'));
  onionBtn.type = 'button'; onionBtn.id = 'px-onion';
  onionBtn.setAttribute('aria-pressed', 'false');
  onionBtn.title = t('animOnionTip');

  const fpsLabel = el('label', 'px-tl-field');
  const fpsSpan = el('span', '', 'FPS');
  const fpsInput = el('input', 'ui-field');
  fpsInput.id = 'px-anim-fps'; fpsInput.type = 'number'; fpsInput.min = 1; fpsInput.max = 30; fpsInput.value = String(timeline.fps);
  fpsLabel.append(fpsSpan, fpsInput);

  const msLabel = el('label', 'px-tl-field');
  const msSpan = el('span', '', t('animMs'));
  const msInput = el('input', 'ui-field');
  msInput.id = 'px-anim-ms'; msInput.type = 'number'; msInput.min = MIN_FRAME_MS; msInput.max = MAX_FRAME_MS; msInput.step = 10;
  msLabel.append(msSpan, msInput);

  const loopBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet ui-btn--toggle', '↻');
  loopBtn.type = 'button'; loopBtn.id = 'px-anim-loop';
  loopBtn.setAttribute('aria-pressed', 'true');
  loopBtn.title = loopBtn.ariaLabel = t('mediaAnimationLoop');

  const clipSelect = el('select', 'ui-field px-tl-clip');
  clipSelect.id = 'px-anim-load';
  clipSelect.setAttribute('aria-label', t('animLoadClip'));

  const sheetBtn = el('button', 'ui-btn ui-btn--compact ui-btn--quiet', '↓ ' + t('animSheet'));
  sheetBtn.type = 'button'; sheetBtn.id = 'px-anim-sheet';
  sheetBtn.hidden = true;

  const saveBtn = el('button', 'ui-btn ui-btn--compact ui-btn--primary', t('animSave'));
  saveBtn.type = 'button'; saveBtn.id = 'px-save-anim';
  saveBtn.hidden = !saveAnimation;

  bar.append(playBtn, countBadge, addBtn, dupBtn, onionBtn, fpsLabel, msLabel, loopBtn, clipSelect, sheetBtn, saveBtn);
  const strip = el('div', 'px-tl-strip');
  strip.id = 'px-anim-strip';
  strip.hidden = true;
  root.append(bar, strip);

  function stopPlay() {
    if (!playing) return;
    playing = false;
    cancelAnimationFrame(raf);
    raf = 0;
    playBtn.textContent = '▶';
    playBtn.setAttribute('aria-pressed', 'false');
    board.refresh(false);
  }

  function tick(now) {
    if (!playing) return;
    const dt = Math.min(250, Math.max(0, now - lastAt));
    lastAt = now;
    elapsed += dt;
    const curMs = timeline.current.ms;
    if (elapsed >= curMs) {
      elapsed -= curMs;
      if (timeline.active + 1 < timeline.length) {
        timeline.select(timeline.active + 1);
      } else if (timeline.loop) {
        timeline.select(0);
      } else {
        stopPlay();
        refresh();
        return;
      }
      changed(false);
    }
    raf = requestAnimationFrame(tick);
  }

  function startPlay() {
    if (timeline.length < 2) return;
    board.cancel();
    playing = true;
    lastAt = performance.now();
    elapsed = 0;
    playBtn.textContent = '⏸';
    playBtn.setAttribute('aria-pressed', 'true');
    raf = requestAnimationFrame(tick);
  }

  playBtn.onclick = () => { if (playing) stopPlay(); else startPlay(); };
  addBtn.onclick = () => {
    stopPlay();
    board.cancel();
    if (timeline.addBlank(t('pixelLayer') + ' 1')) changed(false);
  };
  dupBtn.onclick = () => {
    stopPlay();
    board.cancel();
    if (timeline.duplicate()) changed(false);
  };
  onionBtn.onclick = () => {
    timeline.onion = !timeline.onion;
    onionBtn.setAttribute('aria-pressed', String(timeline.onion));
    board.refresh(false);
  };
  loopBtn.onclick = () => {
    timeline.loop = !timeline.loop;
    loopBtn.setAttribute('aria-pressed', String(timeline.loop));
  };
  fpsInput.onchange = () => {
    if (timeline.setFps(fpsInput.valueAsNumber)) refresh();
    else fpsInput.value = String(timeline.fps);
  };
  msInput.onchange = () => {
    if (timeline.setMs(timeline.active, msInput.valueAsNumber)) refresh();
    else msInput.value = String(timeline.current.ms);
  };
  sheetBtn.onclick = () => run(async () => {
    stopPlay();
    const blob = await timeline.exportSpriteSheet();
    download(blob, stem() + '_sheet.png', 'image/png');
  });

  function populateClips() {
    const clips = (assets?.media ?? []).filter(m => Array.isArray(m.frames) && m.frames.length);
    clipSelect.hidden = !clips.length;
    if (!clips.length) return;
    const prev = timeline.clipRecord?.id ?? '';
    clipSelect.replaceChildren(new Option('▾ ' + t('animLoadClip'), ''));
    for (const c of clips) {
      clipSelect.append(new Option(c.name + ' (' + c.frames.length + ')', c.id));
    }
    clipSelect.value = prev;
  }

  clipSelect.onchange = () => {
    const id = clipSelect.value;
    if (!id || !assets) return;
    const clip = assets.findMedia(id)?.record;
    if (!clip?.frames?.length) return;
    stopPlay();
    run(async () => {
      const loaded = [];
      let w = 0, h = 0;
      for (const f of clip.frames) {
        const pic = assets.get(f.asset)?.record;
        if (!pic) continue;
        const art = await importPng(fromBase64(pic.data), t('pixelLayer') + ' 1');
        if (!w) { w = art.width; h = art.height; }
        const doc = new PixelDocument(art);
        if (art.width !== w || art.height !== h) doc.resize(w, h, false);
        loaded.push({ doc, ms: f.ms });
      }
      if (!loaded.length) return;
      timeline.replaceAll(loaded, clip, clip.loop);
      v.name.value = clip.name;
      changed(true);
    });
  };

  saveBtn.onclick = () => {
    if (!saveAnimation) return;
    stopPlay();
    run(async () => {
      const name = stem();
      const exported = [];
      for (let i = 0; i < timeline.frames.length; i++) {
        const frame = timeline.frames[i];
        const flat = flatten(frame.doc.art);
        if (!flat.some(c => c & 255)) throw new Error('pixelEmpty');
        const blob = await exportPng(frame.doc.art);
        exported.push({ file: new File([blob], name + '_' + (i + 1) + '.png', { type: 'image/png' }), ms: frame.ms });
      }
      const saved = await saveAnimation({ name, frames: exported, loop: timeline.loop }, timeline.clipRecord);
      if (saved?.clip) {
        timeline.clipRecord = saved.clip;
        v.status.textContent = t('animSaved') + ': «' + saved.clip.name + '» (' + saved.clip.frames.length + ')';
        v.status.removeAttribute('data-error');
        if (saved.closeAfter) finish(saved);
        else populateClips();
      }
    });
  };

  // Live miniature clip preview in the side-panel #pixel-preview when 2+ frames exist.
  let miniTimer = 0, miniIdx = 0;
  const previewCtx = v.preview?.getContext('2d');
  function stopMini() {
    if (miniTimer) { clearTimeout(miniTimer); miniTimer = 0; }
  }
  function stepMini() {
    stopMini();
    if (playing || timeline.length < 2 || !previewCtx || !v.preview.isConnected) return;
    miniIdx = miniIdx % timeline.length;
    const frame = timeline.frames[miniIdx];
    const art = frame.doc.art;
    if (v.preview.width !== art.width || v.preview.height !== art.height) {
      v.preview.width = art.width;
      v.preview.height = art.height;
    }
    paintPixels(previewCtx, flatten(art), art.width);
    miniIdx = (miniIdx + 1) % timeline.length;
    miniTimer = setTimeout(stepMini, frame.ms);
  }
  function syncMini() {
    if (!playing && timeline.length >= 2) {
      if (!miniTimer) stepMini();
    } else {
      stopMini();
    }
  }

  function refresh() {
    const n = timeline.length;
    countBadge.textContent = (timeline.active + 1) + ' / ' + n;
    playBtn.disabled = n < 2;
    addBtn.disabled = dupBtn.disabled = n >= MAX_FRAMES;
    onionBtn.setAttribute('aria-pressed', String(timeline.onion));
    loopBtn.setAttribute('aria-pressed', String(timeline.loop));
    fpsInput.value = String(timeline.fps);
    msInput.value = String(timeline.current.ms);
    sheetBtn.hidden = n < 2;
    saveBtn.hidden = !saveAnimation || n < 2;
    populateClips();
    strip.hidden = n < 2;
    syncMini();
    if (n < 2) { strip.replaceChildren(); return; }
    strip.replaceChildren(...timeline.frames.map((frame, i) => {
      const card = el('div', 'px-tl-card' + (i === timeline.active ? ' is-active' : ''));
      card.dataset.frameIndex = String(i);
      const pick = el('button', 'px-tl-pick');
      pick.type = 'button';
      pick.setAttribute('aria-pressed', String(i === timeline.active));
      pick.setAttribute('aria-label', t('animFrame') + ' ' + (i + 1));
      const thumb = el('canvas');
      thumb.width = frame.doc.art.width;
      thumb.height = frame.doc.art.height;
      paintPixels(thumb.getContext('2d'), flatten(frame.doc.art), frame.doc.art.width);
      const meta = el('span', 'px-tl-meta', '#' + (i + 1) + ' · ' + frame.ms + 'ms');
      pick.append(thumb, meta);
      pick.onclick = () => {
        stopPlay();
        board.cancel();
        if (timeline.select(i)) changed(false);
      };
      const acts = el('div', 'px-tl-acts');
      const left = el('button', 'px-tl-act', '◀');
      left.type = 'button'; left.disabled = i === 0; left.title = t('mediaAnimationUp');
      left.onclick = e => { e.stopPropagation(); stopPlay(); if (timeline.move(i, -1)) changed(false); };
      const right = el('button', 'px-tl-act', '▶');
      right.type = 'button'; right.disabled = i === n - 1; right.title = t('mediaAnimationDown');
      right.onclick = e => { e.stopPropagation(); stopPlay(); if (timeline.move(i, 1)) changed(false); };
      const del = el('button', 'px-tl-act', '×');
      del.type = 'button'; del.disabled = n <= 1; del.title = t('pixelDelete');
      del.onclick = e => { e.stopPropagation(); stopPlay(); if (timeline.remove(i)) changed(false); };
      acts.append(left, right, del);
      card.append(pick, acts);
      return card;
    }));
  }

  return {
    refresh,
    stop: stopPlay,
    get playing() { return playing; },
    destroy() { stopPlay(); stopMini(); },
  };
}
