import { MAX_ITEMS } from '../game/sprites.js';
import { pictureField, mediaField } from '../blockly/asset-fields.js';

// game.json is emitted by `taas module describe оонньуу`, not maintained by hand.
const catalogue = new URL('./game.json', import.meta.url);
// The standalone Node tests use the same file. fetch().json() also works on
// older static hosts that serve JSON as application/octet-stream.
async function readCatalogue() {
  if (typeof window === 'undefined' || catalogue.protocol === 'file:') {
    const { readFile } = await import('node:fs/promises');
    return JSON.parse(await readFile(catalogue, 'utf8'));
  }
  const response = await fetch(catalogue);
  if (!response.ok) throw new Error('Game catalogue: HTTP ' + response.status);
  return response.json();
}
const game = await readCatalogue();

if (game.schema !== 1 || game.version !== 2) throw new Error('Unsupported game module catalogue');
const commands = game.exports.filter(cmd => cmd.block);
export const GAME_NAME = game.name;
export const GAME_BUILTIN = game.name + '@' + game.version;
const hats = new Set(commands.filter(c => c.args.some(a => a.type === 'callback') && c.args.some(a => a.slot === 'OWNER')).map(c => c.block.id));
export const isSpriteHat = block => hats.has(block?.type);
export const isSceneHat = block => block?.type === 'taas_game_level';
export const GAME_BLOCKS = new Set(['taas_on_tick', ...commands.map(cmd => cmd.block.id)]);

const keys = [
  ['← Хаҥас', 'Left'], ['→ Уҥа', 'Right'], ['↑ Үөһэ', 'Up'], ['↓ Аллараа', 'Down'],
  ['␣ Пробел', 'Space'], ['↵ Enter', 'Enter'], ['⇧ Shift', 'Shift'],
  ['W', 'W'], ['A', 'A'], ['S', 'S'], ['D', 'D'],
  ['E', 'E'], ['Q', 'Q'], ['R', 'R'], ['F', 'F'], ['Z', 'Z'], ['X', 'X'], ['C', 'C'],
  ['0', '0'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'],
  ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8'], ['9', '9'],
];
const sides = [['← хаҥас', 'хаҥас'], ['→ уҥа', 'уҥа']];
const hudColors = [
  ['Күөх', '#2e9d68'], ['Кыһыл', '#d94f45'], ['Халлаан', '#2d7dd2'],
  ['Араҕас', '#d99b1e'], ['Бирюза', '#2c6f65'], ['Үрүҥ', '#ffffff'], ['Хара', '#1c2430'],
];
const hudStyles = [
  ['Төрүт', 'solid'],
  ['Пиксель', 'pixel'],
  ['Контур', 'outline'],
  ['Өстүөкүлэ', 'glass'],
];
// «Фон өҥө» and HUD panels/styles take any colour expression; HUD bars keep their short colour list.
const FREE_COLOUR = new Set(['taas_game_background_color', 'taas_game_hud_panel']);
const isField = (id, arg) => FIELD_SLOTS.has(arg.slot) && !(arg.slot === 'COLOR' && FREE_COLOUR.has(id));
function input(arg, id) {
  if (arg.slot === 'SIGNAL' || arg.slot === 'LABEL' || arg.slot === 'TAG' || arg.slot === 'ID' || arg.slot === 'SCENE') {
    return { type: 'field_input', name: arg.slot, text: arg.default };
  }
  if (arg.slot === 'STYLE') {
    return { type: 'field_dropdown', name: 'STYLE', options: hudStyles };
  }
  if (arg.slot === 'COLOR' && !FREE_COLOUR.has(id)) {
    return { type: 'field_dropdown', name: 'COLOR', options: hudColors };
  }
  if (arg.slot === 'PARENT') return { type: 'field_taas_actor', name: 'PARENT' };
  if (arg.slot === 'OWNER' || arg.slot === 'TARGET' || arg.slot === 'OBJECT') {
    return { type: 'field_taas_actor', name: arg.slot };
  }
  if (arg.slot === 'INDEX') return {
    type: 'field_dropdown', name: arg.slot,
    options: Array.from({ length: MAX_ITEMS }, (_, n) => [String(n + 1), String(n + 1)]),
  };
  if (arg.slot === 'ASSET') return pictureField(arg.slot);
  if (arg.slot === 'KEY') return { type: 'field_taas_choice', picker: 'key', name: arg.slot, options: keys };
  if (arg.slot === 'SIDE') return { type: 'field_taas_choice', picker: 'side', name: arg.slot, options: sides };
  if (arg.slot === 'SOUND' || arg.slot === 'ANIMATION') return mediaField(arg.slot);
  // Text sockets historically allowed untyped variables. Do not disconnect old projects.
  const value = { type: 'input_value', name: arg.slot };
  if (arg.type === 'number') value.check = 'Number';
  return value;
}

export function gameBlocks(colors) {
  return commands.map(({ block, args, result, name, labels }) => {
    const sig = ': о.' + name + '(' + args.map(a => a.type === 'text' ? JSON.stringify(a.default) : a.default).join(', ') + ')';
    const format = text => text.replace(/%(\d+)/g, (_, i) => args[Number(i) - 1].slot) + sig;
    const definition = {
      type: block.id,
      message0: labels.sah,
      colour: colors[block.category],
      tooltip: () => format(typeof document !== 'undefined' && document.documentElement.lang === 'ru'
        ? labels.ru : (labels.tip || labels.ru)),
    };
    if (args.some(arg => arg.type === 'callback')) {
      definition.args0 = args.filter(arg => arg.type !== 'callback').map(arg => input(arg, block.id));
      definition.message1 = '%1';
      definition.args1 = [{ type: 'input_statement', name: 'BODY' }];
      if (block.statement) {
        definition.inputsInline = true;
        definition.previousStatement = null;
        definition.nextStatement = null;
      } else {
        definition.hat = 'cap';
      }
      return definition;
    }
    if (args.length) definition.args0 = args.map(arg => input(arg, block.id));
    if (result === 'void' || block.statement) {
      definition.inputsInline = true;
      definition.previousStatement = null;
      definition.nextStatement = null;
    } else {
      definition.output = result === 'boolean' ? 'Boolean' : result === 'text' ? 'String' : result === 'handle' ? null : 'Number';
    }
    return definition;
  });
}

const FIELD_SLOTS = new Set(['KEY', 'SOUND', 'ANIMATION', 'SIDE', 'ASSET', 'INDEX', 'OWNER', 'PARENT', 'TARGET', 'OBJECT', 'TAG', 'SIGNAL', 'LABEL', 'ID', 'SCENE', 'COLOR', 'STYLE', 'BODY']);

export function gameToolbox(category) {
  return commands.filter(cmd => cmd.block.category === category).map(({ block, args }) => {
    const inputs = {};
    for (const arg of args) {
      if (isField(block.id, arg)) continue;
      const isColour = arg.slot === 'COLOR' || arg.slot === 'BG' || arg.slot === 'FG';
      const shadow = arg.type === 'number'
        ? { type: 'taas_number', fields: { NUM: Number(arg.default) } }
        : { type: isColour ? 'taas_colour' : 'taas_text', fields: { TEXT: arg.default } };
      inputs[arg.slot] = { shadow };
    }
    return { kind: 'block', type: block.id, inputs };
  });
}

export function installGameGenerator(generator, order) {
  generator.signalIndex = 0;
  generator.sceneIndex = 0;
  generator.hudBtnIndex = 0;
  for (const cmd of commands) {
    generator.forBlock[cmd.block.id] = (block, g) => {
      // The message is an escaped string, never part of a Taas identifier.
      // Distinct hats may listen to the same message on the same sprite.
      const spriteHat = isSpriteHat(block);
      const sceneHat = isSceneHat(block);
      const callbackStmt = cmd.block.statement && cmd.args.some(arg => arg.type === 'callback');
      let suffix = spriteHat && cmd.args.some(arg => arg.slot === 'SIGNAL') ? '_' + ++g.signalIndex : '';
      if (spriteHat && cmd.args.some(arg => arg.slot === 'KEY')) {
        suffix = '_' + String(block.getFieldValue('KEY') || 'Space').replace(/[^A-Za-z0-9_]/g, '_') + '_' + (++g.signalIndex);
      }
      // Different directed pairs share an owner. Changing a label must
      // not rename generated functions or alter a saved reference.
      if (spriteHat && cmd.args.some(arg => arg.slot === 'TARGET')) {
        const target = block.getFieldValue('TARGET');
        suffix = target.startsWith('tag:') ? '_' + target.slice(4).replace(/[^\p{L}\p{N}_]/gu, '_') : '_' + Number(target);
      }
      const name = spriteHat
        ? 'спрайт_' + Number(block.getFieldValue('OWNER')) + '_' + cmd.name + suffix
        : sceneHat
          ? 'сцена_' + (++g.sceneIndex)
          : callbackStmt
            ? 'худ_кнопка_' + (++g.hudBtnIndex)
            : '';
      const args = cmd.args.map(arg => {
        if (arg.type === 'callback') return name;
        if (arg.slot === 'OWNER' || arg.slot === 'PARENT') return String(Number(block.getFieldValue(arg.slot)));
        if (arg.slot === 'SIGNAL' || arg.slot === 'LABEL' || arg.slot === 'TAG' || arg.slot === 'ID' || arg.slot === 'SCENE' || arg.slot === 'STYLE' || (arg.slot === 'COLOR' && !FREE_COLOUR.has(cmd.block.id))) {
          return JSON.stringify(block.getFieldValue(arg.slot) ?? arg.default);
        }
        // "This object" is the owner of the running event, chosen at run time.
        if (arg.slot === 'OBJECT') {
          const raw = block.getFieldValue(arg.slot);
          return raw === 'self' ? 'о.бу()' : raw === 'other' ? 'о.атына()' : String(Number(raw ?? arg.default));
        }
        if (arg.slot === 'INDEX' || arg.slot === 'TARGET') {
          const raw = block.getFieldValue(arg.slot) ?? arg.default;
          return raw.startsWith('tag:') ? JSON.stringify(raw.slice(4)) : String(Number(raw));
        }
        if (arg.slot === 'ASSET') return JSON.stringify(block.getFieldValue(arg.slot) || arg.default);
        if (arg.slot === 'KEY') return JSON.stringify(block.getFieldValue(arg.slot) || 'Right');
        if (arg.slot === 'SOUND' || arg.slot === 'ANIMATION' || arg.slot === 'SIDE') return JSON.stringify(block.getFieldValue(arg.slot) || arg.default);
        return g.valueToCode(block, arg.slot, order.NONE) || (arg.type === 'number' ? '0' : '""');
      });
      const code = 'о.' + cmd.name + '(' + args.join(', ') + ')';
      if (callbackStmt) {
        const body = g.statementToCode(block, 'BODY');
        g.taasHoisted?.push('үлэ ' + name + '() {\n' + body + '}');
        return code + '\n';
      }
      if (spriteHat || sceneHat) {
        const body = g.statementToCode(block, 'BODY');
        const params = cmd.args.some(a => a.type === 'callback' && a.arity === 1) ? 'dt' : '';
        return 'үлэ ' + name + '(' + params + ') {\n' + body + '}\n' + code + '\n';
      }
      return cmd.result === 'void' || cmd.block.statement ? code + '\n' : [code, order.ATOMIC];
    };
  }
}
