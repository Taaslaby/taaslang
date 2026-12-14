// The first input and default field state intentionally match old projects.
export const CALL_TYPES = ['taas_func_call', 'taas_func_call_stmt'];
const MAX_ARITY = 12;
const first = '1';
const slot = i => i ? 'ARG' + (i + 1) : 'ARG';

export function callSlots(block) {
  return Array.from({ length: Number(block.getFieldValue('ARITY') ?? first) }, (_, i) => slot(i));
}

export function registerFunctionCalls(B, colour) {
  class ArgumentCount extends B.FieldDropdown {
    constructor() {
      super([first, '0', ...Array.from({ length: MAX_ARITY - 1 }, (_, i) => String(i + 2))]
        .map(n => [n + ' · арг.', n]));
    }

    isSerializable() {
      return super.isSerializable() && this.getValue() !== first;
    }

    doClassValidation_(next) {
      const value = super.doClassValidation_(next);
      const block = this.getSourceBlock();
      if (value == null || !block) return value;
      // Refuse to drop a socket containing a real block. A toolbox shadow
      // is only a disposable default; the child's own block is never lost.
      return callSlots(block).slice(Number(value)).some(name => {
        const attached = block.getInputTargetBlock(name);
        return attached && !attached.isShadow();
      }) ? null : value;
    }

    doValueUpdate_(next) {
      super.doValueUpdate_(next);
      const block = this.getSourceBlock();
      if (!block?.getInput('CALL_END')) return;
      resize(block, Number(next));
    }
  }

  function resize(block, count) {
    for (let i = 0; i < MAX_ARITY; i++) {
      const name = slot(i);
      if (i < count && !block.getInput(name)) {
        const input = block.appendValueInput(name);
        if (i) input.appendField(',');
        block.moveInputBefore(name, 'CALL_END');
      } else if (i >= count) block.removeInput(name, true);
    }
  }

  for (const type of CALL_TYPES) {
    B.Blocks[type] = {
      init() {
        const statement = type === CALL_TYPES[1];
        this.appendDummyInput('CALL_HEAD')
          .appendField(new B.FieldTextInput('эҕэрдэ'), 'NAME')
          .appendField('(');
        this.appendDummyInput('CALL_END')
          .appendField(statement ? ') оҥор' : ')')
          .appendField(new ArgumentCount(), 'ARITY');
        resize(this, 1);
        this.setInputsInline(true);
        this.setColour(colour);
        if (statement) {
          this.setPreviousStatement(true);
          this.setNextStatement(true);
        } else this.setOutput(true);
        this.setTooltip('Аргумент ахсаанын тал / Выбери число аргументов. Перед удалением входа отсоедини блок.');
      },
    };
  }
}
