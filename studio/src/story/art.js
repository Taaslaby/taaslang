// Original 210 × 150 pixel illustration. Logical screen pixels belong to
// Viewport2D, not to the world simulation. No external images or filenames.
const palettes = {
  'алаас': ['#669bbb', '#89becd', '#a8d1d1', '#f4d395', '#ffb57a', '#b88070', '#8e7970', '#50727a', '#345e5c', '#22494a'],
  'ойуур': ['#559bb5', '#77bfd1', '#a6d9d4', '#d2e7c1', '#fff2ae', '#9fbba0', '#719984', '#4a8080', '#28625d', '#153f43'],
  'дьиэ': ['#353961', '#60538b', '#a57296', '#ed9180', '#ffc87c', '#ad6773', '#864e66', '#654963', '#41405a', '#292e45'],
};

const calf = [
  '     ##     ##         ',
  '     #w#   #w#         ',
  ' ##  #ww###ww#   ##    ',
  '#oo##rrwwwwwrr###oo#   ',
  ' #pp#orwwwwwro#ppp#    ',
  '  ###oorrwrrroo###     ',
  '    #o#wrwrw#ro#       ',
  '    #o#wrwrw#rr#####   ',
  '    #bwwwwwwwrb#rrro## ',
  '     #ppppppp#rwwrrrrb#',
  '     #pbpppbp#rwwrrrrb#',
  '      #ppppp#brwwrrrbb#',
  '      g#####gbrrwwrbbb#',
  '       #gyyg#bbrrrrbbb#',
  '       #byyy#bb#####bb#',
  '       #bb##bb#    #bb#',
  '       #ww##ww#    #ww#',
  '       ### ###     ### ',
];

export function drawAlaas(ctx, { place }) {
  const forest = place === 'ойуур';
  const home = place === 'дьиэ';
  const colors = palettes[place] || palettes['алаас'];
  const [sky, air, haze, glow, horizon, high, hill, distant, pine, dark] = colors;
  const [grass, sunlit, shade, path] = home
    ? ['#696058', '#ae8151', '#474655', '#c18e68']
    : forest ? ['#81a855', '#ccce6b', '#457b55', '#deb668']
      : ['#a4a955', '#e2c163', '#5b804e', '#e9b46c'];
  const sunX = home ? 56 : forest ? 131 : 105;
  const sunY = home ? 51 : forest ? 34 : 43;
  let seed = 7987;
  const rand = n => { seed = (seed * 16807) % 2147483647; return seed % n; };
  ctx.scale(2, 2);

  function rect(color, x, y, w = 1, h = 1) {
    ctx.fillStyle = color;
    ctx.fillRect(Math.floor(x), Math.floor(y), w, h);
  }
  function disk(color, x, y, r) {
    for (let dy = -r; dy <= r; dy++) {
      const dx = Math.round(Math.sqrt(r * r - dy * dy));
      rect(color, x - dx, y + dy, 2 * dx + 1);
    }
  }
  function cloud(x, y, size) {
    const light = home ? '#eda786' : '#fff3cb';
    rect(haze, x - 5, y + 3, size + 8, 2);
    rect(glow, x, y, size, 4);
    rect(light, x + 7, y - 2, size - 13, 3);
    rect(light, x + 12, y - 4, size - 23, 3);
    rect(light, x + size + 3, y + 2, 7);
  }
  function ridge(y, color, amplitude, offset) {
    for (let x = 0; x < 210; x += 2) {
      const top = y + amplitude * Math.sin((x + offset) / 30) + Math.cos(x / 8 + offset) * 2;
      rect(color, x, top, 2, 82 - Math.floor(top));
    }
  }
  function tree(x, y, height, color, glint) {
    rect(dark, x - 1, y - height, 2, height);
    for (let row = 1; row <= 5; row++) {
      const width = Math.max(1, Math.floor(height * (row + 2) / 39));
      const top = y - height + Math.round(height * (row - 1) * 0.145);
      const depth = Math.max(1, Math.floor(height * 0.24));
      for (let i = 0; i < depth; i++) {
        const half = Math.floor((i + 1) / depth * width);
        rect(color, x - half, top + i, 2 * half + 1);
        if (glint && half > 1) {
          rect(glint, x + (x < sunX ? half - 1 : -half), top + i, 2);
        }
      }
    }
  }
  function cabin(x, y, scale) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(scale, scale);
    const beams = home ? '#8e4e41' : '#b35e39';
    for (let i = 0; i < 4; i++) rect(glow, 27 + i * 2, -25 - i * 3, 3 + i, 2);
    rect(dark, 25, -24, 4, 12);
    rect('#603c34', 0, -14, 33, 14);
    rect(beams, 1, -14, 19, 13);
    for (let i = 0; i < 5; i++) rect('#794535', 0, -12 + 3 * i, 21);
    for (let i = 0; i <= 10; i++) {
      rect('#4e3438', -2 + i, -14 - i, 37 - 2 * i);
      rect('#a74e39', 22 - i, -15 - i, 13);
      rect('#f5ac60', -2 + i, -15 - i, 2);
    }
    rect('#fad881', 8, -20, 4, 3);
    rect(dark, 13, -10, 5, 10);
    for (const pos of [3, 24]) {
      rect('#432e36', pos - 1, -11, 8, 8);
      rect('#ffb749', pos, -10, 6, 6);
      rect('#fff8a0', pos + 1, -10, 4, 5);
      rect(beams, pos + 3, -10, 1, 6);
      rect(beams, pos, -8, 6);
    }
    rect('#eeb567', 12, -1, 8, 2);
    ctx.restore();
  }
  function drawCalf(x, y) {
    const ink = { '#': '#432934', b: '#773b33', r: '#ae5130', o: '#d97542',
      w: '#fff1cb', p: '#eb9573', g: '#f19930', y: '#ffef72' };
    rect(shade, x + 3, y + 34, 46, 3);
    calf.forEach((row, i) => [...row].forEach((dot, j) => {
      if (ink[dot]) rect(ink[dot], x + j * 2, y + i * 2, 2, 2);
    }));
    rect('#fff', x + 13, y + 12, 1, 2);
    rect('#fff', x + 25, y + 12, 1, 2);
    rect('#ffd773', x + 16, y + 30, 8);
  }

  rect(sky, 0, 0, 210, 150);
  for (const [y, color] of [[12, air], [27, haze], [43, glow], [54, horizon]]) {
    rect(color, 0, y, 210, 24);
  }
  if (home) {
    for (const [x, y] of [[25, 6], [69, 14], [96, 7], [113, 19], [126, 4], [151, 11], [176, 21]]) {
      rect('#fff6bd', x, y);
    }
  }
  cloud(17, 26, 42);
  cloud(149, 18, 33);
  cloud(121, 37, 37);
  disk('#ffdc82', sunX, sunY, 14);
  disk('#fff9b4', sunX, sunY, 11);
  rect('#ffe5a0', sunX - 18, sunY + 6, 36);
  ridge(56, high, 6, -52);
  ridge(62, hill, 4, -93);
  ridge(67, distant, 3, -67);
  for (let x = 0; x < 211; x += 2) tree(x, 74, 4 + rand(9), pine);
  rect(sunlit, 0, 74, 210, 2);
  rect(home ? '#995e79' : '#5c97a2', 0, 76, 210, 28);
  for (let i = 0; i < 160; i++) rect(i % 3 ? air : haze, rand(210), 76 + rand(24), rand(9) + 1);
  for (let y = 76; y < 99; y++) rect(y % 3 ? glow : '#fff0a3', sunX - rand(11), y, rand(19) + 4);
  for (let x = 0; x < 210; x++) {
    const edge = Math.floor(98 - Math.pow((x - 99) / 19, 2) + 1.4 * Math.sin(x / 6));
    rect(sunlit, x, edge, 1, 150 - edge);
    rect(grass, x, edge + 2, 1, 150 - edge);
  }
  for (let i = 0; i < 350; i++) rect(i % 3 ? sunlit : shade, rand(210), 100 + rand(50), 1 + rand(6));
  for (let i = 0; i < 22; i++) {
    tree(rand(62), 85 + rand(7), 12 + rand(27), i % 2 ? pine : distant, hill);
    tree(144 + rand(65), 82 + rand(6), 13 + rand(22), pine, distant);
  }
  for (let y = 90; y < 150; y++) {
    const w = Math.floor(3 + (y - 90) * 0.37);
    const d = Math.max(0, 117 - y);
    if (!home) rect(path, 100 - d * 1.9 - w, y, 2 * w);
    if (!forest) rect(path, 100 + d * 2.5 - w, y, 2 * w);
  }
  if (forest) {
    for (const [x, h] of [[10, 100], [28, 72], [55, 60], [45, 93], [175, 75], [202, 97], [152, 41]]) {
      tree(x, 98, h, dark, pine);
    }
    drawCalf(62, 69);
  } else {
    cabin(home ? 129 : 152, 88, home ? 2 : 1);
    for (let x = 140; x < 206; x += 8) rect('#774c39', x, 87, 2, 10);
    rect('#966042', 139, 90, 67, 2);
    rect('#fad68c', 139, 89, 67);
    if (home) drawCalf(96, 72);
  }
  for (const [x, y] of [[66, 22], [75, 17], [86, 21]]) {
    rect(pine, x, y, 2); rect(pine, x + 2, y + 1, 2); rect(pine, x + 4, y, 2);
  }
  for (const [x, y, h] of [[6, 111, 108], [24, 109, 67], [203, 111, 84], [191, 102, 47]]) {
    tree(x, y, h, dark, pine);
  }
  for (let i = 0; i < 130; i++) {
    const x = i % 2 ? rand(56) : 152 + rand(58), y = 99 + rand(49);
    rect(shade, x, y, 1, 5);
    rect(pine, x + 1, y + 2, 2, 1);
    if (i % 3) rect(i % 4 ? '#fff2a1' : '#f79592', x - 1, y - 1, 3, 2);
  }
}
