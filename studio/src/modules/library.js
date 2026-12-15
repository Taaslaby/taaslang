// First-party module library: custom blocks, colours and icons described by
// /modules/<name>/module.json. library.json is generated (npm run modules:build)
// and shares the exact same manifest builder as user-loaded TAASMOD2 files.
import { buildBlockDefinition, buildBlockGenerator, buildCategory, buildIconStyle } from './manifest.js';

const catalogue = new URL('./library.json', import.meta.url);
async function readCatalogue() {
  if (typeof window === 'undefined' || catalogue.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return JSON.parse(await readFile(catalogue, 'utf8'));
  }
  const response = await fetch(catalogue);
  if (!response.ok) throw new Error('Module library: HTTP ' + response.status);
  return response.json();
}
const library = await readCatalogue();
if (library.schema !== 1) throw new Error('Unsupported module library catalogue');

export const LIBRARY = library.modules;
const blockType = (module, block) => 'taas_' + module.id + '_' + block.id;
const owners = new Map(LIBRARY.flatMap(module => module.blocks.map(block => [blockType(module, block), module])));
export const LIBRARY_TYPES = new Set(owners.keys());
export const libraryModuleOf = type => owners.get(type);
export const libraryIcon = module => 'taas-icon-lib-' + module.id;

export function libraryBlocks() {
  return LIBRARY.flatMap(module =>
    module.blocks.map(block => buildBlockDefinition(blockType(module, block), module, block)),
  );
}

export function libraryCategory(module) {
  return buildCategory(module, blockType, libraryIcon(module));
}

export function installLibraryGenerator(generator, ORDER) {
  for (const module of LIBRARY) {
    for (const block of module.blocks) {
      generator.forBlock[blockType(module, block)] = buildBlockGenerator(module, block, ORDER);
    }
  }
}

export function libraryStyles() {
  return LIBRARY.map(module => buildIconStyle(module, libraryIcon(module))).join('\n');
}
