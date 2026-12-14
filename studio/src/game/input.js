const KEY_BITS = { Left: 1, Right: 2, Up: 4, Down: 8 };
const KEY_MAP = {
  ArrowLeft: 'Left', KeyA: 'Left',
  ArrowRight: 'Right', KeyD: 'Right',
  ArrowUp: 'Up', KeyW: 'Up',
  ArrowDown: 'Down', KeyS: 'Down',
};

// Several controls may hold the same direction. Releasing one should not
// cancel the other. The mask belongs to a game, never to the next Run.
export function mountStageInput(pick) {
  const canvas = document.getElementById('stage-canvas');
  let press, queued;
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
    canvas.style.cursor = '';
    held.clear();
    update();
  }

  // Arm and release on the same actor in the same game. No click event
  // synthesized after pointercancel, scrolling, dragging, blur or Stop.
  canvas.addEventListener('pointerdown', event => {
    if (!active || !event.isPrimary || event.button !== 0 || press || queued != null) return;
    const id = pick(event);
    if (id == null) return;
    canvas.setPointerCapture(event.pointerId);
    press = { id, pointer: event.pointerId, x: event.clientX, y: event.clientY };
  });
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
    if (press?.pointer === event.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6) {
      disarm();
    }
    canvas.style.cursor = pick(event) != null ? 'pointer' : '';
  });

  window.addEventListener('keydown', event => {
    const field = document.activeElement;
    if (!active || field?.matches('input, textarea, select') || field?.isContentEditable) return;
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
    takeClick() {
      const id = queued;
      queued = undefined;
      return id;
    },
    enable(on) { active = on; if (!on) reset(); },
  };
}
