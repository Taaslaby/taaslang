//! Named, game-local broadcasts. The native send operation only queues a
//! name; delivery happens at a VM boundary after setup or the current tick.
use super::{handlers, Scene};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use taas_bytecode::value::Value;
use taas_vm::Vm;

const MAX_LISTENERS: usize = 64;
const MAX_MESSAGES: usize = 32;
const MAX_CALLS: usize = 128;
const CASCADE: &str = "Слишком много сообщений за шаг. Проверьте, не отправляют ли спрайты сообщения друг другу по кругу.";

#[derive(Default)]
pub(super) struct Inbox {
    listeners: Vec<Listener>,
    pending: VecDeque<String>,
}

struct Listener {
    owner: u8,
    name: String,
    handler: Value,
}

impl Inbox {
    pub(super) fn has_listener(&self, id: u8) -> bool {
        self.listeners.iter().any(|entry| entry.owner == id)
    }

    fn next(&mut self) -> Option<Vec<(u8, Value)>> {
        let signal = self.pending.pop_front()?;
        Some(
            self.listeners
                .iter()
                .filter(|entry| entry.name == signal)
                .map(|entry| (entry.owner, entry.handler.clone()))
                .collect(),
        )
    }
}

fn name(value: &Value) -> Result<&str, String> {
    let Value::Str(raw) = value else {
        return Err("Для имени сообщения нужен текст.".into());
    };
    let text = raw.trim();
    if text.is_empty() || text.chars().count() > 64 || raw.chars().any(char::is_control) {
        return Err("Имя сообщения: от 1 до 64 знаков в одну строку.".into());
    }
    Ok(text)
}

pub(super) fn listen(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    if scene.events.sealed {
        return Err("Объявите получателей сообщений при настройке игры.".into());
    }
    let Value::Int(id @ 0..=16) = args[0] else {
        return Err("Получатель сообщения: 0 — герой, 1…16 — номер спрайта.".into());
    };
    let listeners = &mut scene.events.inbox.listeners;
    if listeners.len() >= MAX_LISTENERS {
        return Err(format!(
            "В одной игре не более {MAX_LISTENERS} получателей сообщений."
        ));
    }
    listeners.push(Listener {
        owner: id as u8,
        name: name(&args[1])?.to_owned(),
        handler: args[2].clone(),
    });
    // Stable sort preserves registration order for one owner.
    listeners.sort_by_key(|entry| entry.owner);
    Ok(Value::Nil)
}

pub(super) fn send(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let queue = &mut scene.events.inbox.pending;
    if queue.len() >= MAX_MESSAGES {
        return Err(CASCADE.into());
    }
    queue.push_back(name(&args[0])?.to_owned());
    Ok(Value::Nil)
}

#[derive(Default)]
pub(super) struct Budget {
    messages: usize,
    calls: usize,
}

pub(super) fn deliver(vm: &mut Vm, scene: &Arc<Mutex<Scene>>) -> Result<(), String> {
    drain(vm, scene, &mut Budget::default())
}

pub(super) fn drain(
    vm: &mut Vm,
    scene: &Arc<Mutex<Scene>>,
    budget: &mut Budget,
) -> Result<(), String> {
    // Limit both long chains (including a one-item ping-pong queue) and
    // short bursts with many listeners. Any error ends this game session.
    loop {
        // Snapshot only one broadcast. Drop the lock before running any
        // script: it may enqueue another message on the very same scene.
        let batch = scene
            .lock()
            .map_err(|_| "Сцена недоступна")?
            .events
            .inbox
            .next();
        let Some(batch) = batch else {
            return Ok(());
        };
        budget.messages += 1;
        budget.calls += batch.len();
        if budget.messages > MAX_MESSAGES || budget.calls > MAX_CALLS {
            return Err(CASCADE.into());
        }
        for (id, handler) in batch {
            handlers::invoke(vm, scene, id, handler)?;
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::StudioRuntime;
    const BASE: &str = r#"киллэр "оонньуу" о курдук
о.сцена(100, 100)
о.спрайт(1, "default", 122, 100)
о.спрайт(2, "default", 300, 100)
"#;

    #[test]
    fn setup_returns_before_delivery_and_cascades_are_fifo() {
        let source = format!(
            r#"{BASE}
о.ыыт(" A ")
суруй("setup")
үлэ старт() {{ суруй("start") }}
үлэ герой() {{ суруй("H"); о.ыыт("B") }}
үлэ первый() {{ суруй("1"); о.хамсат(1, 0) }}
үлэ второй() {{ суруй("2"); о.хамсат(0, 3) }}
үлэ конец() {{ суруй("B") }}
үлэ снова() {{ суруй("1b") }}
о.саҕалаа(1, старт)
о.ыл(2, "A", второй)
о.ыл(1, "A", первый)
о.ыл(1, "A", снова)
о.ыл(0, "A", герой)
о.ыл(2, "B", конец)
о.ыл(2, "a", первый)
о.ыыт("no listener")"#
        );
        let frame = StudioRuntime::default().start(&source);
        assert!(
            frame.contains(r#""output":["setup","start","H","1","1b","2","B"]"#),
            "{frame}"
        );
        assert!(
            frame.contains(r#""x":123,"y":100"#) && frame.contains(r#""x":300,"y":103"#),
            "{frame}"
        );
    }

    #[test]
    fn two_receivers_once_hidden_receivers_and_stop_restart() {
        let source = format!(
            r#"{BASE}
үлэ ключ() {{ о.кистээ() }}
үлэ дверь() {{ о.хамсат(0, -40) }}
үлэ снова() {{ о.көрдөр() }}
үлэ клик() {{ о.ыыт("назад") }}
о.баттаа(2, клик)
о.ыл(1, "ключ найден", ключ)
о.ыл(2, "ключ найден", дверь)
о.ыл(1, "назад", снова)
үлэ саҕырат(dt) {{
    өскөтүн о.таарыйар(1) буоллаҕына {{
        о.ыыт("ключ найден")
        өскөтүн о.таарыйар(1) буоллаҕына {{ о.суруй("before") }}
    }}
}}"#
        );
        let mut rt = StudioRuntime::default();
        let initial = rt.start(&source);
        assert!(initial.contains(r#""ok":true"#), "{initial}");
        let after = rt.step("0 0.04");
        assert!(
            after.contains(r#""1":{"click":false,"hidden":true"#)
                && after.contains(r#""x":300,"y":60"#)
                && after.contains("before"),
            "{after}"
        );
        assert_eq!(rt.step("0 0.04"), after);
        // Click runs before tick but its message is delivered after tick.
        let restored = rt.step("0 0.04 2");
        assert!(
            !restored.contains(r#""hidden":true"#) && restored.contains(r#""x":300,"y":60"#),
            "{restored}"
        );
        assert!(rt.step("0 0.04").contains(r#""x":300,"y":20"#));
        rt.stop();
        assert!(rt.step("0 0.04").contains(r#""ok":false"#));
        assert_eq!(rt.start(&source), initial);
        assert_eq!(rt.step("0 0.04"), after);
    }

    #[test]
    fn rejects_bad_names_owners_and_handlers() {
        let mut rt = StudioRuntime::default();
        for tail in [
            "о.ыыт(\"   \")",
            "о.ыл(1, \"\", а)",
            "о.ыыт(1)",
            "о.ыл(3, \"A\", а)",
            "о.ыл(17, \"A\", а)",
            "о.ыл(1, \"A\", б)",
            "о.ыл(1, \"A\", 123)",
            "о.саҕалаа(1, в)",
        ] {
            let frame = rt.start(&format!(
                "{BASE}үлэ а() {{}}\nүлэ б(n) {{}}\nүлэ в() {{ о.ыл(1, \"A\", а) }}\n{tail}"
            ));
            assert!(frame.contains(r#""ok":false"#), "{tail}: {frame}");
        }
        let max = "Ҕ".repeat(64);
        assert!(rt
            .start(&format!("{BASE}о.ыыт(\"{max}\")"))
            .contains(r#""ok":true"#));
        assert!(rt
            .start(&format!("{BASE}о.ыыт(\"{max}A\")"))
            .contains(r#""ok":false"#));
        let setup = format!("{BASE}үлэ а() {{}}\n");
        let listeners = "о.ыл(1, \"A\", а)\n".repeat(65);
        assert!(rt.start(&(setup + &listeners)).contains("64 получателей"));
    }

    #[test]
    fn bounds_ping_pong_bursts_and_fanout_and_can_start_clean() {
        let mut rt = StudioRuntime::default();
        let ping = format!(
            r#"{BASE}
үлэ а() {{ о.ыыт("B") }}
үлэ б() {{ о.ыыт("A") }}
о.ыл(1, "A", а)
о.ыл(2, "B", б)
үлэ саҕырат(dt) {{ о.ыыт("A") }}"#
        );
        assert!(rt.start(&ping).contains(r#""ok":true"#));
        let error = rt.step("0 0.04");
        assert!(error.contains("по кругу"), "{error}");
        assert!(rt.step("0 0.04").contains(r#""ok":false"#));
        let sends = "о.ыыт(\"A\")\n";
        assert!(rt
            .start(&format!("{BASE}{}", sends.repeat(33)))
            .contains("по кругу"));
        let starts = "о.ыл(1, \"A\", а)\n".repeat(64);
        let large = format!("{BASE}үлэ а() {{}}\n{starts}{}", sends.repeat(3));
        assert!(rt.start(&large).contains("по кругу"));
        let clean = rt.start(&format!("{BASE}{}", sends.repeat(32)));
        assert!(clean.contains(r#""ok":true"#), "{clean}");
    }

    #[test]
    fn russian_and_sakha_aliases_share_the_queue() {
        let program = r#"киллэр "игра" г курдук
киллэр "ооньуу" о курдук
үлэ а() { о.суруй("OK") }
г.при_сообщении(0, "тест", а)
о.ыыт("тест")"#;
        let frame = StudioRuntime::default().start(program);
        assert!(frame.contains(r#""text":"OK""#), "{frame}");
    }
}
