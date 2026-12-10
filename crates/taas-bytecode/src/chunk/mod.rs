use crate::value::Value;

#[derive(Debug, Clone)]
pub enum OpCode {
    Const(usize),
    Nil,
    True,
    False,
    Pop,

    GetLocal(usize),
    SetLocal(usize),
    GetUpvalue(usize),
    SetUpvalue(usize),
    CloseUpvalue,
    GetGlobal(String),
    DefineGlobal(String),
    SetGlobal(String),

    Add,
    Sub,
    Mul,
    Div,
    Mod,
    Neg,
    Not,
    Eq,
    Neq,
    Lt,
    LtEq,
    Gt,
    GtEq,
    And,
    Or,
    In,
    MakeRange,

    Jump(usize),
    JumpIfFalse(usize),

    MakeArray(usize),
    GetIndex,
    SetIndex,
    DefineClass(String, usize),
    GetProp(String),
    SetProp(String),

    Call(usize),
    /// Создать замыкание из константы-функции; (локальный_слот?, индекс) на каждое захваченное слово
    Closure(usize, Vec<(bool, usize)>),
    MakeThunk(usize),
    Force,
    Spawn(usize),
    Return,
    /// Записать значение на вершине стека для показа в редакторе (стек не меняется)
    Trace,
}

#[derive(Debug, Clone, Default)]
pub struct Chunk {
    pub code: Vec<OpCode>,
    pub constants: Vec<Value>,
    /// Строка исходника для каждой инструкции (0 — неизвестна)
    pub lines: Vec<usize>,
}

impl Chunk {
    pub fn emit(&mut self, op: OpCode, line: usize) -> usize {
        let idx = self.code.len();
        self.code.push(op);
        self.lines.push(line);
        idx
    }

    pub fn add_const(&mut self, val: Value) -> usize {
        let idx = self.constants.len();
        self.constants.push(val);
        idx
    }

    pub fn disassemble(&self, title: &str) -> String {
        let mut out = format!("=== {} ===\n", title);
        for (i, op) in self.code.iter().enumerate() {
            let line = self.lines.get(i).copied().unwrap_or(0);
            match op {
                OpCode::Const(idx) => {
                    out.push_str(&format!(
                        "{:04} {:>4} CONST {} ({})\n",
                        i, line, idx, self.constants[*idx]
                    ));
                }
                _ => out.push_str(&format!("{:04} {:>4} {:?}\n", i, line, op)),
            }
        }
        out
    }
}
