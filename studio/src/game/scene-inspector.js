import { removeNode } from './scene.js';
import { sceneOf, setScene } from './scene-store.js';

// Components of the selected scene object and the scene's own settings.
// Every edit is one undoable change of scene data; invalid input is undone.
export function mountSceneInspector({ B, workspace, t }) {
  const el = id => document.getElementById(id);
  const parts = el('scene-components'), world = el('scene-world');
  const fields = {
    angle: el('node-angle'), scale: el('node-scale'), tags: el('node-tags'),
    w: el('node-w'), h: el('node-h'),
  };
  const solid = el('node-solid'), template = el('node-template'), remove = el('node-delete');
  const sizes = { ww: el('world-w'), wh: el('world-h'), cw: el('camera-w'), ch: el('camera-h') };
  const follow = el('camera-follow');
  let node, busy = false;

  const write = next => {
    try { return setScene(B, workspace, next); } catch { return false; }
  };
  const editNode = fn => {
    const scene = sceneOf(workspace);
    if (!node || !scene.nodes.some(n => n.id === node)) return false;
    return write({ ...scene, nodes: scene.nodes.map(n => n.id === node ? fn(structuredClone(n)) : n) });
  };
  const current = () => sceneOf(workspace).nodes.find(n => n.id === node);

  function fill() {
    const n = current();
    parts.hidden = !n;
    if (n) {
      fields.angle.value = n.angle ?? 0;
      fields.scale.value = n.scale ?? 100;
      fields.tags.value = (n.tags ?? []).join(', ');
      fields.w.value = n.body?.w ?? 32;
      fields.h.value = n.body?.h ?? 32;
      solid.setAttribute('aria-pressed', String(!!n.body?.solid));
      template.setAttribute('aria-pressed', String(!!n.template));
    }
    const scene = sceneOf(workspace);
    sizes.ww.value = scene.world.width;
    sizes.wh.value = scene.world.height;
    sizes.cw.value = scene.camera.width;
    sizes.ch.value = scene.camera.height;
    follow.replaceChildren(new Option('—', '0'),
      ...scene.nodes.map(n => new Option('№ ' + n.id + (n.name ? ' · ' + n.name : ''), String(n.id))));
    follow.value = String(scene.camera.follow ?? 0);
  }

  const number = (input, lo, hi) => {
    const v = input.valueAsNumber;
    return Number.isFinite(v) && v >= lo && v <= hi ? v : null;
  };
  function commit(input, change) {
    if (busy) return;
    if (!change()) fill();
  }
  fields.angle.addEventListener('change', () => commit(fields.angle, () => {
    const v = number(fields.angle, -360, 360);
    return v != null && editNode(n => ({ ...n, angle: v }));
  }));
  fields.scale.addEventListener('change', () => commit(fields.scale, () => {
    const v = number(fields.scale, 1, 1000);
    return v != null && editNode(n => ({ ...n, scale: v }));
  }));
  fields.tags.addEventListener('change', () => commit(fields.tags, () => {
    const tags = [...new Set(fields.tags.value.split(',').map(s => s.trim()).filter(Boolean))];
    return editNode(n => ({ ...n, tags }));
  }));
  for (const key of ['w', 'h']) {
    fields[key].addEventListener('change', () => commit(fields[key], () => {
      const v = number(fields[key], 2, 1024);
      return v != null && editNode(n => ({ ...n, body: { ...n.body, [key]: v } }));
    }));
  }
  solid.addEventListener('click', () => commit(solid, () =>
    editNode(n => ({ ...n, body: { ...n.body, solid: !n.body?.solid } }))));
  template.addEventListener('click', () => commit(template, () =>
    editNode(n => ({ ...n, template: !n.template }))));
  remove.addEventListener('click', () => commit(remove, () =>
    write(removeNode(sceneOf(workspace), node))));
  for (const input of Object.values(sizes)) {
    input.addEventListener('change', () => commit(input, () => {
      const scene = sceneOf(workspace);
      const [ww, wh, cw, ch] = [sizes.ww, sizes.wh, sizes.cw, sizes.ch].map(i => i.valueAsNumber);
      if (![ww, wh, cw, ch].every(Number.isInteger)) return false;
      return write({ ...scene, world: { width: ww, height: wh },
        camera: { ...scene.camera, width: Math.min(cw, ww), height: Math.min(ch, wh) } });
    }));
  }
  follow.addEventListener('change', () => commit(follow, () => {
    const scene = sceneOf(workspace);
    return write({ ...scene, camera: { ...scene.camera, follow: Number(follow.value) } });
  }));

  function translate() {
    const label = (input, key) => {
      input.title = t(key);
      input.setAttribute('aria-label', t(key));
    };
    label(fields.angle, 'nodeAngle');
    label(fields.scale, 'nodeScale');
    label(fields.tags, 'nodeTags');
    label(fields.w, 'nodeBox');
    label(fields.h, 'nodeBox');
    label(solid, 'nodeSolid');
    label(template, 'nodeTemplate');
    label(remove, 'nodeDelete');
    label(follow, 'cameraFollow');
    label(sizes.ww, 'worldSize');
    label(sizes.wh, 'worldSize');
    label(sizes.cw, 'cameraSize');
    label(sizes.ch, 'cameraSize');
    fields.tags.placeholder = t('tagsPlaceholder');
  }
  translate();

  return {
    translate,
    /** Show the selected object's components (scene objects only). */
    show(item, { scene, playing } = {}) {
      busy = true;
      node = item?.scene ? item.id : undefined;
      world.hidden = !scene;
      fill();
      for (const input of [...parts.querySelectorAll('input, button'), ...world.querySelectorAll('input, select')]) {
        input.disabled = !!playing;
      }
      busy = false;
    },
  };
}
