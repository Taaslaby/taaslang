import { STORY_BLOCKS, storyBlocks } from '../story/blocks.js';
import { gameBlocks, gameToolbox } from '../modules/game.js';
import { extractBlockStem, sakhaAblativeSuffix } from '../lang/morphology.js';
import { COLORS, themeValue } from './theme.js';

export { COLORS };
const B = window.Blockly;

const DEFAULT_VARS = ['түргэн', 'хаамыы', 'ахсаан', 'сумма', 'i'];

function collectWorkspaceVars(workspace, currentVal) {
  const names = new Set();
  if (currentVal && currentVal.trim()) names.add(currentVal.trim());
  if (workspace && !workspace.isFlyout) {
    for (const b of workspace.getAllBlocks(false)) {
      if (b.type === 'taas_var_decl' || b.type === 'taas_const_decl') {
        const n = (b.getFieldValue('NAME') || '').trim();
        if (n) names.add(n);
      } else if (b.type === 'taas_for_range') {
        const n = (b.getFieldValue('VAR') || '').trim();
        if (n) names.add(n);
      } else if (b.type === 'taas_func_def') {
        const raw = (b.getFieldValue('PARAMS') || '').trim();
        for (const p of raw.split(',')) {
          const clean = p.trim();
          if (clean) names.add(clean);
        }
      }
    }
  }
  if (names.size === 0) {
    for (const v of DEFAULT_VARS) names.add(v);
  }
  return Array.from(names).map((n) => [n, n]);
}

function createDynamicVarDropdown(defaultName) {
  const field = new B.FieldDropdown(function () {
    const src = this.getSourceBlock();
    const ws = src ? src.workspace : null;
    return collectWorkspaceVars(ws, this.value_ || defaultName);
  });
  // Разрешаем загрузку любого валидного имени из пресета до появления блока объявления
  field.doClassValidation_ = function (newValue) {
    if (typeof newValue !== 'string' || !newValue.trim()) return defaultName;
    return newValue.trim();
  };
  field.setValue(defaultName);
  return field;
}

export function syncSakhaMorphology(workspace, blocks = workspace?.getAllBlocks(false)) {
  if (!workspace) return;
  B.Events.disable();
  try {
    for (const block of blocks) {
      if (block.type === 'taas_for_range') {
        const fromBlock = block.getInputTargetBlock('FROM');
        const suffix = sakhaAblativeSuffix(extractBlockStem(fromBlock));
        const label = block.getField('CASE_LABEL');
        if (label && label.getValue() !== suffix) {
          label.setValue(suffix);
        }
      } else if (block.type === 'taas_sov_compare') {
        const op = block.getFieldValue('OP');
        const label = block.getField('CASE_LABEL');
        if (!label) continue;
        let nextText = '';
        if (op === 'lt' || op === 'gt') {
          const bBlock = block.getInputTargetBlock('B');
          nextText = sakhaAblativeSuffix(extractBlockStem(bBlock));
        }
        if (label.getValue() !== nextText) {
          label.setValue(nextText);
        }
      }
    }
  } finally {
    B.Events.enable();
  }
}

export function registerTaasBlocks() {
  B.defineBlocksWithJsonArray([
    // ── Түбэлтэ (События) ───────────────────────────────────────────────
    {
      type: 'taas_on_start',
      message0: 'оонньуу саҕаланнаҕына',
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'BODY' }],
      colour: COLORS.events,
      tooltip: 'Программа саҕаланнаҕына биирдэ толоруллар',
      hat: 'cap',
    },
    {
      type: 'taas_on_tick',
      message0: 'хас кадр аайы саҕырат(dt)',
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'BODY' }],
      colour: COLORS.events,
      tooltip: 'Оонньуу хас кадрыгар ыҥырыллар үлэ: үлэ саҕырат(dt)',
      hat: 'cap',
    },

    ...gameBlocks(COLORS),
    ...storyBlocks(COLORS),

    // ── Салайыы (Управление) ────────────────────────────────────────────
    {
      type: 'taas_if',
      message0: 'өскөтүн %1 буоллаҕына',
      args0: [{ type: 'input_value', name: 'COND', check: 'Boolean' }],
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'THEN' }],
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: 'Усулуобуйа кырдьык буоллаҕына толор',
    },
    {
      type: 'taas_if_not',
      message0: 'өскөтүн %1 буолбатаҕына',
      args0: [{ type: 'input_value', name: 'COND', check: 'Boolean' }],
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'THEN' }],
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: 'Усулуобуйа сымыйа буоллаҕына толор (буолбатаҕына)',
    },
    {
      type: 'taas_if_else',
      message0: 'өскөтүн %1 буоллаҕына',
      args0: [{ type: 'input_value', name: 'COND', check: 'Boolean' }],
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'THEN' }],
      message2: 'атыннык',
      message3: '%1',
      args3: [{ type: 'input_statement', name: 'ELSE' }],
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: 'Икки суол: өскөтүн ... буоллаҕына ... атыннык ...',
    },
    {
      type: 'taas_for_range',
      message0: 'хас биирдии %1 иһигэр %2 %3 %4 дылы',
      args0: [
        { type: 'field_input', name: 'VAR', text: 'i' },
        { type: 'input_value', name: 'FROM', check: 'Number' },
        { type: 'field_label', name: 'CASE_LABEL', text: '-тэн' },
        { type: 'input_value', name: 'TO', check: 'Number' },
      ],
      inputsInline: true,
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'BODY' }],
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: 'Диапазон устун эргиир (сингармонизм бэйэтэ талыллар)',
    },
    {
      type: 'taas_while',
      message0: '%1 тухары',
      args0: [{ type: 'input_value', name: 'COND', check: 'Boolean' }],
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'BODY' }],
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: 'Усулуобуйа сөп буоларын тухары хатылаа',
    },
    {
      type: 'taas_break',
      message0: 'тохтоо',
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: 'Эргииртэн таҕыс',
    },
    {
      type: 'taas_continue',
      message0: 'салҕаа',
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: 'Эргиир кэлэр хардыытыгар көс',
    },

    // ── Билээччи (Сенсоры) ──────────────────────────────────────────────
    {
      type: 'taas_dt',
      message0: 'кэм (dt)',
      output: 'Number',
      colour: COLORS.sensing,
      tooltip: 'Кадр кэмэ сөкүүндэнэн (dt)',
    },

    // ── Ахсаан / Логика (Операторы) ─────────────────────────────────────
    {
      type: 'taas_number',
      message0: '%1',
      args0: [{ type: 'field_number', name: 'NUM', value: 0 }],
      output: 'Number',
      colour: COLORS.operators,
    },
    {
      type: 'taas_text',
      message0: '«%1»',
      args0: [{ type: 'field_input', name: 'TEXT', text: 'Дорообо!' }],
      output: 'String',
      colour: COLORS.operators,
    },
    {
      type: 'taas_bool',
      message0: '%1',
      args0: [
        {
          type: 'field_dropdown',
          name: 'VAL',
          options: [
            ['кырдьык', 'кырдьык'],
            ['сымыйа', 'сымыйа'],
            ['сөп', 'сөп'],
            ['сыыһа', 'сыыһа'],
          ],
        },
      ],
      output: 'Boolean',
      colour: COLORS.operators,
    },
    {
      type: 'taas_sov_compare',
      message0: '%1 %2 %3 %4',
      args0: [
        { type: 'input_value', name: 'A' },
        { type: 'input_value', name: 'B' },
        { type: 'field_label', name: 'CASE_LABEL', text: '-тан' },
        {
          type: 'field_dropdown',
          name: 'OP',
          options: [
            ['кыра', 'lt'],
            ['улахан', 'gt'],
            ['тэҥ', 'eq'],
            ['тэҥ буолбатах', 'neq'],
          ],
        },
      ],
      inputsInline: true,
      output: 'Boolean',
      colour: COLORS.operators,
      tooltip: 'Сахалыы тэҥнээһин (SOV): a b-тан кыра / улахан / тэҥ',
    },
    {
      type: 'taas_compare',
      message0: '%1 %2 %3',
      args0: [
        { type: 'input_value', name: 'A' },
        {
          type: 'field_dropdown',
          name: 'OP',
          options: [
            ['==', '=='],
            ['!=', '!='],
            ['<', '<'],
            ['>', '>'],
            ['<=', '<='],
            ['>=', '>='],
          ],
        },
        { type: 'input_value', name: 'B' },
      ],
      inputsInline: true,
      output: 'Boolean',
      colour: COLORS.operators,
      tooltip: 'Математика бэлиэлэринэн тэҥнээһин',
    },
    {
      type: 'taas_arith',
      message0: '%1 %2 %3',
      args0: [
        { type: 'input_value', name: 'A', check: 'Number' },
        {
          type: 'field_dropdown',
          name: 'OP',
          options: [
            ['+', '+'],
            ['-', '-'],
            ['*', '*'],
            ['/', '/'],
            ['%', '%'],
          ],
        },
        { type: 'input_value', name: 'B', check: 'Number' },
      ],
      inputsInline: true,
      output: 'Number',
      colour: COLORS.operators,
    },
    {
      type: 'taas_neg',
      message0: '-%1',
      args0: [{ type: 'input_value', name: 'X', check: 'Number' }],
      inputsInline: true,
      output: 'Number',
      colour: COLORS.operators,
    },
    {
      type: 'taas_logic',
      message0: '%1 %2 %3',
      args0: [
        { type: 'input_value', name: 'A', check: 'Boolean' },
        {
          type: 'field_dropdown',
          name: 'OP',
          options: [
            ['уонна', 'уонна'],
            ['эбэтэр', 'эбэтэр'],
          ],
        },
        { type: 'input_value', name: 'B', check: 'Boolean' },
      ],
      inputsInline: true,
      output: 'Boolean',
      colour: COLORS.operators,
    },
    {
      type: 'taas_not',
      message0: '%1 буолбатах',
      args0: [{ type: 'input_value', name: 'X', check: 'Boolean' }],
      inputsInline: true,
      output: 'Boolean',
      colour: COLORS.operators,
      tooltip: 'Мэлдьэһии: x буолбатах',
    },
    {
      type: 'taas_join',
      message0: 'тиэкис %1 + %2',
      args0: [
        { type: 'input_value', name: 'A' },
        { type: 'input_value', name: 'B' },
      ],
      inputsInline: true,
      output: 'String',
      colour: COLORS.operators,
      tooltip: 'Тиэкиһи холбоо: т"..."',
    },

    // ── Баардар (объявления) ────────────────────────────────────────────
    {
      type: 'taas_var_decl',
      message0: 'баар %1 = %2',
      args0: [
        { type: 'field_input', name: 'NAME', text: 'түргэн' },
        { type: 'input_value', name: 'VAL' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.variables,
      tooltip: 'Уларыйар баары оҥор',
    },
    {
      type: 'taas_const_decl',
      message0: 'тыытыллабат %1 = %2',
      args0: [
        { type: 'field_input', name: 'NAME', text: 'муҥутуур' },
        { type: 'input_value', name: 'VAL' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.variables,
      tooltip: 'Уларыйбат суолтаны оҥор (тыытыллабат)',
    },

    // ── Үлэ (Функции) ───────────────────────────────────────────────────
    {
      type: 'taas_func_def',
      message0: 'үлэ %1(%2)',
      args0: [
        { type: 'field_input', name: 'NAME', text: 'эҕэрдэ' },
        { type: 'field_input', name: 'PARAMS', text: 'аат' },
      ],
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'BODY' }],
      colour: COLORS.functions,
      tooltip: 'Саҥа үлэ (функция) оҥор',
      hat: 'cap',
    },
    {
      type: 'taas_return',
      message0: '%1 биэр',
      args0: [{ type: 'input_value', name: 'VAL' }],
      inputsInline: true,
      previousStatement: null,
      colour: COLORS.functions,
      tooltip: 'Үлэттэн түмүгү төннөр (биэр)',
    },
    {
      type: 'taas_func_call',
      message0: '%1(%2)',
      args0: [
        { type: 'field_input', name: 'NAME', text: 'эҕэрдэ' },
        { type: 'input_value', name: 'ARG' },
      ],
      inputsInline: true,
      output: null,
      colour: COLORS.functions,
      tooltip: 'Үлэни ыҥыр уонна түмүгүн ыл',
    },
    {
      type: 'taas_func_call_stmt',
      message0: '%1(%2) оҥор',
      args0: [
        { type: 'field_input', name: 'NAME', text: 'эҕэрдэ' },
        { type: 'input_value', name: 'ARG' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.functions,
      tooltip: 'Үлэни толор',
    },

    // ── Суруйуу (Вывод, SOV) ────────────────────────────────────────────
    {
      type: 'taas_print',
      message0: '%1 суруй',
      args0: [{ type: 'input_value', name: 'VAL' }],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.output,
      tooltip: 'Тахсыыга суруй: суруй(...)',
    },
    {
      type: 'taas_err_print',
      message0: '%1 алҕаска суруй',
      args0: [{ type: 'input_value', name: 'VAL' }],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.output,
      tooltip: 'Алҕас сүүрүгэр суруй: алҕас_суруй(...)',
    },
  ]);

  // Динамический выбор существующих переменных саха (без опечаток в ҕ ҥ ө һ ү)
  B.Blocks['taas_var_get'] = {
    init() {
      this.appendDummyInput().appendField(createDynamicVarDropdown('түргэн'), 'NAME');
      this.setOutput(true, null);
      this.setColour(COLORS.variables);
      this.setTooltip('Баар суолтатын аах (тиһиктэн тал)');
    },
  };

  B.Blocks['taas_var_set'] = {
    init() {
      this.appendValueInput('VAL')
        .appendField(createDynamicVarDropdown('ахсаан'), 'NAME')
        .appendField(
          new B.FieldDropdown([
            ['=', '='],
            ['+=', '+='],
            ['-=', '-='],
            ['*=', '*='],
          ]),
          'OP'
        );
      this.setInputsInline(true);
      this.setPreviousStatement(true, null);
      this.setNextStatement(true, null);
      this.setColour(COLORS.variables);
      this.setTooltip('Баар суолтатын уларыт');
    },
  };
}

const numShadow = (n) => ({ shadow: { type: 'taas_number', fields: { NUM: n } } });
const txtShadow = (t) => ({ shadow: { type: 'taas_text', fields: { TEXT: t } } });

export const TOOLBOX = {
  kind: 'categoryToolbox',
  contents: [
    {
      kind: 'category',
      name: 'Түбэлтэ',
      colour: COLORS.events,
      cssconfig: { icon: 'taas-icon-events' },
      contents: [
        { kind: 'block', type: 'taas_on_start' },
        { kind: 'block', type: 'taas_on_tick' },
        ...gameToolbox('events'),
      ],
    },
    {
      kind: 'category',
      name: 'Хамсааһын',
      colour: COLORS.motion,
      cssconfig: { icon: 'taas-icon-motion' },
      contents: [
        ...gameToolbox('motion'),
      ],
    },
    {
      kind: 'category',
      name: 'Салайыы',
      colour: COLORS.control,
      cssconfig: { icon: 'taas-icon-control' },
      contents: [
        ...gameToolbox('control'),
        { kind: 'block', type: 'taas_if' },
        { kind: 'block', type: 'taas_if_not' },
        { kind: 'block', type: 'taas_if_else' },
        {
          kind: 'block',
          type: 'taas_for_range',
          inputs: { FROM: numShadow(1), TO: numShadow(5) },
        },
        { kind: 'block', type: 'taas_while' },
        { kind: 'block', type: 'taas_break' },
        { kind: 'block', type: 'taas_continue' },
      ],
    },
    {
      kind: 'category',
      name: 'Билээччи',
      colour: COLORS.sensing,
      cssconfig: { icon: 'taas-icon-sensing' },
      contents: [
        ...gameToolbox('sensing'),
        { kind: 'block', type: 'taas_dt' },
      ],
    },
    {
      kind: 'category',
      name: 'Ахсаан',
      colour: COLORS.operators,
      cssconfig: { icon: 'taas-icon-operators' },
      contents: [
        { kind: 'block', type: 'taas_number' },
        { kind: 'block', type: 'taas_text' },
        { kind: 'block', type: 'taas_bool' },
        {
          kind: 'block',
          type: 'taas_sov_compare',
          inputs: { A: numShadow(3), B: numShadow(6) },
        },
        { kind: 'block', type: 'taas_arith', inputs: { A: numShadow(1), B: numShadow(2) } },
        { kind: 'block', type: 'taas_neg', inputs: { X: numShadow(10) } },
        { kind: 'block', type: 'taas_compare', inputs: { A: numShadow(1), B: numShadow(5) } },
        { kind: 'block', type: 'taas_logic' },
        { kind: 'block', type: 'taas_not' },
        { kind: 'block', type: 'taas_join', inputs: { A: txtShadow('Монета: '), B: numShadow(0) } },
      ],
    },
    {
      kind: 'category',
      name: 'Баардар',
      colour: COLORS.variables,
      cssconfig: { icon: 'taas-icon-variables' },
      contents: [
        { kind: 'block', type: 'taas_var_decl', inputs: { VAL: numShadow(170) } },
        { kind: 'block', type: 'taas_const_decl', inputs: { VAL: numShadow(5) } },
        { kind: 'block', type: 'taas_var_set', inputs: { VAL: numShadow(1) } },
        { kind: 'block', type: 'taas_var_get' },
      ],
    },
    {
      kind: 'category',
      name: 'Үлэ',
      colour: COLORS.functions,
      cssconfig: { icon: 'taas-icon-functions' },
      contents: [
        { kind: 'block', type: 'taas_func_def' },
        { kind: 'block', type: 'taas_return', inputs: { VAL: numShadow(0) } },
        { kind: 'block', type: 'taas_func_call', inputs: { ARG: txtShadow('Дойду') } },
        { kind: 'block', type: 'taas_func_call_stmt', inputs: { ARG: txtShadow('Дойду') } },
      ],
    },
    {
      kind: 'category',
      name: 'Суруйуу',
      colour: COLORS.output,
      cssconfig: { icon: 'taas-icon-output' },
      contents: [
        { kind: 'block', type: 'taas_print', inputs: { VAL: txtShadow('Дорообо, Дойду!') } },
        { kind: 'block', type: 'taas_err_print', inputs: { VAL: txtShadow('Сэрэтии') } },
        { kind: 'label', text: 'Кэпсээн' },
        ...STORY_BLOCKS.map(type => ({ kind: 'block', type })),
      ],
    },
  ],
};

export function createTaasTheme() {
  return B.Theme.defineTheme('taasDaylight', {
    base: B.Themes.Zelos,
    componentStyles: {
      workspaceBackgroundColour: themeValue('workspace-paper'),
      toolboxBackgroundColour: themeValue('workspace-tools'),
      toolboxForegroundColour: themeValue('workspace-ink'),
      flyoutBackgroundColour: themeValue('workspace-flyout'),
      flyoutForegroundColour: themeValue('workspace-ink'),
      flyoutOpacity: Number(themeValue('component-editor-flyout-opacity')),
      scrollbarColour: themeValue('workspace-scrollbar'),
      insertionMarkerColour: themeValue('component-editor-marker'),
      insertionMarkerOpacity: Number(themeValue('component-editor-marker-opacity')),
    },
    fontStyle: {
      family: themeValue('component-editor-font'),
      weight: themeValue('component-editor-weight'),
      size: parseFloat(themeValue('component-editor-size')),
    },
  });
}
