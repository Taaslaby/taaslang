import { addFirstSprite } from '../blockly/sprite-model.js';
import { FOX } from './fox.js';

// Only offered on an actual empty workspace. The same action is reachable
// above the fold on a phone and through the inspector's existing + button.
export function mountFirstSprite({ B, workspace, t, icon, add }) {
  const button = document.getElementById('first-sprite');
  const choice = document.getElementById('first-sprite-look');
  const normal = add.textContent;
  function preview() {
    const asset = choice.value;
    const label = document.createElement('span');
    label.textContent = '+ ' + choice.selectedOptions[0].text;
    button.replaceChildren(icon({ id: 1, asset, costume: asset }), label);
    button.title = t('spriteAdd') + ': ' + choice.selectedOptions[0].text;
  }
  choice.addEventListener('change', preview);
  button.addEventListener('click', () => { if (!button.hidden) add.click(); });

  function show(empty, records) {
    button.hidden = choice.hidden = !empty;
    add.classList.toggle('ui-btn--primary', empty);
    add.textContent = empty ? '+ ' + t('spriteAdd') : normal;
    if (!empty) return;
    choice.setAttribute('aria-label', t('spriteLook'));
    const selected = document.getElementById('asset-select').value || choice.value || FOX;
    choice.replaceChildren(new Option(t('firstFox'), FOX), new Option(t('spriteDefault'), 'default'),
      ...records.map(file => new Option(file.name, file.id)));
    if ([...choice.options].some(o => o.value === selected)) choice.value = selected;
    preview();
  }
  return {
    show,
    create: () => !choice.hidden && addFirstSprite(B, workspace, choice.value),
  };
}
