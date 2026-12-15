//! Event-driven Studio story: only Taas executes branches. The host queues
//! text and retains two ordinary closures, not a second language interpreter.
use super::{json_str, json_str_array, render_error, StudioRuntime};
use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use taas_bytecode::value::{ModuleObj, Value};
use taas_vm::Vm;

pub const NAME: &str = "кэпсээн";
/// The CLI checker and the VM see the same member names and argument counts.
pub const COMMANDS: [(&str, usize); 3] = [("сир", 1), ("эт", 1), ("талыы", 4)];
const LOCK: &str = "История недоступна";
const STALE: &str = r#"{"ok":false,"error":"Этот выбор уже недоступен"}"#;
const PLACES: [&str; 3] = ["алаас", "ойуур", "дьиэ"];

pub(crate) struct Story {
    vm: Vm,
    book: Arc<Mutex<Book>>,
    sound: crate::library::Sound,
}

struct Choice {
    labels: [String; 2],
    callbacks: [Value; 2],
}

#[derive(Default)]
struct Book {
    place: String,
    lines: VecDeque<(String, String)>,
    choice: Option<Choice>,
}

fn text(value: &Value, max: usize) -> Result<String, String> {
    let Value::Str(s) = value else {
        return Err("Кэпсээн: нужен текст".into());
    };
    if s.trim().is_empty() || s.chars().count() > max {
        return Err(format!("Кэпсээн: введите от 1 до {max} символов"));
    }
    Ok(s.to_string())
}

impl Book {
    fn command(&mut self, name: &str, args: &[Value]) -> Result<Value, String> {
        if self.choice.is_some() {
            return Err("После «Тал» поместите продолжение внутрь одной из веток".into());
        }
        match (name, args) {
            ("сир", [Value::Str(place)]) => {
                if !PLACES.contains(&place.as_str()) && !super::is_picture_id(place.as_str()) {
                    return Err("Выберите место или изображение проекта".into());
                }
                self.place = place.to_string();
            }
            ("эт", [line]) => {
                if self.lines.len() >= 64 {
                    return Err("Не более 64 реплик между выборами".into());
                }
                self.lines.push_back((self.place.clone(), text(line, 240)?));
            }
            ("талыы", [a, left, b, right]) => {
                if self.lines.is_empty() {
                    return Err("Добавьте реплику «Эт» перед выбором «Тал»".into());
                }
                for callback in [left, right] {
                    if !matches!(callback, Value::Closure(c) if c.func.arity == 0) {
                        return Err("Каждой ветке нужна функция без аргументов".into());
                    }
                }
                self.choice = Some(Choice {
                    labels: [text(a, 40)?, text(b, 40)?],
                    callbacks: [left.clone(), right.clone()],
                });
            }
            _ => return Err(format!("Кэпсээн: проверьте аргументы к.{name}")),
        }
        Ok(Value::Nil)
    }
}

fn install(vm: &mut Vm, book: &Arc<Mutex<Book>>) {
    let exports = COMMANDS
        .into_iter()
        .map(|(name, arity)| {
            let book = book.clone();
            let host = vm.add_host_fn(&format!("{NAME}.{name}"), move |_, args| {
                if args.len() != arity {
                    return Err(format!("Кэпсээн: к.{name} ожидает аргументов: {arity}"));
                }
                book.lock().map_err(|_| LOCK)?.command(name, args)
            });
            (name.to_owned(), host)
        })
        .collect();
    vm.register_module(
        NAME,
        Value::Module(Arc::new(ModuleObj {
            name: NAME.into(),
            exports: Mutex::new(exports),
        })),
    );
}

fn error(message: &str) -> String {
    format!(r#"{{"ok":false,"error":{}}}"#, json_str(message))
}

impl StudioRuntime {
    pub fn story_start(&mut self, src: &str) -> String {
        self.game = None;
        self.story = None;
        let file = "кэпсээн.taas";
        let program = match taas_bytecode::compile_source_named(src, file) {
            Ok(p) => p,
            Err(e) => return error(&render_error(file, src, &e, None)),
        };
        let mut vm = Vm::new(true);
        vm.set_step_limit(Some(50_000));
        if !self.modules.is_empty() {
            crate::compiled::Module::install_all(&mut vm, self.modules.values());
        }
        let book = Arc::new(Mutex::new(Book {
            place: PLACES[0].to_owned(),
            ..Book::default()
        }));
        install(&mut vm, &book);
        let sound = match crate::library::install(&mut vm) {
            Ok(sound) => sound,
            Err(e) => return error(&e),
        };

        if let Err(e) = vm.run(program) {
            return error(&render_error(file, src, &e, Some(&vm)));
        }
        self.show_page(Story { vm, book, sound })
    }

    /// The action must belong to the exact page currently shown. A duplicate,
    /// malformed or stale request must not consume a later page's callbacks.
    pub fn story_next(&mut self, payload: &str) -> String {
        let Some((turn, action)) = payload.split_once(' ') else {
            return STALE.into();
        };
        if turn != self.story_turn.to_string() {
            return STALE.into();
        }
        let Some(story) = self.story.as_ref() else {
            return STALE.into();
        };
        let callback = {
            let Ok(mut book) = story.book.lock() else {
                return error(LOCK);
            };
            if !book.lines.is_empty() {
                if action != "next" {
                    return STALE.into();
                }
                None
            } else {
                let index = match action {
                    "1" => 0,
                    "2" => 1,
                    _ => return STALE.into(),
                };
                let Some(choice) = book.choice.take() else {
                    return STALE.into();
                };
                Some(choice.callbacks[index].clone())
            }
        };
        let mut story = self.story.take().expect("checked above");
        // Host functions need the same lock, so never hold it across call_value.
        if let Some(cb) = callback {
            if let Err(e) = story.vm.call_value(cb, vec![]) {
                return error(&story.vm.last_diagnostic().map(|d| d.render()).unwrap_or(e));
            }
        }
        self.show_page(story)
    }

    fn show_page(&mut self, mut story: Story) -> String {
        let (place, line, more, choices) = {
            let Ok(mut book) = story.book.lock() else {
                return error(LOCK);
            };
            let Some((place, line)) = book.lines.pop_front() else {
                return error("Добавьте реплику «Эт» в эту ветку");
            };
            let more = !book.lines.is_empty();
            let choices = book
                .choice
                .as_ref()
                .filter(|_| !more)
                .map(|c| json_str_array(&c.labels));
            (place, line, more, choices)
        };
        self.story_turn = self.story_turn.wrapping_add(1);
        let done = !more && choices.is_none();
        let result = format!(
            r#"{{"ok":true,"turn":"{}","place":{},"line":{},"more":{more},"choices":{},"done":{done},"output":{},"error_output":{}}}"#,
            self.story_turn,
            json_str(&place),
            json_str(&line),
            choices.as_deref().unwrap_or("[]"),
            json_str_array(&story.vm.take_output()),
            json_str_array(&story.vm.take_error_output())
        );
        let result = story.sound.attach(result);
        if !done {
            self.story = Some(story);
        }
        result
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const SAMPLE: &str = include_str!("../../../examples/story/alaas.taas");

    #[test]
    fn actual_alaas_source_waits_for_a_choice_and_rejects_repeated_actions() {
        let mut rt = StudioRuntime::default();
        let first = rt.story_start(SAMPLE);
        assert!(
            first.contains(r#""place":"алаас""#) && first.contains(r#""done":false"#),
            "{first}"
        );
        assert!(!first.contains("Ийэбин"));
        assert_eq!(rt.story_next("1 3"), STALE);
        let left = rt.story_next("1 1");
        assert!(
            left.contains(r#""place":"ойуур""#) && left.contains(r#""done":true"#),
            "{left}"
        );
        assert_eq!(rt.story_next("1 2"), STALE);
        rt.story_start(SAMPLE);
        assert_eq!(rt.story_next("1 2"), STALE);
        let right = rt.story_next("3 2");
        assert!(
            right.contains(r#""place":"дьиэ""#) && right.contains(r#""done":true"#),
            "{right}"
        );
        rt.story_start(SAMPLE);
        rt.stop();
        assert_eq!(rt.story_next("5 1"), STALE);
        rt.story_start(SAMPLE);
        rt.start("суруй(1)");
        assert_eq!(rt.story_next("6 2"), STALE);
    }

    #[test]
    fn pages_and_callbacks_share_a_vm_but_only_the_selected_branch_runs() {
        let mut rt = StudioRuntime::default();
        let first = rt.story_start(
            r#"киллэр "кэпсээн" к курдук
баар аат = "Туйаара"
үлэ солох() { к.эт(аат) }
үлэ суол_б() { суруй(1 / 0) }
к.эт("а")
к.сир("дьиэ")
к.эт("б")
к.талыы("1", солох, "2", суол_б)"#,
        );
        assert!(first.contains(r#""more":true,"choices":[]"#), "{first}");
        assert_eq!(rt.story_next("1 1"), STALE);
        let second = rt.story_next("1 next");
        assert!(second.contains(r#""choices":["1","2"]"#), "{second}");
        assert_eq!(rt.story_next("1 next"), STALE);
        let end = rt.story_next("2 1");
        assert!(
            end.contains("Туйаара") && end.contains(r#""done":true"#),
            "{end}"
        );
    }

    #[test]
    fn nested_branch_replaces_its_turn_instead_of_polling() {
        let mut rt = StudioRuntime::default();
        let source = r#"киллэр "кэпсээн" к курдук
үлэ суол_1_а() {
    үлэ суол_2_а() { к.эт("A") }
    үлэ суол_2_б() { к.эт("B") }
    к.эт("II")
    к.талыы("A", суол_2_а, "B", суол_2_б)
}
үлэ суол_1_б() { к.эт("C") }
к.эт("I")
к.талыы("A", суол_1_а, "C", суол_1_б)"#;
        let first = rt.story_start(source);
        assert!(first.contains(r#""turn":"1""#), "{first}");
        let next = rt.story_next("1 1");
        assert!(next.contains(r#""turn":"2""#), "{next}");
        assert_eq!(rt.story_next("1 1"), STALE);
        let last = rt.story_next("2 2");
        assert!(last.contains(r#""line":"B""#), "{last}");
    }

    #[test]
    fn invalid_commands_fail_without_leaving_a_session() {
        let mut rt = StudioRuntime::default();
        for cmd in [
            "к.сир(\"другой\")",
            "к.эт(1)",
            "к.эт(\"\")",
            "к.талыы()",
            "к.эт(\"?\")\nк.талыы(\"a\", 1, \"b\", 2)",
        ] {
            let response = rt.story_start(&format!("киллэр \"кэпсээн\" к курдук\n{cmd}"));
            assert!(response.contains(r#""ok":false"#), "{response}");
            assert!(rt.story.is_none());
        }
    }
}
