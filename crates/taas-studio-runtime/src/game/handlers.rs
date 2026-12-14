//! Per-actor handlers are ordinary Taas closures. Frame handlers receive dt;
//! other handlers take no arguments. All use the same cooperative scheduler.
#[cfg(test)]
#[path = "frame_tests.rs"]
mod frame_tests;

use super::{number, tasks, Scene};
use std::sync::{Arc, Mutex};
use taas_bytecode::value::Value;
use taas_vm::Vm;

const SLOTS: usize = 17; // 0 = player; 1..16 = numbered sprites
const LOCK: &str = "Сцена недоступна";

enum Event {
    Start,
    Click,
    Frame,
}

#[derive(Default)]
struct Entry {
    start: Option<Value>,
    click: Option<Value>,
    frame: Option<Value>,
    hidden: bool,
    blink_us: u32,
}

#[derive(Default)]
pub(crate) struct Handlers {
    slots: [Entry; SLOTS],
    // Slot 0 has reserved coordinates in the wire format, but the actor
    // itself only exists if the program uses it.
    pub(crate) hero: bool,
    pub(super) sealed: bool,
    pub(super) inbox: super::signals::Inbox,
    pub(super) tasks: tasks::Tasks,
    pub(super) active: Option<u8>,
}

impl Handlers {
    pub(super) fn needs_frames(&self) -> bool {
        self.tasks.has_pending()
            || self
                .slots
                .iter()
                .any(|e| e.frame.is_some() || e.click.is_some() || e.blink_us > 0)
    }

    pub(crate) fn is_visible(&self, id: u8) -> bool {
        if id == 0 && !self.hero {
            return false;
        }
        self.slots
            .get(id as usize)
            .is_some_and(|e| !e.hidden && e.blink_us == 0)
    }

    pub(super) fn has_frames(&self) -> bool {
        self.slots.iter().any(|e| e.frame.is_some())
    }

    fn register(&mut self, args: &[Value], event: Event) -> Result<Value, String> {
        if self.sealed {
            return Err("Объявите события спрайтов при настройке игры".into());
        }
        let Value::Int(id @ 0..=16) = args[0] else {
            return Err("Событие: 0 — герой, 1…16 — номер спрайта".into());
        };
        let entry = &mut self.slots[id as usize];
        let handler = match event {
            Event::Start => &mut entry.start,
            Event::Click => &mut entry.click,
            Event::Frame => &mut entry.frame,
        };
        if handler.is_some() {
            return Err(format!(
                "Для спрайта №{id} уже есть такая шапка события. Соедините команды в одну стопку."
            ));
        }
        *handler = Some(args[1].clone());
        Ok(Value::Nil)
    }

    fn visibility(&mut self, hidden: bool, blink_us: u32) -> Result<Value, String> {
        let id = self
            .active
            .ok_or("Поместите эту команду в событие спрайта")?;
        let entry = &mut self.slots[id as usize];
        entry.hidden = hidden;
        entry.blink_us = blink_us;
        Ok(Value::Nil)
    }

    // Additive and absent for old games. Keep the existing sprite payload
    // and command-line frame format unchanged.
    pub(crate) fn append_frame(&self, out: &mut String) {
        use std::fmt::Write as _;
        let mut any = false;
        for (id, e) in self.slots.iter().enumerate() {
            let hidden = e.hidden || (id == 0 && !self.hero);
            if e.click.is_none() && !hidden && e.blink_us == 0 {
                continue;
            }
            if any {
                out.push(',');
            } else {
                out.push_str(r#""actors":{"#);
                any = true;
            }
            let _ = write!(
                out,
                r#""{id}":{{"click":{},"hidden":{},"blink":{}}}"#,
                e.click.is_some(),
                hidden,
                e.blink_us > 0
            );
        }
        if any {
            out.push_str("},");
        }
    }
}

pub(super) fn on_start(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.events.register(args, Event::Start)
}
pub(super) fn on_click(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.events.register(args, Event::Click)
}
pub(super) fn on_frame(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.events.register(args, Event::Frame)
}
pub(super) fn show(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    scene.events.visibility(false, 0)
}
pub(super) fn hide(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    scene.events.visibility(true, 0)
}
pub(super) fn blink(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let ms = number(&args[0])?;
    if !(40.0..=5000.0).contains(&ms) {
        return Err("Мигание: длительность от 40 до 5000 мс".into());
    }
    scene.events.visibility(false, (ms * 1000.0).round() as u32)
}

fn exists(scene: &Scene, id: u8) -> bool {
    id == 0 || scene.sprites.iter().any(|s| s.id == id)
}

pub(super) fn invoke(
    vm: &mut Vm,
    scene: &Arc<Mutex<Scene>>,
    id: u8,
    callback: Value,
) -> Result<(), String> {
    tasks::run(
        vm,
        scene,
        id,
        false,
        taas_vm::runtime::Callback::Start(callback),
    )
}

pub(crate) fn begin(vm: &mut Vm, scene: &Arc<Mutex<Scene>>) -> Result<(), String> {
    let mut start = Vec::new();
    {
        let mut scene = scene.lock().map_err(|_| LOCK)?;
        if scene.unowned_setup_move {
            scene.actor()?;
        }
        super::setup::finish(vm, &mut scene);
        super::costumes::finish(&mut scene)?;
        scene.events.sealed = true;
        scene.events.tasks.advance(0);
        for id in 0..SLOTS {
            let entry = &scene.events.slots[id];
            let has_event = entry.frame.is_some()
                || entry.start.is_some()
                || entry.click.is_some()
                || scene.events.inbox.has_listener(id as u8);
            if id == 0 && has_event {
                scene.events.hero = true;
            }
            if has_event && !exists(&scene, id as u8) {
                return Err(format!("Сначала добавьте спрайт №{id} в начало игры."));
            }
            if let Some(callback) = scene.events.slots[id].start.take() {
                start.push((id as u8, callback));
            }
        }
        super::actors::validate(&scene)?;
    }
    for (id, callback) in start {
        invoke(vm, scene, id, callback)?;
    }
    // A setup broadcast can reach a listener declared further down.
    super::signals::deliver(vm, scene)
}

pub(super) fn advance(
    vm: &mut Vm,
    scene: &Arc<Mutex<Scene>>,
    dt: f64,
    click: Option<u8>,
) -> Result<(), String> {
    let (action, frames) = {
        let mut scene = scene.lock().map_err(|_| LOCK)?;
        let action = click.and_then(|id| {
            let e = scene.events.slots.get(id as usize)?;
            if e.hidden || e.blink_us != 0 || !exists(&scene, id) {
                return None;
            }
            e.click.clone().map(|callback| (id, callback))
        });
        let elapsed = (dt * 1_000_000.0).round() as u32;
        scene.events.tasks.advance(elapsed);
        for e in &mut scene.events.slots {
            e.blink_us = e.blink_us.saturating_sub(elapsed);
        }
        // Select ready scripts once, before resuming earlier slices. A wait
        // inside a click or message does not stall this actor's frame script.
        let mut frames = Vec::new();
        for (index, entry) in scene.events.slots.iter().enumerate() {
            if let Some(handler) = &entry.frame {
                let id = index as u8;
                if !scene.events.tasks.frame_busy(id) {
                    frames.push((id, handler.clone()));
                }
            }
        }
        (action, frames)
    };
    tasks::resume(vm, scene)?;
    if let Some((id, callback)) = action {
        invoke(vm, scene, id, callback)?;
    }
    for (id, handler) in frames {
        let event = taas_vm::runtime::Callback::StartWith(handler, Value::Float(dt));
        tasks::run(vm, scene, id, true, event)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use crate::StudioRuntime;
    const BASE: &str = r#"киллэр "оонньуу" о курдук
о.спрайт(1, "default", 122, 74)
о.спрайт(2, "default", 248, 120)
"#;

    #[test]
    fn start_is_once_click_only_moves_its_owner_and_tick_stays_global() {
        let mut rt = StudioRuntime::default();
        let start = rt.start(&format!(
            r#"{BASE}
үлэ а() {{ о.хамсат(5, 6) }}
үлэ б() {{ о.хамсат(30, 8) }}
үлэ саҕырат(dt) {{ о.хамсат(1, 0) }}
о.саҕалаа(1, а)
о.баттаа(2, б)"#
        ));
        assert!(start.contains(r#""x":127,"y":80"#), "{start}");
        assert!(start.contains(r#""x":248,"y":120"#));
        let next = rt.step("0 0.04 2");
        assert!(next.contains(r#""x":51,"y":150"#));
        assert!(next.contains(r#""x":278,"y":128"#));
        let next = rt.step("0 0.04");
        assert!(next.contains(r#""x":127,"y":80"#));
        assert!(next.contains(r#""x":278,"y":128"#));
        assert!(next.contains(r#""x":52,"y":150"#));
    }

    #[test]
    fn blink_uses_simulation_time_not_repeat_clicks_or_a_new_run() {
        let mut rt = StudioRuntime::default();
        let source = format!(
            r#"{BASE}
үлэ а() {{ о.кистээ_мс(360) }}
о.баттаа(2, а)"#
        );
        let start = rt.start(&source);
        assert!(start.contains(r#""has_loop":true"#), "{start}");
        assert!(rt.step("0 0.04 1").contains(r#""blink":false"#));
        assert!(rt.step("0 0.04 2").contains(r#""blink":true"#));
        assert!(rt.step("0 0.20 2").contains(r#""blink":true"#));
        assert!(rt.step("0 0.159").contains(r#""blink":true"#));
        assert!(rt.step("0 0.001").contains(r#""blink":false"#));
        assert!(rt.step("0 0.04 2").contains(r#""blink":true"#));
        rt.stop();
        assert!(rt.step("0 0.04 2").contains(r#""ok":false"#));
        assert_eq!(rt.start(&source), start);
    }

    #[test]
    fn hidden_is_not_clickable_and_show_restores_the_sprite() {
        let mut rt = StudioRuntime::default();
        let source = format!(
            r#"{BASE}
үлэ а() {{ о.кистээ() }}
үлэ б() {{ о.көрдөр() }}
о.саҕалаа(0, а)
о.баттаа(0, б)
о.баттаа(2, а)"#
        );
        assert!(rt
            .start(&source)
            .contains(r#""0":{"click":true,"hidden":true"#));
        assert!(rt
            .step("0 0.04 0")
            .contains(r#""0":{"click":true,"hidden":true"#));
        assert!(rt
            .step("0 0.04 2")
            .contains(r#""2":{"click":true,"hidden":true"#));
        let reset = source.replace("о.кистээ()", "о.кистээ(); о.көрдөр()");
        assert!(!rt.start(&reset).contains(r#""hidden":true"#));
    }

    #[test]
    fn reject_unknown_duplicate_late_or_bad_handlers() {
        let mut rt = StudioRuntime::default();
        for tail in [
            "о.баттаа(3, а)",
            "о.саҕалаа(17, а)",
            "о.баттаа(1, а)\nо.баттаа(1, а)",
            "о.баттаа(2, 777)",
            "о.саҕалаа(1, б)",
            "о.кистээ()",
            "о.саҕалаа(0, в)",
            "о.саҕалаа(1, г)",
        ] {
            let frame = rt.start(&format!("{BASE}үлэ а() {{}}\nүлэ б(x) {{}}\nүлэ в() {{ о.баттаа(1, а) }}\nүлэ г() {{ о.кистээ_мс(0) }}\n{tail}"));
            assert!(frame.contains(r#""ok":false"#), "{tail}: {frame}");
        }
        let clean = rt.start(BASE);
        // BASE declares two decorations, not the player. Neither should
        // retain an old event. The player slot only marks its absence.
        assert!(clean.contains(r#""ok":true"#));
        assert!(clean.contains(r#""actors":{"0":{"click":false,"hidden":true,"blink":false}}"#));
        let hero = rt.start(&format!("{BASE}о.таас(50, 150)"));
        assert!(hero.contains(r#""ok":true"#) && !hero.contains("actors"));
    }
}
