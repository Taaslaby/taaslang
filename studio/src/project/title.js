// Document names are file stems, never paths. The browser owns the actual
// download destination and may add a suffix such as " (1)".
const EXT = /\.taasbundle$/iu;
const RESERVED = /^(?:con|prn|aux|nul|conin\$|conout\$|(?:com|lpt)[1-9¹²³])(?:\s*\.|$)/iu;
const INVALID = /[<>:"/\\|?*\p{Cc}\p{Cf}\p{Cs}]/u;
const LIMIT = 48;

export function projectTitle(value) {
  if (typeof value !== 'string' || INVALID.test(value)) return '';
  const stem = value.normalize('NFC').trim().replace(EXT, '').trim();
  if (!stem || [...stem].length > LIMIT || stem.endsWith('.') || stem.startsWith('.') ||
      RESERVED.test(stem) || /\.(?:taasbundle|taas)$/iu.test(stem)) return '';
  return stem;
}

export function sameTitle(a, b) {
  return projectTitle(a).toLowerCase() === projectTitle(b).toLowerCase();
}

export function suggestCopy(name, suffix) {
  const end = ' (' + suffix + ')';
  return [...name].slice(0, LIMIT - [...end].length).join('').trimEnd() + end;
}

// Metadata belongs only to the single local slot. Keep manifest/workspace
// accessible to existing draft tooling, with no second encoding of PNG data.
// The bundle string is the compact JSON object returned by saveBundle.
export function localProject(bundle, name) {
  if (!name) return bundle;
  return '{"draftName":' + JSON.stringify(name) + ',' + bundle.slice(1);
}

export function readLocalProject(raw) {
  const file = JSON.parse(raw);
  if (!file || !Object.hasOwn(file, 'draftName')) return { text: raw, name: '' };
  const { draftName, ...bundle } = file;
  const name = projectTitle(draftName);
  if (!name || name !== draftName) throw new Error('bundleInvalid');
  return { text: JSON.stringify(bundle), name };
}
