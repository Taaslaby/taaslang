import { execFileSync } from 'node:child_process';
import { copyFile, cp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { syncTokens } from './tokens.js';
import { syncLibrary } from './modules.js';

// Fail before touching dist when the source and checked-in theme disagree.
await syncTokens();
await syncLibrary();

const studio = fileURLToPath(new URL('../', import.meta.url));
const root = fileURLToPath(new URL('../../', import.meta.url));
const out = join(studio, 'dist');
const target = join(root, 'target', 'studio-wasm');
const buildArgs = [
  'build', '--locked', '--release', '--target', 'wasm32-unknown-unknown',
  '--target-dir', target, '-p', 'taas-studio-runtime',
];
const blockly = join(studio, 'node_modules', 'blockly');
try {
  await readFile(join(blockly, 'blockly_compressed.js'));
} catch {
  throw new Error('Сначала выполните npm ci --prefix studio из корня TaasLang.');
}
execFileSync('cargo', buildArgs, { cwd: root, stdio: 'inherit' });

await mkdir(out, { recursive: true });
await copyFile(join(studio, 'ui-kit.html'), join(out, 'ui-kit.html'));
await copyFile(join(studio, 'icon-kit.html'), join(out, 'icon-kit.html'));
for (const part of ['src', 'styles', 'assets']) {
  await cp(join(studio, part), join(out, part), { recursive: true });
}
for (const asset of ['blockly_compressed.js', 'blocks_compressed.js', 'msg/ru.js']) {
  const relative = join('node_modules', 'blockly', asset);
  await mkdir(join(out, relative, '..'), { recursive: true });
  await copyFile(join(studio, relative), join(out, relative));
}
await cp(join(blockly, 'media'), join(out, 'node_modules', 'blockly', 'media'), { recursive: true });
await mkdir(join(out, 'wasm'), { recursive: true });
const moduleName = 'taas_studio_runtime.wasm';
await copyFile(join(target, 'wasm32-unknown-unknown', 'release', moduleName), join(out, 'wasm', moduleName));
const index = await readFile(join(studio, 'index.html'), 'utf8');
if (!index.includes('<html lang="sah">')) throw new Error('Не найдена точка подключения WebAssembly.');
await writeFile(join(out, 'index.html'), index.replace('<html lang="sah">', '<html lang="sah" data-runtime="wasm">'));
console.log('Готово: ' + out);
