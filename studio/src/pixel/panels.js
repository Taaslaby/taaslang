import { MAX_LAYERS } from './document.js';
import { control, el } from './view.js';
import { paintPixels } from '../project/pixel-grid.js';

// These are paint swatches (data), not UI theme colours.
const palette = [
  '202439', '46517b', '8794b8', 'c5d0e0', 'fff3d4', 'ffffff', '7b4353', 'b77043',
  'ca3b50', 'f87561', 'f7a353', 'ffda56', 'a4d663', '459662', '177368', '47d4bc',
  '273c79', '3665c6', '5caff8', '86e3f0', '744795', 'ab73ed', 'e977b0', 'ffb39e',
];
export function mountInk(v, t) {
  function sync() {
    v.hex.value = v.colour.value.toUpperCase();
    v.hex.removeAttribute('aria-invalid');
    v.value.textContent = v.alpha.value;
    for (const b of v.swatches.children) {
      b.setAttribute('aria-pressed', String(v.colour.value === b.dataset.swatch));
    }
  }
  for (const rgb of palette) {
    const key = '#' + rgb;
    const b = control(t('pixelColour') + ' ' + key.toUpperCase());
    b.dataset.swatch = key;
    b.style.setProperty('--swatch', key);
    b.onclick = () => {
      v.colour.value = key;
      if (!Number(v.alpha.value)) v.alpha.value = 255;
      sync();
    };
    v.swatches.append(b);
  }
  v.hex.oninput = () => {
    const hex = v.hex.value.trim().replace(/^#/, '');
    if (!/^[0-9a-f]{6}$/i.test(hex)) return v.hex.setAttribute('aria-invalid', 'true');
    v.colour.value = '#' + hex;
    sync();
  };
  v.hex.onchange = v.colour.oninput = v.alpha.oninput = sync;
  sync();
  return {
    ink: () => (parseInt(v.colour.value.slice(1), 16) * 256 + Number(v.alpha.value)) >>> 0,
    sample(pixel) {
      v.colour.value = '#' + (pixel >>> 8).toString(16).padStart(6, '0');
      v.alpha.value = pixel & 255;
      sync();
    },
  };
}

export function mountLayers(v, source, { t, operate }) {
  const doc = () => (typeof source === 'function' ? source() : source);
  function tab(layers) {
    v.side.toggleAttribute('data-layers', layers);
    v.coloursTab.setAttribute('aria-pressed', String(!layers));
    v.layersTab.setAttribute('aria-pressed', String(layers));
    if (layers) revealActive();
  }
  v.layersTab.onclick = () => tab(true);
  v.coloursTab.onclick = () => tab(false);
  tab(false);
  for (const [b, callback] of [
    [v.add, () => doc().add(t('pixelLayer') + ' ' + (doc().art.layers.length + 1))],
    [v.duplicate, () => doc().add((doc().current.name + ' +').slice(0, 48).trim(), true)],
    [v.remove, () => doc().remove()], [v.up, () => doc().reorder(1)], [v.down, () => doc().reorder(-1)],
  ]) b.onclick = () => operate(callback);
  v.opacity.onchange = () => operate(() => doc().opacity(v.opacity.valueAsNumber));
  v.layerName.onchange = () => {
    operate(() => doc().rename(v.layerName.value.trim()));
    v.layerName.value = doc().current.name;
  };
  function row(layer, index) {
    const d = doc();
    const enabled = index === d.art.active;
    const li = el('div', 'px-row');
    const name = control(layer.name, null, layer.name);
    name.dataset.layer = index;
    name.setAttribute('aria-pressed', String(enabled));
    const box = el('canvas');
    box.width = d.art.width; box.height = d.art.height;
    box.setAttribute('aria-hidden', 'true');
    paintPixels(box.getContext('2d'), layer.pixels, d.art.width);
    name.prepend(box);
    name.onclick = () => {
      operate(() => doc().select(index));
      v.list.querySelector('[data-layer="' + index + '"]')?.focus({ preventScroll: true });
    };
    const eye = control(t('pixelVisible') + ': ' + layer.name, layer.visible ? 'eye' : 'off');
    eye.dataset.visible = index;
    eye.classList.add('ui-btn--quiet');
    eye.setAttribute('aria-pressed', String(layer.visible));
    eye.onclick = () => {
      operate(() => { doc().select(index); return doc().toggle(); });
      v.list.querySelector('[data-visible="' + index + '"]')?.focus({ preventScroll: true });
    };
    li.append(name, eye);
    return li;
  }
  function revealActive() {
    const selected = v.list.querySelector('[data-layer="' + doc().art.active + '"]');
    if (!selected || !v.list.clientHeight) return;
    const rect = selected.getBoundingClientRect(), view = v.list.getBoundingClientRect();
    if (rect.top < view.top) v.list.scrollTop += rect.top - view.top;
    else if (rect.bottom > view.bottom) v.list.scrollTop += rect.bottom - view.bottom;
  }
  let previous, active;
  return function refresh() {
    const d = doc();
    const { layers } = d.art;
    const current = d.art.active;
    if (previous !== layers || active !== current) {
      v.list.replaceChildren(...layers.map(row).reverse());
      if (active !== current || previous?.length !== layers.length) {
        revealActive();
      }
    }
    previous = layers; active = current;
    v.add.disabled = v.duplicate.disabled = layers.length === MAX_LAYERS;
    v.remove.disabled = layers.length === 1;
    v.up.disabled = current === layers.length - 1;
    v.down.disabled = current === 0;
    v.opacity.value = d.current.opacity;
    v.layerName.value = d.current.name;
  };
}
