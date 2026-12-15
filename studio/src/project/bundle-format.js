// Portable file format. No Blockly, DOM, VM, module imports or PNG decoding.
// Both saving and opening account for the exact same UTF-8 bytes.
export const MAX_PROJECT_BYTES = 12 * 1024 * 1024;
export const MAX_BYTES = 512 * 1024;
const FORMAT = 'taasbundle', PROFILE = 'studio-2d';
const encoder = new TextEncoder();
export const invalid = (key = 'bundleInvalid') => { throw new Error(key); };
export const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
export function only(value, keys) {
  if (!record(value) || Object.keys(value).some(key => !keys.includes(key))) invalid();
}

export function sameData(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' ||
      Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length &&
    keys.every(k => Object.hasOwn(b, k) && sameData(a[k], b[k]));
}

function checked(text, limit) {
  if (text.length > limit || encoder.encode(text).length > limit) invalid('bundleLarge');
  return text;
}

function manifestFor({ story, modules, game = 'оонньуу@2' }, assets) {
  return {
    format: FORMAT, version: assets.length || modules.length ? 2 : 1, profile: PROFILE,
    entry: 'workspace', sourceOfTruth: 'blockly',
    builtins: story ? [game, 'кэпсээн@1'] : [game],
    modules, assets,
  };
}

// Strip only the PNG records: module names, fingerprints and all workspace
// data still count towards 512 KiB. Check after validating workspace depth.
function body(manifest, workspace) {
  const clean = manifest.assets.length ? { ...manifest, assets: [] } : manifest;
  return checked(JSON.stringify({ manifest: clean, workspace }), MAX_BYTES);
}

export function encodeProject(workspace, requirements, records = []) {
  const manifest = manifestFor(requirements, records);
  const text = body(manifest, workspace);
  if (!records.length) return text; // PNG-free body already contains the full envelope.
  return checked(JSON.stringify({ manifest, workspace }), MAX_PROJECT_BYTES);
}

export function parseProject(text, limit = MAX_PROJECT_BYTES) {
  checked(text, limit);
  let file;
  try { file = JSON.parse(text); } catch { invalid(); }
  only(file, ['manifest', 'workspace']);
  const { manifest } = file;
  if (!record(manifest) || manifest.format !== FORMAT) invalid();
  const { version, profile, modules, assets } = manifest;
  if (![1, 2].includes(version) || profile !== PROFILE) invalid('bundleVersion');
  if (!Array.isArray(modules) || !Array.isArray(assets)) invalid();
  if (version === 1) {
    if (modules.length || assets.length) invalid('bundleExternal');
    checked(text, MAX_BYTES);
  } else if (!modules.length && !assets.length) invalid();
  return file;
}

export function checkManifest({ manifest, workspace }, requirements, records = []) {
  if (!sameData(manifestFor(requirements, records), manifest)) invalid();
  if (manifest.version === 2) body(manifest, workspace);
}
