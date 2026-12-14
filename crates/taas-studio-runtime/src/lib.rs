use std::fmt::Write as _;
use std::sync::{Arc, Mutex};

use taas_bytecode::value::Value;
use taas_frontend::diagnostic::{Diagnostic, SourceFile};
use taas_frontend::{highlight, HlKind};
use taas_vm::Vm;

pub mod compiled;
mod diagnostics;
pub mod game;
pub mod story;

#[cfg(target_arch = "wasm32")]
mod wasm;

use game::Scene;

// Raster bytes belong to the browser. The VM only forwards opaque project
// IDs: no paths, URLs, filenames, or implied access to the filesystem.
fn is_picture_id(value: &str) -> bool {
    value.strip_prefix("png_").is_some_and(|id| {
        id.len() == 16
            && id
                .bytes()
                .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
    })
}

struct GameSession {
    vm: Vm,
    scene: Arc<Mutex<Scene>>,
    callback: Option<Value>,
}

#[derive(Default)]
pub struct StudioRuntime {
    game: Option<GameSession>,
    story: Option<story::Story>,
    story_turn: u64,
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
        self.story = None;
        api_game_start(self, source)
    }

    pub fn step(&mut self, payload: &str) -> String {
        api_game_step(self, payload)
    }

    pub fn stop(&mut self) -> String {
        self.game = None;
        self.story = None;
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
    let module = compiled::Module::decode(bytes)?;
    if module.name == "кэпсээн" {
        return Err("Имя «кэпсээн» занято встроенным модулем Studio".into());
    }
    Ok(module)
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
    match vm.run(program) {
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
    }
}

fn api_game_start(state: &mut StudioRuntime, src: &str) -> String {
    let program = match taas_bytecode::compile_source_named(src, "оонньуу.taas") {
        Ok(program) => program,
        Err(error) => {
            let rendered = render_error("оонньуу.taas", src, &error, None);
            return format!("{{\"ok\":false,\"error\":{}}}", json_str(&rendered));
        }
    };
    let scene = Arc::new(Mutex::new(Scene::new()));
    let mut vm = Vm::new(true);
    vm.set_step_limit(Some(50_000));
    game::install(&mut vm, &scene);
    if !state.modules.is_empty() {
        compiled::Module::install_all(&mut vm, state.modules.values());
    }
    if let Err(error) = vm
        .run(program)
        .and_then(|_| game::handlers::begin(&mut vm, &scene))
    {
        let rendered = render_error("оонньуу.taas", src, &error, Some(&vm));
        return format!(
            "{{\"ok\":false,\"output\":{},\"error_output\":{},\"error\":{}}}",
            json_str_array(&vm.take_output()),
            json_str_array(&vm.take_error_output()),
            json_str(&rendered)
        );
    }
    let output = vm.take_output();
    let error_output = vm.take_error_output();
    let callback = game::callback(&vm);
    let has_loop = game::has_loop(&scene, &callback);
    let frame = format_game_frame(&scene, has_loop, &output, &error_output);
    state.game = has_loop.then_some(GameSession {
        vm,
        scene,
        callback,
    });
    frame
}

fn api_game_step(state: &mut StudioRuntime, payload: &str) -> String {
    let mut parts = payload.split_whitespace();
    let keys = parts
        .next()
        .and_then(|s| s.parse::<u8>().ok())
        .filter(|n| *n <= 15)
        .unwrap_or(0);
    let dt = parts
        .next()
        .and_then(|s| s.parse::<f64>().ok())
        .filter(|n| n.is_finite() && *n > 0.0 && *n <= 0.25)
        .unwrap_or(0.05);

    // Optional edge-triggered input for this step only. A missing third
    // field is the original keyboard-only protocol, never a repeated click.
    let click = match parts.next() {
        None => None,
        Some(raw) => match raw.parse::<u8>() {
            Ok(id @ 0..=16) if parts.next().is_none() => Some(id),
            _ => return r#"{"ok":false,"error":"Неверный номер спрайта"}"#.into(),
        },
    };
    let Some(session) = state.game.as_mut() else {
        return r#"{"ok":false,"error":"Игра не запущена"}"#.into();
    };
    if let Err(error) = game::tick(
        &mut session.vm,
        &session.scene,
        session.callback.as_ref(),
        keys,
        dt,
        click,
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
    let output = session.vm.take_output();
    let error_output = session.vm.take_error_output();
    format_game_frame(&session.scene, true, &output, &error_output)
}

fn format_game_frame(
    scene: &Arc<Mutex<Scene>>,
    has_loop: bool,
    output: &[String],
    error_output: &[String],
) -> String {
    let Ok(mut s) = scene.lock() else {
        return r#"{"ok":false,"error":"Сцена недоступна"}"#.into();
    };
    let sounds: Vec<String> = std::mem::take(&mut s.sounds);
    let w = &s.world;
    let mut camera = w.camera();
    if !s.events.hero {
        // Reserved x/y for the old line protocol are not a camera target.
        camera.x = 0.0;
        camera.y = 0.0;
    }
    let mut coins_json = String::from("[");
    for (i, coin) in w.coins.iter().enumerate() {
        if i > 0 {
            coins_json.push(',');
        }
        let _ = write!(
            coins_json,
            "{{\"x\":{},\"y\":{},\"collected\":{}}}",
            coin.x, coin.y, coin.collected
        );
    }
    coins_json.push(']');
    let mut visuals = s.background.as_deref().map_or_else(String::new, |id| {
        format!(r#""background":{},"#, json_str(id))
    });
    s.append_actor_metadata(&mut visuals);
    if !w.terrain.platforms.is_empty() {
        visuals.push_str(r#""platforms":["#);
        for (i, p) in w.terrain.platforms.iter().enumerate() {
            if i != 0 {
                visuals.push(',');
            }
            let _ = write!(
                visuals,
                r#"{{"x":{},"y":{},"width":{},"height":{}}}"#,
                p.x, p.y, p.width, p.height
            );
        }
        visuals.push_str("],");
    }
    if !sounds.is_empty() {
        let _ = write!(visuals, r#""sounds":{},"#, json_str_array(&sounds));
    }
    if let Some(id) = &s.costume {
        let _ = write!(visuals, r#""costume":{},"#, json_str(id));
    }
    if !s.sprites.is_empty() {
        visuals.push_str(r#""sprites":["#);
        for (i, sprite) in s.sprites.iter().enumerate() {
            if i != 0 {
                visuals.push(',');
            }
            let _ = write!(
                visuals,
                r#"{{"id":{},"asset":{},"x":{},"y":{}"#,
                sprite.id,
                json_str(&sprite.asset),
                sprite.body.x,
                sprite.body.y
            );
            if sprite.body.gravity > 0.0 {
                let b = &sprite.body;
                let _ = write!(
                    visuals,
                    r#","gravity":{},"vy":{},"grounded":{}"#,
                    b.gravity,
                    b.vy,
                    b.grounded(&w.terrain)
                );
            }
            visuals.push('}');
        }
        visuals.push_str("],");
    }
    format!(
        "{{\"ok\":true,\"has_loop\":{has_loop},\"x\":{},\"y\":{},\"score\":{},\"goal\":{},\"gravity\":{},\"vy\":{},\"grounded\":{},\"world\":{{\"width\":{},\"height\":{}}},\"camera\":{{\"x\":{},\"y\":{},\"width\":{},\"height\":{}}},\"coins\":{coins_json},{visuals}\"text\":{},\"output\":{},\"error_output\":{},\"error\":\"\"}}",
        w.hero.x,
        w.hero.y,
        w.score(),
        w.coins.len(),
        w.hero.gravity,
        w.hero.vy,
        w.grounded(),
        w.terrain.width, w.terrain.height,
        camera.x, camera.y, camera.width, camera.height,
        json_str(&s.text),
        json_str_array(output),
        json_str_array(error_output)
    )
}

fn json_str(s: &str) -> String {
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
mod tests {
    use super::StudioRuntime;

    #[test]
    fn gravity_alone_animates_but_plain_start_blocks_stay_static() {
        let mut rt = StudioRuntime::default();
        let start = "киллэр \"оонньуу\" о курдук\nо.сцена(100, 100)\n";
        assert!(rt.start(start).contains(r#""has_loop":false"#));
        let gravity = format!("{start}о.тардыһыы(900)\n");
        assert!(rt.start(&gravity).contains(r#""has_loop":true"#));
        assert!(rt.step("0 0.08").contains(r#""vy":72"#));
        rt.stop();
        assert!(rt.step("0 0.08").contains(r#""ok":false"#));
    }
}

#[cfg(test)]
mod pictures {
    use super::*;
    #[test]
    fn sprites_are_visual_only_and_do_not_pick_up_coins_during_placement() {
        let mut rt = StudioRuntime::default();
        let base = "киллэр \"оонньуу\" о курдук\n";
        let png = "png_01abcdef23456789";
        let setup = format!("{base}о.таас(180, 150)\nо.ойуу(\"{png}\")\nо.спрайт(3, \"default\", 120, 90)\nо.спрайт(3, \"{png}\", 210, 80)\n");
        let frame = rt.start(&format!("{setup}үлэ саҕырат(dt) {{ о.хамсат(-65, 0) }}"));
        assert!(
            frame.contains(r#""x":180,"y":150,"score":0,"goal":5"#),
            "{frame}"
        );
        assert!(frame.contains(r#""costume":"png_01abcdef23456789""#));
        assert!(
            frame.contains(r#""sprites":[{"id":3,"asset":"png_01abcdef23456789","x":210,"y":80}]"#)
        );
        let next = rt.step("0 0.04");
        assert!(next.contains(r#""x":115,"y":150,"score":1"#) && next.contains("sprites"));
        let cleared = rt.start(&format!("{setup}о.сцена(42, 42)\nо.ойуу(\"default\")"));
        assert!(
            cleared.contains(r#""ok":true"#)
                && !cleared.contains("sprites")
                && !cleared.contains("costume")
        );
        let original = rt.start(&format!("{base}о.суруй(\"5\")"));
        assert!(!original.contains("sprites") && !original.contains("costume"));
    }

    #[test]
    fn sprites_reject_invalid_placements_and_pictures() {
        let mut rt = StudioRuntime::default();
        for cmd in [
            "о.таас(0, 20)",
            "о.спрайт(0, \"default\", 50, 90)",
            "о.спрайт(17, \"default\", 50, 90)",
            "о.спрайт(1, \"default\", 451, 154)",
            "о.спрайт(1, \"../a.png\", 70, 50)",
            "о.ойуу(\"file.png\")",
        ] {
            let frame = rt.start(&format!("киллэр \"оонньуу\" о курдук\n{cmd}"));
            assert!(frame.contains(r#""ok":false"#), "{frame}");
        }
    }

    #[test]
    fn scenes_transport_one_opaque_id_without_changing_old_frames() {
        let mut rt = StudioRuntime::default();
        let id = "png_01abcdef23456789";
        let game = format!(
            "киллэр \"оонньуу\" о курдук\nо.фон(\"{id}\")\nо.сцена(30, 30)\nүлэ саҕырат(dt) {{}}"
        );
        assert!(rt
            .start(&game)
            .contains(r#""background":"png_01abcdef23456789""#));
        assert!(rt.step("0 0.04").contains(id));
        let frame = rt.start(&game.replace(id, "default"));
        assert!(frame.contains(r#""ok":true"#) && !frame.contains("background"));
        let story = format!("киллэр \"кэпсээн\" к курдук\nк.сир(\"{id}\")\nк.эт(\"I\")\nк.сир(\"дьиэ\")\nк.эт(\"II\")");
        assert!(rt.story_start(&story).contains(id));
        assert!(rt.story_next("1 next").contains(r#""place":"дьиэ""#));
        for bad in [
            "png_1",
            "png_ABCDEF0123456789",
            "../x.png",
            "https://example.invalid/x.png",
            "",
        ] {
            assert!(rt.start(&game.replace(id, bad)).contains(r#""ok":false"#));
            assert!(rt
                .story_start(&story.replace(id, bad))
                .contains(r#""ok":false"#));
        }
    }

    #[test]
    fn platforms_touching_position_sensors_and_sounds_work_end_to_end() {
        let mut rt = StudioRuntime::default();
        let program = r#"киллэр "оонньуу" о курдук
о.сцена(90, 120)
о.платформа(40, 200, 140, 16)
о.монета(140, 175)
о.спрайт(1, "default", 150, 184)
о.тардыһыы(900)

үлэ спрайт_1_баттаа() {
    суруй(о.x(), о.y(), о.таарыйар(0))
    о.кистээ()
    о.тыас("баттаа")
}
о.баттаа(1, спрайт_1_баттаа)

баар биир_тыас = сыыһа
үлэ саҕырат(dt) {
    өскөтүн о.сиргэ_дуо() уонна !биир_тыас буоллаҕына {
        биир_тыас = кырдьык
        о.тыас("ыстан")
    }
    өскөтүн о.баттаммыт("Right") буоллаҕына {
        о.хамсат(120 * dt, 0)
    }
    өскөтүн о.баттаммыт("Up") буоллаҕына {
        о.ыстан(540)
    }
    өскөтүн о.таарыйар(1) буоллаҕына {
        о.суруй("таарыйда")
    } атыннык {
        о.суруй("суох")
    }
}
"#;
        let start = rt.start(program);
        assert!(start.contains(r#""ok":true"#), "{start}");
        assert!(
            start.contains(r#""platforms":[{"x":40,"y":200,"width":140,"height":16}]"#),
            "{start}"
        );
        assert!(!start.contains(r#""sounds""#), "{start}");

        // Fall onto the platform and trigger the one-shot landing sound.
        let mut heard_jump = false;
        let mut frame = String::new();
        for _ in 0..8 {
            frame = rt.step("0 0.1");
            if frame.contains(r#""sounds":["ыстан"]"#) {
                heard_jump = true;
            }
        }
        assert!(heard_jump, "expected one-shot sound on landing");
        assert!(
            frame.contains(r#""y":188,"#) && frame.contains(r#""grounded":true"#),
            "{frame}"
        );
        // Next frame has no lingering sound.
        let quiet = rt.step("0 0.05");
        assert!(!quiet.contains(r#""sounds""#), "{quiet}");

        // Walk right into sprite #1 -> touching becomes true.
        for _ in 0..6 {
            frame = rt.step("2 0.1");
        }
        assert!(frame.contains(r#""text":"таарыйда""#), "{frame}");

        // Click sprite #1: it sees hero via о.таарыйар(0), reports its own x/y, hides, and clicks.
        let clicked = rt.step("0 0.05 1");
        assert!(clicked.contains(r#""sounds":["баттаа"]"#), "{clicked}");
        assert!(clicked.contains(r#""150 184 сөп""#), "{clicked}");
        // Hidden sprite no longer counts as touching.
        assert!(clicked.contains(r#""text":"суох""#), "{clicked}");

        // Jump from the platform.
        let jumped = rt.step("4 0.05");
        assert!(jumped.contains(r#""grounded":false"#), "{jumped}");

        // Invalid sound and invalid platform are rejected cleanly.
        assert!(rt
            .start("киллэр \"оонньуу\" о курдук\nо.тыас(\"сирена\")")
            .contains(r#""ok":false"#));
        assert!(rt
            .start("киллэр \"оонньуу\" о курдук\nо.платформа(0, 0, 500, 10)")
            .contains(r#""ok":false"#));
    }
}
