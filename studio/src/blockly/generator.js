import { STORY_BLOCKS, installStoryGenerator } from '../story/blocks.js';
import { GAME_BLOCKS, GAME_NAME, installGameGenerator, isSpriteHat } from '../modules/game.js';
import { extractBlockStem, sakhaAblativeSuffix } from '../lang/morphology.js';
import { BlockSourceMap } from './source-map.js';

import { moduleGenerators } from '../modules/registry.js';

const B = window.Blockly;

const ORDER = {
  ATOMIC: 0,
  UNARY: 1,
  MUL: 2,
  ADD: 3,
  COMPARE: 4,
  POSTFIX_NOT: 5,
  AND: 6,
  OR: 7,
  NONE: 99,
};

function sanitizeIdent(raw, fallback) {
  const cleaned = (raw || '').trim().replace(/[^0-9A-Za-zА-Яа-яЁёҔҕҤҥӨөҺһҮү_]/g, '_');
  if (!cleaned || /^[0-9]/.test(cleaned)) return fallback;
  return cleaned;
}

function sanitizeParamList(raw) {
  if (!raw || !raw.trim()) return '';
  return raw
    .split(',')
    .map((p) => sanitizeIdent(p, ''))
    .filter(Boolean)
    .join(', ');
}

function escapeTaasString(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}

function escapeFmtText(str) {
  return escapeTaasString(str).replace(/\{/g, '{{').replace(/\}/g, '}}');
}

function toFormatPiece(block, g) {
  if (!block) return '';
  if (block.type === 'taas_text') {
    const piece = escapeFmtText(block.getFieldValue('TEXT') || '');
    return g.sourceMap ? g.sourceMap.mark(block, g.sourceMap.literal(piece)) : piece;
  }
  if (block.type === 'taas_join') {
    return (
      toFormatPiece(block.getInputTargetBlock('A'), g) +
      toFormatPiece(block.getInputTargetBlock('B'), g)
    );
  }
  const [code] = g.blockToCode(block);
  return `{${code}}`;
}

function wrapIfComplexForSov(code, block) {
  if (!block) return code;
  if (
    block.type === 'taas_number' ||
    block.type === 'taas_var_get' ||
    block.type === 'taas_dt' ||
    block.type === 'taas_game_score' ||
    block.type === 'taas_neg'
  ) {
    return code;
  }
  return `(${code})`;
}

export function createTaasGenerator() {
  const gen = new B.Generator('Taas');
  gen.INDENT = '    ';

  gen.scrub_ = function (block, code, thisOnly) {
    if (gen.sourceMap) code = gen.sourceMap.mark(block, code);
    const next = block.nextConnection && block.nextConnection.targetBlock();
    if (next && !thisOnly) {
      return code + gen.blockToCode(next);
    }
    return code;
  };

  gen.forBlock['taas_on_start'] = (block, g) => {
    return g.statementToCode(block, 'BODY').replace(/^ {4}/gm, '');
  };

  gen.forBlock['taas_on_tick'] = (block, g) => {
    const body = g.statementToCode(block, 'BODY');
    return `үлэ саҕырат(dt) {\n${body}}\n`;
  };

  gen.forBlock['taas_func_def'] = (block, g) => {
    const name = sanitizeIdent(block.getFieldValue('NAME'), 'үлэ1');
    const params = sanitizeParamList(block.getFieldValue('PARAMS'));
    const body = g.statementToCode(block, 'BODY');
    return `үлэ ${name}(${params}) {\n${body}}\n`;
  };

  gen.forBlock['taas_return'] = (block, g) => {
    const val = g.valueToCode(block, 'VAL', ORDER.NONE);
    return val ? `биэр ${val}\n` : 'биэр\n';
  };

  gen.forBlock['taas_func_call'] = (block, g) => {
    const name = sanitizeIdent(block.getFieldValue('NAME'), 'үлэ1');
    const arg = g.valueToCode(block, 'ARG', ORDER.NONE) || '';
    return [`${name}(${arg})`, ORDER.ATOMIC];
  };

  gen.forBlock['taas_func_call_stmt'] = (block, g) => {
    const name = sanitizeIdent(block.getFieldValue('NAME'), 'үлэ1');
    const arg = g.valueToCode(block, 'ARG', ORDER.NONE) || '';
    return `${name}(${arg})\n`;
  };

  installGameGenerator(gen, ORDER);
  installStoryGenerator(gen, escapeTaasString);

  gen.forBlock['taas_if'] = (block, g) => {
    const cond = g.valueToCode(block, 'COND', ORDER.NONE) || 'сымыйа';
    const body = g.statementToCode(block, 'THEN');
    return `өскөтүн ${cond} буоллаҕына {\n${body}}\n`;
  };

  gen.forBlock['taas_if_not'] = (block, g) => {
    const cond = g.valueToCode(block, 'COND', ORDER.NONE) || 'сымыйа';
    const body = g.statementToCode(block, 'THEN');
    return `өскөтүн ${cond} буолбатаҕына {\n${body}}\n`;
  };

  gen.forBlock['taas_if_else'] = (block, g) => {
    const cond = g.valueToCode(block, 'COND', ORDER.NONE) || 'сымыйа';
    const thenBody = g.statementToCode(block, 'THEN');
    const elseBody = g.statementToCode(block, 'ELSE');
    return `өскөтүн ${cond} буоллаҕына {\n${thenBody}} атыннык {\n${elseBody}}\n`;
  };

  gen.forBlock['taas_for_range'] = (block, g) => {
    const variable = sanitizeIdent(block.getFieldValue('VAR'), 'i');
    const fromBlock = block.getInputTargetBlock('FROM');
    const from = g.valueToCode(block, 'FROM', ORDER.ADD) || '0';
    const to = g.valueToCode(block, 'TO', ORDER.ADD) || '5';
    const suffix = sakhaAblativeSuffix(extractBlockStem(fromBlock) || (g.sourceMap?.plain(from) ?? from));
    const body = g.statementToCode(block, 'BODY');
    return `хас биирдии ${variable} иһигэр ${from}${suffix} ${to} дылы {\n${body}}\n`;
  };

  gen.forBlock['taas_while'] = (block, g) => {
    const cond = g.valueToCode(block, 'COND', ORDER.NONE) || 'сымыйа';
    const body = g.statementToCode(block, 'BODY');
    return `${cond} тухары {\n${body}}\n`;
  };

  gen.forBlock['taas_break'] = () => 'тохтоо\n';
  gen.forBlock['taas_continue'] = () => 'салҕаа\n';

  gen.forBlock['taas_dt'] = () => ['dt', ORDER.ATOMIC];

  gen.forBlock['taas_number'] = (block) => {
    const n = Number(block.getFieldValue('NUM') || 0);
    return [String(n), n < 0 ? ORDER.UNARY : ORDER.ATOMIC];
  };

  gen.forBlock['taas_text'] = (block) => {
    const raw = escapeTaasString(block.getFieldValue('TEXT'));
    const text = gen.sourceMap ? gen.sourceMap.literal(raw) : raw;
    return [`"${text}"`, ORDER.ATOMIC];
  };

  gen.forBlock['taas_bool'] = (block) => {
    return [block.getFieldValue('VAL') || 'кырдьык', ORDER.ATOMIC];
  };

  gen.forBlock['taas_arith'] = (block, g) => {
    const op = block.getFieldValue('OP') || '+';
    const order = op === '*' || op === '/' || op === '%' ? ORDER.MUL : ORDER.ADD;
    const a = g.valueToCode(block, 'A', order) || '0';
    const b = g.valueToCode(block, 'B', order) || '0';
    return [`${a} ${op} ${b}`, order];
  };

  gen.forBlock['taas_neg'] = (block, g) => {
    const x = g.valueToCode(block, 'X', ORDER.UNARY) || '0';
    return [`-${x}`, ORDER.UNARY];
  };

  gen.forBlock['taas_sov_compare'] = (block, g) => {
    const op = block.getFieldValue('OP') || 'lt';
    const bBlock = block.getInputTargetBlock('B');
    const a = g.valueToCode(block, 'A', ORDER.COMPARE) || '0';
    const rawB = g.valueToCode(block, 'B', ORDER.COMPARE) || '0';

    // Если справа строка — для тэҥ используем == / != (SOV ожидает число/имя/скобки)
    if (bBlock && (bBlock.type === 'taas_text' || bBlock.type === 'taas_join')) {
      if (op === 'eq') return [`${a} == ${rawB}`, ORDER.COMPARE];
      if (op === 'neq') return [`${a} != ${rawB}`, ORDER.COMPARE];
    }

    const b = wrapIfComplexForSov(rawB, bBlock);
    if (op === 'eq') return [`${a} ${b} тэҥ`, ORDER.COMPARE];
    if (op === 'neq') return [`${a} ${b} тэҥ буолбатах`, ORDER.POSTFIX_NOT];
    const suffix = sakhaAblativeSuffix(extractBlockStem(bBlock) || (g.sourceMap?.plain(rawB) ?? rawB));
    const word = op === 'gt' ? 'улахан' : 'кыра';
    return [`${a} ${b}${suffix} ${word}`, ORDER.COMPARE];
  };

  gen.forBlock['taas_compare'] = (block, g) => {
    const op = block.getFieldValue('OP') || '==';
    const a = g.valueToCode(block, 'A', ORDER.COMPARE) || '0';
    const b = g.valueToCode(block, 'B', ORDER.COMPARE) || '0';
    return [`${a} ${op} ${b}`, ORDER.COMPARE];
  };

  gen.forBlock['taas_logic'] = (block, g) => {
    const op = block.getFieldValue('OP') || 'уонна';
    const order = op === 'уонна' ? ORDER.AND : ORDER.OR;
    const a = g.valueToCode(block, 'A', order) || 'сымыйа';
    const b = g.valueToCode(block, 'B', order) || 'сымыйа';
    return [`${a} ${op} ${b}`, order];
  };

  gen.forBlock['taas_not'] = (block, g) => {
    const x = g.valueToCode(block, 'X', ORDER.POSTFIX_NOT) || 'сымыйа';
    return [`${x} буолбатах`, ORDER.POSTFIX_NOT];
  };

  gen.forBlock['taas_join'] = (block, g) => {
    const a = toFormatPiece(block.getInputTargetBlock('A'), g);
    const b = toFormatPiece(block.getInputTargetBlock('B'), g);
    return [`т"${a}${b}"`, ORDER.ATOMIC];
  };

  gen.forBlock['taas_var_decl'] = (block, g) => {
    const name = sanitizeIdent(block.getFieldValue('NAME'), 'x');
    const val = g.valueToCode(block, 'VAL', ORDER.NONE) || '0';
    return `баар ${name} = ${val}\n`;
  };

  gen.forBlock['taas_const_decl'] = (block, g) => {
    const name = sanitizeIdent(block.getFieldValue('NAME'), 'x');
    const val = g.valueToCode(block, 'VAL', ORDER.NONE) || '0';
    return `тыытыллабат ${name} = ${val}\n`;
  };

  gen.forBlock['taas_var_set'] = (block, g) => {
    const name = sanitizeIdent(block.getFieldValue('NAME'), 'x');
    const op = block.getFieldValue('OP') || '=';
    const val = g.valueToCode(block, 'VAL', ORDER.NONE) || '0';
    return `${name} ${op} ${val}\n`;
  };

  gen.forBlock['taas_var_get'] = (block) => {
    return [sanitizeIdent(block.getFieldValue('NAME'), 'x'), ORDER.ATOMIC];
  };

  gen.forBlock['taas_print'] = (block, g) => {
    const val = g.valueToCode(block, 'VAL', ORDER.NONE) || '""';
    return `суруй(${val})\n`;
  };

  gen.forBlock['taas_err_print'] = (block, g) => {
    const val = g.valueToCode(block, 'VAL', ORDER.NONE) || '""';
    return `алҕас_суруй(${val})\n`;
  };

  moduleGenerators(gen);
  return gen;
}

// Keep the plain export API; the editor additionally requests a transient
// map for the same, single pass through the code generator.
export function generateTaasProgram(workspace, generator, allBlocks = workspace.getAllBlocks(false), mapped = false) {
  const topBlocks = workspace.getTopBlocks(true);
  if (!mapped) return emit(topBlocks, generator, allBlocks);
  const map = new BlockSourceMap();
  generator.sourceMap = map;
  try {
    const { usesGame, usesStory, code } = emit(topBlocks, generator, allBlocks);
    const ignored = topBlocks.filter(b => b.outputConnection && b.isEnabled() && !b.isShadow()).map(b => b.id);
    return { usesGame, usesStory, ...map.finish(code), ignored };
  } finally {
    generator.sourceMap = null;
  }
}

function emit(topBlocks, generator, allBlocks) {
  const usesStory = allBlocks.some(b => STORY_BLOCKS.includes(b.type) && b.isEnabled() && !b.getInheritedDisabled());
  // An empty tick hat is supplied on a blank sheet. It cannot turn a
  // story into a game. Outside story mode preserve legacy generation.
  const blankTick = b => usesStory && b.type === 'taas_on_tick' && !b.getInputTargetBlock('BODY');
  const usesGame = allBlocks.some(b => GAME_BLOCKS.has(b.type) && !blankTick(b));
  generator.storyIndex = 0;
  generator.signalIndex = 0;
  generator.taasModules = new Map();
  generator.taasUsedAliases = new Set(['о', 'к']);
  for (const block of allBlocks) {
    for (const field of ['NAME', 'PARAMS', 'VAR']) {
      const text = block.getFieldValue(field);
      if (typeof text !== 'string') continue;
      for (const name of sanitizeParamList(text).split(', ')) generator.taasUsedAliases.add(name);
    }
  }

  const funcParts = [];
  const startParts = [];
  const tickParts = [];
  const otherParts = [];

  for (const block of topBlocks) {
    if (!block.isEnabled() || blankTick(block)) continue;
    if (block.outputConnection) continue;
    const code = generator.blockToCode(block);
    if (!code || typeof code !== 'string') continue;
    if (block.type === 'taas_func_def') funcParts.push(code.trimEnd());
    else if (block.type === 'taas_on_start') startParts.push(code.trimEnd());
    else if (block.type === 'taas_on_tick' || isSpriteHat(block)) {
      tickParts.push(code.trimEnd());
    }
    else otherParts.push(code.trimEnd());
  }

  const sections = [];
  if (usesGame) {
    sections.push('киллэр "' + GAME_NAME + '" о курдук');
  }
  if (usesStory) sections.push('киллэр "кэпсээн" к курдук');
  for (const [name, alias] of generator.taasModules) {
    sections.push('киллэр ' + JSON.stringify(name) + ' ' + alias + ' курдук');
  }
  if (funcParts.length) sections.push(funcParts.join('\n\n'));
  const initCode = [...startParts, ...otherParts].filter(Boolean).join('\n\n');
  if (initCode) sections.push(initCode);
  if (tickParts.length) sections.push(tickParts.join('\n\n'));

  return {
    usesGame, usesStory,
    code: sections.join('\n\n') + (sections.length ? '\n' : ''),
  };
}
