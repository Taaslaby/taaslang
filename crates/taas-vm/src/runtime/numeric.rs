//! Dispatch-only scalar superinstructions. They do not change serialized
//! bytecode. Any dynamic type, overflow or invalid division returns None and
//! lets the ordinary interpreter produce the original diagnostic.
use taas_bytecode::chunk::{Chunk, OpCode};
use taas_bytecode::value::Value;

#[inline]
pub(super) fn fuse(
    stack: &[Value],
    operand: usize,
    base: usize,
    chunk: &Chunk,
    next: usize,
) -> Option<Value> {
    let a = stack.get(operand)?;
    let b = match chunk.code.get(next)? {
        OpCode::GetLocal(slot) => stack.get(base.checked_add(*slot)?)?,
        OpCode::Const(index) => chunk.constants.get(*index)?,
        _ => return None,
    };
    let op = chunk.code.get(next + 1)?;
    use OpCode::{Add, Div, Mod, Mul, Sub};
    match (a, b) {
        (Value::Int(a), Value::Int(b)) => Some(match op {
            Add => Value::Int(a.checked_add(*b)?),
            Sub => Value::Int(a.checked_sub(*b)?),
            Mul => Value::Int(a.checked_mul(*b)?),
            Div if *b != 0 => Value::Float(*a as f64 / *b as f64),
            Mod => Value::Int(a.checked_rem(*b)?),
            _ => return None,
        }),
        (Value::Float(a), Value::Float(b)) => Some(Value::Float(match op {
            Add => a + b,
            Sub => a - b,
            Mul => a * b,
            Div if *b != 0.0 => a / b,
            _ => return None,
        })),
        (Value::Float32(a), Value::Float32(b)) => Some(Value::Float32(match op {
            Add => a + b,
            Sub => a - b,
            Mul => a * b,
            Div if *b != 0.0 => a / b,
            _ => return None,
        })),
        _ => None,
    }
}
