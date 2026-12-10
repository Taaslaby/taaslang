pub mod dsp;

use std::collections::HashMap;
use std::io::{self, Write};
use std::sync::mpsc;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use taas_bytecode::value::{ChannelObj, NativeFn, Value};

/// Имя глобального времени живого кода.
pub const TIME_GLOBAL: &str = "бириэмэ";

fn reg(globals: &mut HashMap<String, Value>, name: &'static str, func: NativeFn) {
    globals.insert(name.to_string(), Value::Native { name, func });
}

pub fn register_builtins(globals: &mut HashMap<String, Value>) {
    // Сам вывод делает ВМ (ей нужен буфер вывода); здесь только имя, которое можно переопределить
    reg(globals, "суруй", |_| Ok(Value::Nil));

    // Время живого кода в секундах: в консоли 0, в taas-studio растёт каждый кадр
    globals.insert(TIME_GLOBAL.to_string(), Value::Float(0.0));

    dsp::register(globals);

    reg(globals, "уһуна", |args| {
        if args.len() != 1 {
            return Err("уһуна() 1 аргумент эрэйэр".to_string());
        }
        match &args[0] {
            Value::Str(s) => Ok(Value::Int(s.chars().count() as i64)),
            Value::Array(a) => Ok(Value::Int(a.lock().unwrap().len() as i64)),
            _ => Err("уһуна() строкаҕа эбэтэр тиһиккэ эрэ туттуллар".to_string()),
        }
    });

    reg(globals, "эп", |args| {
        if args.len() != 2 {
            return Err("эп(тиһик, элэмиэн) 2 аргумент эрэйэр".to_string());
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
            return Err("ыыт(сүүрүк, элэмиэн) 2 аргумент эрэйэр".to_string());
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
            Value::Channel(ch) => ch
                .rx
                .lock()
                .unwrap()
                .recv()
                .map_err(|_| "Сүүрүк сабыллыбыт".to_string()),
            _ => Err("ыл() аргумена сүүрүк буолуохтаах".to_string()),
        }
    });

    reg(globals, "кэм", |_| {
        let ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as i64)
            .unwrap_or(0);
        Ok(Value::Int(ms))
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

    reg(globals, "абс", |args| {
        match args.first() {
            Some(Value::Int(i)) => Ok(Value::Int(i.abs())),
            Some(Value::Float(f)) => Ok(Value::Float(f.abs())),
            _ => Err("абс() чыыһыла эрэйэр".to_string()),
        }
    });

    reg(globals, "мин", |args| {
        if args.len() != 2 {
            return Err("мин(a, b) 2 аргумент эрэйэр".to_string());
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
        let (a, b) = (
            args[0].as_f64().ok_or("макс() чыыһыла эрэйэр")?,
            args[1].as_f64().ok_or("макс() чыыһыла эрэйэр")?,
        );
        Ok(Value::Float(a.max(b)))
    });

    reg(globals, "чыыһыла", |args| {
        match args.first() {
            Some(Value::Int(i)) => Ok(Value::Float(*i as f64)),
            Some(Value::Float(f)) => Ok(Value::Float(*f)),
            Some(Value::Str(s)) => s
                .trim()
                .parse::<f64>()
                .map(Value::Float)
                .map_err(|_| format!("'{}' чыыһыла буолбатах", s)),
            _ => Err("чыыһыла() строка эбэтэр чыыһыла эрэйэр".to_string()),
        }
    });

    let read_line_fn: NativeFn = |args| {
        if let Some(prompt) = args.first() {
            print!("{}", prompt);
            let _ = io::stdout().flush();
        }
        let mut line = String::new();
        io::stdin()
            .read_line(&mut line)
            .map_err(|e| format!("Ааҕарга сыыһа: {}", e))?;
        Ok(Value::Str(Arc::new(line.trim_end_matches(&['\r', '\n'][..]).to_string())))
    };
    reg(globals, "аах", read_line_fn);
    reg(globals, "суруйар_терминал", read_line_fn);

    // DolDoc-виджет: в консоли просто возвращает текущее значение,
    // а в taas-studio превращается в живой интерактивный слайдер прямо в коде!
    reg(globals, "слайдер", |args| {
        args.first()
            .cloned()
            .ok_or_else(|| "слайдер(значение, мин, макс) аргумент эрэйэр".to_string())
    });

    // галочка(сөп) — переключатель; в студии это живая галочка
    reg(globals, "галочка", |args| match args.first() {
        Some(Value::Bool(b)) => Ok(Value::Bool(*b)),
        _ => Err("галочка(сөп / сыыһа) аргумент эрэйэр".to_string()),
    });

    // талыы(номер, "вариант", ...) — выбор; возвращает номер варианта (с 0)
    reg(globals, "талыы", |args| match args.first() {
        Some(Value::Int(i)) if args.len() >= 2 => Ok(Value::Int((*i).clamp(0, args.len() as i64 - 2))),
        _ => Err("талыы(номер, \"вариант\", ...) аргумент эрэйэр".to_string()),
    });
}

/// Имена встроенных функций (для подсветки и подсказок в редакторе).
pub fn builtin_names() -> Vec<String> {
    let mut globals = HashMap::new();
    register_builtins(&mut globals);
    globals.into_keys().collect()
}
