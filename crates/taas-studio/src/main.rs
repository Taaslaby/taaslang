mod audio;
mod editor;
mod plot;
mod runner;
mod scenes;

use std::collections::HashSet;
use std::env;
use std::fs;
use std::time::{Duration, Instant};

use eframe::egui::{self, Color32, FontData, FontDefinitions, FontFamily};
use audio::AudioOut;
use runner::Runner;
use scenes::widgets;
use scenes::doldoc::{
    is_live, EvalResult, RenderData, PRESET_ACTIVATIONS,
    PRESET_ATTENTION, PRESET_LIF, PRESET_SYNTH, PRESET_WAVE,
};

/// Часы живого кода: идут, пока не нажата пауза.
struct LiveClock {
    started: Instant,
    /// Сколько секунд накоплено до последней паузы
    banked: f64,
    playing: bool,
}

impl LiveClock {
    fn new() -> Self {
        Self {
            started: Instant::now(),
            banked: 0.0,
            playing: true,
        }
    }

    fn now(&self) -> f64 {
        if self.playing {
            self.banked + self.started.elapsed().as_secs_f64()
        } else {
            self.banked
        }
    }

    fn toggle(&mut self) {
        self.banked = self.now();
        self.started = Instant::now();
        self.playing = !self.playing;
    }

    fn reset(&mut self) {
        self.banked = 0.0;
        self.started = Instant::now();
    }
}

struct StudioApp {
    code: String,
    result: EvalResult,
    runner: Runner,
    builtins: HashSet<String>,
    auto_run: bool,
    clock: LiveClock,
    audio: AudioOut,
}

impl StudioApp {
    fn new(cc: &eframe::CreationContext<'_>, initial_code: String) -> Self {
        install_sakha_fonts(&cc.egui_ctx);
        let mut style = (*cc.egui_ctx.style()).clone();
        style.visuals = egui::Visuals::dark();
        style.visuals.panel_fill = Color32::from_rgb(18, 20, 28);
        style.visuals.extreme_bg_color = Color32::from_rgb(13, 15, 22);
        cc.egui_ctx.set_style(style);

        let mut runner = Runner::new(cc.egui_ctx.clone());
        runner.submit(&initial_code, 0.0);
        Self {
            code: initial_code,
            result: EvalResult {
                data: RenderData::Empty,
                inline: Vec::new(),
                names: Vec::new(),
                logs: Vec::new(),
                error: None,
                elapsed: Duration::ZERO,
                audio: None,
            },
            runner,
            builtins: taas_vm::builtin_names().into_iter().collect(),
            auto_run: true,
            clock: LiveClock::new(),
            audio: AudioOut::new(),
        }
    }

    fn run_now(&mut self) {
        self.runner.submit(&self.code, self.clock.now());
    }

    fn sound_controls(&mut self, ui: &mut egui::Ui) {
        if let Some(err) = &self.audio.error {
            ui.label(egui::RichText::new("дорҕоон суох").color(Color32::from_rgb(255, 100, 100)))
                .on_hover_text(err);
            ui.separator();
            return;
        }
        if !self.audio.has_sound() {
            return;
        }
        let mut on = self.audio.enabled();
        if ui.checkbox(&mut on, "Дорҕоон").changed() {
            self.audio.set_enabled(on);
        }
        let mut vol = self.audio.volume();
        if ui
            .add(egui::Slider::new(&mut vol, 0.0..=1.0).show_value(false))
            .on_hover_text("Күүһэ (громкость)")
            .changed()
        {
            self.audio.set_volume(vol);
        }
        ui.add(
            egui::ProgressBar::new(self.audio.progress())
                .desired_width(70.0)
                .desired_height(6.0),
        );
        ui.separator();
    }

    fn load(&mut self, code: &str) {
        self.code = code.to_string();
        self.run_now();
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

impl eframe::App for StudioApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        if let Some(res) = self.runner.poll() {
            // Пока код с ошибкой (например, набирается), прежний звук продолжает играть
            if res.error.is_none() {
                self.audio.set_buffer(res.audio.clone());
            }
            self.result = res;
        }
        if self.audio.has_sound() && self.audio.enabled() {
            ctx.request_repaint_after(Duration::from_millis(50));
        }
        let live = is_live(&self.code);
        if live && self.clock.playing {
            // Следующий кадр — как только посчитан предыдущий
            if !self.runner.busy() {
                self.run_now();
            }
            ctx.request_repaint();
        }
        if ctx.input(|i| i.modifiers.ctrl && i.key_pressed(egui::Key::Enter)) {
            self.run_now();
        }
        let mut changed = editor::handle_sakha_shortcuts(ctx, &mut self.code);

        egui::TopBottomPanel::top("top_bar").show(ctx, |ui| {
            ui.horizontal(|ui| {
                ui.heading("Taas Studio");
                ui.separator();
                if ui.button("▶ Ыыт (Ctrl+Enter)").clicked() {
                    self.run_now();
                }
                ui.checkbox(&mut self.auto_run, "Реалтайм");
                if live {
                    ui.separator();
                    let label = if self.clock.playing { "⏸ Тохтот" } else { "▶ Салгаа" };
                    if ui.button(label).clicked() {
                        self.clock.toggle();
                        self.run_now();
                    }
                    if ui.button("⏮").on_hover_text("бириэмэ = 0").clicked() {
                        self.clock.reset();
                        self.run_now();
                    }
                    ui.label(
                        egui::RichText::new(format!("бириэмэ = {:.2} с", self.clock.now()))
                            .monospace()
                            .color(Color32::from_rgb(97, 175, 239)),
                    );
                }
                ui.separator();
                self.sound_controls(ui);
                ui.label("Пресеттар:");
                for (label, preset) in [
                    ("Активациялар", PRESET_ACTIVATIONS),
                    ("Attention", PRESET_ATTENTION),
                    ("Синус-долгун", PRESET_WAVE),
                    ("Спайк нейроннар", PRESET_LIF),
                    ("Дорҕоон", PRESET_SYNTH),
                ] {
                    if ui.button(label).clicked() {
                        self.load(preset);
                    }
                }
            });
        });

        egui::TopBottomPanel::bottom("status_bar").show(ctx, |ui| {
            ui.horizontal(|ui| {
                if self.runner.busy() && !(live && self.clock.playing) {
                    ui.spinner();
                    ui.label("ааҕа турар…");
                } else if let Some(err) = &self.result.error {
                    ui.colored_label(Color32::from_rgb(255, 100, 100), format!("● {err}"));
                } else {
                    ui.colored_label(
                        Color32::from_rgb(0, 255, 140),
                        format!(
                            "● {:.1} мс{}",
                            self.result.elapsed.as_secs_f64() * 1000.0,
                            if live { " на кадр · тыыннаах код" } else { "" }
                        ),
                    );
                }
            });
        });

        egui::SidePanel::left("editor_panel")
            .resizable(true)
            .default_width(640.0)
            .min_width(300.0)
            .show(ctx, |ui| {
                changed |= widgets::widget_panel(ui, &mut self.code);

                changed |= editor::sakha_letter_bar(ui, &mut self.code);
                ui.add_space(2.0);

                let avail_h = (ui.available_height() - 160.0).max(160.0);
                egui::Frame::new()
                    .fill(Color32::from_rgb(13, 15, 22))
                    .corner_radius(6.0)
                    .show(ui, |ui| {
                        egui::ScrollArea::both()
                            .id_salt("code_scroll")
                            .max_height(avail_h)
                            .auto_shrink([false, false])
                            .show(ui, |ui| {
                                let error_line = self.result.error_line();
                                changed |= editor::code_editor(
                                    ui,
                                    &mut self.code,
                                    error_line,
                                    &self.builtins,
                                    &self.result.inline,
                                );
                            });
                    });

                editor::tense_legend(ui);
                ui.add_space(4.0);
                ui.label(egui::RichText::new("Тахсыы").small().color(Color32::from_rgb(130, 140, 165)));
                egui::ScrollArea::vertical()
                    .id_salt("log_scroll")
                    .stick_to_bottom(true)
                    .show(ui, |ui| {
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

        if changed && self.auto_run {
            self.run_now();
        }

        egui::CentralPanel::default().show(ctx, |ui| match &self.result.data {
            RenderData::Curves(curves) => plot::draw_curves(ui, curves, &self.result.names),
            RenderData::Heatmap(mat) => {
                let rect = ui.available_rect_before_wrap();
                let painter = ui.painter_at(rect);
                painter.rect_filled(rect, 6.0, Color32::from_rgb(15, 17, 24));
                plot::draw_heatmap(&painter, rect, mat);
            }
            RenderData::Empty => {
                ui.centered_and_justified(|ui| {
                    ui.label(
                        egui::RichText::new("биэр [...] массивы төннөр — график манна көстүө")
                            .size(16.0)
                            .color(Color32::from_rgb(130, 140, 165)),
                    );
                });
            }
        });
    }
}

fn main() -> eframe::Result<()> {
    let initial_code = env::args()
        .nth(1)
        .and_then(|p| fs::read_to_string(p).ok())
        .unwrap_or_else(|| PRESET_ACTIVATIONS.to_string());

    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1400.0, 820.0])
            .with_title("Taas Studio — Редактор + Реалтайм Рендерер"),
        ..Default::default()
    };

    eframe::run_native(
        "Taas Studio",
        options,
        Box::new(move |cc| Ok(Box::new(StudioApp::new(cc, initial_code)))),
    )
}
