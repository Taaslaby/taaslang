//! Single-file portable Taas modules. This is a restricted profile of the same
//! verified package format used by the CLI, not an interpreter or native plugin.
use crate::{game::descriptor, json_str};
use std::collections::{BTreeMap, BTreeSet};
use taas_bytecode::chunk::OpCode;
use taas_bytecode::package::{self, Package};
use taas_bytecode::value::{FunctionObj, Value};
use taas_vm::Vm;

const MAGIC_V1: &[u8; 8] = b"TAASMOD1";
const MAGIC_V2: &[u8; 8] = b"TAASMOD2";
pub const MAX_BYTES: usize = 256 * 1024;
const MAX_MANIFEST_BYTES: usize = 64 * 1024;
const MAX_EXPORTS: usize = 64;
const MAX_ARGS: usize = 8;
const SAFE_V2_IMPORTS: &[&str] = &["строка", "тензор", crate::library::SOUND];

#[derive(Debug)]
pub struct Module {
    pub version: u8,
    pub name: String,
    pub exports: Vec<(String, usize)>,
    pub needs: Vec<String>,
    pub manifest: Option<String>,
    entry: FunctionObj,
    fingerprint: u64,
}

fn identifier(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.chars()
            .enumerate()
            .all(|(i, c)| c == '_' || c.is_alphabetic() || (i > 0 && c.is_ascii_digit()))
}

fn check_name(name: &str) -> Result<(), String> {
    if !identifier(name)
        || descriptor::NAMES.contains(&name)
        || crate::library::is_reserved(name)
        || taas_vm::stdlib::MODULE_NAMES.contains(&name)
    {
        return Err("Недопустимое или зарезервированное имя модуля".into());
    }
    Ok(())
}

fn validate_manifest_json(manifest: &str) -> Result<(), String> {
    if manifest.is_empty() || manifest.len() > MAX_MANIFEST_BYTES {
        return Err("Манифест модуля должен быть от 1 байта до 64 КиБ".into());
    }
    let trimmed = manifest.trim();
    if !trimmed.starts_with('{') || !trimmed.ends_with('}') {
        return Err("Манифест модуля должен быть JSON-объектом".into());
    }
    // Reject active markup or external references even before Studio validates the schema.
    let lower = trimmed.to_ascii_lowercase();
    for bad in [
        "<script",
        "javascript:",
        "onerror",
        "onload",
        "foreignobject",
        "url(",
        "href=",
        "xlink:",
        "data:",
    ] {
        if lower.contains(bad) {
            return Err(format!("Манифест содержит запрещённый фрагмент «{bad}»"));
        }
    }
    if trimmed.bytes().any(|b| b < 0x20 && !matches!(b, b'\n' | b'\r' | b'\t')) {
        return Err("Манифест содержит недопустимые управляющие символы".into());
    }
    Ok(())
}

pub fn compile(name: &str, source: &str) -> Result<Vec<u8>, String> {
    check_name(name)?;
    if source.len() > MAX_BYTES {
        return Err("Исходник модуля превышает 256 КиБ".into());
    }
    // No absolute filenames or source texts in the portable file. The logical
    // name lives inside the checksummed body, not in a user-supplied path.
    let mut entry = taas_bytecode::compile_source(source)?;
    entry.name = name.to_owned();
    inspect(&entry)?;
    let bytes = package::encode(&Package {
        entry,
        modules: BTreeMap::new(),
    })?;
    if bytes.len() + MAGIC_V1.len() > MAX_BYTES {
        return Err("Модуль превышает 256 КиБ".into());
    }
    let mut out = MAGIC_V1.to_vec();
    out.extend(bytes);
    Ok(out)
}

pub fn compile_v2(name: &str, source: &str, manifest_json: &str) -> Result<Vec<u8>, String> {
    check_name(name)?;
    validate_manifest_json(manifest_json)?;
    if source.len() > MAX_BYTES {
        return Err("Исходник модуля превышает 256 КиБ".into());
    }
    let mut entry = taas_bytecode::compile_source(source)?;
    entry.name = name.to_owned();
    inspect_v2(&entry)?;
    let manifest_bytes = manifest_json.trim().as_bytes();
    let bc_bytes = package::encode(&Package {
        entry,
        modules: BTreeMap::new(),
    })?;
    let total = MAGIC_V2.len() + 4 + manifest_bytes.len() + bc_bytes.len() + 8;
    if total > MAX_BYTES {
        return Err("Модуль превышает 256 КиБ".into());
    }
    let mut out = Vec::with_capacity(total);
    out.extend_from_slice(MAGIC_V2);
    out.extend_from_slice(&(manifest_bytes.len() as u32).to_le_bytes());
    out.extend_from_slice(manifest_bytes);
    out.extend_from_slice(&bc_bytes);
    let sum = package::checksum(&out);
    out.extend_from_slice(&sum.to_le_bytes());
    Ok(out)
}

impl Module {
    pub fn decode(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() > MAX_BYTES {
            return Err("Модуль превышает 256 КиБ".into());
        }
        if let Some(payload) = bytes.strip_prefix(MAGIC_V1) {
            if !payload.starts_with(b"TAASBC12") {
                return Err("Для TAASMOD1 требуется байткод TAASBC12".into());
            }
            let package = package::decode(payload)?;
            if !package.modules.is_empty() {
                return Err("Модуль v1 не может содержать вложенные модули".into());
            }
            let entry = package.entry;
            check_name(&entry.name)?;
            let exports = inspect(&entry)?;
            return Ok(Self {
                version: 1,
                name: entry.name.clone(),
                exports,
                needs: Vec::new(),
                manifest: None,
                entry,
                fingerprint: package::checksum(bytes),
            });
        }
        if let Some(rest) = bytes.strip_prefix(MAGIC_V2) {
            if rest.len() < 12 {
                return Err("Повреждённый заголовок TAASMOD2".into());
            }
            let body = &bytes[..bytes.len() - 8];
            let expected = u64::from_le_bytes(
                bytes[bytes.len() - 8..]
                    .try_into()
                    .map_err(|_| "Неверная контрольная сумма TAASMOD2")?,
            );
            if package::checksum(body) != expected {
                return Err("Контрольная сумма модуля не совпадает".into());
            }
            let manifest_len = u32::from_le_bytes(
                rest[..4]
                    .try_into()
                    .map_err(|_| "Неверная длина манифеста TAASMOD2")?,
            ) as usize;
            let body_rest = &rest[4..rest.len() - 8];
            if manifest_len == 0 || manifest_len > MAX_MANIFEST_BYTES || manifest_len > body_rest.len() {
                return Err("Некорректный размер манифеста TAASMOD2".into());
            }
            let manifest = std::str::from_utf8(&body_rest[..manifest_len])
                .map_err(|_| "Манифест TAASMOD2 должен быть в UTF-8")?
                .to_owned();
            validate_manifest_json(&manifest)?;
            let payload = &body_rest[manifest_len..];
            if !payload.starts_with(b"TAASBC12") {
                return Err("Для TAASMOD2 требуется байткод TAASBC12".into());
            }
            let package = package::decode(payload)?;
            if !package.modules.is_empty() {
                return Err("Модуль v2 не может содержать вложенные модули".into());
            }
            let entry = package.entry;
            check_name(&entry.name)?;
            let (exports, needs) = inspect_v2(&entry)?;
            return Ok(Self {
                version: 2,
                name: entry.name.clone(),
                exports,
                needs,
                manifest: Some(manifest),
                entry,
                fingerprint: package::checksum(bytes),
            });
        }
        Err("Неизвестный формат или версия модуля: ожидается TAASMOD1 или TAASMOD2".into())
    }

    pub fn install(&self, vm: &mut Vm) {
        vm.set_packaged_modules(BTreeMap::from([(self.name.clone(), self.entry.clone())]));
    }

    pub fn install_all<'a>(vms: &mut Vm, modules: impl IntoIterator<Item = &'a Self>) {
        vms.set_packaged_modules(
            modules
                .into_iter()
                .map(|module| (module.name.clone(), module.entry.clone()))
                .collect(),
        );
    }

    pub fn fingerprint(&self) -> u64 {
        self.fingerprint
    }

    pub fn describe(&self) -> String {
        let exports: Vec<_> = self
            .exports
            .iter()
            .map(|(name, arity)| format!(r#"{{"name":{},"arity":{arity}}}"#, json_str(name)))
            .collect();
        if let Some(manifest) = &self.manifest {
            let needs: Vec<_> = self.needs.iter().map(|n| json_str(n)).collect();
            format!(
                r#"{{"ok":true,"version":{},"name":{},"exports":[{}],"needs":[{}],"manifest":{},"fingerprint":"{:016x}"}}"#,
                self.version,
                json_str(&self.name),
                exports.join(","),
                needs.join(","),
                manifest,
                self.fingerprint
            )
        } else {
            format!(
                r#"{{"ok":true,"version":1,"name":{},"exports":[{}],"fingerprint":"{:016x}"}}"#,
                json_str(&self.name),
                exports.join(","),
                self.fingerprint
            )
        }
    }
}

// Read only declarations. In particular, never run a module to discover its exports.
fn inspect(entry: &FunctionObj) -> Result<Vec<(String, usize)>, String> {
    use OpCode::*;
    let [declarations @ .., Nil, Return] = entry.chunk.code.as_slice() else {
        return Err("Неверное завершение модуля".into());
    };
    let n = entry.chunk.constants.len();
    if entry.source.is_some() || !(1..=MAX_EXPORTS).contains(&n) || declarations.len() != 2 * n {
        return Err("В модуле v1 допустимы только 1–64 объявления функций верхнего уровня".into());
    }
    let mut exports = Vec::new();
    let mut names = BTreeSet::new();
    for (i, pair) in declarations.chunks_exact(2).enumerate() {
        let [Closure(index, captures), DefineGlobal(name, _, None)] = pair else {
            return Err("Модуль v1 допускает только объявления функций".into());
        };
        let Value::Function(f) = &entry.chunk.constants[i] else {
            return Err("Экспорт модуля должен быть функцией".into());
        };
        if *index != i
            || !captures.is_empty()
            || f.source.is_some()
            || f.name != *name
            || !identifier(name)
            || !names.insert(name)
            || f.arity > MAX_ARGS
        {
            return Err("Неверное имя, повтор экспорта, захват или более 8 аргументов".into());
        }
        if f.chunk
            .constants
            .iter()
            .any(|c| matches!(c, Value::Function(_)))
        {
            return Err("Вложенные функции в модуле v1 не поддерживаются".into());
        }
        // Positive allowlist: no imports, host/global calls, closures, mutation
        // of a caller's collections, native handles or threads in module bodies.
        for op in &f.chunk.code {
            match op {
                Const(_) | Nil | True | False | Pop | Dup(_) | GetLocal(_) | SetLocal(_) |
                Trace | AssertType(..) | ToFloat32 | ToFloat64 | Add | Sub | Mul | Div | Mod |
                Neg | Not | Eq | Neq | Lt | LtEq | Gt | GtEq | And | Or |
                Jump(_) | JumpIfFalse(_) | Return => {}
                _ => return Err(format!("В функции «{name}» операция вне профиля v1: допускаются локальные вычисления без импортов и вызовов")),
            }
        }
        exports.push((name.clone(), f.arity));
    }
    Ok(exports)
}

fn check_v2_function(func: &FunctionObj, needs: &mut BTreeSet<String>, depth: usize) -> Result<(), String> {
    use OpCode::*;
    if depth > 16 {
        return Err("Слишком глубокая вложенность функций в модуле v2".into());
    }
    if func.source.is_some() {
        return Err("Исходный текст не должен попадать в TAASMOD2".into());
    }
    for op in &func.chunk.code {
        match op {
            Import(spec) => {
                if !SAFE_V2_IMPORTS.contains(&spec.as_str()) {
                    return Err(format!(
                        "Модуль v2 не может подключать «{spec}» (разрешены: {})",
                        SAFE_V2_IMPORTS.join(", ")
                    ));
                }
                needs.insert(spec.clone());
            }
            Spawn(_) => return Err("Потоки не поддерживаются в модуле v2".into()),
            GetGlobal(name) if matches!(name.as_str(), "киллэрии" | "ввод") => {
                return Err(format!("Глобальная функция «{name}» запрещена в модуле v2"));
            }
            Const(_)
            | Nil
            | True
            | False
            | Pop
            | Dup(_)
            | GetLocal(_)
            | SetLocal(_)
            | GetUpvalue(_)
            | SetUpvalue(_)
            | CloseUpvalue
            | GetGlobal(_)
            | DefineGlobal(..)
            | SetGlobal(_)
            | AssertType(..)
            | ToFloat32
            | ToFloat64
            | MakeMatrix2
            | MakeVector32 { .. }
            | Add
            | Sub
            | Mul
            | MatMul
            | Div
            | Mod
            | Neg
            | Not
            | Eq
            | Neq
            | Lt
            | LtEq
            | Gt
            | GtEq
            | And
            | Or
            | In
            | MakeRange(_)
            | Jump(_)
            | JumpIfFalse(_)
            | MakeArray(_)
            | MakeDict(_)
            | GetIndex
            | SetIndex
            | DefineClass(..)
            | GetProp(_)
            | SetProp(_)
            | JumpIfPropTargetNotVector(_)
            | WithVectorComponent(_)
            | Call(_)
            | Closure(..)
            | MakeThunk(_)
            | Force
            | Return
            | Trace
            | IterStart(_)
            | IterNext(..) => {}
        }
    }
    for constant in &func.chunk.constants {
        if let Value::Function(nested) = constant {
            check_v2_function(nested, needs, depth + 1)?;
        }
    }
    Ok(())
}

type InspectedV2 = (Vec<(String, usize)>, Vec<String>);

// Static inspection for TAASMOD2: discovers top-level exported functions and
// verifies every opcode/import without executing the module.
fn inspect_v2(entry: &FunctionObj) -> Result<InspectedV2, String> {
    use OpCode::*;
    let mut needs = BTreeSet::new();
    check_v2_function(entry, &mut needs, 0)?;

    let mut exports = Vec::new();
    let mut names = BTreeSet::new();
    let code = entry.chunk.code.as_slice();
    for pair in code.windows(2) {
        if let [Closure(index, _), DefineGlobal(name, _, _)] = pair {
            if let Some(Value::Function(f)) = entry.chunk.constants.get(*index) {
                if f.name == *name && identifier(name) && names.insert(name.clone()) {
                    if f.arity > MAX_ARGS {
                        return Err(format!("Функция «{name}» принимает более {MAX_ARGS} аргументов"));
                    }
                    exports.push((name.clone(), f.arity));
                }
            }
        }
    }
    if !(1..=MAX_EXPORTS).contains(&exports.len()) {
        return Err("Модуль v2 должен объявлять 1–64 функции верхнего уровня".into());
    }
    Ok((exports, needs.into_iter().collect()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::StudioRuntime;
    const SOURCE: &str = "үлэ иккилээ(x) { биэр x * 2 }";
    const DEMO: &str = "киллэр \"икки\" м курдук\nсуруй(м.иккилээ(21))";

    #[test]
    fn version_checksum_and_size_fail_before_installation() {
        let bytes = compile("икки", SOURCE).unwrap();
        assert_eq!(bytes, compile("икки", SOURCE).unwrap());
        assert!(!bytes.windows(SOURCE.len()).any(|x| x == SOURCE.as_bytes()));
        let mut rt = StudioRuntime::default();
        assert!(rt.install_module(&bytes).contains(r#""ok":true"#));
        let mut bad = bytes.clone();
        bad[7] = b'9';
        assert!(rt.install_module(&bad).contains("TAASMOD1"));
        assert!(Module::decode(&bytes[..bytes.len() - 1]).is_err());
        let mut bad = bytes.clone();
        *bad.last_mut().unwrap() ^= 1;
        assert!(rt.install_module(&bad).contains("сумма"));
        assert!(Module::decode(&vec![0; MAX_BYTES + 1]).is_err());
        assert!(rt.execute(DEMO).contains(r#""output":["42"]"#));
        assert!(rt
            .execute(&DEMO.replace("21", ""))
            .contains(r#""ok":false"#));
        assert!(rt
            .execute(&DEMO.replace("иккилээ", "missing"))
            .contains(r#""ok":false"#));
        rt.stop();
        assert!(rt.execute(DEMO).contains(r#""output":["42"]"#));
    }

    #[test]
    fn story_name_is_reserved_by_studio_not_the_legacy_codec() {
        let bytes = compile("кэпсээн", SOURCE).unwrap();
        let module = Module::decode(&bytes).unwrap();
        assert_eq!(module.name, "кэпсээн");
        let mut vm = Vm::new(true);
        module.install(&mut vm);
        let source = DEMO.replace("икки\"", "кэпсээн\"");
        vm.run(taas_bytecode::compile_source(&source).unwrap())
            .unwrap();
        assert_eq!(vm.take_output(), ["42"]);
        assert!(crate::inspect_module(&bytes).contains(r#""ok":false"#));
        assert!(StudioRuntime::default()
            .install_module(&bytes)
            .contains(r#""ok":false"#));
    }

    #[test]
    fn no_host_capability_or_top_level_effects() {
        assert!(compile("оонньуу", SOURCE).is_err());
        assert!(compile("файл", SOURCE).is_err());
        assert!(compile("m", "суруй(1)").is_err());
        assert!(compile("m", "үлэ f(x) { суруй(x) }").is_err());
        assert!(compile("m", "киллэр \"строка\" с курдук\nүлэ f(x) { биэр x }").is_err());
    }

    #[test]
    fn neural_module_supports_locals_loops_and_runs_within_studio_budget() {
        let bytes = include_bytes!("../../../examples/modules/нейро.taasm");
        let demo = include_str!("../../../examples/modules/нейро_demo.taas");
        let mut rt = StudioRuntime::default();
        let info = rt.install_module(bytes);
        assert!(info.contains(r#""ok":true"#) && info.contains(r#""name":"нейро""#));
        assert!(info.contains(r#""name":"үөрэт_xor","arity":1"#));
        assert!(info.contains(r#""name":"спираль_таай","arity":2"#));
        assert!(info.contains(r#""name":"оонньуу_ыстан","arity":4"#));
        let out = rt.execute(demo);
        assert!(out.contains(r#""ok":true"#), "{out}");
        assert!(out.contains("....######...."), "{out}");
        assert!(out.contains("ыстан=1"), "{out}");
        assert!(out.contains("ыстан=0"), "{out}");
    }

    #[test]
    fn neural_taasm_plays_and_beats_all_three_game_levels_without_keys() {
        let bytes = include_bytes!("../../../examples/modules/нейро.taasm");
        let mut rt = StudioRuntime::default();
        assert!(rt.install_module(bytes).contains(r#""ok":true"#));

        let jump_ai = include_str!("../../../examples/game/ai_jump.taas")
            .replace("../modules/нейро", "нейро");
        let mut frame = rt.start(&jump_ai);
        assert!(frame.contains(r#""ok":true"#), "{frame}");
        for _ in 0..95 {
            frame = rt.step("0 0.08");
        }
        assert!(frame.contains("Нейро-Таас барытын хомуйда!"), "{frame}");

        let world_ai = include_str!("../../../examples/game/ai_world.taas")
            .replace("../modules/нейро", "нейро");
        frame = rt.start(&world_ai);
        assert!(frame.contains(r#""ok":true"#), "{frame}");
        for _ in 0..90 {
            frame = rt.step("0 0.08");
        }
        assert!(frame.contains("Улахан эйгэҕэ барыта хомулунна!"), "{frame}");

        // The same autopilot on the coin field: only the sensor code is written
        // in Taas, from generic queries; the core knows nothing about coins.
        let coins_ai = include_str!("../../../examples/game/coins.taas").replace(
            "о.кадр(1, спрайт_1_кадр)",
            r#"киллэр "нейро" н курдук
үлэ автопилот(dt) {
    баар цель = о.чугас("монета")
    өскөтүн цель == суох буоллаҕына { биэр }
    баар dx = цель.x - о.x()
    баар dy = цель.y - о.y()
    о.хамсат(170 * н.оонньуу_туора(dx, dy) * dt, 170 * н.оонньуу_туруору(dx, dy) * dt)
}
о.кадр(1, автопилот)"#,
        );
        frame = rt.start(&coins_ai);
        assert!(frame.contains(r#""ok":true"#), "{frame}");
        for _ in 0..90 {
            frame = rt.step("0 0.08");
        }
        assert!(frame.contains("Бары монеталар хомулуннулар!"), "{frame}");
    }

    #[test]
    fn taasm_v2_packages_manifest_icon_safe_capabilities_and_rejects_tampering() {
        let src = r#"
киллэр "дорҕоон" д курдук
киллэр "строка" с курдук
баар тон_гц = 440
үлэ хомус(гц) {
    баар буф = []
    хас i иһигэр 0..16 {
        эп(буф, синус(i * 0.25) * 0.6)
    }
    д.сэмпл(буф, 8000, 0.5, 0)
    биэр уһуна(с.разбить("а б в"))
}
үлэ сыана(x) { биэр x + тон_гц }
"#;
        let manifest = r##"{"schema":1,"id":"khomus","name":"хомус_тест","version":1,"alias":"хом","title":{"sah":"Хомус","ru":"Хомус"},"about":{"sah":"Тест","ru":"Тест"},"colour":"#0f766e","icon":"<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"><circle cx=\"12\" cy=\"12\" r=\"8\" fill=\"currentColor\"/></svg>","blocks":[{"id":"play","call":"хомус","kind":"statement","label":"хомус %1 Гц","tip":{"sah":"Оонньоо","ru":"Сыграть"},"args":[{"slot":"HZ","type":"number","default":220}]}]}"##;

        let bytes = compile_v2("хомус_тест", src, manifest).unwrap();
        assert!(bytes.starts_with(b"TAASMOD2"));
        let decoded = Module::decode(&bytes).unwrap();
        assert_eq!(decoded.version, 2);
        assert_eq!(decoded.name, "хомус_тест");
        assert_eq!(decoded.exports, vec![("хомус".into(), 1), ("сыана".into(), 1)]);
        assert_eq!(decoded.needs, vec!["дорҕоон".to_string(), "строка".to_string()]);
        let info = decoded.describe();
        assert!(info.contains(r#""version":2"#) && info.contains(r#""manifest":{"#), "{info}");

        // Runs in StudioRuntime with PCM output from pure Taas synthesis!
        let mut rt = StudioRuntime::default();
        assert!(rt.install_module(&bytes).contains(r#""version":2"#));
        let out = rt.execute("киллэр \"хомус_тест\" х курдук\nсуруй(х.хомус(220))\nсуруй(х.сыана(10))");
        assert!(out.contains(r#""ok":true"#), "{out}");
        assert!(out.contains(r#""pcm":[{"sr":8000"#), "{out}");
        assert!(out.contains(r#""output":["3","450"]"#), "{out}");

        // Tampering with manifest byte invalidates the v2 checksum.
        let mut bad = bytes.clone();
        bad[16] ^= 1;
        assert!(Module::decode(&bad).unwrap_err().contains("Контрольная сумма"));

        // Unsafe imports and active SVG markup are rejected before packaging.
        assert!(compile_v2("плохой", "киллэр \"файл\" ф курдук\nүлэ f() { биэр 1 }", manifest).is_err());
        assert!(compile_v2("плохой", "үлэ f() { биэр 1 }", r#"{"icon":"<script>alert(1)</script>"}"#).is_err());
    }
}
