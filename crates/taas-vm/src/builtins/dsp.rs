//! Встроенные функции звука: обёртки над `taas-dsp` для массивов TaasLang.

use std::collections::HashMap;
use std::sync::{Arc, Mutex};

use taas_bytecode::value::Value;
use taas_dsp::{FilterKind, Waveform, SAMPLE_RATE};

use super::reg;

/// Имя функции, которая отдаёт сигнал на воспроизведение (обрабатывается в ВМ).
pub const PLAY_FN: &str = "иһит";

/// Массив чисел → отсчёты сигнала.
pub fn to_samples(v: &Value, fn_name: &str) -> Result<Vec<f64>, String> {
    match v {
        Value::Array(arr) => arr
            .lock()
            .unwrap()
            .iter()
            .map(|x| {
                x.as_f64()
                    .ok_or_else(|| format!("{fn_name}(): сигнал чыыһылалартан эрэ турар"))
            })
            .collect(),
        _ => Err(format!("{fn_name}(): бастакы аргумент — сигнал (тиһик)")),
    }
}

fn from_samples(s: Vec<f64>) -> Value {
    Value::Array(Arc::new(Mutex::new(s.into_iter().map(Value::Float).collect())))
}

fn num(args: &[Value], i: usize, fn_name: &str) -> Result<f64, String> {
    args.get(i)
        .and_then(Value::as_f64)
        .ok_or_else(|| format!("{fn_name}(): {} аргумент чыыһыла буолуохтаах", i + 1))
}

fn arity(args: &[Value], n: usize, usage: &str) -> Result<(), String> {
    if args.len() == n {
        Ok(())
    } else {
        Err(format!("{usage} — {n} аргумент эрэйэр, бэрилиннэ {}", args.len()))
    }
}

pub fn register(globals: &mut HashMap<String, Value>) {
    globals.insert("дискрет".to_string(), Value::Float(SAMPLE_RATE));

    // долгун(форма, частота, секунда): 0 синус, 1 квадрат, 2 пила, 3 үс муннук, 4 шум
    reg(globals, "долгун", |args| {
        arity(args, 3, "долгун(форма, частота, секунда)")?;
        let wave = Waveform::from_index(num(args, 0, "долгун")? as i64)
            .ok_or("долгун(): форма 0..4 буолуохтаах (синус, квадрат, пила, үс муннук, шум)")?;
        Ok(from_samples(taas_dsp::oscillator(
            wave,
            num(args, 1, "долгун")?,
            num(args, 2, "долгун")?,
        )))
    });

    // сиидэ(сигнал, тиип, частота, q): 0 низкие (LP), 1 высокие (HP), 2 полоса (BP)
    reg(globals, "сиидэ", |args| {
        arity(args, 4, "сиидэ(сигнал, тиип, частота, q)")?;
        let kind = FilterKind::from_index(num(args, 1, "сиидэ")? as i64)
            .ok_or("сиидэ(): тиип 0 (LP), 1 (HP) эбэтэр 2 (BP)")?;
        Ok(from_samples(taas_dsp::biquad(
            &to_samples(&args[0], "сиидэ")?,
            kind,
            num(args, 2, "сиидэ")?,
            num(args, 3, "сиидэ")?,
        )))
    });

    reg(globals, "адср", |args| {
        arity(args, 5, "адср(сигнал, attack, decay, sustain, release)")?;
        Ok(from_samples(taas_dsp::adsr(
            &to_samples(&args[0], "адср")?,
            num(args, 1, "адср")?,
            num(args, 2, "адср")?,
            num(args, 3, "адср")?,
            num(args, 4, "адср")?,
        )))
    });

    reg(globals, "эхо", |args| {
        arity(args, 4, "эхо(сигнал, хойутуу, feedback, mix)")?;
        Ok(from_samples(taas_dsp::echo(
            &to_samples(&args[0], "эхо")?,
            num(args, 1, "эхо")?,
            num(args, 2, "эхо")?,
            num(args, 3, "эхо")?,
        )))
    });

    reg(globals, "булкуй", |args| {
        arity(args, 2, "булкуй(a, b)")?;
        Ok(from_samples(taas_dsp::mix(
            &to_samples(&args[0], "булкуй")?,
            &to_samples(&args[1], "булкуй")?,
        )))
    });

    reg(globals, "ситим", |args| {
        arity(args, 2, "ситим(a, b)")?;
        Ok(from_samples(taas_dsp::concat(
            &to_samples(&args[0], "ситим")?,
            &to_samples(&args[1], "ситим")?,
        )))
    });

    reg(globals, "күүһүрт", |args| {
        arity(args, 2, "күүһүрт(сигнал, k)")?;
        Ok(from_samples(taas_dsp::gain(
            &to_samples(&args[0], "күүһүрт")?,
            num(args, 1, "күүһүрт")?,
        )))
    });

    reg(globals, "кэрчик", |args| {
        arity(args, 3, "кэрчик(сигнал, саҕа, уһуна)")?;
        Ok(from_samples(taas_dsp::slice(
            &to_samples(&args[0], "кэрчик")?,
            num(args, 1, "кэрчик")?.max(0.0) as usize,
            num(args, 2, "кэрчик")?.max(0.0) as usize,
        )))
    });

    reg(globals, "спектр", |args| {
        arity(args, 2, "спектр(сигнал, n)")?;
        Ok(from_samples(taas_dsp::spectrum(
            &to_samples(&args[0], "спектр")?,
            num(args, 1, "спектр")?.max(2.0) as usize,
        )))
    });

    reg(globals, "нота", |args| {
        arity(args, 1, "нота(midi)")?;
        Ok(Value::Float(taas_dsp::midi_to_hz(num(args, 0, "нота")?)))
    });

    // иһит(сигнал): ВМ запоминает сигнал, студия его проигрывает
    reg(globals, PLAY_FN, |args| {
        arity(args, 1, "иһит(сигнал)")?;
        to_samples(&args[0], PLAY_FN)?;
        Ok(Value::Nil)
    });
}
