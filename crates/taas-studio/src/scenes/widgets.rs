//! Виджеты прямо в коде (идея DolDoc Терри Дэвиса). Значение живёт в тексте программы:
//! двигаешь виджет — меняется литерал в коде, и наоборот.
//!
//! - `баар k = слайдер(1.5, 0.2, 6.0)` — ползунок (значение, мин, макс)
//! - `баар эхо = галочка(сөп)` — галочка (сөп / сыыһа)
//! - `баар форма = талыы(0, "синус", "квадрат")` — выбор варианта (номер с 0)

use std::ops::Range;

use eframe::egui;
use taas_frontend::{highlight, HlKind};

use crate::theme;

pub enum WidgetKind {
    Slider { value: f64, min: f64, max: f64 },
    Check { value: bool },
    Choice { value: usize, options: Vec<String> },
}

pub struct CodeWidget {
    pub name: String,
    pub kind: WidgetKind,
    /// Байты первого аргумента (литерала значения) в коде
    pub value_range: Range<usize>,
}

const WIDGET_FNS: [&str; 3] = ["слайдер", "галочка", "талыы"];

/// Аргументы вызова с их байтовыми диапазонами (кавычки и вложенные скобки учитываются).
/// `open` — позиция `(`. Возвращает `None`, если скобка не закрыта.
fn split_args(code: &str, open: usize) -> Option<Vec<(Range<usize>, &str)>> {
    let mut args = Vec::new();
    let (mut depth, mut in_str, mut start) = (0usize, false, open + 1);
    for (i, c) in code[open + 1..].char_indices().map(|(i, c)| (open + 1 + i, c)) {
        match c {
            '"' => in_str = !in_str,
            _ if in_str => {}
            '(' | '[' => depth += 1,
            ')' | ']' if depth > 0 => depth -= 1,
            ',' if depth == 0 => {
                args.push(start..i);
                start = i + 1;
            }
            ')' => {
                args.push(start..i);
                return Some(
                    args.into_iter()
                        .map(|r| {
                            let raw = &code[r.clone()];
                            let lead = raw.len() - raw.trim_start().len();
                            let s = r.start + lead;
                            (s..s + raw.trim().len(), raw.trim())
                        })
                        .collect(),
                );
            }
            '\n' => return None,
            _ => {}
        }
    }
    None
}

/// Имя переменной слева от `=` в строке, где стоит виджет.
fn var_name(code: &str, at: usize) -> String {
    let line_start = code[..at].rfind('\n').map(|i| i + 1).unwrap_or(0);
    code[line_start..at]
        .split('=')
        .next()
        .and_then(|lhs| lhs.split_whitespace().last())
        .unwrap_or("x")
        .to_string()
}

fn parse_kind(func: &str, args: &[(Range<usize>, &str)]) -> Option<WidgetKind> {
    let num = |i: usize| args.get(i).and_then(|(_, s)| s.parse::<f64>().ok());
    match func {
        "слайдер" if args.len() == 3 => Some(WidgetKind::Slider {
            value: num(0)?,
            min: num(1)?,
            max: num(2)?,
        }),
        "галочка" if args.len() == 1 => Some(WidgetKind::Check {
            value: match args[0].1 {
                "сөп" | "кырдьык" => true,
                "сыыһа" | "сымыйа" => false,
                _ => return None,
            },
        }),
        "талыы" if args.len() >= 2 => {
            let options: Vec<String> = args[1..]
                .iter()
                .map(|(_, s)| s.strip_prefix('"').and_then(|s| s.strip_suffix('"')).map(str::to_string))
                .collect::<Option<_>>()?;
            let value = args[0].1.parse::<usize>().ok()?.min(options.len() - 1);
            Some(WidgetKind::Choice { value, options })
        }
        _ => None,
    }
}

/// Все виджеты в коде (кроме упомянутых в комментариях), по порядку появления.
pub fn extract_widgets(code: &str) -> Vec<CodeWidget> {
    let comments: Vec<Range<usize>> = highlight(code)
        .into_iter()
        .filter(|s| s.kind == HlKind::Comment)
        .map(|s| s.range)
        .collect();
    let mut out = Vec::new();
    for func in WIDGET_FNS {
        let needle = format!("{func}(");
        for (at, _) in code.match_indices(&needle) {
            let word_start = !code[..at]
                .chars()
                .next_back()
                .is_some_and(|c| c.is_alphanumeric() || c == '_');
            if !word_start || comments.iter().any(|r| r.contains(&at)) {
                continue;
            }
            let open = at + func.len();
            let Some(args) = split_args(code, open) else {
                continue;
            };
            if let Some(kind) = parse_kind(func, &args) {
                out.push(CodeWidget {
                    name: var_name(code, at),
                    kind,
                    value_range: args[0].0.clone(),
                });
            }
        }
    }
    out.sort_by_key(|w| w.value_range.start);
    out
}

/// Рисует панель виджетов. Возвращает `true`, если код изменился.
pub fn widget_panel(ui: &mut egui::Ui, code: &mut String) -> bool {
    let widgets = extract_widgets(code);
    if widgets.is_empty() {
        return false;
    }
    // Правки применяются после отрисовки, с конца, чтобы диапазоны не сдвигались
    let mut edits: Vec<(Range<usize>, String)> = Vec::new();

    egui::Frame::new()
        .inner_margin(egui::Margin::symmetric(14, 10))
        .show(ui, |ui| {
            ui.label(
                egui::RichText::new("ВИДЖЕТТЭР")
                    .font(theme::display_font(11.0))
                    .extra_letter_spacing(1.6)
                    .color(theme::DIM),
            );
            ui.add_space(2.0);
            egui::Grid::new("code_widgets")
                .num_columns(2)
                .spacing([10.0, 6.0])
                .show(ui, |ui| {
                    for (i, w) in widgets.iter().enumerate() {
                        ui.label(
                            egui::RichText::new(&w.name)
                                .monospace()
                                .color(theme::FROST),
                        );
                        let new_text = match &w.kind {
                            WidgetKind::Slider { value, min, max } => {
                                let mut v = *value;
                                ui.add(egui::Slider::new(&mut v, *min..=*max).fixed_decimals(2))
                                    .changed()
                                    .then(|| format!("{v:.2}"))
                            }
                            WidgetKind::Check { value } => {
                                let mut v = *value;
                                let label = if v { "сөп" } else { "сыыһа" };
                                ui.checkbox(&mut v, label)
                                    .changed()
                                    .then(|| (if v { "сөп" } else { "сыыһа" }).to_string())
                            }
                            WidgetKind::Choice { value, options } => {
                                let mut v = *value;
                                ui.horizontal(|ui| {
                                    ui.push_id(i, |ui| {
                                        for (k, opt) in options.iter().enumerate() {
                                            ui.selectable_value(&mut v, k, opt);
                                        }
                                    });
                                });
                                (v != *value).then(|| v.to_string())
                            }
                        };
                        if let Some(text) = new_text {
                            edits.push((w.value_range.clone(), text));
                        }
                        ui.end_row();
                    }
                });
        });
    ui.add_space(6.0);

    let changed = !edits.is_empty();
    edits.sort_by_key(|(r, _)| std::cmp::Reverse(r.start));
    for (range, text) in edits {
        code.replace_range(range, &text);
    }
    changed
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_all_widget_kinds_and_skips_comments() {
        let code = "// слайдер(1, 0, 2) в комментарии\n\
                    баар k = слайдер(1.50, 0.2, 6.0)\n\
                    баар эхо = галочка(сөп)\n\
                    баар ф = талыы(1, \"синус\", \"пила, острая\")\n";
        let w = extract_widgets(code);
        assert_eq!(w.len(), 3);
        assert_eq!(w[0].name, "k");
        assert!(matches!(w[0].kind, WidgetKind::Slider { value, .. } if value == 1.5));
        assert_eq!(&code[w[0].value_range.clone()], "1.50");
        assert!(matches!(w[1].kind, WidgetKind::Check { value: true }));
        assert_eq!(&code[w[1].value_range.clone()], "сөп");
        match &w[2].kind {
            WidgetKind::Choice { value, options } => {
                assert_eq!(*value, 1);
                assert_eq!(options, &["синус", "пила, острая"]);
            }
            _ => panic!("талыы күүтүллэр"),
        }
    }
}
