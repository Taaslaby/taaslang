import { indexDebugCalls } from '../runtime/debug-map.js';

const byId = id => document.getElementById(id);
const number = n => Number(n.toFixed(2));

// A view of the VM's last completed frame, never a project mutation. Highlight
// via the block's own SVG node: no selection changes, scrolling or Undo events.
export function mountDebugger({ workspace, t, assetName, launch, toggle, step }) {
  const launchButton = byId('btn-debug'), panel = byId('debug-panel');
  const advance = byId('debug-step'), pause = byId('debug-toggle');
  const calls = byId('debug-calls'), reveal = byId('debug-show');
  const objects = byId('debug-objects'), detail = byId('debug-state');
  const varsBox = byId('debug-vars');
  const counter = byId('debug-count'), missed = byId('debug-omitted');
  let highlighted, lookup, source, current, previous, selectedId, prevVars = new Map();
  const objectName = o => '#' + o.id + ' ' + (o.name || assetName(o.costume) || o.costume);

  function highlight(block) {
    highlighted?.classList.remove('taas-debug-current');
    highlighted = block?.getSvgRoot();
    highlighted?.classList.add('taas-debug-current');
    reveal.disabled = !highlighted;
    if (highlighted) panel.dataset.blockId = block.id;
    else delete panel.dataset.blockId;
  }

  function state() {
    const id = Number(objects.value);
    const object = current.frame.objects.find(o => o.id === id);
    if (!object) { detail.textContent = ''; return; }
    selectedId = id;
    const visible = object.visible && !object.blink ? 'debugVisible' : 'debugHidden';
    const costume = assetName(object.costume) || object.costume;
    const index = object.animation ? ' · ' + t('editor.frame') + ' ' + (object.animation.index + 1) : '';
    detail.textContent = 'x ' + number(object.x) + '  y ' + number(object.y) +
      ' · ' + t(visible) + ' · ' + t('game.costume') + ': ' + costume + index;
  }

  function trace() {
    const call = current.frame.trace?.[Number(calls.value)];
    if (call) {
      panel.dataset.owner = String(call.owner);
      const owner = current.frame.objects.find(o => o.id === call.owner);
      if (owner) objects.value = String(owner.id);
    } else delete panel.dataset.owner;
    const id = call && lookup(call);
    highlight(id ? workspace.getBlockById(id) : null);
    state();
  }

  function details(frame, retained) {
    const list = frame.trace ?? [];
    const choices = list.map((call, index) => {
      const object = frame.objects.find(o => o.id === call.owner);
      const label = object ? objectName(object) : call.owner ? '#' + call.owner : t('game.scene');
      const command = source[call.line - 1]?.trim().slice(0, 100) ?? '';
      return new Option(label + ' · ' + call.line + ': ' + command, String(index));
    });
    calls.replaceChildren(...(choices.length ? choices : [new Option(t('debugEmpty'), '')]));
    calls.disabled = !choices.length;
    if (choices.length) calls.value = String(retained ?? choices.length - 1);
    missed.hidden = !frame.omitted;
    missed.textContent = frame.omitted ? t('debugOmitted') + ' ' + frame.omitted : '';
    objects.replaceChildren(...frame.objects.map(o => new Option(objectName(o), String(o.id))));
    if (selectedId != null && frame.objects.some(o => o.id === selectedId)) objects.value = String(selectedId);
    byId('debug-snapshot').hidden = !frame.objects.length;
    const vars = frame.vars ?? [];
    if (varsBox) {
      varsBox.hidden = !vars.length;
      const nextMap = new Map();
      const pills = vars.map(({ name, value }) => {
        nextMap.set(name, value);
        const pill = document.createElement('span');
        pill.className = 'debug-var' + (prevVars.has(name) && prevVars.get(name) !== value ? ' is-changed' : '');
        const key = document.createElement('b');
        key.textContent = name;
        const val = document.createElement('span');
        val.textContent = ' = ' + value;
        pill.append(key, val);
        return pill;
      });
      varsBox.replaceChildren(...pills);
      if (retained == null) prevVars = nextMap;
    }
    trace();
  }

  function draw(model, force = false) {
    const { frame, index, pending, paused, canStep } = model;
    current = model;
    panel.hidden = false;
    panel.dataset.frame = String(index);
    panel.dataset.paused = String(paused);
    panel.dataset.pending = String(pending);
    counter.textContent = t('editor.frame') + ' ' + index;
    pause.textContent = paused ? '▶ ' + t('game.resume') : 'Ⅱ ' + t('game.pause');
    pause.disabled = !canStep;
    pause.setAttribute('aria-disabled', String(!canStep || (paused && pending)));
    // Keep focus while an asynchronous manual step is in flight.
    advance.disabled = !paused || !canStep;
    advance.setAttribute('aria-disabled', String(!paused || pending || !canStep));
    byId('debug-inspect').hidden = !paused;
    if (!paused) {
      if (previous != null) highlight(null);
      previous = undefined;
    } else if (force || frame !== previous) {
      details(frame, previous === frame ? calls.value : undefined);
      previous = frame;
    }
  }

  function clear() {
    current = previous = lookup = source = selectedId = undefined;
    panel.hidden = true;
    highlight(null);
    for (const key of ['frame', 'owner', 'paused', 'pending']) delete panel.dataset[key];
    calls.replaceChildren();
    objects.replaceChildren();
    if (varsBox) { varsBox.replaceChildren(); varsBox.hidden = true; }
    prevVars = new Map();
    detail.textContent = '';
  }
  launchButton.addEventListener('click', launch);
  pause.addEventListener('click', toggle);
  advance.addEventListener('click', step);
  calls.addEventListener('change', trace);
  objects.addEventListener('change', state);
  reveal.addEventListener('click', () => {
    const id = panel.dataset.blockId;
    if (id && workspace.getBlockById(id)) workspace.centerOnBlock(id);
  });
  return {
    begin(program) {
      lookup = indexDebugCalls(program, id => workspace.getBlockById(id)?.type);
      source = program.code.split('\n');
    },
    setBusy(busy) { launchButton.disabled = busy; },
    draw, clear, translate() { if (current) draw(current, true); },
  };
}
