// Only a view of the active editor context. No separate name, owner
// dropdown, form state, or serialized project setting lives here.
export function mountScope({ t, icon, picture: asset, name, rename }) {
  const root = document.getElementById('script-scope');
  const picture = document.getElementById('scope-icon');
  const label = document.getElementById('scope-name');
  const edit = document.getElementById('scope-rename');
  let last;
  edit.addEventListener('click', () => {
    if (!edit.disabled && !edit.hidden) rename(edit);
  });

  return (context, item, locked) => {
    const { owner, orphan, script, warning } = context;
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
  };
}
