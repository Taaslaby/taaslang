// Two built-in looks, not project uploads. The red silhouette and colours
// are the 16×16 fox from examples/game/lantern.taasbundle. Cache each bitmap
// once for the stage, alpha hit testing, inspector, tree and Blockly portrait.
export const FOX = 'fox', SNOW_FOX = 'snowfox', COIN = 'coin';
export const foxSkin = id => id === FOX || id === SNOW_FOX;
const pixels = [
  '..AA........AA..',
  '.ABBA......ABBA.',
  '.ABCBAAAAAABCBA.',
  '.ABDBBBBBBBBDBA.',
  '.ABBBCCCBBBBBBA.',
  '..ABBBCCCBBBBA..',
  '.ABBBABBBBABBBA.',
  '.ADDBABBBBABDDA.',
  '..ADDDDAADDDDA..',
  '...AADDDDDDAA..A',
  '...AEAAAAAAAEAAD',
  '...AEEEEEEEEADCA',
  '...ABBDDDDBBABA.',
  '...ABBDDDDABBA..',
  '...AAABBBBAAA...',
  '....AA....AA....',
];
const images = new Map();

export function foxImage(id) {
  if (!foxSkin(id)) return;
  if (images.has(id)) return images.get(id);
  const colours = id === FOX
    ? { A: '#272243', B: '#ef6a38', C: '#ffb346', D: '#ffedd7', E: '#d6504c' }
    : { A: '#262456', B: '#9bcdff', C: '#eafcff', D: '#ffffff', E: '#6554cc' };
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = pixels.length;
  const ctx = canvas.getContext('2d');
  for (const [y, row] of pixels.entries()) {
    for (let x = 0; x < row.length; x++) {
      if (row[x] === '.') continue;
      ctx.fillStyle = colours[row[x]];
      ctx.fillRect(x, y, 1, 1);
    }
  }
  images.set(id, canvas);
  return canvas;
}
