use std::collections::HashMap;
use std::time::{Duration, Instant};

use taas_bytecode::value::Value;
use taas_vm::{compile, Vm, TIME_GLOBAL};

/// Сколько инструкций ВМ может выполнить за один запуск в студии.
const STEP_LIMIT: u64 = 30_000_000;

/// Встроенный в код виджет (идея DolDoc Терри Дэвиса):
/// `баар a = слайдер(1.5, 0.2, 6.0)`
#[derive(Clone, Debug)]
pub struct CodeSlider {
    pub name: String,
    pub value: f64,
    pub min: f64,
    pub max: f64,
    /// Диапазон байтов первого аргумента (`1.5`) прямо в строке кода
    pub val_start: usize,
    pub val_end: usize,
}

pub enum RenderData {
    Curves(Vec<Vec<f64>>),
    Heatmap(Vec<Vec<f64>>),
    Empty,
}

/// Время значения — как в языке: готовое (`-быт`) или обещание (`-ыа`).
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ValueTense {
    Completed,
    Intent,
}

/// Значение, показанное справа от строки кода.
pub struct InlineValue {
    pub line: usize,
    pub text: String,
    pub count: u64,
    pub tense: ValueTense,
    pub spark: Option<Vec<f64>>,
}

const INLINE_MAX_CHARS: usize = 40;

fn format_num(f: f64) -> String {
    if f.fract() == 0.0 && f.abs() < 1e15 {
        return format!("{}", f as i64);
    }
    let s = format!("{:.4}", f);
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

fn inline_value(line: usize, value: &Value, count: u64) -> InlineValue {
    let mut tense = ValueTense::Completed;
    let mut spark = None;
    let text = match value {
        Value::Float(f) => format_num(*f),
        Value::Str(s) => format!("\"{}\"", s),
        Value::Thunk { func, .. } => {
            tense = ValueTense::Intent;
            format!("{}-ыа · обещание", func.func.name)
        }
        Value::Array(arr) => {
            let items = arr.lock().unwrap();
            let nums: Vec<f64> = items.iter().filter_map(Value::as_f64).collect();
            if nums.len() >= 3 && nums.len() == items.len() {
                let (lo, hi) = nums
                    .iter()
                    .fold((f64::MAX, f64::MIN), |(a, b), &v| (a.min(v), b.max(v)));
                spark = Some(nums);
                format!("[{}] {}…{}", items.len(), format_num(lo), format_num(hi))
            } else {
                drop(items);
                value.to_string()
            }
        }
        other => other.to_string(),
    };
    let text = if text.chars().count() > INLINE_MAX_CHARS {
        text.chars().take(INLINE_MAX_CHARS).collect::<String>() + "…"
    } else {
        text
    };
    InlineValue {
        line,
        text,
        count,
        tense,
        spark,
    }
}

fn inline_values(trace: HashMap<usize, (Value, u64)>) -> Vec<InlineValue> {
    let mut out: Vec<InlineValue> = trace
        .iter()
        .filter(|(&line, _)| line > 0)
        .map(|(&line, (v, count))| inline_value(line, v, *count))
        .collect();
    out.sort_by_key(|v| v.line);
    out
}

pub struct EvalResult {
    pub data: RenderData,
    /// Значения переменных по строкам
    pub inline: Vec<InlineValue>,
    /// Имена кривых из `биэр [a, b, c]` (для легенды)
    pub names: Vec<String>,
    pub logs: Vec<String>,
    pub error: Option<String>,
    pub elapsed: Duration,
}

impl EvalResult {
    /// Строка (с 1) из сообщения вида `Сыыһа (12:5): ...` или `Толоруу сыыһата (12): ...`
    pub fn error_line(&self) -> Option<usize> {
        let err = self.error.as_deref()?;
        let open = err.find('(')?;
        let rest = &err[open + 1..];
        let end = rest.find([':', ')'])?;
        rest[..end].parse().ok()
    }
}

/// Достаёт имена из последнего `биэр [a, b, c]` или `биэр a`.
fn curve_names(code: &str) -> Vec<String> {
    let Some(pos) = code.rfind("биэр") else {
        return Vec::new();
    };
    let rest = code[pos + "биэр".len()..].lines().next().unwrap_or("").trim();
    let inner = rest
        .strip_prefix('[')
        .and_then(|r| r.split(']').next())
        .unwrap_or(rest);
    let names: Vec<String> = inner.split(',').map(|n| n.trim().to_string()).collect();
    let simple = names
        .iter()
        .all(|n| !n.is_empty() && n.chars().all(|c| c.is_alphanumeric() || c == '_'));
    if simple {
        names
    } else {
        Vec::new()
    }
}

/// Находит все вхождения `слайдер(val, min, max)` в исходном коде `.taas`.
pub fn extract_sliders(code: &str) -> Vec<CodeSlider> {
    let mut out = Vec::new();
    let needle = "слайдер(";
    let mut search_from = 0;

    while let Some(rel) = code[search_from..].find(needle) {
        let start = search_from + rel;
        let args_start = start + needle.len();
        let Some(close_rel) = code[args_start..].find(')') else {
            break;
        };
        let args_end = args_start + close_rel;
        let args_str = &code[args_start..args_end];
        let parts: Vec<&str> = args_str.split(',').collect();
        if parts.len() == 3 {
            let p0 = parts[0].trim();
            let p1 = parts[1].trim();
            let p2 = parts[2].trim();
            if let (Ok(val), Ok(min), Ok(max)) = (p0.parse::<f64>(), p1.parse::<f64>(), p2.parse::<f64>()) {
                // Вычисляем точный байтовый диапазон первого аргумента
                let leading_ws = parts[0].len() - parts[0].trim_start().len();
                let val_start = args_start + leading_ws;
                let val_end = val_start + p0.len();

                // Извлекаем имя переменной из текущей строки (до '=')
                let line_start = code[..start].rfind('\n').map(|i| i + 1).unwrap_or(0);
                let prefix = &code[line_start..start];
                let name = prefix
                    .split('=')
                    .next()
                    .and_then(|lhs| lhs.split_whitespace().last())
                    .unwrap_or("x")
                    .to_string();

                out.push(CodeSlider {
                    name,
                    value: val,
                    min,
                    max,
                    val_start,
                    val_end,
                });
            }
        }
        search_from = args_end + 1;
    }

    out
}

/// Обновляет значение слайдера прямо в исходном коде.
pub fn update_slider_in_code(code: &mut String, sl: &CodeSlider, new_val: f64) {
    if sl.val_start <= sl.val_end && sl.val_end <= code.len() {
        let formatted = format!("{:.2}", new_val);
        code.replace_range(sl.val_start..sl.val_end, &formatted);
    }
}

/// Код живой, если в нём есть время `бириэмэ` — тогда студия перезапускает его каждый кадр.
pub fn is_live(code: &str) -> bool {
    code.contains(TIME_GLOBAL)
}

pub fn eval_code(code: &str, time: f64) -> EvalResult {
    let started = Instant::now();
    let mut res = eval_inner(code, time);
    res.elapsed = started.elapsed();
    res
}

fn failed(logs: Vec<String>, error: String) -> EvalResult {
    EvalResult {
        data: RenderData::Empty,
        inline: Vec::new(),
        names: Vec::new(),
        logs,
        error: Some(error),
        elapsed: Duration::ZERO,
    }
}

fn eval_inner(code: &str, time: f64) -> EvalResult {
    let func = match compile(code) {
        Ok(f) => f,
        Err(e) => return failed(Vec::new(), e),
    };
    let mut vm = Vm::new(true);
    vm.set_global(TIME_GLOBAL, Value::Float(time));
    vm.set_step_limit(Some(STEP_LIMIT));
    vm.enable_trace();
    let val = match vm.run(func) {
        Ok(v) => v,
        Err(e) => {
            // Значения, досчитанные до ошибки, тоже показываем
            let mut res = failed(vm.take_output(), e);
            res.inline = inline_values(vm.take_trace());
            return res;
        }
    };
    let inline = inline_values(vm.take_trace());
    let logs = vm.take_output();

    let data = if let Value::Array(arr) = val {
        let items = arr.lock().unwrap();
        if items.is_empty() {
            RenderData::Empty
        } else if matches!(items[0], Value::Array(_)) {
            let mut rows = Vec::new();
            for row in items.iter() {
                if let Value::Array(r) = row {
                    rows.push(
                        r.lock()
                            .unwrap()
                            .iter()
                            .filter_map(Value::as_f64)
                            .collect::<Vec<_>>(),
                    );
                }
            }
            if rows.len() <= 8 && rows.first().map(|r| r.len()).unwrap_or(0) <= 8 {
                RenderData::Heatmap(rows)
            } else {
                RenderData::Curves(rows)
            }
        } else {
            let curve: Vec<f64> = items.iter().filter_map(Value::as_f64).collect();
            RenderData::Curves(vec![curve])
        }
    } else {
        RenderData::Empty
    };

    EvalResult {
        data,
        inline,
        names: curve_names(code),
        logs,
        error: None,
        elapsed: Duration::ZERO,
    }
}

pub const PRESET_ACTIVATIONS: &str = r#"// Активации нейросети (DolDoc-слайдеры прямо в коде!)
баар gain = слайдер(1.50, 0.2, 6.0)
баар bias = слайдер(0.00, -4.0, 4.0)

баар n = 160
баар sig = []
баар dsig = []
баар th = []

үлэ сигм(x) {
    баар z = gain * x + bias
    арай z 12.0 улахан буоллаҕына z = 12.0
    арай z -12.0 кыра буоллаҕына z = -12.0
    биэр 1.0 / (1.0 + (-z)эксп)
}

баар i = 0
тухары i < n {
    баар x = -6.0 + (12.0 * i) / (n - 1)
    баар s = (x)сигм
    (sig, s)эп
    (dsig, s * (1.0 - s) * gain)эп
    (th, 2.0 * (2.0 * x)сигм - 1.0)эп
    i = i + 1
}

суруй("Sigmoid(0) =", (0.0)сигм)
биэр [sig, dsig, th]
"#;

pub const PRESET_ATTENTION: &str = r#"// Attention Heatmap: softmax(Q * K^T / temp)
баар temp = слайдер(0.50, 0.08, 3.0)
баар q_shift = слайдер(0.00, -1.5, 1.5)
баар k_scale = слайдер(1.00, 0.2, 3.0)

баар q = [1.0 + q_shift, 0.2, -0.5, 0.8 - q_shift]
баар k = [1.0 * k_scale, 0.4 * k_scale, -0.6 * k_scale, 0.9 * k_scale]
баар mat = []

баар i = 0
тухары i < 4 {
    баар row = []
    баар sum_e = 0.0
    баар j = 0
    тухары j < 4 {
        баар score = (q[i] * k[j]) / temp
        арай score 12.0 улахан буоллаҕына score = 12.0
        арай score -12.0 кыра буоллаҕына score = -12.0
        баар e = (score)эксп
        (row, e)эп
        sum_e = sum_e + e
        j = j + 1
    }
    баар j2 = 0
    тухары j2 < 4 {
        row[j2] = row[j2] / sum_e
        j2 = j2 + 1
    }
    (mat, row)эп
    i = i + 1
}

биэр mat
"#;

pub const PRESET_WAVE: &str = include_str!("../../../../examples/live_wave.taas");

pub const PRESET_LIF: &str = include_str!("../../../../examples/lif_neurons.taas");
