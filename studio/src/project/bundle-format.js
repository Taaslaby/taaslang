// Portable file format. No Blockly, DOM, VM, module imports or media decoding.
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

function manifestFor({ modules, game = 'оонньуу@2' }, assets, media) {
  return {
    format: FORMAT, version: media.length ? 3 : assets.length || modules.length ? 2 : 1, profile: PROFILE,
    entry: 'workspace', sourceOfTruth: 'blockly',
    builtins: [game],
    modules, assets, ...(media.length && { media }),
  };
}

// Image bytes and WAV data have their own bounded registry. Animation
// timelines, audio metadata, module references and blocks still count here.
const plainModules = modules => modules.map(({ name, fingerprint }) => ({ name, fingerprint }));

function body(manifest, workspace) {
  const clean = { ...manifest, assets: [], modules: plainModules(manifest.modules) };
  if (manifest.media) clean.media = manifest.media.map(asset =>
    asset.mime === 'audio/wav' || asset.mime === 'application/vnd.taas.vector+json'
      ? { id: asset.id, name: asset.name, mime: asset.mime,
          ...(asset.asset && { asset: asset.asset }),
          ...(asset.animation && { animation: asset.animation }) }
      : asset);
  return checked(JSON.stringify({ manifest: clean, workspace }), MAX_BYTES);
}

export function encodeProject(workspace, requirements, records = [], media = []) {
  const manifest = manifestFor(requirements, records, media);
  const text = body(manifest, workspace);
  if (!records.length && !media.length && !manifest.modules.some(ref => ref.data)) return text;
  return checked(JSON.stringify({ manifest, workspace }), MAX_PROJECT_BYTES);
}

export function parseProject(text, limit = MAX_PROJECT_BYTES) {
  checked(text, limit);
  let file;
  try { file = JSON.parse(text); } catch { invalid(); }
  only(file, ['manifest', 'workspace']);
  const { manifest } = file;
  if (!record(manifest) || manifest.format !== FORMAT) invalid();
  const { version, profile, modules, assets, media } = manifest;
  if (![1, 2, 3].includes(version) || profile !== PROFILE ||
      (version === 3 ? !Array.isArray(media) : Object.hasOwn(manifest, 'media'))) invalid('bundleVersion');
  if (!Array.isArray(modules) || !Array.isArray(assets)) invalid();
  if (version === 1) {
    if (modules.length || assets.length) invalid('bundleExternal');
    checked(text, MAX_BYTES);
  } else if (version === 2 ? !modules.length && !assets.length : !media.length) invalid();
  return file;
}

export function checkManifest({ manifest, workspace }, requirements, records = [], media = []) {
  // Embedded module files are verified by hash when they are connected.
  const expected = manifestFor(requirements, records, media);
  if (!sameData({ ...expected, modules: plainModules(expected.modules) },
    { ...manifest, modules: plainModules(manifest.modules) })) invalid();
  if (manifest.version >= 2) body(manifest, workspace);
}
