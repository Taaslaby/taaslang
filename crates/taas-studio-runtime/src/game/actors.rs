//! Project actor IDs are stable; labels and costumes never address a handler.
//! A contact is a directed subscription to an undirected world-space test.
use super::{actor_box, Scene};
use std::collections::BTreeMap;
use taas_bytecode::value::Value;

#[derive(Default)]
pub(super) struct Actors {
    names: BTreeMap<u8, String>,
    listeners: BTreeMap<(u8, u8), Listener>,
}

struct Listener {
    handler: Value,
    inside: bool,
}

impl Actors {
    pub(super) fn has_listeners(&self) -> bool {
        !self.listeners.is_empty()
    }

    pub(super) fn reset_labels(&mut self) {
        self.names.clear();
    }

    // Optional metadata. Old projects retain their original frame shape.
    pub(super) fn append_frame(&self, out: &mut String) {
        use std::fmt::Write as _;
        if self.names.is_empty() {
            return;
        }
        out.push_str(r#""actorNames":{"#);
        for (index, (id, name)) in self.names.iter().enumerate() {
            if index != 0 {
                out.push(',');
            }
            let _ = write!(out, r#""{id}":{}"#, crate::json_str(name));
        }
        out.push_str("},");
    }
}

fn id(value: &Value) -> Result<u8, String> {
    match value {
        Value::Int(n @ 0..=16) => Ok(*n as u8),
        _ => Err("Нужен номер объекта: 0 для героя или 1…16 для спрайта.".into()),
    }
}

pub(super) fn label(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    if scene.events.sealed {
        return Err("Задайте имя спрайта при настройке игры.".into());
    }
    let id = id(&args[0])?;
    let Value::Str(raw) = &args[1] else {
        return Err("Для имени нужен текст.".into());
    };
    let name = raw.trim();
    if name.is_empty()
        || name.chars().count() > 24
        || !raw
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_'))
    {
        return Err(
            "Имя спрайта: от 1 до 24 знаков. Используйте буквы, цифры, пробел, - или _.".into(),
        );
    }
    let names = &mut scene.actors.names;
    if names.contains_key(&id) {
        return Err(format!(
            "У спрайта №{id} уже есть блок имени. Измените его."
        ));
    }
    let key = name.to_lowercase();
    if names.values().any(|other| other.to_lowercase() == key) {
        return Err("Это имя уже занято. Выберите другое.".into());
    }
    names.insert(id, name.to_owned());
    Ok(Value::Nil)
}

// AABB in world pixels; inclusive edges. No interaction with camera,
// texture alpha, sprite z order, motion or physics.
fn touching(scene: &Scene, left: u8, right: u8) -> bool {
    if left == right {
        return false;
    }
    match (actor_box(scene, left), actor_box(scene, right)) {
        (Some((ax, ay, ar)), Some((bx, by, br))) => {
            (ax - bx).abs() <= ar + br && (ay - by).abs() <= ar + br
        }
        _ => false,
    }
}

pub(super) fn relative(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let target = id(&args[0]).map_err(|_| "таарыйар: 0 — герой, 1…16 — номер спрайта")?;
    Ok(Value::Bool(touching(scene, scene.actor()?, target)))
}

pub(super) fn pair(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    Ok(Value::Bool(touching(scene, id(&args[0])?, id(&args[1])?)))
}

pub(super) fn listen(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    if scene.events.sealed {
        return Err("Объявите касания при настройке игры.".into());
    }
    let owner = id(&args[0])?;
    let target = id(&args[1])?;
    if owner == target {
        return Err("Спрайт не касается самого себя. Выберите другую цель.".into());
    }
    let listeners = &mut scene.actors.listeners;
    if listeners.contains_key(&(owner, target)) {
        return Err(format!("У №{owner} уже есть событие касания с №{target}."));
    }
    if listeners.len() >= 64 {
        return Err("Не более 64 событий касания в одной игре.".into());
    }
    listeners.insert(
        (owner, target),
        Listener {
            handler: args[2].clone(),
            inside: false,
        },
    );
    Ok(Value::Nil)
}

pub(super) fn validate(scene: &Scene) -> Result<(), String> {
    // References, unlike placement, never silently add a hero or a sprite.
    let check = |id| {
        let exists = if id == 0 {
            scene.events.hero
        } else {
            scene.sprites.iter().any(|s| s.id == id)
        };
        if exists {
            Ok(())
        } else {
            Err(format!("Сначала добавьте объект №{id} в начало игры."))
        }
    };
    for &id in scene.actors.names.keys() {
        check(id)?;
    }
    for &(owner, target) in scene.actors.listeners.keys() {
        check(owner)?;
        check(target)?;
    }
    Ok(())
}

// Snapshot *all* rising edges before invoking *any* handler. BTreeMap
// order is owner, then target, independent of registration and paint order.
// Effects (move/hide) cannot cancel a peer's already sampled event; they
// affect the next sample. No recursive overlap resolution or per-frame queue.
pub(super) fn sample(scene: &mut Scene) -> Vec<(u8, Value)> {
    let mut changes = Vec::new();
    for (&pair, listener) in &scene.actors.listeners {
        let now = touching(scene, pair.0, pair.1);
        if now != listener.inside {
            changes.push((pair, now));
        }
    }
    let mut entered = Vec::new();
    for (pair, inside) in changes {
        let listener = scene.actors.listeners.get_mut(&pair).unwrap();
        listener.inside = inside;
        if inside {
            entered.push((pair.0, listener.handler.clone()));
        }
    }
    entered
}

#[cfg(test)]
#[path = "actors_tests.rs"]
mod tests;
