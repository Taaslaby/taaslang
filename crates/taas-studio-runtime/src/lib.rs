use std::fmt::Write as _;
use std::sync::{Arc, Mutex};

use taas_frontend::diagnostic::{Diagnostic, SourceFile};
use taas_frontend::{highlight, HlKind};
use taas_vm::Vm;

pub mod compiled;
mod diagnostics;
pub mod game;
pub mod library;

#[cfg(target_arch = "wasm32")]
mod wasm;

use game::Scene;

// Raster bytes belong to the browser. The VM only forwards opaque project
// IDs: no paths, URLs, filenames, or implied access to the filesystem.
fn is_picture_id(value: &str) -> bool {
    is_asset_id(value, "png_")
}

fn is_asset_id(value: &str, prefix: &str) -> bool {
    value.strip_prefix(prefix).is_some_and(|id| {
        id.len() == 16
            && id
                .bytes()
                .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
    })
}

struct GameSession {
    vm: Vm,
    scene: Arc<Mutex<Scene>>,
    sound: library::Sound,
}

#[derive(Default)]
pub struct StudioRuntime {
    game: Option<GameSession>,
    modules: std::collections::BTreeMap<String, compiled::Module>,
}

impl StudioRuntime {
    pub fn highlight(source: &str) -> String {
        api_highlight(source)
    }

    pub fn run(source: &str) -> String {
        api_run(source, &Default::default())
    }

    pub fn execute(&self, source: &str) -> String {
        api_run(source, &self.modules)
    }

    pub fn install_module(&mut self, bytes: &[u8]) -> String {
        match decode_studio_module(bytes) {
            Ok(module) => {
                let info = module.describe();
                if let Some(old) = self.modules.get(&module.name) {
                    if old.fingerprint() != module.fingerprint() {
                        return module_error("Модуль с таким именем уже установлен");
                    }
                    return info;
                }
                if self.modules.len() >= 8 {
                    return module_error("В Studio можно подключить не более восьми модулей");
                }
                self.modules.insert(module.name.clone(), module);
                info
            }
            Err(error) => format!(r#"{{"ok":false,"error":{}}}"#, json_str(&error)),
        }
    }

    pub fn start(&mut self, source: &str) -> String {
        self.game = None;
        api_game_start(self, source, false)
    }

    pub fn debug_start(&mut self, source: &str) -> String {
        self.game = None;
        api_game_start(self, source, true)
    }

    pub fn step(&mut self, payload: &str) -> String {
        api_game_step(self, payload)
    }

    pub fn stop(&mut self) -> String {
        self.game = None;
        r#"{"ok":true}"#.into()
    }
}
fn render_error(name: &str, src: &str, error: &str, vm: Option<&Vm>) -> String {
    if let Some(diag) = vm.and_then(Vm::last_diagnostic) {
        diag.render()
    } else {
        let source = Arc::new(SourceFile {
            name: name.into(),
            text: src.into(),
        });
        Diagnostic::from_message(source, error).render()
    }
}

fn api_highlight(src: &str) -> String {
    let spans = highlight(src);
    let mut out = String::from("{\"spans\":[");
    for (i, span) in spans.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let kind = match span.kind {
            HlKind::Keyword => "keyword",
            HlKind::Operator => "operator",
            HlKind::Constant => "constant",
            HlKind::Ident => "ident",
            HlKind::Number => "number",
            HlKind::Str => "str",
            HlKind::Comment => "comment",
            HlKind::Punct => "punct",
            HlKind::Completed => "completed",
            HlKind::Intent => "intent",
            HlKind::Error => "error",
        };
        let _ = write!(
            out,
            "{{\"start\":{},\"end\":{},\"kind\":\"{kind}\"}}",
            span.range.start, span.range.end
        );
    }
    out.push_str("]}");
    out
}

fn module_error(error: &str) -> String {
    format!(r#"{{"ok":false,"error":{}}}"#, json_str(error))
}

fn decode_studio_module(bytes: &[u8]) -> Result<compiled::Module, String> {
    compiled::Module::decode(bytes)
}

pub fn inspect_module(bytes: &[u8]) -> String {
    match decode_studio_module(bytes) {
        Ok(module) => module.describe(),
        Err(error) => module_error(&error),
    }
}

fn api_run(src: &str, modules: &std::collections::BTreeMap<String, compiled::Module>) -> String {
    let program = match taas_bytecode::compile_source_named(src, "блоктар.taas") {
        Ok(program) => program,
        Err(error) => {
            let rendered = render_error("блоктар.taas", src, &error, None);
            return format!(
                "{{\"ok\":false,\"output\":[],\"error_output\":[],\"error\":{}}}",
                json_str(&rendered)
            );
        }
    };
    let mut vm = Vm::new(true);
    vm.set_step_limit(Some(100_000));
    if !modules.is_empty() {
        compiled::Module::install_all(&mut vm, modules.values());
    }
    let sound = match library::install(&mut vm) {
        Ok(sound) => sound,
        Err(error) => return module_error(&error),
    };
    sound.attach(match vm.run(program) {
        Ok(_) => format!(
            "{{\"ok\":true,\"output\":{},\"error_output\":{},\"error\":\"\"}}",
            json_str_array(&vm.take_output()),
            json_str_array(&vm.take_error_output())
        ),
        Err(error) => {
            let rendered = render_error("блоктар.taas", src, &error, Some(&vm));
            format!(
                "{{\"ok\":false,\"output\":{},\"error_output\":{},\"error\":{}}}",
                json_str_array(&vm.take_output()),
                json_str_array(&vm.take_error_output()),
                json_str(&rendered)
            )
        }
    })
}

fn api_game_start(state: &mut StudioRuntime, src: &str, debug: bool) -> String {
    let program = match taas_bytecode::compile_source_named(src, "оонньуу.taas") {
        Ok(program) => program,
        Err(error) => {
            let rendered = render_error("оонньуу.taas", src, &error, None);
            return format!("{{\"ok\":false,\"error\":{}}}", json_str(&rendered));
        }
    };
    let mut initial = Scene::new();
    if debug {
        initial.trace = program.source.clone().map(game::trace::Trace::new);
    }
    let scene = Arc::new(Mutex::new(initial));
    let mut vm = Vm::new(true);
    vm.set_step_limit(Some(50_000));
    game::install(&mut vm, &scene);
    if !state.modules.is_empty() {
        compiled::Module::install_all(&mut vm, state.modules.values());
    }
    let sound = match library::install(&mut vm) {
        Ok(sound) => sound,
        Err(error) => return module_error(&error),
    };
    if let Err(error) = game::start(&mut vm, &scene, program) {
        let rendered = render_error("оонньуу.taas", src, &error, Some(&vm));
        return format!(
            "{{\"ok\":false,\"output\":{},\"error_output\":{},\"error\":{}}}",
            json_str_array(&vm.take_output()),
            json_str_array(&vm.take_error_output()),
            json_str(&rendered)
        );
    }
    let (output, errors) = (vm.take_output(), vm.take_error_output());
    let rendered = scene
        .lock()
        .map(|mut s| {
            let has_loop = s.has_loop();
            (has_loop, s.render(&vm, has_loop, &output, &errors))
        })
        .map_err(drop);
    let Ok((has_loop, frame)) = rendered else {
        return r#"{"ok":false,"error":"Сцена недоступна"}"#.into();
    };
    let frame = sound.attach(frame);
    if has_loop {
        state.game = Some(GameSession { vm, scene, sound });
    }
    frame
}

fn percent_decode(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16)?;
            let lo = (bytes[i + 2] as char).to_digit(16)?;
            out.push(((hi << 4) | lo) as u8);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn api_game_step(state: &mut StudioRuntime, payload: &str) -> String {
    let mut parts = payload.split_whitespace();
    let keys = parts
        .next()
        .and_then(|s| s.parse::<u32>().ok())
        .filter(|n| *n <= game::MAX_KEY_MASK)
        .unwrap_or(0);
    let dt = parts
        .next()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|n| n.is_finite() && *n > 0.0 && *n <= 0.25)
        .unwrap_or(0.05);
    // Optional edge-triggered click (an object number), `h=<id>` (HUD button),
    // `a=<percent-encoded answer>` (Ask & Wait) and `p=x,y,down` (pointer).
    let mut click = None;
    let mut hud_click: Option<String> = None;
    let mut answer: Option<String> = None;
    let mut pointer = None;
    for raw in parts {
        if let Some(fields) = raw.strip_prefix("p=") {
            let mut it = fields.split(',');
            let parsed = (|| {
                let x = it.next()?.parse::<f64>().ok().filter(|n| n.is_finite())?;
                let y = it.next()?.parse::<f64>().ok().filter(|n| n.is_finite())?;
                let down = match it.next()? {
                    "0" => false,
                    "1" => true,
                    _ => return None,
                };
                it.next().is_none().then_some((x, y, down))
            })();
            match parsed {
                Some(p) if pointer.is_none() => pointer = Some(p),
                _ => return r#"{"ok":false,"error":"Неверные координаты указателя"}"#.into(),
            }
            continue;
        }
        if let Some(raw_id) = raw.strip_prefix("h=") {
            let decoded = raw_id.replace("%20", " ");
            if !decoded.is_empty() && decoded.len() <= 64 && hud_click.is_none() {
                hud_click = Some(decoded);
                continue;
            }
            return r#"{"ok":false,"error":"Неверное имя кнопки HUD"}"#.into();
        }
        if let Some(raw_ans) = raw.strip_prefix("a=") {
            if raw_ans.len() <= 1024 && answer.is_none() {
                if let Some(decoded) = percent_decode(raw_ans) {
                    answer = Some(decoded);
                    continue;
                }
            }
            return r#"{"ok":false,"error":"Неверный формат ответа"}"#.into();
        }
        match raw.parse::<u32>() {
            Ok(id) if id >= 1 && click.is_none() => click = Some(id),
            _ => return r#"{"ok":false,"error":"Неверный номер объекта"}"#.into(),
        }
    }
    let Some(session) = state.game.as_mut() else {
        return r#"{"ok":false,"error":"Игра не запущена"}"#.into();
    };
    if let (Some((x, y, down)), Ok(mut scene)) = (pointer, session.scene.lock()) {
        scene.set_pointer(x, y, down);
    }
    if let Err(error) = game::tick(
        &mut session.vm,
        &session.scene,
        keys,
        dt,
        click,
        hud_click.as_deref(),
        answer.as_deref(),
    ) {
        let rendered = session
            .vm
            .last_diagnostic()
            .map(|d| d.render())
            .unwrap_or(error);
        let output = session.vm.take_output();
        let error_output = session.vm.take_error_output();
        state.game = None;
        return format!(
            "{{\"ok\":false,\"output\":{},\"error_output\":{},\"error\":{}}}",
            json_str_array(&output),
            json_str_array(&error_output),
            json_str(&rendered)
        );
    }
    let (output, errors) = (session.vm.take_output(), session.vm.take_error_output());
    let (stopped, frame) = match session.scene.lock() {
        Ok(mut scene) => {
            let stopped = scene.stopped;
            let json = session
                .sound
                .attach(scene.render(&session.vm, !stopped, &output, &errors));
            (stopped, json)
        }
        Err(_) => (false, r#"{"ok":false,"error":"Сцена недоступна"}"#.into()),
    };
    if stopped {
        state.game = None;
    }
    frame
}

pub fn json_str(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let _ = write!(out, "\\u{:04x}", c as u32);
            }
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn json_str_array(items: &[String]) -> String {
    let mut out = String::from("[");
    for (i, item) in items.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        out.push_str(&json_str(item));
    }
    out.push(']');
    out
}

#[cfg(test)]
mod pictures {
    use super::*;

    #[test]
    fn games_and_stories_transport_one_opaque_picture_id() {
        let mut rt = StudioRuntime::default();
        let id = "png_01abcdef23456789";
        let game = format!(
            "киллэр \"оонньуу\" о курдук
о.фон(\"{id}\")
үлэ а(dt) {{}}
о.кадр(0, а)"
        );
        assert!(rt
            .start(&game)
            .contains(r#""background":"png_01abcdef23456789""#));
        assert!(rt.step("0 0.04").contains(id));
        let frame = rt.start(&game.replace(id, "default"));
        assert!(frame.contains(r#""ok":true"#) && !frame.contains("background"));
        for bad in [
            "png_1",
            "png_ABCDEF0123456789",
            "../x.png",
            "https://example.invalid/x.png",
            "",
        ] {
            assert!(rt.start(&game.replace(id, bad)).contains(r#""ok":false"#));
        }
        rt.stop();
        assert!(rt.step("0 0.08").contains(r#""ok":false"#));
    }
}
