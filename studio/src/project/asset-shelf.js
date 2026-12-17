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
  const shelfPick = document.getElementById('shelf-pick-png');
  const shelfDraw = document.getElementById('shelf-draw-png');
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
  shelfPick?.addEventListener('click', () => choose(onPick, shelfPick));
  shelfDraw?.addEventListener('click', () => choose(onDraw, shelfDraw));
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
    if (shelfPick) shelfPick.disabled = !allowed;
    if (shelfDraw) shelfDraw.disabled = !allowed;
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
      const vec = assets.vectorForAsset?.(record.id);
      if (vec) {
        const badge = document.createElement('span');
        badge.className = 'vec-asset-badge';
        badge.textContent = 'VEC';
        badge.title = t('vecLiveSource');
        name.append(' ', badge);
      }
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
      const large = !vec && (image.width > MAX_SIDE || image.height > MAX_SIDE);
      edit.title = large ? t('pixelSizeError') : (vec ? t('vecEditLive') : t('pixelEdit')) + ': ' + record.name;
      edit.setAttribute('aria-label', edit.title);
      edit.disabled = large || !canEdit();
      edit.addEventListener('click', () => onEdit(record, uses,
        () => list.querySelector('[data-asset-edit="' + record.id + '"]')));
      const chip = (key, label, title, enabled, pressed) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ui-btn ui-btn--panel ui-btn--compact' + (pressed == null ? '' : ' ui-btn--toggle');
        b.dataset[key] = record.id;
        b.textContent = label;
        b.title = enabled ? title + ': ' + record.name : t('assetObjectLocked');
        b.setAttribute('aria-label', b.title);
        if (pressed != null) b.setAttribute('aria-pressed', String(pressed));
        b.disabled = !enabled;
        return b;
      };
      const button = chip('assetSpawn', '+ ' + t('game.sprite'), t('assetCreate'), allowed);
      button.addEventListener('click', () => place(record, 'sprite'));
      const platBtn = chip('assetPlatform', '+ ' + t('game.platform'), t('assetCreatePlatform'), allowed);
      platBtn.addEventListener('click', () => place(record, 'platform'));
      const physBtn = chip('assetPhysics', '+ ' + t('game.physics'), t('assetCreatePhysics'), allowed);
      physBtn.addEventListener('click', () => place(record, 'physics'));
      const bgBtn = chip('assetBg', t('game.background'), t('assetSet'), canEdit(), !!uses.background);
      bgBtn.addEventListener('click', () => setBackground?.(record));
      actions.append(button, platBtn, physBtn, bgBtn);
      row.append(thumb, info, edit, actions);
      return row;
    }));
    if (active) list.querySelector('[data-asset-spawn="' + active + '"]')?.focus({ preventScroll: true });
  }
  return { refresh, menu };
}
