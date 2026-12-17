//! Single source for the native bindings, static checker and generated Blockly catalogue.
use super::Handler;
use crate::json_str;
use taas_bytecode::value::Value;

pub const NAME: &str = "оонньуу";
pub const ALIAS: &str = "ооньуу";
pub const LEGACY: &str = "игра";
pub const NAMES: [&str; 3] = [NAME, ALIAS, LEGACY];
pub const VERSION: u32 = 2;

/// Built-in costumes: one list for the VM, the checker and Studio
/// (exported in game.json). Project pictures use `png_…` IDs instead.
pub const COSTUMES: &[(&str, &str, &str)] = &[
    ("default", "Харыйа", "Ёлка"),
    ("fox", "Саһыл", "Лиса"),
    ("snowfox", "Маҥан саһыл", "Белая лиса"),
    ("coin", "Монета", "Монета"),
];

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Number,
    Text,
    Integer,
    Boolean,
    /// An object: its number or a handle from `о.объект`, `о.бу`, `о.хос_оҥор`.
    Object,
    /// An object (number or handle) or a tag (text).
    Target,
    /// A handle, or `суох` when nothing matches.
    Handle,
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
            Self::Object => "object",
            Self::Target => "target",
            Self::Handle => "handle",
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
            Self::Object => matches!(value, Value::Int(_) | Value::Handle(_)),
            Self::Target => matches!(value, Value::Int(_) | Value::Handle(_) | Value::Str(_)),
            Self::Handle => matches!(value, Value::Handle(_) | Value::Nil),
            Self::Callback | Self::FrameCallback => {
                matches!(value, Value::Closure(c) if self.callback_arity() == Some(c.func.arity))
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

const fn param(slot: &'static str, kind: Kind, default: &'static str) -> Param {
    Param {
        slot,
        kind,
        default,
    }
}
const fn number(slot: &'static str, default: &'static str) -> Param {
    param(slot, Kind::Number, default)
}
const fn text(slot: &'static str, default: &'static str) -> Param {
    param(slot, Kind::Text, default)
}

pub struct Command {
    pub name: &'static str,
    pub legacy: &'static str,
    hidden: &'static [&'static str],
    pub args: &'static [Param],
    pub result: Kind,
    sah: &'static str,
    sah_tip: &'static str,
    ru: &'static str,
    /// Blockly block id, palette category, and whether a value-returning
    /// command is also offered as a statement (its result is then unused).
    pub(super) block: Option<(&'static str, &'static str, bool)>,
    pub(super) handler: Handler,
}

/// The declared object an event or setting belongs to; 0 is the stage.
const OWNER: Param = param("OWNER", Kind::Object, "1");
const INDEX: Param = param("INDEX", Kind::Integer, "1");
const OBJECT: Param = param("OBJECT", Kind::Object, "1");
const TARGET: Param = param("TARGET", Kind::Target, "2");
const TAG: Param = text("TAG", "монета");
const BODY: Param = param("BODY", Kind::Callback, "үлэ1");
const FRAME: Param = param("BODY", Kind::FrameCallback, "үлэ1");
const SIGNAL: Param = text("SIGNAL", "сигнал");

macro_rules! cmd {
    ($name:literal, $legacy:literal, [$($arg:expr),*], $result:ident, $sah:literal, $sah_tip:literal, $ru:literal, $block:expr, $handler:path) => {
        cmd!($name, $legacy, [], [$($arg),*], $result, $sah, $sah_tip, $ru, $block, $handler)
    };
    ($name:literal, $legacy:literal, [$($hidden:literal),*], [$($arg:expr),*], $result:ident, $sah:literal, $sah_tip:literal, $ru:literal, $block:expr, $handler:path) => {
        Command {
            name: $name,
            legacy: $legacy,
            hidden: &[$($hidden),*],
            args: &[$($arg),*],
            result: Kind::$result,
            sah: $sah,
            sah_tip: $sah_tip,
            ru: $ru,
            block: $block,
            handler: $handler,
        }
    };
}

const fn block(
    id: &'static str,
    category: &'static str,
) -> Option<(&'static str, &'static str, bool)> {
    Some((id, category, false))
}
const fn statement(
    id: &'static str,
    category: &'static str,
) -> Option<(&'static str, &'static str, bool)> {
    Some((id, category, true))
}

use super::{events, hud, levels, tasks};

pub const COMMANDS: &[Command] = &[
    // ── Сцена ─────────────────────────────────────────────────────────────
    cmd!("эйгэ", "мир", [number("WIDTH", "1280"), number("HEIGHT", "480")], Void,
        "эйгэ %1 × %2",
        "Эйгэ кээмэйэ %1 × %2 px (төрүт 420 × 300). Объектар иһигэр батыахтаахтар",
        "Размер мира %1 × %2 пикселей (по умолчанию 420 × 300). Объекты должны в нём помещаться",
        block("taas_game_world", "motion"), super::set_world),
    cmd!("камера", "камера", [number("WIDTH", "420"), number("HEIGHT", "300")], Void,
        "камера %1 × %2",
        "Эйгэттэн төһөтө көстөрө: %1 × %2 px",
        "Сколько мира видно: %1 × %2 пикселей",
        block("taas_game_camera", "motion"), super::set_view),
    cmd!("камера_батыс", "камера_следит", [OWNER], Void,
        "камера батыстын: %1",
        "Камера %1 объекты батыһар (0 — миэстэтигэр турар). Оонньуу кэмигэр уларытыахха сөп",
        "Камера следует за объектом %1 (0 — стоит на месте). Можно менять во время игры",
        block("taas_game_follow", "motion"), super::follow),
    cmd!("фон", "фон", [text("ASSET", "default")], Void,
        "Фон %1",
        "Фон туруор: тиэмэ, өҥ (#16213e) эбэтэр бырайыак ойуута",
        "Установить фон: тема, цвет (#rrggbb) или PNG из проекта",
        block("taas_game_background", "looks"), super::set_background),
    cmd!("фон_өҥ", "фон_цвет", [text("COLOR", "#16213e")], Void,
        "Фон өҥө %1",
        "Фон өҥүн туруор (#16213e курдук)",
        "Задать цвет фона (например #16213e)",
        block("taas_game_background_color", "looks"), super::set_background_color),
    cmd!("каарта", "карта", [param("SIZE", Kind::Integer, "24"), text("DATA", "")], Void,
        "Каарта · %1",
        "Тайл каартатын туруор: тайл кээмэйэ (16/24/32) уонна тайллар тиһигэ; кытаанах тайллар аптамаатынан тирэх буолаллар",
        "Установить тайловую карту мира (размер тайла 16/24/32 и данные); твёрдые тайлы автоматически создают коллизии",
        None, super::set_tilemap),
    cmd!("параллакс", "параллакс", [text("KIND", "хайалар"), number("SPEED", "0.25"), text("COLOR", "#4b7288"), number("Y", "65"), number("OPACITY", "90")], Void,
        "Параллакс · %1",
        "Эйгэҕэ параллакс араҥатын эп (хайалар, сыырдар, ойуур, былыттар, куорат, сулустар эбэтэр PNG)",
        "Добавить слой параллакса в мир (горы, холмы, лес, облака, город, звёзды или PNG)",
        None, super::add_parallax),
    cmd!("суруй", "текст", [text("TEXT", "Дорообо!")], Void,
        "%1 диэн сценаҕа суруй",
        "Сцена үрдүгэр %1 суругу көрдөр",
        "Показать надпись %1 поверх сцены",
        block("taas_game_say", "output"), super::say),
    // ── Интерфейс (HUD) ───────────────────────────────────────────────────
    cmd!("худ_суруй", "худ_текст", [text("ID", "score"), text("TEXT", "Очко: 0"), number("X", "16"), number("Y", "16")], Void,
        "HUD %1 тиэкис %2 x %3 y %4",
        "Экран үрдүгэр (%3, %4) миэстэҕэ %1 ааттаах %2 суругу көрдөр",
        "Показать текст HUD %1 (%2) в точке экрана (%3, %4)",
        block("taas_game_hud_text", "output"), hud::text),
    cmd!("худ_шкала", "худ_шкала", [text("ID", "hp"), number("VALUE", "80"), number("MAX", "100"), number("X", "16"), number("Y", "46"), number("WIDTH", "120"), text("COLOR", "#2e9d68")], Void,
        "HUD %1 шкала %2 / %3 x %4 y %5 кэтит %6 өҥ %7",
        "Экран үрдүгэр (%4, %5) миэстэҕэ шкала (HP, күүс, туолуу) көрдөр",
        "Показать полосу прогресса/здоровья HUD %1 (%2 из %3) в (%4, %5)",
        block("taas_game_hud_bar", "output"), hud::bar),
    cmd!("худ_кнопка", "худ_кнопка", [text("ID", "play"), text("TEXT", "Оонньоо!"), number("X", "130"), number("Y", "140"), number("WIDTH", "160"), number("HEIGHT", "40"), BODY], Void,
        "HUD тимэх %1 «%2» x %3 y %4 %5 × %6 баттаннаҕына",
        "Экран үрдүгэр баттанар тимэх оҥор: баттаатахха иһинээҕи хамаандалар толоруллаллар",
        "Создать кнопку интерфейса HUD %1 с текстом %2; при нажатии выполняется её блок",
        statement("taas_game_hud_button", "output"), hud::button),
    cmd!("худ_панель", "худ_панель", [text("ID", "panel"), number("X", "30"), number("Y", "190"), number("WIDTH", "360"), number("HEIGHT", "96"), text("COLOR", "#191920")], Void,
        "HUD панель %1 x %2 y %3 %4 × %5 өҥ %6",
        "Экран үрдүгэр диалог, меню эбэтэр инвентарь панелин оҥор",
        "Создать панель (рамку/подложку) интерфейса HUD %1 в точке (%2, %3) размером %4 × %5",
        block("taas_game_hud_panel", "output"), hud::panel),
    cmd!("худ_стиль", "худ_стиль", [text("ID", "play"), text("BG", "#2c6f65"), text("FG", "#ffffff"), number("RADIUS", "8"), number("FONT", "13"), number("BORDER", "2"), number("ALPHA", "100"), text("STYLE", "solid")], Void,
        "HUD %1 истиилэ: фон %2 тиэкис %3 муннук %4 шрифт %5 рамка %6 көстүү %7 %8",
        "HUD %1 элэмиэнин быһыытын-таһаатын туруор: фон өҥө, тиэкис өҥө, муннуга, шрифт, рамка, көстүүтэ уонна көрүҥэ",
        "Настроить стиль элемента HUD %1: цвет фона, цвет текста, скругление, шрифт, рамка, видимость и вид (solid/pixel/outline/glass)",
        block("taas_game_hud_style", "output"), hud::style),
    cmd!("худ_сот", "худ_удалить", [text("ID", "score")], Void,
        "HUD %1 сот",
        "%1 ааттаах HUD элэмиэнин экрантан сот",
        "Удалить элемент интерфейса HUD с именем %1",
        block("taas_game_hud_remove", "output"), hud::remove),
    cmd!("худ_ыраастаа", "худ_очистить", [], Void,
        "HUD барытын ыраастаа",
        "Экрантан бары HUD тиэкистэри, шкалалары, панеллары уонна тимэхтэри сот",
        "Очистить все элементы интерфейса HUD с экрана",
        block("taas_game_hud_clear", "output"), hud::clear),
    cmd!("тыас", "звук", [text("SOUND", "монета")], Void,
        "%1 тыаһын таһаар",
        "Иһигэр баар тыаһы эбэтэр бырайыак WAV тыаһын оонньот",
        "Воспроизвести встроенный звук или WAV проекта",
        block("taas_game_sound", "looks"), super::play_sound),
    // Asset declarations are emitted by the project, not dragged as blocks.
    cmd!("кадр_анимации", "кадр_анимации", [text("ANIMATION", ""), text("ASSET", ""),
        param("MS", Kind::Integer, "100"), param("LOOP", Kind::Integer, "1")], Void,
        "Анимация · PNG",
        "Анимация PNG кадрын эп: ID, PNG, мс, хатылааһын (0/1)",
        "Добавить PNG-кадр анимации: ID, PNG, миллисекунды, повтор (0/1)",
        None, super::animation::frame),
    cmd!("анимация", "анимация", [text("ANIMATION", "none")], Void,
        "▶ Анимация %1",
        "Бу спрайт анимациятын холбоо",
        "Включить анимацию текущего спрайта",
        block("taas_sprite_animation", "looks"), super::animation::play),
    cmd!("анимация_саҥаттан", "перезапустить_анимацию", [text("ANIMATION", "none")], Void,
        "↺ Анимация %1 саҥаттан",
        "Бу спрайт анимациятын бастакы кадртан саҥаттан саҕалаа",
        "Запустить анимацию текущего спрайта заново с 1-го кадра",
        block("taas_sprite_animation_restart", "looks"), super::animation::restart),
    cmd!("анимация_түргэнэ", "скорость_анимации", [number("SPEED", "100")], Void,
        "Анимация түргэнэ %1%",
        "Спрайт анимациятын түргэнин туруор (10–500%, 100% — төрүт)",
        "Задать скорость анимации спрайта в процентах (10–500%)",
        block("taas_sprite_animation_speed", "looks"), super::animation::set_speed),
    cmd!("анимация_кадр", "кадр_анимации_установить", [number("FRAME", "1")], Void,
        "Анимация кадра № %1",
        "Анимацияны %1 нүөмэрдээх кадрга көһөр",
        "Перейти к кадру анимации № %1 (нумерация с 1)",
        block("taas_sprite_animation_frame", "looks"), super::animation::set_frame),
    cmd!("стоп_анимации", "стоп_анимации", [], Void,
        "■ Анимация",
        "Анимацияны тохтот уонна спрайт сүрүн ойуутун төннөр",
        "Остановить анимацию и вернуть основной костюм спрайта",
        block("taas_sprite_animation_stop", "looks"), super::animation::stop),
    cmd!("анимация_барар", "анимация_идёт", [], Boolean,
        "анимация барар дуо?",
        "Бу спрайт анимацията билигин бара турар дуо?",
        "Идёт ли сейчас анимация у текущего спрайта",
        block("taas_sprite_animation_playing", "looks"), super::animation::is_playing),
    cmd!("анимация_нүөмэрэ", "кадр_анимации_номер", [], Integer,
        "анимация кадра №",
        "Билиҥҥи анимация кадрын нүөмэрэ (1-тэн, тохтоон турдаҕына 0)",
        "Номер текущего кадра анимации (с 1, либо 0 если остановлена)",
        block("taas_sprite_animation_index", "looks"), super::animation::frame_index),
    cmd!("билиҥҥи_анимация", "текущая_анимация", [], Text,
        "билиҥҥи анимация",
        "Спрайт билигин оонньотор анимациятын ID-та",
        "Идентификатор текущей анимации спрайта (пусто, если нет)",
        block("taas_sprite_animation_current", "looks"), super::animation::current_id),
    // ── Объекты ───────────────────────────────────────────────────────────
    cmd!("спрайт", "спрайт", [INDEX, text("ASSET", "default"), number("X", "210"), number("Y", "150")], Void,
        "Спрайт %1 %2 x %3 y %4",
        "№%1 объекты %2 ойуулаах (%3, %4) туочукаҕа эп",
        "Добавить объект №%1 с костюмом %2 в точку (%3, %4)",
        block("taas_game_sprite", "looks"), super::declare),
    cmd!("платформа", "платформа", [number("X", "0"), number("Y", "260"), number("WIDTH", "160"), number("HEIGHT", "16")], Handle,
        "платформа x %1 y %2 %3 × %4",
        "Кытаанах көнө түөрт муннук: физикалаах объектар үрдүгэр тураллар, курдары ааспаттар",
        "Твёрдый прямоугольник: объекты с физикой стоят на нём и не проходят сквозь. Возвращает объект",
        statement("taas_game_platform", "motion"), super::platform),
    cmd!("аат", "имя", [OWNER, text("LABEL", "Саһыл")], Void,
        "%1 · аата %2",
        "%1 объект аата (редакторга уонна сурукка). Нүөмэрэ уларыйбат",
        "Имя объекта %1 для редактора и надписей. Номер не меняется",
        block("taas_game_name", "motion"), super::set_name),
    cmd!("бэлиэ", "метка", [OWNER, TAG], Void,
        "%1 · бэлиэтэ %2",
        "%1 объекка %2 бэлиэни эп. Бэлиэнэн көрдүүллэр, ааҕаллар уонна таарыйыыны туталлар",
        "Добавить объекту %1 метку %2. По метке ищут, считают и ловят касания; копии наследуют метки",
        block("taas_game_tag", "motion"), super::add_tag),
    cmd!("ойуу_эп", "добавить_костюм", [OWNER, text("ASSET", "default")], Void,
        "%1 · ойуу эп %2",
        "%1 объекка %2 ойууну эп",
        "Добавить объекту %1 костюм %2",
        block("taas_game_costume", "looks"), super::add_costume),
    cmd!("физика", "физика", [OWNER, number("G", "900")], Void,
        "%1 · физика %2",
        "%1 объект сир тардыыта (px/с²). 0 — физиката суох",
        "Тяжесть объекта %1 (пикселей/с²). 0 — без физики. С физикой объект стоит на платформах",
        block("taas_game_physics", "motion"), super::physics),
    cmd!("кытаанах", "твёрдый", [OWNER], Void,
        "%1 · кытаанах",
        "%1 объект кытаанах: платформа уонна атын кытаанах объект курдары ааспат, эркин уонна тирэх буолар",
        "Объект %1 твёрдый: не проходит сквозь платформы и другие твёрдые объекты даже без тяжести, а сам служит опорой и стеной",
        block("taas_game_solid", "motion"), super::solid),
    cmd!("халыып", "шаблон", [OWNER], Void,
        "%1 · халыып",
        "%1 объект халыып: көстүбэт, хамсаабат, таарыйыллыбат, түбэлтэлэрэ үлэлээбэттэр. Копиялара (хос оҥор) тыыннаах объект буолаллар",
        "Объект %1 — шаблон: не виден, не движется, его нельзя коснуться, его события не работают. Его копии (копия) — обычные живые объекты",
        block("taas_game_template", "motion"), super::template),
    cmd!("рамка", "рамка", [OWNER, number("WIDTH", "32"), number("HEIGHT", "32")], Void,
        "%1 · рамка %2 × %3",
        "%1 объект таарыйар рамкатын кээмэйэ (төрүт 32 × 32)",
        "Размер рамки касания и столкновений объекта %1 (по умолчанию 32 × 32)",
        block("taas_game_hitbox", "motion"), super::hitbox),
    cmd!("объект", "объект", [INDEX], Handle,
        "объект %1",
        "%1 нүөмэрдээх объект — кини x, vx уонна атын суолталарын уларытарга",
        "Объект по номеру %1 — для записи лиса.x, лиса.vx и своих свойств",
        block("taas_game_object", "sensing"), super::object),
    cmd!("хос_оҥор", "копия", [OBJECT], Handle,
        "%1 копиятын оҥор",
        "%1 объект копията: ойуута, миэстэтэ, бэлиэлэрэ уонна түбэлтэлэрэ. Копия саҥа нүөмэрдээх",
        "Копия объекта %1: костюм, место, метки, свойства и события. У копии новый номер",
        statement("taas_game_clone", "control"), super::clone),
    cmd!("сот", "удалить", [OBJECT], Void,
        "%1 сот",
        "%1 объекты сот. Бэйэтин сотор буоллаҕына, скриптэ тохтуур",
        "Удалить объект %1. Если это текущий объект, его скрипт останавливается",
        block("taas_game_delete", "control"), super::delete),
    cmd!("ийэ", "родитель", [OWNER, param("PARENT", Kind::Object, "0")], Void,
        "%1 · ийэтэ %2",
        "%1 объекты %2 оҕото гын (0 — ийэтэ суох). Оҕо ийэтин кытта бииргэ хамсыыр, эргийэр уонна улаатар",
        "Сделать объект %1 ребёнком %2 (0 — без родителя). Ребёнок движется, поворачивается и масштабируется вместе с родителем, удаляется и копируется вместе с ним",
        block("taas_game_parent", "motion"), super::set_parent),
    cmd!("бул", "найти", [OBJECT, text("NAME", "Башня")], Handle,
        "%1 иһиттэн %2 бул",
        "%1 объект иһиттэн %2 ааттаах оҕону бул, суох буоллаҕына — суох",
        "Потомок объекта %1 с именем %2, или суох",
        block("taas_game_find", "sensing"), super::find_child),
    // ── Текущий объект ────────────────────────────────────────────────────
    cmd!("хамсат", "сдвинуть", [number("DX", "10"), number("DY", "0")], Void,
        "туора %1 туруору %2 хамсат",
        "Бу объекты X-нэн %1, Y-нэн %2 сыҕарыт",
        "Сдвинуть текущий объект на %1 по X и %2 по Y",
        block("taas_game_move", "motion"), super::move_me),
    cmd!("тур", "перейти", [number("X", "210"), number("Y", "150")], Void,
        "x %1 y %2 туочукаҕа тур",
        "Бу объекты (%1, %2) туочукаҕа тута көһөр",
        "Перенести текущий объект в точку (%1, %2) без пути",
        block("taas_game_goto", "motion"), super::goto),
    cmd!("хардыы", "шаг", [number("STEPS", "10")], Void,
        "иннин диэки %1 хардыылаа",
        "Бу объекты бэйэтин муннугунан %1 пиксель иннин диэки сыҕарыт",
        "Сдвинуть текущий объект на %1 шагов вперёд по его углу",
        block("taas_game_step", "motion"), super::step_forward),
    cmd!("сыҕарый", "плыть", [number("X", "210"), number("Y", "150"), number("SECONDS", "1")], Void,
        "%3 сөкүүндэ x %1 y %2 туочукаҕа сыҕарый",
        "Бу объекты %3 сөкүүндэ устата (%1, %2) туочукаҕа аргыый сыҕарыт",
        "Плавно переместить текущий объект в (%1, %2) за %3 секунд",
        block("taas_game_glide", "motion"), super::glide),
    cmd!("эргий_диэки", "повернуться_к", [TARGET], Void,
        "%1 диэки эргий",
        "Бу объекты %1 сыал (нүөмэр эбэтэр бэлиэ) диэки эргит",
        "Повернуть текущий объект в сторону цели %1 (номер или метка)",
        block("taas_game_point_to", "motion"), super::point_to),
    cmd!("мышка_диэки", "повернуться_к_мыши", [], Void,
        "ыйынньык диэки эргий",
        "Бу объекты кутуйах ыйынньыгын диэки эргит",
        "Повернуть текущий объект в сторону указателя мыши",
        block("taas_game_point_pointer", "motion"), super::point_pointer),
    cmd!("кытыыттан_тэй", "оттолкнуться_от_края", [], Void,
        "кытыыттан тэй",
        "Эйгэ кытыытын таарыйдаҕына тэй уонна эргиирин уларыт",
        "Если текущий объект касается края мира — оттолкнуться",
        block("taas_game_bounce_edge", "motion"), super::bounce_edge),
    cmd!("хайыс", "повернуть", [text("SIDE", "хаҥас")], Void,
        "%1 диэки хайыс",
        "Бу объекты %1 диэки хайыһыннар. Таарыйар рамката уларыйбат",
        "Повернуть текущий объект лицом %1. Рамка не меняется",
        block("taas_game_face", "motion"), super::face),
    cmd!("эргит", "повернуть_на", [number("DEGREES", "15")], Void,
        "%1° эргит",
        "Бу объекты %1 кыраадыс эргит. Ойуута уонна оҕолоро эргийэллэр, рамката — суох",
        "Повернуть текущий объект на %1 градусов (по часовой). Рисунок и дети поворачиваются, рамка касания — нет",
        block("taas_game_turn", "motion"), super::turn),
    cmd!("кээмэй", "размер", [number("PERCENT", "100")], Void,
        "кээмэй %1 %",
        "Бу объект кээмэйэ бырыһыанынан: ойуута уонна оҕолоругар диэри ырааҕа уларыйар",
        "Размер текущего объекта в процентах: рисунок и расстояния до детей. Рамка касания не меняется",
        block("taas_game_size", "looks"), super::resize),
    cmd!("ыстан", "прыжок", [number("SPEED", "540")], Void,
        "%1 күүһүнэн ыстан",
        "Тирэххэ турар буоллаҕына, %1 күүһүнэн ыстан",
        "Прыжок текущего объекта со скоростью %1, если он стоит на опоре",
        block("taas_game_jump", "motion"), super::jump),
    cmd!("ойуу_тал", "надеть_костюм", [text("ASSET", "default")], Void,
        "ойуу %1",
        "Бу объекка %1 ойууну тал",
        "Надеть текущему объекту костюм %1",
        block("taas_sprite_wear", "looks"), super::wear),
    cmd!("кэлэр_ойуу", "следующий_костюм", ["аныгы_ойуу"], [], Void,
        "↻ Кэлэр ойуу",
        "Бу объект кэлэр ойуутугар көс",
        "Следующий костюм текущего объекта",
        block("taas_sprite_next_costume", "looks"), super::next_costume),
    cmd!("көрдөр", "показать", [], Void,
        "Көрдөр",
        "Бу объекты көстөр гын",
        "Показать текущий объект",
        block("taas_sprite_show", "looks"), events::show),
    cmd!("кистээ", "спрятать", [], Void,
        "Кистээ",
        "Бу объекты кистээ: көстүбэт, таарыйыллыбат уонна баттаммат",
        "Спрятать текущий объект: его не видно, его нельзя коснуться и нажать",
        block("taas_sprite_hide", "looks"), events::hide),
    cmd!("кистээ_мс", "мигнуть", [number("MS", "300")], Void,
        "Кистээ %1 мс",
        "%1 мс устата кистээ: бу кэмҥэ таарыйыллыбат уонна баттаммат",
        "Мигать %1 мс: в это время объект нельзя коснуться и нажать",
        block("taas_sprite_blink", "looks"), events::blink),
    cmd!("тунуй", "прозрачность", [number("PERCENT", "50")], Void,
        "дьэҥкир %1 %",
        "Бу объект дьэҥкирэ: 0% — толору көстөр, 100% — букатын дьэҥкир",
        "Установить прозрачность текущего объекта (0% — непрозрачен, 100% — прозрачен)",
        block("taas_sprite_ghost", "looks"), super::ghost),
    cmd!("үөһэ_таһаар", "на_передний_план", [], Void,
        "инникигэ таһаар",
        "Бу объекты атын объектар иннилэригэр таһаар",
        "Переместить текущий объект на передний план поверх других",
        block("taas_sprite_front", "looks"), super::bring_front),
    cmd!("аллараа_түһэр", "на_задний_план", [], Void,
        "кэнникигэ түһэр",
        "Бу объекты атын объектар кэннилэригэр түһэр",
        "Переместить текущий объект на задний план позади других",
        block("taas_sprite_back", "looks"), super::send_back),
    cmd!("эт", "сказать", [text("TEXT", "Дорообо!")], Void,
        "«%1» диэн эт",
        "Бу объект үрдүгэр реплика көрдөр (кураанах тиэкис — кистээ)",
        "Показать реплику над текущим объектом (пустая строка — убрать)",
        block("taas_sprite_say", "looks"), super::sprite_say),
    cmd!("күүт", "ждать", [number("SECONDS", "0.5")], Void,
        "%1 сөкүүндэ күүт",
        "Бу скрипти эрэ %1 сөкүүндэ тохтотон күүт",
        "Пауза только этого скрипта на %1 с",
        block("taas_sprite_wait", "control"), tasks::wait),
    cmd!("ыыт", "отправить", [SIGNAL], Void,
        "«%1» диэни ыыт",
        "«%1» диэн сигналы барыларыгар ыыт",
        "Отправить сообщение %1 всем",
        block("taas_game_send", "control"), events::send),
    cmd!("тохтот", "стоп_всё", [], Void,
        "■ Барытын тохтот",
        "Оонньууну уонна бары скриптэри тохтот",
        "Остановить игру и все выполняющиеся скрипты",
        block("taas_game_stop_all", "control"), super::stop_all),
    // ── Перо (примитивы для модуля-расширения бөрүө) ──────────────────────
    cmd!("бөрүө_түһэр", "перо_опустить", [], Void,
        "Бөрүөнү түһэр", "Хамсыырга суол уруһуйдаа", "Опустить перо текущего объекта",
        None, super::pen_down),
    cmd!("бөрүө_көтөх", "перо_поднять", [], Void,
        "Бөрүөнү көтөх", "Суол уруһуйдааһыны тохтот", "Поднять перо текущего объекта",
        None, super::pen_up),
    cmd!("бөрүө_өҥ", "перо_цвет", [text("COLOR", "#2459b5")], Void,
        "Бөрүө өҥө %1", "Бөрүө өҥүн туруор (#rrggbb)", "Задать цвет пера (#rrggbb)",
        None, super::pen_color),
    cmd!("бөрүө_халыҥ", "перо_толщина", [number("SIZE", "3")], Void,
        "Бөрүө халыҥа %1", "Бөрүө суруйар сурааһынын халыҥа (1…40)", "Задать толщину линии пера (1…40)",
        None, super::pen_size),
    cmd!("бөрүө_ыраастаа", "перо_очистить", [], Void,
        "Уруһуйу ыраастаа", "Сценаттан бөрүө бары сурааһыннарын сот", "Очистить все линии пера на сцене",
        None, super::pen_clear),
    // ── События ───────────────────────────────────────────────────────────
    cmd!("сцена", "сцена", [text("SCENE", "Меню"), BODY], Void,
        "сцена «%1» саҕаланнаҕына",
        "«%1» диэн ааттаах сценаны (меню, таһым, кыайыы) биллэр",
        "Объявить именованную сцену «%1» (меню, уровень, победа)",
        block("taas_game_level", "events"), levels::declare),
    cmd!("сцена_көс", "перейти_сцену", [text("SCENE", "Таһым 1")], Void,
        "«%1» сценаҕа көс",
        "«%1» ааттаах сценаҕа көс: объектар саҥардыллаллар, баардар (очко, олох) хаалаллар",
        "Перейти в сцену «%1»: объекты и HUD сбрасываются, глобальные переменные сохраняются",
        block("taas_game_level_goto", "events"), levels::goto),
    cmd!("саҕалаа", "при_старте", [OWNER, BODY], Void,
        "%1 · оонньуу саҕаланнаҕына",
        "Оонньуу саҕаланнаҕына биирдэ толоруллар (0 — сцена)",
        "Один раз при старте игры (0 — сцена)",
        block("taas_sprite_start", "events"), events::on_start),
    cmd!("кадр", "каждый_кадр", [OWNER, FRAME], Void,
        "%1 · хас кадр аайы",
        "Хас кадр аайы толоруллар; dt — ааспыт кадртан сөкүүндэ (0 — сцена)",
        "Каждый кадр; параметр dt — секунды с прошлого кадра (0 — сцена)",
        block("taas_sprite_frame", "events"), events::on_frame),
    cmd!("баттаа", "при_клике", [OWNER, BODY], Void,
        "%1 · баттаатахха",
        "Көстөр объекты баттаатахха толоруллар",
        "Когда нажали на видимый объект",
        block("taas_sprite_click", "events"), events::on_click),
    cmd!("ыл", "при_сообщении", [OWNER, SIGNAL, BODY], Void,
        "%1 · «%2» диэни ыллаҕына",
        "Ким эрэ «%2» диэн сигналы ыыттаҕына толоруллар",
        "Когда кто-то отправил сообщение %2",
        block("taas_sprite_receive", "events"), events::on_receive),
    cmd!("клавиша_баттанна", "при_клавише", [OWNER, text("KEY", "Space"), BODY], Void,
        "%1 · %2 баттаннаҕына",
        "%2 тимэх баттаннаҕына биирдэ толоруллар (0 — сцена)",
        "Один раз при нажатии клавиши %2 (0 — сцена)",
        block("taas_sprite_key", "events"), events::on_key),
    cmd!("таарыйдаҕына", "при_касании", [OWNER, TARGET, BODY], Void,
        "%1 · %2 таарыйдаҕына",
        "Объект сыалы (нүөмэр эбэтэр бэлиэ) таарыйдаҕына. Атын объект — о.атына()",
        "Когда объект начал касаться цели (номер или метка). Другой объект — о.атына()",
        block("taas_sprite_contact", "events"), events::on_contact),
    cmd!("хос_саҕалаа", "при_копии", [OWNER, BODY], Void,
        "%1 · копия үөскээтэҕинэ",
        "Копия үөскээтэҕинэ тута толоруллар; бу объект — копия бэйэтэ",
        "Сразу после создания копии; текущий объект — сама копия",
        block("taas_sprite_clone", "events"), events::on_clone),
    // ── Датчики ───────────────────────────────────────────────────────────
    cmd!("бу", "этот", [], Handle,
        "бу объект",
        "Билигин үлэлии турар объект (түбэлтэ иһигэр)",
        "Текущий объект (в событии)",
        block("taas_game_this", "sensing"), super::this),
    cmd!("атына", "другой", [], Handle,
        "таарыйбыт объект",
        "Таарыйсыы түбэлтэтигэр атын объект",
        "Другой объект в событии касания",
        block("taas_game_other", "sensing"), super::other),
    cmd!("баар_дуо", "существует", [OBJECT], Boolean,
        "%1 баар дуо",
        "%1 объект өссө да баар дуо (сотуллубатах)",
        "Есть ли ещё объект %1 (не удалён)",
        block("taas_game_exists", "sensing"), super::exists),
    cmd!("ахсаана", "количество", [TAG], Integer,
        "%1 бэлиэлээх ахсаана",
        "%1 бэлиэлээх объект ахсаана",
        "Сколько объектов с меткой %1",
        block("taas_game_count", "sensing"), super::count),
    cmd!("чугас", "ближайший", [TAG], Handle,
        "чугас %1",
        "Бу объекка саамай чугас көстөр %1 бэлиэлээх объект, суох буоллаҕына — суох",
        "Ближайший к текущему видимый объект с меткой %1, или суох",
        block("taas_game_nearest", "sensing"), super::nearest),
    cmd!("баттаммыт", "клавиша", [text("KEY", "Right")], Boolean,
        "%1 баттаммыт дуо",
        "%1 тимэх баттаммыт дуо",
        "Нажата ли клавиша %1",
        block("taas_key_pressed", "sensing"), super::key_pressed),
    cmd!("x", "x", [], Number,
        "x координата", "Бу объект X координатата", "X текущего объекта",
        block("taas_game_x", "sensing"), super::pos_x),
    cmd!("y", "y", [], Number,
        "y координата", "Бу объект Y координатата", "Y текущего объекта",
        block("taas_game_y", "sensing"), super::pos_y),
    cmd!("vy", "vy", [], Number,
        "туруору түргэн (vy)", "Бу объект туруору түргэнэ (px/с)", "Вертикальная скорость текущего объекта, пикселей/с",
        block("taas_game_vy", "sensing"), super::velocity_y),
    cmd!("сиргэ_дуо", "на_земле", [], Boolean,
        "сиргэ турар дуо", "Бу объект сиргэ эбэтэр платформаҕа турар дуо", "Стоит ли текущий объект на полу мира или платформе",
        block("taas_game_grounded", "sensing"), super::grounded),
    cmd!("таарыйар", "касается", [TARGET], Boolean,
        "%1 таарыйар дуо",
        "Бу объект %1 сыалы (нүөмэр эбэтэр бэлиэ) таарыйар дуо",
        "Касается ли текущий объект цели %1 (номер или метка)",
        block("taas_game_touching", "sensing"), super::touching),
    cmd!("таарыйсаллар", "касаются", ["таарыйаллар"], [OWNER, TARGET], Boolean,
        "%1 ↔ %2 таарыйсаллар дуо",
        "%1 уонна %2 сыал (нүөмэр эбэтэр бэлиэ) таарыйсаллар дуо",
        "Касаются ли %1 и цель %2 (номер или метка)",
        block("taas_game_pair", "sensing"), super::pair),
    cmd!("ыйынньык_x", "указатель_x", [], Number,
        "ыйынньык x", "Эйгэҕэ ыйынньык X координатата", "X указателя мыши или пальца в мире",
        block("taas_game_pointer_x", "sensing"), super::pointer_x),
    cmd!("ыйынньык_y", "указатель_y", [], Number,
        "ыйынньык y", "Эйгэҕэ ыйынньык Y координатата", "Y указателя мыши или пальца в мире",
        block("taas_game_pointer_y", "sensing"), super::pointer_y),
    cmd!("ыйынньык_баттаммыт", "указатель_нажат", [], Boolean,
        "ыйынньык баттаммыт дуо", "Ыйынньык (кутуйах тимэҕэ эбэтэр тарбах) баттанан турар дуо", "Зажата ли кнопка мыши или палец",
        block("taas_game_pointer_down", "sensing"), super::pointer_down),
    cmd!("билиҥҥи_сцена", "текущая_сцена", [], Text,
        "билиҥҥи сцена", "Билигин аһаҕас турар сцена аата", "Имя текущей активной сцены",
        block("taas_game_level_current", "sensing"), levels::current),
    cmd!("таймер", "таймер", [], Number,
        "таймер (сөк)", "Оонньуу саҕаланыаҕыттан эбэтэр ыраастаммытыттан ааспыт кэм (сөк)", "Секунды с начала игры или сброса таймера",
        block("taas_game_timer", "sensing"), super::timer),
    cmd!("таймер_ыраастаа", "сбросить_таймер", [], Void,
        "таймер ыраастаа", "Таймеры 0 сөкүүндэҕэ түһэр", "Сбросить таймер в 0 секунд",
        block("taas_game_timer_reset", "sensing"), super::timer_reset),
    cmd!("ыйыт", "спросить", [text("QUESTION", "Аатыҥ кимий?")], Void,
        "«%1» диэн ыйыт уонна күүт",
        "Сценаҕа ыйытыы көрдөрөн эппиэт киириэр диэри күүт (эппиэт — о.хоруй())",
        "Показать поле ввода с вопросом «%1» и ждать ответа (результат в блоке «ответ»)",
        block("taas_game_ask", "sensing"), tasks::ask),
    cmd!("хоруй", "ответ", [], Text,
        "хоруй", "«Ыйыт уонна күүт» бүтэһик эппиэтэ", "Последний ответ из блока «Спросить и ждать»",
        block("taas_game_answer", "sensing"), super::answer),
    cmd!("ырааҕа", "расстояние_до", [TARGET], Number,
        "%1 диэри ырааҕа", "Бу объекттан %1 сыалга (нүөмэр эбэтэр бэлиэ) диэри ырааҕа (px)", "Расстояние в пикселях от текущего объекта до цели %1",
        block("taas_game_distance", "sensing"), super::distance_to),
    cmd!("мышка_ырааҕа", "расстояние_до_мыши", [], Number,
        "ыйынньыкка диэри ырааҕа", "Бу объекттан кутуйах ыйынньыгар диэри ырааҕа (px)", "Расстояние в пикселях от текущего объекта до указателя мыши",
        block("taas_game_pointer_distance", "sensing"), super::pointer_distance),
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
            |(id, category, statement)| {
                let statement = if statement {
                    r#","statement":true"#
                } else {
                    ""
                };
                format!(
                    r#"{{"id":{},"category":{}{statement}}}"#,
                    json_str(id),
                    json_str(category)
                )
            },
        );
        rows.push(format!(r#"    {{"name":{},"legacy":{},"arity":{},"args":[{}],"result":{},"labels":{{"sah":{},"tip":{},"ru":{}}},"block":{}}}"#,
            json_str(cmd.name), json_str(cmd.legacy), cmd.args.len(), args,
            json_str(cmd.result.name()), json_str(cmd.sah), json_str(cmd.sah_tip), json_str(cmd.ru), block));
    }
    let costumes = COSTUMES
        .iter()
        .map(|(id, sah, ru)| {
            format!(
                r#"{{"id":{},"sah":{},"ru":{}}}"#,
                json_str(id),
                json_str(sah),
                json_str(ru)
            )
        })
        .collect::<Vec<_>>()
        .join(",");
    format!("{{\n  \"schema\":1,\"version\":{VERSION},\"name\":{},\"aliases\":[{},{}],\n  \"costumes\":[{costumes}],\n  \"exports\":[\n{}\n  ]\n}}",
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
