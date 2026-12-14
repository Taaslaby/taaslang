//! Стандартная библиотека `таас`: запуск и разбор кода TaasLang из самого TaasLang.

use std::sync::{Arc, Mutex};
#[cfg(target_arch = "wasm32")]
use crate::clock::unix_nanos;
#[cfg(not(target_arch = "wasm32"))]
use std::time::Instant;

use taas_bytecode::value::Value;

use super::ModuleBuilder;
use crate::runtime::Vm;

const SANDBOX_STEP_LIMIT: u64 = 20_000_000;

fn str_arg<'a>(args: &'a [Value], i: usize, usage: &str) -> Result<&'a str, String> {
    match args.get(i) {
        Some(Value::Str(s)) => Ok(s.as_str()),
        _ => Err(format!("{usage}: {} аргумент строка буолуохтаах", i + 1)),
    }
}

fn error_line(err: &str) -> i64 {
    let Some(open) = err.find('(') else {
        return 0;
    };
    let rest = &err[open + 1..];
    let Some(end) = rest.find([':', ')']) else {
        return 0;
    };
    rest[..end].parse().unwrap_or(0)
}

pub fn build() -> Value {
    ModuleBuilder::new("таас")
        .native("ыыт", |args| {
            let src = str_arg(args, 0, "таас.ыыт(код)")?;
            #[cfg(not(target_arch = "wasm32"))]
            let started = Instant::now();
            #[cfg(target_arch = "wasm32")]
            let started = unix_nanos();
            let (result, logs, error_logs, err) = match taas_bytecode::compile_source(src) {
                Ok(func) => {
                    let mut vm = Vm::new(true);
                    vm.set_step_limit(Some(SANDBOX_STEP_LIMIT));
                    match vm.run(func) {
                        Ok(val) => (val, vm.take_output(), vm.take_error_output(), String::new()),
                        Err(e) => (Value::Nil, vm.take_output(), vm.take_error_output(), e),
                    }
                }
                Err(e) => (Value::Nil, Vec::new(), Vec::new(), e),
            };
            #[cfg(not(target_arch = "wasm32"))]
            let ms = started.elapsed().as_secs_f64() * 1000.0;
            #[cfg(target_arch = "wasm32")]
            let ms = unix_nanos().saturating_sub(started) as f64 / 1_000_000.0;
            let err_line = error_line(&err);
            let log_vals: Vec<Value> = logs.into_iter().map(|s| Value::Str(Arc::new(s))).collect();

            let error_log_vals = error_logs
                .into_iter()
                .map(|line| Value::Str(Arc::new(line)))
                .collect();

            Ok(ModuleBuilder::new("түмүк")
                .val("түмүк", result)
                .val("тахсыы", Value::Array(Arc::new(Mutex::new(log_vals))))
                .val(
                    "алҕас_тахсыы",
                    Value::Array(Arc::new(Mutex::new(error_log_vals))),
                )
                .val("алҕас", Value::Str(Arc::new(err)))
                .val("алҕас_строка", Value::Int(err_line))
                .val("кэм", Value::Float((ms * 10.0).round() / 10.0))
                .build())
        })
        .native("байткод", |args| {
            let src = str_arg(args, 0, "таас.байткод(код)")?;
            let out = match taas_bytecode::compile_source(src) {
                Ok(func) => func.chunk.disassemble("байткод"),
                Err(e) => e,
            };
            Ok(Value::Str(Arc::new(out)))
        })
        .native("строкалар", |args| {
            let text = str_arg(args, 0, "таас.строкалар(текст)")?;
            let items = text
                .split('\n')
                .map(|l| Value::Str(Arc::new(l.to_string())))
                .collect();
            Ok(Value::Array(Arc::new(Mutex::new(items))))
        })
        .native("холбоо_строка", |args| {
            let sep = str_arg(args, 1, "таас.холбоо_строка(тиһик, араарааччы)")?;
            let Value::Array(arr) = args
                .first()
                .ok_or("таас.холбоо_строка(тиһик, араарааччы): тиһик наада")?
            else {
                return Err("таас.холбоо_строка(): бастакы аргумент — тиһик".to_string());
            };
            let joined = arr
                .lock()
                .unwrap()
                .iter()
                .map(|v| format!("{}", v))
                .collect::<Vec<_>>()
                .join(sep);
            Ok(Value::Str(Arc::new(joined)))
        })
        .build()
}
