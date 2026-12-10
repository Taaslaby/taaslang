use eframe::egui::{self, Color32, Pos2, Rect, Vec2};
use egui_plot::{Legend, Line, Plot, PlotPoints};

const PALETTE: [Color32; 4] = [
    Color32::from_rgb(0, 255, 140),
    Color32::from_rgb(255, 65, 130),
    Color32::from_rgb(56, 189, 248),
    Color32::from_rgb(250, 204, 21),
];

/// Кривые: колесо — зум, перетаскивание — сдвиг, двойной клик — сброс вида.
pub fn draw_curves(ui: &mut egui::Ui, curves: &[Vec<f64>], names: &[String]) {
    Plot::new("taas_curves")
        .legend(Legend::default())
        .x_axis_label("индекс")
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
                        .color(PALETTE[ci % PALETTE.len()])
                        .width(2.5_f32),
                );
            }
        });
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

pub fn draw_heatmap(painter: &egui::Painter, rect: Rect, mat: &[Vec<f64>]) {
    let rows = mat.len().max(1);
    let cols = mat.first().map(|r| r.len()).unwrap_or(1).max(1);
    let cell = ((rect.width() - 80.0) / cols as f32)
        .min((rect.height() - 80.0) / rows as f32)
        .max(36.0);
    let origin = Pos2::new(
        rect.center().x - cell * cols as f32 * 0.5,
        rect.center().y - cell * rows as f32 * 0.5,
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
