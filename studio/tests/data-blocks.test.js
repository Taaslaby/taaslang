import test from 'node:test';
import assert from 'node:assert/strict';
import * as Blockly from 'blockly';

globalThis.window = { Blockly };
const { registerTaasBlocks, TOOLBOX } = await import('../src/blockly/blocks.js');
const { createTaasGenerator, generateTaasProgram } = await import('../src/blockly/generator.js');
registerTaasBlocks();

function block(ws, type, fields = {}, inputs = {}) {
  const b = ws.newBlock(type);
  for (const [k, v] of Object.entries(fields)) b.setFieldValue(v, k);
  for (const [k, child] of Object.entries(inputs)) {
    b.getInput(k).connection.connect(child.outputConnection);
  }
  return b;
}
const num = (ws, n) => block(ws, 'taas_number', { NUM: n });
const txt = (ws, t) => block(ws, 'taas_text', { TEXT: t });
const vget = (ws, n) => block(ws, 'taas_var_get', { NAME: n });

test('Тиһиктэр: литерал, эп, нүөмэр, уларытыы, уһуна, иһигэр, хас биирдии', t => {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  const g = createTaasGenerator();
  assert.equal(g.blockToCode(block(ws, 'taas_list_empty'))[0], '[]');
  assert.equal(g.blockToCode(block(ws, 'taas_list_new', {}, { ITEM0: num(ws, 1), ITEM2: txt(ws, 'а') }))[0], '[1, "а"]');
  assert.equal(g.blockToCode(block(ws, 'taas_list_add', {}, { LIST: vget(ws, 'тиһик'), VAL: num(ws, 4) })), 'эп(тиһик, 4)\n');
  assert.equal(g.blockToCode(block(ws, 'taas_list_get', {}, { LIST: vget(ws, 'тиһик'), INDEX: num(ws, 0) }))[0], 'тиһик[0]');
  const nested = block(ws, 'taas_list_get', {}, {
    LIST: block(ws, 'taas_list_new', {}, { ITEM0: num(ws, 5) }), INDEX: num(ws, 0) });
  assert.equal(g.blockToCode(nested)[0], '[5][0]');
  assert.equal(g.blockToCode(block(ws, 'taas_list_set', { NAME: 'тиһик' }, { INDEX: num(ws, 1), VAL: num(ws, 9) })),
    'тиһик[1] = 9\n');
  assert.equal(g.blockToCode(block(ws, 'taas_length', {}, { VAL: txt(ws, 'саха') }))[0], 'уһуна("саха")');
  assert.equal(g.blockToCode(block(ws, 'taas_contains', {}, { ITEM: num(ws, 2), LIST: vget(ws, 'тиһик') }))[0],
    '2 иһигэр тиһик');
  const each = block(ws, 'taas_for_each', { VAR: 'кыыл' }, { LIST: vget(ws, 'кыыллар') });
  each.getInput('BODY').connection.connect(block(ws, 'taas_print', {}, { VAL: vget(ws, 'кыыл') }).previousConnection);
  assert.equal(g.blockToCode(each), 'хас биирдии кыыл иһигэр кыыллар {\n    суруй(кыыл)\n}\n');
});

test('Математика уонна тиэкис: встроенные функции и модуль строка подключается один раз', t => {
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  const g = createTaasGenerator();
  assert.equal(g.blockToCode(block(ws, 'taas_math', { OP: 'силис' }, { X: num(ws, 16) }))[0], 'силис(16)');
  assert.equal(g.blockToCode(block(ws, 'taas_minmax', { OP: 'макс' }, { A: num(ws, 2), B: num(ws, 5) }))[0], 'макс(2, 5)');
  assert.equal(g.blockToCode(block(ws, 'taas_to_number', {}, { VAL: txt(ws, '42') }))[0], 'чыыһыла("42")');
  assert.equal(g.blockToCode(block(ws, 'taas_to_text', {}, { VAL: num(ws, 7) }))[0], 'т"{7}"');

  const start = block(ws, 'taas_on_start');
  const decl = block(ws, 'taas_var_decl', { NAME: 'тыллар' }, {
    VAL: block(ws, 'taas_text_split', {}, { TEXT: txt(ws, 'а,б'), SEP: txt(ws, ',') }) });
  const print = block(ws, 'taas_print', {}, {
    VAL: block(ws, 'taas_text_replace', {}, { TEXT: txt(ws, 'аа'), FROM: txt(ws, 'а'), TO: txt(ws, 'б') }) });
  start.getInput('BODY').connection.connect(decl.previousConnection);
  decl.nextConnection.connect(print.previousConnection);
  const { code } = generateTaasProgram(ws, g);
  assert.equal(code, 'киллэр "строка" с курдук\n\nбаар тыллар = с.разбить("а,б", ",")\nсуруй(с.заменить("аа", "а", "б"))\n'
);
});

test('Палитра: новые блоки лежат в своих категориях', () => {
  const where = Object.fromEntries(TOOLBOX.contents.flatMap(c => c.contents.filter(i => i.type).map(i => [i.type, c.name])));
  for (const type of ['taas_list_empty', 'taas_list_new', 'taas_list_add', 'taas_list_get', 'taas_list_set', 'taas_length', 'taas_contains']) {
    assert.equal(where[type], 'Баардар', type);
  }
  assert.equal(where.taas_for_each, 'Салайыы');
  for (const type of ['taas_math', 'taas_minmax', 'taas_to_number', 'taas_to_text', 'taas_text_split', 'taas_text_replace', 'taas_text_find']) {
    assert.equal(where[type], 'Ахсаан', type);
  }
  for (const type of ['taas_list_remove', 'taas_list_clear', 'taas_list_insert', 'taas_list_index']) {
    assert.equal(where[type], 'Баардар', type);
  }
  for (const type of ['taas_repeat_times', 'taas_repeat_until']) {
    assert.equal(where[type], 'Салайыы', type);
  }
});

test('Расширенные списки (сот, ыраастаа, ук, бул_нүөмэр) и циклы повторения: код и бандл v1', async t => {
  const { saveBundle, readBundle } = await import('../src/blockly/bundle.js');
  const ws = new Blockly.Workspace();
  t.after(() => ws.dispose());
  Blockly.serialization.workspaces.load({
    blocks: {
      languageVersion: 0,
      blocks: [{
        type: 'taas_var_decl', id: 'l1', x: 20, y: 20, fields: { NAME: 'тиһик' },
        inputs: { VAL: { block: { type: 'taas_list_empty', id: 'e1' } } },
        next: {
          block: {
            type: 'taas_list_insert', id: 'ins1',
            inputs: {
              LIST: { block: { type: 'taas_var_get', id: 'vg1', fields: { NAME: 'тиһик' } } },
              INDEX: { shadow: { type: 'taas_number', id: 'n1', fields: { NUM: 0 } } },
              VAL: { shadow: { type: 'taas_text', id: 't1', fields: { TEXT: 'бастакы' } } },
            },
            next: {
              block: {
                type: 'taas_print', id: 'p1',
                inputs: {
                  VAL: {
                    block: {
                      type: 'taas_list_index', id: 'idx1',
                      inputs: {
                        LIST: { block: { type: 'taas_var_get', id: 'vg2', fields: { NAME: 'тиһик' } } },
                        ITEM: { shadow: { type: 'taas_text', id: 't2', fields: { TEXT: 'бастакы' } } },
                      },
                    },
                  },
                },
                next: {
                  block: {
                    type: 'taas_list_remove', id: 'rm1',
                    inputs: {
                      LIST: { block: { type: 'taas_var_get', id: 'vg3', fields: { NAME: 'тиһик' } } },
                      INDEX: { shadow: { type: 'taas_number', id: 'n2', fields: { NUM: 0 } } },
                    },
                    next: {
                      block: {
                        type: 'taas_list_clear', id: 'cl1',
                        inputs: {
                          LIST: { block: { type: 'taas_var_get', id: 'vg4', fields: { NAME: 'тиһик' } } },
                        },
                        next: {
                          block: {
                            type: 'taas_repeat_times', id: 'rt1',
                            inputs: {
                              TIMES: { shadow: { type: 'taas_number', id: 'n3', fields: { NUM: 3 } } },
                              BODY: {
                                block: {
                                  type: 'taas_print', id: 'p2',
                                  inputs: { VAL: { shadow: { type: 'taas_text', id: 't3', fields: { TEXT: 'ок' } } } },
                                },
                              },
                            },
                            next: {
                              block: {
                                type: 'taas_repeat_until', id: 'ru1',
                                inputs: {
                                  COND: { block: { type: 'taas_bool', id: 'b1', fields: { VAL: 'кырдьык' } } },
                                  BODY: { block: { type: 'taas_break', id: 'br1' } },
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
        },
      }],
    },
  }, ws);
  const { code } = generateTaasProgram(ws, createTaasGenerator());
  assert.match(code, /ук\(тиһик, 0, "бастакы"\)/u);
  assert.match(code, /суруй\(бул_нүөмэр\(тиһик, "бастакы"\)\)/u);
  assert.match(code, /сот\(тиһик, 0\)/u);
  assert.match(code, /ыраастаа\(тиһик\)/u);
  assert.match(code, /хас _хат1 иһигэр 1\.\.=\(3\)/u);
  assert.match(code, /\(кырдьык\) буолбатах тухары/u);
  const saved = saveBundle(Blockly, ws);
  const ws2 = new Blockly.Workspace();
  t.after(() => ws2.dispose());
  Blockly.serialization.workspaces.load(readBundle(Blockly, saved), ws2);
  assert.equal(generateTaasProgram(ws2, createTaasGenerator()).code, code);
});
