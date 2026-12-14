use crate::value::Value;

#[derive(Debug, Clone)]
pub enum OpCode {
    Const(usize),
    Nil,
    True,
    False,
    Pop,
    Dup(usize),

    GetLocal(usize),
    SetLocal(usize),
    GetUpvalue(usize),
    SetUpvalue(usize),
    CloseUpvalue,
    GetGlobal(String),
    DefineGlobal(String, bool, Option<CpuType>),
    AssertType(CpuType, String),
    ToFloat32,
    ToFloat64,
    MakeMatrix2,
    MakeVector32 {
        width: u8,
        args: u8,
    },
    SetGlobal(String),

    Add,
    Sub,
    Mul,
    MatMul,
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
    MakeRange(bool),

    Jump(usize),
    JumpIfFalse(usize),

    MakeArray(usize),
    MakeDict(usize),
    GetIndex,
    SetIndex,
    DefineClass(String, usize),
    GetProp(String),
    SetProp(String),
    JumpIfPropTargetNotVector(usize),
    WithVectorComponent(String),

    Call(usize),
    /// Создать замыкание из константы-функции; (локальный_слот?, индекс) на каждое захваченное слово
    Closure(usize, Vec<(bool, usize)>),
    MakeThunk(usize),
    Force,
    Spawn(usize),
    Return,
    /// Записать значение на вершине стека для показа в редакторе (стек не меняется)
    Trace,
    /// Подключить модуль/библиотеку по имени или пути; кладёт Value::Module на стек
    Import(String),
    IterStart(bool),
    IterNext(usize, bool),
}

#[derive(Debug, Clone, Default)]
pub struct Chunk {
    pub code: Vec<OpCode>,
    pub constants: Vec<Value>,
    /// Строка исходника для каждой инструкции (0 — неизвестна)
    pub lines: Vec<usize>,
    /// Unicode scalar column for each instruction (0 means unknown).
    pub columns: Vec<usize>,
}

impl Chunk {
    pub fn emit(&mut self, op: OpCode, line: usize) -> usize {
        let idx = self.code.len();
        self.code.push(op);
        self.lines.push(line);
        self.columns.push(0);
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

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CpuType {
    Int,
    Float,
    Float32,
    Vector32(u8),
    Matrix2,
    Bool,
}

impl CpuType {
    pub fn from_annotation(ty: taas_frontend::types::Type) -> Option<Self> {
        use taas_frontend::types::{
            ScalarType as S,
            Type::{Scalar, Vector},
        };
        match ty {
            Scalar(S::I64) => Some(Self::Int),
            Scalar(S::F32) => Some(Self::Float32),
            Scalar(S::F64) => Some(Self::Float),
            Scalar(S::Bool) => Some(Self::Bool),
            taas_frontend::types::Type::Matrix2 => Some(Self::Matrix2),
            Vector(width @ 2..=4, S::F32) => Some(Self::Vector32(width)),
            _ => None,
        }
    }
}

impl std::fmt::Display for CpuType {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let name = match self {
            Self::Int => "БЧ64",
            Self::Float32 => "УЧ32",
            Self::Float => "УЧ64",
            Self::Bool => "Логика",
            Self::Matrix2 => "матрица2<УЧ32>",
            Self::Vector32(width) => return write!(f, "хайы{width}<УЧ32>"),
        };
        f.write_str(name)
    }
}

impl OpCode {
    pub fn type_constructor(ty: taas_frontend::types::Type, args: usize) -> Result<Self, String> {
        match CpuType::from_annotation(ty) {
            Some(CpuType::Matrix2) if args == 2 => Ok(Self::MakeMatrix2),
            Some(CpuType::Matrix2) => Err(format!("{ty} принимает два столбца хайы2<УЧ32>")),
            Some(CpuType::Float32) if args == 1 => Ok(Self::ToFloat32),
            Some(CpuType::Float) if args == 1 => Ok(Self::ToFloat64),
            Some(CpuType::Float32 | CpuType::Float) => Err(format!("{ty} принимает один аргумент")),
            Some(CpuType::Vector32(width)) if args <= usize::from(width) => {
                Ok(Self::MakeVector32 {
                    width,
                    args: args as u8,
                })
            }
            Some(CpuType::Vector32(width)) => {
                Err(format!("{ty} принимает не более {width} аргументов"))
            }
            _ => Err(format!("Преобразование {ty} недоступно в CPU-режиме")),
        }
    }
}
