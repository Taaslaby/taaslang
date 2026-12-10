use eframe::egui::{self, Color32, Pos2, Rect, Vec2};
use egui_plot::{Legend, Line, Plot, PlotPoints};

use crate::theme;

/// Плавное перетекание данных к новому результату: двигаешь ползунок —
/// кривая не прыгает, а догоняет. Если форма данных другая — сразу заменяется.
#[derive(Default)]
pub struct Morph {
    shown: Vec<Vec<f64>>,
}

impl Morph {
    /// Возвращает `true`, пока анимация не закончилась.
    /// `animate = false` — сразу показать цель (живой код и так меняется каждый кадр).
    pub fn update(&mut self, target: &[Vec<f64>], dt: f32, animate: bool) -> bool {
        let same_shape = self.shown.len() == target.len()
            && self.shown.iter().zip(target).all(|(a, b)| a.len() == b.len());
        if !same_shape || !animate {
            self.shown = target.to_vec();
            return false;
        }
        let k = 1.0 - (-dt as f64 * 16.0).exp();
        let mut moving = false;
        for (row, trow) in self.shown.iter_mut().zip(target) {
            for (v, &t) in row.iter_mut().zip(trow) {
                let d = t - *v;
                if d.abs() > 1e-4 * (1.0 + t.abs()) {
                    *v += d * k;
                    moving = true;
                } else {
                    *v = t;
                }
            }
        }
        moving
    }

    pub fn data(&self) -> &[Vec<f64>] {
        &self.shown
    }
}

/// Кривые: колесо — зум, перетаскивание — сдвиг, двойной клик — сброс вида.
pub fn draw_curves(ui: &mut egui::Ui, curves: &[Vec<f64>], names: &[String]) {
    // egui_plot берёт цвет сетки и подписей из цвета текста — приглушаем его
    ui.visuals_mut().override_text_color = Some(theme::DIM);
    Plot::new("taas_curves")
        .legend(Legend::default().background_alpha(0.55))
        .show_background(false)
        .show(ui, |plot_ui| {
            for (ci, pts) in curves.iter().enumerate() {
                let name = names
                    .get(ci)
                    .cloned()
                    .unwrap_or_else(|| format!("{}", ci + 1));
                let points: PlotPoints = pts
                    .iter()
                    .enumerate()
                    .map(|(i, &y)| [i as f64, y])
                    .collect();
                plot_ui.line(
                    Line::new(points)
                        .name(name)
                        .color(theme::CURVES[ci % theme::CURVES.len()])
                        .width(2.0_f32),
                );
            }
        });
}

/// Ночь → ледник → очаг.
fn heat_color(t: f64) -> Color32 {
    let t = t.clamp(0.0, 1.0) as f32;
    let lerp = |a: Color32, b: Color32, k: f32| {
        Color32::from_rgb(
            (a.r() as f32 + (b.r() as f32 - a.r() as f32) * k) as u8,
            (a.g() as f32 + (b.g() as f32 - a.g() as f32) * k) as u8,
            (a.b() as f32 + (b.b() as f32 - a.b() as f32) * k) as u8,
        )
    };
    if t < 0.5 {
        lerp(theme::NIGHT_2, theme::GLACIER, t * 2.0)
    } else {
        lerp(theme::GLACIER, theme::HEARTH, (t - 0.5) * 2.0)
    }
}

pub fn draw_heatmap(painter: &egui::Painter, rect: Rect, mat: &[Vec<f64>]) {
    let rows = mat.len().max(1);
    let cols = mat.first().map(|r| r.len()).unwrap_or(1).max(1);
    let cell = ((rect.width() - 96.0) / cols as f32)
        .min((rect.height() - 96.0) / rows as f32)
        .clamp(36.0, 120.0);
    let origin = Pos2::new(
        rect.center().x - cell * cols as f32 * 0.5,
        rect.center().y - cell * rows as f32 * 0.5,
    );

    for (r, row) in mat.iter().enumerate() {
        for (c, &val) in row.iter().enumerate() {
            let cell_rect = Rect::from_min_size(
                Pos2::new(origin.x + c as f32 * cell, origin.y + r as f32 * cell),
                Vec2::splat(cell - 6.0),
            );
            painter.rect_filled(cell_rect, 10.0, heat_color(val));
            let text = if val > 0.62 { theme::NIGHT_0 } else { theme::ICE };
            painter.text(
                cell_rect.center(),
                egui::Align2::CENTER_CENTER,
                format!("{:.2}", val),
                egui::FontId::monospace(15.0),
                text,
            );
        }
    }
}
