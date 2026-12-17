// Same bit order as KEYS in the Rust runtime. Letters are their own keys,
// so arrows and WASD can steer two different players on one keyboard.
const KEY_LIST = [
  'Left', 'Right', 'Up', 'Down', 'Space', 'W', 'A', 'S', 'D',
  'E', 'Q', 'R', 'F', 'Z', 'X', 'C', 'Enter', 'Shift',
  '0', '1', '2', '3', '4', '5', '6', '7', '8', '9',
];
export const KEY_BITS = Object.freeze(Object.fromEntries(KEY_LIST.map((k, i) => [k, 1 << i])));
const KEY_MAP = Object.freeze({
  ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Space: 'Space',
  KeyW: 'W', KeyA: 'A', KeyS: 'S', KeyD: 'D',
  KeyE: 'E', KeyQ: 'Q', KeyR: 'R', KeyF: 'F', KeyZ: 'Z', KeyX: 'X', KeyC: 'C',
  Enter: 'Enter', NumpadEnter: 'Enter', ShiftLeft: 'Shift', ShiftRight: 'Shift',
  Digit0: '0', Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4',
  Digit5: '5', Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9',
  Numpad0: '0', Numpad1: '1', Numpad2: '2', Numpad3: '3', Numpad4: '4',
  Numpad5: '5', Numpad6: '6', Numpad7: '7', Numpad8: '8', Numpad9: '9',
});

// Several controls may hold the same direction. Releasing one should not
// cancel the other. The mask belongs to a game, never to the next Run.
// `locate` maps a pointer event to world space through the current camera.
export function mountStageInput(pick, locate) {
  const canvas = document.getElementById('stage-canvas');
  // Keep the last client position, not a world point: the camera may move
  // under a still cursor, so it is projected again on every step.
  let press, queued, queuedAnswer, client;
  let down = false;
  const buttons = document.querySelectorAll('.pad-btn');
  const held = new Map();
  let active = false;
  let mask = 0;

  function update() {
    let next = 0;
    for (const name of held.values()) next |= KEY_BITS[name];
    if (next === mask) return;
    mask = next;
    for (const button of buttons) {
      button.classList.toggle('is-pressed', !!(mask & KEY_BITS[button.dataset.key]));
    }
  }

  function release(key) {
    if (held.delete(key)) update();
  }

  function disarm() {
    const old = press;
    press = undefined;
    if (old && canvas.hasPointerCapture(old.pointer)) canvas.releasePointerCapture(old.pointer);
  }

  function reset() {
    disarm();
    queued = undefined;
    queuedAnswer = undefined;
    client = undefined;
    down = false;
    canvas.style.cursor = '';
    held.clear();
    update();
  }

  // Arm and release on the same actor in the same game. No click event
  // synthesized after pointercancel, scrolling, dragging, blur or Stop.
  function track(event) {
    if (event.isPrimary) client = { clientX: event.clientX, clientY: event.clientY };
  }
  canvas.addEventListener('pointerdown', event => {
    if (active && event.isPrimary && event.button === 0) {
      track(event);
      down = true;
    }
    if (!active || !event.isPrimary || event.button !== 0 || press || queued != null) return;
    const id = pick(event);
    if (id == null) return;
    canvas.setPointerCapture(event.pointerId);
    press = { id, pointer: event.pointerId, x: event.clientX, y: event.clientY };
  });
  window.addEventListener('pointerup', event => { if (event.isPrimary) down = false; });
  // A cancelled touch or a lost capture never reports pointerup.
  for (const name of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, event => { if (event.isPrimary) down = false; });
  }
  canvas.addEventListener('pointerup', event => {
    if (!press || press.pointer !== event.pointerId) return;
    const { id, x, y } = press;
    disarm();
    if (active && Math.hypot(event.clientX - x, event.clientY - y) <= 6 && id === pick(event)) {
      queued = id;
    }
  });
  for (const name of ['pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, event => { if (press?.pointer === event.pointerId) disarm(); });
  }
  canvas.addEventListener('pointermove', event => {
    if (!active) return;
    track(event);
    if (press?.pointer === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6) {
      disarm();
    }
    canvas.style.cursor = pick(event) != null ? 'pointer' : '';
  });

  window.addEventListener('keydown', event => {
    const field = document.activeElement;
    // Space activates the dock handle. Arrow keys there scroll generated
    // text, not the player behind it. Keyup must still release held keys.
    if (!active || field?.matches('input, textarea, select') || field?.isContentEditable ||
        field?.closest?.('#workspace-dock') ||
        (event.code === 'Space' && field?.closest?.('#debug-panel, #btn-debug'))) return;
    const name = KEY_MAP[event.code];
    if (!name || (event.repeat && !held.has(event.code))) return;
    event.preventDefault();
    held.set(event.code, name);
    update();
  });
  window.addEventListener('keyup', event => release(event.code));
  window.addEventListener('blur', reset);
  document.addEventListener('taas:popup-open', reset);
  document.addEventListener('taas:topbar-open', reset);

  for (const button of buttons) {
    button.addEventListener('pointerdown', event => {
      event.preventDefault();
      if (!active) return;
      held.set(event.pointerId, button.dataset.key);
      update();
    });
    for (const type of ['pointerup', 'pointerleave', 'pointercancel']) {
      button.addEventListener(type, event => release(event.pointerId));
    }
  }

  return {
    mask: () => mask,
    // `p=x,y,down` in world space, or '' before the pointer visits the stage.
    pointer() {
      const point = client && locate?.(client);
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return '';
      return 'p=' + point.x.toFixed(1) + ',' + point.y.toFixed(1) + ',' + (down ? 1 : 0);
    },
    takeClick() {
      const id = queued;
      queued = undefined;
      return id;
    },
    submitAnswer(text) {
      if (active) queuedAnswer = String(text ?? '').slice(0, 200);
    },
    takeAnswer() {
      const ans = queuedAnswer;
      queuedAnswer = undefined;
      return ans;
    },
    enable(on) { active = on; if (!on) reset(); },
  };
}
