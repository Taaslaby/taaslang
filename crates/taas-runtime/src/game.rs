//! The `оонньуу` game module: a general 2D object world. There is no built-in
//! player, pickup or level; programs compose those from objects, tags,
//! properties, physics and events.
mod animation;
pub mod descriptor;
pub(crate) mod events;
mod hud;
mod levels;
mod objects;
mod tasks;
#[cfg(test)]
mod tests;
mod tiles;
pub mod touch_lint;
pub(crate) mod trace;
mod world;
pub use descriptor::exports;

use std::fmt::Write as _;
#[cfg(not(target_arch = "wasm32"))]
use std::io::{self, BufRead, Write};
#[cfg(not(target_arch = "wasm32"))]
use std::path::Path;
use std::sync::{Arc, Mutex};

use objects::{Object, Store, Target};
use taas_bytecode::value::{ModuleObj, Value};
use taas_vm::Vm;
use world::{Rect, Terrain};

// Bit order is the input protocol: arrows, Space, W A S D, extra keys, digits 0-9.
// Existing bits 0..8 keep their exact positions for backwards compatibility.
pub(crate) const KEYS: [&str; 28] = [
    "Left", "Right", "Up", "Down", "Space", "W", "A", "S", "D", "E", "Q", "R", "F", "Z", "X", "C",
    "Enter", "Shift", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9",
];
pub(crate) const MAX_KEY_MASK: u32 = (1u32 << KEYS.len()) - 1;
const MAX_SOUNDS_PER_FRAME: usize = 8;
const MAX_PEN_STROKES: usize = 4096;
const MIN_VIEW: f64 = 96.0;
const MAX_VIEW: f64 = 1024.0;
const LOCK: &str = "Сцена недоступна";
type Handler = fn(&mut Scene, &[Value]) -> Result<Value, String>;

#[derive(Clone)]
pub(crate) struct PenStroke {
    x0: f64,
    y0: f64,
    x1: f64,
    y1: f64,
    color: String,
    width: f64,
}

pub(crate) struct Scene {
    pub(crate) objects: Store,
    width: f64,
    height: f64,
    view: (f64, f64),
    follow: Option<u32>,
    camera: (f64, f64),
    keys: u32,
    prev_keys: u32,
    pointer: (f64, f64, bool),
    timer: f64,
    answer: String,
    pub(crate) stopped: bool,
    pen_strokes: Vec<PenStroke>,
    next_layer_top: i32,
    next_layer_bottom: i32,
    text: String,
    background: Option<String>,
    tiles: tiles::TileMap,
    parallax: Vec<tiles::ParallaxLayer>,
    sounds: Vec<String>,
    clips: animation::Clips,
    pub(crate) hud: hud::HudStore,
    pub(crate) levels: levels::Levels,
    pub(crate) trace: Option<trace::Trace>,
    pub(crate) events: events::Events,
}

impl Scene {
    pub(crate) fn new() -> Self {
        Self {
            objects: Store::default(),
            width: world::DEFAULT_WIDTH,
            height: world::DEFAULT_HEIGHT,
            view: (world::DEFAULT_WIDTH, world::DEFAULT_HEIGHT),
            follow: None,
            camera: (0.0, 0.0),
            keys: 0,
            prev_keys: 0,
            pointer: (0.0, 0.0, false),
            timer: 0.0,
            answer: String::new(),
            stopped: false,
            pen_strokes: Vec::new(),
            next_layer_top: 1,
            next_layer_bottom: -1,
            text: String::new(),
            background: None,
            tiles: tiles::TileMap::default(),
            parallax: Vec::new(),
            sounds: Vec::new(),
            clips: animation::Clips::default(),
            hud: hud::HudStore::default(),
            levels: levels::Levels::default(),
            trace: None,
            events: events::Events::default(),
        }
    }

    pub(crate) fn reset_for_scene(&mut self, name: String) {
        self.objects = Store::default();
        self.width = world::DEFAULT_WIDTH;
        self.height = world::DEFAULT_HEIGHT;
        self.view = (world::DEFAULT_WIDTH, world::DEFAULT_HEIGHT);
        self.follow = None;
        self.camera = (0.0, 0.0);
        self.pen_strokes.clear();
        self.next_layer_top = 1;
        self.next_layer_bottom = -1;
        self.text.clear();
        self.background = None;
        self.tiles.clear();
        self.parallax.clear();
        self.hud.clear();
        self.events = events::Events::default();
        self.levels.current = name;
    }

    fn terrain(&self) -> Terrain {
        let mut terrain = self.objects.terrain(self.width, self.height, None);
        terrain.platforms.extend_from_slice(&self.tiles.solid_rects);
        terrain
    }

    fn terrain_for(&self, id: u32) -> Terrain {
        let mut terrain = self.objects.terrain(self.width, self.height, Some(id));
        terrain.platforms.extend_from_slice(&self.tiles.solid_rects);
        terrain
    }

    /// The object whose event is running. The stage (№0) has no body.
    fn me(&self) -> Result<u32, String> {
        match self.events.active {
            Some(0) => Err("У сцены (№0) нет тела. Перенесите команду в событие объекта.".into()),
            Some(id) => {
                self.objects.require(id)?;
                Ok(id)
            }
            None => Err(
                "У команды нет владельца. Перенесите её в событие объекта, например «Каждый кадр»."
                    .into(),
            ),
        }
    }

    fn me_mut(&mut self) -> Result<&mut Object, String> {
        let id = self.me()?;
        self.objects.require_mut(id)
    }

    fn record_pen(&mut self, id: u32, old_x: f64, old_y: f64, new_x: f64, new_y: f64) {
        let Some(object) = self.objects.get(id) else {
            return;
        };
        if !object.pen_down || object.template || (new_x - old_x).hypot(new_y - old_y) < 0.01 {
            return;
        }
        if self.pen_strokes.len() >= MAX_PEN_STROKES {
            self.pen_strokes.remove(0);
        }
        self.pen_strokes.push(PenStroke {
            x0: old_x,
            y0: old_y,
            x1: new_x,
            y1: new_y,
            color: object.pen_color.clone(),
            width: object.pen_size,
        });
    }

    /// Run `f` on one object's body with the platforms of every other object.
    fn with_body<R>(
        &mut self,
        id: u32,
        f: impl FnOnce(&mut world::Body, &Terrain) -> Result<R, String>,
    ) -> Result<R, String> {
        let terrain = self.terrain_for(id);
        let object = self.objects.require_mut(id)?;
        let (old_x, old_y) = (object.body.x, object.body.y);
        let result = f(&mut object.body, &terrain);
        let (new_x, new_y) = (object.body.x, object.body.y);
        if result.is_ok() {
            self.record_pen(id, old_x, old_y, new_x, new_y);
        }
        self.objects.relocalize(id);
        result
    }

    pub(crate) fn advance_glides(&mut self, dt: f64) {
        let gliders: Vec<u32> = self
            .objects
            .iter()
            .filter(|o| !o.template && o.glide.is_some())
            .map(|o| o.id)
            .collect();
        for id in gliders {
            let Some(object) = self.objects.get_mut(id) else {
                continue;
            };
            let (old_x, old_y) = (object.body.x, object.body.y);
            let mut done = false;
            if let Some(glide) = object.glide.as_mut() {
                glide.elapsed += dt;
                let t = (glide.elapsed / glide.duration).clamp(0.0, 1.0);
                object.body.x = glide.start_x + (glide.target_x - glide.start_x) * t;
                object.body.y = glide.start_y + (glide.target_y - glide.start_y) * t;
                if t >= 1.0 {
                    done = true;
                }
            }
            let (new_x, new_y) = (object.body.x, object.body.y);
            if done {
                object.glide = None;
            }
            self.record_pen(id, old_x, old_y, new_x, new_y);
            self.objects.relocalize(id);
        }
    }

    pub(crate) fn has_loop(&self) -> bool {
        if self.stopped {
            return false;
        }
        self.events.stage.needs_frames()
            || self.hud.has_buttons()
            || self.sounds.iter().any(|name| name.starts_with("wav_"))
            || self.events.tasks.has_pending()
            || self.objects.iter().any(|o| {
                o.handlers.needs_frames()
                    || o.blink_us > 0
                    || o.glide.is_some()
                    || (!o.platform && o.body.physical())
                    || (!o.template && o.animation.as_ref().is_some_and(|p| p.playing()))
            })
    }

    // Out-of-range values from a stale host are clamped, not rejected.
    pub(crate) fn set_pointer(&mut self, x: f64, y: f64, down: bool) {
        self.pointer = (x.clamp(0.0, self.width), y.clamp(0.0, self.height), down);
    }

    // Physics for every non-platform body in number order, then contacts.
    // Bodies move one after another, each against the others' new places.
    fn advance_bodies(&mut self, dt: f64) {
        let movers: Vec<u32> = self
            .objects
            .iter()
            .filter(|o| !o.platform && !o.template && o.body.physical())
            .map(|o| o.id)
            .collect();
        for id in movers {
            let terrain = self.terrain_for(id);
            if let Some(object) = self.objects.get_mut(id) {
                object.body.advance(&terrain, dt);
            }
            self.objects.relocalize(id);
        }
    }

    fn camera(&mut self) -> Rect {
        let (w, h) = self.view;
        if let Some(body) = self
            .follow
            .and_then(|id| self.objects.get(id))
            .map(|o| &o.body)
        {
            self.camera = (
                (body.x - w * 0.5).clamp(0.0, self.width - w),
                (body.y - h * 0.5).clamp(0.0, self.height - h),
            );
        }
        Rect {
            x: self.camera.0,
            y: self.camera.1,
            width: w,
            height: h,
        }
    }

    /// One JSON frame: the world, the camera and every live object.
    pub(crate) fn render(
        &mut self,
        vm: &Vm,
        has_loop: bool,
        output: &[String],
        errors: &[String],
    ) -> String {
        let camera = self.camera();
        let sounds = std::mem::take(&mut self.sounds);
        let terrain = self.terrain();
        let mut out = format!(
            r#"{{"ok":true,"has_loop":{has_loop},"world":{{"width":{},"height":{}}},"camera":{{"x":{},"y":{},"width":{},"height":{}}},"#,
            self.width, self.height, camera.x, camera.y, camera.width, camera.height
        );
        if let Some(trace) = self.trace.as_mut() {
            trace.write(vm, &mut out);
        }
        if let Some(id) = &self.background {
            let _ = write!(out, r#""background":{},"#, crate::json_str(id));
        }
        self.tiles.write_json(&mut out);
        tiles::write_parallax_json(&self.parallax, &mut out);
        out.push_str(r#""objects":["#);
        let mut draw_order: Vec<u32> = self.objects.iter().map(|o| o.id).collect();
        draw_order.sort_by_key(|id| {
            let o = &self.objects.get(*id).expect("id from iter");
            (o.layer, o.id)
        });
        for (i, id) in draw_order.into_iter().enumerate() {
            let o = self.objects.get(id).expect("id from iter");
            if i > 0 {
                out.push(',');
            }
            let b = &o.body;
            let _ = write!(
                out,
                r#"{{"id":{},"shape":"{}","costume":{},"x":{},"y":{},"w":{},"h":{},"visible":{},"blink":{},"flip":{},"click":{}"#,
                o.id,
                if o.shape == objects::Shape::Rect {
                    "rect"
                } else {
                    "sprite"
                },
                crate::json_str(o.look()),
                b.x,
                b.y,
                b.hw * 2.0,
                b.hh * 2.0,
                o.visible && !o.template,
                o.blink_us > 0,
                o.flip,
                o.handlers.click.is_some()
            );
            if let Some(player) = &o.animation {
                let _ = write!(
                    out,
                    r#","animation":{{"id":{},"index":{},"playing":{}}}"#,
                    crate::json_str(&player.id),
                    player.index,
                    player.playing()
                );
            }
            if o.origin != o.id {
                let _ = write!(out, r#","origin":{}"#, o.origin);
            }
            if let Some(parent) = o.parent {
                let _ = write!(out, r#","parent":{parent}"#);
            }
            // Drawn with the accumulated rotation and scale of all ancestors.
            let (_, _, angle, scale) = self.objects.frame(o.id);
            if angle.rem_euclid(360.0) != 0.0 {
                let _ = write!(out, r#","angle":{}"#, angle.rem_euclid(360.0));
            }
            if scale != 1.0 {
                let _ = write!(out, r#","scale":{scale}"#);
            }
            if o.ghost > 0.0 {
                let _ = write!(out, r#","ghost":{}"#, o.ghost);
            }
            if o.layer != 0 {
                let _ = write!(out, r#","layer":{}"#, o.layer);
            }
            if let Some(name) = &o.name {
                let _ = write!(out, r#","name":{}"#, crate::json_str(name));
            }
            if !o.tags.is_empty() {
                let tags: Vec<String> = o.tags.iter().cloned().collect();
                let _ = write!(out, r#","tags":{}"#, crate::json_str_array(&tags));
            }
            if !o.platform && b.solid {
                out.push_str(r#","solid":true"#);
            }
            if !o.speech.is_empty() {
                let _ = write!(out, r#","speech":{}"#, crate::json_str(&o.speech));
            }
            if !o.platform && b.physical() {
                let _ = write!(
                    out,
                    r#","gravity":{},"vx":{},"vy":{},"grounded":{}"#,
                    b.gravity,
                    b.vx,
                    b.vy,
                    b.grounded(&terrain)
                );
            }
            out.push('}');
        }
        out.push_str("],");
        self.hud.write_json(&mut out);
        if !self.pen_strokes.is_empty() {
            out.push_str(r#""pen":["#);
            for (i, s) in self.pen_strokes.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                let _ = write!(
                    out,
                    "[{:.2},{:.2},{:.2},{:.2},{},{:.2}]",
                    s.x0,
                    s.y0,
                    s.x1,
                    s.y1,
                    crate::json_str(&s.color),
                    s.width
                );
            }
            out.push_str("],");
        }
        if let Some(prompt) = self.events.tasks.active_ask() {
            let _ = write!(out, r#""ask":{},"#, crate::json_str(prompt));
        }
        if self.stopped {
            out.push_str(r#""stopped":true,"#);
        }
        if !self.levels.current.is_empty() {
            let _ = write!(out, r#""scene":{},"#, crate::json_str(&self.levels.current));
        }
        if !sounds.is_empty() {
            let _ = write!(out, r#""sounds":{},"#, crate::json_str_array(&sounds));
        }
        let _ = write!(
            out,
            r#""text":{},"output":{},"error_output":{},"error":""}}"#,
            crate::json_str(&self.text),
            crate::json_str_array(output),
            crate::json_str_array(errors)
        );
        out
    }
}

fn number(value: &Value) -> Result<f64, String> {
    match value {
        Value::Float32(value) => Some(f64::from(*value)),
        _ => value.as_f64(),
    }
    .filter(|n| n.is_finite())
    .ok_or_else(|| "Ожидалось конечное число".into())
}

fn object_id(value: &Value) -> Result<u32, String> {
    match value {
        Value::Handle(id) => u32::try_from(*id).map_err(|_| objects::missing(0)),
        Value::Int(n) if (1..=i64::from(u32::MAX)).contains(n) => Ok(*n as u32),
        _ => Err("Нужен объект: его номер или ссылка (о.объект, о.бу, о.хос_оҥор).".into()),
    }
}

fn target(value: &Value) -> Result<Target, String> {
    match value {
        Value::Str(tag) => Ok(Target::Tag(objects::check_word(tag, "Метка")?.to_owned())),
        other => object_id(other).map(Target::Object),
    }
}

fn handle(id: u32) -> Value {
    Value::Handle(id.into())
}

fn text_arg<'a>(value: &'a Value, what: &str) -> Result<&'a str, String> {
    match value {
        Value::Str(s) => Ok(s.as_str()),
        _ => Err(format!("{what}: нужен текст")),
    }
}

// Raster bytes belong to the browser; the VM only forwards opaque project IDs.
fn picture(value: &Value) -> Result<Option<String>, String> {
    if let Value::Str(id) = value {
        if id.as_str() == "default" {
            return Ok(None);
        }
        if super::is_picture_id(id.as_str()) {
            return Ok(Some(id.as_str().to_owned()));
        }
    }
    Err("Выберите изображение проекта".into())
}

fn costume(value: &Value) -> Result<String, String> {
    if let Value::Str(id) = value {
        if descriptor::COSTUMES
            .iter()
            .any(|(builtin, ..)| *builtin == id.as_str())
        {
            return Ok(id.as_str().to_owned());
        }
    }
    Ok(picture(value)?.unwrap_or_else(|| "default".into()))
}

fn setup_only(scene: &Scene, what: &str) -> Result<(), String> {
    if scene.events.sealed {
        return Err(format!(
            "{what} задаётся при настройке игры, до первого события."
        ));
    }
    Ok(())
}

// ── Сцена ─────────────────────────────────────────────────────────────────

fn set_world(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    setup_only(scene, "Размер мира")?;
    let (w, h) = (number(&args[0])?, number(&args[1])?);
    world::check_world(w, h)?;
    let terrain = scene.objects.terrain(w, h, None);
    for object in scene.objects.iter() {
        object.body.check_inside(&terrain)?;
    }
    (scene.width, scene.height) = (w, h);
    scene.view = (scene.view.0.min(w), scene.view.1.min(h));
    Ok(Value::Nil)
}

fn set_view(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let (w, h) = (number(&args[0])?, number(&args[1])?);
    if !(MIN_VIEW..=MAX_VIEW.min(scene.width)).contains(&w)
        || !(MIN_VIEW..=MAX_VIEW.min(scene.height)).contains(&h)
        || w.fract() != 0.0
        || h.fract() != 0.0
    {
        return Err("камера: целые размеры 96…1024, не больше мира".into());
    }
    scene.view = (w, h);
    Ok(Value::Nil)
}

fn follow(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    if matches!(args[0], Value::Int(0)) {
        scene.follow = None;
        return Ok(Value::Nil);
    }
    let id = object_id(&args[0])?;
    scene.objects.require(id)?;
    scene.follow = Some(id);
    Ok(Value::Nil)
}

const BACKDROP_THEMES: &[&str] = &["алаас", "түүн", "куйаар", "хаар", "хаспах"];

fn is_hex_color(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 7 && b[0] == b'#' && b[1..].iter().all(u8::is_ascii_hexdigit)
}

fn background_arg(value: &Value) -> Result<Option<String>, String> {
    if let Value::Str(id) = value {
        let s = id.as_str();
        if s == "default" {
            return Ok(None);
        }
        if BACKDROP_THEMES.contains(&s) || super::is_picture_id(s) {
            return Ok(Some(s.to_owned()));
        }
        if is_hex_color(s) {
            return Ok(Some(s.to_ascii_lowercase()));
        }
    }
    Err("Выберите тему, цвет (#rrggbb) или изображение проекта".into())
}

fn set_background(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.background = background_arg(&args[0])?;
    Ok(Value::Nil)
}

fn set_background_color(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let s = text_arg(&args[0], "фон_өҥ")?;
    if !is_hex_color(s) {
        return Err("фон_өҥ: нужен цвет вида #16213e".into());
    }
    scene.background = Some(s.to_ascii_lowercase());
    Ok(Value::Nil)
}

fn set_tilemap(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let size = number(&args[0])?;
    if size.fract() != 0.0 || size < 0.0 {
        return Err("каарта: размер тайла должен быть 16, 24 или 32".into());
    }
    let data = text_arg(&args[1], "каарта")?;
    scene
        .tiles
        .set(size as u32, data, scene.width, scene.height)?;
    Ok(Value::Nil)
}

fn add_parallax(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let kind = text_arg(&args[0], "параллакс")?;
    if kind.is_empty() {
        scene.parallax.clear();
        return Ok(Value::Nil);
    }
    if scene.parallax.len() >= tiles::MAX_PARALLAX {
        return Err(format!("параллакс: не более {} слоёв", tiles::MAX_PARALLAX));
    }
    let speed = number(&args[1])?;
    let color = text_arg(&args[2], "параллакс")?;
    let y = number(&args[3])?;
    let opacity = number(&args[4])?;
    scene
        .parallax
        .push(tiles::check_parallax(kind, speed, color, y, opacity)?);
    Ok(Value::Nil)
}

fn say(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.text = text_arg(&args[0], "суруй")?.chars().take(120).collect();
    Ok(Value::Nil)
}

fn play_sound(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let canonical = match text_arg(&args[0], "тыас")? {
        "монета" | "coin" => "монета",
        "ыстан" | "прыжок" | "jump" => "ыстан",
        "кыайыы" | "победа" | "win" => "кыайыы",
        "охтуу" | "удар" | "hit" => "охтуу",
        "баттаа" | "клик" | "click" => "баттаа",
        id if crate::is_asset_id(id, "wav_") => id,
        _ => return Err("Выберите встроенный звук или WAV проекта.".into()),
    };
    if scene.sounds.len() < MAX_SOUNDS_PER_FRAME {
        scene.sounds.push(canonical.to_owned());
    }
    Ok(Value::Nil)
}

// ── Объекты ───────────────────────────────────────────────────────────────

fn declare(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let Value::Int(id) = args[0] else {
        return Err("Номер объекта: целое число".into());
    };
    let id = u32::try_from(id).map_err(|_| "Номер объекта: целое от 1 до 999".to_string())?;
    let (look, x, y) = (costume(&args[1])?, number(&args[2])?, number(&args[3])?);
    let terrain = scene.terrain();
    scene.objects.declare(&terrain, id, look, x, y)?;
    Ok(Value::Nil)
}

fn platform(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let rect = Rect {
        x: number(&args[0])?,
        y: number(&args[1])?,
        width: number(&args[2])?,
        height: number(&args[3])?,
    };
    let terrain = scene.terrain();
    // A new platform may not swallow a physical body that already stands there.
    let probe = Terrain {
        width: terrain.width,
        height: terrain.height,
        platforms: vec![rect],
    };
    let blocked = scene
        .objects
        .iter()
        .any(|o| !o.platform && o.body.physical() && o.body.check_fit(&probe).is_err());
    if blocked {
        return Err("Платформа накрыла бы объект с физикой. Сдвиньте её.".into());
    }
    Ok(handle(scene.objects.platform(&terrain, rect)?))
}

fn set_name(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    let raw = text_arg(&args[1], "Имя")?;
    let name = raw.trim();
    if name.is_empty()
        || name.chars().count() > 24
        || !raw
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_'))
    {
        return Err("Имя: от 1 до 24 знаков — буквы, цифры, пробел, - или _.".into());
    }
    let key = name.to_lowercase();
    if scene
        .objects
        .iter()
        .any(|o| o.id != id && o.name.as_ref().is_some_and(|n| n.to_lowercase() == key))
    {
        return Err("Это имя уже занято. Выберите другое.".into());
    }
    scene.objects.require_mut(id)?.name = Some(name.to_owned());
    Ok(Value::Nil)
}

fn add_tag(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    let tag = text_arg(&args[1], "Метка")?.to_owned();
    scene.objects.require_mut(id)?.add_tag(&tag)?;
    Ok(Value::Nil)
}

fn add_costume(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    let look = costume(&args[1])?;
    scene.objects.require_mut(id)?.add_costume(look)?;
    Ok(Value::Nil)
}

fn physics(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    let g = number(&args[1])?;
    scene.with_body(id, |body, terrain| body.set_gravity(terrain, g))?;
    Ok(Value::Nil)
}

fn solid(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    scene.with_body(id, |body, terrain| body.set_solid(terrain, true))?;
    Ok(Value::Nil)
}

fn template(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    scene.objects.require(id)?;
    for part in scene.objects.subtree(id) {
        scene.objects.require_mut(part)?.template = true;
    }
    Ok(Value::Nil)
}

fn hitbox(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    let (w, h) = (number(&args[1])?, number(&args[2])?);
    scene.with_body(id, |body, terrain| body.resize(terrain, w, h))?;
    Ok(Value::Nil)
}

fn object(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    scene.objects.require(id)?;
    Ok(handle(id))
}

fn clone(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let source = object_id(&args[0])?;
    let created = scene.objects.clone_of(source)?;
    // Before the start, `events::begin` attaches handlers and queues copies.
    if scene.events.sealed {
        scene.events.spawned.extend(created.iter().copied());
    }
    Ok(handle(created[0]))
}

fn delete(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    let removed = scene
        .objects
        .remove(id)
        .ok_or_else(|| objects::missing(id))?;
    for gone in removed {
        scene.events.tasks.cancel(gone);
        scene.events.spawned.retain(|&s| s != gone);
        if scene.events.active == Some(gone) {
            scene.events.stop = true;
        }
    }
    Ok(Value::Nil)
}

fn set_parent(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    let parent = match args[1] {
        Value::Int(0) | Value::Nil => None,
        ref other => Some(object_id(other)?),
    };
    scene.objects.set_parent(id, parent)?;
    Ok(Value::Nil)
}

fn find_child(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    scene.objects.require(id)?;
    let name = text_arg(&args[1], "Имя")?;
    Ok(scene.objects.find(id, name).map_or(Value::Nil, handle))
}

fn turn(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let degrees = number(&args[0])?;
    let id = scene.me()?;
    let o = scene.objects.require_mut(id)?;
    o.angle = (o.angle + degrees).rem_euclid(360.0);
    scene.objects.sync(id);
    Ok(Value::Nil)
}

fn resize(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let percent = number(&args[0])?;
    if !(1.0..=1000.0).contains(&percent) {
        return Err("Размер: от 1 до 1000 процентов.".into());
    }
    let id = scene.me()?;
    scene.objects.require_mut(id)?.scale = percent / 100.0;
    scene.objects.sync(id);
    Ok(Value::Nil)
}

fn sprite_say(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let text = hud::display_text(&args[0]);
    scene.me_mut()?.speech = text;
    Ok(Value::Nil)
}

// ── Текущий объект ────────────────────────────────────────────────────────

fn move_me(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let (dx, dy) = (number(&args[0])?, number(&args[1])?);
    let id = scene.me()?;
    scene.with_body(id, |body, terrain| {
        body.step(terrain, dx, dy);
        Ok(())
    })?;
    Ok(Value::Nil)
}

fn goto(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let (x, y) = (number(&args[0])?, number(&args[1])?);
    let id = scene.me()?;
    if let Some(o) = scene.objects.get_mut(id) {
        o.glide = None;
    }
    scene.with_body(id, |body, terrain| body.teleport(terrain, x, y))?;
    Ok(Value::Nil)
}

fn step_forward(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let steps = number(&args[0])?;
    let id = scene.me()?;
    let angle = scene.objects.require(id)?.angle.to_radians();
    let (dy, dx) = angle.sin_cos();
    scene.with_body(id, |body, terrain| {
        body.step(terrain, dx * steps, dy * steps);
        Ok(())
    })?;
    Ok(Value::Nil)
}

fn glide(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let (x, y, sec) = (number(&args[0])?, number(&args[1])?, number(&args[2])?);
    if !(0.0..=60.0).contains(&sec) {
        return Err("Плавное движение: время от 0 до 60 секунд.".into());
    }
    let id = scene.me()?;
    let (w, h) = (scene.width, scene.height);
    if sec < 0.001 {
        let clamped_x;
        let clamped_y;
        {
            let o = scene.objects.require_mut(id)?;
            o.glide = None;
            clamped_x = x.clamp(o.body.hw, (w - o.body.hw).max(o.body.hw));
            clamped_y = y.clamp(o.body.hh, (h - o.body.hh).max(o.body.hh));
        }
        scene.with_body(id, |body, terrain| {
            body.teleport(terrain, clamped_x, clamped_y)
        })?;
        return Ok(Value::Nil);
    }
    let o = scene.objects.require_mut(id)?;
    let tx = x.clamp(o.body.hw, (w - o.body.hw).max(o.body.hw));
    let ty = y.clamp(o.body.hh, (h - o.body.hh).max(o.body.hh));
    o.glide = Some(objects::Glide {
        start_x: o.body.x,
        start_y: o.body.y,
        target_x: tx,
        target_y: ty,
        elapsed: 0.0,
        duration: sec,
    });
    if scene.events.active.is_some() {
        scene.events.tasks.wait_us = Some((sec * 1_000_000.0).round() as u32);
    }
    Ok(Value::Nil)
}

fn resolve_target_point(
    scene: &Scene,
    me_id: u32,
    target: &Target,
) -> Result<Option<(f64, f64)>, String> {
    let me = scene.objects.require(me_id)?;
    match target {
        Target::Object(other) => {
            let o = scene.objects.require(*other)?;
            Ok(Some((o.body.x, o.body.y)))
        }
        Target::Tag(tag) => {
            let (x, y) = (me.body.x, me.body.y);
            let best = scene
                .objects
                .iter()
                .filter(|o| o.id != me_id && o.present() && o.tags.contains(tag))
                .min_by(|a, b| {
                    let d = |o: &Object| (o.body.x - x).powi(2) + (o.body.y - y).powi(2);
                    d(a).total_cmp(&d(b)).then(a.id.cmp(&b.id))
                });
            Ok(best.map(|o| (o.body.x, o.body.y)))
        }
    }
}

fn point_to_coords(scene: &mut Scene, id: u32, tx: f64, ty: f64) -> Result<(), String> {
    let o = scene.objects.require_mut(id)?;
    let (dx, dy) = (tx - o.body.x, ty - o.body.y);
    if dx.hypot(dy) > 1e-6 {
        o.angle = dy.atan2(dx).to_degrees().rem_euclid(360.0);
        scene.objects.sync(id);
    }
    Ok(())
}

fn point_to(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = scene.me()?;
    let target = target(&args[0])?;
    if let Some((tx, ty)) = resolve_target_point(scene, id, &target)? {
        point_to_coords(scene, id, tx, ty)?;
    }
    Ok(Value::Nil)
}

fn point_pointer(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let id = scene.me()?;
    let (px, py, _) = scene.pointer;
    point_to_coords(scene, id, px, py)?;
    Ok(Value::Nil)
}

fn bounce_edge(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let id = scene.me()?;
    let (w, h) = (scene.width, scene.height);
    let o = scene.objects.require_mut(id)?;
    let hit_x = o.body.x <= o.body.hw + 0.5 || o.body.x >= w - o.body.hw - 0.5;
    let hit_y = o.body.y <= o.body.hh + 0.5 || o.body.y >= h - o.body.hh - 0.5;
    if !hit_x && !hit_y {
        return Ok(Value::Nil);
    }
    let rad = o.angle.to_radians();
    let (mut dy, mut dx) = rad.sin_cos();
    if hit_x {
        dx = -dx;
        o.body.vx = -o.body.vx;
        o.body.x = o
            .body
            .x
            .clamp(o.body.hw + 1.0, (w - o.body.hw - 1.0).max(o.body.hw));
    }
    if hit_y {
        dy = -dy;
        o.body.vy = -o.body.vy;
        o.body.y = o
            .body
            .y
            .clamp(o.body.hh + 1.0, (h - o.body.hh - 1.0).max(o.body.hh));
    }
    o.angle = dy.atan2(dx).to_degrees().rem_euclid(360.0);
    scene.objects.relocalize(id);
    Ok(Value::Nil)
}

fn ghost(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let pct = number(&args[0])?;
    if !(0.0..=100.0).contains(&pct) {
        return Err("Прозрачность: от 0 до 100 процентов.".into());
    }
    scene.me_mut()?.ghost = pct;
    Ok(Value::Nil)
}

fn bring_front(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let layer = scene.next_layer_top;
    scene.next_layer_top = scene.next_layer_top.saturating_add(1);
    scene.me_mut()?.layer = layer;
    Ok(Value::Nil)
}

fn send_back(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let layer = scene.next_layer_bottom;
    scene.next_layer_bottom = scene.next_layer_bottom.saturating_sub(1);
    scene.me_mut()?.layer = layer;
    Ok(Value::Nil)
}

fn stop_all(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    scene.stopped = true;
    scene.events.stop = true;
    scene.events.tasks.clear();
    Ok(Value::Nil)
}

fn pen_down(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    scene.me_mut()?.pen_down = true;
    Ok(Value::Nil)
}

fn pen_up(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    scene.me_mut()?.pen_down = false;
    Ok(Value::Nil)
}

fn pen_color(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let s = text_arg(&args[0], "бөрүө_өҥ")?;
    if !is_hex_color(s) {
        return Err("Цвет пера: нужен цвет вида #2459b5".into());
    }
    scene.me_mut()?.pen_color = s.to_ascii_lowercase();
    Ok(Value::Nil)
}

fn pen_size(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let size = number(&args[0])?;
    if !(1.0..=40.0).contains(&size) {
        return Err("Толщина пера: от 1 до 40 пикселей.".into());
    }
    scene.me_mut()?.pen_size = size;
    Ok(Value::Nil)
}

fn pen_clear(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    scene.pen_strokes.clear();
    Ok(Value::Nil)
}

fn face(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let left = match text_arg(&args[0], "Направление")? {
        "хаҥас" | "влево" | "Left" => true,
        "уҥа" | "вправо" | "Right" => false,
        _ => return Err("Направление: «хаҥас» (влево) или «уҥа» (вправо).".into()),
    };
    scene.me_mut()?.flip = left;
    Ok(Value::Nil)
}

fn jump(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let speed = number(&args[0])?;
    let id = scene.me()?;
    scene.with_body(id, |body, terrain| body.jump(terrain, speed))?;
    Ok(Value::Nil)
}

fn wear(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let look = costume(&args[0])?;
    let object = scene.me_mut()?;
    if !object.costumes.contains(&look) {
        return Err("Сначала добавьте этот костюм объекту (ойуу_эп).".into());
    }
    object.animation = None;
    object.costume = look;
    Ok(Value::Nil)
}

fn next_costume(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let object = scene.me_mut()?;
    let index = object
        .costumes
        .iter()
        .position(|c| *c == object.costume)
        .unwrap_or(0);
    object.animation = None;
    object.costume = object.costumes[(index + 1) % object.costumes.len()].clone();
    Ok(Value::Nil)
}

// ── Датчики ───────────────────────────────────────────────────────────────

fn this(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(handle(scene.me()?))
}

fn other(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let id = scene
        .events
        .other
        .ok_or("о.атына() работает только в событии касания.")?;
    Ok(if scene.objects.get(id).is_some() {
        handle(id)
    } else {
        Value::Nil
    })
}

fn exists(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    Ok(Value::Bool(
        object_id(&args[0]).is_ok_and(|id| scene.objects.get(id).is_some()),
    ))
}

fn tag_arg(value: &Value) -> Result<String, String> {
    Ok(objects::check_word(text_arg(value, "Метка")?, "Метка")?.to_owned())
}

fn count(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let tag = tag_arg(&args[0])?;
    Ok(Value::Int(
        scene
            .objects
            .iter()
            .filter(|o| o.tags.contains(&tag))
            .count() as i64,
    ))
}

fn nearest(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let tag = tag_arg(&args[0])?;
    let me = scene.objects.require(scene.me()?)?;
    let (x, y) = (me.body.x, me.body.y);
    let best = scene
        .objects
        .iter()
        .filter(|o| o.id != me.id && o.present() && o.tags.contains(&tag))
        .min_by(|a, b| {
            let d = |o: &Object| (o.body.x - x).powi(2) + (o.body.y - y).powi(2);
            d(a).total_cmp(&d(b)).then(a.id.cmp(&b.id))
        });
    Ok(best.map_or(Value::Nil, |o| handle(o.id)))
}

pub(crate) fn key_name(value: &Value) -> Result<&'static str, String> {
    let name = text_arg(value, "клавиша")?;
    KEYS.iter()
        .copied()
        .find(|key| *key == name)
        .ok_or_else(|| {
            "Клавиши: Left, Right, Up, Down, Space, W, A, S, D, E, Q, R, F, Z, X, C, Enter, Shift, 0–9".into()
        })
}

fn key_pressed(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let name = key_name(&args[0])?;
    let index = KEYS.iter().position(|key| *key == name).expect("validated");
    Ok(Value::Bool(scene.keys & (1u32 << index) != 0))
}

fn timer(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Float((scene.timer * 1000.0).round() / 1000.0))
}

fn timer_reset(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    scene.timer = 0.0;
    Ok(Value::Nil)
}

fn answer(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Str(Arc::new(scene.answer.clone())))
}

fn distance_to(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = scene.me()?;
    let target = target(&args[0])?;
    let Some((tx, ty)) = resolve_target_point(scene, id, &target)? else {
        return Ok(Value::Float(-1.0));
    };
    let me = scene.objects.require(id)?;
    Ok(Value::Float((tx - me.body.x).hypot(ty - me.body.y)))
}

fn pointer_distance(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let me = scene.objects.require(scene.me()?)?;
    let (px, py, _) = scene.pointer;
    Ok(Value::Float((px - me.body.x).hypot(py - me.body.y)))
}

fn my_body(scene: &Scene) -> Result<&world::Body, String> {
    Ok(&scene.objects.require(scene.me()?)?.body)
}

fn pos_x(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Float(my_body(scene)?.x))
}

fn pos_y(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Float(my_body(scene)?.y))
}

fn velocity_y(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Float(my_body(scene)?.vy))
}

fn grounded(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let terrain = scene.terrain_for(scene.me()?);
    Ok(Value::Bool(my_body(scene)?.grounded(&terrain)))
}

/// Present objects only: hidden or blinking ones never touch anything.
fn touches(scene: &Scene, id: u32, target: &Target) -> Result<bool, String> {
    let me = scene.objects.require(id)?;
    if let Target::Object(other) = target {
        scene.objects.require(*other)?;
    }
    Ok(me.present()
        && scene
            .objects
            .iter()
            .any(|o| o.id != id && o.present() && o.matches(target) && me.body.touches(&o.body)))
}

fn touching(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let target = target(&args[0])?;
    Ok(Value::Bool(touches(scene, scene.me()?, &target)?))
}

fn pair(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = object_id(&args[0])?;
    let target = target(&args[1])?;
    Ok(Value::Bool(touches(scene, id, &target)?))
}

fn pointer_x(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Float(scene.pointer.0))
}

fn pointer_y(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Float(scene.pointer.1))
}

fn pointer_down(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Bool(scene.pointer.2))
}

// ── Свойства через ссылку: лиса.x, лиса.vx = 120, лиса.очко += 1 ─────────

fn read_field(scene: &mut Scene, id: u32, name: &str) -> Result<Value, String> {
    let object = scene.objects.require(id)?;
    let b = &object.body;
    Ok(match name {
        "x" => Value::Float(b.x),
        "y" => Value::Float(b.y),
        "vx" => Value::Float(b.vx),
        "vy" => Value::Float(b.vy),
        "номер" | "id" => Value::Int(id.into()),
        "ойуу" | "костюм" => Value::Str(Arc::new(object.look().to_owned())),
        "көстөр" | "видим" => Value::Bool(object.visible),
        "аат" | "имя" => object
            .name
            .clone()
            .map_or(Value::Nil, |n| Value::Str(Arc::new(n))),
        "ийэтэ" | "родитель" => object.parent.map_or(Value::Nil, handle),
        "оҕолоро" | "дети" => Value::Array(Arc::new(Mutex::new(
            object.children.iter().map(|c| handle(*c)).collect(),
        ))),
        "эргиир" | "угол" => Value::Float(object.angle),
        "кээмэй" | "масштаб" => Value::Float(object.scale * 100.0),
        "дьэҥкир" | "прозрачность" => Value::Float(object.ghost),
        _ => object.props.get(name).cloned().ok_or_else(|| {
            format!("У объекта №{id} нет свойства «{name}». Сначала присвойте его.")
        })?,
    })
}

fn write_field(scene: &mut Scene, id: u32, name: &str, value: Value) -> Result<(), String> {
    match name {
        "x" | "y" => {
            let n = number(&value)?;
            scene.with_body(id, |body, terrain| {
                let (x, y) = if name == "x" {
                    (n, body.y)
                } else {
                    (body.x, n)
                };
                body.teleport(terrain, x, y)
            })
        }
        "vx" | "vy" => {
            let n = number(&value)?;
            if n.abs() > 10_000.0 {
                return Err("Скорость: не больше 10000 пикселей/с.".into());
            }
            let body = &mut scene.objects.require_mut(id)?.body;
            if name == "vx" {
                body.vx = n;
            } else {
                body.vy = n;
            }
            Ok(())
        }
        "ойуу" | "костюм" => {
            let look = costume(&value)?;
            let object = scene.objects.require_mut(id)?;
            object.add_costume(look.clone())?;
            object.animation = None;
            object.costume = look;
            Ok(())
        }
        "көстөр" | "видим" => {
            let Value::Bool(on) = value else {
                return Err("көстөр: нужно сөп или сыыһа".into());
            };
            let object = scene.objects.require_mut(id)?;
            object.visible = on;
            object.blink_us = 0;
            Ok(())
        }
        "эргиир" | "угол" => {
            let n = number(&value)?;
            scene.objects.require_mut(id)?.angle = n.rem_euclid(360.0);
            scene.objects.sync(id);
            Ok(())
        }
        "кээмэй" | "масштаб" => {
            let n = number(&value)?;
            if !(1.0..=1000.0).contains(&n) {
                return Err("Размер: от 1 до 1000 процентов.".into());
            }
            scene.objects.require_mut(id)?.scale = n / 100.0;
            scene.objects.sync(id);
            Ok(())
        }
        "дьэҥкир" | "прозрачность" => {
            let n = number(&value)?;
            if !(0.0..=100.0).contains(&n) {
                return Err("Прозрачность: от 0 до 100 процентов.".into());
            }
            scene.objects.require_mut(id)?.ghost = n;
            Ok(())
        }
        "ийэтэ" | "родитель" => {
            let parent = match value {
                Value::Nil => None,
                other => Some(object_id(&other)?),
            };
            scene.objects.set_parent(id, parent)
        }
        "номер" | "id" | "аат" | "имя" | "оҕолоро" | "дети" => {
            Err(format!("Свойство «{name}» только для чтения."))
        }
        _ => scene.objects.require_mut(id)?.set_prop(name, value),
    }
}

fn field_args(args: &[Value]) -> Result<(u32, &str), String> {
    let id = object_id(&args[0])?;
    let name = text_arg(&args[1], "Свойство")?;
    Ok((id, name))
}

pub(crate) fn install(vm: &mut Vm, scene: &Arc<Mutex<Scene>>) {
    let callbacks: Vec<_> = descriptor::COMMANDS
        .iter()
        .map(|cmd| {
            let scene = scene.clone();
            let name = cmd.name;
            vm.add_host_fn(&format!("{}.{name}", descriptor::NAME), move |vm, args| {
                let arity = cmd.args.len();
                if args.len() != arity {
                    return Err(format!(
                        "{name}: ожидалось аргументов: {arity}, получено: {}",
                        args.len()
                    ));
                }
                for (param, actual) in cmd.args.iter().zip(args) {
                    if !param.kind.accepts(actual) {
                        if param.kind == descriptor::Kind::FrameCallback {
                            return Err(format!(
                                "{name}: у обработчика кадра нужен один параметр dt"
                            ));
                        }
                        return Err(format!(
                            "{name}: для {} ожидается тип {}",
                            param.slot,
                            param.kind.name()
                        ));
                    }
                }
                let mut scene = scene.lock().map_err(|_| LOCK)?;
                let result = (cmd.handler)(&mut scene, args)?;
                let owner = scene.events.active;
                if let Some(trace) = scene.trace.as_mut() {
                    trace.record(vm, cmd, owner);
                }
                if let Some(delay) = scene.events.tasks.wait_us.take() {
                    vm.suspend_callback(delay)?;
                } else if scene.events.stop {
                    // End the script that deleted its own object. Inside a
                    // nested helper call a pause is impossible; the object is
                    // gone anyway and later commands report that.
                    let _ = vm.suspend_callback(0);
                }
                debug_assert!(cmd.result.accepts(&result) || cmd.result == descriptor::Kind::Void);
                Ok(result)
            })
        })
        .collect();
    for name in descriptor::NAMES {
        let exports = descriptor::COMMANDS
            .iter()
            .zip(&callbacks)
            .flat_map(|(cmd, callback)| {
                descriptor::input_names(cmd, name == descriptor::LEGACY)
                    .map(move |key| (key.to_owned(), callback.clone()))
            })
            .collect();
        vm.register_module(
            name,
            Value::Module(Arc::new(ModuleObj {
                name: name.into(),
                exports: Mutex::new(exports),
            })),
        );
    }
    let (read, write) = (scene.clone(), scene.clone());
    vm.set_handle_access(
        move |_, args| {
            let (id, name) = field_args(args)?;
            let mut scene = read.lock().map_err(|_| LOCK)?;
            read_field(&mut scene, id, name)
        },
        move |_, args| {
            let (id, name) = field_args(args)?;
            let mut scene = write.lock().map_err(|_| LOCK)?;
            write_field(&mut scene, id, name, args[2].clone())?;
            Ok(Value::Nil)
        },
    );
}

/// Order of one step: input and clocks, ready continuations, click, frame
/// scripts (stage first, then by number), copies and messages, physics,
/// contact snapshot, contact handlers, copies and messages again.
/// Never hold the scene lock while the VM runs: host functions take it.
pub(crate) fn tick(
    vm: &mut Vm,
    scene: &Arc<Mutex<Scene>>,
    keys: u32,
    dt: f64,
    click: Option<u32>,
    hud_click: Option<&str>,
    answer_in: Option<&str>,
) -> Result<(), String> {
    let (hud_handler, pressed_keys, has_answer, stopped) = {
        let mut guard = scene.lock().map_err(|_| LOCK)?;
        if guard.stopped {
            return Ok(());
        }
        let pressed = keys & !guard.prev_keys;
        guard.prev_keys = keys;
        guard.keys = keys;
        guard.timer += dt;
        let has_answer = if let Some(ans) = answer_in {
            guard.answer = ans.chars().take(200).collect();
            true
        } else {
            false
        };
        let handler = hud_click.and_then(|id| guard.hud.button_handler(id));
        (handler, pressed, has_answer, guard.stopped)
    };
    if stopped {
        return Ok(());
    }
    if has_answer {
        tasks::resume_ask(vm, scene)?;
        if levels::flush(vm, scene)? || scene.lock().map_err(|_| LOCK)?.stopped {
            return Ok(());
        }
    }
    if let Some(handler) = hud_handler {
        events::invoke(vm, scene, 0, None, handler)?;
        if levels::flush(vm, scene)? || scene.lock().map_err(|_| LOCK)?.stopped {
            return Ok(());
        }
    }
    events::advance(vm, scene, dt, click, pressed_keys)?;
    if levels::flush(vm, scene)? || scene.lock().map_err(|_| LOCK)?.stopped {
        return Ok(());
    }
    let mut budget = events::Budget::default();
    events::drain(vm, scene, &mut budget)?;
    if levels::flush(vm, scene)? || scene.lock().map_err(|_| LOCK)?.stopped {
        return Ok(());
    }
    let entered = {
        let mut scene = scene.lock().map_err(|_| LOCK)?;
        scene.advance_bodies(dt);
        events::sample(&mut scene)
    };
    if !entered.is_empty() {
        events::react(vm, scene, entered)?;
        if levels::flush(vm, scene)? || scene.lock().map_err(|_| LOCK)?.stopped {
            return Ok(());
        }
        events::drain(vm, scene, &mut budget)?;
        levels::flush(vm, scene)?;
    }
    Ok(())
}

/// Compile, run the setup and seal the events. Shared by Studio and the CLI.
pub(crate) fn start(
    vm: &mut Vm,
    scene: &Arc<Mutex<Scene>>,
    program: taas_bytecode::value::FunctionObj,
) -> Result<(), String> {
    vm.run(program)?;
    {
        let mut guard = scene.lock().map_err(|_| LOCK)?;
        if guard.levels.pending.is_some() {
            let shared = std::mem::take(&mut guard.events.registrations);
            guard.levels.shared = shared;
        }
    }
    if !levels::flush(vm, scene)? {
        events::begin(vm, scene)?;
        levels::flush(vm, scene)?;
    }
    Ok(())
}

#[cfg(not(target_arch = "wasm32"))]
pub fn run(args: &[String]) -> Result<(), String> {
    let [path] = args else {
        return Err("Использование: taas game файл.taas".into());
    };
    let source =
        std::fs::read_to_string(path).map_err(|e| format!("Не удалось прочитать {path}: {e}"))?;
    let program = taas_bytecode::compile_source_named(&source, path)?;
    let scene = Arc::new(Mutex::new(Scene::new()));
    let mut vm = Vm::new(true);
    if let Some(base) = Path::new(path).parent() {
        vm.set_base_dir(base.to_path_buf());
    }
    vm.set_step_limit(Some(30_000));
    install(&mut vm, &scene);
    let sound = crate::library::install(&mut vm)?;
    start(&mut vm, &scene, program).map_err(|error| diagnostic(&vm, error))?;
    let has_loop = scene.lock().map_err(|_| LOCK)?.has_loop();
    if !has_loop {
        return Err("В игре нет ни одного события кадра, клика, касания или физики.".into());
    }
    let mut stdout = io::stdout().lock();
    let mut frame = |vm: &mut Vm| -> Result<(), String> {
        let (output, errors) = (vm.take_output(), vm.take_error_output());
        let text = scene
            .lock()
            .map_err(|_| LOCK)?
            .render(vm, true, &output, &errors);
        let text = sound.attach(text);
        writeln!(stdout, "{text}")
            .and_then(|_| stdout.flush())
            .map_err(|e| e.to_string())
    };
    frame(&mut vm)?;
    for line in io::stdin().lock().lines() {
        let keys = line
            .map_err(|e| e.to_string())?
            .trim()
            .parse::<u32>()
            .ok()
            .filter(|n| *n <= MAX_KEY_MASK)
            .ok_or("Ожидалась маска клавиш")?;
        tick(&mut vm, &scene, keys, 0.08, None, None, None)
            .map_err(|error| diagnostic(&vm, error))?;
        frame(&mut vm)?;
    }
    Ok(())
}

#[cfg(not(target_arch = "wasm32"))]
fn diagnostic(vm: &Vm, error: String) -> String {
    vm.last_diagnostic().map_or(error, |d| d.render())
}
