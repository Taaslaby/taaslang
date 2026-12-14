const DIGIT_WORDS = {
  0: 'нуул',
  1: 'биир',
  2: 'икки',
  3: 'үс',
  4: 'түөрт',
  5: 'биэс',
  6: 'алта',
  7: 'сэттэ',
  8: 'аҕыс',
  9: 'тоҕус',
};

const TENS_WORDS = {
  10: 'уон',
  20: 'сүүрбэ',
  30: 'отут',
  40: 'түөрт уон',
  50: 'биэс уон',
  60: 'алта уон',
  70: 'сэттэ уон',
  80: 'аҕыс уон',
  90: 'тоҕус уон',
};

export function numberToSakhaTail(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num)) return '';
  const abs = Math.abs(Math.trunc(num));
  if (abs === 0) return DIGIT_WORDS[0];
  if (abs % 1000 === 0) return 'тыһыынча';
  if (abs % 100 === 0) return 'сүүс';
  const rem100 = abs % 100;
  if (rem100 < 10) return DIGIT_WORDS[rem100];
  const ones = rem100 % 10;
  if (ones === 0) return TENS_WORDS[rem100] || 'уон';
  return DIGIT_WORDS[ones];
}

const VOWELS = new Set(['а', 'э', 'и', 'о', 'ө', 'у', 'ү', 'ы', 'я', 'е', 'ё', 'ю']);
const NASAL_N = new Set(['м', 'н', 'ҥ']);

/**
 * Вычисляет естественный аффикс исходного падежа (таһаарыы түһүк) по правилам
 * сингармонизма и ассимиляции саха:
 * -ттан/-ттэн/-ттон/-ттөн (после гласной),
 * -нан/-нэн/-нон/-нөн (после м, н, ҥ),
 * -тан/-тэн/-тон/-төн (после остальных согласных).
 */
export function sakhaAblativeSuffix(stem) {
  const cleaned = String(stem ?? '').trim().toLowerCase();
  if (!cleaned) return '-тан';

  const word = /^-?\d+(\.\d+)?$/.test(cleaned)
    ? numberToSakhaTail(cleaned)
    : cleaned.replace(/[^а-яёҕҥөһүa-z]+$/g, '');

  if (!word) return '-тан';

  const chars = Array.from(word);
  const lastChar = chars[chars.length - 1];

  // Определяем широкую гармонию по последней гласной или дифтонгу (уо -> а, үө -> э, ыа -> а, иэ -> э)
  let vowel = 'а';
  for (let i = chars.length - 1; i >= 0; i--) {
    const ch = chars[i];
    if (!VOWELS.has(ch)) continue;
    const prev = i > 0 ? chars[i - 1] : '';
    if (prev === 'у' && ch === 'о') {
      vowel = 'а';
    } else if (prev === 'ү' && ch === 'ө') {
      vowel = 'э';
    } else if (ch === 'о' || ch === 'ё') {
      vowel = 'о';
    } else if (ch === 'ө') {
      vowel = 'ө';
    } else if (ch === 'э' || ch === 'и' || ch === 'ү' || ch === 'е') {
      vowel = 'э';
    } else {
      vowel = 'а';
    }
    break;
  }

  let onset = 'т';
  if (VOWELS.has(lastChar)) onset = 'тт';
  else if (NASAL_N.has(lastChar)) onset = 'н';

  return `-${onset}${vowel}н`;
}

/**
 * Определяет текстовую основу подключённого Blockly-блока для живого подбора суффикса.
 */
export function extractBlockStem(block) {
  if (!block) return '';
  switch (block.type) {
    case 'taas_number':
      return String(block.getFieldValue('NUM') ?? '0');
    case 'taas_var_get':
      return String(block.getFieldValue('NAME') ?? '');
    case 'taas_game_score':
      return 'ахсаан';
    case 'taas_dt':
      return 'кэм';
    case 'taas_neg':
      return extractBlockStem(block.getInputTargetBlock('X'));
    default:
      return '';
  }
}
