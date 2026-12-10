use std::collections::HashSet;
use std::ops::Range;

use eframe::egui::{self, text::LayoutJob, Color32, FontId, Stroke, TextFormat};
use taas_frontend::{highlight, HlKind};

use crate::scenes::doldoc::{InlineValue, ValueTense};

pub const FONT_SIZE: f32 = 14.0;
const ERROR_BG: Color32 = Color32::from_rgb(70, 24, 32);
const ERROR_FG: Color32 = Color32::from_rgb(255, 100, 100);

fn format_for(kind: Option<HlKind>, is_builtin: bool) -> TextFormat {
    let (color, italics) = match kind {
        None => (Color32::from_rgb(220, 223, 228), false),
        Some(HlKind::Ident) if is_builtin => (Color32::from_rgb(97, 175, 239), false),
        Some(HlKind::Ident) => (Color32::from_rgb(220, 223, 228), false),
        Some(HlKind::Keyword) => (Color32::from_rgb(198, 120, 221), false),
        Some(HlKind::Operator) => (Color32::from_rgb(86, 182, 194), false),
        Some(HlKind::Constant) => (Color32::from_rgb(229, 192, 123), false),
        Some(HlKind::Number) => (Color32::from_rgb(209, 154, 102), false),
        Some(HlKind::Str) => (Color32::from_rgb(152, 195, 121), false),
        Some(HlKind::Comment) => (Color32::from_rgb(92, 99, 112), true),
        Some(HlKind::Punct) => (Color32::from_rgb(150, 156, 170), false),
        Some(HlKind::Completed) => (Color32::from_rgb(0, 255, 140), false),
        Some(HlKind::Intent) => (Color32::from_rgb(130, 140, 165), true),
        Some(HlKind::Honorific) => (Color32::from_rgb(250, 204, 21), false),
        Some(HlKind::Error) => (ERROR_FG, false),
    };
    TextFormat {
        font_id: FontId::monospace(FONT_SIZE),
        color,
        italics,
        underline: if kind == Some(HlKind::Error) {
            Stroke::new(1.5_f32, ERROR_FG)
        } else {
            Stroke::NONE
        },
        ..Default::default()
    }
}

/// Байтовый диапазон строки `line` (с 1), включая перевод строки.
fn line_range(code: &str, line: usize) -> Option<Range<usize>> {
    let mut start = 0;
    for (i, l) in code.split_inclusive('\n').enumerate() {
        if i + 1 == line {
            return Some(start..start + l.len());
        }
        start += l.len();
    }
    None
}

/// Добавляет кусок текста; часть, попавшая на строку с ошибкой, получает красный фон.
fn push(job: &mut LayoutJob, code: &str, range: Range<usize>, fmt: TextFormat, err: &Option<Range<usize>>) {
    if range.is_empty() {
        return;
    }
    let Some(err) = err.as_ref().filter(|e| e.start < range.end && range.start < e.end) else {
        job.append(&code[range], 0.0, fmt);
        return;
    };
    let mid = range.start.max(err.start)..range.end.min(err.end);
    job.append(&code[range.start..mid.start], 0.0, fmt.clone());
    job.append(
        &code[mid.clone()],
        0.0,
        TextFormat {
            background: ERROR_BG,
            ..fmt.clone()
        },
    );
    job.append(&code[mid.end..range.end], 0.0, fmt);
}

pub fn layout_job(code: &str, error_line: Option<usize>, builtins: &HashSet<String>) -> LayoutJob {
    let err = error_line.and_then(|l| line_range(code, l));
    let mut job = LayoutJob::default();
    job.wrap.max_width = f32::INFINITY;
    let mut pos = 0;
    for span in highlight(code) {
        if span.range.start < pos {
            continue;
        }
        push(&mut job, code, pos..span.range.start, format_for(None, false), &err);
        let is_builtin = builtins.contains(&code[span.range.clone()]);
        push(&mut job, code, span.range.clone(), format_for(Some(span.kind), is_builtin), &err);
        pos = span.range.end;
    }
    push(&mut job, code, pos..code.len(), format_for(None, false), &err);
    job
}

fn gutter_job(lines: usize, error_line: Option<usize>) -> LayoutJob {
    let width = lines.to_string().len();
    let mut job = LayoutJob::default();
    for n in 1..=lines {
        let is_err = Some(n) == error_line;
        let text = format!("{}{:>width$} ", if is_err { "●" } else { " " }, n);
        job.append(
            &text,
            0.0,
            TextFormat {
                font_id: FontId::monospace(FONT_SIZE),
                color: if is_err {
                    ERROR_FG
                } else {
                    Color32::from_rgb(80, 88, 108)
                },
                ..Default::default()
            },
        );
        if n < lines {
            job.append("\n", 0.0, TextFormat::simple(FontId::monospace(FONT_SIZE), Color32::TRANSPARENT));
        }
    }
    job
}

fn code_id() -> egui::Id {
    egui::Id::new("taas_code")
}

/// Якутские буквы: (строчная, заглавная, клавиша для Alt+…)
pub const SAKHA_LETTERS: [(&str, &str, egui::Key); 5] = [
    ("ҕ", "Ҕ", egui::Key::G),
    ("ҥ", "Ҥ", egui::Key::N),
    ("ө", "Ө", egui::Key::O),
    ("һ", "Һ", egui::Key::H),
    ("ү", "Ү", egui::Key::U),
];

/// Вставляет текст в позицию курсора редактора и оставляет фокус в нём.
pub fn insert_at_cursor(ctx: &egui::Context, code: &mut String, text: &str) {
    let id = code_id();
    let mut state = egui::TextEdit::load_state(ctx, id).unwrap_or_default();
    let char_idx = state
        .cursor
        .char_range()
        .map(|r| r.primary.index)
        .unwrap_or_else(|| code.chars().count());
    let byte = code
        .char_indices()
        .nth(char_idx)
        .map(|(b, _)| b)
        .unwrap_or(code.len());
    code.insert_str(byte, text);
    let cursor = egui::text::CCursor::new(char_idx + text.chars().count());
    state
        .cursor
        .set_char_range(Some(egui::text::CCursorRange::one(cursor)));
    state.store(ctx, id);
    ctx.memory_mut(|m| m.request_focus(id));
}

/// Alt+G/N/O/H/U (по физической клавише, в любой раскладке) → ҕ ҥ ө һ ү; с Shift — заглавные.
/// Возвращает `true`, если что-то вставлено.
pub fn handle_sakha_shortcuts(ctx: &egui::Context, code: &mut String) -> bool {
    if !ctx.memory(|m| m.has_focus(code_id())) {
        return false;
    }
    let typed: Vec<&str> = ctx.input_mut(|i| {
        let mut out = Vec::new();
        i.events.retain(|e| {
            let egui::Event::Key {
                key,
                physical_key,
                pressed: true,
                modifiers,
                ..
            } = e
            else {
                return true;
            };
            if !modifiers.alt || modifiers.ctrl {
                return true;
            }
            let key = physical_key.unwrap_or(*key);
            match SAKHA_LETTERS.iter().find(|(_, _, k)| *k == key) {
                Some((lower, upper, _)) => {
                    out.push(if modifiers.shift { *upper } else { *lower });
                    false
                }
                None => true,
            }
        });
        if !out.is_empty() {
            // Windows вместе с Alt+буква присылает и обычную букву раскладки — её не печатаем
            i.events.retain(|e| !matches!(e, egui::Event::Text(_)));
        }
        out
    });
    for t in &typed {
        insert_at_cursor(ctx, code, t);
    }
    !typed.is_empty()
}

/// Кнопки ҕ ҥ ө һ ү. Возвращает `true`, если что-то вставлено.
pub fn sakha_letter_bar(ui: &mut egui::Ui, code: &mut String) -> bool {
    let mut inserted = false;
    ui.horizontal(|ui| {
        ui.label(
            egui::RichText::new("Сахалыы:")
                .small()
                .color(Color32::from_rgb(130, 140, 165)),
        );
        let shift = ui.input(|i| i.modifiers.shift);
        for (lower, upper, key) in SAKHA_LETTERS {
            let letter = if shift { upper } else { lower };
            let btn = egui::Button::new(egui::RichText::new(letter).monospace().size(FONT_SIZE + 1.0))
                .min_size(egui::vec2(26.0, 22.0));
            let hint = format!("Alt+{:?} → {lower}   Alt+Shift+{:?} → {upper}", key, key);
            if ui.add(btn).on_hover_text(hint).clicked() {
                insert_at_cursor(ui.ctx(), code, letter);
                inserted = true;
            }
        }
    });
    inserted
}

/// Подпись к цветам времени.
pub fn tense_legend(ui: &mut egui::Ui) {
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 10.0;
        for (sample, color, italics, meaning) in [
            ("-бит", Color32::from_rgb(0, 255, 140), false, "готово"),
            ("-ыа", Color32::from_rgb(130, 140, 165), true, "обещание"),
            ("-ҥ", Color32::from_rgb(250, 204, 21), false, "уважительно"),
        ] {
            let mut text = egui::RichText::new(sample).monospace().color(color);
            if italics {
                text = text.italics();
            }
            ui.label(text);
            ui.label(
                egui::RichText::new(meaning)
                    .small()
                    .color(Color32::from_rgb(110, 118, 138)),
            );
        }
    });
}

const INLINE_GAP: f32 = 28.0;
const SPARK_W: f32 = 64.0;

/// Рисует значения переменных справа от строк, как в Quokka / Light Table.
fn paint_inline_values(ui: &egui::Ui, galley: &egui::Galley, origin: egui::Pos2, values: &[InlineValue]) {
    let painter = ui.painter();
    let font = FontId::monospace(FONT_SIZE - 1.0);
    for v in values {
        let Some(row) = galley.rows.get(v.line - 1) else {
            continue;
        };
        let rect = row.rect.translate(origin.to_vec2());
        let mut x = rect.right() + INLINE_GAP;
        let y = rect.center().y;

        let (color, prefix) = match v.tense {
            ValueTense::Completed => (Color32::from_rgb(120, 200, 160), "= "),
            ValueTense::Intent => (Color32::from_rgb(110, 118, 138), "⋯ "),
        };
        let text_rect = painter.text(
            egui::pos2(x, y),
            egui::Align2::LEFT_CENTER,
            format!("{prefix}{}", v.text),
            font.clone(),
            color,
        );
        x = text_rect.right() + 8.0;

        if let Some(spark) = &v.spark {
            let (lo, hi) = spark
                .iter()
                .fold((f64::MAX, f64::MIN), |(a, b), &s| (a.min(s), b.max(s)));
            let span = if hi > lo { hi - lo } else { 1.0 };
            let h = rect.height() * 0.7;
            let n = (spark.len() - 1).max(1) as f32;
            let pts: Vec<egui::Pos2> = spark
                .iter()
                .enumerate()
                .map(|(i, &s)| {
                    egui::pos2(
                        x + i as f32 / n * SPARK_W,
                        y + h / 2.0 - ((s - lo) / span) as f32 * h,
                    )
                })
                .collect();
            painter.add(egui::Shape::line(pts, Stroke::new(1.5_f32, Color32::from_rgb(56, 189, 248))));
            x += SPARK_W + 8.0;
        }

        if v.count > 1 {
            painter.text(
                egui::pos2(x, y),
                egui::Align2::LEFT_CENTER,
                format!("×{}", v.count),
                font.clone(),
                Color32::from_rgb(80, 88, 108),
            );
        }
    }
}

/// Редактор кода с номерами строк, подсветкой и значениями справа. Возвращает `true`, если код изменился.
pub fn code_editor(
    ui: &mut egui::Ui,
    code: &mut String,
    error_line: Option<usize>,
    builtins: &HashSet<String>,
    inline: &[InlineValue],
) -> bool {
    let mut layouter = |ui: &egui::Ui, text: &str, _wrap: f32| {
        ui.fonts(|f| f.layout_job(layout_job(text, error_line, builtins)))
    };
    let lines = code.split('\n').count();
    let margin = egui::Margin::symmetric(6, 6);

    ui.horizontal_top(|ui| {
        ui.spacing_mut().item_spacing.x = 0.0;
        ui.vertical(|ui| {
            ui.add_space(margin.top as f32);
            ui.label(gutter_job(lines, error_line));
        });
        let out = egui::TextEdit::multiline(code)
            .id(code_id())
            .code_editor()
            .frame(false)
            .margin(margin)
            .desired_width(f32::INFINITY)
            .desired_rows(24)
            .layouter(&mut layouter)
            .show(ui);
        paint_inline_values(ui, &out.galley, out.galley_pos, inline);
        out.response.changed()
    })
    .inner
}
