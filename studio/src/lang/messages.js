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

// null is reserved for pending UI translations only. Keep the corresponding
// Russian copy in ru.ui, never a guess or a duplicated foreign string in sah.ui.
// Missing keys stay missing, so dictionary parity is still checked by tests.
const sakhaUI = Object.fromEntries(Object.entries(sah.ui).map(([key, text]) =>
  [key, text === null ? ru.ui[key] : text]));
export const UI_TEXT = { sah: sakhaUI, ru: ru.ui };
export const TOKENS = { sah: sah.tokens, ru: ru.tokens };
export const BLOCKLY_MSG = { sah: sah.blockly, ru: ru.blockly };
export const TOOLTIPS = { sah: sah.tooltips, ru: ru.tooltips };

const activeLang = () => (typeof document !== 'undefined' && document.documentElement.lang === 'ru' ? 'ru' : 'sah');

/** Look up any UI string or shared token key in the given language (falls back to Sakha, then key). */
export const resolveText = (key, lang = activeLang()) =>
  UI_TEXT[lang]?.[key] ?? TOKENS[lang]?.[key] ?? UI_TEXT.sah[key] ?? TOKENS.sah[key] ?? key;

/** Direct lookup of a shared text token from sah.json / ru.json ("action.save", "editor.grid", ...). */
export const tok = (key, lang = activeLang()) => TOKENS[lang]?.[key] ?? TOKENS.sah[key] ?? key;

/** Dynamic Blockly tooltip backed by sah.json / ru.json. */
export const blockTip = (key) => () => TOOLTIPS[activeLang()][key] ?? TOOLTIPS.sah[key] ?? key;

export function applyBlocklyMsg(Blockly, lang = 'sah') {
  Object.assign(Blockly.Msg, BLOCKLY_MSG[lang] ?? BLOCKLY_MSG.sah);
}

export function applySakhaBlocklyMsg(Blockly) {
  applyBlocklyMsg(Blockly, 'sah');
}
