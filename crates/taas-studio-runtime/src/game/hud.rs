//! Screen-space HUD elements (text, progress bars, clickable buttons).
//! Coordinates are in fixed screen pixels (420 × 300), unaffected by camera scroll.
use super::objects::check_word;
use super::{number, Scene};
use std::fmt::Write as _;
use taas_bytecode::value::Value;

const MAX_HUD: usize = 32;
const MAX_TEXT: usize = 160;

#[derive(Clone)]
pub(crate) enum HudKind {
    Text {
        text: String,
        color: String,
    },
    Bar {
        value: f64,
        max: f64,
        width: f64,
        color: String,
    },
    Button {
        text: String,
        width: f64,
        height: f64,
        color: String,
        handler: Value,
    },
}

#[derive(Clone)]
pub(crate) struct HudItem {
    pub(crate) id: String,
    pub(crate) x: f64,
    pub(crate) y: f64,
    pub(crate) kind: HudKind,
}

#[derive(Default)]
pub(crate) struct HudStore {
    items: Vec<HudItem>,
}

impl HudStore {
    pub(crate) fn clear(&mut self) {
        self.items.clear();
    }

    pub(crate) fn has_buttons(&self) -> bool {
        self.items
            .iter()
            .any(|item| matches!(item.kind, HudKind::Button { .. }))
    }

    pub(crate) fn button_handler(&self, id: &str) -> Option<Value> {
        self.items.iter().find_map(|item| match &item.kind {
            HudKind::Button { handler, .. } if item.id == id => Some(handler.clone()),
            _ => None,
        })
    }

    fn upsert(&mut self, item: HudItem) -> Result<(), String> {
        if let Some(existing) = self.items.iter_mut().find(|i| i.id == item.id) {
            *existing = item;
            return Ok(());
        }
        if self.items.len() >= MAX_HUD {
            return Err(format!("На экране не более {MAX_HUD} элементов интерфейса."));
        }
        self.items.push(item);
        Ok(())
    }

    fn remove(&mut self, id: &str) {
        self.items.retain(|item| item.id != id);
    }

    pub(crate) fn write_json(&self, out: &mut String) {
        if self.items.is_empty() {
            return;
        }
        out.push_str(r#""hud":["#);
        for (i, item) in self.items.iter().enumerate() {
            if i > 0 {
                out.push(',');
            }
            match &item.kind {
                HudKind::Text { text, color } => {
                    let _ = write!(
                        out,
                        r#"{{"id":{},"kind":"text","x":{},"y":{},"text":{},"color":{}}}"#,
                        crate::json_str(&item.id),
                        item.x,
                        item.y,
                        crate::json_str(text),
                        crate::json_str(color)
                    );
                }
                HudKind::Bar {
                    value,
                    max,
                    width,
                    color,
                } => {
                    let _ = write!(
                        out,
                        r#"{{"id":{},"kind":"bar","x":{},"y":{},"value":{},"max":{},"w":{},"color":{}}}"#,
                        crate::json_str(&item.id),
                        item.x,
                        item.y,
                        value,
                        max,
                        width,
                        crate::json_str(color)
                    );
                }
                HudKind::Button {
                    text,
                    width,
                    height,
                    color,
                    ..
                } => {
                    let _ = write!(
                        out,
                        r#"{{"id":{},"kind":"button","x":{},"y":{},"w":{},"h":{},"text":{},"color":{}}}"#,
                        crate::json_str(&item.id),
                        item.x,
                        item.y,
                        width,
                        height,
                        crate::json_str(text),
                        crate::json_str(color)
                    );
                }
            }
        }
        out.push_str("],");
    }
}

fn hud_id(value: &Value) -> Result<String, String> {
    let Value::Str(raw) = value else {
        return Err("Для имени элемента HUD нужен текст.".into());
    };
    Ok(check_word(raw, "Элемент HUD")?.to_owned())
}

pub(crate) fn display_text(value: &Value) -> String {
    let raw = match value {
        Value::Str(s) => s.to_string(),
        Value::Int(n) => n.to_string(),
        Value::Float(f) => format!("{f}"),
        Value::Float32(f) => format!("{f}"),
        Value::Bool(b) => if *b { "сөп" } else { "сыыһа" }.into(),
        Value::Nil => String::new(),
        other => format!("{other:?}"),
    };
    raw.chars()
        .filter(|c| !c.is_control())
        .take(MAX_TEXT)
        .collect()
}

fn coord(value: &Value, max: f64, axis: &str) -> Result<f64, String> {
    let n = number(value)?;
    if !(0.0..=max).contains(&n) {
        return Err(format!("HUD {axis}: от 0 до {max}."));
    }
    Ok(n)
}

fn resolve_color(value: &Value, default: &str) -> Result<String, String> {
    let Value::Str(raw) = value else {
        return Err("Цвет HUD: текст или #RRGGBB.".into());
    };
    let s = raw.trim();
    if s.is_empty() {
        return Ok(default.to_owned());
    }
    let named = match s.to_lowercase().as_str() {
        "күөх" | "зелёный" | "зеленый" | "green" => Some("#2e9d68"),
        "кыһыл" | "красный" | "red" => Some("#d94f45"),
        "халлаан" | "синий" | "blue" => Some("#2d7dd2"),
        "араҕас" | "жёлтый" | "желтый" | "yellow" => Some("#d99b1e"),
        "үрүҥ" | "белый" | "white" => Some("#ffffff"),
        "хара" | "чёрный" | "черный" | "black" => Some("#1c2430"),
        "бирюза" | "teal" => Some("#2c6f65"),
        _ => None,
    };
    if let Some(hex) = named {
        return Ok(hex.to_owned());
    }
    if s.len() == 7 && s.starts_with('#') && s.as_bytes()[1..].iter().all(u8::is_ascii_hexdigit) {
        return Ok(s.to_lowercase());
    }
    Err("Цвет HUD: күөх, кыһыл, халлаан, араҕас, үрүҥ, хара или #RRGGBB.".into())
}

pub(crate) fn text(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = hud_id(&args[0])?;
    let text = display_text(&args[1]);
    let x = coord(&args[2], 420.0, "X")?;
    let y = coord(&args[3], 300.0, "Y")?;
    scene.hud.upsert(HudItem {
        id,
        x,
        y,
        kind: HudKind::Text {
            text,
            color: "#ffffff".into(),
        },
    })?;
    Ok(Value::Nil)
}

pub(crate) fn bar(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = hud_id(&args[0])?;
    let value = number(&args[1])?;
    let max = number(&args[2])?;
    if max <= 0.0 || max > 1_000_000.0 {
        return Err("Шкала HUD: максимум должен быть больше 0.".into());
    }
    let x = coord(&args[3], 420.0, "X")?;
    let y = coord(&args[4], 300.0, "Y")?;
    let width = number(&args[5])?;
    if !(24.0..=380.0).contains(&width) {
        return Err("Ширина шкалы HUD: от 24 до 380 px.".into());
    }
    let color = resolve_color(&args[6], "#2e9d68")?;
    scene.hud.upsert(HudItem {
        id,
        x,
        y,
        kind: HudKind::Bar {
            value: value.clamp(0.0, max),
            max,
            width,
            color,
        },
    })?;
    Ok(Value::Nil)
}

pub(crate) fn button(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = hud_id(&args[0])?;
    let text = display_text(&args[1]);
    let x = coord(&args[2], 420.0, "X")?;
    let y = coord(&args[3], 300.0, "Y")?;
    let width = number(&args[4])?;
    let height = number(&args[5])?;
    if !(32.0..=380.0).contains(&width) || !(22.0..=120.0).contains(&height) {
        return Err("Размер кнопки HUD: ширина 32…380, высота 22…120 px.".into());
    }
    let handler = args[6].clone();
    scene.hud.upsert(HudItem {
        id,
        x,
        y,
        kind: HudKind::Button {
            text,
            width,
            height,
            color: "#2c6f65".into(),
            handler,
        },
    })?;
    Ok(Value::Nil)
}

pub(crate) fn remove(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let id = hud_id(&args[0])?;
    scene.hud.remove(&id);
    Ok(Value::Nil)
}

pub(crate) fn clear(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    scene.hud.clear();
    Ok(Value::Nil)
}
