import { pictureField } from '../blockly/asset-fields.js';

export const STORY_BLOCKS = ['taas_story_place', 'taas_story_line', 'taas_story_choice'];

export function storyBlocks(colors) {
  return [
    {
      type: 'taas_story_place', message0: 'Сир %1',
      args0: [pictureField('PLACE')],
      colour: colors.motion, previousStatement: null, nextStatement: null,
      tooltip: 'Кэпсээн · Место действия: алаас, лес, дом или PNG проекта.',
    },
    {
      type: 'taas_story_line', message0: 'Эт «%1»',
      args0: [{ type: 'field_input', name: 'TEXT', text: 'Дорообо!' }],
      colour: colors.output, previousStatement: null, nextStatement: null,
      tooltip: 'Кэпсээн · Покажи реплику. Две реплики подряд листаются по кнопке.',
    },
    {
      type: 'taas_story_choice', message0: 'Тал   1  %1',
      args0: [{ type: 'field_input', name: 'LEFT', text: 'Ойуур диэки' }],
      message1: '%1', args1: [{ type: 'input_statement', name: 'A' }],
      message2: '        2  %1',
      args2: [{ type: 'field_input', name: 'RIGHT', text: 'Дьиэ диэки' }],
      message3: '%1', args3: [{ type: 'input_statement', name: 'B' }],
      colour: colors.control, previousStatement: null,
      tooltip: 'Кэпсээн · Поставь после «Эт». Добавь продолжение в каждую ветку. Выполнится только выбранная.',
    },
  ];
}

// Ordinary Taas functions, not a second script format. Choice ends the stack;
// each branch can have more lines, normal statements or another choice.
export function installStoryGenerator(gen, escape) {
  function quote(block, field) {
    const raw = escape(block.getFieldValue(field));
    return '"' + (gen.sourceMap ? gen.sourceMap.literal(raw) : raw) + '"';
  }
  gen.forBlock.taas_story_place = block => 'к.сир(' + quote(block, 'PLACE') + ')\n';
  gen.forBlock.taas_story_line = block => 'к.эт(' + quote(block, 'TEXT') + ')\n';
  gen.forBlock.taas_story_choice = (block, g) => {
    const prefix = 'суол_' + ++g.storyIndex;
    const a = prefix + '_а', b = prefix + '_б';
    return 'үлэ ' + a + '() {\n' + g.statementToCode(block, 'A') + '}\n' +
      'үлэ ' + b + '() {\n' + g.statementToCode(block, 'B') + '}\n' +
      'к.талыы(' + quote(block, 'LEFT') + ', ' + a + ', ' + quote(block, 'RIGHT') + ', ' + b + ')\n';
  };
}
