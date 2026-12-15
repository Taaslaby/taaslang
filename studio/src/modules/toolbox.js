import { labelledToolbox } from '../blockly/palette.js';
import { themeValue } from '../blockly/theme.js';
import { LIBRARY, libraryCategory } from './library.js';
import { registeredModules } from './registry.js';

// The palette is the base catalogue, then enabled library modules (custom
// icon, colour and blocks), then user-connected .taasm files.
const enabled = new Set();
export const libraryEnabled = id => enabled.has(id);
export function enableLibrary(id, on) {
  if (on === enabled.has(id)) return false;
  if (on) enabled.add(id);
  else enabled.delete(id);
  return true;
}

export function composeToolbox(toolbox) {
  const colour = themeValue('category-module-block');
  return labelledToolbox({
    ...toolbox,
    contents: [
      ...toolbox.contents,
      ...LIBRARY.filter(module => enabled.has(module.id)).map(libraryCategory),
      ...registeredModules().map(entry => ({
        kind: 'category', name: entry.info.name, colour, contents: entry.blocks,
      })),
    ],
  });
}
