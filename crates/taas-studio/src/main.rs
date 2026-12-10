mod scenes;

use std::env;
use std::fs;

use eframe::egui::{self, Color32, FontData, FontDefinitions, FontFamily, Pos2, Rect, Stroke, Vec2};
use scenes::doldoc::{
    eval_code, extract_sliders, update_slider_in_code, EvalResult, RenderData, PRESET_ACTIVATIONS,
    PRESET_ATTENTION, PRESET_WAVE,
};

struct StudioApp {
    code: String,
    result: EvalResult,
    auto_run: bool,
    dirty: bool,
}

impl StudioApp {
    fn new(cc: &eframe::CreationContext<'_>, initial_code: String) -> Self {
        install_sakha_fonts(&cc.egui_ctx);
        let mut style = (*cc.egui_ctx.style()).clone();
        style.visuals = egui::Visuals::dark();
        style.visuals.panel_fill = Color32::from_rgb(18, 20, 28);
        style.visuals.extreme_bg_color = Color32::from_rgb(13, 15, 22);
        cc.egui_ctx.set_style(style);

        let result = eval_code(&initial_code);
        Self {
            code: initial_code,
            result,
            auto_run: true,
            dirty: false,
        }
    }

    fn run_now(&mut self) {
        self.result = eval_code(&self.code);
        self.dirty = false;
    }
}

fn install_sakha_fonts(ctx: &egui::Context) {
    let mut fonts = FontDefinitions::default();
    if let Ok(bytes) = fs::read("C:/Windows/Fonts/consola.ttf") {
        fonts
            .font_data
            .insert("consolas".to_owned(), FontData::from_owned(bytes).into());
        fonts
            .families
            .entry(FontFamily::Monospace)
            .or_default()
            .insert(0, "consolas".to_owned());
    }
    if let Ok(bytes) = fs::read("C:/Windows/Fonts/segoeui.ttf") {
        fonts
            .font_data
            .insert("segoeui".to_owned(), FontData::from_owned(bytes).into());
        fonts
            .families
            .entry(FontFamily::Proportional)
            .or_default()
            .insert(0, "segoeui".to_owned());
    }
    ctx.set_fonts(fonts);
}

fn heat_color(t: f64) -> Color32 {
    let t = t.clamp(0.0, 1.0);
    if t < 0.5 {
        let k = t * 2.0;
        Color32::from_rgb(
            (24.0 + k * 36.0) as u8,
            (36.0 + k * 140.0) as u8,
            (96.0 + k * 148.0) as u8,
        )
    } else {
        let k = (t - 0.5) * 2.0;
        Color32::from_rgb(
            (60.0 + k * 195.0) as u8,
            (176.0 + k * 66.0) as u8,
            (244.0 - k * 180.0) as u8,
        )
    }
}

impl eframe::App for StudioApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        if ctx.input(|i| i.modifiers.ctrl && i.key_pressed(egui::Key::Enter)) {
            self.run_now();
        }

        egui::TopBottomPanel::top("top_bar").show(ctx, |ui| {
            ui.horizontal(|ui| {
                ui.heading("Taas Studio");
                ui.separator();
                if ui.button("▶ Ыыт (Ctrl+Enter)").clicked() {
                    self.run_now();
                }
                ui.checkbox(&mut self.auto_run, "Реалтайм");
                ui.separator();
                ui.label("Пресеттар:");
                if ui.button("Активациялар").clicked() {
                    self.code = PRESET_ACTIVATIONS.to_string();
                    self.run_now();
                }
                if ui.button("Attention").clicked() {
                    self.code = PRESET_ATTENTION.to_string();
                    self.run_now();
                }
                if ui.button("Синус-долгун").clicked() {
                    self.code = PRESET_WAVE.to_string();
                    self.run_now();
                }
            });
        });

        egui::SidePanel::left("editor_panel")
            .resizable(true)
            .default_width(480.0)
            .min_width(300.0)
            .show(ctx, |ui| {
                let sliders = extract_sliders(&self.code);
                if !sliders.is_empty() {
                    egui::Frame::group(ui.style())
                        .fill(Color32::from_rgb(24, 28, 40))
                        .show(ui, |ui| {
                            ui.label(
                                egui::RichText::new("Код иһинээҕи слайдердар (DolDoc)").strong(),
                            );
                            for sl in &sliders {
                                let mut val = sl.value;
                                ui.horizontal(|ui| {
                                    ui.label(
                                        egui::RichText::new(&sl.name)
                                            .monospace()
                                            .color(Color32::from_rgb(120, 210, 255)),
                                    );
                                    let resp = ui.add(
                                        egui::Slider::new(&mut val, sl.min..=sl.max)
                                            .fixed_decimals(2),
                                    );
                                    if resp.changed() {
                                        update_slider_in_code(&mut self.code, sl, val);
                                        self.dirty = true;
                                    }
                                });
                            }
                        });
                    ui.add_space(6.0);
                }

                let avail_h = (ui.available_height() - 120.0).max(160.0);
                egui::ScrollArea::vertical()
                    .max_height(avail_h)
                    .show(ui, |ui| {
                        let resp = ui.add(
                            egui::TextEdit::multiline(&mut self.code)
                                .font(egui::TextStyle::Monospace)
                                .code_editor()
                                .desired_width(f32::INFINITY)
                                .desired_rows(22),
                        );
                        if resp.changed() {
                            self.dirty = true;
                        }
                    });

                ui.add_space(6.0);
                ui.separator();

                egui::ScrollArea::vertical().show(ui, |ui| {
                    if let Some(err) = &self.result.error {
                        ui.colored_label(Color32::from_rgb(255, 100, 100), err);
                    }
                    for line in &self.result.logs {
                        ui.label(
                            egui::RichText::new(line)
                                .monospace()
                                .color(Color32::from_rgb(150, 240, 180)),
                        );
                    }
                });
            });

        if self.dirty && self.auto_run {
            self.run_now();
        }

        egui::CentralPanel::default().show(ctx, |ui| {
            let (rect, _resp) = ui.allocate_exact_size(ui.available_size(), egui::Sense::hover());
            let painter = ui.painter_at(rect);
            painter.rect_filled(rect, 6.0, Color32::from_rgb(15, 17, 24));

            match &self.result.data {
                RenderData::Curves(curves) => {
                    draw_curves(&painter, rect, curves);
                }
                RenderData::Heatmap(mat) => {
                    draw_heatmap(&painter, rect, mat);
                }
                RenderData::Empty => {
                    painter.text(
                        rect.center(),
                        egui::Align2::CENTER_CENTER,
                        "биэр [...] массивы төннөр — график манна көстүө",
                        egui::FontId::proportional(16.0),
                        Color32::from_rgb(130, 140, 165),
                    );
                }
            }
        });
    }
}

fn draw_curves(painter: &egui::Painter, rect: Rect, curves: &[Vec<f64>]) {
    let pad = 28.0;
    let plot = rect.shrink(pad);
    let mid_y = plot.center().y;
    let mid_x = plot.center().x;

    let grid_col = Color32::from_rgb(30, 34, 48);
    for i in 0..=8 {
        let t = i as f32 / 8.0;
        let x = plot.left() + t * plot.width();
        let y = plot.top() + t * plot.height();
        painter.line_segment(
            [Pos2::new(x, plot.top()), Pos2::new(x, plot.bottom())],
            Stroke::new(1.0, grid_col),
        );
        painter.line_segment(
            [Pos2::new(plot.left(), y), Pos2::new(plot.right(), y)],
            Stroke::new(1.0, grid_col),
        );
    }

    let axis_col = Color32::from_rgb(75, 85, 110);
    painter.line_segment(
        [Pos2::new(plot.left(), mid_y), Pos2::new(plot.right(), mid_y)],
        Stroke::new(1.5, axis_col),
    );
    painter.line_segment(
        [Pos2::new(mid_x, plot.top()), Pos2::new(mid_x, plot.bottom())],
        Stroke::new(1.5, axis_col),
    );

    let palette = [
        Color32::from_rgb(0, 255, 140),
        Color32::from_rgb(255, 65, 130),
        Color32::from_rgb(56, 189, 248),
        Color32::from_rgb(250, 204, 21),
    ];

    let scale_y = plot.height() * 0.42;
    for (ci, pts) in curves.iter().enumerate() {
        if pts.len() < 2 {
            continue;
        }
        let col = palette[ci % palette.len()];
        let n = (pts.len() - 1) as f32;
        let screen_pts: Vec<Pos2> = pts
            .iter()
            .enumerate()
            .map(|(i, &v)| {
                let x = plot.left() + (i as f32 / n) * plot.width();
                let y = mid_y - (v as f32) * scale_y;
                Pos2::new(x, y)
            })
            .collect();
        painter.add(egui::Shape::line(screen_pts, Stroke::new(2.5, col)));
    }
}

fn draw_heatmap(painter: &egui::Painter, rect: Rect, mat: &[Vec<f64>]) {
    let rows = mat.len().max(1);
    let cols = mat.first().map(|r| r.len()).unwrap_or(1).max(1);
    let cell = ((rect.width() - 80.0) / cols as f32)
        .min((rect.height() - 80.0) / rows as f32)
        .max(36.0);
    let total_w = cell * cols as f32;
    let total_h = cell * rows as f32;
    let origin = Pos2::new(
        rect.center().x - total_w * 0.5,
        rect.center().y - total_h * 0.5,
    );

    for (r, row) in mat.iter().enumerate() {
        for (c, &val) in row.iter().enumerate() {
            let cell_rect = Rect::from_min_size(
                Pos2::new(origin.x + c as f32 * cell, origin.y + r as f32 * cell),
                Vec2::splat(cell - 4.0),
            );
            painter.rect_filled(cell_rect, 6.0, heat_color(val));
            painter.text(
                cell_rect.center(),
                egui::Align2::CENTER_CENTER,
                format!("{:.2}", val),
                egui::FontId::monospace(18.0),
                Color32::WHITE,
            );
        }
    }
}

fn main() -> eframe::Result<()> {
    let initial_code = env::args()
        .nth(1)
        .and_then(|p| fs::read_to_string(p).ok())
        .unwrap_or_else(|| PRESET_ACTIVATIONS.to_string());

    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1180.0, 700.0])
            .with_title("Taas Studio — Редактор + Реалтайм Рендерер"),
        ..Default::default()
    };

    eframe::run_native(
        "Taas Studio",
        options,
        Box::new(move |cc| Ok(Box::new(StudioApp::new(cc, initial_code)))),
    )
}
