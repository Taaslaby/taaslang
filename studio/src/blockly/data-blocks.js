import { blockTip } from '../lang/messages.js';
import { COLORS } from './theme.js';

// Lists, maths and text: thin blocks over existing Taas builtins and the
// standard `строка` module. Indices follow the language and start at 0.

const value = (name, check) => ({ type: 'input_value', name, ...(check && { check }) });
const expr = (type, message0, args0, output, colour, tip) =>
  ({ type, message0, args0, inputsInline: true, output, colour, tooltip: blockTip(tip) });
const stmt = (type, message0, args0, colour, tip) =>
  ({ type, message0, args0, inputsInline: true, previousStatement: null, nextStatement: null, colour, tooltip: blockTip(tip) });

export function registerDataBlocks(B, varDropdown) {
  const list = COLORS.variables, maths = COLORS.operators;
  B.defineBlocksWithJsonArray([
    expr('taas_list_empty', 'кураанах тиһик', [], 'Array', list, 'listEmpty'),
    expr('taas_list_new', 'тиһик %1 %2 %3', [value('ITEM0'), value('ITEM1'), value('ITEM2')], 'Array', list, 'listNew'),
    stmt('taas_list_add', '%1 тиһиккэ %2 эп', [value('LIST'), value('VAL')], list, 'listAdd'),
    stmt('taas_list_insert', '%1 тиһиккэ %2 миэстэҕэ %3 ук', [value('LIST'), value('INDEX', 'Number'), value('VAL')], list, 'listInsert'),
    stmt('taas_list_remove', '%1 тиһиктэн %2 нүөмэри сот', [value('LIST'), value('INDEX', 'Number')], list, 'listRemove'),
    stmt('taas_list_clear', '%1 тиһиги ыраастаа', [value('LIST')], list, 'listClear'),
    expr('taas_list_get', '%1 тиһик %2 нүөмэрдээх элэмиэнэ', [value('LIST'), value('INDEX', 'Number')], null, list, 'listGet'),
    expr('taas_list_index', '%1 тиһиккэ %2 нүөмэрэ', [value('LIST'), value('ITEM')], 'Number', list, 'listIndex'),
    expr('taas_length', '%1 уһуна', [value('VAL')], 'Number', list, 'length'),
    expr('taas_contains', '%1 %2 иһигэр баар', [value('ITEM'), value('LIST')], 'Boolean', list, 'contains'),
    {
      type: 'taas_for_each',
      message0: 'хас биирдии %1 иһигэр %2',
      args0: [{ type: 'field_input', name: 'VAR', text: 'элэмиэн' }, value('LIST')],
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'BODY' }],
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: blockTip('forEach'),
    },
    expr('taas_math', '%1 %2', [{
      type: 'field_dropdown', name: 'OP', options: [
        ['абс (модуль)', 'абс'], ['силис (√)', 'силис'], ['бүтүн чааһа', 'бүтүн'],
        ['синус', 'синус'], ['косинус', 'косинус'],
      ],
    }, value('X', 'Number')], 'Number', maths, 'math'),
    expr('taas_minmax', '%1 уонна %2 %3', [value('A', 'Number'), value('B', 'Number'), {
      type: 'field_dropdown', name: 'OP', options: [['кырата', 'мин'], ['улахана', 'макс']],
    }], 'Number', maths, 'minmax'),
    expr('taas_to_number', '%1 ахсаан гын', [value('VAL')], 'Number', maths, 'toNumber'),
    expr('taas_to_text', '%1 тиэкис гын', [value('VAL')], 'String', maths, 'toText'),
    expr('taas_text_split', '%1 тиэкиһи %2 бэлиэнэн араар', [value('TEXT'), value('SEP')], 'Array', maths, 'textSplit'),
    expr('taas_text_replace', '%1 иһигэр %2 оннугар %3 уур', [value('TEXT'), value('FROM'), value('TO')], 'String', maths, 'textReplace'),
    expr('taas_text_find', '%1 иһигэр %2 миэстэтэ', [value('TEXT'), value('PART')], null, maths, 'textFind'),
  ]);

  B.Blocks['taas_list_set'] = {
    init() {
      this.appendValueInput('INDEX').setCheck('Number').appendField(varDropdown('тиһик'), 'NAME').appendField('тиһик');
      this.appendValueInput('VAL').appendField('нүөмэрдээх элэмиэнэ =');
      this.setInputsInline(true);
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(list);
      this.setTooltip(blockTip('listSet'));
    },
  };
}

function moduleAlias(g, name, prefix) {
  let alias = g.taasModules.get(name);
  if (alias) return alias;
  let n = 1;
  do { alias = n === 1 ? prefix : prefix + n; n++; } while (g.taasUsedAliases.has(alias));
  g.taasModules.set(name, alias);
  g.taasUsedAliases.add(alias);
  return alias;
}

export function installDataGenerator(gen, ORDER, ident) {
  const v = (block, g, name, order = ORDER.NONE, fallback = '0') => g.valueToCode(block, name, order) || fallback;
  const text = (g, block, name) => v(block, g, name, ORDER.NONE, '""');

  gen.forBlock['taas_list_empty'] = () => ['[]', ORDER.ATOMIC];
  gen.forBlock['taas_list_new'] = (block, g) => {
    const items = ['ITEM0', 'ITEM1', 'ITEM2'].map(n => g.valueToCode(block, n, ORDER.NONE)).filter(Boolean);
    return ['[' + items.join(', ') + ']', ORDER.ATOMIC];
  };
  gen.forBlock['taas_list_add'] = (block, g) => `эп(${v(block, g, 'LIST', ORDER.NONE, '[]')}, ${v(block, g, 'VAL')})\n`;
  gen.forBlock['taas_list_insert'] = (block, g) =>
    `ук(${v(block, g, 'LIST', ORDER.NONE, '[]')}, ${v(block, g, 'INDEX')}, ${v(block, g, 'VAL')})\n`;
  gen.forBlock['taas_list_remove'] = (block, g) =>
    `сот(${v(block, g, 'LIST', ORDER.NONE, '[]')}, ${v(block, g, 'INDEX')})\n`;
  gen.forBlock['taas_list_clear'] = (block, g) =>
    `ыраастаа(${v(block, g, 'LIST', ORDER.NONE, '[]')})\n`;
  gen.forBlock['taas_list_get'] = (block, g) =>
    [`${v(block, g, 'LIST', ORDER.ATOMIC, '[]')}[${v(block, g, 'INDEX')}]`, ORDER.ATOMIC];
  gen.forBlock['taas_list_index'] = (block, g) =>
    [`бул_нүөмэр(${v(block, g, 'LIST', ORDER.NONE, '[]')}, ${v(block, g, 'ITEM')})`, ORDER.ATOMIC];
  gen.forBlock['taas_list_set'] = (block, g) =>
    `${ident(block.getFieldValue('NAME'), 'тиһик')}[${v(block, g, 'INDEX')}] = ${v(block, g, 'VAL')}\n`;
  gen.forBlock['taas_length'] = (block, g) => [`уһуна(${v(block, g, 'VAL', ORDER.NONE, '""')})`, ORDER.ATOMIC];
  gen.forBlock['taas_contains'] = (block, g) =>
    [`${v(block, g, 'ITEM', ORDER.ADD)} иһигэр ${v(block, g, 'LIST', ORDER.ADD, '[]')}`, ORDER.COMPARE];
  gen.forBlock['taas_for_each'] = (block, g) => {
    const name = ident(block.getFieldValue('VAR'), 'элэмиэн');
    return `хас биирдии ${name} иһигэр ${v(block, g, 'LIST', ORDER.ADD, '[]')} {\n${g.statementToCode(block, 'BODY')}}\n`;
  };

  gen.forBlock['taas_math'] = (block, g) => [`${block.getFieldValue('OP')}(${v(block, g, 'X')})`, ORDER.ATOMIC];
  gen.forBlock['taas_minmax'] = (block, g) =>
    [`${block.getFieldValue('OP')}(${v(block, g, 'A')}, ${v(block, g, 'B')})`, ORDER.ATOMIC];
  gen.forBlock['taas_to_number'] = (block, g) => [`чыыһыла(${v(block, g, 'VAL')})`, ORDER.ATOMIC];
  gen.forBlock['taas_to_text'] = (block, g) => [`т"{${v(block, g, 'VAL', ORDER.NONE, '""')}}"`, ORDER.ATOMIC];

  const str = (fn, slots) => (block, g) => {
    const alias = moduleAlias(g, 'строка', 'с');
    return [`${alias}.${fn}(${slots.map(s => text(g, block, s)).join(', ')})`, ORDER.ATOMIC];
  };
  gen.forBlock['taas_text_split'] = str('разбить', ['TEXT', 'SEP']);
  gen.forBlock['taas_text_replace'] = str('заменить', ['TEXT', 'FROM', 'TO']);
  gen.forBlock['taas_text_find'] = str('найти', ['TEXT', 'PART']);
}
