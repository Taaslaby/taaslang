import { assetsFor, pictureUses } from '../blockly/asset-fields.js';
import { MAX_SIDE } from './pixel-grid.js';
import { sceneOf } from '../game/scene-store.js';

// Images are reusable; individual nodes can use them as one or more costumes.
export function assetUses(scene, id, references) {
  const objects = scene.nodes.filter(node => (node.costumes ?? [node.costume]).includes(id));
  return { objects, background: scene.background === id, references };
}

export function mountAssetShelf({ workspace, t, canPlace, canEdit, place, setBackground, onPick, onDraw, onEdit }) {
  const menu = document.getElementById('asset-object-menu');
  const pick = document.getElementById('asset-object-pick');
  const draw = document.getElementById('asset-object-draw');
  const list = document.getElementById('asset-shelf-list');
  const empty = document.getElementById('asset-shelf-empty');
  let signature;

  function choose(action, opener) {
    if (!canPlace()) return;
    menu.open = false;
    action(opener);
  }
  pick.addEventListener('click', () => choose(onPick, menu.firstElementChild));
  draw.addEventListener('click', () => choose(onDraw, menu.firstElementChild));
  menu.addEventListener('keydown', event => {
    if (event.key === 'Escape' && menu.open) {
      event.preventDefault();
      menu.open = false;
      menu.firstElementChild.focus();
    }
  });
  document.addEventListener('pointerdown', event => {
    if (menu.open && !menu.contains(event.target)) menu.open = false;
  });

  function refresh() {
    const allowed = canPlace();
    pick.disabled = draw.disabled = !allowed;
    menu.title = allowed ? '' : t('assetObjectLocked');
    const assets = assetsFor(workspace);
    const scene = sceneOf(workspace);
    const references = assets?.size ? pictureUses(workspace) : new Map();
    const rows = (assets?.records ?? []).map(record => ({
      record, uses: {
        ...assetUses(scene, record.id, references.get(record.id) ?? 0),
        animations: assets.media.filter(clip => clip.frames?.some(f => f.asset === record.id)).map(c => c.name),
      },
    }));
    const next = JSON.stringify([document.documentElement.lang, allowed, canEdit(), assets?.revision,
      rows.map(({ record, uses }) => [record.id, record.name,
        uses.background, uses.references, uses.objects.map(o => [o.id, o.name])])]);
    if (signature === next) return;
    signature = next;
    empty.hidden = rows.length > 0;
    const active = list.contains(document.activeElement) && document.activeElement?.dataset.assetSpawn;
    list.replaceChildren(...rows.map(({ record, uses }) => {
      const row = document.createElement('li');
      const thumb = document.createElement('canvas');
      thumb.className = 'asset-thumb';
      thumb.width = thumb.height = 40;
      thumb.setAttribute('aria-hidden', 'true');
      const ctx = thumb.getContext('2d');
      const image = assets.get(record.id).image;
      const scale = 36 / Math.max(image.width, image.height);
      ctx.imageSmoothingEnabled = scale < 1;
      const w = image.width * scale, h = image.height * scale;
      ctx.drawImage(image, (40 - w) / 2, (40 - h) / 2, w, h);
      const info = document.createElement('span');
      const name = document.createElement('strong');
      name.textContent = record.name;
      const where = document.createElement('small');
      const entries = [
        ...uses.objects.map(o => o.name || '№' + o.id),
        ...(uses.background ? [t('assetSet')] : []),
        ...(uses.references ? [t('assetScriptRefs') + ' ' + uses.references] : []),
        ...uses.animations.map(name => t('editor.animation') + ': ' + name),
      ];
      where.textContent = entries.length ? t('assetUsed') + ' ' + entries.join(', ') : t('assetUnused');
      where.title = where.textContent;
      info.append(name, where);
      const actions = document.createElement('div');
      actions.className = 'asset-actions';
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.className = 'ui-btn ui-btn--panel ui-btn--compact';
      edit.dataset.assetEdit = record.id;
      edit.textContent = '✎';
      const large = image.width > MAX_SIDE || image.height > MAX_SIDE;
      edit.title = large ? t('pixelSizeError') : t('pixelEdit') + ': ' + record.name;
      edit.setAttribute('aria-label', edit.title);
      edit.disabled = large || !canEdit();
      edit.addEventListener('click', () => onEdit(record, uses,
        () => list.querySelector('[data-asset-edit="' + record.id + '"]')));
      const button = document.createElement('button');
      button.type = 'button';
      button.className = edit.className;
      button.dataset.assetSpawn = record.id;
      button.textContent = '+';
      button.title = allowed ? t('assetCreate') + ': ' + record.name : t('assetObjectLocked');
      button.setAttribute('aria-label', button.title);
      button.disabled = !allowed;
      button.addEventListener('click', () => place(record, 'sprite'));
      const platBtn = document.createElement('button');
      platBtn.type = 'button';
      platBtn.className = edit.className;
      platBtn.dataset.assetPlatform = record.id;
      platBtn.textContent = '▬';
      platBtn.title = allowed ? t('assetCreatePlatform') + ': ' + record.name : t('assetObjectLocked');
      platBtn.setAttribute('aria-label', platBtn.title);
      platBtn.disabled = !allowed;
      platBtn.addEventListener('click', () => place(record, 'platform'));
      const physBtn = document.createElement('button');
      physBtn.type = 'button';
      physBtn.className = edit.className;
      physBtn.dataset.assetPhysics = record.id;
      physBtn.textContent = '▼';
      physBtn.title = allowed ? t('assetCreatePhysics') + ': ' + record.name : t('assetObjectLocked');
      physBtn.setAttribute('aria-label', physBtn.title);
      physBtn.disabled = !allowed;
      physBtn.addEventListener('click', () => place(record, 'physics'));
      const bgBtn = document.createElement('button');
      bgBtn.type = 'button';
      bgBtn.className = edit.className + ' ui-btn--toggle';
      bgBtn.dataset.assetBg = record.id;
      bgBtn.textContent = '▣';
      bgBtn.setAttribute('aria-pressed', String(!!uses.background));
      bgBtn.title = t('assetSet') + ': ' + record.name;
      bgBtn.setAttribute('aria-label', bgBtn.title);
      bgBtn.disabled = !canEdit();
      bgBtn.addEventListener('click', () => setBackground?.(record));
      actions.append(edit, button, platBtn, physBtn, bgBtn);
      row.append(thumb, info, actions);
      return row;
    }));
    if (active) list.querySelector('[data-asset-spawn="' + active + '"]')?.focus({ preventScroll: true });
  }
  return { refresh, menu };
}
