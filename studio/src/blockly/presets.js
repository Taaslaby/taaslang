import { alaasPreset } from '../story/alaas.js';

const num = (n) => ({ block: { type: 'taas_number', fields: { NUM: n } } });
const txt = (t) => ({ block: { type: 'taas_text', fields: { TEXT: t } } });
const vget = (name) => ({ block: { type: 'taas_var_get', fields: { NAME: name } } });

function keyMoveIf(key, dxBlock, dyBlock, next) {
  const block = {
    type: 'taas_if',
    inputs: {
      COND: { block: { type: 'taas_key_pressed', fields: { KEY: key } } },
      THEN: {
        block: {
          type: 'taas_game_move',
          inputs: { DX: dxBlock, DY: dyBlock },
        },
      },
    },
  };
  if (next) block.next = { block: next };
  return block;
}

// The idle canvas and the blocks use the same starting layout. Once the
// program is running, only the runtime's frame determines the scene.
export const JUMP_LEVEL = {
  x: 50, y: 150, gravity: 900,
  coins: [{ x: 50, y: 100 }, { x: 210, y: 160 }, { x: 365, y: 95 }],
};

const block = (type, inputs) => ({ type, inputs });
const point = ({ x, y }) => ({ X: num(x), Y: num(y) });
const size = ({ width, height }) => ({ WIDTH: num(width), HEIGHT: num(height) });
const stack = (...items) => items.reduceRight((next, item) => ({ ...item, next: { block: next } }));

function jumpPreset() {
  const level = JUMP_LEVEL;
  const start = stack(
    block('taas_game_scene', point(level)),
    block('taas_game_gravity', { G: num(level.gravity) }),
    ...level.coins.map(coin => block('taas_game_coin', point(coin))),
    block('taas_game_say', { TEXT: txt('← → хамсаа   ↑ ыстан') }),
  );

  const step = {
    type: 'taas_var_decl', fields: { NAME: 'хаамыы' },
    inputs: { VAL: { block: {
      type: 'taas_arith', fields: { OP: '*' },
      inputs: { A: num(170), B: { block: { type: 'taas_dt' } } },
    } } },
  };
  const tick = stack(
    step,
    keyMoveIf('Left', { block: block('taas_neg', { X: vget('хаамыы') }) }, num(0)),
    keyMoveIf('Right', vget('хаамыы'), num(0)),
    block('taas_if', {
      COND: { block: { type: 'taas_key_pressed', fields: { KEY: 'Up' } } },
      THEN: { block: block('taas_game_jump', { SPEED: num(640) }) },
    }),
    block('taas_if', {
      COND: { block: {
        type: 'taas_compare', fields: { OP: '==' },
        inputs: { A: { block: { type: 'taas_game_score' } }, B: num(level.coins.length) },
      } },
      THEN: { block: block('taas_game_say', { TEXT: txt('Бары монеталар хомулуннулар!') }) },
    }),
  );
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 20, inputs: { BODY: { block: start } } },
    { type: 'taas_on_tick', x: 24, y: 400, inputs: { BODY: { block: tick } } },
  ] } };
}

function worldPreset() {
  const start = stack(
    block('taas_game_world', { ...size({ width: 1280, height: 480 }), ...point({ x: 60, y: 240 }) }),
    block('taas_game_camera', size({ width: 420, height: 300 })),
    ...[185, 425, 720, 1170].map(x => block('taas_game_coin', point({ x, y: 240 }))),
    block('taas_game_say', { TEXT: txt('Түөрт монетаны хомуй! →') }),
  );
  const step = {
    type: 'taas_var_decl', fields: { NAME: 'хаамыы' },
    inputs: { VAL: { block: {
      type: 'taas_arith', fields: { OP: '*' },
      inputs: { A: num(240), B: { block: { type: 'taas_dt' } } },
    } } },
  };
  const backward = () => ({ block: block('taas_neg', { X: vget('хаамыы') }) });
  const tick = stack(
    step,
    keyMoveIf('Left', backward(), num(0)),
    keyMoveIf('Right', vget('хаамыы'), num(0)),
    keyMoveIf('Up', num(0), backward()),
    keyMoveIf('Down', num(0), vget('хаамыы')),
    block('taas_if', {
      COND: { block: {
        type: 'taas_compare', fields: { OP: '==' },
        inputs: { A: { block: { type: 'taas_game_score' } }, B: num(4) },
      } },
      THEN: { block: block('taas_game_say', { TEXT: txt('Бары монеталар хомулуннулар!') }) },
    }),
  );
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 20, inputs: { BODY: { block: start } } },
    { type: 'taas_on_tick', x: 24, y: 448, inputs: { BODY: { block: tick } } },
  ] } };
}

// Two ordinary sprites, no player slot or built-in pickups. The first
// covers pixels per second. The second pauses between discrete steps.
function actorsPreset() {
  const sprite = (id, asset, x, y) => ({
    ...block('taas_game_sprite', point({ x, y })), fields: { INDEX: String(id), ASSET: asset },
  });
  const setup = stack({ type: 'taas_game_blank' },
    sprite(1, 'fox', 62, 108), sprite(2, 'snowfox', 322, 56));
  const move = (DX, DY) => block('taas_game_move', { DX, DY });
  const wrap = (coordinate, threshold, reset) => block('taas_if', {
    COND: { block: { type: 'taas_compare', fields: { OP: '>' },
      inputs: { A: { block: { type: coordinate } }, B: num(threshold) } } },
    THEN: { block: reset },
  });
  const speed = { block: { type: 'taas_arith', fields: { OP: '*' },
    inputs: { A: num(80), B: { block: { type: 'taas_dt' } } } } };
  const horizontal = stack(move(speed, num(0)),
    wrap('taas_game_x', 342, move(num(-280), num(0))));
  const vertical = stack(move(num(0), num(16)), block('taas_sprite_wait', { SECONDS: num(0.25) }),
    wrap('taas_game_y', 220, move(num(0), num(-176))));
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
  const sprite = (id, asset, x) => ({
    ...block('taas_game_sprite', point({ x, y: 150 })), fields: { INDEX: id, ASSET: asset },
  });
  const name = (OWNER, LABEL) => ({ type: 'taas_game_name', fields: { OWNER, LABEL } });
  const costume = ASSET => ({ type: 'taas_game_costume', fields: { OWNER: '1', ASSET } });
  const setup = stack({ type: 'taas_game_blank' },
    sprite('1', 'fox', 120), name('1', 'Саһыл'),
    sprite('2', 'default', 248), name('2', 'Харыйа'),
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
  const sprite = (id, asset, x) => ({
    ...block('taas_game_sprite', point({ x, y: 60 })), fields: { INDEX: id, ASSET: asset },
  });
  const name = (OWNER, LABEL) => ({ type: 'taas_game_name', fields: { OWNER, LABEL } });
  const physics = (OWNER, g) => ({
    ...block('taas_game_physics', { G: num(g) }), fields: { OWNER },
  });
  const setup = stack({ type: 'taas_game_blank' },
    sprite('1', 'fox', 116), name('1', 'Саһыл'),
    sprite('2', 'snowfox', 300), name('2', 'Маҥан саһыл'),
    block('taas_game_platform', { ...point({ x: 48, y: 225 }), ...size({ width: 136, height: 16 }) }),
    physics('1', 900), physics('2', 0));
  const jump = block('taas_if', {
    COND: { block: { type: 'taas_game_grounded' } },
    THEN: { block: block('taas_game_jump', { SPEED: num(410) }) },
  });
  return { blocks: { languageVersion: 0, blocks: [
    { type: 'taas_on_start', x: 24, y: 24, inputs: { BODY: { block: setup } } },
    { type: 'taas_sprite_click', fields: { OWNER: '1' }, x: 630, y: 24, inputs: { BODY: { block: jump } } },
  ] } };
}

export const PRESETS = {
  bodies: bodiesPreset(),
  meet: meetPreset(),
  actors: actorsPreset(),
  story: alaasPreset(),
  world: worldPreset(),
  jump: jumpPreset(),
  coins: {
    blocks: {
      languageVersion: 0,
      blocks: [
        {
          type: 'taas_on_start',
          x: 24,
          y: 20,
          inputs: {
            BODY: {
              block: {
                type: 'taas_var_decl',
                fields: { NAME: 'түргэн' },
                inputs: { VAL: num(170) },
                next: {
                  block: {
                    type: 'taas_game_say',
                    inputs: { TEXT: txt('Биэс монетаны стрелканан хомуй!') },
                  },
                },
              },
            },
          },
        },
        {
          type: 'taas_on_tick',
          x: 24,
          y: 224,
          inputs: {
            BODY: {
              block: {
                type: 'taas_var_decl',
                fields: { NAME: 'хаамыы' },
                inputs: {
                  VAL: {
                    block: {
                      type: 'taas_arith',
                      fields: { OP: '*' },
                      inputs: {
                        A: vget('түргэн'),
                        B: { block: { type: 'taas_dt' } },
                      },
                    },
                  },
                },
                next: {
                  block: keyMoveIf(
                    'Left',
                    { block: { type: 'taas_neg', inputs: { X: vget('хаамыы') } } },
                    num(0),
                    keyMoveIf(
                      'Right',
                      vget('хаамыы'),
                      num(0),
                      keyMoveIf(
                        'Up',
                        num(0),
                        { block: { type: 'taas_neg', inputs: { X: vget('хаамыы') } } },
                        keyMoveIf(
                          'Down',
                          num(0),
                          vget('хаамыы'),
                          {
                            type: 'taas_var_decl',
                            fields: { NAME: 'ахсаан' },
                            inputs: { VAL: { block: { type: 'taas_game_score' } } },
                            next: {
                              block: {
                                type: 'taas_if_else',
                                inputs: {
                                  COND: {
                                    block: {
                                      type: 'taas_sov_compare',
                                      fields: { OP: 'lt' },
                                      inputs: { A: vget('ахсаан'), B: num(5) },
                                    },
                                  },
                                  THEN: {
                                    block: {
                                      type: 'taas_game_say',
                                      inputs: {
                                        TEXT: {
                                          block: {
                                            type: 'taas_join',
                                            inputs: {
                                              A: {
                                                block: {
                                                  type: 'taas_join',
                                                  inputs: {
                                                    A: txt('Монета: '),
                                                    B: vget('ахсаан'),
                                                  },
                                                },
                                              },
                                              B: txt(' / 5'),
                                            },
                                          },
                                        },
                                      },
                                    },
                                  },
                                  ELSE: {
                                    block: {
                                      type: 'taas_game_say',
                                      inputs: { TEXT: txt('Бары монеталар хомулуннулар!') },
                                    },
                                  },
                                },
                              },
                            },
                          }
                        )
                      )
                    )
                  ),
                },
              },
            },
          },
        },
      ],
    },
  },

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
