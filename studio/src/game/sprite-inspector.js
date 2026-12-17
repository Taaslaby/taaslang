import { mountSceneInspector } from './scene-inspector.js';
import { mountWorldEditor } from './world-editor.js';
import { moveNode } from './scene.js';
import { worldPoint } from '../render/viewport.js';
import { SCREEN } from './frame.js';
import { afterSceneRecorded, sceneOf, setScene } from './scene-store.js';
import { askPopup } from '../ui/popup.js';
import { scriptContext, scriptOutline } from '../blockly/script-index.js';
import { assignBlockToFolder, foldersOf, promptFolderDialog, setActiveFolder } from '../blockly/folders.js';
import { actorNameError, refreshActorLabels } from '../blockly/actor-names.js';
import { connectNextCostume, ensureScript, findScript, revealScript } from '../blockly/sprite-events.js';
import { mountScope } from '../ui/scope.js';
import { assetsFor } from '../blockly/asset-fields.js';
import { appendHud, editSprite, spriteModel } from '../blockly/sprite-model.js';
import { mountSceneTree } from '../ui/scene-tree.js';
import { FOX, SNOW_FOX, foxSkin } from './fox.js';
import { mountFirstSprite } from './first-sprite.js';
import { mountSpriteGesture, snapEdit } from './sprite-gesture.js';
import { nextSprite, paintSprite, spriteSize } from './sprites.js';

// Selection and inspector controls share the same edit plan as the stage.
// All persistent positions and costumes come back from Blockly, including Undo.
export function mountSpriteInspector({ B, workspace, stage, t, showScene }) {
  const element = id => document.getElementById(id);
  const panel = element('sprite-inspector'), list = element('sprite-list');
  const components = mountSceneInspector({ B, workspace, t });
  const worldEditor = mountWorldEditor({ B, workspace, stage, canvas: element('stage-canvas'), t });
  const rename = element('sprite-rename'), physics = element('sprite-physics'), platformBtn = element('sprite-platform');
  const look = element('sprite-look'), add = element('btn-add-sprite');
  const strip = element('costume-strip'), costumes = element('costume-list');
  const addCostume = element('costume-add'), step = element('sprite-next');
  const first = mountFirstSprite({ B, workspace, t, icon, add });
  const x = element('sprite-x'), y = element('sprite-y');
  const note = element('sprite-note'), canvas = element('stage-canvas');
  const picture = id => assetsFor(workspace)?.get(id);
  const styles = getComputedStyle(document.documentElement);
  const colours = { focus: styles.getPropertyValue('--focus'), paper: styles.getPropertyValue('--paper') };
  const hudStrip = element('stage-hud-strip'), sceneTabs = element('stage-scenes');
  const hudPanel = element('hud-inspector'), hudBadge = element('hud-badge');
  const hudText = element('hud-text'), hudTextWrap = element('hud-text-wrap');
  const hudX = element('hud-x'), hudY = element('hud-y');
  const hudW = element('hud-w'), hudWWrap = element('hud-w-wrap');
  const hudH = element('hud-h'), hudHWrap = element('hud-h-wrap');
  const hudColor = element('hud-color'), hudColorWrap = element('hud-color-wrap');
  const hudStyle = element('hud-style'), hudBg = element('hud-bg'), hudFg = element('hud-fg');
  const hudFgWrap = element('hud-fg-wrap'), hudFontWrap = element('hud-font-wrap');
  const hudRadius = element('hud-radius'), hudFont = element('hud-font');
  const hudBorder = element('hud-border'), hudAlpha = element('hud-alpha');
  const hudOpen = element('hud-open'), hudRemove = element('hud-remove');
  let plan, item, activeScene = '', selectedHudId = '', blank = false, playing = false, queued = false;
  const gridBtn = element('stage-grid');
  let grid = [0, 8, 16].includes(Number(localStorage.getItem('taas.grid'))) ? Number(localStorage.getItem('taas.grid')) : 0;
  function labelGrid() {
    gridBtn.textContent = t('editor.grid') + (grid ? ' ' + grid : '');
    gridBtn.title = t('gridHint');
    gridBtn.setAttribute('aria-label', gridBtn.title + ': ' + (grid || '—'));
    gridBtn.setAttribute('aria-pressed', String(grid > 0));
  }
  gridBtn.addEventListener('click', () => {
    grid = grid === 0 ? 8 : grid === 8 ? 16 : 0;
    try { localStorage.setItem('taas.grid', String(grid)); } catch { /* private mode */ }
    labelGrid();
    stage.grid(grid);
    if (item && active()) stage.edit(item, colours);
  });
  stage.grid(grid);
  const currentHud = () => selectedHudId ? plan?.hud?.find(h => h.block === selectedHudId) ?? null : null;
  function showHud(h) {
    if (!hudPanel) return;
    if (!h || playing) {
      hudPanel.hidden = true;
      return;
    }
    hudPanel.hidden = false;
    hudBadge.textContent = 'HUD · ' + h.id;
    const block = workspace.getBlockById(h.block);
    const literalText = block?.getInputTargetBlock('TEXT')?.type === 'taas_text';
    hudTextWrap.hidden = h.kind === 'bar' || h.kind === 'panel';
    hudText.disabled = !literalText;
    hudText.value = h.text ?? '';
    hudX.value = Math.round(h.x);
    hudY.value = Math.round(h.y);
    hudWWrap.hidden = h.kind === 'text';
    if (h.w != null) hudW.value = Math.round(h.w);
    hudHWrap.hidden = h.kind !== 'button' && h.kind !== 'panel';
    if (h.h != null) hudH.value = Math.round(h.h);
    hudColorWrap.hidden = h.kind !== 'bar';
    if (h.kind === 'bar') hudColor.value = h.color || '#2e9d68';
    if (hudStyle) hudStyle.value = h.style || 'solid';
    if (hudBg) hudBg.value = /^#[0-9a-f]{6}$/i.test(h.bg || h.color || '') ? (h.bg || h.color) : (h.kind === 'panel' ? '#191920' : '#2c6f65');
    if (hudFg) hudFg.value = /^#[0-9a-f]{6}$/i.test(h.fg || '') ? h.fg : (h.kind === 'text' && /^#[0-9a-f]{6}$/i.test(h.color || '') ? h.color : '#ffffff');
    if (hudFgWrap) hudFgWrap.hidden = h.kind === 'bar' || h.kind === 'panel';
    if (hudFontWrap) hudFontWrap.hidden = h.kind === 'bar' || h.kind === 'panel';
    if (hudRadius) hudRadius.value = Math.round(h.radius ?? (h.kind === 'panel' ? 10 : h.kind === 'bar' ? 7 : h.kind === 'text' ? 6 : 8));
    if (hudFont) hudFont.value = Math.round(h.font ?? 13);
    if (hudBorder) hudBorder.value = Math.round(h.border ?? (h.kind === 'text' ? 0 : 2));
    if (hudAlpha) hudAlpha.value = Math.round(h.alpha ?? 100);
  }
  const skinName = key => key === FOX ? t('foxName') : key === SNOW_FOX ? t('foxWinter') :
    picture(key)?.record.name ?? t('spriteDefault');
  const name = o => {
    if (o.name) return '№ ' + o.id + ' · ' + o.name;
    const custom = o.asset === 'coin' ? t('coinName') : skinName(o.asset);
    return '№ ' + o.id + (custom ? ' · ' + custom : '');
  };
  const active = () => plan && !playing && !panel.hidden;
  const scope = mountScope({ workspace, t, icon, picture, name, rename: renameActor });
  let rows = [], selectedBlock;

  const gesture = mountSpriteGesture({
    canvas, picture, select,
    current: () => active() ? plan : null,
    selected: () => item,
    camera: () => stage.state().camera,
    snap: () => grid,
    blocked: () => worldEditor.capturesPointer(),
    preview(ghost) {
      if (ghost?.hud) {
        selectedHudId = ghost.hud.block;
        showHud(ghost.hud);
      } else if (ghost && ghost.shape !== 'rect') {
        coords(ghost);
      }
      stage.edit(ghost, colours);
    },
    move: (id, point) => commit({ kind: 'move', id, point }),
    resizeSprite: (id, box) => commit({ kind: 'resize', id, point: { x: box.x, y: box.y }, w: box.w, h: box.h }),
    movePlatform: (block, rect) => commit({ kind: 'platform', block, rect }),
    moveHud: (block, next) => { selectedHudId = block; commit({ kind: 'hud', block, next }); },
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
    // Drag in the tree: make a scene object a child of another (0 — root).
    reparent(id, parent, before) {
      if (playing || gesture.busy()) return;
      try {
        if (setScene(B, workspace, moveNode(sceneOf(workspace), id, parent, before))) refresh(false);
      } catch { /* a cycle or a stale node: keep the tree as it is */ }
    },
    openFolder(id) {
      if (!playing && !gesture.busy()) setActiveFolder(workspace, id, true);
    },
    moveToFolder(blockId, folderId) {
      if (!playing && !gesture.busy()) assignBlockToFolder(B, workspace, blockId, folderId);
    },
    async createFolder(opener) {
      if (playing || gesture.busy()) return;
      const created = await promptFolderDialog(B, workspace, t, { opener });
      if (created) setActiveFolder(workspace, created.id, false);
    },
  });
  function outline(reset) {
    refreshActorLabels(workspace, plan?.items ?? []);
    const items = (plan?.items ?? []).map(o => ({
      id: o.id, label: name(o), asset: o.asset, version: picture(o.asset)?.version, ...(o.scene && { scene: true, parent: o.parent ?? 0 }),
    }));
    rows = scriptOutline(workspace, items, t);
    tree.update(items, rows, reset, foldersOf(workspace).items);
  }
  function context() {
    return scriptContext(rows, selectedBlock && workspace.getBlockById(selectedBlock), item?.id);
  }
  function reflect(reveal = false) {
    const current = context();
    tree.select(current.owner, current.script, reveal);
    scope(current, item, !editable());
  }
  function markScript(block) {
    selectedBlock = block?.id;
    const id = context().owner;
    const owner = plan?.items.find(o => o.id === id);
    if (owner && owner !== item && editable()) select(owner, true);
    reflect(true);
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

  // A project without world-size setup blocks keeps its world and camera in the scene.
  const sceneFirst = () => !workspace.getBlocksByType('taas_game_world', false).length &&
    (sceneOf(workspace).nodes.length > 0 || !!sceneOf(workspace).tiles?.data ||
     !!sceneOf(workspace).parallax?.length || !workspace.getBlocksByType('taas_on_start', false).length);
  function showState() {
    const isSceneFirst = sceneFirst();
    components.show(item && plan?.items.some(o => o.id === item.id) ? item : null, { scene: isSceneFirst, playing });
    worldEditor.refresh(isSceneFirst);
    if (playing) showHud(null);
    panel.disabled = playing || (!blank && !plan);
    panel.toggleAttribute('data-empty', blank || plan?.items.length === 0);
    tree.running(playing);
    note.textContent = t(playing ? 'spritePlaying' : !plan ? 'spriteLocked' : 'spriteDrag');
    canvas.toggleAttribute('data-editable', !!active());
  }

  const actions = [
    { button: element('sprite-start'), event: 'start', label: 'spriteStart' },
    { button: element('sprite-click'), event: 'click', label: 'spriteClick' },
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
    const physical = (item?.gravity ?? 0) > 0;
    const mode = t(physical ? 'assetPhysicsOn' : 'assetPhysicsOff');
    element('sprite-physics-label').textContent = mode;
    physics.setAttribute('aria-pressed', String(physical));
    physics.setAttribute('aria-label', mode + ' · ' + owner.textContent);
    physics.title = t(physics.disabled ? 'actorPhysicsBlock' : 'actorPhysics');
    if (platformBtn) {
      const isPlatform = !!(item?.solid && !(item?.gravity > 0));
      platformBtn.disabled = !item?.scene;
      platformBtn.setAttribute('aria-pressed', String(isPlatform));
      const label = t(isPlatform ? 'assetPlatformOn' : 'assetPlatformOff');
      element('sprite-platform-label').textContent = label;
      platformBtn.setAttribute('aria-label', label + ' · ' + owner.textContent);
      platformBtn.title = t('actorPlatform');
    }
    element('sprite-main').hidden = !plan?.start;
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
      const short = event === 'receive' ? t('shortSignal') : event === 'contact' ? t('shortContact') :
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
  platformBtn?.addEventListener('click', () => {
    if (!editable() || !item?.scene) return;
    commit({ kind: 'platform-toggle', id: item.id, enabled: !(item.solid && !(item.gravity > 0)) });
  });

  rename.addEventListener('click', () => renameActor(rename));
  async function renameActor(opener) {
    if (!editable() || !item) return;
    const owner = item, before = plan;
    const label = await askPopup({
      title: t('actorRename'), text: name(owner), opener,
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
  }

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

  function select(next, keepScript = false) {
    if (!keepScript) {
      selectedBlock = undefined;
      selectedHudId = '';
      showHud(null);
    }
    item = next;
    reflect(!keepScript);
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
    components.show(item, { scene: sceneFirst(), playing });
    if (!keepScript && !playing) {
      const { world, camera } = stage.state();
      if ((world.width > camera.width || world.height > camera.height) &&
          (item.x < camera.x + 24 || item.x > camera.x + camera.width - 24 ||
           item.y < camera.y + 24 || item.y > camera.y + camera.height - 24)) {
        stage.pan?.(item.x - camera.width / 2, item.y - camera.height / 2);
      }
    }
    stage.edit(item, colours);
  }

  function choices() {
    components.translate();
    worldEditor.translate();
    labelGrid();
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
    ctx.scale(40 / spriteSize(), 40 / spriteSize());
    paintSprite(ctx, { ...o, costume: o.costume ?? o.asset, x: 0, y: 0 }, picture(o.costume ?? o.asset)?.image);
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

  function renderScenes() {
    const scenes = plan?.scenes ?? [];
    if (hudStrip) hudStrip.hidden = (!plan && !blank) || (playing && !scenes.length);
    const hudBar = element('hud-quick-bar');
    if (hudBar) hudBar.hidden = !plan;
    if (!sceneTabs) return;
    sceneTabs.hidden = !scenes.length;
    const current = plan?.activeScene || scenes[0] || '';
    sceneTabs.replaceChildren(...scenes.map(label => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.role = 'tab';
      btn.className = 'ui-btn ui-btn--compact ui-btn--quiet';
      btn.dataset.sceneName = label;
      btn.textContent = label;
      btn.setAttribute('aria-selected', String(label === current));
      btn.addEventListener('click', () => {
        if (playing) return;
        activeScene = label;
        refresh(true, undefined, false, false);
        const hat = workspace.getTopBlocks(false).find(b =>
          b.type === 'taas_game_level' && String(b.getFieldValue('SCENE') ?? '').trim() === label);
        if (hat) revealScript(B, workspace, hat);
      });
      return btn;
    }));
  }

  const hudMenu = element('hud-quick-bar');
  const propsMenu = element('sidebar-properties');
  propsMenu?.addEventListener('toggle', () => {
    if (propsMenu.open) requestAnimationFrame(() => propsMenu.scrollIntoView({ block: 'nearest' }));
  });
  hudMenu?.addEventListener('keydown', event => {
    if (event.key === 'Escape' && hudMenu.open) {
      event.preventDefault();
      hudMenu.open = false;
      hudMenu.firstElementChild?.focus();
    }
  });
  document.addEventListener('pointerdown', event => {
    if (hudMenu?.open && !hudMenu.contains(event.target)) hudMenu.open = false;
  });

  for (const btn of document.querySelectorAll('[data-hud-add]')) {
    btn.addEventListener('click', () => {
      if (hudMenu) hudMenu.open = false;
      if (!active() || playing) return;
      const created = appendHud(B, workspace, btn.dataset.hudAdd, plan?.activeScene || activeScene);
      if (created) {
        selectedHudId = created.id;
        refresh(true);
        revealScript(B, workspace, created);
      }
    });
  }

  hudText?.addEventListener('change', () => {
    const h = currentHud();
    if (!editable() || !h) return;
    commit({ kind: 'hud', block: h.block, next: { text: hudText.value } });
  });
  for (const [el, prop, lo, hi] of [
    [hudX, 'x', 0, 420], [hudY, 'y', 0, 300], [hudW, 'w', 16, 420], [hudH, 'h', 16, 300],
    [hudRadius, 'radius', 0, 40], [hudFont, 'font', 8, 36], [hudBorder, 'border', 0, 8], [hudAlpha, 'alpha', 0, 100],
  ]) {
    el?.addEventListener('change', () => {
      const h = currentHud();
      if (!editable() || !h || !Number.isFinite(el.valueAsNumber)) return showHud(h);
      const val = Math.max(lo, Math.min(hi, Math.round(el.valueAsNumber)));
      commit({ kind: 'hud', block: h.block, next: { [prop]: val } });
    });
  }
  hudColor?.addEventListener('change', () => {
    const h = currentHud();
    if (!editable() || !h) return;
    commit({ kind: 'hud', block: h.block, next: { color: hudColor.value } });
  });
  hudStyle?.addEventListener('change', () => {
    const h = currentHud();
    if (!editable() || !h) return;
    commit({ kind: 'hud', block: h.block, next: { style: hudStyle.value } });
  });
  hudBg?.addEventListener('change', () => {
    const h = currentHud();
    if (!editable() || !h) return;
    commit({ kind: 'hud', block: h.block, next: { bg: hudBg.value } });
  });
  hudFg?.addEventListener('change', () => {
    const h = currentHud();
    if (!editable() || !h) return;
    commit({ kind: 'hud', block: h.block, next: { fg: hudFg.value } });
  });
  const HUD_PRESETS = {
    gold: { bg: '#eab64d', fg: '#141419', radius: 10, border: 2, alpha: 100, style: 'solid' },
    emerald: { bg: '#2e9d68', fg: '#ffffff', radius: 10, border: 2, alpha: 100, style: 'solid' },
    ruby: { bg: '#d94f45', fg: '#ffffff', radius: 10, border: 2, alpha: 100, style: 'solid' },
    glass: { bg: '#191920', fg: '#efebe1', radius: 12, border: 1, alpha: 88, style: 'glass' },
    pixel: { bg: '#3a68c8', fg: '#ffffff', radius: 0, border: 2, alpha: 100, style: 'pixel' },
    neon: { bg: '#47d4bc', fg: '#47d4bc', radius: 10, border: 2, alpha: 100, style: 'outline' },
  };
  for (const btn of document.querySelectorAll('[data-hud-preset]')) {
    btn.addEventListener('click', () => {
      const h = currentHud();
      const preset = HUD_PRESETS[btn.dataset.hudPreset];
      if (!editable() || !h || !preset) return;
      commit({ kind: 'hud', block: h.block, next: preset });
    });
  }
  hudOpen?.addEventListener('click', () => {
    const h = currentHud();
    if (editable() && h) openScript(workspace.getBlockById(h.block));
  });
  hudRemove?.addEventListener('click', () => {
    const h = currentHud();
    if (!editable() || !h) return;
    selectedHudId = '';
    commit({ kind: 'hud-remove', block: h.block });
  });

  function refresh(repaint = true, selected = item?.id, ifChanged = false, reset = false) {
    queued = false;
    if (reset) { activeScene = ''; selectedHudId = ''; }
    if (reset || (selectedBlock && !workspace.getBlockById(selectedBlock))) selectedBlock = undefined;
    const model = spriteModel(B, workspace, activeScene);
    if (ifChanged && plan && model?.plan &&
        JSON.stringify(model.plan) === JSON.stringify(plan)) {
      outline();
      if (selectedBlock) markScript(workspace.getBlockById(selectedBlock));
      else reflect();
      renderScenes();
      return scripts();
    }
    gesture.release();
    blank = !model && !workspace.getTopBlocks(false).length;
    panel.hidden = !model && !blank;
    const prevLevelCam = plan?.level?.camera;
    plan = model?.plan;
    if (plan?.activeScene) activeScene = plan.activeScene;
    item = undefined;
    showState();
    renderScenes();
    outline(reset);
    if (!model) {
      first.show(blank, assetsFor(workspace)?.records ?? []);
      reflect();
      list.replaceChildren();
      renderCostumes();
      step.hidden = true;
      add.disabled = !blank;
      add.title = t('spriteAdd');
      if (blank && repaint && !playing) stage.preview({ blocks: { blocks: [] } });
      return;
    }
    if (repaint && !playing) {
      const prev = stage.state();
      const followUnchanged = prevLevelCam && plan?.level?.camera &&
        prevLevelCam.x === plan.level.camera.x && prevLevelCam.y === plan.level.camera.y;
      const sameWorld = !reset && stage.panned?.() && followUnchanged && plan?.level &&
        prev.world.width === plan.level.world.width && prev.world.height === plan.level.world.height &&
        prev.camera.width === plan.level.camera.width && prev.camera.height === plan.level.camera.height;
      const keepCam = sameWorld ? { x: prev.camera.x, y: prev.camera.y } : null;
      stage.preview(model.state, plan?.level);
      if (keepCam) stage.pan?.(keepCam.x, keepCam.y);
    }
    list.replaceChildren();
    choices();
    add.disabled = !plan || !nextSprite(plan);
    add.title = t('spriteAdd');
    if (!plan?.items.length) {
      coords(null);
      reflect();
      scripts();
      return;
    }
    x.max = plan.level.world.width - 12;
    y.max = plan.level.world.height - 12;
    const id = selectedBlock ? context().owner : selected;
    const selectedItem = plan.items.find(o => o.id === id) ?? plan.items.find(o => o.id === selected) ?? plan.items[0];
    if (!playing) select(selectedItem, true);
    const activeHud = currentHud();
    showHud(activeHud);
    if (activeHud && !playing) stage.edit({ hud: activeHud }, colours);
  }

  function commit(change) {
    if (!active()) return;
    const changed = editSprite(B, workspace, plan, change);
    if (changed && change.kind === 'add') selectedBlock = undefined;
    // Refresh from the actual blocks (including rejected/stale gestures).
    refresh(true, changed ? change.id : item?.id);
  }

  function canPlaceAsset() {
    return !playing && !gesture.busy() && (blank || !!(plan && nextSprite(plan)));
  }

  function assetDropPoint(event) {
    if (!canPlaceAsset()) return null;
    const camera = plan?.level.camera ?? stage.state().camera;
    const point = worldPoint(event, canvas.getBoundingClientRect(), canvas, SCREEN, camera);
    return point?.inside ? point : null;
  }

  // Commit only one scene/Blockly edit. The caller publishes the matching
  // image and refreshes the UI after the transaction succeeds.
  function placeAsset(record, drop, label = record.name, role = 'sprite') {
    if (!canPlaceAsset() || !picture(record.id)) return false;
    const scene = sceneOf(workspace);
    const current = spriteModel(B, workspace)?.plan;
    const vacant = !workspace.getTopBlocks(false).length && !scene.nodes.length;
    if (!current && !vacant) return false;
    const next = current ? nextSprite(current) : { id: 1, point: { x: 210, y: 150 } };
    if (!next) return false;
    const world = current?.level.world ?? scene.world;
    const point = {
      x: Math.round(Math.max(16, Math.min(world.width - 16, (drop ?? next.point).x))),
      y: Math.round(Math.max(16, Math.min(world.height - 16, (drop ?? next.point).y))),
    };
    const base = [...label.normalize('NFC').replace(/[^\p{L}\p{N} _-]/gu, '').replace(/ +/g, ' ').trim()].slice(0, 24).join('') || t('assetObjectName');
    const items = current?.items ?? [];
    let name = base, n = 1;
    while (actorNameError(items, next.id, name) === 'actorNameTaken') {
      const suffix = ' ' + ++n;
      name = [...base].slice(0, 24 - suffix.length).join('').trimEnd() + suffix;
    }
    const asset = record.id;
    const body = role === 'platform'
      ? { solid: true, gravity: 0, w: 120, h: 24 }
      : role === 'physics'
        ? { solid: true, gravity: 900, w: 32, h: 32 }
        : undefined;
    const tags = role === 'platform' ? ['сир'] : undefined;
    if (!current && vacant) {
      if (!setScene(B, workspace, {
        ...scene,
        nodes: [{ id: next.id, ...point, costume: asset, name, ...(body && { body }), ...(tags && { tags }) }],
      })) return false;
    } else {
      // A legacy 'world size' block must run before any object exists.
      // Keep that setup in its original stack instead of prepending a node.
      const modern = !workspace.getBlocksByType('taas_game_world', false).length &&
        point.x <= scene.world.width && point.y <= scene.world.height;
      if (!editSprite(B, workspace, current, {
        ...next, point, kind: 'add', asset, name, scene: modern,
        ...(body && { body }), ...(tags && { tags }),
      })) return false;
    }
    return next.id;
  }

  function revealAssetObject(id) {
    selectedBlock = undefined;
    refresh(true, id);
    showScene();
    if (matchMedia('(max-width: 960px)').matches) panel.scrollIntoView({ block: 'center' });
    physics.focus({ preventScroll: true });
  }

  add.addEventListener('click', () => {
    if (blank && !playing) {
      if (!first.create()) return;
      refresh(true, 1);
      showScene();
      element('sprite-click').focus({ preventScroll: true });
      if (matchMedia('(max-width: 960px)').matches) panel.scrollIntoView({ block: 'center' });
      return;
    }
    if (!editable()) return;
    const next = nextSprite(plan);
    if (!next) return;
    commit({ ...next, kind: 'add', asset: element('asset-select').value || 'default' });
    element('scene-tree').querySelector('[data-sprite-id][aria-pressed="true"]')?.focus({ preventScroll: true });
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

  // Scene keyboard: arrows nudge, Delete removes, Ctrl+D duplicates the selection.
  function duplicate() {
    const next = nextSprite(plan);
    const scene = sceneOf(workspace);
    const source = scene.nodes.find(n => n.id === item.id);
    if (!next || !source) return;
    const { world } = plan.level;
    const copy = structuredClone(source);
    copy.id = next.id;
    copy.x = Math.min(world.width - 12, source.x + 16);
    copy.y = Math.min(world.height - 12, source.y + 16);
    if (source.name) {
      let n = 1, name;
      do {
        const suffix = ' ' + ++n;
        name = [...source.name].slice(0, 24 - suffix.length).join('').trimEnd() + suffix;
      } while (actorNameError(plan.items, next.id, name) === 'actorNameTaken');
      copy.name = name;
    }
    try {
      if (setScene(B, workspace, { ...scene, nodes: [...scene.nodes, copy] })) refresh(true, next.id);
    } catch { refresh(true, item.id); }
  }
  canvas.addEventListener('keydown', event => {
    if (!editable() || event.altKey) return;
    const mod = event.ctrlKey || event.metaKey;
    const hud = currentHud();
    if (hud && !mod && (event.key === 'Delete' || event.key === 'Backspace')) {
      event.preventDefault();
      selectedHudId = '';
      return commit({ kind: 'hud-remove', block: hud.block });
    }
    if (!item) return;
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (dir && !mod) {
      event.preventDefault();
      const step = grid || (event.shiftKey ? 8 : 1);
      const { world } = plan.level;
      const raw = { x: item.x + dir[0] * step, y: item.y + dir[1] * step };
      const point = grid ? snapEdit(raw, 'sprite', grid, world) : {
        x: Math.max(12, Math.min(world.width - 12, raw.x)), y: Math.max(12, Math.min(world.height - 12, raw.y)),
      };
      if (point.x !== item.x || point.y !== item.y) commit({ kind: 'move', id: item.id, point });
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && !mod && item.scene) {
      event.preventDefault();
      commit({ kind: 'remove', id: item.id });
    } else if (mod && event.code === 'KeyD' && item.scene) {
      event.preventDefault();
      duplicate();
    }
  });

  window.addEventListener('keydown', event => {
    if (event.key === 'Escape') gesture.cancel();
    const local = event.target === canvas || event.target === element('first-sprite') ||
      element('scene-tree').contains(event.target) || panel.contains(event.target) ||
      element('script-scope').contains(event.target) ||
      element('panel-assets').contains(event.target) || element('sidebar-tabs').contains(event.target);
    if (!local || playing || event.altKey || !(event.ctrlKey || event.metaKey) ||
        event.target.matches('input,textarea') || event.target.isContentEditable) return;
    const redoY = event.ctrlKey && !event.shiftKey && event.code === 'KeyY';
    if (event.code !== 'KeyZ' && !redoY) return;
    event.preventDefault();
    event.stopPropagation();
    gesture.cancel();
    const redo = redoY || event.shiftKey;
    afterSceneRecorded(workspace, () => { if (!playing) workspace.undo(redo); });
  }, true);

  workspace.addChangeListener(event => {
    if (event.type === B.Events.SELECTED && !playing && !gesture.busy() && event.newElementId) {
      const block = workspace.getBlockById(event.newElementId);
      if (block) markScript(block);
    }
    if (event.type === B.Events.CLICK && !playing && !gesture.busy()) {
      if (event.targetType === 'workspace') markScript();
      if (event.targetType === 'block' && event.blockId) {
        const block = workspace.getBlockById(event.blockId);
        if (block) markScript(block);
      }
    }
    if (event.isUiEvent || event.type === B.Events.FINISHED_LOADING || queued || playing ||
        (event.type === B.Events.BLOCK_MOVE && !event.oldParentId && !event.newParentId)) return;
    queued = true;
    queueMicrotask(() => { if (queued && !playing) refresh(true, item?.id, true); });
  });
  // A media decision can outlive a project or a scene. Serialize at the
  // boundaries, not on pointer movement or every repaint of the chooser.
  function mediaContext() {
    const scene = activeScene;
    const model = spriteModel(B, workspace, scene);
    const snapshot = JSON.stringify(model?.state);
    const sceneState = sceneOf(workspace);
    const roots = workspace.getTopBlocks(false);
    return {
      selected: item?.id,
      actors: (editable() ? model?.plan?.items ?? [] : []).filter(o => !o.platform).map(o => ({
        id: o.id, label: name(o), icon: () => icon({ id: o.id, asset: o.costume ?? o.asset }),
      })),
      unchanged: () => editable() && activeScene === scene &&
        (!sceneState.nodes.length || sceneOf(workspace) === sceneState) &&
        roots.every(block => workspace.getBlockById(block.id) === block) &&
        JSON.stringify(spriteModel(B, workspace, scene)?.state) === snapshot,
    };
  }

  return {
    refresh, choices, canPlaceAsset, placeAsset, revealAssetObject, assetDropPoint, mediaContext,
    revealMedia(block) { outline(); openScript(block); },
    costumeName: key => key === 'coin' ? t('coinName') : key === 'platform' ? t('game.platform') : skinName(key),
    loaded() { lastContact = lastReceiver = null; refresh(false, 1, false, true); },
    running(on) {
      if (playing === on) return;
      gesture.cancel();
      playing = on;
      worldEditor.running(on);
      step.hidden = true;
      canvas.style.cursor = '';
      showState();
      reflect();
    },
  };
}
