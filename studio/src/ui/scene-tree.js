// A view of the existing workspace, not a second store. Nested lists and
// real buttons keep Tab/Enter, native focus and screen reader semantics.
export function mountSceneTree({ t, icon, choose, reveal }) {
  const root = document.getElementById('scene-tree');
  let signature, owner, script;
  function element(tag, name, text) {
    const node = document.createElement(tag);
    if (name) node.className = name;
    if (text) node.textContent = text;
    return node;
  }
  function entry(parent, text, key, value, picture) {
    const row = element('li');
    const button = element('button', 'ui-btn ui-btn--panel ui-btn--compact');
    button.type = 'button';
    button.title = text;
    button.dataset[key] = value;
    if (picture) button.append(icon(picture));
    button.append(element('span', null, text));
    row.append(button);
    parent.append(row);
    return row;
  }

  root.addEventListener('click', event => {
    const button = event.target.closest('button');
    if (!button || root.inert) return;
    if (button.dataset.treeBlock) reveal(button.dataset.treeBlock);
    else choose(Number(button.dataset.treeOwner));
  });
  root.addEventListener('keydown', event => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const buttons = [...root.querySelectorAll('button')];
    const index = buttons.indexOf(event.target);
    if (index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 :
      index + (event.key === 'ArrowDown' ? 1 : -1);
    buttons[next]?.focus();
  });

  function select(id, blockId) {
    owner = id;
    script = blockId;
    for (const button of root.querySelectorAll('button')) {
      const actor = button.hasAttribute('data-tree-owner');
      const active = actor ? Number(button.dataset.treeOwner) === id : button.dataset.treeBlock === blockId;
      button.classList.toggle('is-active', active);
      if (actor) button.setAttribute('aria-pressed', String(active));
      else if (active) button.setAttribute('aria-current', 'true');
      else button.removeAttribute('aria-current');
    }
  }

  function update(items, scripts, reset = false) {
    // Movement and most field edits don't change this outline. Never rebuild it
    // on selection, a pointermove, or a runtime frame.
    const next = JSON.stringify([items, scripts, t('spriteList')]);
    if (signature === next && !reset) return;
    signature = next;
    root.setAttribute('aria-label', t('tabScene'));
    const children = document.createDocumentFragment();
    const common = element('li', 'tree-common');
    common.append(element('strong', 'tree-heading', t('spriteMain')));
    const shared = element('ul');
    common.append(shared);
    for (const row of scripts.filter(s => s.owner == null)) {
      entry(shared, row.label, 'treeBlock', row.id);
    }
    if (shared.children.length) children.append(common);
    if (items.length) {
      const group = element('li'), sprites = element('ul');
      group.append(element('div', 'tree-heading', t('spriteList') + ' · ' + items.length), sprites);
      for (const actor of items) {
        const node = entry(sprites, actor.label, 'treeOwner', actor.id, actor);
        const nested = element('ul', 'tree-scripts');
        for (const row of scripts.filter(s => s.owner === actor.id)) {
          entry(nested, row.label, 'treeBlock', row.id);
        }
        if (nested.children.length) node.append(nested);
      }
      children.append(group);
    } else if (!scripts.length) {
      children.append(element('li', 'tree-empty', t('noSprites')));
    }
    root.replaceChildren(children);
    select(owner, script);
  }

  return { update, select, running(on) { root.inert = on; } };
}
