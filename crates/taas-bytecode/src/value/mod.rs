use std::cmp::Ordering;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fmt;
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{Arc, Mutex};

use crate::chunk::Chunk;

#[derive(Debug, Clone)]
pub struct FunctionObj {
    pub name: String,
    pub arity: usize,
    pub chunk: Chunk,
    pub source: Option<Arc<taas_frontend::diagnostic::SourceFile>>,
}

/// Immutable, validated dense 2D numeric value.
#[derive(Debug)]
pub struct MatrixData {
    rows: usize,
    cols: usize,
    data: Vec<f64>,
}
impl MatrixData {
    pub fn new(rows: usize, cols: usize, data: Vec<f64>) -> Result<Self, String> {
        if rows == 0
            || cols == 0
            || rows.checked_mul(cols) != Some(data.len())
            || data.len() > 1_000_000
        {
            return Err("неверная форма матрицы (максимум 1 000 000 элементов)".into());
        }
        if data.iter().any(|n| !n.is_finite()) {
            return Err("матрица должна содержать конечные числа".into());
        }
        Ok(Self { rows, cols, data })
    }
    pub fn rows(&self) -> usize {
        self.rows
    }
    pub fn cols(&self) -> usize {
        self.cols
    }
    pub fn data(&self) -> &[f64] {
        &self.data
    }
}

/// Загруженный модуль или библиотека (`киллэр "..."`).
#[derive(Debug)]
pub struct ModuleObj {
    pub name: String,
    pub exports: Mutex<HashMap<String, Value>>,
}

/// Захваченная переменная: пока её слот жив — ссылка на стек, потом — своё значение.
#[derive(Debug)]
pub enum UpvalueObj {
    Open(usize),
    Closed(Value),
}

pub type UpvalueRef = Arc<Mutex<UpvalueObj>>;

#[derive(Debug, Default)]
pub struct ModuleBindings {
    pub values: HashMap<String, Value>,
    pub immutable: HashSet<String>,
    pub types: HashMap<String, crate::chunk::CpuType>,
}

pub type ModuleEnv = Arc<Mutex<ModuleBindings>>;

/// Функция вместе с захваченными словами внешних функций.
#[derive(Debug)]
pub struct ClosureObj {
    pub func: Arc<FunctionObj>,
    pub upvalues: Vec<UpvalueRef>,
    /// Собственные глобалы модуля, если функция определена внутри `.taas`-модуля
    pub module_env: Option<ModuleEnv>,
}

#[derive(Debug, Clone)]
pub struct ClassObj {
    pub name: String,
    pub methods: HashMap<String, Arc<ClosureObj>>,
}

#[derive(Debug)]
pub struct InstanceObj {
    pub class: Arc<ClassObj>,
    pub fields: Mutex<HashMap<String, Value>>,
}

pub type NativeFn = fn(&[Value]) -> Result<Value, String>;

#[derive(Clone)]
pub struct ChannelObj {
    pub tx: Sender<Value>,
    pub rx: Arc<Mutex<Receiver<Value>>>,
}

/// Internal state for a for-loop. Arrays are shallow snapshots; ranges are lazy.
pub enum IteratorState {
    Enumerated {
        values: Arc<Vec<Value>>,
        index: usize,
        start: i64,
        pairs: bool,
    },
    Dict {
        entries: Vec<(String, Value)>,
        index: usize,
    },
    Array {
        values: Vec<Value>,
        index: usize,
    },
    Range {
        next: Option<i64>,
        end: i64,
        inclusive: bool,
    },
}

impl IteratorState {
    pub fn advance(&mut self) -> Option<(Value, Option<Value>)> {
        match self {
            Self::Enumerated {
                values,
                index,
                start,
                pairs,
            } => {
                let value = values.get(*index)?.clone();
                let number = Value::Int(start.checked_add(i64::try_from(*index).ok()?)?);
                *index += 1;
                Some(if *pairs {
                    (number, Some(value))
                } else {
                    (
                        Value::Array(Arc::new(Mutex::new(vec![number, value]))),
                        None,
                    )
                })
            }
            Self::Dict { entries, index } => {
                let (key, value) = entries.get(*index)?;
                let item = (Value::Str(Arc::new(key.clone())), Some(value.clone()));
                *index += 1;
                Some(item)
            }
            Self::Array { values, index } => {
                let value = values.get(*index)?.clone();
                *index += 1;
                Some((value, None))
            }
            Self::Range {
                next,
                end,
                inclusive,
            } => {
                let value = (*next)?;
                if value > *end || (!*inclusive && value == *end) {
                    *next = None;
                    return None;
                }
                *next = if value == *end {
                    None
                } else {
                    value.checked_add(1)
                };
                Some((Value::Int(value), None))
            }
        }
    }
}

/// A small immutable vector stored inline in the VM value.
#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Vector32 {
    Two([f32; 2]),
    Three([f32; 3]),
    Four([f32; 4]),
}

impl Vector32 {
    pub fn from_components(values: &[f32]) -> Option<Self> {
        match *values {
            [a, b] => Some(Self::Two([a, b])),
            [a, b, c] => Some(Self::Three([a, b, c])),
            [a, b, c, d] => Some(Self::Four([a, b, c, d])),
            _ => None,
        }
    }

    pub fn components(&self) -> &[f32] {
        match self {
            Self::Two(values) => values,
            Self::Three(values) => values,
            Self::Four(values) => values,
        }
    }

    pub fn map(self, mut f: impl FnMut(f32) -> f32) -> Self {
        match self {
            Self::Two(values) => Self::Two(values.map(&mut f)),
            Self::Three(values) => Self::Three(values.map(&mut f)),
            Self::Four(values) => Self::Four(values.map(&mut f)),
        }
    }
}

#[derive(Clone)]
pub enum Value {
    Matrix(Arc<MatrixData>),
    MatrixRow {
        matrix: Arc<MatrixData>,
        row: usize,
    },
    /// Reusable enumeration of a shallow array snapshot; not a mutable array.
    Enumerated {
        values: Arc<Vec<Value>>,
        start: i64,
    },
    Iterator(Arc<Mutex<IteratorState>>),
    Int(i64),
    Float(f64),
    Float32(f32),
    Vector32(Vector32),
    Matrix2([[f32; 2]; 2]),
    Bool(bool),
    Nil,
    Str(Arc<String>),
    Range(i64, i64, bool),
    Array(Arc<Mutex<Vec<Value>>>),
    Dict(Arc<Mutex<BTreeMap<String, Value>>>),
    Channel(ChannelObj),
    Function(Arc<FunctionObj>),
    Closure(Arc<ClosureObj>),
    Class(Arc<ClassObj>),
    Instance(Arc<InstanceObj>),
    BoundMethod {
        receiver: Arc<InstanceObj>,
        method: Arc<ClosureObj>,
    },
    /// Ленивое обещание (-ыа): вычисляется при запросе `дуо`
    Thunk {
        func: Arc<ClosureObj>,
        args: Vec<Value>,
    },
    Native {
        name: &'static str,
        func: NativeFn,
    },
    /// Хостовая функция с доступом к ВМ (для библиотек с колбэками, например `оонньуу`)
    HostFn {
        name: String,
        id: usize,
    },
    /// Модуль / библиотека (`киллэр "..."`)
    Module(Arc<ModuleObj>),
    /// Opaque reference owned by a host library (for example a game object).
    /// The VM forwards `.field` reads and writes to that host.
    Handle(u64),
}

impl Value {
    pub fn sequence_values(&self) -> Option<Vec<Value>> {
        match self {
            Self::Array(values) => Some(values.lock().ok()?.clone()),
            Self::Matrix(matrix) => Some(
                (0..matrix.rows())
                    .map(|row| Self::MatrixRow {
                        matrix: matrix.clone(),
                        row,
                    })
                    .collect(),
            ),
            Self::MatrixRow { matrix, row } => Some(
                matrix
                    .data()
                    .get(
                        row.checked_mul(matrix.cols())?
                            ..row.checked_add(1)?.checked_mul(matrix.cols())?,
                    )?
                    .iter()
                    .copied()
                    .map(Self::Float)
                    .collect(),
            ),
            _ => None,
        }
    }

    pub fn is_truthy(&self) -> bool {
        match self {
            Value::Bool(b) => *b,
            Value::Nil => false,
            Value::Int(0) => false,
            // 0.0 так же ложно, как 0: иначе `арай 0.0` и `арай 0` вели бы себя по-разному
            Value::Float(f) => *f != 0.0,
            Value::Float32(f) => *f != 0.0,
            _ => true,
        }
    }

    pub fn as_f64(&self) -> Option<f64> {
        match self {
            Value::Int(i) => Some(*i as f64),
            Value::Float(f) => Some(*f),
            _ => None,
        }
    }

    pub fn cmp_int_float(i: i64, f: f64) -> Option<Ordering> {
        const TWO_POW_63: f64 = 9_223_372_036_854_775_808.0;
        if f.is_nan() {
            return None;
        }
        if f < -TWO_POW_63 {
            return Some(Ordering::Greater);
        }
        if f >= TWO_POW_63 {
            return Some(Ordering::Less);
        }
        let trunc = f.trunc();
        let fi = trunc as i64;
        Some(match i.cmp(&fi) {
            Ordering::Equal if f > trunc => Ordering::Less,
            Ordering::Equal if f < trunc => Ordering::Greater,
            ord => ord,
        })
    }

    pub fn eq_val(&self, other: &Value) -> bool {
        match (self, other) {
            (Value::Matrix(a), Value::Matrix(b)) => {
                a.rows == b.rows && a.cols == b.cols && a.data == b.data
            }
            (Value::MatrixRow { .. }, Value::MatrixRow { .. }) => self
                .sequence_values()
                .zip(other.sequence_values())
                .is_some_and(|(a, b)| {
                    a.len() == b.len() && a.iter().zip(&b).all(|(x, y)| x.eq_val(y))
                }),
            (Value::Int(a), Value::Int(b)) => a == b,
            (Value::Float(a), Value::Float(b)) => a == b,
            (Value::Float32(a), Value::Float32(b)) => a == b,
            (Value::Vector32(a), Value::Vector32(b)) => a == b,
            (Value::Matrix2(a), Value::Matrix2(b)) => a == b,
            (Value::Int(a), Value::Float(b)) => {
                Self::cmp_int_float(*a, *b) == Some(Ordering::Equal)
            }
            (Value::Float(a), Value::Int(b)) => {
                Self::cmp_int_float(*b, *a) == Some(Ordering::Equal)
            }
            (Value::Bool(a), Value::Bool(b)) => a == b,
            (Value::Nil, Value::Nil) => true,
            (Value::Str(a), Value::Str(b)) => a == b,
            (Value::Range(a1, a2, ai), Value::Range(b1, b2, bi)) => {
                a1 == b1 && a2 == b2 && ai == bi
            }
            // Контейнеры сравниваются по тождеству: `a == a` должно быть истинным
            (Value::Array(a), Value::Array(b)) => Arc::ptr_eq(a, b),
            (
                Value::Enumerated {
                    values: a,
                    start: x,
                },
                Value::Enumerated {
                    values: b,
                    start: y,
                },
            ) => Arc::ptr_eq(a, b) && x == y,
            (Value::Dict(a), Value::Dict(b)) => Arc::ptr_eq(a, b),
            (Value::Handle(a), Value::Handle(b)) => a == b,
            _ => false,
        }
    }
}

impl fmt::Debug for Value {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self)
    }
}

impl fmt::Display for Value {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Value::Matrix(_) | Value::MatrixRow { .. } => {
                write!(f, "[")?;
                if let Some(values) = self.sequence_values() {
                    for (i, value) in values.iter().enumerate() {
                        if i > 0 {
                            write!(f, ", ")?;
                        }
                        write!(f, "{value}")?;
                    }
                }
                write!(f, "]")
            }
            Value::Iterator(_) => write!(f, "<итератор>"),
            Value::Enumerated { values, .. } => write!(f, "<нүөмэрдээ: {}>", values.len()),
            Value::Int(v) => write!(f, "{}", v),
            Value::Float(v) => write!(f, "{}", v),
            Value::Float32(v) => write!(f, "{}", v),
            Value::Matrix2([a, b]) => {
                write!(f, "матрица2(({}, {}), ({}, {}))", a[0], a[1], b[0], b[1])
            }
            Value::Vector32(v) => {
                f.write_str("(")?;
                for (i, n) in v.components().iter().enumerate() {
                    if i > 0 {
                        f.write_str(", ")?;
                    }
                    write!(f, "{n}")?;
                }
                f.write_str(")")
            }
            Value::Bool(true) => write!(f, "сөп"),
            Value::Bool(false) => write!(f, "сыыһа"),
            Value::Nil => write!(f, "суох"),
            Value::Str(s) => write!(f, "{}", s),
            Value::Range(a, b, inclusive) => {
                write!(f, "{}..{}{}", a, if *inclusive { "=" } else { "" }, b)
            }
            Value::Array(arr) => {
                // try_lock: массив может содержать сам себя (`эп(a, a)`) — обычный
                // lock здесь навсегда бы подвесил ВМ
                match arr.try_lock() {
                    Ok(items) => {
                        write!(f, "[")?;
                        for (i, v) in items.iter().enumerate() {
                            if i > 0 {
                                write!(f, ", ")?;
                            }
                            write!(f, "{}", v)?;
                        }
                        write!(f, "]")
                    }
                    Err(_) => write!(f, "[…]"),
                }
            }
            Value::Dict(entries) => match entries.try_lock() {
                Ok(entries) => {
                    write!(f, "{{")?;
                    for (index, (key, value)) in entries.iter().enumerate() {
                        if index > 0 {
                            write!(f, ", ")?;
                        }
                        write!(f, "{:?}: {}", key, value)?;
                    }
                    write!(f, "}}")
                }
                Err(_) => write!(f, "{{…}}"),
            },
            Value::Channel(_) => write!(f, "<сүүрүк>"),
            Value::Function(func) => write!(f, "<үлэ {}>", func.name),
            Value::Closure(c) => write!(f, "<үлэ {}>", c.func.name),
            Value::Class(cls) => write!(f, "<кылаас {}>", cls.name),
            Value::Instance(inst) => write!(f, "<{} объекта>", inst.class.name),
            Value::BoundMethod { method, .. } => write!(f, "<метод {}>", method.func.name),
            Value::Thunk { func, .. } => write!(f, "<{}-ыа>", func.func.name),
            Value::Native { name, .. } => write!(f, "<ис_үлэ {}>", name),
            Value::HostFn { name, .. } => write!(f, "<библ_үлэ {}>", name),
            Value::Module(m) => write!(f, "<модуль {}>", m.name),
            Value::Handle(id) => write!(f, "<объект №{id}>"),
        }
    }
}
