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

/// Host module with the audio sink (tones + PCM sample clips). Library and
/// compiled modules build synthesis on top of it without hardcoding instruments in core.
pub const SOUND: &str = "дорҕоон";
pub const WAVES: [&str; 5] = ["sine", "square", "saw", "triangle", "noise"];
pub const FILTERS: [&str; 4] = ["off", "lowpass", "highpass", "bandpass"];
/// Functions of the host module with the fewest and most arguments they take
/// (`taas check` reads the same table).
pub const HOST_FUNCTIONS: [(&str, usize, usize); 10] = [
    ("тон", 6, 8),
    ("сэмпл", 2, 4),
    ("тыас", 1, 4),
    ("фильтр", 1, 4),
    ("голос", 1, 2),
    ("эффект", 4, 4),
    ("чуумпур", 0, 0),
    ("хатылаа", 1, 1),
    ("көрдөр", 1, 1),
    ("алҕас", 1, 1),
];
const MAX_TONES: usize = 256;
const MAX_SAMPLES: usize = 512;
const MAX_PCM_CLIP: usize = 24_000;
const MAX_PCM_TOTAL: usize = 48_000;

pub fn is_reserved(name: &str) -> bool {
    name == SOUND || MODULES.iter().any(|(module, _)| *module == name)
}

#[derive(Clone, Copy)]
struct VoiceFilter {
    kind: &'static str,
    cutoff: f64,
    q: f64,
    end: f64,
}

#[derive(Clone, Copy)]
struct MasterFx {
    delay_time: f64,
    feedback: f64,
    delay_mix: f64,
    reverb_mix: f64,
}

struct Tone {
    freq: f64,
    seconds: f64,
    wave: &'static str,
    volume: f64,
    delay: f64,
    glide: f64,
    attack: Option<f64>,
    release: Option<f64>,
    filter: Option<VoiceFilter>,
    detune: f64,
    voices: u8,
    period: f64,
}

struct PcmClip {
    sample_rate: u32,
    volume: f64,
    delay: f64,
    pcm16_le: Vec<u8>,
    period: f64,
}

struct SampleHit {
    id: String,
    volume: f64,
    delay: f64,
    rate: f64,
    period: f64,
}

struct Queue {
    tones: Vec<Tone>,
    pcm: Vec<PcmClip>,
    samples: Vec<SampleHit>,
    pcm_samples: usize,
    stop: bool,
    /// Sounds queued while this is positive repeat with this period (seconds).
    period: f64,
    /// Request to show or hide the host's signal view.
    scope: Option<bool>,
    /// Per-voice DSP state inherited by queued tones.
    filter: Option<VoiceFilter>,
    detune: f64,
    voices: u8,
    /// Master bus FX update emitted once when modified.
    fx: Option<MasterFx>,
}

impl Default for Queue {
    fn default() -> Self {
        Self {
            tones: Vec::new(),
            pcm: Vec::new(),
            samples: Vec::new(),
            pcm_samples: 0,
            stop: false,
            period: 0.0,
            scope: None,
            filter: None,
            detune: 0.0,
            voices: 1,
            fx: None,
        }
    }
}

fn base64_encode(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = u32::from(chunk[0]);
        let b1 = u32::from(*chunk.get(1).unwrap_or(&0));
        let b2 = u32::from(*chunk.get(2).unwrap_or(&0));
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((n >> 6) & 63) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(n & 63) as usize] as char
        } else {
            '='
        });
    }
    out
}

/// Audio requested since the last response of this VM.
#[derive(Clone, Default)]
pub struct Sound(Arc<Mutex<Queue>>);

impl Sound {
    /// Moves queued tones and PCM clips into a JSON object response (`{"ok":…}`).
    pub fn attach(&self, mut json: String) -> String {
        let Ok(mut queue) = self.0.lock() else {
            return json;
        };
        // A repeat group never leaks into the next response of this VM.
        queue.period = 0.0;
        if (queue.tones.is_empty()
            && queue.pcm.is_empty()
            && queue.samples.is_empty()
            && !queue.stop
            && queue.scope.is_none()
            && queue.fx.is_none())
            || !json.starts_with('{')
        {
            return json;
        }
        let mut head = String::from("{");
        if queue.stop {
            head.push_str(r#""tones_stop":true,"#);
        }
        if let Some(show) = queue.scope.take() {
            let _ = write!(head, r#""scope":{show},"#);
        }
        if let Some(fx) = queue.fx.take() {
            let _ = write!(
                head,
                r#""fx":{{"dt":{},"fb":{},"dm":{},"rm":{}}},"#,
                fx.delay_time, fx.feedback, fx.delay_mix, fx.reverb_mix
            );
        }
        if !queue.tones.is_empty() || queue.stop {
            head.push_str(r#""tones":["#);
            for (i, tone) in queue.tones.iter().enumerate() {
                if i > 0 {
                    head.push(',');
                }
                let _ = write!(
                    head,
                    r#"{{"f":{},"d":{},"w":"{}","v":{},"t":{},"g":{}"#,
                    tone.freq, tone.seconds, tone.wave, tone.volume, tone.delay, tone.glide
                );
                if let (Some(a), Some(r)) = (tone.attack, tone.release) {
                    let _ = write!(head, r#","a":{a},"r":{r}"#);
                }
                if let Some(flt) = tone.filter {
                    let _ = write!(
                        head,
                        r#","ft":"{}","fc":{},"fq":{}"#,
                        flt.kind, flt.cutoff, flt.q
                    );
                    if flt.end >= 20.0 {
                        let _ = write!(head, r#","fe":{}"#, flt.end);
                    }
                }
                if tone.voices > 1 || tone.detune > 0.0 {
                    let _ = write!(head, r#","dt":{},"vn":{}"#, tone.detune, tone.voices);
                }
                if tone.period > 0.0 {
                    let _ = write!(head, r#","p":{}"#, tone.period);
                }
                head.push('}');
            }
            head.push_str("],");
        }
        if !queue.pcm.is_empty() {
            head.push_str(r#""pcm":["#);
            for (i, clip) in queue.pcm.iter().enumerate() {
                if i > 0 {
                    head.push(',');
                }
                let _ = write!(
                    head,
                    r#"{{"sr":{},"v":{},"t":{},"b":"{}""#,
                    clip.sample_rate,
                    clip.volume,
                    clip.delay,
                    base64_encode(&clip.pcm16_le)
                );
                if clip.period > 0.0 {
                    let _ = write!(head, r#","p":{}"#, clip.period);
                }
                head.push('}');
            }
            head.push_str("],");
        }
        if !queue.samples.is_empty() {
            head.push_str(r#""samples":["#);
            for (i, hit) in queue.samples.iter().enumerate() {
                if i > 0 {
                    head.push(',');
                }
                let _ = write!(
                    head,
                    r#"{{"id":"{}","v":{},"t":{}"#,
                    hit.id, hit.volume, hit.delay
                );
                if (hit.rate - 1.0).abs() > 1e-6 {
                    let _ = write!(head, r#","rt":{}"#, hit.rate);
                }
                if hit.period > 0.0 {
                    let _ = write!(head, r#","p":{}"#, hit.period);
                }
                head.push('}');
            }
            head.push_str("],");
        }
        queue.tones.clear();
        queue.pcm.clear();
        queue.samples.clear();
        queue.pcm_samples = 0;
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
    if args.len() != 6 && args.len() != 8 {
        return Err(
            "тон(частота, секунды, волна, громкость, задержка, скольжение[, атака, спад])".into(),
        );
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
    let (attack, release) = if args.len() == 8 {
        (
            Some(number(args, 6, "атака", 0.001, 5.0)?),
            Some(number(args, 7, "спад", 0.005, 5.0)?),
        )
    } else {
        (None, None)
    };
    Ok(Tone {
        freq: number(args, 0, "частота", 20.0, 20_000.0)?,
        seconds: number(args, 1, "длительность", 0.01, 10.0)?,
        wave,
        volume: number(args, 3, "громкость", 0.0, 1.0)?,
        delay: number(args, 4, "задержка", 0.0, 60.0)?,
        glide,
        attack,
        release,
        filter: None,
        detune: 0.0,
        voices: 1,
        period: 0.0,
    })
}

fn pcm_clip(args: &[Value]) -> Result<(PcmClip, usize), String> {
    if !(2..=4).contains(&args.len()) {
        return Err("сэмпл(список_чисел, частота_дискретизации[, громкость[, задержка]])".into());
    }
    let Value::Array(list) = &args[0] else {
        return Err("сэмпл: первый аргумент должен быть списком чисел".into());
    };
    let samples = list.lock().map_err(|_| "сэмпл: список недоступен")?;
    if samples.is_empty() || samples.len() > MAX_PCM_CLIP {
        return Err(format!("сэмпл: ожидается от 1 до {MAX_PCM_CLIP} отсчётов"));
    }
    let sample_rate = number(args, 1, "частота дискретизации", 4_000.0, 48_000.0)?.round() as u32;
    let volume = if args.len() >= 3 {
        number(args, 2, "громкость", 0.0, 1.0)?
    } else {
        1.0
    };
    let delay = if args.len() == 4 {
        number(args, 3, "задержка", 0.0, 60.0)?
    } else {
        0.0
    };
    let mut pcm16_le = Vec::with_capacity(samples.len() * 2);
    for item in samples.iter() {
        let value = match item {
            Value::Int(n) => *n as f64,
            Value::Float(n) => *n,
            Value::Float32(n) => f64::from(*n),
            _ => return Err("сэмпл: каждый отсчёт должен быть числом".into()),
        };
        if !value.is_finite() {
            return Err("сэмпл: отсчёт должен быть конечным числом".into());
        }
        let sample = (value.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        pcm16_le.extend_from_slice(&sample.to_le_bytes());
    }
    let count = samples.len();
    Ok((
        PcmClip {
            sample_rate,
            volume,
            delay,
            pcm16_le,
            period: 0.0,
        },
        count,
    ))
}

fn sample_hit(args: &[Value]) -> Result<SampleHit, String> {
    if !(1..=4).contains(&args.len()) {
        return Err("тыас(имя_звука[, громкость[, задержка[, скорость]]])".into());
    }
    let Value::Str(id) = &args[0] else {
        return Err("тыас: первый аргумент должен быть строкой с именем звука".into());
    };
    let valid_id = !id.is_empty()
        && id.len() <= 32
        && id
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_');
    if !valid_id {
        return Err("тыас: недопустимый идентификатор звука".into());
    }
    let volume = if args.len() >= 2 {
        number(args, 1, "громкость", 0.0, 1.0).map_err(|e| e.replacen("тон:", "тыас:", 1))?
    } else {
        1.0
    };
    let delay = if args.len() >= 3 {
        number(args, 2, "задержка", 0.0, 60.0).map_err(|e| e.replacen("тон:", "тыас:", 1))?
    } else {
        0.0
    };
    let rate = if args.len() == 4 {
        number(args, 3, "скорость", 0.25, 4.0).map_err(|e| e.replacen("тон:", "тыас:", 1))?
    } else {
        1.0
    };
    Ok(SampleHit {
        id: id.to_string(),
        volume,
        delay,
        rate,
        period: 0.0,
    })
}

fn parse_filter(args: &[Value]) -> Result<Option<VoiceFilter>, String> {
    if !(1..=4).contains(&args.len()) {
        return Err("фильтр(тип[, срез[, резонанс[, спад_среза]]])".into());
    }
    let kind = match &args[0] {
        Value::Str(name) => match name.as_str() {
            "off" | "выкл" => "off",
            "lowpass" | "нч" => "lowpass",
            "highpass" | "вч" => "highpass",
            "bandpass" | "полоса" => "bandpass",
            _ => {
                return Err(format!("фильтр: тип — один из: {}", FILTERS.join(", ")));
            }
        },
        _ => return Err("фильтр: первый аргумент должен быть строкой".into()),
    };
    if kind == "off" {
        return Ok(None);
    }
    let cutoff = if args.len() >= 2 {
        number(args, 1, "срез", 20.0, 20_000.0).map_err(|e| e.replacen("тон:", "фильтр:", 1))?
    } else {
        1800.0
    };
    let q = if args.len() >= 3 {
        number(args, 2, "резонанс", 0.1, 20.0).map_err(|e| e.replacen("тон:", "фильтр:", 1))?
    } else {
        1.0
    };
    let end = if args.len() == 4 {
        let v = number(args, 3, "спад среза", 0.0, 20_000.0)
            .map_err(|e| e.replacen("тон:", "фильтр:", 1))?;
        if v != 0.0 && v < 20.0 {
            return Err("фильтр: спад среза — 0 или частота от 20 Гц".into());
        }
        v
    } else {
        0.0
    };
    Ok(Some(VoiceFilter {
        kind,
        cutoff,
        q,
        end,
    }))
}

fn parse_voice(args: &[Value]) -> Result<(f64, u8), String> {
    if !(1..=2).contains(&args.len()) {
        return Err("голос(детюн[, голоса])".into());
    }
    let detune =
        number(args, 0, "детюн", 0.0, 120.0).map_err(|e| e.replacen("тон:", "голос:", 1))?;
    let voices = if args.len() == 2 {
        number(args, 1, "голоса", 1.0, 3.0)
            .map_err(|e| e.replacen("тон:", "голос:", 1))?
            .round() as u8
    } else if detune > 0.0 {
        3
    } else {
        1
    };
    Ok((detune, voices))
}

fn parse_fx(args: &[Value]) -> Result<MasterFx, String> {
    if args.len() != 4 {
        return Err("эффект(время_эха, отдача, уровень_эха, уровень_реверба)".into());
    }
    Ok(MasterFx {
        delay_time: number(args, 0, "время эха", 0.02, 1.0)
            .map_err(|e| e.replacen("тон:", "эффект:", 1))?,
        feedback: number(args, 1, "отдача эха", 0.0, 0.85)
            .map_err(|e| e.replacen("тон:", "эффект:", 1))?,
        delay_mix: number(args, 2, "уровень эха", 0.0, 1.0)
            .map_err(|e| e.replacen("тон:", "эффект:", 1))?,
        reverb_mix: number(args, 3, "уровень реверба", 0.0, 1.0)
            .map_err(|e| e.replacen("тон:", "эффект:", 1))?,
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
            let mut tone = tone(args)?;
            let mut queue = queue.lock().map_err(|_| "Звук недоступен")?;
            tone.period = queue.period;
            tone.filter = queue.filter;
            tone.detune = queue.detune;
            tone.voices = queue.voices;
            if queue.tones.len() >= MAX_TONES {
                return Err(format!("тон: не более {MAX_TONES} звуков за один шаг"));
            }
            queue.tones.push(tone);
            Ok(Value::Nil)
        }),
    );
    let queue = sound.0.clone();
    exports.insert(
        "сэмпл".to_owned(),
        vm.add_host_fn(&format!("{SOUND}.сэмпл"), move |_, args| {
            let (mut clip, count) = pcm_clip(args)?;
            let mut queue = queue.lock().map_err(|_| "Звук недоступен")?;
            clip.period = queue.period;
            if queue.pcm_samples + count > MAX_PCM_TOTAL {
                return Err(format!(
                    "сэмпл: не более {MAX_PCM_TOTAL} отсчётов за один шаг"
                ));
            }
            queue.pcm_samples += count;
            queue.pcm.push(clip);
            Ok(Value::Nil)
        }),
    );
    let queue = sound.0.clone();
    exports.insert(
        "тыас".to_owned(),
        vm.add_host_fn(&format!("{SOUND}.тыас"), move |_, args| {
            let mut hit = sample_hit(args)?;
            let mut queue = queue.lock().map_err(|_| "Звук недоступен")?;
            hit.period = queue.period;
            if queue.samples.len() >= MAX_SAMPLES {
                return Err(format!(
                    "тыас: не более {MAX_SAMPLES} ударов сэмпла за один шаг"
                ));
            }
            queue.samples.push(hit);
            Ok(Value::Nil)
        }),
    );
    let queue = sound.0.clone();
    exports.insert(
        "фильтр".to_owned(),
        vm.add_host_fn(&format!("{SOUND}.фильтр"), move |_, args| {
            let filter = parse_filter(args)?;
            queue.lock().map_err(|_| "Звук недоступен")?.filter = filter;
            Ok(Value::Nil)
        }),
    );
    let queue = sound.0.clone();
    exports.insert(
        "голос".to_owned(),
        vm.add_host_fn(&format!("{SOUND}.голос"), move |_, args| {
            let (detune, voices) = parse_voice(args)?;
            let mut queue = queue.lock().map_err(|_| "Звук недоступен")?;
            queue.detune = detune;
            queue.voices = voices;
            Ok(Value::Nil)
        }),
    );
    let queue = sound.0.clone();
    exports.insert(
        "эффект".to_owned(),
        vm.add_host_fn(&format!("{SOUND}.эффект"), move |_, args| {
            let fx = parse_fx(args)?;
            queue.lock().map_err(|_| "Звук недоступен")?.fx = Some(fx);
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
            queue.pcm.clear();
            queue.samples.clear();
            queue.pcm_samples = 0;
            queue.filter = None;
            queue.detune = 0.0;
            queue.voices = 1;
            queue.fx = None;
            queue.stop = true;
            Ok(Value::Nil)
        }),
    );
    // Generic repeat: sounds queued after хатылаа(секунды) restart every period
    // until чуумпур() or the end of the run; хатылаа(0) ends the group.
    let queue = sound.0.clone();
    exports.insert(
        "хатылаа".to_owned(),
        vm.add_host_fn(&format!("{SOUND}.хатылаа"), move |_, args| {
            if args.len() != 1 {
                return Err("хатылаа(секунды)".into());
            }
            let period = number(args, 0, "период повтора", 0.0, 600.0)
                .map_err(|e| e.replacen("тон:", "хатылаа:", 1))?;
            if period != 0.0 && period < 0.05 {
                return Err("хатылаа: период — 0 или от 0.05 секунды".into());
            }
            queue.lock().map_err(|_| "Звук недоступен")?.period = period;
            Ok(Value::Nil)
        }),
    );
    // Generic request to show or hide the host's view of the output signal.
    let queue = sound.0.clone();
    exports.insert(
        "көрдөр".to_owned(),
        vm.add_host_fn(&format!("{SOUND}.көрдөр"), move |_, args| {
            let show = match args {
                [Value::Bool(show)] => *show,
                [Value::Int(n)] => *n != 0,
                _ => return Err("көрдөр(сөп эбэтэр сымыйа)".into()),
            };
            queue.lock().map_err(|_| "Звук недоступен")?.scope = Some(show);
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
    debug_assert!(
        exports.len() == HOST_FUNCTIONS.len()
            && HOST_FUNCTIONS
                .iter()
                .all(|(name, _, _)| exports.contains_key(*name)),
        "HOST_FUNCTIONS must list exactly the functions of the host module"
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
    use crate::HostRuntime;

    #[test]
    fn every_library_module_compiles_imports_and_is_reserved() {
        assert!(!MODULES.is_empty());
        for (name, _) in MODULES {
            let mut vm = Vm::new(true);
            let scene = Arc::new(Mutex::new(crate::game::Scene::new()));
            crate::game::install(&mut vm, &scene);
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
        let run = |body: &str| {
            HostRuntime::run(&format!(
                "киллэр \"синтез\" с курдук
{body}"
            ))
        };
        let note = run("с.нота(\"ля\", 0.5)");
        assert!(
            note.contains(r#""f":440,"d":0.5,"w":"square","v":0.3,"t":0,"g":0"#),
            "{note}"
        );
        let tuned = run("с.долгун(\"синус\")
с.күүс(100)
с.нота(\"до5\", 0.2)
суруй(с.частота(\"ля3\"))");
        assert!(tuned.contains(r#""w":"sine","v":1,"t":0"#), "{tuned}");
        assert!(tuned.contains(r#""output":["220"]"#), "{tuned}");
        let melody = run("с.мелодия(\"до ре - ми\", 0.25)");
        assert_eq!(melody.matches(r#""f":"#).count(), 3, "{melody}");
        assert!(
            melody.contains(r#""t":0.25"#) && melody.contains(r#""t":0.75"#),
            "{melody}"
        );
        let chord = run("с.аккорд(\"до ми соль\", 1)");
        assert_eq!(chord.matches(r#""t":0,"#).count(), 3, "{chord}");
        for effect in ["монета", "ыстаныы", "лазер", "тэптэрии", "кыайыы", "сыыһа"]
        {
            let out = run(&format!("с.эффект(\"{effect}\")"));
            assert!(
                out.contains(r#""tones":[{"#) && out.contains(r#""ok":true"#),
                "{effect}: {out}"
            );
        }
        for inst in ["чиптюн", "пианино", "бас", "орган", "хомус"] {
            let out = run(&format!("с.инструмент(\"{inst}\")\nс.нота(\"ля\", 0.3)"));
            assert!(
                out.contains(r#""tones":[{"#) && out.contains(r#""ok":true"#),
                "{inst}: {out}"
            );
        }
        for drum in ["бочка", "малай", "хэт", "хлопок"] {
            let out = run(&format!("с.барабаан(\"{drum}\")"));
            assert!(
                out.contains(r#""tones":[{"#) && out.contains(r#""ok":true"#),
                "{drum}: {out}"
            );
        }
        let rhythm = run("с.тэтим(150)\nс.ритм(\"б х м - к\")");
        assert!(
            rhythm.contains(r#""ok":true"#) && rhythm.contains(r#""t":0.2"#),
            "{rhythm}"
        );
        let env = run("с.огибающая(0.02, 0.25)\nс.нота(\"до\", 0.4)");
        assert!(env.contains(r#""a":0.02,"r":0.25"#), "{env}");
        let khomus_pcm = run("с.хомус(\"ля\", 0.2)");
        assert!(
            khomus_pcm.contains(r#""ok":true"#) && khomus_pcm.contains(r#""pcm":[{"sr":"#),
            "{khomus_pcm}"
        );
        for bad in [
            "с.нота(\"хо\", 1)",
            "с.долгун(\"орган\")",
            "с.эффект(\"суох\")",
            "с.күүс(101)",
            "с.инструмент(\"суох\")",
            "с.барабаан(\"суох\")",
            "с.тэтим(10)",
            "с.огибающая(0, 0.1)",
        ] {
            let out = run(bad);
            assert!(
                out.contains(r#""ok":false"#) && out.contains("синтез:"),
                "{bad}: {out}"
            );
        }
        assert!(run("с.нота(\"ля\", 1)
с.чуумпур()")
        .contains(r#""tones_stop":true"#));

        // A game frame reports only the tones requested during that frame.
        let mut rt = HostRuntime::default();
        let game = "киллэр \"оонньуу\" о курдук
киллэр \"синтез\" с курдук
о.спрайт(1, \"fox\", 50, 50)
с.эффект(\"монета\")
үлэ баттаа() { с.нота(\"до\", 0.1) }
о.баттаа(1, баттаа)";
        let first = rt.start(game);
        assert!(
            first.contains(r#""ok":true"#) && first.contains(r#""tones":[{"#),
            "{first}"
        );
        assert!(!rt.step("0 0.04").contains("tones"));
        let click = rt.step("0 0.04 1");
        assert_eq!(click.matches(r#""f":"#).count(), 1, "{click}");
    }

    #[test]
    fn colour_module_builds_mixes_and_tolerates_bad_input() {
        let out = HostRuntime::run(
            "киллэр \"өҥ\" ө курдук
суруй(ө.rgb(255, 128, 0), ө.rgb(-5, 300, 15.6))
суруй(ө.кустук(0), ө.кустук(120), ө.кустук(240), ө.кустук(-60), ө.кустук(390))
суруй(ө.булкуй(\"#000000\", \"#FFFFFF\", 50), ө.булкуй(\"#ff0000\", \"#0000ff\", 25))
суруй(ө.сырдат(\"#804020\", 50), ө.сырдат(\"#804020\", -50), ө.сырдат(\"red\", 0))
суруй(уһуна(ө.түбэһиэх_өҥ()))",
        );
        for line in [
            "#ff8000 #00ff10",
            "#ff0000 #00ff00 #0000ff #ff00ff #ff8000",
            "#808080 #bf0040",
            "#c0a090 #402010 #000000",
        ] {
            assert!(out.contains(line), "{line}: {out}");
        }
        assert!(
            out.contains(r#""7"],"#) && out.contains(r#""ok":true"#),
            "{out}"
        );
        // A colour drives the stage background of a game every frame.
        let mut rt = HostRuntime::default();
        let game = "киллэр \"оонньуу\" о курдук
киллэр \"өҥ\" ө курдук
баар к = 0
үлэ кадр(dt) { к += 120
 о.фон_өҥ(ө.кустук(к)) }
о.кадр(0, кадр)";
        assert!(rt.start(game).contains(r#""ok":true"#));
        let frame = rt.step("0 0.04");
        assert!(frame.contains("#00ff00"), "{frame}");
    }

    #[test]
    fn synth_loops_melody_and_rhythm_and_toggles_the_scope() {
        let run = |body: &str| {
            HostRuntime::run(&format!(
                "киллэр \"синтез\" с курдук
{body}"
            ))
        };
        let melody = run("с.мелодия_эргит(\"до - ми\", 0.25)
с.нота(\"ля\", 0.1)");
        assert_eq!(melody.matches(r#""p":0.75"#).count(), 2, "{melody}");
        assert_eq!(melody.matches(r#""f":"#).count(), 3, "{melody}");
        let rhythm = run("с.тэтим(120)
с.ритм_эргит(\"б х м х\")");
        assert!(
            rhythm.contains(r#""p":1"#) && !rhythm.contains(r#""p":0"#),
            "{rhythm}"
        );
        assert!(run("с.осциллограф(\"көрдөр\")").starts_with(r#"{"scope":true,"#));
        assert!(run("с.осциллограф(\"кистээ\")").starts_with(r#"{"scope":false,"#));
        assert!(run("с.мелодия_эргит(\"\", 0.25)").contains(r#""ok":false"#));
    }

    #[test]
    fn synth_sample_sequencer_schedules_polyphonic_hits_accents_and_loops() {
        let run = |body: &str| HostRuntime::run(&format!("киллэр \"синтез\" с курдук\n{body}"));
        let single = run("с.сэмпл_тыас(\"wav_0123456789abcdef\")");
        assert!(
            single.contains(r#""ok":true"#)
                && single.contains(r#""samples":[{"id":"wav_0123456789abcdef","v":0.75,"t":0}]"#),
            "{single}"
        );
        // Empty sequencer is a silent no-op.
        let empty = run("с.секвенсор(\"\")\nс.секвенсор_эргит(\"\")");
        assert!(
            empty.contains(r#""ok":true"#) && !empty.contains(r#""samples""#),
            "{empty}"
        );

        // Two simultaneous tracks at 120 BPM (1 step = 0.125 s, 8 steps = 1.0 s loop).
        let looped = run(
            "с.тэтим(120)\nс.секвенсор_эргит(\"wav_1111111111111111:x...X...|wav_2222222222222222:..x...x.\")",
        );
        assert!(looped.contains(r#""ok":true"#), "{looped}");
        assert_eq!(looped.matches(r#""p":1}"#).count(), 4, "{looped}");
        assert!(
            looped.contains(r#""id":"wav_1111111111111111","v":0.585,"t":0,"p":1"#),
            "{looped}"
        );
        assert!(
            looped.contains(r#""id":"wav_1111111111111111","v":0.75,"t":0.5,"p":1"#),
            "{looped}"
        );
        assert!(
            looped.contains(r#""id":"wav_2222222222222222","v":0.585,"t":0.25,"p":1"#),
            "{looped}"
        );

        // чуумпур clears queued samples too.
        let stopped = run("с.сэмпл_тыас(\"wav_1111111111111111\")\nс.чуумпур()");
        assert!(
            stopped.contains(r#""tones_stop":true"#) && !stopped.contains(r#""samples""#),
            "{stopped}"
        );

        // Invalid sample ID is rejected by the host.
        let bad = HostRuntime::run(&format!("киллэр \"{SOUND}\" д курдук\nд.тыас(\"../bad\")"));
        assert!(bad.contains(r#""ok":false"#), "{bad}");
    }

    #[test]
    fn synth_dsp_filter_unison_fx_arpeggio_and_pitched_swung_sequencer() {
        let run = |body: &str| HostRuntime::run(&format!("киллэр \"синтез\" с курдук\n{body}"));
        // All 5 new studio instruments produce filtered/unison tones cleanly.
        for inst in ["пэд", "лид", "плак", "колокол", "808"] {
            let out = run(&format!("с.инструмент(\"{inst}\")\nс.нота(\"ля\", 0.4)"));
            assert!(
                out.contains(r#""ok":true"#) && out.contains(r#""ft":"#),
                "{inst}: {out}"
            );
        }
        // User filter, unison detune, BPM-synced echo and reverb reach the JSON payload.
        let fx = run(
            "с.тэтим(150)\nс.фильтр(\"нч\", 1200, 4.5)\nс.унисон(16)\nс.эхо(35, 45)\nс.реверб(25)\nс.нота(\"до\", 0.3)",
        );
        assert!(fx.contains(r#""ok":true"#), "{fx}");
        assert!(
            fx.contains(r#""fx":{"dt":0.3,"fb":0.45,"dm":0.35,"rm":0.25}"#),
            "{fx}"
        );
        assert!(fx.contains(r#""ft":"lowpass","fc":1200,"fq":4.5"#), "{fx}");
        assert!(fx.contains(r#""dt":16,"vn":3"#), "{fx}");

        // Arpeggio loop across modes (ping-pong 3-note chord = 4 steps @ 120 BPM = 0.5 s).
        let arp = run("с.тэтим(120)\nс.свинг(40)\nс.арпеджио_эргит(\"до ми соль\", \"төттөрү\")");
        assert!(arp.contains(r#""ok":true"#), "{arp}");
        assert_eq!(arp.matches(r#""p":0.5"#).count(), 4, "{arp}");
        assert!(
            arp.contains(r#""t":0.15"#),
            "expected swung odd step at 0.125 + 0.025: {arp}"
        );

        // Extended sample pattern: ~40 swing + @80,+12 (gain 0.8, +1 octave = rate 2.0).
        let seq = run("с.тэтим(120)\nс.секвенсор(\"~40|wav_aaaaaaaaaaaaaaaa@80,+12:xX\")");
        assert!(seq.contains(r#""ok":true"#), "{seq}");
        assert!(
            seq.contains(r#""rt":2"#),
            "expected +12 semitones playbackRate ~2.0: {seq}"
        );
        assert!(
            seq.contains(r#""t":0.15"#),
            "expected swung step 1 at 0.15s: {seq}"
        );

        // Validation catches invalid filter, detune, fx, swing and arp mode.
        for bad in [
            "с.фильтр(\"суох\", 1000, 1)",
            "с.унисон(99)",
            "с.эхо(120, 40)",
            "с.реверб(-5)",
            "с.свинг(80)",
            "с.арпеджио(\"до ми\", \"суох\")",
        ] {
            let out = run(bad);
            assert!(
                out.contains(r#""ok":false"#) && out.contains("синтез:"),
                "{bad}: {out}"
            );
        }
    }

    #[test]
    fn host_tones_are_validated_bounded_and_reported_once() {
        let run = |body: &str| HostRuntime::run(&format!("киллэр \"{SOUND}\" д курдук\n{body}"));
        let ok =
            run("д.тон(440, 0.25, \"square\", 0.5, 0, 0)\nд.тон(220.5, 1, \"noise\", 1, 0.5, 880)");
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
        assert!(!HostRuntime::run("суруй(1)").contains("tones"));
        for bad in [
            "д.тон(10, 1, \"sine\", 1, 0, 0)",
            "д.тон(440, 11, \"sine\", 1, 0, 0)",
            "д.тон(440, 1, \"organ\", 1, 0, 0)",
            "д.тон(440, 1, \"sine\", 2, 0, 0)",
            "д.тон(440, 1, \"sine\", 1, 61, 0)",
            "д.тон(440, 1, \"sine\", 1, 0, 5)",
            "д.тон(440, 1)",
            "д.тон(440, 1, \"sine\", 1, 0, 0, 0, 0.1)",
            "д.тон(440, 1, \"sine\", 1, 0, 0, 0.01, 6)",
            "хас i иһигэр 0..257 { д.тон(440, 0.1, \"sine\", 1, 0, 0) }",
        ] {
            assert!(run(bad).contains(r#""ok":false"#), "{bad}");
        }

        // A repeat group marks only the sounds queued inside it and ends with the response.
        let looped = run("д.тон(440, 0.1, \"sine\", 1, 0, 0)
д.хатылаа(1.5)
д.тон(330, 0.1, \"sine\", 1, 0, 0)
д.сэмпл([0, 0.5], 8000)
д.хатылаа(0)
д.тон(220, 0.1, \"sine\", 1, 0, 0)
д.көрдөр(сөп)");
        assert!(looped.starts_with(r#"{"scope":true,"tones":["#), "{looped}");
        assert_eq!(looped.matches(r#""p":1.5"#).count(), 2, "{looped}");
        assert!(
            looped.contains(r#""f":330,"d":0.1,"w":"sine","v":1,"t":0,"g":0,"p":1.5}"#),
            "{looped}"
        );
        let mut rt = HostRuntime::default();
        let game = format!(
            "киллэр \"оонньуу\" о курдук
киллэр \"{SOUND}\" д курдук
д.хатылаа(2)
үлэ к(dt) {{ д.тон(440, 0.1, \"sine\", 1, 0, 0) }}
о.кадр(0, к)"
        );
        assert!(rt.start(&game).contains(r#""ok":true"#));
        assert!(
            !rt.step("0 0.04").contains(r#""p":"#),
            "an open group must not leak into frames"
        );
        for bad in [
            "д.хатылаа(0.01)",
            "д.хатылаа(601)",
            "д.хатылаа()",
            "д.көрдөр(\"x\")",
        ] {
            assert!(run(bad).contains(r#""ok":false"#), "{bad}");
        }
        assert!(run("д.көрдөр(сымыйа)").starts_with(r#"{"scope":false,"ok":true"#));

        let adsr = run("д.тон(440, 0.5, \"triangle\", 0.4, 0, 0, 0.02, 0.25)");
        assert!(
            adsr.contains(
                r#""f":440,"d":0.5,"w":"triangle","v":0.4,"t":0,"g":0,"a":0.02,"r":0.25"#
            ),
            "{adsr}"
        );

        // Raw PCM sample clips allow modules to synthesize custom waveforms in pure Taas.
        let pcm = run("д.сэмпл([0, 1, -1, 0.5], 8000, 0.75, 0.1)");
        assert!(
            pcm.contains(r#""pcm":[{"sr":8000,"v":0.75,"t":0.1,"b":""#),
            "{pcm}"
        );
        assert!(pcm.contains(r#""ok":true"#), "{pcm}");
        let pcm_stopped = run("д.сэмпл([0, 0.5, -0.5], 8000)\nд.чуумпур()");
        assert!(!pcm_stopped.contains(r#""pcm":"#), "{pcm_stopped}");
        for bad_pcm in [
            "д.сэмпл([], 8000)",
            "д.сэмпл(\"нет\", 8000)",
            "д.сэмпл([0, \"х\"], 8000)",
            "д.сэмпл([0], 1000)",
            "д.сэмпл([0], 96000)",
            "д.сэмпл([0], 8000, 2)",
        ] {
            assert!(run(bad_pcm).contains(r#""ok":false"#), "{bad_pcm}");
        }
    }
}
