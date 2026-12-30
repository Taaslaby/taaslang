//! One kind of game object. A "player", a "coin" or a "platform" is just an
//! object with a costume, tags, properties and handlers chosen by the program.
use super::world::{Body, Terrain};
use std::collections::{BTreeMap, BTreeSet};
use taas_bytecode::value::Value;

/// Objects a program numbers itself (Blockly dropdowns, stable references).
pub(crate) const MAX_DECLARED: u32 = 999;
/// Copies and platforms are numbered from here and numbers are never reused.
const FIRST_AUTO: u32 = 1000;
pub(crate) const MAX_OBJECTS: usize = 512;
pub(crate) const SPRITE_SIZE: f64 = 32.0;
const MAX_COSTUMES: usize = 8;
const MAX_TAGS: usize = 16;
const MAX_PROPS: usize = 64;

#[derive(Clone, Copy, PartialEq, Eq)]
pub(crate) enum Shape {
    Sprite,
    /// A filled rectangle; used by platforms.
    Rect,
}

#[derive(Clone)]
pub(crate) enum Target {
    Object(u32),
    Tag(String),
}

#[derive(Clone)]
pub(crate) struct Contact {
    pub(crate) target: Target,
    pub(crate) handler: Value,
    /// Objects currently touching; a handler runs only on entry.
    pub(crate) inside: BTreeSet<u32>,
}

/// Copied to every clone, so a copy behaves like its original.
#[derive(Clone, Default)]
pub(crate) struct Handlers {
    pub(crate) start: Option<Value>,
    pub(crate) frame: Option<Value>,
    pub(crate) click: Option<Value>,
    pub(crate) clone_start: Option<Value>,
    pub(crate) receive: Vec<(String, Value)>,
    pub(crate) key_press: Vec<(String, Value)>,
    pub(crate) contacts: Vec<Contact>,
}

impl Handlers {
    pub(crate) fn needs_frames(&self) -> bool {
        self.frame.is_some()
            || self.click.is_some()
            || !self.key_press.is_empty()
            || !self.contacts.is_empty()
    }
}

#[derive(Clone)]
pub(crate) struct Glide {
    pub(crate) start_x: f64,
    pub(crate) start_y: f64,
    pub(crate) target_x: f64,
    pub(crate) target_y: f64,
    pub(crate) elapsed: f64,
    pub(crate) duration: f64,
}

#[derive(Clone)]
pub(crate) struct Object {
    pub(crate) id: u32,
    /// The declared object this one was copied from (itself if declared).
    pub(crate) origin: u32,
    pub(crate) shape: Shape,
    pub(crate) costume: String,
    pub(crate) animation: Option<super::animation::Playback>,
    pub(crate) anim_speed: f64,
    pub(crate) costumes: Vec<String>,
    pub(crate) body: Body,
    pub(crate) visible: bool,
    pub(crate) blink_us: u32,
    pub(crate) flip: bool,
    /// A platform: other physical bodies stand on it and cannot pass it.
    pub(crate) platform: bool,
    pub(crate) name: Option<String>,
    pub(crate) tags: BTreeSet<String>,
    pub(crate) props: BTreeMap<String, Value>,
    pub(crate) handlers: Handlers,
    /// Scene tree: a child keeps its offset in the parent's rotated, scaled frame.
    pub(crate) parent: Option<u32>,
    pub(crate) children: Vec<u32>,
    pub(crate) local: (f64, f64),
    /// Degrees, clockwise. Render and children only; the touch box is axis-aligned.
    pub(crate) angle: f64,
    pub(crate) scale: f64,
    /// Ghost transparency in percent: 0 (opaque) to 100 (invisible).
    pub(crate) ghost: f64,
    /// Drawing z-layer: higher values are drawn in front.
    pub(crate) layer: i32,
    /// Active smooth glide tween, if any.
    pub(crate) glide: Option<Glide>,
    /// Pen trail state (Scratch-style drawing behind sprite movement).
    pub(crate) pen_down: bool,
    pub(crate) pen_color: String,
    pub(crate) pen_size: f64,
    /// A prefab: never drawn, moved, touched or run; its copies are live objects.
    pub(crate) template: bool,
    /// Optional speech bubble displayed above the object in world coordinates.
    pub(crate) speech: String,
}

impl Object {
    /// Visible and not blinking: may be touched or clicked.
    pub(crate) fn present(&self) -> bool {
        self.visible && self.blink_us == 0 && !self.template
    }

    pub(crate) fn matches(&self, target: &Target) -> bool {
        match target {
            Target::Object(id) => self.id == *id,
            Target::Tag(tag) => self.tags.contains(tag),
        }
    }

    pub(crate) fn add_costume(&mut self, asset: String) -> Result<(), String> {
        if !self.costumes.contains(&asset) {
            if self.costumes.len() >= MAX_COSTUMES {
                return Err(format!("У объекта не более {MAX_COSTUMES} костюмов."));
            }
            self.costumes.push(asset);
        }
        Ok(())
    }

    pub(crate) fn add_tag(&mut self, tag: &str) -> Result<(), String> {
        let tag = check_word(tag, "Метка")?;
        if !self.tags.contains(tag) && self.tags.len() >= MAX_TAGS {
            return Err(format!("У объекта не более {MAX_TAGS} меток."));
        }
        self.tags.insert(tag.to_owned());
        Ok(())
    }

    pub(crate) fn set_prop(&mut self, key: &str, value: Value) -> Result<(), String> {
        let key = check_word(key, "Свойство")?;
        if !self.props.contains_key(key) && self.props.len() >= MAX_PROPS {
            return Err(format!("У объекта не более {MAX_PROPS} своих свойств."));
        }
        self.props.insert(key.to_owned(), value);
        Ok(())
    }
}

pub(crate) fn check_word<'a>(raw: &'a str, what: &str) -> Result<&'a str, String> {
    let word = raw.trim();
    if word.is_empty()
        || word.chars().count() > 32
        || !word
            .chars()
            .all(|c| c.is_alphanumeric() || matches!(c, ' ' | '-' | '_'))
    {
        return Err(format!(
            "{what}: от 1 до 32 знаков — буквы, цифры, пробел, - или _."
        ));
    }
    Ok(word)
}

#[derive(Default)]
pub(crate) struct Store {
    map: BTreeMap<u32, Object>,
    next_auto: u32,
}

impl Store {
    pub(crate) fn get(&self, id: u32) -> Option<&Object> {
        self.map.get(&id)
    }

    pub(crate) fn get_mut(&mut self, id: u32) -> Option<&mut Object> {
        self.map.get_mut(&id)
    }

    pub(crate) fn require(&self, id: u32) -> Result<&Object, String> {
        self.map.get(&id).ok_or_else(|| missing(id))
    }

    pub(crate) fn require_mut(&mut self, id: u32) -> Result<&mut Object, String> {
        self.map.get_mut(&id).ok_or_else(|| missing(id))
    }

    pub(crate) fn iter(&self) -> impl Iterator<Item = &Object> {
        self.map.values()
    }

    pub(crate) fn iter_mut(&mut self) -> impl Iterator<Item = &mut Object> {
        self.map.values_mut()
    }

    fn room(&self) -> Result<(), String> {
        if self.map.len() >= MAX_OBJECTS {
            return Err(format!(
                "В игре не более {MAX_OBJECTS} объектов одновременно."
            ));
        }
        Ok(())
    }

    fn auto_id(&mut self) -> u32 {
        let id = FIRST_AUTO.max(self.next_auto);
        self.next_auto = id + 1;
        id
    }

    /// Declare (or re-place) object `id` with one costume at a point.
    pub(crate) fn declare(
        &mut self,
        terrain: &Terrain,
        id: u32,
        costume: String,
        x: f64,
        y: f64,
    ) -> Result<(), String> {
        if !(1..=MAX_DECLARED).contains(&id) {
            return Err(format!("Номер объекта: целое от 1 до {MAX_DECLARED}."));
        }
        if let Some(existing) = self.map.get_mut(&id) {
            existing.body.teleport(terrain, x, y)?;
            existing.add_costume(costume.clone())?;
            existing.animation = None;
            existing.costume = costume;
            return Ok(());
        }
        self.room()?;
        let body = Body::new(x, y, SPRITE_SIZE, SPRITE_SIZE);
        body.check_inside(terrain)?;
        self.map
            .insert(id, new_object(id, Shape::Sprite, costume, body));
        Ok(())
    }

    pub(crate) fn platform(
        &mut self,
        terrain: &Terrain,
        rect: super::world::Rect,
    ) -> Result<u32, String> {
        if !(rect.width >= 8.0 && rect.height >= 4.0)
            || rect.x < 0.0
            || rect.y < 0.0
            || rect.x + rect.width > terrain.width
            || rect.y + rect.height > terrain.height
        {
            return Err("платформа: прямоугольник внутри мира, ширина от 8, высота от 4".into());
        }
        self.room()?;
        let id = self.auto_id();
        let body = Body::new(
            rect.x + rect.width / 2.0,
            rect.y + rect.height / 2.0,
            rect.width,
            rect.height,
        );
        let mut object = new_object(id, Shape::Rect, "platform".into(), body);
        object.platform = true;
        object.tags.insert("платформа".into());
        self.map.insert(id, object);
        Ok(id)
    }

    /// The object and all its descendants, parents before children.
    pub(crate) fn subtree(&self, id: u32) -> Vec<u32> {
        let mut out = vec![id];
        let mut i = 0;
        while i < out.len() {
            if let Some(o) = self.map.get(&out[i]) {
                out.extend(o.children.iter().copied());
            }
            i += 1;
        }
        out
    }

    /// A copy of the whole subtree with fresh contact state and new numbers;
    /// handlers included. The copy of the root stays under the same parent.
    /// Returns the new root first, then every new object (for clone starts).
    pub(crate) fn clone_of(&mut self, id: u32) -> Result<Vec<u32>, String> {
        let ids = self.subtree(id);
        if self.map.len() + ids.len() > MAX_OBJECTS {
            return Err(format!(
                "В игре не более {MAX_OBJECTS} объектов одновременно."
            ));
        }
        let mut renumber = BTreeMap::new();
        for old in &ids {
            let new = self.auto_id();
            renumber.insert(*old, new);
        }
        let mut created = Vec::new();
        for old in &ids {
            let mut copy = self.require(*old)?.clone();
            copy.id = renumber[old];
            copy.blink_us = 0;
            copy.glide = None;
            copy.pen_down = false;
            copy.template = false;
            copy.children = copy.children.iter().map(|c| renumber[c]).collect();
            if *old != id {
                copy.parent = copy.parent.map(|p| renumber[&p]);
            }
            for contact in &mut copy.handlers.contacts {
                contact.inside.clear();
            }
            created.push(copy.id);
            self.map.insert(copy.id, copy);
        }
        let root = renumber[&id];
        if let Some(parent) = self.map.get(&root).and_then(|o| o.parent) {
            if let Some(p) = self.map.get_mut(&parent) {
                p.children.push(root);
            }
        }
        Ok(created)
    }

    /// Remove the object with its whole subtree; returns every removed number.
    pub(crate) fn remove(&mut self, id: u32) -> Option<Vec<u32>> {
        let parent = self.map.get(&id)?.parent;
        let ids = self.subtree(id);
        for i in &ids {
            self.map.remove(i);
        }
        if let Some(p) = parent.and_then(|p| self.map.get_mut(&p)) {
            p.children.retain(|c| *c != id);
        }
        Some(ids)
    }

    /// World position plus the accumulated rotation and scale of all ancestors.
    pub(crate) fn frame(&self, id: u32) -> (f64, f64, f64, f64) {
        let Some(o) = self.map.get(&id) else {
            return (0.0, 0.0, 0.0, 1.0);
        };
        let (mut angle, mut scale, mut up) = (o.angle, o.scale, o.parent);
        while let Some(p) = up.and_then(|p| self.map.get(&p)) {
            angle += p.angle;
            scale *= p.scale;
            up = p.parent;
        }
        (o.body.x, o.body.y, angle, scale)
    }

    /// Recompute descendants' world positions from their offsets.
    pub(crate) fn sync(&mut self, id: u32) {
        for child in self
            .map
            .get(&id)
            .map(|o| o.children.clone())
            .unwrap_or_default()
        {
            let (px, py, angle, scale) = self.frame(id);
            if let Some(c) = self.map.get_mut(&child) {
                let (sin, cos) = angle.to_radians().sin_cos();
                let (lx, ly) = (c.local.0 * scale, c.local.1 * scale);
                c.body.x = px + lx * cos - ly * sin;
                c.body.y = py + lx * sin + ly * cos;
            }
            self.sync(child);
        }
    }

    /// After an object moved by itself, keep its new place relative to the parent.
    pub(crate) fn relocalize(&mut self, id: u32) {
        let Some(parent) = self.map.get(&id).and_then(|o| o.parent) else {
            return self.sync(id);
        };
        let (px, py, angle, scale) = self.frame(parent);
        if let Some(o) = self.map.get_mut(&id) {
            let (sin, cos) = angle.to_radians().sin_cos();
            let (dx, dy) = (o.body.x - px, o.body.y - py);
            let s = if scale == 0.0 { 1.0 } else { scale };
            o.local = ((dx * cos + dy * sin) / s, (-dx * sin + dy * cos) / s);
        }
        self.sync(id);
    }

    /// Attach `id` under `parent` (or detach with None), keeping its world place.
    pub(crate) fn set_parent(&mut self, id: u32, parent: Option<u32>) -> Result<(), String> {
        self.require(id)?;
        if let Some(p) = parent {
            self.require(p)?;
            if self.subtree(id).contains(&p) {
                return Err(
                    "Объект нельзя сделать ребёнком самого себя или своего потомка.".into(),
                );
            }
        }
        if let Some(old) = self.map.get(&id).and_then(|o| o.parent) {
            if let Some(o) = self.map.get_mut(&old) {
                o.children.retain(|c| *c != id);
            }
        }
        if let Some(p) = parent {
            self.map.get_mut(&p).expect("checked").children.push(id);
        }
        self.map.get_mut(&id).expect("checked").parent = parent;
        self.relocalize(id);
        Ok(())
    }

    /// First descendant (breadth first) with this editor name.
    pub(crate) fn find(&self, id: u32, name: &str) -> Option<u32> {
        let key = name.trim().to_lowercase();
        self.subtree(id).into_iter().skip(1).find(|i| {
            self.map[i]
                .name
                .as_ref()
                .is_some_and(|n| n.to_lowercase() == key)
        })
    }

    /// Static geometry for one mover: platforms plus every visible solid
    /// body except the mover itself. Solid bodies block and carry others.
    pub(crate) fn terrain(&self, width: f64, height: f64, except: Option<u32>) -> Terrain {
        Terrain {
            width,
            height,
            platforms: self
                .map
                .values()
                .filter(|o| {
                    Some(o.id) != except
                        && (o.platform || (o.body.solid && o.visible && !o.template))
                })
                .map(|o| o.body.rect())
                .collect(),
        }
    }
}

pub(crate) fn missing(id: u32) -> String {
    format!("Объекта №{id} нет: он не добавлен или уже удалён.")
}

fn new_object(id: u32, shape: Shape, costume: String, body: Body) -> Object {
    Object {
        id,
        origin: id,
        shape,
        costumes: vec![costume.clone()],
        costume,
        animation: None,
        anim_speed: 100.0,
        body,
        visible: true,
        blink_us: 0,
        flip: false,
        platform: false,
        name: None,
        tags: BTreeSet::new(),
        props: BTreeMap::new(),
        handlers: Handlers::default(),
        parent: None,
        children: Vec::new(),
        local: (0.0, 0.0),
        angle: 0.0,
        scale: 1.0,
        ghost: 0.0,
        layer: 0,
        glide: None,
        pen_down: false,
        pen_color: "#2459b5".into(),
        pen_size: 3.0,
        template: false,
        speech: String::new(),
    }
}
