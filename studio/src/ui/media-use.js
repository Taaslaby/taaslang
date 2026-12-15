import { popupSurface } from './popup.js';

const make = (tag, text = '', klass = '') => {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = klass;
  return node;
};

const NEW = 'new';

// The only answer is a destination. Previewing a row, moving focus and
// changing the selectors never write to Blockly or play the asset.
export function chooseMediaScript({ t, opener, signal, name, actors, selected, scripts, unchanged }) {
  return popupSurface({ opener, signal }, (panel, finish) => {
    panel.classList.add('media-insert-popup');
    panel.setAttribute('aria-labelledby', 'media-insert-title');
    panel.setAttribute('aria-describedby', 'media-insert-name');
    const heading = make('h2', t('mediaInsertIntoScript'));
    heading.id = 'media-insert-title';
    const asset = make('p', name, 'media-insert-name');
    asset.id = 'media-insert-name';

    function field(key, label) {
      const row = make('label', '', 'media-insert-field');
      const select = make('select', '', 'ui-field');
      select.id = 'media-insert-' + key;
      row.append(make('span', t(label)), select);
      return { row, select };
    }
    const owner = field('owner', 'game.sprite');
    const event = field('event', 'game.event');
    const script = field('script', 'editor.script');
    const portrait = make('span', '', 'media-insert-portrait');
    portrait.setAttribute('aria-hidden', 'true');
    const who = make('div', '', 'media-insert-owner');
    who.append(portrait, owner.row);
    owner.select.append(...actors.map(actor => new Option(actor.label, String(actor.id))));
    if (actors.some(actor => actor.id === selected)) owner.select.value = String(selected);
    event.select.append(new Option(t('game.onClick'), 'click'), new Option(t('game.onStart'), 'start'));

    const hint = make('p', '', 'media-insert-hint');
    hint.setAttribute('role', 'status');
    const error = make('p', '', 'ui-popup-error');
    error.setAttribute('role', 'alert');

    function action(text, style, run) {
      const button = make('button', text, 'ui-btn ui-btn--' + style);
      button.type = 'button';
      button.addEventListener('click', run);
      return button;
    }
    const cancel = action(t('action.cancel'), 'secondary', () => finish(false));
    cancel.dataset.popupAction = 'cancel';
    const apply = action(t('action.paste'), 'primary', commit);
    apply.id = 'media-insert-apply';
    const footer = make('div', '', 'ui-popup-actions');
    footer.append(cancel, apply);
    panel.append(heading, asset, who, event.row, script.row, hint, error, footer);

    let matches = [];
    function applyState() {
      const choice = script.select.value;
      apply.disabled = !actors.length || (choice === NEW
        ? matches.some(row => row.enabled)
        : !matches.some(row => row.key === choice && row.accepts));
    }
    function rebuild() {
      const actor = actors.find(a => String(a.id) === owner.select.value);
      who.hidden = event.row.hidden = !actor;
      portrait.replaceChildren(...(actor ? [actor.icon()] : []));
      matches = actor ? scripts(actor.id, event.select.value).map(({ hat, enabled, accepts }, i) => ({
        key: 'hat:' + hat.id, id: hat.id, accepts, enabled,
        label: (i + 1) + ' · ' + (hat.getInputTargetBlock('BODY')?.toString(44) || t('status.empty')) +
          (!enabled ? ' · ' + t('status.off') : !accepts ? ' · ' + t('mediaInsertUnavailable') : ''),
      })) : [];
      const active = matches.filter(row => row.enabled);
      const options = [];
      if (matches.length > 1 && active.length) {
        const prompt = new Option(t('action.select') + '…', '');
        prompt.disabled = true;
        options.push(prompt);
      }
      for (const row of matches) {
        const option = new Option(row.label, row.key);
        option.disabled = !row.accepts;
        options.push(option);
      }
      if (!active.length) options.push(new Option(t('mediaNewScript'), NEW));
      script.select.replaceChildren(...options);
      script.select.value = !active.length ? NEW : matches.length === 1 ? matches[0].key : '';
      script.row.hidden = !actor || matches.length <= 1;
      hint.textContent = !actor ? t('noSprites') : !active.length ? t('mediaNewScript') :
        active.length > 1 ? t('mediaDuplicateScripts') : matches.length === 1
          ? t('editor.script') + ': ' + matches[0].label : '';
      error.textContent = '';
      applyState();
    }
    function commit() {
      if (apply.disabled) return;
      if (!unchanged()) {
        error.textContent = t('mediaInsertStale');
        return;
      }
      const choice = script.select.value;
      const scriptId = choice === NEW ? null : matches.find(row => row.key === choice)?.id;
      if (scriptId === undefined) return;
      finish({ owner: Number(owner.select.value), event: event.select.value, scriptId });
    }
    owner.select.addEventListener('change', rebuild);
    event.select.addEventListener('change', rebuild);
    script.select.addEventListener('change', applyState);
    rebuild();
    return {
      initial: () => actors.length ? owner.select : cancel,
      order: () => [...(actors.length ? [owner.select, event.select] : []),
        ...(!script.row.hidden ? [script.select] : []), cancel, ...(!apply.disabled ? [apply] : [])],
    };
  });
}
