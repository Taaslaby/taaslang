//! First-party module library (`/modules`) and the host capabilities it uses.
//! Library modules are ordinary Taas source: they can do nothing a program
//! could not do itself. Sound never leaves the VM as bytes — the host module
//! queues tone descriptions and the embedding application plays them.
use std::collections::HashMap;
use std::fmt::Write as _;
use std::sync::{Arc, Mutex};
use taas_bytecode::value::{ModuleObj, Value};
use taas_vm::Vm;

include!(concat!(env!("OUT_DIR"), "/library_modules.rs"));

/// Host module with the tone queue. Library modules build on top of it.
pub const SOUND: &str = "дорҕоон";
pub const WAVES: [&str; 5] = ["sine", "square", "saw", "triangle", "noise"];
const MAX_TONES: usize = 256;

pub fn is_reserved(name: &str) -> bool {
    name == SOUND || MODULES.iter().any(|(module, _)| *module == name)
}

struct Tone {
    freq: f64,
    seconds: f64,
    wave: &'static str,
    volume: f64,
    delay: f64,
    glide: f64,
}

#[derive(Default)]
struct Queue {
    tones: Vec<Tone>,
    stop: bool,
}

/// Tones requested since the last response of this VM.
#[derive(Clone, Default)]
pub struct Sound(Arc<Mutex<Queue>>);

impl Sound {
    /// Moves queued tones into a JSON object response (`{"ok":…}`).
    pub fn attach(&self, mut json: String) -> String {
        let Ok(mut queue) = self.0.lock() else {
            return json;
        };
        if (queue.tones.is_empty() && !queue.stop) || !json.starts_with('{') {
            return json;
        }
        let mut head = String::from("{");
        if queue.stop {
            head.push_str(r#""tones_stop":true,"#);
        }
        head.push_str(r#""tones":["#);
        for (i, tone) in queue.tones.iter().enumerate() {
            if i > 0 {
                head.push(',');
            }
            let _ = write!(
                head,
                r#"{{"f":{},"d":{},"w":"{}","v":{},"t":{},"g":{}}}"#,
                tone.freq, tone.seconds, tone.wave, tone.volume, tone.delay, tone.glide
            );
        }
        head.push_str("],");
        queue.tones.clear();
        queue.stop = false;
        json.replace_range(..1, &head);
        json
    }
}

fn number(args: &[Value], index: usize, what: &str, low: f64, high: f64) -> Result<f64, String> {
    let value = match args.get(index) {
        Some(Value::Int(n)) => *n as f64,
        Some(Value::Float(n)) => *n,
        Some(Value::Float32(n)) => f64::from(*n),
        _ => return Err(format!("тон: {what} — ожидается число")),
    };
    if !value.is_finite() || value < low || value > high {
        return Err(format!("тон: {what} должно быть от {low} до {high}"));
    }
    Ok(value)
}

fn tone(args: &[Value]) -> Result<Tone, String> {
    if args.len() != 6 {
        return Err("тон(частота, секунды, волна, громкость, задержка, скольжение)".into());
    }
    let wave = match &args[2] {
        Value::Str(name) => WAVES.iter().copied().find(|wave| *wave == name.as_str()),
        _ => None,
    }
    .ok_or_else(|| format!("тон: волна — одна из: {}", WAVES.join(", ")))?;
    let glide = number(args, 5, "скольжение", 0.0, 20_000.0)?;
    if glide != 0.0 && glide < 20.0 {
        return Err("тон: скольжение — 0 или частота от 20 Гц".into());
    }
    Ok(Tone {
        freq: number(args, 0, "частота", 20.0, 20_000.0)?,
        seconds: number(args, 1, "длительность", 0.01, 10.0)?,
        wave,
        volume: number(args, 3, "громкость", 0.0, 1.0)?,
        delay: number(args, 4, "задержка", 0.0, 60.0)?,
        glide,
    })
}

/// Registers the sound host module and every library module in this VM.
pub fn install(vm: &mut Vm) -> Result<Sound, String> {
    let sound = Sound::default();
    let mut exports = HashMap::new();
    let queue = sound.0.clone();
    exports.insert(
        "тон".to_owned(),
        vm.add_host_fn(&format!("{SOUND}.тон"), move |_, args| {
            let tone = tone(args)?;
            let mut queue = queue.lock().map_err(|_| "Звук недоступен")?;
            if queue.tones.len() >= MAX_TONES {
                return Err(format!("тон: не более {MAX_TONES} звуков за один шаг"));
            }
            queue.tones.push(tone);
            Ok(Value::Nil)
        }),
    );
    let queue = sound.0.clone();
    exports.insert(
        "чуумпур".to_owned(),
        vm.add_host_fn(&format!("{SOUND}.чуумпур"), move |_, args| {
            if !args.is_empty() {
                return Err("чуумпур() не принимает аргументы".into());
            }
            let mut queue = queue.lock().map_err(|_| "Звук недоступен")?;
            queue.tones.clear();
            queue.stop = true;
            Ok(Value::Nil)
        }),
    );
    // Library modules written in Taas report their own usage errors through the host.
    exports.insert(
        "алҕас".to_owned(),
        vm.add_host_fn(&format!("{SOUND}.алҕас"), |_, args| match args {
            [Value::Str(message)] => Err(message.chars().take(240).collect()),
            _ => Err("алҕас(текст)".into()),
        }),
    );
    vm.register_module(
        SOUND,
        Value::Module(Arc::new(ModuleObj {
            name: SOUND.into(),
            exports: Mutex::new(exports),
        })),
    );
    for (name, source) in MODULES {
        let module = taas_bytecode::compile_source_named(source, &format!("{name}.taas"))
            .map_err(|error| format!("Модуль «{name}»: {error}"))?;
        vm.add_library_module(name, module);
    }
    Ok(sound)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::StudioRuntime;

    #[test]
    fn every_library_module_compiles_imports_and_is_reserved() {
        assert!(!MODULES.is_empty());
        for (name, _) in MODULES {
            let mut vm = Vm::new(true);
            install(&mut vm).unwrap();
            let program =
                taas_bytecode::compile_source(&format!("киллэр \"{name}\" м курдук")).unwrap();
            vm.run(program)
                .unwrap_or_else(|error| panic!("{name}: {error}"));
            assert!(crate::compiled::compile(name, "үлэ а() { биэр 1 }").is_err());
        }
        assert!(crate::compiled::compile(SOUND, "үлэ а() { биэр 1 }").is_err());
    }

    #[test]
    fn synth_plays_notes_melodies_chords_and_effects_in_programs_and_games() {
        let run = |body: &str| StudioRuntime::run(&format!("киллэр \"синтез\" с курдук
{body}"));
        let note = run("с.нота(\"ля\", 0.5)");
        assert!(note.contains(r#""f":440,"d":0.5,"w":"square","v":0.3,"t":0,"g":0"#), "{note}");
        let tuned = run("с.долгун(\"синус\")
с.күүс(100)
с.нота(\"до5\", 0.2)
суруй(с.частота(\"ля3\"))");
        assert!(tuned.contains(r#""w":"sine","v":1,"t":0"#), "{tuned}");
        assert!(tuned.contains(r#""output":["220"]"#), "{tuned}");
        let melody = run("с.мелодия(\"до ре - ми\", 0.25)");
        assert_eq!(melody.matches(r#""f":"#).count(), 3, "{melody}");
        assert!(melody.contains(r#""t":0.25"#) && melody.contains(r#""t":0.75"#), "{melody}");
        let chord = run("с.аккорд(\"до ми соль\", 1)");
        assert_eq!(chord.matches(r#""t":0,"#).count(), 3, "{chord}");
        for effect in ["монета", "ыстаныы", "лазер", "тэптэрии", "кыайыы", "сыыһа"] {
            let out = run(&format!("с.эффект(\"{effect}\")"));
            assert!(out.contains(r#""tones":[{"#) && out.contains(r#""ok":true"#), "{effect}: {out}");
        }
        for bad in ["с.нота(\"хо\", 1)", "с.долгун(\"орган\")", "с.эффект(\"суох\")", "с.күүс(101)"] {
            let out = run(bad);
            assert!(out.contains(r#""ok":false"#) && out.contains("синтез:"), "{bad}: {out}");
        }
        assert!(run("с.нота(\"ля\", 1)
с.чуумпур()").contains(r#""tones_stop":true"#));

        // A game frame reports only the tones requested during that frame.
        let mut rt = StudioRuntime::default();
        let game = "киллэр \"оонньуу\" о курдук
киллэр \"синтез\" с курдук
о.спрайт(1, \"fox\", 50, 50)
с.эффект(\"монета\")
үлэ баттаа() { с.нота(\"до\", 0.1) }
о.баттаа(1, баттаа)";
        let first = rt.start(game);
        assert!(first.contains(r#""ok":true"#) && first.contains(r#""tones":[{"#), "{first}");
        assert!(!rt.step("0 0.04").contains("tones"));
        let click = rt.step("0 0.04 1");
        assert_eq!(click.matches(r#""f":"#).count(), 1, "{click}");
    }

    #[test]
    fn host_tones_are_validated_bounded_and_reported_once() {
        let run =
            |body: &str| StudioRuntime::run(&format!("киллэр \"{SOUND}\" д курдук\n{body}"));
        let ok = run(
            "д.тон(440, 0.25, \"square\", 0.5, 0, 0)\nд.тон(220.5, 1, \"noise\", 1, 0.5, 880)",
        );
        assert!(
            ok.starts_with(concat!(
                r#"{"tones":[{"f":440,"d":0.25,"w":"square","v":0.5,"t":0,"g":0},"#,
                r#"{"f":220.5,"d":1,"w":"noise","v":1,"t":0.5,"g":880}],"ok":true"#
            )),
            "{ok}"
        );
        let stopped = run("д.тон(440, 1, \"sine\", 1, 0, 0)\nд.чуумпур()");
        assert!(
            stopped.starts_with(r#"{"tones_stop":true,"tones":[],"ok":true"#),
            "{stopped}"
        );
        assert!(!StudioRuntime::run("суруй(1)").contains("tones"));
        for bad in [
            "д.тон(10, 1, \"sine\", 1, 0, 0)",
            "д.тон(440, 11, \"sine\", 1, 0, 0)",
            "д.тон(440, 1, \"organ\", 1, 0, 0)",
            "д.тон(440, 1, \"sine\", 2, 0, 0)",
            "д.тон(440, 1, \"sine\", 1, 61, 0)",
            "д.тон(440, 1, \"sine\", 1, 0, 5)",
            "д.тон(440, 1)",
            "хас i иһигэр 0..257 { д.тон(440, 0.1, \"sine\", 1, 0, 0) }",
        ] {
            assert!(run(bad).contains(r#""ok":false"#), "{bad}");
        }
    }
}
