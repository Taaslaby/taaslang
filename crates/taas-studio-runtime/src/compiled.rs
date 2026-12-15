//! Single-file portable Taas modules. This is a restricted profile of the same
//! verified package format used by the CLI, not an interpreter or native plugin.
use crate::{game::descriptor, json_str};
use std::collections::{BTreeMap, BTreeSet};
use taas_bytecode::chunk::OpCode;
use taas_bytecode::package::{self, Package};
use taas_bytecode::value::{FunctionObj, Value};
use taas_vm::Vm;

const MAGIC: &[u8; 8] = b"TAASMOD1";
pub const MAX_BYTES: usize = 256 * 1024;
const MAX_EXPORTS: usize = 64;
const MAX_ARGS: usize = 8;

pub struct Module {
    pub name: String,
    pub exports: Vec<(String, usize)>,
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
    if bytes.len() + MAGIC.len() > MAX_BYTES {
        return Err("Модуль превышает 256 КиБ".into());
    }
    let mut out = MAGIC.to_vec();
    out.extend(bytes);
    Ok(out)
}

impl Module {
    pub fn decode(bytes: &[u8]) -> Result<Self, String> {
        if bytes.len() > MAX_BYTES {
            return Err("Модуль превышает 256 КиБ".into());
        }
        let payload = bytes
            .strip_prefix(MAGIC)
            .ok_or("Неизвестный формат или версия модуля: ожидается TAASMOD1")?;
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
        Ok(Self {
            name: entry.name.clone(),
            exports,
            entry,
            fingerprint: package::checksum(bytes),
        })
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
        format!(
            r#"{{"ok":true,"version":1,"name":{},"exports":[{}],"fingerprint":"{:016x}"}}"#,
            json_str(&self.name),
            exports.join(","),
            self.fingerprint
        )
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
}
