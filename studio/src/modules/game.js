import { pictureField } from '../blockly/asset-fields.js';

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

if (game.schema !== 1 || game.version !== 1) throw new Error('Unsupported game module catalogue');
const commands = game.exports.filter(cmd => cmd.block);
export const GAME_NAME = game.name;
const hats = new Set(commands.filter(c => c.args.some(a => a.type === 'callback')).map(c => c.block.id));
export const isSpriteHat = block => hats.has(block?.type);
export const GAME_BLOCKS = new Set(['taas_on_tick', ...commands.map(cmd => cmd.block.id)]);

const keys = [
  ['← Хаҥас', 'Left'], ['→ Уҥа', 'Right'], ['↑ Үөһэ', 'Up'], ['↓ Аллараа', 'Down'],
];
const sounds = [
  ['Монета', 'монета'], ['Ыстан', 'ыстан'], ['Кыайыы', 'кыайыы'],
  ['Охтуу', 'охтуу'], ['Баттаа', 'баттаа'],
];

function input(arg) {
  if (arg.slot === 'SIGNAL' || arg.slot === 'LABEL') {
    return { type: 'field_input', name: arg.slot, text: arg.default };
  }
  if (arg.slot === 'OWNER' || arg.slot === 'TARGET') return { type: 'field_taas_actor', name: arg.slot };
  if (arg.slot === 'INDEX') return {
    type: 'field_dropdown', name: arg.slot,
    options: Array.from({ length: 16 }, (_, n) => [String(n + 1), String(n + 1)]),
  };
  if (arg.slot === 'ASSET') return pictureField(arg.slot);
  if (arg.slot === 'KEY') return { type: 'field_dropdown', name: arg.slot, options: keys };
  if (arg.slot === 'SOUND') return { type: 'field_dropdown', name: arg.slot, options: sounds };
  // Text sockets historically allowed untyped variables. Do not disconnect old projects.
  const value = { type: 'input_value', name: arg.slot };
  if (arg.type === 'number') value.check = 'Number';
  return value;
}

export function gameBlocks(colors) {
  return commands.map(({ block, args, result, name, labels }) => {
    const definition = {
      type: block.id,
      message0: labels.sah,
      colour: colors[block.category],
      tooltip: labels.ru.replace(/%(\d+)/g, (_, i) => args[Number(i) - 1].slot) +
        ': о.' + name + '(' + args.map(a => a.type === 'text' ? JSON.stringify(a.default) : a.default).join(', ') + ')',
    };
    if (args.some(arg => arg.type === 'callback')) {
      definition.args0 = args.filter(arg => arg.type !== 'callback').map(input);
      definition.message1 = '%1';
      definition.args1 = [{ type: 'input_statement', name: 'BODY' }];
      definition.hat = 'cap';
      return definition;
    }
    if (args.length) definition.args0 = args.map(input);
    if (result === 'void') {
      definition.inputsInline = true;
      definition.previousStatement = null;
      definition.nextStatement = null;
    } else {
      definition.output = result === 'boolean' ? 'Boolean' : 'Number';
    }
    return definition;
  });
}

export function gameToolbox(category) {
  return commands.filter(cmd => cmd.block.category === category).map(({ block, args }) => {
    const inputs = {};
    for (const arg of args) {
      if (['KEY', 'SOUND', 'ASSET', 'INDEX', 'OWNER', 'TARGET', 'SIGNAL', 'LABEL', 'BODY'].includes(arg.slot)) continue;
      const shadow = arg.type === 'number'
        ? { type: 'taas_number', fields: { NUM: Number(arg.default) } }
        : { type: 'taas_text', fields: { TEXT: arg.default } };
      inputs[arg.slot] = { shadow };
    }
    return { kind: 'block', type: block.id, inputs };
  });
}

export function installGameGenerator(generator, order) {
  generator.signalIndex = 0;
  for (const cmd of commands) {
    generator.forBlock[cmd.block.id] = (block, g) => {
      // The message is an escaped string, never part of a Taas identifier.
      // Distinct hats may listen to the same message on the same sprite.
      const handler = isSpriteHat(block);
      let suffix = handler && cmd.args.some(arg => arg.slot === 'SIGNAL') ? '_' + ++g.signalIndex : '';
      // Different directed pairs share an owner. Changing a label must
      // not rename generated functions or alter a saved reference.
      if (handler && cmd.args.some(arg => arg.slot === 'TARGET')) {
        suffix = '_' + Number(block.getFieldValue('TARGET'));
      }
      const name = handler ? 'спрайт_' + Number(block.getFieldValue('OWNER')) + '_' + cmd.name + suffix : '';
      const args = cmd.args.map(arg => {
        if (arg.type === 'callback') return name;
        if (arg.slot === 'OWNER') return String(Number(block.getFieldValue(arg.slot)));
        if (arg.slot === 'SIGNAL' || arg.slot === 'LABEL') return JSON.stringify(block.getFieldValue(arg.slot) ?? arg.default);
        if (arg.slot === 'INDEX' || arg.slot === 'TARGET') {
          const raw = block.getFieldValue(arg.slot);
          return String(Number(raw ?? arg.default));
        }
        if (arg.slot === 'ASSET') return JSON.stringify(block.getFieldValue(arg.slot) || arg.default);
        if (arg.slot === 'KEY') return JSON.stringify(block.getFieldValue(arg.slot) || 'Right');
        if (arg.slot === 'SOUND') return JSON.stringify(block.getFieldValue(arg.slot) || arg.default);
        return g.valueToCode(block, arg.slot, order.NONE) || (arg.type === 'number' ? '0' : '""');
      });
      const code = 'о.' + cmd.name + '(' + args.join(', ') + ')';
      if (handler) {
        const body = g.statementToCode(block, 'BODY');
        const params = cmd.args.some(a => a.type === 'callback' && a.arity === 1) ? 'dt' : '';
        return 'үлэ ' + name + '(' + params + ') {\n' + body + '}\n' + code + '\n';
      }
      return cmd.result === 'void' ? code + '\n' : [code, order.ATOMIC];
    };
  }
}
