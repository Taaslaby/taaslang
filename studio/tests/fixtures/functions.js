const into = block => ({ block });
const num = NUM => ({ type: 'taas_number', fields: { NUM } });
const variable = NAME => ({ type: 'taas_var_get', fields: { NAME } });
const math = (OP, A, B) => ({ type: 'taas_arith', fields: { OP }, inputs: { A: into(A), B: into(B) } });
const result = VAL => ({ type: 'taas_return', inputs: { VAL: into(VAL) } });
const print = VAL => ({ type: 'taas_print', inputs: { VAL: into(VAL) } });
const fn = (id, NAME, PARAMS, BODY) => ({
  type: 'taas_func_def', id, x: 24, y: { fn2: 24, fn0: 160, fn1: 272, fn3: 384 }[id], fields: { NAME, PARAMS },
  inputs: { BODY: into(BODY) },
});
const call = (id, NAME, args, suffix = '') => ({
  type: 'taas_func_call' + suffix, id, fields: { NAME, ...(args.length !== 1 && { ARITY: String(args.length) }) },
  ...(args.length && { inputs: Object.fromEntries(args.map((val, i) => [i ? 'ARG' + (i + 1) : 'ARG', into(num(val))])) }),
});
const stack = arr => arr.reduceRight((next, b) => ({ ...b, ...(next && { next: into(next) }) }), undefined);
const state = blocks => ({ blocks: { languageVersion: 0, blocks } });

export const demoState = () => state([
  fn('fn2', 'f', 'a,b', result(math('-', math('*', variable('a'), num(100)), variable('b')))),
  fn('fn0', 'z', '', result(num(42))),
  fn('fn1', 'legacy', 'p', result(variable('p'))),
  fn('fn3', 'announce', 'a,b,c', print(math('+', math('*', variable('a'), variable('b')), variable('c')))),
  { type: 'taas_on_start', id: 'start', x: 456, y: 24, inputs: { BODY: into(stack([
    print(call('f1', 'f', [7, 2])),
    print(call('f2', 'f', [2, 7])),
    print(call('z', 'z', [])),
    print(call('legacy', 'legacy', [13])),
    call('s3', 'announce', [3, 5, 2], '_stmt'),
  ])) } },
]);
