use std::collections::HashMap;
use std::fmt;
use std::sync::mpsc::{Receiver, Sender};
use std::sync::{Arc, Mutex};

use crate::chunk::Chunk;

#[derive(Debug, Clone)]
pub struct FunctionObj {
    pub name: String,
    pub arity: usize,
    pub chunk: Chunk,
}

/// Захваченная переменная: пока её слот жив — ссылка на стек, потом — своё значение.
#[derive(Debug)]
pub enum UpvalueObj {
    Open(usize),
    Closed(Value),
}

pub type UpvalueRef = Arc<Mutex<UpvalueObj>>;

/// Функция вместе с захваченными словами внешних функций.
#[derive(Debug)]
pub struct ClosureObj {
    pub func: Arc<FunctionObj>,
    pub upvalues: Vec<UpvalueRef>,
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

#[derive(Clone)]
pub enum Value {
    Int(i64),
    Float(f64),
    Bool(bool),
    Nil,
    Str(Arc<String>),
    Range(i64, i64),
    Array(Arc<Mutex<Vec<Value>>>),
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
    Native { name: &'static str, func: NativeFn },
}

impl Value {
    pub fn is_truthy(&self) -> bool {
        match self {
            Value::Bool(b) => *b,
            Value::Nil => false,
            Value::Int(0) => false,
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

    pub fn eq_val(&self, other: &Value) -> bool {
        match (self, other) {
            (Value::Int(a), Value::Int(b)) => a == b,
            (Value::Float(a), Value::Float(b)) => a == b,
            (Value::Int(a), Value::Float(b)) => (*a as f64) == *b,
            (Value::Float(a), Value::Int(b)) => *a == (*b as f64),
            (Value::Bool(a), Value::Bool(b)) => a == b,
            (Value::Nil, Value::Nil) => true,
            (Value::Str(a), Value::Str(b)) => a == b,
            (Value::Range(a1, a2), Value::Range(b1, b2)) => a1 == b1 && a2 == b2,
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
            Value::Int(v) => write!(f, "{}", v),
            Value::Float(v) => write!(f, "{}", v),
            Value::Bool(true) => write!(f, "сөп"),
            Value::Bool(false) => write!(f, "сыыһа"),
            Value::Nil => write!(f, "суох"),
            Value::Str(s) => write!(f, "{}", s),
            Value::Range(a, b) => write!(f, "{}..{}", a, b),
            Value::Array(arr) => {
                let items = arr.lock().unwrap();
                write!(f, "[")?;
                for (i, v) in items.iter().enumerate() {
                    if i > 0 {
                        write!(f, ", ")?;
                    }
                    write!(f, "{}", v)?;
                }
                write!(f, "]")
            }
            Value::Channel(_) => write!(f, "<сүүрүк>"),
            Value::Function(func) => write!(f, "<үлэ {}>", func.name),
            Value::Closure(c) => write!(f, "<үлэ {}>", c.func.name),
            Value::Class(cls) => write!(f, "<кылаас {}>", cls.name),
            Value::Instance(inst) => write!(f, "<{} объекта>", inst.class.name),
            Value::BoundMethod { method, .. } => write!(f, "<метод {}>", method.func.name),
            Value::Thunk { func, .. } => write!(f, "<{}-ыа>", func.func.name),
            Value::Native { name, .. } => write!(f, "<ис_үлэ {}>", name),
        }
    }
}
