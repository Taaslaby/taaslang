// Deliberately small DTCG 2025.10 profile for Studio, not a general schema validator.
import { readFile, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const SCHEMA = 'https://www.designtokens.org/schemas/2025.10/format.json';
const types = new Set(['color', 'dimension', 'duration', 'fontFamily', 'fontWeight', 'number']);
const record = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => Object.hasOwn(value, key);
const cssName = path => '--' + path.replace(/^semantic\./, '').replaceAll('.', '-');
const banner = '/* Generated from design/studio.tokens.json. Run npm run tokens:build. */\n';

function expect(ok, path, message) {
  if (!ok) throw new Error((path || '<root>') + ': ' + message);
}

function literal(type, value, path) {
  switch (type) {
    case 'color': {
      const unit = n => Number.isFinite(n) && n >= 0 && n <= 1;
      expect(record(value) && value.colorSpace === 'srgb' &&
        Object.keys(value).every(key => ['colorSpace', 'components', 'alpha'].includes(key)) &&
        Array.isArray(value.components) && value.components.length === 3 && value.components.every(unit) &&
        (!own(value, 'alpha') || unit(value.alpha)), path, 'expected numeric sRGB and optional alpha (0..1)');
      const channels = [...value.components];
      if (value.alpha !== undefined && value.alpha !== 1) channels.push(value.alpha);
      return '#' + channels.map(n => Math.round(n * 255).toString(16).padStart(2, '0')).join('');
    }
    case 'dimension':
      expect(record(value) && Object.keys(value).length === 2 &&
        ['px', 'rem'].includes(value.unit) && Number.isFinite(value.value), path, 'expected dimension in px/rem');
      return value.value + value.unit;
    case 'duration':
      expect(record(value) && Object.keys(value).length === 2 &&
        ['ms', 's'].includes(value.unit) && Number.isFinite(value.value) && value.value >= 0,
        path, 'expected nonnegative duration in ms/s');
      return value.value + value.unit;
    case 'fontFamily': {
      const names = Array.isArray(value) ? value : [value];
      expect(names.length && names.every(n => typeof n === 'string' && /^[a-z][a-z0-9 -]*$/i.test(n)),
        path, 'expected family names, not a CSS declaration');
      return names.map(n => n.includes(' ') ? JSON.stringify(n) : n).join(', ');
    }
    case 'fontWeight':
      expect(Number.isInteger(value) && value >= 1 && value <= 1000, path, 'expected numeric font weight');
      return String(value);
    case 'number':
      expect(Number.isFinite(value), path, 'expected finite number');
      return String(value);
    default:
      throw new Error(path + ': missing or unsupported $type');
  }
}

export function compileTokens(document) {
  expect(record(document) && document.$schema === SCHEMA, '', 'expected DTCG 2025.10 schema');
  const tokens = new Map();
  const names = new Map();

  function walk(node, path, inherited) {
    expect(record(node), path, 'expected a group or token');
    const leaf = own(node, '$value');
    const type = own(node, '$type') ? node.$type : inherited;
    expect(type === undefined || types.has(type), path, 'unsupported $type');
    for (const key of Object.keys(node)) {
      if (key === '$type' || key === '$description' || (!path && key === '$schema')) continue;
      if (leaf && key === '$value') continue;
      expect(!leaf && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(key), path, 'invalid key: ' + key);
      walk(node[key], path ? path + '.' + key : key, type);
    }
    if (!leaf) return;
    expect(path, path, 'root must be a group');
    const name = cssName(path);
    expect(!names.has(name), path, 'duplicate CSS name ' + name + ' from ' + names.get(name));
    names.set(name, path);
    tokens.set(path, { name, type, value: node.$value });
  }

  walk(document, '', undefined);
  expect(tokens.size, '', 'no tokens');
  const active = new Set();
  function resolve(path) {
    const token = tokens.get(path);
    expect(token, path, 'unresolved alias from ' + [...active].at(-1));
    expect(!active.has(path), path, 'cyclic alias: ' + [...active, path].join(' → '));
    if (token.css !== undefined) return token;
    active.add(path);
    const ref = typeof token.value === 'string' && /^\{([^{}]+)\}$/.exec(token.value);
    if (ref) {
      const target = resolve(ref[1]);
      expect(!token.type || token.type === target.type, path, 'alias type mismatch with ' + ref[1]);
      token.type = target.type;
      token.resolved = target.resolved;
      token.css = 'var(' + target.name + ')';
    } else {
      token.css = token.resolved = literal(token.type, token.value, path);
    }
    active.delete(path);
    return token;
  }

  const declarations = [];
  const theme = {};
  for (const path of [...tokens.keys()].sort()) {
    const { name, css, resolved } = resolve(path);
    declarations.push('  ' + name + ': ' + css + ';');
    // Blockly colour parsers and headless workspaces need literal values.
    if (/^(semantic\.(category\.[^.]+\.block$|workspace\.)|component\.editor\.)/.test(path)) {
      theme[name] = resolved;
    }
  }
  return {
    css: banner + ':root {\n' + declarations.join('\n') + '\n}\n',
    js: banner + 'export const defaults = ' + JSON.stringify(theme, null, 2) + ';\n',
    count: tokens.size,
  };
}

export async function syncTokens(check = true, base = new URL('../', import.meta.url)) {
  const input = await readFile(new URL('design/studio.tokens.json', base), 'utf8');
  const { css, js, count } = compileTokens(JSON.parse(input));
  const outputs = [['styles/tokens.css', css], ['src/blockly/theme.generated.js', js]];
  for (const [file, text] of outputs) {
    const url = new URL(file, base);
    if (!check) await writeFile(url, text, 'utf8');
    else {
      const current = await readFile(url, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return '';
      });
      expect(current.replaceAll('\r\n', '\n') === text, file, 'token drift; run npm --prefix studio run tokens:build');
    }
  }
  return count;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const mode = process.argv[2];
  if (!['--check', '--build'].includes(mode)) throw new Error('Expected --check or --build');
  console.log('Studio tokens ' + mode + ': ' + await syncTokens(mode === '--check'));
}
