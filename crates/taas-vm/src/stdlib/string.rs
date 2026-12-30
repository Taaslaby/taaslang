//! Unicode string operations. Positions count Unicode scalar values, as уһуна does.
use super::ModuleBuilder;
use std::sync::{Arc, Mutex};
use taas_bytecode::value::Value;

fn arity(args: &[Value], min: usize, max: usize, usage: &str) -> Result<(), String> {
    if !(min..=max).contains(&args.len()) {
        return Err(format!(
            "{}: ожидается {}{} аргументов, получено {}",
            usage,
            min,
            if min == max {
                String::new()
            } else {
                format!("..{max}")
            },
            args.len()
        ));
    }
    Ok(())
}

fn text<'a>(args: &'a [Value], index: usize, usage: &str) -> Result<&'a str, String> {
    match args.get(index) {
        Some(Value::Str(value)) => Ok(value.as_str()),
        _ => Err(format!(
            "{}: аргумент {} должен быть строкой",
            usage,
            index + 1
        )),
    }
}

fn string(value: String) -> Value {
    Value::Str(Arc::new(value))
}
fn parts<'a>(values: impl Iterator<Item = &'a str>) -> Value {
    Value::Array(Arc::new(Mutex::new(
        values.map(|value| string(value.to_string())).collect(),
    )))
}

pub fn build() -> Value {
    ModuleBuilder::new("строка")
        .native("строки", |args| {
            let usage = "строка.строки(текст)";
            arity(args, 1, 1, usage)?;
            Ok(parts(text(args, 0, usage)?.lines()))
        })
        .native("разбить", |args| {
            let usage = "строка.разбить(текст, разделитель?)";
            arity(args, 1, 2, usage)?;
            let value = text(args, 0, usage)?;
            if args.len() == 1 {
                return Ok(parts(value.split_whitespace()));
            }
            let delimiter = text(args, 1, usage)?;
            if delimiter.is_empty() {
                return Err(format!("{usage}: разделитель не должен быть пустым"));
            }
            Ok(parts(value.split(delimiter)))
        })
        .native("заменить", |args| {
            let usage = "строка.заменить(текст, что, на_что)";
            arity(args, 3, 3, usage)?;
            let value = text(args, 0, usage)?;
            let pattern = text(args, 1, usage)?;
            let replacement = text(args, 2, usage)?;
            if pattern.is_empty() {
                return Err(format!("{usage}: искомая строка не должна быть пустой"));
            }
            Ok(string(value.replace(pattern, replacement)))
        })
        .native("найти", |args| {
            let usage = "строка.найти(текст, подстрока)";
            arity(args, 2, 2, usage)?;
            let value = text(args, 0, usage)?;
            let pattern = text(args, 1, usage)?;
            Ok(match value.find(pattern) {
                Some(byte) => Value::Int(value[..byte].chars().count() as i64),
                None => Value::Nil,
            })
        })
        .native("обрезать", |args| {
            let usage = "строка.обрезать(текст)";
            arity(args, 1, 1, usage)?;
            Ok(string(text(args, 0, usage)?.trim().to_string()))
        })
        .native("часть", |args| {
            let usage = "строка.часть(текст, начало, длина)";
            arity(args, 3, 3, usage)?;
            let value = text(args, 0, usage)?;
            let (Some(Value::Int(start)), Some(Value::Int(count))) = (args.get(1), args.get(2))
            else {
                return Err(format!(
                    "{usage}: начало и длина должны быть целыми числами"
                ));
            };
            if *start < 0 || *count < 0 {
                return Err(format!(
                    "{usage}: начало и длина не могут быть отрицательными"
                ));
            }
            Ok(string(
                value
                    .chars()
                    .skip(*start as usize)
                    .take(*count as usize)
                    .collect(),
            ))
        })
        .native("нижний", |args| {
            let usage = "строка.нижний(текст)";
            arity(args, 1, 1, usage)?;
            Ok(string(text(args, 0, usage)?.to_lowercase()))
        })
        .native("слова", |args| {
            let usage = "строка.слова(текст)";
            arity(args, 1, 1, usage)?;
            Ok(parts(
                text(args, 0, usage)?
                    .split(|ch: char| !ch.is_alphanumeric())
                    .filter(|part| !part.is_empty()),
            ))
        })
        .build()
}
