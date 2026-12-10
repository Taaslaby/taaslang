//! «Кыһыҥҥы түүн» — зимняя якутская ночь. Холод для структуры, тепло очага —
//! только для того, что звучит и живёт: запуск, курсор, готовые значения, звук.

use std::fs;

use eframe::egui::{
    self, style::HandleShape, Color32, CornerRadius, FontData, FontDefinitions, FontFamily,
    FontId, Margin, Stroke, TextStyle,
};

/// Полярная ночь — самый глубокий фон.
pub const NIGHT_0: Color32 = Color32::from_rgb(0x0B, 0x0F, 0x1A);
/// Поверхность (всплывающие окна).
pub const NIGHT_1: Color32 = Color32::from_rgb(0x12, 0x18, 0x29);
/// Приподнятое: фон элементов управления.
pub const NIGHT_2: Color32 = Color32::from_rgb(0x1A, 0x22, 0x36);
/// Волосяные линии.
pub const LINE: Color32 = Color32::from_rgb(0x23, 0x2C, 0x44);
/// Иней — второстепенный текст.
pub const FROST: Color32 = Color32::from_rgb(0x7E, 0x8B, 0xA8);
/// Лёд — основной текст.
pub const ICE: Color32 = Color32::from_rgb(0xDD, 0xE6, 0xF3);
/// Ледник — холодный акцент.
pub const GLACIER: Color32 = Color32::from_rgb(0x9D, 0xB4, 0xFF);
/// Очаг — тёплый акцент: то, что звучит.
pub const HEARTH: Color32 = Color32::from_rgb(0xF4, 0xB8, 0x60);
/// Уголь — ошибки.
pub const EMBER: Color32 = Color32::from_rgb(0xF0, 0x7A, 0x6A);
pub const TEAL: Color32 = Color32::from_rgb(0x78, 0xD6, 0xC6);
pub const LILAC: Color32 = Color32::from_rgb(0xC9, 0xA6, 0xFF);
pub const SKY: Color32 = Color32::from_rgb(0x7C, 0xC7, 0xFF);
pub const PEACH: Color32 = Color32::from_rgb(0xE9, 0xB8, 0x8A);
pub const DIM: Color32 = Color32::from_rgb(0x4C, 0x58, 0x78);

/// Цвета кривых на графике, по порядку.
pub const CURVES: [Color32; 5] = [HEARTH, GLACIER, TEAL, LILAC, EMBER];

pub fn display_font(size: f32) -> FontId {
    FontId::new(size, FontFamily::Name("display".into()))
}

fn add_font(fonts: &mut FontDefinitions, name: &str, file: &str, family: FontFamily) {
    if let Ok(bytes) = fs::read(format!("C:/Windows/Fonts/{file}")) {
        fonts
            .font_data
            .insert(name.to_owned(), FontData::from_owned(bytes).into());
        fonts.families.entry(family).or_default().insert(0, name.to_owned());
    }
}

pub fn install(ctx: &egui::Context) {
    let mut fonts = FontDefinitions::default();
    add_font(&mut fonts, "consolas", "consola.ttf", FontFamily::Monospace);
    add_font(&mut fonts, "segoe-semilight", "segoeuisl.ttf", FontFamily::Proportional);
    // Display: Bahnschrift, а если его нет — обычный шрифт интерфейса
    let fallback = fonts.families[&FontFamily::Proportional].clone();
    fonts
        .families
        .insert(FontFamily::Name("display".into()), fallback);
    add_font(&mut fonts, "bahnschrift", "bahnschrift.ttf", FontFamily::Name("display".into()));
    ctx.set_fonts(fonts);

    let mut style = (*ctx.style()).clone();
    style.text_styles = [
        (TextStyle::Small, FontId::proportional(11.5)),
        (TextStyle::Body, FontId::proportional(14.0)),
        (TextStyle::Button, FontId::proportional(14.0)),
        (TextStyle::Heading, display_font(20.0)),
        (TextStyle::Monospace, FontId::monospace(14.0)),
    ]
    .into();

    let v = &mut style.visuals;
    *v = egui::Visuals::dark();
    v.panel_fill = Color32::TRANSPARENT;
    v.window_fill = NIGHT_1;
    v.window_stroke = Stroke::new(1.0_f32, LINE);
    v.window_corner_radius = CornerRadius::same(12);
    v.menu_corner_radius = CornerRadius::same(10);
    v.extreme_bg_color = NIGHT_0;
    v.faint_bg_color = NIGHT_1;
    v.override_text_color = None;
    v.hyperlink_color = GLACIER;
    v.selection.bg_fill = HEARTH.gamma_multiply(0.32);
    v.selection.stroke = Stroke::new(1.0_f32, HEARTH);
    v.text_cursor.stroke = Stroke::new(2.0_f32, HEARTH);
    v.slider_trailing_fill = true;
    v.handle_shape = HandleShape::Circle;
    v.striped = false;
    v.window_shadow.color = Color32::from_black_alpha(90);
    v.popup_shadow.color = Color32::from_black_alpha(90);

    let radius = CornerRadius::same(7);
    let w = &mut v.widgets;
    w.noninteractive.bg_fill = Color32::TRANSPARENT;
    w.noninteractive.weak_bg_fill = Color32::TRANSPARENT;
    w.noninteractive.bg_stroke = Stroke::new(1.0_f32, LINE);
    w.noninteractive.fg_stroke = Stroke::new(1.0_f32, FROST);
    for (state, fill, fg) in [
        (&mut w.inactive, NIGHT_2, ICE),
        (&mut w.hovered, Color32::from_rgb(0x22, 0x2B, 0x42), ICE),
        (&mut w.active, Color32::from_rgb(0x2A, 0x35, 0x50), ICE),
        (&mut w.open, NIGHT_2, ICE),
    ] {
        state.bg_fill = fill;
        state.weak_bg_fill = fill;
        state.bg_stroke = Stroke::NONE;
        state.fg_stroke = Stroke::new(1.0_f32, fg);
        state.corner_radius = radius;
        state.expansion = 0.0;
    }
    w.hovered.bg_stroke = Stroke::new(1.0_f32, GLACIER.gamma_multiply(0.35));

    let s = &mut style.spacing;
    s.item_spacing = egui::vec2(8.0, 7.0);
    s.button_padding = egui::vec2(10.0, 4.0);
    s.interact_size.y = 24.0;
    s.slider_width = 170.0;
    s.window_margin = Margin::same(12);
    s.menu_margin = Margin::same(8);
    ctx.set_style(style);
}
