//! Single source for the native bindings, static checker and generated Blockly catalogue.
use super::Handler;
use crate::json_str;
use taas_bytecode::value::Value;

pub const NAME: &str = "оонньуу";
pub const ALIAS: &str = "ооньуу";
pub const LEGACY: &str = "игра";
pub const NAMES: [&str; 3] = [NAME, ALIAS, LEGACY];
pub const VERSION: u32 = 1;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Number,
    Text,
    Integer,
    Boolean,
    Callback,
    FrameCallback,
    Void,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Self::Number => "number",
            Self::Text => "text",
            Self::Integer => "integer",
            Self::Boolean => "boolean",
            Self::Callback | Self::FrameCallback => "callback",
            Self::Void => "void",
        }
    }

    pub fn callback_arity(self) -> Option<usize> {
        match self {
            Self::Callback => Some(0),
            Self::FrameCallback => Some(1),
            _ => None,
        }
    }

    pub(super) fn accepts(self, value: &Value) -> bool {
        match self {
            Self::Number => matches!(value, Value::Int(_) | Value::Float(_) | Value::Float32(_)),
            Self::Text => matches!(value, Value::Str(_)),
            Self::Integer => matches!(value, Value::Int(_)),
            Self::Boolean => matches!(value, Value::Bool(_)),
            Self::Callback | Self::FrameCallback => {
                matches!(value, Value::Closure(c) if self.callback_arity() == Some(c.func.arity as usize))
            }
            Self::Void => matches!(value, Value::Nil),
        }
    }
}

pub struct Param {
    pub slot: &'static str,
    pub kind: Kind,
    default: &'static str,
}

const fn number(slot: &'static str, default: &'static str) -> Param {
    Param {
        slot,
        kind: Kind::Number,
        default,
    }
}

const fn text(slot: &'static str, default: &'static str) -> Param {
    Param {
        slot,
        kind: Kind::Text,
        default,
    }
}

pub struct Command {
    pub name: &'static str,
    pub legacy: &'static str,
    hidden: &'static [&'static str],
    pub args: &'static [Param],
    pub result: Kind,
    sah: &'static str,
    ru: &'static str,
    block: Option<(&'static str, &'static str)>,
    pub(super) handler: Handler,
}

const OWNER: Param = Param {
    slot: "OWNER",
    kind: Kind::Integer,
    default: "0",
};
const BODY: Param = Param {
    slot: "BODY",
    kind: Kind::Callback,
    default: "үлэ1",
};
const TARGET: Param = Param {
    slot: "TARGET",
    kind: Kind::Integer,
    default: "1",
};
const SIGNAL: Param = text("SIGNAL", "сигнал");
const EVENT_ARGS: &[Param] = &[OWNER, BODY];

pub const COMMANDS: &[Command] = &[
    Command {
        name: "баттаммыт",
        legacy: "клавиша",
        hidden: &[],
        args: &[text("KEY", "Left")],
        result: Kind::Boolean,
        sah: "%1 баттаммыт дуо",
        ru: "Нажата ли клавиша %1?",
        block: Some(("taas_key_pressed", "sensing")),
        handler: super::key_pressed,
    },
    Command {
        name: "хамсат",
        legacy: "сдвинуть",
        hidden: &[],
        args: &[number("DX", "10"), number("DY", "0")],
        result: Kind::Void,
        sah: "туора %1 туруору %2 хамсат",
        ru: "Сместить на %1 по X и %2 по Y",
        block: Some(("taas_game_move", "motion")),
        handler: super::move_actor,
    },
    Command {
        name: "ахсаан",
        legacy: "счёт",
        hidden: &[],
        args: &[],
        result: Kind::Integer,
        sah: "монета ахсаана",
        ru: "Сколько монет собрано",
        block: Some(("taas_game_score", "sensing")),
        handler: super::score,
    },
    Command {
        name: "суруй",
        legacy: "текст",
        hidden: &[],
        args: &[text("TEXT", "Дорообо!")],
        result: Kind::Void,
        sah: "%1 диэн сценаҕа суруй",
        ru: "Показать на сцене %1",
        block: Some(("taas_game_say", "motion")),
        handler: super::say,
    },
    Command {
        name: "фон",
        legacy: "фон",
        hidden: &[],
        args: &[text("ASSET", "default")],
        result: Kind::Void,
        sah: "Фон %1",
        ru: "Выбрать фон из изображений проекта",
        block: Some(("taas_game_background", "motion")),
        handler: super::set_background,
    },
    Command {
        name: "босхо",
        legacy: "пустая_сцена",
        hidden: &[],
        args: &[],
        result: Kind::Void,
        sah: "Кураанах сцена",
        ru: "В начале настройки: пустая сцена. Без автоматического героя и монет. Перемещайте объекты в их событиях",
        block: Some(("taas_game_blank", "motion")),
        handler: super::blank_scene,
    },
    Command {
        name: "сцена",
        legacy: "сцена",
        hidden: &[],
        args: &[number("X", "50"), number("Y", "150")],
        result: Kind::Void,
        sah: "саҥа сцена x %1 y %2",
        ru: "Очистить сцену и поставить героя в точку (%1, %2)",
        block: Some(("taas_game_scene", "motion")),
        handler: super::new_scene,
    },
    Command {
        name: "эйгэ",
        legacy: "мир",
        hidden: &[],
        args: &[
            number("WIDTH", "1280"),
            number("HEIGHT", "480"),
            number("X", "60"),
            number("Y", "240"),
        ],
        result: Kind::Void,
        sah: "эйгэ %1 × %2   x %3 y %4",
        ru: "Новый мир %1 × %2. Герой в точке (%3, %4)",
        block: Some(("taas_game_world", "motion")),
        handler: super::new_world,
    },
    Command {
        name: "таас",
        legacy: "герой",
        hidden: &[],
        args: &[number("X", "50"), number("Y", "150")],
        result: Kind::Void,
        sah: "Таас x %1 y %2",
        ru: "Поставить героя в точку (%1, %2) без очистки уровня",
        block: Some(("taas_game_hero", "motion")),
        handler: super::place_hero,
    },
    Command {
        name: "ойуу",
        legacy: "костюм",
        hidden: &[],
        args: &[text("ASSET", "default")],
        result: Kind::Void,
        sah: "Таас · ойуу %1",
        ru: "Костюм героя из изображений проекта",
        block: Some(("taas_game_look", "motion")),
        handler: super::set_costume,
    },
    Command {
        name: "спрайт",
        legacy: "спрайт",
        hidden: &[],
        args: &[
            Param {
                slot: "INDEX",
                kind: Kind::Integer,
                default: "1",
            },
            text("ASSET", "default"),
            number("X", "210"),
            number("Y", "150"),
        ],
        result: Kind::Void,
        sah: "Спрайт %1 %2 x %3 y %4",
        ru: "Поставить спрайт №%1 с изображением %2 в точку (%3, %4)",
        block: Some(("taas_game_sprite", "motion")),
        handler: super::place_sprite,
    },
    Command {
        name: "аат",
        legacy: "имя",
        hidden: &[],
        args: &[OWNER, text("LABEL", "Саһыл")],
        result: Kind::Void,
        sah: "%1 · аата %2",
        ru: "Дать имя объекту %1 при настройке игры. Его номер и события не меняются",
        block: Some(("taas_game_name", "motion")),
        handler: super::actors::label,
    },
    Command {
        name: "ойуу_эп",
        legacy: "добавить_костюм",
        hidden: &[],
        args: &[OWNER, text("ASSET", "default")],
        result: Kind::Void,
        sah: "%1 · ойуу %2 эп",
        ru: "При настройке добавить костюм в конец списка спрайта. Повторы пропускаются",
        block: Some(("taas_game_costume", "motion")),
        handler: super::costumes::add,
    },
    Command {
        name: "ойуу_тал",
        legacy: "надеть",
        hidden: &[],
        args: &[number("COSTUME", "1")],
        result: Kind::Void,
        sah: "Ойуу № %1 тал",
        ru: "Надеть костюм своего спрайта по номеру, начиная с 1",
        block: Some(("taas_sprite_wear", "motion")),
        handler: super::costumes::wear,
    },
    Command {
        name: "кэлэр_ойуу",
        legacy: "следующий_костюм",
        hidden: &["аныгы_ойуу"],
        args: &[],
        result: Kind::Void,
        sah: "↻ Кэлэр ойуу",
        ru: "Следующий костюм своего спрайта. После последнего снова первый",
        block: Some(("taas_sprite_next_costume", "motion")),
        handler: super::costumes::next,
    },
    Command {
        name: "саҕалаа",
        legacy: "при_старте",
        hidden: &[],
        args: EVENT_ARGS,
        result: Kind::Void,
        sah: "%1 · оонньуу саҕаланнаҕына",
        ru: "При запуске игры один раз выполнить команды этого спрайта",
        block: Some(("taas_sprite_start", "events")),
        handler: super::handlers::on_start,
    },
    Command {
        name: "кадр",
        legacy: "каждый_кадр",
        hidden: &[],
        args: &[OWNER, Param { kind: Kind::FrameCallback, ..BODY }],
        result: Kind::Void,
        sah: "%1 · хас кадр аайы (dt)",
        ru: "Каждый кадр этого спрайта. dt — секунды. Во время паузы эта стопка не запускается повторно",
        block: Some(("taas_sprite_frame", "events")),
        handler: super::handlers::on_frame,
    },
    Command {
        name: "баттаа",
        legacy: "при_клике",
        hidden: &[],
        args: EVENT_ARGS,
        result: Kind::Void,
        sah: "%1 · баттаннаҕына",
        ru: "Выполнить при нажатии на этот спрайт",
        block: Some(("taas_sprite_click", "events")),
        handler: super::handlers::on_click,
    },
    Command {
        name: "таарыйдаҕына",
        legacy: "при_касании",
        hidden: &[],
        args: &[OWNER, TARGET, BODY],
        result: Kind::Void,
        sah: "%1 · %2 таарыйдаҕына",
        ru: "Когда %1 коснётся %2. Один раз до расхождения, затем можно коснуться снова",
        block: Some(("taas_sprite_contact", "events")),
        handler: super::actors::listen,
    },
    Command {
        name: "ыл",
        legacy: "при_сообщении",
        hidden: &[],
        args: &[OWNER, SIGNAL, BODY],
        result: Kind::Void,
        sah: "%1 · «%2» диэни ыллаҕына",
        ru: "Когда придёт сообщение с этим именем, выполнить команды спрайта",
        block: Some(("taas_sprite_receive", "events")),
        handler: super::signals::listen,
    },
    Command {
        name: "ыыт",
        legacy: "отправить",
        hidden: &[],
        args: &[SIGNAL],
        result: Kind::Void,
        sah: "«%1» диэни ыыт",
        ru: "Послать сообщение всем получателям и сразу продолжить",
        block: Some(("taas_game_send", "events")),
        handler: super::signals::send,
    },
    Command {
        name: "көрдөр",
        legacy: "показать",
        hidden: &[],
        args: &[],
        result: Kind::Void,
        sah: "Көрдөр",
        ru: "Показать спрайт своей шапки",
        block: Some(("taas_sprite_show", "motion")),
        handler: super::handlers::show,
    },
    Command {
        name: "кистээ",
        legacy: "спрятать",
        hidden: &[],
        args: &[],
        result: Kind::Void,
        sah: "Кистээ",
        ru: "Спрятать спрайт своей шапки",
        block: Some(("taas_sprite_hide", "motion")),
        handler: super::handlers::hide,
    },
    Command {
        name: "кистээ_мс",
        legacy: "мигнуть",
        hidden: &[],
        args: &[number("MS", "360")],
        result: Kind::Void,
        sah: "Кистээ %1 мс",
        ru: "Мигнуть: спрятать на 40–5000 мс, затем показать. Остальные команды не ждут",
        block: Some(("taas_sprite_blink", "motion")),
        handler: super::handlers::blink,
    },
    Command {
        name: "күүт",
        legacy: "ждать",
        hidden: &[],
        args: &[number("SECONDS", "0.5")],
        result: Kind::Void,
        sah: "%1 с күүт",
        ru: "Подождать %1 с в событии спрайта. Другие стопки продолжают работать",
        block: Some(("taas_sprite_wait", "control")),
        handler: super::tasks::wait,
    },
    Command {
        name: "камера",
        legacy: "камера",
        hidden: &[],
        args: &[number("WIDTH", "420"), number("HEIGHT", "300")],
        result: Kind::Void,
        sah: "камера %1 × %2",
        ru: "Камера следует за героем: видно %1 × %2 пикселей мира",
        block: Some(("taas_game_camera", "motion")),
        handler: super::set_camera,
    },
    Command {
        name: "монета",
        legacy: "монета",
        hidden: &[],
        args: &[number("X", "50"), number("Y", "100")],
        result: Kind::Void,
        sah: "монета x %1 y %2 эп",
        ru: "Добавить монету в точке (%1, %2)",
        block: Some(("taas_game_coin", "motion")),
        handler: super::add_coin,
    },
    Command {
        name: "платформа",
        legacy: "платформа",
        hidden: &[],
        args: &[
            number("X", "140"),
            number("Y", "210"),
            number("WIDTH", "120"),
            number("HEIGHT", "16"),
        ],
        result: Kind::Void,
        sah: "платформа x %1 y %2   %3 × %4",
        ru: "Добавить твёрдую платформу в (%1, %2) размером %3 × %4",
        block: Some(("taas_game_platform", "motion")),
        handler: super::add_platform,
    },
    Command {
        name: "тыас",
        legacy: "звук",
        hidden: &[],
        args: &[text("SOUND", "монета")],
        result: Kind::Void,
        sah: "%1 тыаһын таһаар",
        ru: "Проиграть звук %1 (монета, ыстан, кыайыы, охтуу, баттаа)",
        block: Some(("taas_game_sound", "motion")),
        handler: super::play_sound,
    },
    Command {
        name: "физика",
        legacy: "физика",
        hidden: &[],
        args: &[OWNER, number("G", "900")],
        result: Kind::Void,
        sah: "%1 · физика ↓ %2",
        ru: "Гравитация и платформы объекта %1. Ускорение %2 пикселей/с²; 0 выключает физику и сбрасывает скорость",
        block: Some(("taas_game_physics", "motion")),
        handler: super::physics,
    },
    Command {
        name: "тардыһыы",
        legacy: "гравитация",
        hidden: &["тардылыы"],
        args: &[number("G", "900")],
        result: Kind::Void,
        sah: "тардыһыы %1",
        ru: "Ускорение вниз %1 пикселей/с². 0 отключает гравитацию",
        block: Some(("taas_game_gravity", "motion")),
        handler: super::gravity,
    },
    Command {
        name: "ыстан",
        legacy: "прыжок",
        hidden: &[],
        args: &[number("SPEED", "640")],
        result: Kind::Void,
        sah: "үөһэ %1 ыстан",
        ru: "Прыгнуть с пола при включённой гравитации. Скорость %1 пикселей/с",
        block: Some(("taas_game_jump", "motion")),
        handler: super::jump,
    },
    Command {
        name: "сыал_dx",
        legacy: "цель_dx",
        hidden: &[],
        args: &[],
        result: Kind::Number,
        sah: "чугас монетаҕа x",
        ru: "Смещение по X до ближайшей несобранной монеты (0, если все собраны)",
        block: Some(("taas_game_target_dx", "sensing")),
        handler: super::target_dx,
    },
    Command {
        name: "сыал_dy",
        legacy: "цель_dy",
        hidden: &[],
        args: &[],
        result: Kind::Number,
        sah: "чугас монетаҕа y",
        ru: "Смещение по Y до ближайшей несобранной монеты (0, если все собраны)",
        block: Some(("taas_game_target_dy", "sensing")),
        handler: super::target_dy,
    },
    Command {
        name: "vy",
        legacy: "vy",
        hidden: &[],
        args: &[],
        result: Kind::Number,
        sah: "туруору түргэн (vy)",
        ru: "Вертикальная скорость текущего спрайта (или героя) в пикселях/с",
        block: Some(("taas_game_vy", "sensing")),
        handler: super::velocity_y,
    },
    Command {
        name: "таарыйар",
        legacy: "касается",
        hidden: &[],
        args: &[TARGET],
        result: Kind::Boolean,
        sah: "%1 таарыйар дуо",
        ru: "Касается ли герой (или текущий спрайт) объекта %1",
        block: Some(("taas_game_touching", "sensing")),
        handler: super::actors::relative,
    },
    Command {
        name: "таарыйаллар",
        legacy: "касаются",
        hidden: &[],
        args: &[OWNER, TARGET],
        result: Kind::Boolean,
        sah: "%1 ↔ %2 таарыйаллар дуо",
        ru: "Касаются ли видимые объекты %1 и %2? Общая граница тоже считается",
        block: Some(("taas_game_pair", "sensing")),
        handler: super::actors::pair,
    },
    Command {
        name: "x",
        legacy: "x",
        hidden: &[],
        args: &[],
        result: Kind::Number,
        sah: "x координата",
        ru: "Текущая координата X героя (или спрайта в его событии)",
        block: Some(("taas_game_x", "sensing")),
        handler: super::pos_x,
    },
    Command {
        name: "y",
        legacy: "y",
        hidden: &[],
        args: &[],
        result: Kind::Number,
        sah: "y координата",
        ru: "Текущая координата Y героя (или спрайта в его событии)",
        block: Some(("taas_game_y", "sensing")),
        handler: super::pos_y,
    },
    Command {
        name: "сиргэ_дуо",
        legacy: "на_земле",
        hidden: &[],
        args: &[],
        result: Kind::Boolean,
        sah: "сиргэ турар дуо",
        ru: "Стоит ли текущий спрайт (или герой) на полу или на платформе",
        block: Some(("taas_game_grounded", "sensing")),
        handler: super::is_grounded,
    },
];

pub fn signatures(module: &str) -> Option<impl Iterator<Item = (&'static str, &'static Command)>> {
    if !NAMES.contains(&module) {
        return None;
    }
    let ru = module == LEGACY;
    Some(
        COMMANDS
            .iter()
            .map(move |cmd| (if ru { cmd.legacy } else { cmd.name }, cmd)),
    )
}

// Invisible compatibility spellings resolve to the same signature in the
// checker and VM. They never become extra entries in the Blockly catalogue.
pub(super) fn input_names(
    cmd: &'static Command,
    legacy: bool,
) -> impl Iterator<Item = &'static str> {
    let extra: &[&str] = if legacy { &[] } else { cmd.hidden };
    std::iter::once(if legacy { cmd.legacy } else { cmd.name }).chain(extra.iter().copied())
}

pub fn bindings(module: &str) -> Option<impl Iterator<Item = (&'static str, &'static Command)>> {
    if !NAMES.contains(&module) {
        return None;
    }
    let ru = module == LEGACY;
    Some(
        COMMANDS
            .iter()
            .flat_map(move |cmd| input_names(cmd, ru).map(move |name| (name, cmd))),
    )
}

// Keep the original public arity-only view for tools using the Rust API.
pub fn exports(module: &str) -> Option<&'static [(&'static str, usize)]> {
    type List = Vec<(&'static str, usize)>;
    static SAH: std::sync::OnceLock<List> = std::sync::OnceLock::new();
    static RU: std::sync::OnceLock<List> = std::sync::OnceLock::new();
    let entries = signatures(module)?;
    let table = if module == LEGACY { &RU } else { &SAH };
    Some(table.get_or_init(|| entries.map(|(name, cmd)| (name, cmd.args.len())).collect()))
}

/// Printable, reproducible JSON. The browser does not need a compiler to read it.
pub fn describe() -> String {
    let mut rows = Vec::new();
    for cmd in COMMANDS {
        let args = cmd
            .args
            .iter()
            .map(|arg| {
                let arity = match arg.kind.callback_arity() {
                    Some(n) if n != 0 => format!(r#","arity":{n}"#),
                    _ => String::new(),
                };
                format!(
                    r#"{{"slot":{},"type":{},"default":{}{arity}}}"#,
                    json_str(arg.slot),
                    json_str(arg.kind.name()),
                    json_str(arg.default)
                )
            })
            .collect::<Vec<_>>()
            .join(",");
        let block = cmd.block.map_or_else(
            || "null".to_owned(),
            |(id, category)| {
                format!(
                    r#"{{"id":{},"category":{}}}"#,
                    json_str(id),
                    json_str(category)
                )
            },
        );
        rows.push(format!(r#"    {{"name":{},"legacy":{},"arity":{},"args":[{}],"result":{},"labels":{{"sah":{},"ru":{}}},"block":{}}}"#,
            json_str(cmd.name), json_str(cmd.legacy), cmd.args.len(), args,
            json_str(cmd.result.name()), json_str(cmd.sah), json_str(cmd.ru), block));
    }
    format!("{{\n  \"schema\":1,\"version\":{VERSION},\"name\":{},\"aliases\":[{},{}],\n  \"exports\":[\n{}\n  ]\n}}",
        json_str(NAME), json_str(ALIAS), json_str(LEGACY), rows.join(",\n"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn blockly_catalogue_is_current_and_unambiguous() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../studio/src/modules/game.json"
        );
        let file = std::fs::read_to_string(path).unwrap().replace("\r\n", "\n");
        assert_eq!(
            file.trim(),
            describe(),
            "Regenerate game.json: taas module describe оонньуу"
        );
        for name in NAMES {
            let entries = exports(name).unwrap();
            let unique: std::collections::BTreeSet<_> = entries.iter().map(|e| e.0).collect();
            assert_eq!(unique.len(), COMMANDS.len());
        }
    }
}
