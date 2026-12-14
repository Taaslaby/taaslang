pub const ARGUMENTS_FN: &str = "аргуменнар";
use std::collections::HashMap;
#[cfg(not(target_arch = "wasm32"))]
use std::io::{self, Write};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use crate::clock::unix_nanos;

use taas_bytecode::value::{ChannelObj, NativeFn, Value};

fn reg(globals: &mut HashMap<String, Value>, name: &'static str, func: NativeFn) {
    globals.insert(name.to_string(), Value::Native { name, func });
}

pub fn register_builtins(globals: &mut HashMap<String, Value>) {
    // Сам вывод делает ВМ (ей нужен буфер вывода); здесь только имя, которое можно переопределить
    reg(globals, "суруй", |_| Ok(Value::Nil));
    reg(globals, "алҕас_суруй", |_| Ok(Value::Nil));

    reg(globals, "нүөмэрдээ", |args| {
        if !(1..=2).contains(&args.len()) {
            return Err("нүөмэрдээ(массив, начало?): ожидается один или два аргумента".into());
        }
        let values = args[0]
            .sequence_values()
            .ok_or("нүөмэрдээ: ожидается массив или матрица")?;
        let start = match args.get(1) {
            None => 0,
            Some(Value::Int(start)) => *start,
            _ => return Err("нүөмэрдээ: начало должно быть целым числом".into()),
        };
        if !values.is_empty() {
            let offset =
                i64::try_from(values.len() - 1).map_err(|_| "нүөмэрдээ: слишком большой массив")?;
            start
                .checked_add(offset)
                .ok_or("нүөмэрдээ: номер выходит за диапазон целого числа")?;
        }
        Ok(Value::Enumerated {
            values: Arc::new(values),
            start,
        })
    });

    reg(globals, "уһуна", |args| {
        if args.len() != 1 {
            return Err("уһуна() 1 аргумент эрэйэр".to_string());
        }
        match &args[0] {
            Value::Str(s) => Ok(Value::Int(s.chars().count() as i64)),
            Value::Array(a) => Ok(Value::Int(a.lock().unwrap().len() as i64)),
            Value::Matrix(matrix) => Ok(Value::Int(matrix.rows() as i64)),
            Value::MatrixRow { matrix, .. } => Ok(Value::Int(matrix.cols() as i64)),
            Value::Enumerated { values, .. } => Ok(Value::Int(values.len() as i64)),
            Value::Dict(entries) => Ok(Value::Int(entries.lock().unwrap().len() as i64)),
            _ => Err("уһуна() ожидает строку, массив, словарь или нүөмэрдээ(массив)".to_string()),
        }
    });

    reg(globals, "эп", |args| {
        if args.len() != 2 {
            return Err("эп(тиһик, элемент) 2 аргумент эрэйэр".to_string());
        }
        match &args[0] {
            Value::Array(a) => {
                a.lock().unwrap().push(args[1].clone());
                Ok(Value::Nil)
            }
            _ => Err("эп() бастакы аргумена тиһик буолуохтаах".to_string()),
        }
    });

    reg(globals, "сүүрүк", |_| {
        let (tx, rx) = mpsc::channel();
        Ok(Value::Channel(ChannelObj {
            tx,
            rx: Arc::new(Mutex::new(rx)),
        }))
    });

    reg(globals, "ыыт", |args| {
        if args.len() != 2 {
            return Err("ыыт(сүүрүк, элемент) 2 аргумент эрэйэр".to_string());
        }
        match &args[0] {
            Value::Channel(ch) => {
                ch.tx
                    .send(args[1].clone())
                    .map_err(|_| "Сүүрүк сабыллыбыт".to_string())?;
                Ok(Value::Nil)
            }
            _ => Err("ыыт() бастакы аргумена сүүрүк буолуохтаах".to_string()),
        }
    });

    reg(globals, "ыл", |args| {
        if args.len() != 1 {
            return Err("ыл(сүүрүк) 1 аргумент эрэйэр".to_string());
        }
        match &args[0] {
            #[cfg(not(target_arch = "wasm32"))]
            Value::Channel(ch) => ch
                .rx
                .lock()
                .unwrap()
                .recv()
                .map_err(|_| "Сүүрүк сабыллыбыт".to_string()),
            #[cfg(target_arch = "wasm32")]
            Value::Channel(ch) => ch
                .rx
                .lock()
                .unwrap()
                .try_recv()
                .map_err(|_| "Браузер не может ждать сообщение из пустого канала".to_string()),
            _ => Err("ыл() аргумена сүүрүк буолуохтаах".to_string()),
        }
    });

    reg(globals, "кэм", |_| {
        Ok(Value::Int((unix_nanos() / 1_000_000) as i64))
    });

    reg(globals, "синус", |args| {
        let v = args
            .first()
            .and_then(Value::as_f64)
            .ok_or("синус() чыыһыла эрэйэр")?;
        Ok(Value::Float(v.sin()))
    });

    reg(globals, "косинус", |args| {
        let v = args
            .first()
            .and_then(Value::as_f64)
            .ok_or("косинус() чыыһыла эрэйэр")?;
        Ok(Value::Float(v.cos()))
    });

    reg(globals, "силис", |args| {
        let v = args
            .first()
            .and_then(Value::as_f64)
            .ok_or("силис() чыыһыла эрэйэр")?;
        Ok(Value::Float(v.sqrt()))
    });

    reg(globals, "түөр", |args| {
        let v = args
            .first()
            .and_then(Value::as_f64)
            .ok_or("түөр() чыыһыла эрэйэр")?;
        Ok(Value::Float(v.sqrt()))
    });

    reg(globals, "эксп", |args| {
        let v = args
            .first()
            .and_then(Value::as_f64)
            .ok_or("эксп() чыыһыла эрэйэр")?;
        Ok(Value::Float(v.exp()))
    });

    reg(globals, "бүтүн", |args| {
        let v = args
            .first()
            .and_then(Value::as_f64)
            .ok_or("бүтүн() чыыһыла эрэйэр")?;
        Ok(Value::Int(v as i64))
    });

    reg(globals, "абс", |args| match args.first() {
        Some(Value::Int(i)) => i
            .checked_abs()
            .map(Value::Int)
            .ok_or_else(|| "абс(): чыыһыла кээмэйэ таҕыста (overflow)".to_string()),
        Some(Value::Float(f)) => Ok(Value::Float(f.abs())),
        _ => Err("абс() чыыһыла эрэйэр".to_string()),
    });

    reg(globals, "мин", |args| {
        if args.len() != 2 {
            return Err("мин(a, b) 2 аргумент эрэйэр".to_string());
        }
        // Целые остаются целыми: результат можно использовать как индекс
        if let (Value::Int(a), Value::Int(b)) = (&args[0], &args[1]) {
            return Ok(Value::Int(*a.min(b)));
        }
        let (a, b) = (
            args[0].as_f64().ok_or("мин() чыыһыла эрэйэр")?,
            args[1].as_f64().ok_or("мин() чыыһыла эрэйэр")?,
        );
        Ok(Value::Float(a.min(b)))
    });

    reg(globals, "макс", |args| {
        if args.len() != 2 {
            return Err("макс(a, b) 2 аргумент эрэйэр".to_string());
        }
        if let (Value::Int(a), Value::Int(b)) = (&args[0], &args[1]) {
            return Ok(Value::Int(*a.max(b)));
        }
        let (a, b) = (
            args[0].as_f64().ok_or("макс() чыыһыла эрэйэр")?,
            args[1].as_f64().ok_or("макс() чыыһыла эрэйэр")?,
        );
        Ok(Value::Float(a.max(b)))
    });

    reg(globals, "чыыһыла", |args| match args.first() {
        Some(Value::Int(i)) => Ok(Value::Float(*i as f64)),
        Some(Value::Float(f)) => Ok(Value::Float(*f)),
        Some(Value::Str(s)) => s
            .trim()
            .parse::<f64>()
            .map(Value::Float)
            .map_err(|_| format!("'{}' чыыһыла буолбатах", s)),
        _ => Err("чыыһыла() строка эбэтэр чыыһыла эрэйэр".to_string()),
    });

    #[cfg(target_arch = "wasm32")]
    let read_line_fn: NativeFn = |_| Err("Ввод из терминала доступен только в нативной версии".into());
    #[cfg(not(target_arch = "wasm32"))]
    let read_line_fn: NativeFn = |args| {
        if let Some(prompt) = args.first() {
            print!("{}", prompt);
            let _ = io::stdout().flush();
        }
        let mut line = String::new();
        io::stdin()
            .read_line(&mut line)
            .map_err(|e| format!("Ааҕарга сыыһа: {}", e))?;
        Ok(Value::Str(Arc::new(
            line.trim_end_matches(&['\r', '\n'][..]).to_string(),
        )))
    };
    reg(globals, "аах", read_line_fn);
    reg(globals, "суруйар_терминал", read_line_fn);
}

/// Имена встроенных функций (для подсветки и подсказок в редакторе).
pub fn builtin_names() -> Vec<String> {
    let mut globals = HashMap::new();
    register_builtins(&mut globals);
    globals
        .into_keys()
        .chain(std::iter::once(ARGUMENTS_FN.to_string()))
        .collect()
}
