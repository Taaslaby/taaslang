//! Handlers are ordinary Taas closures owned by objects (or by the stage, №0).
//! One cooperative scheduler runs them in a fixed, documented order.
use super::objects::{Contact, Handlers, Target};
use super::{number, tasks, Scene};
use std::collections::{BTreeSet, VecDeque};
use std::sync::{Arc, Mutex};
use taas_bytecode::value::Value;
use taas_vm::runtime::Callback;
use taas_vm::Vm;

const LOCK: &str = "Сцена недоступна";
const MAX_MESSAGES: usize = 64;
const MAX_CALLS: usize = 2048;
const CASCADE: &str = "Слишком много сообщений или копий за шаг. Проверьте, не вызывают ли события друг друга по кругу.";

#[derive(Clone)]
pub(crate) enum Registration {
    Start(Value),
    Frame(Value),
    Click(Value),
    CloneStart(Value),
    Receive(String, Value),
    KeyPress(String, Value),
    Contact(Target, Value),
}

#[derive(Default)]
pub(crate) struct Events {
    pub(crate) sealed: bool,
    /// The object whose script is running; 0 is the stage.
    pub(crate) active: Option<u32>,
    /// The other object of the contact being handled.
    pub(crate) other: Option<u32>,
    /// The running script deleted its own object and must end.
    pub(crate) stop: bool,
    pub(crate) tasks: tasks::Tasks,
    pub(crate) stage: Handlers,
    messages: VecDeque<String>,
    /// New copies whose clone-start handler has not run yet.
    pub(crate) spawned: VecDeque<u32>,
    pub(crate) registrations: Vec<(u32, Registration)>,
}

fn owner(value: &Value) -> Result<u32, String> {
    match value {
        Value::Int(n) if (0..=i64::from(super::objects::MAX_DECLARED)).contains(n) => Ok(*n as u32),
        _ => Err(format!(
            "Владелец события: 0 — сцена или номер объекта 1…{}.",
            super::objects::MAX_DECLARED
        )),
    }
}

fn register(scene: &mut Scene, id: &Value, registration: Registration) -> Result<Value, String> {
    if scene.events.sealed {
        return Err("Объявляйте события при настройке игры, а не внутри другого события.".into());
    }
    let id = owner(id)?;
    if id == 0
        && matches!(
            registration,
            Registration::Click(_) | Registration::CloneStart(_) | Registration::Contact(..)
        )
    {
        return Err(
            "У сцены (№0) нет тела: клик, касание и копии бывают только у объектов.".into(),
        );
    }
    scene.events.registrations.push((id, registration));
    Ok(Value::Nil)
}

pub(crate) fn on_start(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    register(scene, &args[0], Registration::Start(args[1].clone()))
}
pub(crate) fn on_frame(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    register(scene, &args[0], Registration::Frame(args[1].clone()))
}
pub(crate) fn on_click(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    register(scene, &args[0], Registration::Click(args[1].clone()))
}
pub(crate) fn on_clone(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    register(scene, &args[0], Registration::CloneStart(args[1].clone()))
}
pub(crate) fn on_receive(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let name = message_name(&args[1])?.to_owned();
    register(
        scene,
        &args[0],
        Registration::Receive(name, args[2].clone()),
    )
}
pub(crate) fn on_key(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let key = super::key_name(&args[1])?.to_owned();
    register(
        scene,
        &args[0],
        Registration::KeyPress(key, args[2].clone()),
    )
}
pub(crate) fn on_contact(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let target = super::target(&args[1])?;
    if let (Value::Int(a), Target::Object(b)) = (&args[0], &target) {
        if *a == i64::from(*b) {
            return Err("Объект не касается самого себя. Выберите другую цель.".into());
        }
    }
    register(
        scene,
        &args[0],
        Registration::Contact(target, args[2].clone()),
    )
}

fn message_name(value: &Value) -> Result<&str, String> {
    let Value::Str(raw) = value else {
        return Err("Для имени сообщения нужен текст.".into());
    };
    let text = raw.trim();
    if text.is_empty() || text.chars().count() > 64 || raw.chars().any(char::is_control) {
        return Err("Имя сообщения: от 1 до 64 знаков в одну строку.".into());
    }
    Ok(text)
}

pub(crate) fn send(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let name = message_name(&args[0])?.to_owned();
    let queue = &mut scene.events.messages;
    if queue.len() >= MAX_MESSAGES {
        return Err(CASCADE.into());
    }
    queue.push_back(name);
    Ok(Value::Nil)
}

pub(crate) fn show(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let object = scene.me_mut()?;
    object.visible = true;
    object.blink_us = 0;
    Ok(Value::Nil)
}
pub(crate) fn hide(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let object = scene.me_mut()?;
    object.visible = false;
    object.blink_us = 0;
    Ok(Value::Nil)
}
pub(crate) fn blink(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let ms = number(&args[0])?;
    if !(40.0..=5000.0).contains(&ms) {
        return Err("Мигание: от 40 до 5000 мс".into());
    }
    let object = scene.me_mut()?;
    object.visible = true;
    object.blink_us = (ms * 1000.0).round() as u32;
    Ok(Value::Nil)
}

fn duplicate(kind: &str, id: u32) -> String {
    format!("У №{id} уже есть событие «{kind}». Соедините команды в одну стопку.")
}

fn put(slot: &mut Option<Value>, value: &Value, kind: &str, id: u32) -> Result<(), String> {
    if slot.is_some() {
        return Err(duplicate(kind, id));
    }
    *slot = Some(value.clone());
    Ok(())
}

fn apply(handlers: &mut Handlers, id: u32, registration: &Registration) -> Result<(), String> {
    match registration {
        Registration::Start(f) => put(&mut handlers.start, f, "старт", id),
        Registration::Frame(f) => put(&mut handlers.frame, f, "каждый кадр", id),
        Registration::Click(f) => put(&mut handlers.click, f, "клик", id),
        Registration::CloneStart(f) => put(&mut handlers.clone_start, f, "старт копии", id),
        Registration::Receive(name, f) => {
            if handlers.receive.iter().any(|(n, _)| n == name) {
                return Err(duplicate(&format!("сообщение «{name}»"), id));
            }
            handlers.receive.push((name.clone(), f.clone()));
            Ok(())
        }
        Registration::KeyPress(key, f) => {
            if handlers.key_press.iter().any(|(k, _)| k == key) {
                return Err(duplicate(&format!("клавиша «{key}»"), id));
            }
            handlers.key_press.push((key.clone(), f.clone()));
            Ok(())
        }
        Registration::Contact(target, f) => {
            let same = |t: &Target| match (t, target) {
                (Target::Object(a), Target::Object(b)) => a == b,
                (Target::Tag(a), Target::Tag(b)) => a == b,
                _ => false,
            };
            if handlers.contacts.iter().any(|c| same(&c.target)) {
                return Err(duplicate("касание", id));
            }
            handlers.contacts.push(Contact {
                target: target.clone(),
                handler: f.clone(),
                inside: BTreeSet::new(),
            });
            Ok(())
        }
    }
}

pub(crate) fn invoke(
    vm: &mut Vm,
    scene: &Arc<Mutex<Scene>>,
    id: u32,
    other: Option<u32>,
    callback: Value,
) -> Result<(), String> {
    tasks::run(vm, scene, id, other, false, Callback::Start(callback))
}

/// Seal the setup: attach every declared handler (also to copies made during
/// setup), then run start handlers, setup copies and queued messages.
pub(crate) fn begin(vm: &mut Vm, scene: &Arc<Mutex<Scene>>) -> Result<(), String> {
    let mut start = Vec::new();
    {
        let mut guard = scene.lock().map_err(|_| LOCK)?;
        let scene = &mut *guard;
        let registrations = std::mem::take(&mut scene.events.registrations);
        for (id, registration) in &registrations {
            if *id == 0 {
                apply(&mut scene.events.stage, 0, registration)?;
                continue;
            }
            scene.objects.require(*id).map_err(|_| {
                format!("Событие для №{id}: сначала добавьте этот объект в настройку игры.")
            })?;
            for object in scene.objects.iter_mut().filter(|o| o.origin == *id) {
                apply(&mut object.handlers, *id, registration)?;
            }
        }
        // Top-level sprite hats declared before the initial scene jump apply
        // automatically in every scene that creates that object ID.
        let shared = scene.levels.shared.clone();
        for (id, registration) in &shared {
            if *id == 0 {
                let _ = apply(&mut scene.events.stage, 0, registration);
                continue;
            }
            if scene.objects.get(*id).is_none() {
                continue;
            }
            for object in scene.objects.iter_mut().filter(|o| o.origin == *id) {
                let _ = apply(&mut object.handlers, *id, registration);
            }
        }
        scene.events.sealed = true;
        scene.events.tasks.advance(0);
        if let Some(f) = scene.events.stage.start.take() {
            start.push((0, f));
        }
        for object in scene.objects.iter_mut() {
            if object.id == object.origin {
                if object.template {
                    continue;
                }
                if let Some(f) = object.handlers.start.take() {
                    start.push((object.id, f));
                }
            } else {
                object.handlers.start = None;
                scene.events.spawned.push_back(object.id);
            }
        }
    }
    for (id, callback) in start {
        invoke(vm, scene, id, None, callback)?;
    }
    drain(vm, scene, &mut Budget::default())
}

#[derive(Default)]
pub(crate) struct Budget {
    messages: usize,
    calls: usize,
}

impl Budget {
    fn spend(&mut self, messages: usize, calls: usize) -> Result<(), String> {
        self.messages += messages;
        self.calls += calls;
        if self.messages > MAX_MESSAGES || self.calls > MAX_CALLS {
            return Err(CASCADE.into());
        }
        Ok(())
    }
}

/// Run queued copy starts first, then one broadcast at a time (FIFO).
/// Never hold the lock while a script runs: it may queue more work.
pub(crate) fn drain(
    vm: &mut Vm,
    scene: &Arc<Mutex<Scene>>,
    budget: &mut Budget,
) -> Result<(), String> {
    loop {
        let next = {
            let mut scene = scene.lock().map_err(|_| LOCK)?;
            if let Some(id) = scene.events.spawned.pop_front() {
                let handler = scene
                    .objects
                    .get_mut(id)
                    .and_then(|o| o.handlers.clone_start.clone());
                Work::Clone(id, handler)
            } else if let Some(name) = scene.events.messages.pop_front() {
                let mut batch = Vec::new();
                let pick = |handlers: &Handlers| {
                    handlers
                        .receive
                        .iter()
                        .find(|(n, _)| *n == name)
                        .map(|(_, f)| f.clone())
                };
                if let Some(f) = pick(&scene.events.stage) {
                    batch.push((0, f));
                }
                for object in scene.objects.iter().filter(|o| !o.template) {
                    if let Some(f) = pick(&object.handlers) {
                        batch.push((object.id, f));
                    }
                }
                Work::Message(batch)
            } else {
                return Ok(());
            }
        };
        match next {
            Work::Clone(id, handler) => {
                budget.spend(0, 1)?;
                if let Some(f) = handler {
                    invoke(vm, scene, id, None, f)?;
                }
            }
            Work::Message(batch) => {
                budget.spend(1, batch.len())?;
                for (id, f) in batch {
                    invoke(vm, scene, id, None, f)?;
                }
            }
        }
    }
}

enum Work {
    Clone(u32, Option<Value>),
    Message(Vec<(u32, Value)>),
}

/// Input, clocks and scripts for one step, before physics.
pub(crate) fn advance(
    vm: &mut Vm,
    scene: &Arc<Mutex<Scene>>,
    dt: f64,
    click: Option<u32>,
    pressed_keys: u32,
) -> Result<(), String> {
    let (action, key_handlers, frames) = {
        let mut scene = scene.lock().map_err(|_| LOCK)?;
        let action = click.and_then(|id| {
            let object = scene.objects.get(id)?;
            object.present().then_some(())?;
            object.handlers.click.clone().map(|f| (id, f))
        });
        let elapsed = (dt * 1_000_000.0).round() as u32;
        scene.events.tasks.advance(elapsed);
        scene.advance_clips(elapsed);
        scene.advance_glides(dt);
        for object in scene.objects.iter_mut() {
            object.blink_us = object.blink_us.saturating_sub(elapsed);
        }
        let mut key_handlers = Vec::new();
        if pressed_keys != 0 {
            let matches_key = |key: &str| {
                super::KEYS
                    .iter()
                    .position(|k| *k == key)
                    .is_some_and(|bit| (pressed_keys & (1u32 << bit)) != 0)
            };
            for (k, f) in &scene.events.stage.key_press {
                if matches_key(k) {
                    key_handlers.push((0, f.clone()));
                }
            }
            for object in scene.objects.iter().filter(|o| !o.template) {
                for (k, f) in &object.handlers.key_press {
                    if matches_key(k) {
                        key_handlers.push((object.id, f.clone()));
                    }
                }
            }
        }
        // Select ready frame scripts once, before resuming earlier slices.
        let mut frames = Vec::new();
        let busy = |id| scene.events.tasks.frame_busy(id);
        if let Some(f) = &scene.events.stage.frame {
            if !busy(0) {
                frames.push((0, f.clone()));
            }
        }
        for object in scene.objects.iter().filter(|o| !o.template) {
            if let Some(f) = &object.handlers.frame {
                if !busy(object.id) {
                    frames.push((object.id, f.clone()));
                }
            }
        }
        (action, key_handlers, frames)
    };
    tasks::resume(vm, scene)?;
    if let Some((id, f)) = action {
        invoke(vm, scene, id, None, f)?;
    }
    for (id, f) in key_handlers {
        invoke(vm, scene, id, None, f)?;
    }
    for (id, f) in frames {
        let event = Callback::StartWith(f, Value::Float(dt));
        tasks::run(vm, scene, id, None, true, event)?;
    }
    Ok(())
}

/// Snapshot every contact entry after physics, before any handler runs, so a
/// handler that hides or moves an object cannot cancel another one's event.
pub(crate) fn sample(scene: &mut Scene) -> Vec<(u32, u32, Value)> {
    let snapshot: Vec<(u32, bool, super::world::Body, BTreeSet<String>)> = scene
        .objects
        .iter()
        .map(|o| (o.id, o.present(), o.body.clone(), o.tags.clone()))
        .collect();
    let mut entered = Vec::new();
    for object in scene.objects.iter_mut() {
        let me = (object.id, object.present(), object.body.clone());
        for contact in &mut object.handlers.contacts {
            let now: BTreeSet<u32> = if me.1 {
                snapshot
                    .iter()
                    .filter(|(id, present, body, tags)| {
                        *id != me.0
                            && *present
                            && match &contact.target {
                                Target::Object(t) => id == t,
                                Target::Tag(t) => tags.contains(t),
                            }
                            && me.2.touches(body)
                    })
                    .map(|(id, ..)| *id)
                    .collect()
            } else {
                BTreeSet::new()
            };
            for other in now.difference(&contact.inside) {
                entered.push((me.0, *other, contact.handler.clone()));
            }
            contact.inside = now;
        }
    }
    entered
}

pub(crate) fn react(
    vm: &mut Vm,
    scene: &Arc<Mutex<Scene>>,
    entered: Vec<(u32, u32, Value)>,
) -> Result<(), String> {
    for (id, other, f) in entered {
        invoke(vm, scene, id, Some(other), f)?;
    }
    Ok(())
}
