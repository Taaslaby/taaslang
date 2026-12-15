import { alaasPreset } from '../story/alaas.js';

const num = (n) => ({ block: { type: 'taas_number', fields: { NUM: n } } });
const txt = (t) => ({ block: { type: 'taas_text', fields: { TEXT: t } } });
const vget = (name) => ({ block: { type: 'taas_var_get', fields: { NAME: name } } });

function keyMoveIf(key, dxBlock, dyBlock, next, face) {
  const move = {
    type: 'taas_game_move',
    inputs: { DX: dxBlock, DY: dyBlock },
  };
  const body = face
    ? { type: 'taas_game_face', fields: { SIDE: face }, next: { block: move } }
    : move;
  const block = {
    type: 'taas_if',
    inputs: {
      COND: { block: { type: 'taas_key_pressed', fields: { KEY: key } } },
      THEN: { block: body },
    },
  };
  if (next) block.next = { block: next };
  return block;
}

const block = (type, inputs) => ({ type, inputs });
const point = ({ x, y }) => ({ X: num(x), Y: num(y) });
const size = ({ width, height }) => ({ WIDTH: num(width), HEIGHT: num(height) });
const stack = (...items) => items.reduceRight((next, item) => ({ ...item, next: { block: next } }));
const sprite = (id, asset, x, y) => ({
  ...block('taas_game_sprite', point({ x, y })), fields: { INDEX: String(id), ASSET: asset },
});
const tag = (OWNER, TAG) => ({ type: 'taas_game_tag', fields: { OWNER: String(OWNER), TAG } });
const speed = n => ({
  type: 'taas_var_decl', fields: { NAME: 'хаамыы' },
  inputs: { VAL: { block: {
    type: 'taas_arith', fields: { OP: '*' },
    inputs: { A: num(n), B: { block: { type: 'taas_dt' } } },
  } } },
});
const backward = () => ({ block: block('taas_neg', { X: vget('хаамыы') }) });

const snum = n => ({ shadow: { type: 'taas_number', fields: { NUM: n } } });
const stxt = t => ({ shadow: { type: 'taas_text', fields: { TEXT: t } } });
const hudText = (ID, TEXT, x, y) => ({
  type: 'taas_game_hud_text', fields: { ID },
  inputs: { TEXT: typeof TEXT === 'string' ? stxt(TEXT) : TEXT, X: snum(x), Y: snum(y) },
});
const hudBar = (ID, VALUE, MAX, x, y, w, COLOR) => ({
  type: 'taas_game_hud_bar', fields: { ID, COLOR },
  inputs: { VALUE, MAX: snum(MAX), X: snum(x), Y: snum(y), WIDTH: snum(w) },
});
const hudButton = (ID, TEXT, x, y, w, h, body) => ({
  type: 'taas_game_hud_button', fields: { ID },
  inputs: { TEXT: stxt(TEXT), X: snum(x), Y: snum(y), WIDTH: snum(w), HEIGHT: snum(h), BODY: { block: body } },
});
const join = (A, B) => ({ block: block('taas_join', { A, B }) });

// Coins are ordinary objects with the tag «монета». The player's contact
// handler deletes the touched object; the remaining count is a query.
function coinLevel(coins) {
  return coins.flatMap((coin, i) => [sprite(i + 2, 'coin', coin.x, coin.y), tag(i + 2, 'монета')]);
}

function collectWithHud({ total, color, done }) {
  const hudLabel = join(join(txt('Монета: '), vget('хомуллубут')), txt(' / ' + total));
  const finished = stack(
    { type: 'taas_game_sound', fields: { SOUND: 'кыайыы' } },
    block('taas_sprite_say', { TEXT: txt('Кыайыы!') }),
    block('taas_game_say', { TEXT: txt(done) }),
  );
  const progress = stack(
    { type: 'taas_game_sound', fields: { SOUND: 'монета' } },
    block('taas_sprite_say', { TEXT: txt('+1!') }),
    block('taas_game_say', { TEXT: join(txt('Монета: '), vget('хомуллубут')) }),
  );
  return stack(
    { type: 'taas_game_delete', fields: { OBJECT: 'other' } },
    { type: 'taas_var_set', fields: { NAME: 'хомуллубут', OP: '+=' }, inputs: { VAL: num(1) } },
    hudText('очко', hudLabel, 286, 8),
    hudBar('үлэ', vget('хомуллубут'), total, 286, 30, 122, color),
    block('taas_if_else', {
      COND: { block: { type: 'taas_compare', fields: { OP: '==' },
        inputs: { A: { block: { type: 'taas_game_count', fields: { TAG: 'монета' } } }, B: num(0) } } },
      THEN: { block: finished },
      ELSE: { block: progress },
    }),
  );
}

const hat = (type, owner, body, x, y, extra = {}) => ({
  type, x, y, fields: { OWNER: String(owner), ...extra }, inputs: { BODY: { block: body } },
});

function jumpPreset() {
  const start = stack(
    sprite(1, 'fox', 50, 150),
    { ...block('taas_game_physics', { G: num(900) }), fields: { OWNER: '1' } },
    block('taas_game_platform', { ...point({ x: 96, y: 222 }), ...size({ width: 82, height: 16 }) }),
    block('taas_game_platform', { ...point({ x: 248, y: 186 }), ...size({ width: 82, height: 16 }) }),
    ...coinLevel([{ x: 50, y: 100 }, { x: 210, y: 160 }, { x: 365, y: 95 }]),
    { type: 'taas_var_decl', fields: { NAME: 'хомуллубут' }, inputs: { VAL: num(0) } },
    block('taas_game_say', { TEXT: txt('← → хамсаа · ↑ / ␣ ыстан') }),
    hudText('очко', 'Монета: 0 / 3', 286, 8),
    hudBar('үлэ', num(0), 3, 286, 30, 122, '#2d7dd2'),
  );
  const jumpAction = () => stack(
    block('taas_game_jump', { SPEED: num(640) }),
    { type: 'taas_game_sound', fields: { SOUND: 'ыстан' } },
  );
  const jumpKey = (key) => block('taas_if', {
    COND: {
      block: {
        type: 'taas_logic', fields: { OP: 'уонна' },
        inputs: {
          A: { block: { type: 'taas_key_pressed', fields: { KEY: key } } },
          B: { block: { type: 'taas_game_grounded' } },
        },
      },
    },
    THEN: { block: jumpAction() },
  });
  const walk = stack(
    speed(170),
    keyMoveIf('Left', backward(), num(0), null, 'хаҥас'),
    keyMoveIf('Right', vget('хаамыы'), num(0), null, 'уҥа'),
    jumpKey('Up'),
    jumpKey('Space'),
  );
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: start } } },
    hat('taas_sprite_frame', 1, walk, 24, 340),
    hat('taas_sprite_contact', 1, collectWithHud({ total: 3, color: '#2d7dd2', done: 'Бары монеталар хомулуннулар!' }), 620, 24, { TARGET: 'tag:монета' }),
  ] } };
}

function worldPreset() {
  const tree = (id, LABEL, x, y) => [
    sprite(id, 'default', x, y),
    { type: 'taas_game_name', fields: { OWNER: String(id), LABEL } },
  ];
  const start = stack(
    block('taas_game_world', size({ width: 1280, height: 480 })),
    block('taas_game_camera', size({ width: 420, height: 300 })),
    sprite(1, 'fox', 60, 240),
    { type: 'taas_game_follow', fields: { OWNER: '1' } },
    ...coinLevel([185, 425, 720, 1170].map(x => ({ x, y: 240 }))),
    ...tree(6, 'Харыйа 1', 260, 120),
    ...tree(7, 'Харыйа 2', 490, 360),
    ...tree(8, 'Харыйа 3', 650, 115),
    ...tree(9, 'Харыйа 4', 870, 355),
    ...tree(10, 'Харыйа 5', 1020, 125),
    ...tree(11, 'Харыйа 6', 1150, 370),
    block('taas_game_platform', { ...point({ x: 290, y: 165 }), ...size({ width: 130, height: 16 }) }),
    block('taas_game_platform', { ...point({ x: 760, y: 300 }), ...size({ width: 160, height: 16 }) }),
    { type: 'taas_var_decl', fields: { NAME: 'хомуллубут' }, inputs: { VAL: num(0) } },
    block('taas_game_say', { TEXT: txt('Түөрт монетаны хомуй! →') }),
    hudText('очко', 'Монета: 0 / 4', 286, 8),
    hudBar('үлэ', num(0), 4, 286, 30, 122, '#2e9d68'),
  );
  const walk = stack(
    speed(240),
    keyMoveIf('Left', backward(), num(0), null, 'хаҥас'),
    keyMoveIf('Right', vget('хаамыы'), num(0), null, 'уҥа'),
    keyMoveIf('Up', num(0), backward()),
    keyMoveIf('Down', num(0), vget('хаамыы')),
  );
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: start } } },
    hat('taas_sprite_frame', 1, walk, 24, 260),
    hat('taas_sprite_contact', 1, collectWithHud({ total: 4, color: '#2e9d68', done: 'Бары монеталар хомулуннулар!' }), 620, 24, { TARGET: 'tag:монета' }),
  ] } };
}

function coinsPreset() {
  const coins = [[115, 150], [185, 60], [260, 150], [345, 220], [390, 95]].map(([x, y]) => ({ x, y }));
  const start = stack(
    { type: 'taas_var_decl', fields: { NAME: 'түргэн' }, inputs: { VAL: num(170) } },
    sprite(1, 'fox', 50, 150),
    ...coinLevel(coins),
    { type: 'taas_var_decl', fields: { NAME: 'хомуллубут' }, inputs: { VAL: num(0) } },
    block('taas_game_say', { TEXT: txt('Биэс монетаны стрелканан хомуй!') }),
    hudText('очко', 'Монета: 0 / 5', 286, 8),
    hudBar('үлэ', num(0), 5, 286, 30, 122, '#2e9d68'),
  );
  const walk = stack(
    {
      type: 'taas_var_decl', fields: { NAME: 'хаамыы' },
      inputs: { VAL: { block: {
        type: 'taas_arith', fields: { OP: '*' },
        inputs: { A: vget('түргэн'), B: { block: { type: 'taas_dt' } } },
      } } },
    },
    keyMoveIf('Left', backward(), num(0), null, 'хаҥас'),
    keyMoveIf('Right', vget('хаамыы'), num(0), null, 'уҥа'),
    keyMoveIf('Up', num(0), backward()),
    keyMoveIf('Down', num(0), vget('хаамыы')),
  );
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: start } } },
    hat('taas_sprite_frame', 1, walk, 24, 300),
    hat('taas_sprite_contact', 1, collectWithHud({ total: 5, color: '#2e9d68', done: 'Бары монеталар хомулуннулар!' }), 680, 24, { TARGET: 'tag:монета' }),
  ] } };
}

// Templates (халыып) + clones (хос_оҥор) + random spawn + HUD + reset button: catch falling stars.
function clonesPreset() {
  const name = (OWNER, LABEL) => ({ type: 'taas_game_name', fields: { OWNER, LABEL } });
  const resetHud = stack(
    { type: 'taas_var_set', fields: { NAME: 'очко', OP: '=' }, inputs: { VAL: num(0) } },
    { type: 'taas_game_sound', fields: { SOUND: 'баттаа' } },
    hudText('очко', 'Очко: 0 / 10', 12, 10),
    hudBar('үлэ', num(0), 10, 140, 15, 148, '#d99b1e'),
  );
  const start = stack(
    sprite(1, 'fox', 210, 252), name('1', 'Саһыл'),
    sprite(2, 'coin', 210, 24), name('2', 'Сулус'),
    tag(2, 'сулус'),
    { type: 'taas_game_template', fields: { OWNER: '2' } },
    { type: 'taas_var_decl', fields: { NAME: 'очко' }, inputs: { VAL: num(0) } },
    { type: 'taas_var_decl', fields: { NAME: 'таймер' }, inputs: { VAL: num(0) } },
    hudText('очко', 'Очко: 0 / 10', 12, 10),
    hudBar('үлэ', num(0), 10, 140, 15, 148, '#d99b1e'),
    hudButton('саҥаттан', '↺ Саҥаттан', 306, 8, 102, 26, resetHud),
  );
  const walk = stack(
    speed(220),
    keyMoveIf('Left', backward(), num(0), null, 'хаҥас'),
    keyMoveIf('Right', vget('хаамыы'), num(0), null, 'уҥа'),
  );
  const spawner = stack(
    { type: 'taas_var_set', fields: { NAME: 'таймер', OP: '+=' }, inputs: { VAL: { block: { type: 'taas_dt' } } } },
    block('taas_if', {
      COND: { block: { type: 'taas_compare', fields: { OP: '>=' },
        inputs: { A: vget('таймер'), B: num(0.85) } } },
      THEN: { block: stack(
        { type: 'taas_var_set', fields: { NAME: 'таймер', OP: '=' }, inputs: { VAL: num(0) } },
        { type: 'taas_game_clone', fields: { OBJECT: '2' } },
      ) },
    }),
  );
  const cloneInit = block('taas_game_goto', {
    X: { block: block('taas_random', { A: num(32), B: num(388) }) },
    Y: num(22),
  });
  const fall = stack(
    block('taas_game_move', {
      DX: num(0),
      DY: { block: { type: 'taas_arith', fields: { OP: '*' }, inputs: { A: num(115), B: { block: { type: 'taas_dt' } } } } },
    }),
    block('taas_if', {
      COND: { block: { type: 'taas_compare', fields: { OP: '>' },
        inputs: { A: { block: { type: 'taas_game_y' } }, B: num(286) } } },
      THEN: { block: { type: 'taas_game_delete', fields: { OBJECT: 'self' } } },
    }),
  );
  const catchStar = stack(
    { type: 'taas_game_delete', fields: { OBJECT: 'other' } },
    { type: 'taas_var_set', fields: { NAME: 'очко', OP: '+=' }, inputs: { VAL: num(1) } },
    hudText('очко', join(join(txt('Очко: '), vget('очко')), txt(' / 10')), 12, 10),
    hudBar('үлэ', vget('очко'), 10, 140, 15, 148, '#d99b1e'),
    block('taas_if_else', {
      COND: { block: { type: 'taas_compare', fields: { OP: '==' },
        inputs: { A: vget('очко'), B: num(10) } } },
      THEN: { block: stack(
        { type: 'taas_game_sound', fields: { SOUND: 'кыайыы' } },
        block('taas_sprite_say', { TEXT: txt('Маладьыас!') }),
      ) },
      ELSE: { block: stack(
        { type: 'taas_game_sound', fields: { SOUND: 'монета' } },
        block('taas_sprite_say', { TEXT: txt('+1!') }),
      ) },
    }),
  );
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: start } } },
    hat('taas_sprite_frame', 1, walk, 24, 420),
    hat('taas_sprite_frame', 0, spawner, 24, 700),
    hat('taas_sprite_contact', 1, catchStar, 640, 24, { TARGET: 'tag:сулус' }),
    hat('taas_sprite_clone', 2, cloneInit, 640, 420),
    hat('taas_sprite_frame', 2, fall, 640, 580),
  ] } };
}

// Two ordinary sprites, no player slot or built-in pickups. The first
// covers pixels per second. The second pauses between discrete steps.
function actorsPreset() {
  const setup = stack(sprite(1, 'fox', 62, 108), sprite(2, 'snowfox', 322, 56));
  const move = (DX, DY) => block('taas_game_move', { DX, DY });
  const wrap = (coordinate, threshold, reset) => block('taas_if', {
    COND: { block: { type: 'taas_compare', fields: { OP: '>' },
      inputs: { A: { block: { type: coordinate } }, B: num(threshold) } } },
    THEN: { block: reset },
  });
  const speed = { block: { type: 'taas_arith', fields: { OP: '*' },
    inputs: { A: num(80), B: { block: { type: 'taas_dt' } } } } };

  const goto = (X, Y) => block('taas_game_goto', { X, Y });
  const horizontal = stack(move(speed, num(0)),
    wrap('taas_game_x', 342, goto(num(62), { block: { type: 'taas_game_y' } })));
  const vertical = stack(move(num(0), num(16)), block('taas_sprite_wait', { SECONDS: num(0.25) }),
    wrap('taas_game_y', 220, goto({ block: { type: 'taas_game_x' } }, num(56))));
  const frame = (OWNER, body, x) => ({ type: 'taas_sprite_frame', fields: { OWNER },
    x, y: 272, inputs: { BODY: { block: body } } });
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: setup } } },
    frame('1', horizontal, 24), frame('2', vertical, 552),
  ] } };
}

// Hold Right to walk to a tree, Left to step back. The pair sensor
// stops the fox at the edge; only a fresh contact changes the costume.
function meetPreset() {
  const name = (OWNER, LABEL) => ({ type: 'taas_game_name', fields: { OWNER, LABEL } });
  const costume = ASSET => ({ type: 'taas_game_costume', fields: { OWNER: '1', ASSET } });
  const setup = stack(
    sprite(1, 'fox', 120, 150), name('1', 'Саһыл'),
    sprite(2, 'default', 248, 150), name('2', 'Харыйа'),
    costume('fox'), costume('snowfox'));
  const pair = { OWNER: '1', TARGET: '2' };
  const walk = keyMoveIf('Right', num(4), num(0), keyMoveIf('Left', num(-4), num(0)));
  const sensor = { type: 'taas_game_pair', fields: { ...pair } };
  walk.inputs.COND = { block: {
    type: 'taas_logic', fields: { OP: 'уонна' }, inputs: {
      A: walk.inputs.COND,
      B: { block: block('taas_not', { X: { block: sensor } }) },
    },
  } };
  const body = block => ({ BODY: { block } });
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 24, inputs: body(setup) },
    { type: 'taas_sprite_contact', x: 552, y: 24, fields: pair, inputs: body({ type: 'taas_sprite_next_costume' }) },
    { type: 'taas_sprite_frame', x: 24, y: 490, fields: { OWNER: '1' }, inputs: body(walk) },
  ] } };
}

// No animation stack, no player. Gravity starts the loop. A click
// impulse belongs only to the grounded orange fox.
function bodiesPreset() {
  const name = (OWNER, LABEL) => ({ type: 'taas_game_name', fields: { OWNER, LABEL } });
  const physics = (OWNER, g) => ({
    ...block('taas_game_physics', { G: num(g) }), fields: { OWNER },
  });
  const setup = stack(
    sprite(1, 'fox', 116, 60), name('1', 'Саһыл'),
    sprite(2, 'snowfox', 300, 60), name('2', 'Маҥан саһыл'),
    block('taas_game_platform', { ...point({ x: 48, y: 225 }), ...size({ width: 136, height: 16 }) }),
    physics('1', 900), physics('2', 0),
    hudText('ыйыы', 'Саһылга баттаа — ыстаныа!', 12, 10));
  const jump = block('taas_if', {
    COND: { block: { type: 'taas_game_grounded' } },
    THEN: { block: stack(
      block('taas_game_jump', { SPEED: num(410) }),
      { type: 'taas_game_sound', fields: { SOUND: 'ыстан' } },
      block('taas_sprite_say', { TEXT: txt('Ыстан!') }),
    ) },
  });
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: setup } } },
    { type: 'taas_sprite_click', fields: { OWNER: '1' }, x: 630, y: 24, inputs: { BODY: { block: jump } } },
  ] } };
}

// Examples keep objects in the scene tree (project data) and only scripts
// in blocks. Setup blocks that describe objects are lifted into the scene.
const SCENE_SETUP = new Set(['taas_game_world', 'taas_game_camera', 'taas_game_follow', 'taas_game_background',
  'taas_game_sprite', 'taas_game_name', 'taas_game_tag', 'taas_game_costume', 'taas_game_physics',
  'taas_game_solid', 'taas_game_hitbox', 'taas_game_parent', 'taas_game_template']);

function withScene(state) {
  const start = state.blocks.blocks.find(b => b.type === 'taas_on_start');
  const chain = [];
  for (let b = start?.inputs?.BODY?.block; b; b = b.next?.block) chain.push(b);
  if (!chain.some(b => b.type === 'taas_game_sprite')) return state;
  const num = (b, slot) => (b.inputs?.[slot]?.shadow ?? b.inputs?.[slot]?.block)?.fields?.NUM;
  const scene = { version: 1, world: { width: 420, height: 300 },
    camera: { width: 420, height: 300, follow: 0 }, background: 'default', nodes: [] };
  const node = id => scene.nodes.find(n => n.id === Number(id));
  const kept = [];
  for (const b of chain) {
    const f = b.fields ?? {};
    switch (b.type) {
      case 'taas_game_world': scene.world = { width: num(b, 'WIDTH'), height: num(b, 'HEIGHT') }; break;
      case 'taas_game_camera': Object.assign(scene.camera, { width: num(b, 'WIDTH'), height: num(b, 'HEIGHT') }); break;
      case 'taas_game_follow': scene.camera.follow = Number(f.OWNER); break;
      case 'taas_game_background': scene.background = f.ASSET; break;
      case 'taas_game_sprite':
        scene.nodes.push({ id: Number(f.INDEX), x: num(b, 'X'), y: num(b, 'Y'), costume: f.ASSET });
        break;
      case 'taas_game_name': node(f.OWNER).name = f.LABEL ?? (b.inputs?.LABEL?.shadow ?? b.inputs?.LABEL?.block)?.fields?.TEXT; break;
      case 'taas_game_tag': {
        const n = node(f.OWNER);
        n.tags = [...(n.tags ?? []), f.TAG ?? (b.inputs?.TAG?.shadow ?? b.inputs?.TAG?.block)?.fields?.TEXT];
        break;
      }
      case 'taas_game_costume': {
        const n = node(f.OWNER);
        n.costumes = [...new Set([...(n.costumes ?? [n.costume]), f.ASSET])];
        break;
      }
      case 'taas_game_physics': node(f.OWNER).body = { ...node(f.OWNER).body, gravity: num(b, 'G') }; break;
      case 'taas_game_solid': node(f.OWNER).body = { ...node(f.OWNER).body, solid: true }; break;
      case 'taas_game_hitbox':
        node(f.OWNER).body = { ...node(f.OWNER).body, w: num(b, 'WIDTH'), h: num(b, 'HEIGHT') };
        break;
      case 'taas_game_parent': node(f.OWNER).parent = Number(f.PARENT); break;
      case 'taas_game_template': node(f.OWNER).template = true; break;
      default: kept.push(b);
    }
  }
  kept.forEach((b, i) => {
    if (kept[i + 1]) b.next = { block: kept[i + 1] };
    else delete b.next;
  });
  const blocks = state.blocks.blocks.filter(b => b !== start || kept.length);
  if (kept.length) start.inputs.BODY.block = kept[0];
  else if (blocks.length) {
    const minY = Math.min(...blocks.map(b => b.y ?? 24));
    if (minY > 40) for (const b of blocks) b.y = (b.y ?? 24) - minY + 24;
  }
  return { blocks: { ...state.blocks, blocks }, scene };
}

function listsPreset() {
  const start = stack(
    {
      type: 'taas_var_decl', fields: { NAME: 'кыыллар' },
      inputs: {
        VAL: {
          block: block('taas_text_split', { TEXT: txt('Саһыл,Бөрө,Куобах,Тииҥ'), SEP: txt(',') }),
        },
      },
    },
    block('taas_list_add', { LIST: vget('кыыллар'), VAL: txt('Эһэ') }),
    {
      type: 'taas_for_each', fields: { VAR: 'кыыл' },
      inputs: {
        LIST: vget('кыыллар'),
        BODY: {
          block: block('taas_print', {
            VAL: {
              block: block('taas_join', {
                A: { block: block('taas_join', { A: vget('кыыл'), B: txt(' — буукубата: ') }) },
                B: { block: block('taas_length', { VAL: vget('кыыл') }) },
              }),
            },
          }),
        },
      },
    },
    block('taas_print', {
      VAL: {
        block: block('taas_join', {
          A: txt('Барыта кыыл: '),
          B: { block: block('taas_length', { VAL: vget('кыыллар') }) },
        }),
      },
    }),
  );
  return {
    blocks: {
      languageVersion: 0,
      blocks: [{ type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: start } } }],
    },
  };
}

function levelsPreset() {
  const plat = (x, y, w, h) => ({
    type: 'taas_game_platform',
    inputs: { X: snum(x), Y: snum(y), WIDTH: snum(w), HEIGHT: snum(h) },
  });
  const gotoScene = SCENE => ({ type: 'taas_game_level_goto', fields: { SCENE } });
  const levelHat = (SCENE, body, x, y) => ({
    type: 'taas_game_level', x, y, fields: { SCENE }, inputs: { BODY: { block: body } },
  });

  const startBody = stack(
    { type: 'taas_var_decl', fields: { NAME: 'очко' }, inputs: { VAL: num(0) } },
    { type: 'taas_var_decl', fields: { NAME: 'таһым' }, inputs: { VAL: num(1) } },
    gotoScene('Меню'),
  );

  const bg = ASSET => ({ type: 'taas_game_background', fields: { ASSET } });

  const menuBody = stack(
    bg('түүн'),
    sprite(10, 'fox', 210, 126),
    hudText('аат', 'САҺЫЛ АЙАНА', 148, 26),
    hudText('быһаарыы', 'Монеталары хомуй уонна таһымнары аас!', 62, 60),
    hudButton('оонньоо', '▶ Оонньоо!', 140, 180, 140, 38, stack(
      { type: 'taas_var_set', fields: { NAME: 'очко', OP: '=' }, inputs: { VAL: num(0) } },
      { type: 'taas_var_set', fields: { NAME: 'таһым', OP: '=' }, inputs: { VAL: num(1) } },
      { type: 'taas_game_sound', fields: { SOUND: 'баттаа' } },
      gotoScene('Таһым 1'),
    )),
    hudButton('таһым2', 'Таһым 2 →', 140, 230, 140, 32, stack(
      { type: 'taas_var_set', fields: { NAME: 'таһым', OP: '=' }, inputs: { VAL: num(2) } },
      { type: 'taas_game_sound', fields: { SOUND: 'баттаа' } },
      gotoScene('Таһым 2'),
    )),
  );

  const level1Body = stack(
    bg('алаас'),
    sprite(1, 'fox', 56, 240),
    { type: 'taas_game_name', fields: { OWNER: '1', LABEL: 'Саһыл' } },
    { type: 'taas_game_physics', fields: { OWNER: '1' }, inputs: { G: num(900) } },
    plat(0, 276, 420, 24),
    plat(120, 222, 120, 16),
    plat(268, 170, 124, 16),
    ...coinLevel([{ x: 180, y: 192 }, { x: 310, y: 140 }, { x: 360, y: 140 }]),
    hudText('таһым_аат', 'Таһым 1', 12, 10),
    hudText('очко', { block: block('taas_join', { A: txt('Очко: '), B: vget('очко') }) }, 96, 10),
    hudBar('үлэ', vget('очко'), 7, 198, 15, 132, '#2e9d68'),
    hudButton('меню', 'Меню', 344, 8, 64, 26, gotoScene('Меню')),
  );

  const level2Body = stack(
    bg('хаар'),
    sprite(1, 'snowfox', 52, 240),
    { type: 'taas_game_name', fields: { OWNER: '1', LABEL: 'Саһыл' } },
    { type: 'taas_game_physics', fields: { OWNER: '1' }, inputs: { G: num(900) } },
    plat(0, 276, 420, 24),
    plat(72, 224, 96, 16),
    plat(204, 178, 104, 16),
    plat(310, 126, 94, 16),
    ...coinLevel([{ x: 120, y: 194 }, { x: 256, y: 148 }, { x: 356, y: 96 }, { x: 240, y: 246 }]),
    hudText('таһым_аат', 'Таһым 2', 12, 10),
    hudText('очко', { block: block('taas_join', { A: txt('Очко: '), B: vget('очко') }) }, 96, 10),
    hudBar('үлэ', vget('очко'), 7, 198, 15, 132, '#2d7dd2'),
    hudButton('меню', 'Меню', 344, 8, 64, 26, gotoScene('Меню')),
  );

  const winBody = stack(
    bg('куйаар'),
    sprite(11, 'fox', 210, 134),
    hudText('кыайыы', 'КЫАЙЫЫ! МАЛАДЬЫАС!', 116, 30),
    hudText('түмүк', { block: block('taas_join', { A: txt('Барыта очко: '), B: vget('очко') }) }, 144, 66),
    hudButton('саҥаттан', '↺ Менюга төнүн', 132, 196, 156, 38, stack(
      { type: 'taas_game_sound', fields: { SOUND: 'баттаа' } },
      gotoScene('Меню'),
    )),
  );

  const jumpCheck = (key, next) => ({
    type: 'taas_if',
    inputs: {
      COND: {
        block: {
          type: 'taas_logic', fields: { OP: 'уонна' },
          inputs: {
            A: { block: { type: 'taas_key_pressed', fields: { KEY: key } } },
            B: { block: { type: 'taas_game_grounded' } },
          },
        },
      },
      THEN: {
        block: stack(
          block('taas_game_jump', { SPEED: num(430) }),
          { type: 'taas_game_sound', fields: { SOUND: 'ыстан' } },
        ),
      },
    },
    ...(next && { next: { block: next } }),
  });

  const heroFrame = stack(
    speed(170),
    keyMoveIf('Left', backward(), num(0),
      keyMoveIf('Right', vget('хаамыы'), num(0),
        jumpCheck('Up', jumpCheck('Space')), 'уҥа'), 'хаҥас'),
  );

  const heroContact = stack(
    { type: 'taas_game_delete', fields: { OBJECT: 'other' } },
    { type: 'taas_var_set', fields: { NAME: 'очко', OP: '+=' }, inputs: { VAL: num(1) } },
    { type: 'taas_game_sound', fields: { SOUND: 'монета' } },
    block('taas_sprite_say', { TEXT: txt('+1!') }),
    hudText('очко', { block: block('taas_join', { A: txt('Очко: '), B: vget('очко') }) }, 96, 10),
    hudBar('үлэ', vget('очко'), 7, 198, 15, 132, '#2e9d68'),
    block('taas_if', {
      COND: {
        block: {
          type: 'taas_compare', fields: { OP: '==' },
          inputs: { A: { block: { type: 'taas_game_count', fields: { TAG: 'монета' } } }, B: num(0) },
        },
      },
      THEN: {
        block: stack(
          { type: 'taas_game_sound', fields: { SOUND: 'кыайыы' } },
          block('taas_if_else', {
            COND: {
              block: {
                type: 'taas_compare', fields: { OP: '==' },
                inputs: { A: vget('таһым'), B: num(1) },
              },
            },
            THEN: {
              block: stack(
                { type: 'taas_var_set', fields: { NAME: 'таһым', OP: '=' }, inputs: { VAL: num(2) } },
                gotoScene('Таһым 2'),
              ),
            },
            ELSE: { block: gotoScene('Кыайыы') },
          }),
        ),
      },
    }),
  );

  return {
    blocks: {
      languageVersion: 0,
      blocks: [
        { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: startBody } } },
        levelHat('Меню', menuBody, 24, 180),
        levelHat('Таһым 1', level1Body, 560, 24),
        levelHat('Таһым 2', level2Body, 1120, 24),
        levelHat('Кыайыы', winBody, 24, 540),
        hat('taas_sprite_frame', 1, heroFrame, 560, 540),
        hat('taas_sprite_contact', 1, heroContact, 1120, 540, { TARGET: 'tag:монета' }),
      ],
    },
  };
}

// The same examples with objects described by setup blocks (still supported).
export const BLOCK_PRESETS = {
  bodies: bodiesPreset(), meet: meetPreset(), actors: actorsPreset(),
  world: worldPreset(), jump: jumpPreset(), coins: coinsPreset(), clones: clonesPreset(),
  levels: levelsPreset(),
};

function musicPreset() {
  const choice = (type, fields) => ({ type, fields });
  const play = (type, text, seconds) => block(type, { TEXT: txt(text), DUR: num(seconds) });
  const start = stack(
    choice('taas_synth_wave', { WAVE: 'квадрат' }),
    block('taas_synth_volume', { VALUE: num(30) }),
    block('taas_print', { VAL: txt('Мелодия: до ре ми фа соль') }),
    play('taas_synth_melody', 'до ре ми фа соль - соль ля соль фа ми ре до', 0.22),
    choice('taas_synth_wave', { WAVE: 'синус' }),
    play('taas_synth_chord', 'до3 соль3 до ми', 2.8),
    block('taas_print', {
      VAL: { block: block('taas_join', {
        A: txt('Ля нота частотата, Гц: '),
        B: { block: choice('taas_synth_freq', { NOTE: 'ля' }) },
      }) },
    }),
  );
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: start } } },
  ] } };
}

// The stage background walks around the rainbow; the colour comes from module «өҥ».
function rainbowPreset() {
  const hue = { shadow: { type: 'taas_colour_rainbow__hue', fields: { NUM: 200 } }, ...vget('кыраадыс') };
  const frame = stack(
    { type: 'taas_var_set', fields: { NAME: 'кыраадыс', OP: '+=' }, inputs: { VAL: num(2) } },
    block('taas_game_background_color', { COLOR: { block: block('taas_colour_rainbow', { HUE: hue }) } }),
  );
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: stack(
      { type: 'taas_var_decl', fields: { NAME: 'кыраадыс' }, inputs: { VAL: num(0) } },
      sprite(1, 'fox', 210, 170),
    ) } } },
    hat('taas_sprite_frame', 0, frame, 24, 200),
  ] } };
}

export const PRESETS = {
  music: musicPreset(),
  rainbow: rainbowPreset(),
  bodies: withScene(bodiesPreset()),
  meet: withScene(meetPreset()),
  actors: withScene(actorsPreset()),
  story: alaasPreset(),
  world: withScene(worldPreset()),
  jump: withScene(jumpPreset()),
  coins: withScene(coinsPreset()),
  levels: levelsPreset(),
  clones: withScene(clonesPreset()),
  lists: listsPreset(),

  sakha_loop: {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'taas_on_start',
          x: 24,
          y: 24,
          inputs: {
            BODY: {
              block: {
                type: 'taas_var_decl',
                fields: { NAME: 'сумма' },
                inputs: { VAL: num(0) },
                next: {
                  block: {
                    type: 'taas_for_range',
                    fields: { VAR: 'i' },
                    inputs: {
                      FROM: num(2),
                      TO: num(6),
                      BODY: {
                        block: {
                          type: 'taas_if_not',
                          inputs: {
                            COND: {
                              block: {
                                type: 'taas_sov_compare',
                                fields: { OP: 'eq' },
                                inputs: { A: vget('i'), B: num(3) },
                              },
                            },
                            THEN: {
                              block: {
                                type: 'taas_var_set',
                                fields: { NAME: 'сумма', OP: '+=' },
                                inputs: { VAL: vget('i') },
                                next: {
                                  block: {
                                    type: 'taas_print',
                                    inputs: {
                                      VAL: {
                                        block: {
                                          type: 'taas_join',
                                          inputs: { A: txt('Эбэбит: '), B: vget('i') },
                                        },
                                      },
                                    },
                                  },
                                },
                              },
                            },
                          },
                        },
                      },
                    },
                    next: {
                      block: {
                        type: 'taas_print',
                        inputs: {
                          VAL: {
                            block: {
                              type: 'taas_join',
                              inputs: {
                                A: txt('Түмүк сумма (3 суох): '),
                                B: vget('сумма'),
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      ],
    },
  },

  empty: { blocks: { languageVersion: 0, blocks: [] } },
};
