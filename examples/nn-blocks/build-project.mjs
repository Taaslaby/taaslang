import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';

const studio = new URL('../../studio/', import.meta.url);
const require = createRequire(new URL('package.json', studio));
const Blockly = require('blockly');

globalThis.window = { Blockly };
const { registerTaasBlocks, syncSakhaMorphology, TOOLBOX } = await import(new URL('src/blockly/blocks.js', studio));
const { createTaasGenerator, generateTaasProgram } = await import(new URL('src/blockly/generator.js', studio));
const { saveBundle, readBundle } = await import(new URL('src/blockly/bundle.js', studio));
registerTaasBlocks();

// These builders describe only blocks present in the ordinary Studio toolbox.
const allowed = new Set(TOOLBOX.contents.flatMap(category => category.contents.map(c => c.type)));
let serial = 0;
const block = (k, fields, sockets = {}) => {
  const type = 'taas_' + k;
  assert.ok(allowed.has(type), type);
  return {
    type, id: 'xor-' + (++serial), ...(fields ? { fields } : {}),
    ...Object.keys(sockets).length ? { inputs: Object.fromEntries(
      Object.entries(sockets).map(([field, value]) => [field, { block: value }]),
    ) } : {},
  };
};
const no = NUM => block('number', { NUM });
const tx = TEXT => block('text', { TEXT });
const get = NAME => block('var_get', { NAME });
const ar = (OP, A, B) => block('arith', { OP }, { A, B });
const eq = (OP, A, B) => block('compare', { OP }, { A, B });
const add = (a,b) => ar('+',a,b);
const sub = (a,b) => ar('-',a,b);
const mul = (a,b) => ar('*',a,b);
const div = (a,b) => ar('/',a,b);
const mod = (a,b) => ar('%',a,b);
const log = (OP, A, B) => block('logic', { OP }, { A, B });
const concat = (A, B) => block('join', null, { A,B });
const fmt = (...parts) => parts.map(p => typeof p === 'string' ? tx(p) : p).reduce(concat);
const def = (NAME, VAL) => block('var_decl', { NAME }, { VAL });
const constant = (NAME, VAL) => block('const_decl', { NAME }, { VAL });
const set = (NAME, VAL, OP='=') => block('var_set', { NAME, OP }, { VAL });
const val = (NAME, ARG) => block('func_call', { NAME }, ARG ? { ARG } : {});
const call = (NAME, ARG) => block('func_call_stmt', { NAME }, ARG ? { ARG } : {});
const say = VAL => block('print', null, { VAL });
const ret = VAL => block('return', null, { VAL });
const stack = (...items) => items.reduceRight((next, b) => ({...b, ...(next ? { next: { block: next } } : {})}), undefined);
const iff = (COND, ...then) => block('if', null, { COND, THEN: stack(...then) });
const loop = (VAR, FROM, TO, ...items) => block('for_range', { VAR }, { FROM, TO, BODY: stack(...items) });
const fn = (NAME, PARAMS, ...items) => block('func_def', { NAME, PARAMS }, { BODY: stack(...items) });
const place = (x,y,b) => ({ ...b,x,y });

const W = ['w11','w12','b1','w21','w22','b2','v1','v2','bias'];
const fields = ['x1','x2','цель','z1','z2','h1','h2'];
const pipeline = [];
pipeline.push(place(36,32,block('on_start',null,{ BODY: stack(
  def('seed',no(7)),
  constant('скорость',no(.2)),
  constant('эпохи',no(70)),
  ...W.map(w => def(w,val('саҕалааһын'))),
  ...fields.map(w => def(w,no(0))),
  say(tx('До обучения')),
  call('түмүк'),
  loop('epoch',no(1),get('эпохи'),
    loop('i',no(0),no(3),call('холобур',get('i')),call('үөрэт'))),
  say(tx('После обучения')),
  call('түмүк'),
)})));
pipeline.push(place(560,32,fn('саҕалааһын','',
  set('seed',add(mul(get('seed'),no(1664525)),no(1013904223))),
  set('seed',mod(get('seed'),no(4294967296))),
  ret(sub(div(get('seed'),no(2147483648)),no(1))),
)));
pipeline.push(place(560,272,fn('активация','x',
  iff(eq('<',get('x'),no(0)),ret(mul(no(.1),get('x')))),ret(get('x')),
)));
pipeline.push(place(560,502,fn('дьайыыта','x',
  iff(eq('<',get('x'),no(0)),ret(no(.1))),ret(no(1)),
)));
pipeline.push(place(560,722,fn('холобур','i',
  set('x1',no(0)),
  iff(eq('>=',get('i'),no(2)),set('x1',no(1))),
  set('x2',mod(get('i'),no(2))),
  set('цель',no(0)),
  iff(log('эбэтэр',eq('==',get('i'),no(1)),eq('==',get('i'),no(2))),set('цель',no(1))),
)));
pipeline.push(place(1080,32,fn('инники','',
  set('z1',add(add(mul(get('w11'),get('x1')),mul(get('w12'),get('x2'))),get('b1'))),
  set('z2',add(add(mul(get('w21'),get('x1')),mul(get('w22'),get('x2'))),get('b2'))),
  set('h1',val('активация',get('z1'))),
  set('h2',val('активация',get('z2'))),
  ret(add(add(mul(get('v1'),get('h1')),mul(get('v2'),get('h2'))),get('bias'))),
)));
pipeline.push(place(1080,356,fn('үөрэт','',
  def('счёт',val('инники')),
  def('d',mul(sub(get('счёт'),get('цель')),get('скорость'))),
  def('d1',mul(mul(get('d'),get('v1')),val('дьайыыта',get('z1')))),
  def('d2',mul(mul(get('d'),get('v2')),val('дьайыыта',get('z2')))),
  set('w11',mul(get('d1'),get('x1')),'-='),
  set('w12',mul(get('d1'),get('x2')),'-='),
  set('b1',get('d1'),'-='),
  set('w21',mul(get('d2'),get('x1')),'-='),
  set('w22',mul(get('d2'),get('x2')),'-='),
  set('b2',get('d2'),'-='),
  set('v1',mul(get('d'),get('h1')),'-='),
  set('v2',mul(get('d'),get('h2')),'-='),
  set('bias',get('d'),'-='),
)));
pipeline.push(place(1700,32,fn('түмүк','',
  def('потеря',no(0)),
  loop('i',no(0),no(3),
    call('холобур',get('i')),
    def('счёт',val('инники')),
    def('ошибка',sub(get('счёт'),get('цель'))),
    set('потеря',mul(get('ошибка'),get('ошибка')),'+='),
    def('класс',no(0)),
    iff(eq('>=',get('счёт'),no(.5)),set('класс',no(1))),
    say(fmt('XOR ',get('x1'),' ',get('x2'),' -> ',get('класс'),
      ' | score=',get('счёт'),' | target=',get('цель'))),
  ),
  say(fmt('MSE ',div(get('потеря'),no(4)))),
)));
assert.ok(serial <= 512);

function compile(workspace) {
  const blocks = workspace.getAllBlocks(false);
  syncSakhaMorphology(workspace, blocks);
  return generateTaasProgram(workspace, createTaasGenerator(), blocks);
}

const ws = new Blockly.Workspace();
try {
  Blockly.serialization.workspaces.load({ blocks: { languageVersion: 0, blocks: pipeline } }, ws);
  assert.equal(ws.getAllBlocks(false).length, serial);
  const compiled = compile(ws);
  assert.equal(compiled.usesGame, false);
  assert.doesNotMatch(compiled.code, /киллэр/);
  const bundle = saveBundle(Blockly, ws);
  const roundTrip = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load(readBundle(Blockly,bundle), roundTrip);
    assert.deepEqual(compile(roundTrip), compiled);
  } finally { roundTrip.dispose(); }
  await writeFile(new URL('xor-nn.taasbundle', import.meta.url), bundle, 'utf8');
  await writeFile(new URL('xor-nn.taas', import.meta.url), compiled.code, 'utf8');
  console.log(serial + ' Toolbox blocks; validated bundle, exact round-trip, no imports.');
} finally { ws.dispose(); }
