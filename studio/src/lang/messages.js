// Interface texts live in sah.json and ru.json; this module only loads them.
async function readJson(name) {
  const url = new URL(name, import.meta.url);
  if (typeof window === 'undefined' || url.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return JSON.parse(await readFile(url, 'utf8'));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error('i18n ' + name + ': HTTP ' + response.status);
  return response.json();
}

const [sah, ru] = await Promise.all([readJson('./sah.json'), readJson('./ru.json')]);

export const UI_TEXT = { sah: sah.ui, ru: ru.ui };
export const BLOCKLY_MSG = { sah: sah.blockly, ru: ru.blockly };
export const TOOLTIPS = { sah: sah.tooltips, ru: ru.tooltips };

const activeLang = () => (typeof document !== 'undefined' && document.documentElement.lang === 'ru' ? 'ru' : 'sah');

/** Dynamic Blockly tooltip backed by sah.json / ru.json. */
export const blockTip = (key) => () => TOOLTIPS[activeLang()][key] ?? TOOLTIPS.sah[key] ?? key;

export function applyBlocklyMsg(Blockly, lang = 'sah') {
  Object.assign(Blockly.Msg, BLOCKLY_MSG[lang] ?? BLOCKLY_MSG.sah);
}

export function applySakhaBlocklyMsg(Blockly) {
  applyBlocklyMsg(Blockly, 'sah');
}
