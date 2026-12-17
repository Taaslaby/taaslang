import { registerScene } from '../game/scene-store.js';
import { registerFolders } from './folders.js';
import { registerMediaFields } from './asset-fields.js';
import { registerActorFields } from './actor-names.js';
import { registerValuePickerFields } from '../ui/value-picker.js';
import { registerPianoField } from '../modules/piano-field.js';
import { registerPickerFields } from '../modules/picker-fields.js';
import { registerFunctionCalls } from './function-calls.js';
import { gameBlocks, gameToolbox } from '../modules/game.js';
import { extractBlockStem, sakhaAblativeSuffix } from '../lang/morphology.js';
import { blockTip } from '../lang/messages.js';
import { registerDataBlocks } from './data-blocks.js';
import { libraryBlocks } from '../modules/library.js';
import { VARIABLES_CATEGORY, workspaceVariables } from './variables.js';
import { FUNCTIONS_CATEGORY } from './functions.js';
import { COLORS, themeValue } from './theme.js';

export { COLORS };
const B = window.Blockly;

const DEFAULT_VARS = ['түргэн', 'хаамыы', 'ахсаан', 'сумма', 'i'];

function collectWorkspaceVars(workspace, currentVal) {
  const names = new Set();
  if (currentVal && currentVal.trim()) names.add(currentVal.trim());
  for (const v of workspaceVariables(workspace)) names.add(v.name);
  if (names.size === 0) {
    for (const v of DEFAULT_VARS) names.add(v);
  }
  return Array.from(names).map((n) => [n, n]);
}

function createDynamicVarDropdown(defaultName) {
  const field = new B.FieldDropdown(function () {
    const src = this.getSourceBlock();
    const ws = src ? (src.workspace?.targetWorkspace ?? src.workspace) : null;
    return collectWorkspaceVars(ws, this.value_ || defaultName);
  });
  // Разрешаем загрузку любого валидного имени из пресета и динамического flyout
  field.doClassValidation_ = function (newValue) {
    if (typeof newValue !== 'string' || !newValue.trim()) return defaultName;
    return newValue.trim();
  };
  field.doValueUpdate_ = function (newValue) {
    this.value_ = newValue;
    this.selectedOption = [newValue, newValue];
    this.isDirty_ = true;
    if (this.isInitialized) this.recomputeAriaContext?.();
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
  registerScene(B);
  registerFolders(B);
  registerFunctionCalls(B, COLORS.functions);
  registerActorFields(B);
  registerMediaFields(B);
  registerValuePickerFields(B);
  registerPianoField(B);
  registerPickerFields(B);
  registerDataBlocks(B, createDynamicVarDropdown);
  B.defineBlocksWithJsonArray([
    // ── Түбэлтэ (События) ───────────────────────────────────────────────
    {
      type: 'taas_on_start',
      message0: 'оонньуу саҕаланнаҕына',
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'BODY' }],
      colour: COLORS.events,
      tooltip: blockTip('onStart'),
      hat: 'cap',
    },
    {
      type: 'taas_on_tick',
      message0: 'хас кадр аайы саҕырат(dt)',
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'BODY' }],
      colour: COLORS.events,
      tooltip: blockTip('onTick'),
      hat: 'cap',
    },

    ...gameBlocks(COLORS),
    ...libraryBlocks(),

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
      tooltip: blockTip('if'),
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
      tooltip: blockTip('ifNot'),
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
      tooltip: blockTip('ifElse'),
    },
    {
      type: 'taas_repeat_times',
      message0: '%1 төгүл хатылаа',
      args0: [{ type: 'input_value', name: 'TIMES', check: 'Number' }],
      inputsInline: true,
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'BODY' }],
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: blockTip('repeatTimes'),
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
      tooltip: blockTip('forRange'),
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
      tooltip: blockTip('while'),
    },
    {
      type: 'taas_repeat_until',
      message0: '%1 буолуор диэри хатылаа',
      args0: [{ type: 'input_value', name: 'COND', check: 'Boolean' }],
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'BODY' }],
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: blockTip('repeatUntil'),
    },
    {
      type: 'taas_break',
      message0: 'тохтоо',
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: blockTip('break'),
    },
    {
      type: 'taas_continue',
      message0: 'салҕаа',
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.control,
      tooltip: blockTip('continue'),
    },

    // ── Кэтээһин (Сенсоры) ──────────────────────────────────────────────
    {
      type: 'taas_dt',
      message0: 'кэм (dt)',
      output: 'Number',
      colour: COLORS.sensing,
      tooltip: blockTip('dt'),
    },

    // ── Ахсаан / Логика (Операторы) ─────────────────────────────────────
    {
      type: 'taas_number',
      message0: '%1',
      args0: [{ type: 'field_taas_context_number', name: 'NUM', value: 0 }],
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
      type: 'taas_colour',
      message0: '%1',
      args0: [{ type: 'field_taas_colour', name: 'TEXT', text: '#16213e' }],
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
      tooltip: blockTip('sovCompare'),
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
      tooltip: blockTip('compare'),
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
      type: 'taas_random',
      message0: '%1 уонна %2 икки ардыттан түбэспиччэ ахсаан',
      args0: [
        { type: 'input_value', name: 'A', check: 'Number' },
        { type: 'input_value', name: 'B', check: 'Number' },
      ],
      inputsInline: true,
      output: 'Number',
      colour: COLORS.operators,
      tooltip: blockTip('random'),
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
      tooltip: blockTip('not'),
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
      tooltip: blockTip('join'),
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
      tooltip: blockTip('varDecl'),
    },
    {
      type: 'taas_const_decl',
      message0: 'тыытыллыбат %1 = %2',
      args0: [
        { type: 'field_input', name: 'NAME', text: 'муҥутуур' },
        { type: 'input_value', name: 'VAL' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.variables,
      tooltip: blockTip('constDecl'),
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
      tooltip: blockTip('funcDef'),
      hat: 'cap',
    },
    {
      type: 'taas_return',
      message0: '%1 биэр',
      args0: [{ type: 'input_value', name: 'VAL' }],
      inputsInline: true,
      previousStatement: null,
      colour: COLORS.functions,
      tooltip: blockTip('return'),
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
      tooltip: blockTip('print'),
    },
    {
      type: 'taas_err_print',
      message0: '%1 алҕаска суруй',
      args0: [{ type: 'input_value', name: 'VAL' }],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      colour: COLORS.output,
      tooltip: blockTip('errPrint'),
    },
  ]);

  // Динамический выбор существующих переменных саха (без опечаток в ҕ ҥ ө һ ү)
  B.Blocks['taas_var_get'] = {
    init() {
      this.appendDummyInput().appendField(createDynamicVarDropdown('түргэн'), 'NAME');
      this.setOutput(true, null);
      this.setColour(COLORS.variables);
      this.setTooltip(blockTip('varGet'));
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
      this.setTooltip(blockTip('varSet'));
    },
  };
}

const numShadow = (n) => ({ shadow: { type: 'taas_number', fields: { NUM: n } } });
const txtShadow = (t) => ({ shadow: { type: 'taas_text', fields: { TEXT: t } } });

function groupedGame(category, sections) {
  const byType = new Map(gameToolbox(category).map(item => [item.type, item]));
  const out = [];
  for (const [label, types] of sections) {
    const picked = types.map(type => {
      const item = byType.get(type);
      if (item) byType.delete(type);
      return item;
    }).filter(Boolean);
    if (!picked.length) continue;
    if (label) out.push({ kind: 'label', text: label });
    out.push(...picked);
  }
  if (byType.size) out.push(...byType.values());
  return out;
}

export const TOOLBOX = {
  kind: 'categoryToolbox',
  contents: [
    {
      kind: 'category',
      name: 'Түбэлтэ',
      colour: COLORS.events,
      cssconfig: { icon: 'taas-icon-events' },
      contents: [
        { kind: 'label', text: 'Оонньуу уонна сценалар' },
        { kind: 'block', type: 'taas_on_start' },
        ...groupedGame('events', [
          ['', ['taas_game_level', 'taas_game_level_goto']],
          ['Объект түбэлтэлэрэ', [
            'taas_sprite_start', 'taas_sprite_frame', 'taas_sprite_click',
            'taas_sprite_key', 'taas_sprite_contact', 'taas_sprite_receive', 'taas_sprite_clone',
          ]],
        ]),
        { kind: 'block', type: 'taas_on_tick' },
      ],
    },
    {
      kind: 'category',
      name: 'Хамсааһын',
      colour: COLORS.motion,
      cssconfig: { icon: 'taas-icon-motion' },
      contents: [
        ...groupedGame('motion', [
          ['Хамсааһын', [
            'taas_game_move', 'taas_game_goto', 'taas_game_step', 'taas_game_glide',
            'taas_game_jump', 'taas_game_face', 'taas_game_turn',
            'taas_game_point_to', 'taas_game_point_pointer', 'taas_game_bounce_edge',
          ]],
          ['Физика уонна платформа', [
            'taas_game_physics', 'taas_game_solid', 'taas_game_platform', 'taas_game_hitbox',
          ]],
          ['Эйгэ уонна тутул', [
            'taas_game_world', 'taas_game_camera', 'taas_game_follow',
            'taas_game_name', 'taas_game_tag', 'taas_game_parent', 'taas_game_template',
          ]],
        ]),
      ],
    },
    {
      kind: 'category',
      name: 'Көстүү',
      colour: COLORS.looks,
      cssconfig: { icon: 'taas-icon-looks' },
      contents: [
        ...groupedGame('looks', [
          ['Көстүү', [
            'taas_game_sprite', 'taas_sprite_wear', 'taas_sprite_next_costume', 'taas_game_costume',
            'taas_game_size', 'taas_sprite_show', 'taas_sprite_hide', 'taas_sprite_ghost',
            'taas_sprite_blink', 'taas_sprite_front', 'taas_sprite_back', 'taas_sprite_say',
          ]],
          ['Фон уонна медиа', [
            'taas_game_background', 'taas_game_background_color',
            'taas_sprite_animation', 'taas_sprite_animation_restart',
            'taas_sprite_animation_speed', 'taas_sprite_animation_frame',
            'taas_sprite_animation_stop', 'taas_sprite_animation_playing',
            'taas_sprite_animation_index', 'taas_sprite_animation_current',
            'taas_game_sound',
          ]],
        ]),
      ],
    },
    {
      kind: 'category',
      name: 'Салайыы',
      colour: COLORS.control,
      cssconfig: { icon: 'taas-icon-control' },
      contents: [
        { kind: 'label', text: 'Усулуобуйа' },
        { kind: 'block', type: 'taas_if' },
        { kind: 'block', type: 'taas_if_not' },
        { kind: 'block', type: 'taas_if_else' },
        { kind: 'label', text: 'Эргиир' },
        {
          kind: 'block',
          type: 'taas_repeat_times',
          inputs: { TIMES: numShadow(10) },
        },
        {
          kind: 'block',
          type: 'taas_for_range',
          inputs: { FROM: numShadow(1), TO: numShadow(5) },
        },
        { kind: 'block', type: 'taas_while' },
        { kind: 'block', type: 'taas_repeat_until' },
        { kind: 'block', type: 'taas_for_each', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: 'тиһик' } } } } },
        { kind: 'block', type: 'taas_break' },
        { kind: 'block', type: 'taas_continue' },
        ...groupedGame('control', [
          ['Кэм, сигнал уонна копия', [
            'taas_sprite_wait', 'taas_game_send', 'taas_game_clone', 'taas_game_delete', 'taas_game_stop_all',
          ]],
        ]),
      ],
    },
    {
      kind: 'category',
      name: 'Кэтээһин',
      colour: COLORS.sensing,
      cssconfig: { icon: 'taas-icon-sensing' },
      contents: [
        ...groupedGame('sensing', [
          ['Клавиатура уонна мышка', [
            'taas_key_pressed', 'taas_game_pointer_x', 'taas_game_pointer_y', 'taas_game_pointer_down',
          ]],
          ['Ыйытыы уонна таймер', [
            'taas_game_ask', 'taas_game_answer', 'taas_game_timer', 'taas_game_timer_reset',
          ]],
          ['Координата уонна турук', [
            'taas_game_x', 'taas_game_y', 'taas_game_vy', 'taas_game_grounded',
            'taas_game_distance', 'taas_game_pointer_distance', 'taas_game_level_current',
          ]],
          ['Объектар уонна таарыйыы', [
            'taas_game_this', 'taas_game_other', 'taas_game_object',
            'taas_game_touching', 'taas_game_pair', 'taas_game_count',
            'taas_game_nearest', 'taas_game_find', 'taas_game_exists',
          ]],
        ]),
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
        { kind: 'block', type: 'taas_colour' },
        { kind: 'block', type: 'taas_bool' },
        {
          kind: 'block',
          type: 'taas_sov_compare',
          inputs: { A: numShadow(3), B: numShadow(6) },
        },
        { kind: 'block', type: 'taas_arith', inputs: { A: numShadow(1), B: numShadow(2) } },
        { kind: 'block', type: 'taas_neg', inputs: { X: numShadow(10) } },
        { kind: 'block', type: 'taas_random', inputs: { A: numShadow(1), B: numShadow(6) } },
        { kind: 'block', type: 'taas_compare', inputs: { A: numShadow(1), B: numShadow(5) } },
        { kind: 'block', type: 'taas_logic' },
        { kind: 'block', type: 'taas_not' },
        { kind: 'block', type: 'taas_join', inputs: { A: txtShadow('Монета: '), B: numShadow(0) } },
        { kind: 'label', text: 'Математика' },
        { kind: 'block', type: 'taas_math', inputs: { X: numShadow(-5) } },
        { kind: 'block', type: 'taas_minmax', inputs: { A: numShadow(3), B: numShadow(7) } },
        { kind: 'block', type: 'taas_to_number', inputs: { VAL: txtShadow('42') } },
        { kind: 'block', type: 'taas_to_text', inputs: { VAL: numShadow(42) } },
        { kind: 'label', text: 'Тиэкис' },
        { kind: 'block', type: 'taas_text_split', inputs: { TEXT: txtShadow('кыыл,балык,көтөр'), SEP: txtShadow(',') } },
        { kind: 'block', type: 'taas_text_replace', inputs: { TEXT: txtShadow('Дорообо, Дойду!'), FROM: txtShadow('Дойду'), TO: txtShadow('доҕор') } },
        { kind: 'block', type: 'taas_text_find', inputs: { TEXT: txtShadow('Дорообо'), PART: txtShadow('роо') } },
      ],
    },
    {
      kind: 'category',
      name: 'Баардар',
      custom: VARIABLES_CATEGORY,
      colour: COLORS.variables,
      cssconfig: { icon: 'taas-icon-variables' },
      contents: [
        { kind: 'block', type: 'taas_var_decl', inputs: { VAL: numShadow(170) } },
        { kind: 'block', type: 'taas_const_decl', inputs: { VAL: numShadow(5) } },
        { kind: 'block', type: 'taas_var_set', inputs: { VAL: numShadow(1) } },
        { kind: 'block', type: 'taas_var_get' },
        { kind: 'label', text: 'Тиһиктэр' },
        { kind: 'block', type: 'taas_list_empty' },
        { kind: 'block', type: 'taas_list_new', inputs: { ITEM0: numShadow(1), ITEM1: numShadow(2), ITEM2: numShadow(3) } },
        { kind: 'block', type: 'taas_list_add', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: 'тиһик' } } }, VAL: numShadow(4) } },
        { kind: 'block', type: 'taas_list_insert', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: 'тиһик' } } }, INDEX: numShadow(0), VAL: numShadow(4) } },
        { kind: 'block', type: 'taas_list_remove', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: 'тиһик' } } }, INDEX: numShadow(0) } },
        { kind: 'block', type: 'taas_list_clear', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: 'тиһик' } } } } },
        { kind: 'block', type: 'taas_list_get', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: 'тиһик' } } }, INDEX: numShadow(0) } },
        { kind: 'block', type: 'taas_list_set', inputs: { INDEX: numShadow(0), VAL: numShadow(10) } },
        { kind: 'block', type: 'taas_list_index', inputs: { LIST: { block: { type: 'taas_var_get', fields: { NAME: 'тиһик' } } }, ITEM: numShadow(2) } },
        { kind: 'block', type: 'taas_length', inputs: { VAL: { block: { type: 'taas_var_get', fields: { NAME: 'тиһик' } } } } },
        { kind: 'block', type: 'taas_contains', inputs: { ITEM: numShadow(2), LIST: { block: { type: 'taas_var_get', fields: { NAME: 'тиһик' } } } } },
      ],
    },
    {
      kind: 'category',
      name: 'Үлэ',
      custom: FUNCTIONS_CATEGORY,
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
      name: 'Интерфейс',
      colour: COLORS.output,
      cssconfig: { icon: 'taas-icon-output' },
      contents: [
        ...groupedGame('output', [
          ['Экран (HUD)', [
            'taas_game_hud_text', 'taas_game_hud_bar', 'taas_game_hud_button',
            'taas_game_hud_panel', 'taas_game_hud_style',
            'taas_game_hud_remove', 'taas_game_hud_clear', 'taas_game_say',
          ]],
        ]),
        { kind: 'label', text: 'Консоль' },
        { kind: 'block', type: 'taas_print', inputs: { VAL: txtShadow('Дорообо, Дойду!') } },
        { kind: 'block', type: 'taas_err_print', inputs: { VAL: txtShadow('Сэрэтии') } },
      ],
    },
  ],
};

export function createTaasTheme() {
  const mode = document.documentElement.dataset.appearance === 'dark' ? 'Dark' : 'Light';
  return B.Theme.defineTheme('taas' + mode, {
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
