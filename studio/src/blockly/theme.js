import { defaults } from './theme.generated.js';

// Blockly parses colours in JS, not CSS. Resolve the page's actual theme
// at boot or theme switch; headless workspaces use the generated defaults.
const root = typeof document === 'undefined' ? null : getComputedStyle(document.documentElement);

export function themeValue(name) {
  const prop = '--' + name;
  if (!Object.hasOwn(defaults, prop)) throw new Error('Missing Blockly token: ' + prop);
  return root?.getPropertyValue(prop).trim() || defaults[prop];
}

export const COLORS = Object.fromEntries(
  ['events', 'motion', 'looks', 'control', 'sensing', 'operators', 'variables', 'functions', 'output']
    .map(name => [name, themeValue('category-' + name + '-block')]),
);
