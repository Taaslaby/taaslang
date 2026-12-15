//! Named scenes (menu, levels, victory screen).
//! Switching scenes resets world objects, events and HUD while keeping all
//! user VM variables (score, lives, progress) and registered scene builders.
use super::objects::check_word;
use super::{events, Scene};
use std::collections::BTreeMap;
use std::sync::{Arc, Mutex};
use taas_bytecode::value::Value;
use taas_vm::Vm;

const LOCK: &str = "Сцена недоступна";
const MAX_SCENES: usize = 32;
const MAX_TRANSITIONS: usize = 8;

#[derive(Default)]
pub(crate) struct Levels {
    scenes: BTreeMap<String, Value>,
    pub(crate) current: String,
    pub(crate) pending: Option<String>,
    /// Top-level event registrations shared across named scenes.
    pub(crate) shared: Vec<(u32, events::Registration)>,
}

fn scene_name(value: &Value) -> Result<String, String> {
    let Value::Str(raw) = value else {
        return Err("Для имени сцены нужен текст.".into());
    };
    Ok(check_word(raw, "Сцена")?.to_owned())
}

pub(crate) fn declare(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let name = scene_name(&args[0])?;
    if !scene.levels.scenes.contains_key(&name) && scene.levels.scenes.len() >= MAX_SCENES {
        return Err(format!("В игре не более {MAX_SCENES} сцен."));
    }
    scene.levels.scenes.insert(name, args[1].clone());
    Ok(Value::Nil)
}

pub(crate) fn goto(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let name = scene_name(&args[0])?;
    if !scene.levels.scenes.contains_key(&name) {
        return Err(format!("Сцена «{name}» не объявлена."));
    }
    scene.levels.pending = Some(name);
    if scene.events.active.is_some() {
        scene.events.stop = true;
    }
    Ok(Value::Nil)
}

pub(crate) fn current(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Str(Arc::new(scene.levels.current.clone())))
}

/// Apply any pending scene transition(s), resetting objects/events/HUD and
/// running the target scene's builder + start handlers.
pub(crate) fn flush(vm: &mut Vm, scene: &Arc<Mutex<Scene>>) -> Result<bool, String> {
    let mut switched = false;
    for _ in 0..MAX_TRANSITIONS {
        let next = {
            let mut guard = scene.lock().map_err(|_| LOCK)?;
            let Some(name) = guard.levels.pending.take() else {
                return Ok(switched);
            };
            let Some(builder) = guard.levels.scenes.get(&name).cloned() else {
                return Err(format!("Сцена «{name}» не объявлена."));
            };
            guard.reset_for_scene(name);
            guard.events.tasks.advance(0);
            builder
        };
        switched = true;
        events::invoke(vm, scene, 0, None, next)?;
        events::begin(vm, scene)?;
    }
    let has_more = scene
        .lock()
        .map_err(|_| LOCK)?
        .levels
        .pending
        .is_some();
    if has_more {
        return Err("Слишком много переходов между сценами за один шаг.".into());
    }
    Ok(switched)
}
