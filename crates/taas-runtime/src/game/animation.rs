//! An animation changes the displayed costume only. PNG bytes live in
//! the project, never on disk in the VM. All players use the game's dt.
use super::{number, objects::Object, setup_only, text_arg, Scene};
use std::collections::BTreeMap;
use taas_bytecode::value::Value;

const MAX_CLIPS: usize = 32;

pub(super) type Clips = BTreeMap<String, Clip>;

pub(super) struct Clip {
    repeat: bool,
    frames: Vec<(String, u32)>,
}

#[derive(Clone)]
pub(crate) struct Playback {
    pub(super) id: String,
    pub(super) index: usize,
    image: String,
    remaining_us: u32,
}

impl Playback {
    pub(super) fn playing(&self) -> bool {
        self.remaining_us != 0
    }

    fn advance(&mut self, clip: &Clip, mut us: u32) {
        while self.playing() && us >= self.remaining_us {
            us -= self.remaining_us;
            if self.index + 1 == clip.frames.len() && !clip.repeat {
                // A finite animation holds its final frame until another command.
                self.remaining_us = 0;
                return;
            }
            self.index = (self.index + 1) % clip.frames.len();
            let (image, duration) = &clip.frames[self.index];
            self.image.clone_from(image);
            self.remaining_us = *duration;
        }
        self.remaining_us = self.remaining_us.saturating_sub(us);
    }
}

impl Scene {
    pub(super) fn advance_clips(&mut self, us: u32) {
        if self.clips.is_empty() {
            return;
        }
        for object in self.objects.iter_mut().filter(|o| !o.template) {
            let speed = object.anim_speed.clamp(10.0, 500.0) / 100.0;
            let scaled = ((us as f64) * speed).round().max(1.0) as u32;
            if let Some(player) = &mut object.animation {
                if let Some(clip) = self.clips.get(&player.id) {
                    player.advance(clip, scaled);
                }
            }
        }
    }
}

impl Object {
    pub(super) fn look(&self) -> &str {
        self.animation
            .as_ref()
            .map_or(self.costume.as_str(), |p| &p.image)
    }
}

/// Generated once per referenced PNG frame during setup. Captures no paths,
/// display labels or media bytes. Repeated PNGs are allowed (ping-pong).
pub(super) fn frame(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    setup_only(scene, "кадр_анимации")?;
    let id = text_arg(&args[0], "Анимация")?;
    let png = text_arg(&args[1], "PNG")?;
    if !crate::is_asset_id(id, "anim_") || !crate::is_picture_id(png) {
        return Err("Нужны идентификаторы анимации и картинки PNG.".into());
    }
    let (Value::Int(ms @ 30..=5000), Value::Int(repeat @ 0..=1)) = (&args[2], &args[3]) else {
        return Err("Кадр: 30–5000 мс, повтор: 0 или 1.".into());
    };
    if scene.clips.len() >= MAX_CLIPS && !scene.clips.contains_key(id) {
        return Err(format!("В проекте не более {MAX_CLIPS} анимаций."));
    }
    let repeat = *repeat == 1;
    let clip = scene.clips.entry(id.to_owned()).or_insert_with(|| Clip {
        repeat,
        frames: Vec::new(),
    });
    if clip.frames.len() >= 64 || repeat != clip.repeat {
        return Err("Не более 64 кадров с одинаковым режимом повтора.".into());
    }
    clip.frames.push((png.to_owned(), *ms as u32 * 1000));
    Ok(Value::Nil)
}

pub(super) fn play(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let owner = scene.me()?;
    let id = text_arg(&args[0], "Анимация")?;
    let clip = scene
        .clips
        .get(id)
        .ok_or("Сначала выберите анимацию проекта.")?;
    let object = scene.objects.require_mut(owner)?;
    if object.platform {
        return Err("Для анимации нужен спрайт.".into());
    }
    // A block in a frame handler must not keep rewinding a running clip.
    if !object
        .animation
        .as_ref()
        .is_some_and(|p| p.id == id && p.playing())
    {
        let (image, duration) = &clip.frames[0];
        object.animation = Some(Playback {
            id: id.to_owned(),
            index: 0,
            image: image.clone(),
            remaining_us: *duration,
        });
    }
    Ok(Value::Nil)
}

pub(super) fn stop(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    scene.me_mut()?.animation = None;
    Ok(Value::Nil)
}

pub(super) fn restart(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let owner = scene.me()?;
    let id = text_arg(&args[0], "Анимация")?;
    let clip = scene
        .clips
        .get(id)
        .ok_or("Сначала выберите анимацию проекта.")?;
    let object = scene.objects.require_mut(owner)?;
    if object.platform {
        return Err("Для анимации нужен спрайт.".into());
    }
    let (image, duration) = &clip.frames[0];
    object.animation = Some(Playback {
        id: id.to_owned(),
        index: 0,
        image: image.clone(),
        remaining_us: *duration,
    });
    Ok(Value::Nil)
}

pub(super) fn set_speed(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let speed = number(&args[0])?;
    if !(10.0..=500.0).contains(&speed) {
        return Err("Скорость анимации: от 10 до 500%.".into());
    }
    scene.me_mut()?.anim_speed = speed;
    Ok(Value::Nil)
}

pub(super) fn set_frame(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let owner = scene.me()?;
    let n = number(&args[0])?.round() as i64;
    let object = scene.objects.require_mut(owner)?;
    let Some(player) = &mut object.animation else {
        return Ok(Value::Nil);
    };
    let Some(clip) = scene.clips.get(&player.id) else {
        return Ok(Value::Nil);
    };
    if n < 1 || (n as usize) > clip.frames.len() {
        return Err(format!("Кадр анимации: от 1 до {}.", clip.frames.len()));
    }
    let idx = (n - 1) as usize;
    let (image, duration) = &clip.frames[idx];
    player.index = idx;
    player.image.clone_from(image);
    player.remaining_us = *duration;
    Ok(Value::Nil)
}

pub(super) fn is_playing(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let active = scene
        .objects
        .require(scene.me()?)?
        .animation
        .as_ref()
        .is_some_and(Playback::playing);
    Ok(Value::Bool(active))
}

pub(super) fn frame_index(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let idx = scene
        .objects
        .require(scene.me()?)?
        .animation
        .as_ref()
        .map_or(0, |p| (p.index + 1) as i64);
    Ok(Value::Int(idx))
}

pub(super) fn current_id(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    let id = scene
        .objects
        .require(scene.me()?)?
        .animation
        .as_ref()
        .map_or_else(String::new, |p| p.id.clone());
    Ok(Value::Str(id.into()))
}
