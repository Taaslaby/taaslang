//! Sparse run-length tilemap with greedy 2D collision merging, plus parallax backdrop layers.
use std::collections::BTreeMap;
use std::fmt::Write as _;

use super::world::Rect;

pub(crate) const MAX_TILES: usize = 8192;
pub(crate) const MAX_PARALLAX: usize = 8;
pub(crate) const PARALLAX_KINDS: &[&str] = &[
    "хайалар",
    "сыырдар",
    "ойуур",
    "былыттар",
    "куорат",
    "сулустар",
];

pub(crate) fn is_tile_kind(ch: char) -> bool {
    matches!(ch, 'g' | 'd' | 's' | 'w' | 'i' | 'b' | '~' | 'f')
}

pub(crate) fn is_solid_tile(ch: char) -> bool {
    matches!(ch, 'g' | 'd' | 's' | 'w' | 'i' | 'b')
}

#[derive(Default, Clone)]
pub(crate) struct TileMap {
    pub(crate) size: u32,
    pub(crate) data: String,
    pub(crate) solid_rects: Vec<Rect>,
}

impl TileMap {
    pub(crate) fn clear(&mut self) {
        self.size = 0;
        self.data.clear();
        self.solid_rects.clear();
    }

    pub(crate) fn set(
        &mut self,
        size: u32,
        raw: &str,
        world_w: f64,
        world_h: f64,
    ) -> Result<(), String> {
        if !matches!(size, 16 | 24 | 32) {
            return Err("каарта: размер тайла должен быть 16, 24 или 32".into());
        }
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            self.clear();
            return Ok(());
        }
        let max_cols = (world_w as u32).div_ceil(size);
        let max_rows = (world_h as u32).div_ceil(size);
        let mut cells: BTreeMap<(u32, u32), char> = BTreeMap::new();
        for seg in trimmed.split(';') {
            let seg = seg.trim();
            if seg.is_empty() {
                continue;
            }
            let (pos, spec) = seg
                .split_once(':')
                .ok_or_else(|| "каарта: неверный формат сегмента".to_string())?;
            let (col_s, row_s) = pos
                .split_once(',')
                .ok_or_else(|| "каарта: неверные координаты тайла".to_string())?;
            let col: u32 = col_s
                .trim()
                .parse()
                .map_err(|_| "каарта: неверный столбец тайла".to_string())?;
            let row: u32 = row_s
                .trim()
                .parse()
                .map_err(|_| "каарта: неверная строка тайла".to_string())?;
            let (ch_s, count) = match spec.split_once('*') {
                Some((k, n)) => (
                    k,
                    n.trim()
                        .parse::<u32>()
                        .map_err(|_| "каарта: неверная длина серии тайлов".to_string())?,
                ),
                None => (spec, 1),
            };
            let mut chars = ch_s.chars();
            let ch = chars
                .next()
                .filter(|&c| chars.next().is_none() && is_tile_kind(c))
                .ok_or_else(|| "каарта: неизвестный тип тайла".to_string())?;
            if count == 0 || row >= max_rows || col.saturating_add(count) > max_cols {
                return Err("каарта: тайл выходит за границы мира".into());
            }
            for dc in 0..count {
                cells.insert((row, col + dc), ch);
                if cells.len() > MAX_TILES {
                    return Err(format!("каарта: не более {MAX_TILES} тайлов в мире"));
                }
            }
        }
        let rects = merge_solid_rects(&cells, size, world_w, world_h);
        self.size = size;
        self.data = encode_cells(&cells);
        self.solid_rects = rects;
        Ok(())
    }

    pub(crate) fn write_json(&self, out: &mut String) {
        if self.size == 0 || self.data.is_empty() {
            return;
        }
        let _ = write!(
            out,
            r#""tiles":{{"size":{},"data":{}}},"#,
            self.size,
            crate::json_str(&self.data)
        );
    }
}

fn encode_cells(cells: &BTreeMap<(u32, u32), char>) -> String {
    let mut out = String::new();
    let mut iter = cells.iter().peekable();
    while let Some((&(row, col), &ch)) = iter.next() {
        let mut count = 1u32;
        while let Some(&(&(nr, nc), &nch)) = iter.peek() {
            if nr == row && nc == col + count && nch == ch {
                count += 1;
                iter.next();
            } else {
                break;
            }
        }
        if !out.is_empty() {
            out.push(';');
        }
        if count > 1 {
            let _ = write!(out, "{col},{row}:{ch}*{count}");
        } else {
            let _ = write!(out, "{col},{row}:{ch}");
        }
    }
    out
}

/// Greedy 2D rectangle merging of all solid cells into optimal collision `Rect`s.
fn merge_solid_rects(
    cells: &BTreeMap<(u32, u32), char>,
    size: u32,
    world_w: f64,
    world_h: f64,
) -> Vec<Rect> {
    let mut pending: BTreeMap<(u32, u32), ()> = cells
        .iter()
        .filter(|&(_, &ch)| is_solid_tile(ch))
        .map(|(&pos, _)| (pos, ()))
        .collect();
    let mut rects = Vec::new();
    let s = f64::from(size);
    while let Some(&(row, col)) = pending.keys().next() {
        let mut w = 1u32;
        while pending.contains_key(&(row, col + w)) {
            w += 1;
        }
        let mut h = 1u32;
        'expand_down: loop {
            for dc in 0..w {
                if !pending.contains_key(&(row + h, col + dc)) {
                    break 'expand_down;
                }
            }
            h += 1;
        }
        for dr in 0..h {
            for dc in 0..w {
                pending.remove(&(row + dr, col + dc));
            }
        }
        let x = f64::from(col) * s;
        let y = f64::from(row) * s;
        let width = (f64::from(w) * s).min((world_w - x).max(0.0));
        let height = (f64::from(h) * s).min((world_h - y).max(0.0));
        if width > 0.0 && height > 0.0 {
            rects.push(Rect {
                x,
                y,
                width,
                height,
            });
        }
    }
    rects
}

#[derive(Clone)]
pub(crate) struct ParallaxLayer {
    pub(crate) kind: String,
    pub(crate) speed: f64,
    pub(crate) color: String,
    pub(crate) y: f64,
    pub(crate) opacity: f64,
}

pub(crate) fn check_parallax(
    kind: &str,
    speed: f64,
    color: &str,
    y: f64,
    opacity: f64,
) -> Result<ParallaxLayer, String> {
    if !PARALLAX_KINDS.contains(&kind) && !crate::is_picture_id(kind) {
        return Err("параллакс: неизвестный тип слоя".into());
    }
    if !(0.0..=2.0).contains(&speed) {
        return Err("параллакс: скорость от 0 до 2".into());
    }
    let b = color.as_bytes();
    if !(b.len() == 7 && b[0] == b'#' && b[1..].iter().all(u8::is_ascii_hexdigit)) {
        return Err("параллакс: нужен цвет вида #4b7288".into());
    }
    if !(0.0..=100.0).contains(&y) {
        return Err("параллакс: высота от 0 до 100".into());
    }
    if !(0.0..=100.0).contains(&opacity) {
        return Err("параллакс: видимость от 0 до 100".into());
    }
    Ok(ParallaxLayer {
        kind: kind.to_owned(),
        speed,
        color: color.to_ascii_lowercase(),
        y,
        opacity,
    })
}

pub(crate) fn write_parallax_json(layers: &[ParallaxLayer], out: &mut String) {
    if layers.is_empty() {
        return;
    }
    out.push_str(r#""parallax":["#);
    for (i, layer) in layers.iter().enumerate() {
        if i > 0 {
            out.push(',');
        }
        let _ = write!(
            out,
            r#"{{"kind":{},"speed":{},"color":{},"y":{},"opacity":{}}}"#,
            crate::json_str(&layer.kind),
            layer.speed,
            crate::json_str(&layer.color),
            layer.y,
            layer.opacity
        );
    }
    out.push_str("],");
}
