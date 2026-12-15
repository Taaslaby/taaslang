// Offline helper: use the same validated conversion as Studio. Writes a
// separate file, never overwrites the original or a previous conversion.
//   node examples/game/migrate-bundles.mjs examples/game/lantern.taasbundle
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { inspectPng } from '../../studio/src/project/png.js';
import { useAssets } from '../../studio/src/blockly/asset-fields.js';

const require = createRequire(new URL('../../studio/package.json', import.meta.url));
const Blockly = require('blockly');
globalThis.window = { Blockly };
const { registerTaasBlocks } = await import('../../studio/src/blockly/blocks.js');
const { readProject, saveBundle } = await import('../../studio/src/blockly/bundle.js');
registerTaasBlocks();

export async function migrate(bundle) {
  // Node checks embedded PNG structure/CRC. Studio additionally decodes
  // each image before accepting the converted project.
  const text = typeof bundle === 'string' ? bundle : JSON.stringify(bundle);
  const { workspace, assets } = await readProject(Blockly, text, bytes => ({ ...inspectPng(bytes), close() {} }));
  const ws = new Blockly.Workspace();
  try {
    useAssets(ws, assets);
    Blockly.serialization.workspaces.load(workspace, ws);
    return JSON.parse(saveBundle(Blockly, ws));
  } finally {
    ws.dispose();
    assets.dispose();
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  for (const path of process.argv.slice(2)) {
    if (!/\.taasbundle$/i.test(path)) throw new Error('Expected .taasbundle');
    const result = await migrate(readFileSync(path, 'utf8'));
    const output = path.replace(/\.taasbundle$/i, '-migrated.taasbundle');
    writeFileSync(output, JSON.stringify(result), { flag: 'wx' });
    console.log('migrated', output);
  }
}
