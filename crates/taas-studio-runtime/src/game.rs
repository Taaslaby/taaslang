mod actors;
mod costumes;
pub mod descriptor;
pub(crate) mod handlers;
mod setup;
mod signals;
mod tasks;
pub mod touch_lint;
pub use descriptor::exports;
mod world;

#[cfg(not(target_arch = "wasm32"))]
use std::fmt::Write as _;
#[cfg(not(target_arch = "wasm32"))]
use std::io::{self, BufRead, Write};
#[cfg(not(target_arch = "wasm32"))]
use std::path::Path;
use std::sync::{Arc, Mutex};

use taas_bytecode::value::{ModuleObj, Value};
use taas_vm::Vm;

use world::{Body, World};
#[cfg(test)]
#[path = "game/body_tests.rs"]
mod body_tests;

const KEYS: [&str; 4] = ["Left", "Right", "Up", "Down"];
const MAX_SOUNDS_PER_FRAME: usize = 8;
const SPRITE_HIT_HALF_SIZE: f64 = 16.0;
type Handler = fn(&mut Scene, &[Value]) -> Result<Value, String>;

// Visual objects have stable project-local numbers, not VM handles.
// Placement alone is not a request for physics or coin collection.
pub(crate) struct Sprite {
    pub(crate) id: u8,
    pub(crate) asset: String,
    pub(crate) body: Body,
}

pub(crate) struct Scene {
    pub(crate) world: World,
    // Explicit levels own their pickup list even if that list is empty.
    explicit_level: bool,
    neutral: bool,
    unowned_setup_move: bool,
    keys: u8,
    pub(crate) text: String,
    pub(crate) background: Option<String>,
    pub(crate) costume: Option<String>,
    actors: actors::Actors,
    wardrobes: costumes::Wardrobes,
    pub(crate) sprites: Vec<Sprite>,
    pub(crate) events: handlers::Handlers,
    pub(crate) sounds: Vec<String>,
}

impl Scene {
    pub(crate) fn new() -> Self {
        Self {
            world: World::empty(50.0, 150.0).unwrap(),
            explicit_level: false,
            neutral: false,
            unowned_setup_move: false,
            keys: 0,
            text: String::new(),
            background: None,
            costume: None,
            actors: actors::Actors::default(),
            wardrobes: costumes::Wardrobes::default(),
            sprites: Vec::new(),
            events: handlers::Handlers::default(),
            sounds: Vec::new(),
        }
    }

    // Keep the legacy player shorthand only for old programs and levels
    // whose scene/world constructor explicitly places that player.
    fn scoped(&self) -> bool {
        self.neutral || (!self.explicit_level && self.events.has_frames())
    }

    fn actor(&self) -> Result<u8, String> {
        match self.events.active {
            Some(id) => Ok(id),
            None if !self.scoped() => Ok(0),
            None => Err("У команды нет владельца. Перенесите её в событие нужного спрайта, например «Каждый кадр».".into()),
        }
    }

    fn body(&self, id: u8) -> Option<&Body> {
        if id == 0 {
            Some(&self.world.hero)
        } else {
            self.sprites.iter().find(|s| s.id == id).map(|s| &s.body)
        }
    }

    fn position(&self) -> Result<(f64, f64), String> {
        let body = self.body(self.actor()?).ok_or("Спрайт не найден")?;
        Ok((body.x, body.y))
    }

    // Only the compatibility-level global commands target the player.
    // Inside a numbered stack, motion sensors always query its own body.
    fn own_body(&self) -> Result<(u8, &Body), String> {
        let id = self.events.active.unwrap_or(0);
        if id == 0 {
            self.require_player()?;
        }
        Ok((id, self.body(id).ok_or("Спрайт не найден")?))
    }

    fn advance_bodies(&mut self, dt: f64) {
        self.world.advance(dt);
        for sprite in &mut self.sprites {
            sprite.body.advance(&self.world.terrain, dt, &mut []);
        }
    }

    fn require_player(&self) -> Result<(), String> {
        if (self.neutral || self.events.has_frames())
            && (self.events.active.is_some_and(|id| id != 0) || !self.events.hero)
        {
            return Err("Эта команда доступна только для явно добавленного героя №0.".into());
        }
        Ok(())
    }

    pub(crate) fn append_actor_metadata(&self, out: &mut String) {
        self.events.append_frame(out);
        self.actors.append_frame(out);
    }

    #[cfg(not(target_arch = "wasm32"))]
    fn write_frame(&self, out: &mut impl Write) -> io::Result<()> {
        // Encode text so one script-controlled label always occupies one protocol line.
        let mut label = String::new();
        for byte in self.text.bytes() {
            let _ = write!(label, "{byte:02x}");
        }
        let world = &self.world;
        writeln!(
            out,
            "{} {} {} {}",
            world.hero.x,
            world.hero.y,
            world.mask(),
            label
        )?;
        out.flush()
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

fn key_pressed(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let Value::Str(name) = &args[0] else {
        return Err("баттаммыт принимает имя клавиши".into());
    };
    let index = KEYS
        .iter()
        .position(|key| *key == name.as_str())
        .ok_or("Доступные клавиши: Left, Right, Up, Down")?;
    Ok(Value::Bool(scene.keys & (1 << index) != 0))
}

fn move_actor(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let (dx, dy) = (number(&args[0])?, number(&args[1])?);
    match scene.actor()? {
        0 => {
            // Callback declarations can follow setup commands in text/Blockly.
            // Recheck the final mode before exposing the first frame.
            if !scene.events.sealed && scene.events.active.is_none() {
                scene.unowned_setup_move = true;
            }
            scene.events.hero = true;
            scene.world.move_by(dx, dy);
        }
        id => {
            let item = scene
                .sprites
                .iter_mut()
                .find(|s| s.id == id)
                .ok_or("Спрайт не найден")?;
            item.body.move_sprite(&scene.world.terrain, dx, dy);
        }
    }
    Ok(Value::Nil)
}

fn score(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Int(scene.world.score() as i64))
}

fn say(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let Value::Str(text) = &args[0] else {
        return Err("суруй принимает строку".into());
    };
    scene.text = text.chars().take(120).collect();
    Ok(Value::Nil)
}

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

// Named appearances belong to actors only. Backgrounds and story locations
// must not start accepting arbitrary names (or treat a name as a path).
fn actor_picture(value: &Value) -> Result<Option<String>, String> {
    if let Value::Str(id) = value {
        if matches!(id.as_str(), "fox" | "snowfox") {
            return Ok(Some(id.as_str().to_owned()));
        }
    }
    picture(value)
}

fn set_background(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.background = picture(&args[0])?;
    Ok(Value::Nil)
}

fn set_costume(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.costume = actor_picture(&args[0])?;
    scene.events.hero = true;
    Ok(Value::Nil)
}

fn place_hero(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.world.place(number(&args[0])?, number(&args[1])?)?;
    scene.events.hero = true;
    Ok(Value::Nil)
}

fn place_sprite(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = match args[0] {
        Value::Int(id @ 1..=16) => id as u8,
        _ => return Err("Спрайт: нужен целый номер от 1 до 16".into()),
    };
    let asset = actor_picture(&args[1])?.unwrap_or_else(|| "default".into());
    let (x, y) = (number(&args[2])?, number(&args[3])?);
    scene.world.check_position(x, y)?;
    let mut body = Body::new(x, y, SPRITE_HIT_HALF_SIZE);
    if let Some(item) = scene.sprites.iter_mut().find(|sprite| sprite.id == id) {
        // Placement resets velocity but retains the actor's explicit gravity.
        if item.body.gravity > 0.0 {
            body.check_fit(&scene.world.terrain)?;
            body.set_gravity(item.body.gravity)?;
        }
        *item = Sprite { id, asset, body };
    } else {
        scene.sprites.push(Sprite { id, asset, body });
    }
    Ok(Value::Nil)
}

fn blank_scene(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    if scene.events.sealed
        || scene.neutral
        || scene.explicit_level
        || scene.events.hero
        || !scene.sprites.is_empty()
        || !scene.world.coins.is_empty()
    {
        return Err("Поставьте «Пустую сцену» один раз в начале настройки, до объектов.".into());
    }
    // A declaration, not a second start event. Never clear user objects.
    scene.neutral = true;
    Ok(Value::Nil)
}

fn new_scene(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.world = World::empty(number(&args[0])?, number(&args[1])?)?;
    scene.events.hero = true;
    scene.explicit_level = true;
    scene.text.clear();
    scene.sprites.clear();
    scene.sounds.clear();
    scene.wardrobes = costumes::Wardrobes::default();
    scene.actors.reset_labels();
    Ok(Value::Nil)
}

fn new_world(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.world = World::level(
        number(&args[0])?,
        number(&args[1])?,
        number(&args[2])?,
        number(&args[3])?,
    )?;
    scene.events.hero = true;
    scene.explicit_level = true;
    scene.text.clear();
    scene.sprites.clear();
    scene.sounds.clear();
    scene.wardrobes = costumes::Wardrobes::default();
    scene.actors.reset_labels();
    Ok(Value::Nil)
}

fn set_camera(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.world.set_view(number(&args[0])?, number(&args[1])?)?;
    Ok(Value::Nil)
}

fn add_coin(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.world.add_coin(number(&args[0])?, number(&args[1])?)?;
    Ok(Value::Nil)
}

fn add_platform(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    scene.world.add_platform(
        number(&args[0])?,
        number(&args[1])?,
        number(&args[2])?,
        number(&args[3])?,
    )?;
    for sprite in &scene.sprites {
        if sprite.body.gravity > 0.0 {
            if let Err(reason) = sprite.body.check_fit(&scene.world.terrain) {
                scene.world.terrain.platforms.pop();
                return Err(reason);
            }
        }
    }
    Ok(Value::Nil)
}

fn actor_box(scene: &Scene, id: u8) -> Option<(f64, f64, f64)> {
    if !scene.events.is_visible(id) {
        return None;
    }
    let body = scene.body(id)?;
    Some((body.x, body.y, body.half))
}

fn pos_x(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Float(scene.position()?.0))
}

fn pos_y(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Float(scene.position()?.1))
}

fn is_grounded(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let (id, body) = scene.own_body()?;
    Ok(Value::Bool(
        (id == 0 || body.gravity > 0.0) && body.grounded(&scene.world.terrain),
    ))
}

fn play_sound(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let Value::Str(name) = &args[0] else {
        return Err("тыас принимает название звука".into());
    };
    let canonical = match name.as_str() {
        "монета" | "coin" => "монета",
        "ыстан" | "прыжок" | "jump" => "ыстан",
        "кыайыы" | "победа" | "win" => "кыайыы",
        "охтуу" | "удар" | "hit" => "охтуу",
        "баттаа" | "клик" | "click" => "баттаа",
        _ => {
            return Err("Доступные звуки: монета, ыстан, кыайыы, охтуу, баттаа".into());
        }
    };
    if scene.sounds.len() < MAX_SOUNDS_PER_FRAME {
        scene.sounds.push(canonical.to_owned());
    }
    Ok(Value::Nil)
}

fn physics(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let Value::Int(id @ 0..=16) = args[0] else {
        return Err("Физика: выберите объект №0…16.".into());
    };
    set_body_gravity(scene, id as u8, number(&args[1])?)
}

fn set_body_gravity(scene: &mut Scene, id: u8, value: f64) -> Result<Value, String> {
    if id == 0 {
        if !scene.events.hero {
            return Err("Перед включением физики сначала добавьте героя №0.".into());
        }
        scene.world.set_gravity(value)?;
    } else {
        let sprite = scene
            .sprites
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or_else(|| format!("Перед включением физики добавьте спрайт №{id}."))?;
        if value > 0.0 {
            sprite.body.check_fit(&scene.world.terrain)?;
        }
        sprite.body.set_gravity(value)?;
    }
    Ok(Value::Nil)
}

fn gravity(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let value = number(&args[0])?;
    if let Some(id) = scene.events.active {
        return set_body_gravity(scene, id, value);
    }
    // Preserve the explicit legacy hero-gravity shorthand at setup.
    scene.require_player()?;
    scene.world.set_gravity(value)?;
    scene.events.hero = true;
    Ok(Value::Nil)
}

fn jump(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let speed = number(&args[0])?;
    if let Some(id @ 1..=16) = scene.events.active {
        let sprite = scene
            .sprites
            .iter_mut()
            .find(|s| s.id == id)
            .ok_or("Спрайт не найден")?;
        if sprite.body.gravity == 0.0 {
            return Err("Для прыжка выберите героя №0 или включите физику этого спрайта.".into());
        }
        sprite.body.jump(&scene.world.terrain, speed)?;
    } else {
        scene.require_player()?;
        scene.world.jump(speed)?;
        scene.events.hero = true;
    }
    Ok(Value::Nil)
}

fn target_dx(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    scene.require_player()?;
    Ok(Value::Float(scene.world.nearest_coin_delta().0))
}

fn target_dy(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    scene.require_player()?;
    Ok(Value::Float(scene.world.nearest_coin_delta().1))
}

fn velocity_y(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    Ok(Value::Float(scene.own_body()?.1.vy))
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
                let mut scene = scene.lock().map_err(|_| "Сцена недоступна")?;
                let result = (cmd.handler)(&mut scene, args)?;
                if let Some(delay) = scene.events.tasks.wait_us.take() {
                    vm.suspend_callback(delay)?;
                }
                debug_assert!(cmd.result.accepts(&result));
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
}

pub(crate) fn callback(vm: &Vm) -> Option<Value> {
    vm.get_global("саҕырат")
        .or_else(|| vm.get_global("саҥарт"))
        .or_else(|| vm.get_global("обновить"))
}

// A child can put gravity on a start-only stack and see the fall without
// first writing an empty tick handler. Static scenes keep their old semantics.
pub(crate) fn has_loop(scene: &Arc<Mutex<Scene>>, callback: &Option<Value>) -> bool {
    callback.is_some()
        || scene.lock().is_ok_and(|s| {
            s.world.hero.gravity > 0.0
                || s.sprites.iter().any(|s| s.body.gravity > 0.0)
                || s.events.needs_frames()
                || s.actors.has_listeners()
        })
}

// One callback per input frame, not per physics substep. Never hold the
// scene lock while the VM runs: its host functions take that same lock.
pub(crate) fn tick(
    vm: &mut Vm,
    scene: &Arc<Mutex<Scene>>,
    callback: Option<&Value>,
    keys: u8,
    dt: f64,
    click: Option<u8>,
) -> Result<(), String> {
    scene.lock().map_err(|_| "Сцена недоступна")?.keys = keys;
    handlers::advance(vm, scene, dt, click)?;
    if let Some(callback) = callback {
        vm.call_value(callback.clone(), vec![Value::Float(dt)])?;
    }
    // Due stacks, click and tick have yielded or returned. Deliver before physics.
    let mut budget = signals::Budget::default();
    signals::drain(vm, scene, &mut budget)?;
    let entered = {
        let mut scene = scene.lock().map_err(|_| "Сцена недоступна")?;
        scene.advance_bodies(dt);
        actors::sample(&mut scene)
    };
    if !entered.is_empty() {
        for (owner, callback) in entered {
            handlers::invoke(vm, scene, owner, callback)?;
        }
        // Reuse the same input-step cascade limit, even across both boundaries.
        signals::drain(vm, scene, &mut budget)?;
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
    vm.run(program).map_err(|error| diagnostic(&vm, error))?;
    handlers::begin(&mut vm, &scene).map_err(|error| diagnostic(&vm, error))?;
    let callback = callback(&vm);
    if !has_loop(&scene, &callback) {
        return Err(
            "Добавьте событие спрайта о.кадр(номер, функция) или общую функцию саҕырат(dt)".into(),
        );
    }
    let mut stdout = io::stdout().lock();
    scene
        .lock()
        .map_err(|_| "Сцена недоступна")?
        .write_frame(&mut stdout)
        .map_err(|e| e.to_string())?;
    for line in io::stdin().lock().lines() {
        let keys = line
            .map_err(|e| e.to_string())?
            .parse::<u8>()
            .ok()
            .filter(|n| *n <= 15)
            .ok_or("Ожидалась маска клавиш от 0 до 15")?;
        tick(&mut vm, &scene, callback.as_ref(), keys, 0.08, None)
            .map_err(|error| diagnostic(&vm, error))?;
        vm.take_output();
        vm.take_error_output();
        scene
            .lock()
            .map_err(|_| "Сцена недоступна")?
            .write_frame(&mut stdout)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(not(target_arch = "wasm32"))]
fn diagnostic(vm: &Vm, fallback: String) -> String {
    vm.last_diagnostic()
        .map(|error| error.render())
        .unwrap_or(fallback)
}
