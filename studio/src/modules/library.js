// First-party module library: custom blocks, colours and icons described by
// /modules/<name>/module.json. library.json is generated (npm run modules:build)
// and contains validated data only; the module code itself lives in the runtime.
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

const russian = () => typeof document !== 'undefined' && document.documentElement.lang === 'ru';
const say = pair => russian() ? pair.ru : pair.sah;

function field(arg) {
  if (arg.type === 'choice') {
    return {
      type: 'field_dropdown', name: arg.slot,
      options: () => arg.options.map(option => [say(option), option.value]),
    };
  }
  return { type: 'input_value', name: arg.slot, ...(arg.type === 'number' && { check: 'Number' }) };
}

export function libraryBlocks() {
  return LIBRARY.flatMap(module => module.blocks.map(block => {
    const signature = ': ' + module.alias + '.' + block.call + '(' + block.args.map(arg => arg.slot).join(', ') + ')';
    const definition = {
      type: blockType(module, block),
      message0: block.label,
      args0: block.args.map(field),
      colour: module.colour,
      inputsInline: true,
      tooltip: () => say(block.tip) + signature,
    };
    if (block.kind === 'value') definition.output = block.output;
    else {
      definition.previousStatement = null;
      definition.nextStatement = null;
    }
    return definition;
  }));
}

// One palette category per module; choice fields keep their own defaults.
export function libraryCategory(module) {
  return {
    kind: 'category',
    name: say(module.title),
    colour: module.colour,
    cssconfig: { icon: libraryIcon(module) },
    contents: module.blocks.map(block => ({
      kind: 'block',
      type: blockType(module, block),
      fields: Object.fromEntries(block.args.filter(arg => arg.type === 'choice').map(arg => [arg.slot, arg.default])),
      inputs: Object.fromEntries(block.args.filter(arg => arg.type !== 'choice').map(arg => [arg.slot, {
        shadow: arg.type === 'number'
          ? { type: 'taas_number', fields: { NUM: arg.default } }
          : { type: 'taas_text', fields: { TEXT: arg.default } },
      }])),
    })),
  };
}

export function installLibraryGenerator(generator, ORDER) {
  for (const module of LIBRARY) {
    for (const block of module.blocks) {
      generator.forBlock[blockType(module, block)] = (node, g) => {
        let alias = g.taasModules.get(module.name);
        if (!alias) {
          let n = 1;
          do { alias = n === 1 ? module.alias : module.alias + n; n++; } while (g.taasUsedAliases.has(alias));
          g.taasModules.set(module.name, alias);
          g.taasUsedAliases.add(alias);
        }
        const args = block.args.map(arg => {
          if (arg.type === 'choice') return JSON.stringify(node.getFieldValue(arg.slot) ?? arg.default);
          return g.valueToCode(node, arg.slot, ORDER.NONE) ||
            (arg.type === 'number' ? String(arg.default) : JSON.stringify(arg.default));
        });
        const call = alias + '.' + block.call + '(' + args.join(', ') + ')';
        return block.kind === 'value' ? [call, ORDER.ATOMIC] : call + '\n';
      };
    }
  }
}

// Icons and tab colours come from the manifests, so they are injected as one
// stylesheet instead of being listed by hand in blockly.css.
export function libraryStyles() {
  return LIBRARY.map(module => {
    const icon = '.' + libraryIcon(module);
    const art = 'url("data:image/svg+xml,' + encodeURIComponent(module.icon) + '")';
    return icon + ' { --category-art: ' + art + '; }\n' +
      '#blockly-div .blocklyToolboxCategoryContainer:has(' + icon + ') { --swatch: ' + module.colour + '; }';
  }).join('\n');
}
