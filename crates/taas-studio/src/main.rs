mod audio;
mod editor;
mod plot;
mod runner;
mod scenes;
mod shader;
mod theme;

use std::collections::HashSet;
use std::env;
use std::fs;
use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use audio::AudioOut;
use eframe::egui::{self, Align, Align2, Color32, Layout, RichText, Stroke};
use eframe::glow;
use runner::Runner;
use scenes::doldoc::{
    is_live, EvalResult, RenderData, PRESET_ACTIVATIONS, PRESET_ATTENTION, PRESET_LIF,
    PRESET_SYNTH, PRESET_WAVE,
};
use scenes::widgets;
use shader::{Shaders, VoiceParams, WAVE_POINTS};

const PRESETS: [(&str, &str); 5] = [
    ("Активациялар", PRESET_ACTIVATIONS),
    ("Attention", PRESET_ATTENTION),
    ("Синус-долгун", PRESET_WAVE),
    ("Спайк нейроннар", PRESET_LIF),
    ("Дорҕоон", PRESET_SYNTH),
];

const VOICE_HEIGHT: f32 = 64.0;
const CONSOLE_HEIGHT: f32 = 170.0;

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
    doc_name: String,
    result: EvalResult,
    runner: Runner,
    builtins: HashSet<String>,
    auto_run: bool,
    clock: LiveClock,
    audio: AudioOut,
    shaders: Option<Arc<Mutex<Shaders>>>,
    morph: plot::Morph,
    console_open: bool,
    /// Когда пришёл последний результат — для вспышки статуса и импульса голоса
    last_result: Instant,
    started: Instant,
    last_frame: Instant,
}

impl StudioApp {
    fn new(cc: &eframe::CreationContext<'_>, initial_code: String, doc_name: String) -> Self {
        theme::install(&cc.egui_ctx);
        let shaders = cc.gl.as_ref().and_then(|gl| match Shaders::new(gl) {
            Ok(s) => Some(Arc::new(Mutex::new(s))),
            Err(e) => {
                eprintln!("шейдер: {e}");
                None
            }
        });

        let mut runner = Runner::new(cc.egui_ctx.clone());
        runner.submit(&initial_code, 0.0);
        Self {
            code: initial_code,
            doc_name,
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
            shaders,
            morph: plot::Morph::default(),
            console_open: false,
            last_result: Instant::now(),
            started: Instant::now(),
            last_frame: Instant::now(),
        }
    }

    fn run_now(&mut self) {
        self.runner.submit(&self.code, self.clock.now());
    }

    fn load(&mut self, name: &str, code: &str) {
        self.doc_name = name.to_string();
        self.code = code.to_string();
        self.clock.reset();
        self.run_now();
    }

    fn time(&self) -> f32 {
        self.started.elapsed().as_secs_f32()
    }

    fn top_bar(&mut self, ui: &mut egui::Ui, live: bool) {
        ui.horizontal_centered(|ui| {
            ui.add_space(6.0);
            ui.label(
                RichText::new("taas")
                    .font(theme::display_font(22.0))
                    .extra_letter_spacing(1.2)
                    .color(theme::ICE),
            );
            ui.add_space(14.0);

            let mut chosen = None;
            egui::ComboBox::from_id_salt("presets")
                .selected_text(RichText::new(&self.doc_name).color(theme::FROST))
                .width(170.0)
                .show_ui(ui, |ui| {
                    for (name, code) in PRESETS {
                        if ui.selectable_label(self.doc_name == name, name).clicked() {
                            chosen = Some((name, code));
                        }
                    }
                });
            if let Some((name, code)) = chosen {
                self.load(name, code);
            }

            ui.add_space(10.0);
            let run = egui::Button::new(RichText::new("▶  ыыт").color(theme::HEARTH))
                .fill(theme::HEARTH.gamma_multiply(0.10));
            if ui.add(run).on_hover_text("Ctrl+Enter").clicked() {
                self.run_now();
            }
            ui.checkbox(&mut self.auto_run, RichText::new("реалтайм").color(theme::FROST));

            if live {
                ui.add_space(8.0);
                let label = if self.clock.playing { "⏸" } else { "▶" };
                if ui.button(label).on_hover_text("тохтот / салгаа").clicked() {
                    self.clock.toggle();
                    self.run_now();
                }
                if ui.button("⏮").on_hover_text("бириэмэ = 0").clicked() {
                    self.clock.reset();
                    self.run_now();
                }
                ui.label(
                    RichText::new(format!("{:>6.2} с", self.clock.now()))
                        .monospace()
                        .color(theme::GLACIER),
                );
            }

            ui.with_layout(Layout::right_to_left(Align::Center), |ui| {
                ui.add_space(8.0);
                self.sound_controls(ui);
            });
        });
    }

    fn sound_controls(&mut self, ui: &mut egui::Ui) {
        if let Some(err) = &self.audio.error {
            ui.label(RichText::new("дорҕоон суох").color(theme::EMBER))
                .on_hover_text(err);
            return;
        }
        if !self.audio.has_sound() {
            return;
        }
        let mut vol = self.audio.volume();
        if ui
            .add(egui::Slider::new(&mut vol, 0.0..=1.0).show_value(false))
            .on_hover_text("күүһэ")
            .changed()
        {
            self.audio.set_volume(vol);
        }
        let mut on = self.audio.enabled();
        let label = RichText::new("дорҕоон").color(if on { theme::HEARTH } else { theme::DIM });
        if ui.toggle_value(&mut on, label).changed() {
            self.audio.set_enabled(on);
        }
    }

    /// Нижняя полоса: «голос программы» + статус.
    fn voice_strip(&mut self, ui: &mut egui::Ui, live: bool) {
        let rect = ui.available_rect_before_wrap();
        let ctx = ui.ctx().clone();
        let has_error = self.result.error.is_some();
        let error = ctx.animate_bool_with_time(egui::Id::new("voice_err"), has_error, 0.35);
        let sound_on = self.audio.has_sound() && self.audio.enabled();
        let sound = ctx.animate_bool_with_time(egui::Id::new("voice_snd"), sound_on, 0.6);
        let live_k = ctx.animate_bool_with_time(
            egui::Id::new("voice_live"),
            live && self.clock.playing,
            0.6,
        );
        let pulse = self.last_result.elapsed().as_secs_f32().min(10.0);

        let voice_rect = egui::Rect::from_min_max(
            rect.min + egui::vec2(16.0, 6.0),
            egui::pos2(rect.right() - 430.0, rect.bottom() - 6.0),
        );
        if let Some(shaders) = &self.shaders {
            let params = VoiceParams {
                wave: self.audio.snapshot(WAVE_POINTS, 6),
                sound,
                pulse,
                error,
                live: live_k,
            };
            ui.painter()
                .add(shader::voice(shaders.clone(), voice_rect, self.time(), params));
        } else {
            ui.painter().line_segment(
                [voice_rect.left_center(), voice_rect.right_center()],
                Stroke::new(1.0_f32, theme::LINE),
            );
        }

        // Статус справа: точка вспыхивает на каждом пересчёте
        let flash = (-pulse * 4.0).exp();
        let dot_center = egui::pos2(rect.right() - 410.0, rect.center().y);
        let (dot_color, text, text_color) = if let Some(err) = &self.result.error {
            (theme::EMBER, err.clone(), theme::EMBER)
        } else {
            let ms = self.result.elapsed.as_secs_f64() * 1000.0;
            let what = if live { "на кадр" } else { "" };
            (theme::HEARTH, format!("{ms:.1} мс {what}"), theme::FROST)
        };
        ui.painter()
            .circle_filled(dot_center, 3.5 + 3.0 * flash, dot_color.gamma_multiply(0.25 * flash));
        ui.painter().circle_filled(dot_center, 3.5, dot_color);

        let status_rect = egui::Rect::from_min_max(
            egui::pos2(dot_center.x + 12.0, rect.top()),
            egui::pos2(rect.right() - 92.0, rect.bottom()),
        );
        // Длинная ошибка обрезается «…», целиком — во всплывающей подсказке
        ui.allocate_new_ui(
            egui::UiBuilder::new()
                .max_rect(status_rect)
                .layout(Layout::left_to_right(Align::Center)),
            |ui| {
                ui.add(egui::Label::new(RichText::new(text).size(12.5).color(text_color)).truncate());
            },
        );

        let btn_rect = egui::Rect::from_center_size(
            egui::pos2(rect.right() - 50.0, rect.center().y),
            egui::vec2(80.0, 26.0),
        );
        let n_logs = self.result.logs.len();
        let label = if n_logs > 0 {
            format!("тахсыы {n_logs}")
        } else {
            "тахсыы".to_string()
        };
        let resp = ui.put(
            btn_rect,
            egui::Button::new(RichText::new(label).small().color(theme::FROST)).frame(false),
        );
        if resp.on_hover_text("консоль").clicked() {
            self.console_open = !self.console_open;
        }
    }

    fn console(&self, ui: &mut egui::Ui) {
        egui::ScrollArea::vertical()
            .id_salt("log_scroll")
            .stick_to_bottom(true)
            .auto_shrink([false, false])
            .show(ui, |ui| {
                ui.add_space(4.0);
                if let Some(err) = &self.result.error {
                    ui.label(RichText::new(err).monospace().color(theme::EMBER));
                }
                for line in &self.result.logs {
                    ui.label(RichText::new(line).monospace().color(theme::ICE));
                }
                if self.result.logs.is_empty() && self.result.error.is_none() {
                    ui.label(
                        RichText::new("суруй(...) — манна тахсыа")
                            .italics()
                            .color(theme::DIM),
                    );
                }
            });
    }

    fn editor_panel(&mut self, ui: &mut egui::Ui) -> bool {
        let mut changed = widgets::widget_panel(ui, &mut self.code);

        ui.horizontal(|ui| {
            ui.add_space(14.0);
            changed |= editor::sakha_letter_bar(ui, &mut self.code);
        });

        let err_k = ui.ctx().animate_bool_with_time(
            egui::Id::new("editor_err"),
            self.result.error.is_some(),
            0.3,
        );
        let avail_h = (ui.available_height() - 46.0).max(160.0);
        egui::Frame::new()
            .fill(Color32::from_rgba_unmultiplied(4, 7, 14, 120))
            .stroke(Stroke::new(1.0_f32, theme::EMBER.gamma_multiply(0.35 * err_k)))
            .corner_radius(12.0)
            .inner_margin(egui::Margin::symmetric(6, 8))
            .outer_margin(egui::Margin::symmetric(8, 0))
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
        ui.add_space(6.0);
        ui.horizontal(|ui| {
            ui.add_space(16.0);
            editor::tense_legend(ui);
        });
        changed
    }

    fn canvas(&mut self, ui: &mut egui::Ui, dt: f32, live: bool) {
        let target = match &self.result.data {
            RenderData::Curves(c) | RenderData::Heatmap(c) => c.as_slice(),
            RenderData::Empty => &[],
        };
        if self.morph.update(target, dt, !live) {
            ui.ctx().request_repaint();
        }
        match &self.result.data {
            RenderData::Curves(_) => plot::draw_curves(ui, self.morph.data(), &self.result.names),
            RenderData::Heatmap(_) => {
                let rect = ui.available_rect_before_wrap();
                plot::draw_heatmap(&ui.painter_at(rect), rect, self.morph.data());
            }
            RenderData::Empty => {
                let rect = ui.available_rect_before_wrap();
                let p = ui.painter_at(rect);
                p.text(
                    rect.center() - egui::vec2(0.0, 14.0),
                    Align2::CENTER_CENTER,
                    "биэр [ … ]",
                    theme::display_font(30.0),
                    theme::LINE,
                );
                p.text(
                    rect.center() + egui::vec2(0.0, 18.0),
                    Align2::CENTER_CENTER,
                    "массивы төннөр — график манна тахсыа",
                    egui::FontId::proportional(13.0),
                    theme::DIM,
                );
            }
        }
    }
}

impl eframe::App for StudioApp {
    fn update(&mut self, ctx: &egui::Context, _frame: &mut eframe::Frame) {
        let now = Instant::now();
        let dt = now.duration_since(self.last_frame).as_secs_f32().min(0.1);
        self.last_frame = now;

        if let Some(res) = self.runner.poll() {
            // Пока код с ошибкой (например, набирается), прежний звук продолжает играть
            if res.error.is_none() {
                self.audio.set_buffer(res.audio.clone());
            }
            self.result = res;
            self.last_result = Instant::now();
        }
        let live = is_live(&self.code);
        if live && self.clock.playing {
            // Следующий кадр — как только посчитан предыдущий
            if !self.runner.busy() {
                self.run_now();
            }
            ctx.request_repaint();
        }
        // «Голос» и фон живут всегда; в покое хватит ~30 кадров в секунду
        let busy = (self.audio.has_sound() && self.audio.enabled())
            || self.last_result.elapsed() < Duration::from_secs(2);
        ctx.request_repaint_after(Duration::from_millis(if busy { 16 } else { 33 }));

        if ctx.input(|i| i.modifiers.ctrl && i.key_pressed(egui::Key::Enter)) {
            self.run_now();
        }
        let mut changed = editor::handle_sakha_shortcuts(ctx, &mut self.code);

        // Фон-шейдер под всеми панелями
        let screen = ctx.screen_rect();
        let bg = ctx.layer_painter(egui::LayerId::background());
        match &self.shaders {
            Some(s) => {
                bg.add(shader::backdrop(s.clone(), screen, self.time()));
            }
            None => {
                bg.rect_filled(screen, 0.0, theme::NIGHT_0);
            }
        }

        egui::TopBottomPanel::top("top_bar")
            .exact_height(52.0)
            .show_separator_line(false)
            .frame(egui::Frame::new().inner_margin(egui::Margin::symmetric(10, 0)))
            .show(ctx, |ui| self.top_bar(ui, live));

        egui::TopBottomPanel::bottom("voice")
            .exact_height(VOICE_HEIGHT)
            .show_separator_line(false)
            .frame(egui::Frame::new())
            .show(ctx, |ui| self.voice_strip(ui, live));

        let open = ctx.animate_bool_with_time(egui::Id::new("console"), self.console_open, 0.22);
        if open > 0.0 {
            egui::TopBottomPanel::bottom("console")
                .exact_height(CONSOLE_HEIGHT * open)
                .show_separator_line(false)
                .frame(
                    egui::Frame::new()
                        .fill(theme::NIGHT_0.gamma_multiply(0.55 * open))
                        .inner_margin(egui::Margin::symmetric(20, 6)),
                )
                .show(ctx, |ui| {
                    ui.set_opacity(open);
                    self.console(ui);
                });
        }

        egui::SidePanel::left("editor_panel")
            .resizable(true)
            .default_width(640.0)
            .min_width(320.0)
            .show_separator_line(true)
            .frame(egui::Frame::new().inner_margin(egui::Margin::symmetric(4, 6)))
            .show(ctx, |ui| changed |= self.editor_panel(ui));

        if changed && self.auto_run {
            self.run_now();
        }

        egui::CentralPanel::default()
            .frame(egui::Frame::new().inner_margin(egui::Margin::symmetric(14, 8)))
            .show(ctx, |ui| self.canvas(ui, dt, live));
    }

    fn on_exit(&mut self, gl: Option<&glow::Context>) {
        if let (Some(gl), Some(s)) = (gl, &self.shaders) {
            s.lock().unwrap().destroy(gl);
        }
    }
}

fn main() -> eframe::Result<()> {
    let path = env::args().nth(1);
    let (initial_code, doc_name) = match path.as_deref().and_then(|p| fs::read_to_string(p).ok().map(|c| (p, c))) {
        Some((p, code)) => {
            let name = Path::new(p)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| p.to_string());
            (code, name)
        }
        None => (PRESET_ACTIVATIONS.to_string(), PRESETS[0].0.to_string()),
    };

    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1400.0, 840.0])
            .with_min_inner_size([900.0, 560.0])
            .with_title("taas studio"),
        renderer: eframe::Renderer::Glow,
        multisampling: 4,
        ..Default::default()
    };

    eframe::run_native(
        "taas studio",
        options,
        Box::new(move |cc| Ok(Box::new(StudioApp::new(cc, initial_code, doc_name)))),
    )
}
