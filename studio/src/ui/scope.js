import { isSpriteHat } from '../modules/game.js';

// Only a view of the active editor context. No separate name, owner
// dropdown, form state, or serialized project setting lives here.
export function mountScope({ workspace, t, icon, picture: asset, name, rename }) {
  const root = document.getElementById('script-scope');
  const picture = document.getElementById('scope-icon');
  const label = document.getElementById('scope-name');
  const edit = document.getElementById('scope-rename');
  const focusBtn = document.getElementById('scope-focus');
  let last, focused = false, lastOwner = 0;

  function blockOwner(block) {
    return isSpriteHat(block) ? Number(block.getFieldValue('OWNER')) || 0 : 0;
  }

  function applyFocus(owner, center = false) {
    if (!workspace) return;
    let firstMatch = null;
    for (const top of workspace.getTopBlocks(true)) {
      const svg = top.getSvgRoot?.();
      if (!svg) continue;
      const match = blockOwner(top) === owner;
      svg.classList.toggle('taas-block-dimmed', focused && !match);
      svg.classList.toggle('taas-block-focused', focused && match);
      if (match && !firstMatch) firstMatch = top;
    }
    if (center && focused && firstMatch) workspace.centerOnBlock(firstMatch.id);
  }

  edit.addEventListener('click', () => {
    if (!edit.disabled && !edit.hidden) rename(edit);
  });
  focusBtn?.addEventListener('click', () => {
    focused = !focused;
    focusBtn.setAttribute('aria-pressed', String(focused));
    applyFocus(lastOwner, focused);
  });

  return (context, item, locked) => {
    const { owner, orphan, script, warning } = context;
    const ownerChanged = owner !== lastOwner;
    lastOwner = owner;
    const actor = item?.id === owner ? item : null;
    const title = actor ? name(actor) : orphan ? t('scopeMissing') + ' № ' + owner :
      owner ? '№ ' + owner : t('tabScene') + ' · ' + t('spriteMain');
    const key = actor ? asset(actor.asset) ?? actor.asset : orphan ? 'missing' : owner ? 'number' : 'scene';
    if (last !== key) {
      picture.replaceChildren(actor ? icon({ id: actor.id, asset: actor.asset }) : orphan ? '⚠' : owner ? '◇' : '▣');
      last = key;
    }
    const caption = (warning && !orphan ? '⚠ ' : '') + title;
    if (caption !== label.textContent) label.textContent = caption;
    root.title = warning || title;
    root.dataset.owner = String(owner);
    root.dataset.kind = orphan ? 'orphan' : owner ? 'actor' : 'scene';
    if (script) root.dataset.script = script;
    else delete root.dataset.script;
    edit.hidden = !actor;
    edit.disabled = !actor || locked;
    edit.title = t('actorRename') + ': ' + title;
    edit.setAttribute('aria-label', edit.title);
    if (focusBtn) {
      focusBtn.hidden = !workspace;
      focusBtn.title = t('scopeFocusTip');
      focusBtn.setAttribute('aria-label', focusBtn.title);
    }
    applyFocus(owner, ownerChanged && !script);
  };
}
