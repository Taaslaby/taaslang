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
}

#[derive(Debug, Clone, Default)]
pub struct Chunk {
    pub code: Vec<OpCode>,
    pub constants: Vec<Value>,
}

impl Chunk {
    pub fn emit(&mut self, op: OpCode) -> usize {
        let idx = self.code.len();
        self.code.push(op);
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
            match op {
                OpCode::Const(idx) => {
                    out.push_str(&format!("{:04} CONST {} ({})\n", i, idx, self.constants[*idx]));
                }
                _ => out.push_str(&format!("{:04} {:?}\n", i, op)),
            }
        }
        out
    }
}
