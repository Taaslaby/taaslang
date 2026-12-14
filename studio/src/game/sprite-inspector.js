import { askPopup } from '../ui/popup.js';
import { actorNameError, refreshActorLabels } from '../blockly/actor-names.js';
import { connectNextCostume, ensureScript, findScript, revealScript } from '../blockly/sprite-events.js';
import { isSpriteHat } from '../modules/game.js';
import { assetsFor } from '../blockly/asset-fields.js';
import { editSprite, spriteModel } from '../blockly/sprite-model.js';
import { mountSceneTree } from '../ui/scene-tree.js';
import { FOX, SNOW_FOX, foxSkin } from './fox.js';
import { mountFirstSprite } from './first-sprite.js';
import { mountSpriteGesture } from './sprite-gesture.js';
import { nextSprite, paintSprite, spriteSize } from './sprites.js';

// Selection and inspector controls share the same edit plan as the stage.
// All persistent positions and costumes come back from Blockly, including Undo.
export function mountSpriteInspector({ B, workspace, stage, t, showScene }) {
  const element = id => document.getElementById(id);
  const panel = element('sprite-inspector'), list = element('sprite-list');
  const rename = element('sprite-rename'), physics = element('sprite-physics');
  const look = element('sprite-look'), add = element('btn-add-sprite');
  const strip = element('costume-strip'), costumes = element('costume-list');
  const addCostume = element('costume-add'), step = element('sprite-next');
  const first = mountFirstSprite({ B, workspace, t, icon, add });
  const x = element('sprite-x'), y = element('sprite-y');
  const note = element('sprite-note'), canvas = element('stage-canvas');
  const picture = id => assetsFor(workspace)?.get(id);
  const styles = getComputedStyle(document.documentElement);
  const colours = { focus: styles.getPropertyValue('--focus'), paper: styles.getPropertyValue('--paper') };
  let plan, item, blank = false, playing = false, queued = false;
  const skinName = key => key === FOX ? t('foxName') : key === SNOW_FOX ? t('foxWinter') :
    picture(key)?.record.name ?? t('spriteDefault');
  const name = o => {
    if (o.name) return '№ ' + o.id + ' · ' + o.name;
    const custom = foxSkin(o.asset) ? t('foxName') : picture(o.asset)?.record.name;
    return o.id ? '№ ' + o.id + (custom ? ' · ' + custom : '') : custom || t('hero');
  };
  const active = () => plan && !playing && !panel.hidden;

  const gesture = mountSpriteGesture({
    canvas, picture, select,
    current: () => active() ? plan : null,
    preview(ghost) {
      coords(ghost);
      stage.edit(ghost, colours);
    },
    move: (id, point) => commit({ kind: 'move', id, point }),
  });
  const editable = () => active() && !gesture.busy();

  const tree = mountSceneTree({
    t, icon,
    choose(id) {
      const owner = plan?.items.find(o => o.id === id);
      if (editable() && owner) select(owner);
    },
    reveal(id) {
      if (!playing && !gesture.busy()) openScript(workspace.getBlockById(id));
    },
  });
  function outline(reset) {
    refreshActorLabels(workspace, plan?.items ?? []);
    const items = (plan?.items ?? []).map(o => ({ id: o.id, label: name(o), asset: o.asset }));
    const rows = workspace.getTopBlocks(true).map(block => {
      const owner = isSpriteHat(block) ? Number(block.getFieldValue('OWNER')) : undefined;
      const labels = {
        taas_on_start: 'spriteStart', taas_on_tick: 'everyFrame', taas_sprite_start: 'spriteStart',
        taas_sprite_click: 'clickEvent', taas_sprite_receive: 'spriteReceive',
        taas_sprite_frame: 'everyFrame', taas_sprite_contact: 'contactEvent',
      };
      const kind = labels[block.type];
      let label = kind ? t(kind) : block.getFieldValue('NAME') || block.toString(44);
      if (block.type === 'taas_sprite_receive') label += ' · ' + block.getFieldValue('SIGNAL');
      if (block.type === 'taas_sprite_contact') {
        const id = Number(block.getFieldValue('TARGET'));
        label += ' · ' + (items.find(o => o.id === id)?.label ?? ('№ ' + id));
      }
      if (kind && block.getInputTargetBlock('BODY')?.type === 'taas_sprite_next_costume') {
        label += ' → ' + t('nextCostume');
      }
      if (owner !== undefined && !items.some(o => o.id === owner)) {
        return { id: block.id, label: '№ ' + owner + ' · ' + label };
      }
      return { id: block.id, label, owner };
    });
    tree.update(items, rows, reset);
  }
  function markScript(block) {
    const owner = isSpriteHat(block) &&
      plan?.items.find(o => o.id === Number(block.getFieldValue('OWNER')));
    if (owner && owner !== item && editable()) select(owner);
    tree.select(owner?.id, block?.id);
  }
  function openScript(block) {
    if (!block) return;
    showScene();
    markScript(block);
    revealScript(B, workspace, block);
  }

  function coords(point) {
    x.value = point?.x ?? '';
    y.value = point?.y ?? '';
  }

  function showState() {
    panel.disabled = playing || (!blank && !plan);
    panel.toggleAttribute('data-empty', blank || plan?.items.length === 0);
    tree.running(playing);
    note.textContent = t(playing ? 'spritePlaying' : !plan ? 'spriteLocked' : 'spriteDrag');
    canvas.toggleAttribute('data-editable', !!active());
  }

  const actions = [
    { button: element('sprite-start'), event: 'start', label: 'spriteStart' },
    { button: element('sprite-click'), event: 'click', label: 'clickEvent' },
    { button: element('sprite-frame'), event: 'frame', label: 'everyFrame' },
    { button: element('sprite-contact'), event: 'contact', label: 'contactEvent' },
    { button: element('sprite-receive'), event: 'receive', label: 'spriteReceive' },
  ];

  function scripts() {
    const owner = element('sprite-owner');
    owner.textContent = item ? name(item) : '';
    rename.title = t('actorRename') + ': ' + owner.textContent;
    rename.setAttribute('aria-label', rename.title);
    physics.disabled = !item?.canTogglePhysics;
    physics.setAttribute('aria-pressed', String((item?.gravity ?? 0) > 0));
    physics.setAttribute('aria-label', t('actorPhysics') + ': ' + owner.textContent);
    physics.title = t(physics.disabled ? 'actorPhysicsBlock' : 'actorPhysics');
    const contact = lastContact && workspace.getBlockById(lastContact);
    const preferred = contact?.getFieldValue('OWNER') === String(item?.id) &&
      !contact.getInputTargetBlock('BODY') ? contact : null;
    const target = item && item.costumes.length > 1 && (preferred || findScript(workspace, item.id, 'click'));
    step.hidden = playing || !target || !target.isEnabled() || !!target.getInputTargetBlock('BODY');
    step.dataset.target = target?.id ?? '';
    step.textContent = '+ ' + t('nextCostume');
    owner.title = owner.textContent;
    for (const { button, event, label } of actions) {
      const exists = !!item && !!findScript(workspace, item.id, event);
      const short = event === 'receive' ? '✉' : event === 'contact' ? '◎' :
        event === 'frame' ? t('shortFrame') : t(label);
      if (event === 'contact') button.disabled = !exists && !(item && plan.items.some(o => o.id !== item.id));
      button.textContent = (exists ? '↗ ' : '+ ') + short;
      button.dataset.existing = String(exists);
      button.title = t(exists ? 'spriteOpen' : 'spriteCreate') + ': ' + owner.textContent + ' · ' + t(label);
      button.setAttribute('aria-label', button.title);
    }
  }

  physics.addEventListener('click', () => {
    if (!editable() || !item?.canTogglePhysics) return;
    commit({ kind: 'physics', id: item.id, enabled: !(item.gravity > 0) });
  });

  rename.addEventListener('click', async () => {
    if (!editable() || !item) return;
    const owner = item, before = plan;
    const label = await askPopup({
      title: t('actorRename'), text: name(owner), opener: rename,
      accept: t('applyName'), cancel: t('popupCancel'), close: t('popupClose'),
      field: {
        label: t('actorLabel'), initial: owner.name ?? '',
        validate(raw) {
          const key = actorNameError(before.items, owner.id, raw);
          return key && t(key);
        },
      },
    });
    if (typeof label !== 'string' || !editable() || item !== owner || plan !== before) return;
    if (label.trim() !== owner.name) commit({ kind: 'rename', id: owner.id, name: label });
  });

  let lastReceiver, lastContact;
  for (const { button, event } of actions) {
    button.addEventListener('click', () => {
      if (!editable() || !item) return;
      const script = ensureScript(B, workspace, item.id, event,
        event === 'receive' ? lastReceiver : event === 'contact' ? lastContact : null,
        item.costumes.length > 1, plan.items.find(o => o.id !== item.id)?.id);
      lastContact = event === 'contact' ? script?.id : null;
      lastReceiver = event === 'receive' ? script?.id : null;
      outline();
      openScript(script);
      scripts();
    });
  }
  element('sprite-main').addEventListener('click', () => {
    if (editable()) openScript(workspace.getBlockById(plan.start));
  });
  step.addEventListener('click', () => {
    if (!editable() || step.hidden || item.costumes.length < 2) return;
    const command = connectNextCostume(B, workspace, step.dataset.target, item.id);
    if (!command) return;
    outline();
    openScript(command.getRootBlock());
    scripts();
  });

  function select(next) {
    item = next;
    tree.select(item.id);
    for (const button of list.children) {
      const selected = Number(button.dataset.spriteId) === item.id;
      button.setAttribute('aria-pressed', String(selected));
      if (selected) {
        const bounds = list.getBoundingClientRect(), rect = button.getBoundingClientRect();
        list.scrollLeft += Math.max(0, rect.right - bounds.right + 4) + Math.min(0, rect.left - bounds.left - 4);
      }
    }
    const key = item.asset;
    look.value = key;
    look.title = t('spriteLook') + ': ' + skinName(key);
    for (const option of look.options) {
      option.disabled = item.costumes.length >= 5 && !item.costumes.includes(option.value);
    }
    coords(item);
    renderCostumes();
    scripts();
    stage.edit(item, colours);
  }

  function choices() {
    look.setAttribute('aria-label', t('spriteLook'));
    const records = assetsFor(workspace)?.records ?? [];
    first.show(blank, records);
    look.replaceChildren(new Option(t('spriteDefault'), 'default'),
      new Option(t('foxName'), FOX), new Option(t('foxWinter'), SNOW_FOX),
      ...records.map(file => new Option(file.name, file.id)));
    look.value = item?.asset ?? 'default';
    look.title = t('spriteLook');
    renderCostumes();
  }

  function thumbnail(o, label, title) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'ui-btn ui-btn--compact ui-btn--toggle';
    button.title = title;
    button.setAttribute('aria-label', button.title);
    const caption = document.createElement('span');
    caption.textContent = label;
    button.append(icon(o), caption);
    return button;
  }

  function icon(o) {
    const thumb = document.createElement('canvas');
    thumb.width = thumb.height = 48;
    thumb.setAttribute('aria-hidden', 'true');
    const ctx = thumb.getContext('2d');
    ctx.translate(24, 24);
    ctx.scale(40 / spriteSize(o.id), 40 / spriteSize(o.id));
    paintSprite(ctx, { ...o, x: 0, y: 0 }, picture(o.asset)?.image);
    return thumb;
  }

  function renderCostumes() {
    const owner = item;
    strip.hidden = !owner || !(owner.registered || foxSkin(owner.asset) || assetsFor(workspace)?.size);
    costumes.replaceChildren();
    addCostume.replaceChildren();
    if (strip.hidden) return;
    costumes.setAttribute('aria-label', name(owner) + ' · ' + t('costumeInitial'));
    const buttons = owner.costumes.map((asset, index) => {
      const label = String(index + 1);
      const description = skinName(asset);
      const button = thumbnail({ id: owner.id, asset }, label,
        t('costumeInitial') + ' № ' + label + ' · ' + description);
      button.dataset.costume = label;
      button.setAttribute('aria-pressed', String(asset === owner.asset));
      button.addEventListener('click', () => {
        if (!editable() || item !== owner || item.asset === asset) return;
        commit({ kind: 'look', id: owner.id, asset });
        costumes.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true });
      });
      return button;
    });
    costumes.append(...buttons);
    const options = [...look.options].filter(option => !owner.costumes.includes(option.value));
    addCostume.hidden = !options.length || owner.costumes.length >= 5;
    addCostume.title = t('costumeAdd') + ' · ' + name(owner);
    addCostume.setAttribute('aria-label', addCostume.title);
    const prompt = new Option('+ ' + t('spriteLook'), '');
    prompt.disabled = true;
    addCostume.replaceChildren(prompt, ...options.map(o => new Option(o.text, o.value)));
    addCostume.value = '';
    const selected = costumes.querySelector('[aria-pressed=true]');
    if (selected) costumes.scrollLeft = Math.max(0, selected.offsetLeft - costumes.offsetLeft -
      (costumes.clientWidth - selected.offsetWidth) / 2);
  }

  function buttonFor(o) {
    const button = thumbnail(o, name(o), name(o));
    button.dataset.spriteId = o.id;
    button.addEventListener('click', () => { if (editable() && plan.items.includes(o)) select(o); });
    return button;
  }

  function refresh(repaint = true, selected = item?.id, ifChanged = false) {
    queued = false;
    const model = spriteModel(B, workspace);
    if (ifChanged && plan && model?.plan &&
        JSON.stringify(model.plan) === JSON.stringify(plan)) {
      outline();
      return scripts();
    }
    gesture.release();
    blank = !model && !workspace.getTopBlocks(false).length;
    panel.hidden = !model && !blank;
    plan = model?.plan;
    item = undefined;
    showState();
    outline(!ifChanged);
    if (!model) {
      first.show(blank, assetsFor(workspace)?.records ?? []);
      tree.select();
      list.replaceChildren();
      renderCostumes();
      step.hidden = true;
      add.disabled = !blank;
      add.title = t('spriteAdd');
      if (blank && repaint && !playing) stage.preview({ blocks: { blocks: [] } });
      return;
    }
    if (repaint && !playing) stage.preview(model.state, plan?.level);
    list.setAttribute('aria-label', t('spriteList'));
    list.replaceChildren(...(plan?.items.map(buttonFor) ?? []));
    choices();
    add.disabled = !plan || plan.items.filter(o => o.id !== 0).length >= 16;
    add.title = t('spriteAdd');
    if (!plan?.items.length) {
      coords(null);
      tree.select();
      scripts();
      return;
    }
    x.max = plan.level.world.width - 12;
    y.max = plan.level.world.height - 12;
    const selectedItem = plan.items.find(o => o.id === selected) ?? plan.items[0];
    if (!playing) select(selectedItem);
  }

  function commit(change) {
    if (!active()) return;
    const changed = editSprite(B, workspace, plan, change);
    // Refresh from the actual blocks (including rejected/stale gestures).
    refresh(true, changed ? change.id : item?.id);
  }

  add.addEventListener('click', () => {
    if (blank && !playing) {
      if (!first.create()) return;
      refresh(true, 0);
      showScene();
      element('sprite-click').focus({ preventScroll: true });
      if (matchMedia('(max-width: 960px)').matches) panel.scrollIntoView({ block: 'center' });
      return;
    }
    if (!editable()) return;
    const next = nextSprite(plan);
    if (!next) return;
    commit({ ...next, kind: 'add', asset: element('asset-select').value || 'default' });
    list.querySelector('[aria-pressed=true]')?.focus({ preventScroll: true });
  });
  look.addEventListener('change', () => {
    if (editable() && item) commit({ kind: 'look', id: item.id, asset: look.value });
  });
  addCostume.addEventListener('change', () => {
    if (!editable() || !item || !addCostume.value) return;
    commit({ kind: 'add-costume', id: item.id, asset: addCostume.value });
    if (addCostume.hidden) costumes.lastElementChild?.focus({ preventScroll: true });
  });

  for (const [field, axis] of [[x, 'x'], [y, 'y']]) {
    field.addEventListener('keydown', event => {
      if (event.key === 'Escape') coords(item);
      if (event.key === 'Enter' || event.key === 'Escape') field.blur();
    });
    field.addEventListener('change', () => {
      if (!editable() || !item || !Number.isFinite(field.valueAsNumber)) return coords(item);
      const n = Math.min(Number(field.max), Math.max(12, field.valueAsNumber));
      commit({ kind: 'move', id: item.id, point: { x: item.x, y: item.y, [axis]: n } });
    });
  }

  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') gesture.cancel();
    const local = event.target === canvas || event.target === element('first-sprite') ||
      element('scene-tree').contains(event.target) || panel.contains(event.target);
    if (!local || playing || event.altKey || !(event.ctrlKey || event.metaKey) ||
        event.target.matches('input,textarea') || event.target.isContentEditable) return;
    const redoY = event.ctrlKey && !event.shiftKey && event.code === 'KeyY';
    if (event.code !== 'KeyZ' && !redoY) return;
    event.preventDefault();
    event.stopPropagation();
    gesture.cancel();
    workspace.undo(redoY || event.shiftKey);
  }, true);

  workspace.addChangeListener(event => {
    if (event.type === B.Events.SELECTED && !playing && !gesture.busy() && event.newElementId) {
      const root = workspace.getBlockById(event.newElementId)?.getRootBlock();
      if (root) markScript(root);
    }
    if (event.isUiEvent || event.type === B.Events.FINISHED_LOADING || queued || playing ||
        (event.type === B.Events.BLOCK_MOVE && !event.oldParentId && !event.newParentId)) return;
    queued = true;
    queueMicrotask(() => { if (queued && !playing) refresh(true, item?.id, true); });
  });
  return {
    refresh, choices,
    loaded() { lastContact = lastReceiver = null; refresh(false, 0); },
    running(on) {
      if (playing === on) return;
      gesture.cancel();
      playing = on;
      step.hidden = true;
      canvas.style.cursor = '';
      showState();
    },
  };
}
