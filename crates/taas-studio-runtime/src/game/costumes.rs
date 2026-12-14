//! Ordered per-actor references, not images or bodies. Only the current
//! reference is sent over the existing Frame2D protocol.
use super::{actor_picture, number, Scene};
use taas_bytecode::value::Value;

const LIMIT: usize = 5; // unchanged total; at most four distinct PNG references

#[derive(Default)]
pub(super) struct Wardrobes([Vec<String>; 17]); // 0 = hero

fn insert(list: &mut Vec<String>, asset: String) -> Result<(), String> {
    if !list.contains(&asset) {
        let png = |key: &str| crate::is_picture_id(key);
        if list.len() >= LIMIT
            || (png(&asset) && list.iter().filter(|s| png(s)).count() >= LIMIT - 1)
        {
            return Err("До пяти костюмов на спрайт, из них до четырёх PNG".into());
        }
        list.push(asset);
    }
    Ok(())
}

pub(super) fn add(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    if scene.events.sealed {
        return Err("Добавляйте костюмы при настройке игры".into());
    }
    let Value::Int(id @ 0..=16) = args[0] else {
        return Err("Костюм: 0 — герой, 1…16 — номер спрайта".into());
    };
    let asset = actor_picture(&args[1])?.unwrap_or_else(|| "default".into());
    insert(&mut scene.wardrobes.0[id as usize], asset)?;
    if id == 0 {
        scene.events.hero = true;
    }
    Ok(Value::Nil)
}

fn current(scene: &Scene, id: usize) -> Result<&str, String> {
    if id == 0 {
        return Ok(scene.costume.as_deref().unwrap_or("default"));
    }
    scene
        .sprites
        .iter()
        .find(|s| s.id as usize == id)
        .map(|s| s.asset.as_str())
        .ok_or_else(|| format!("Сначала добавьте спрайт №{id}."))
}

// Freeze numbering before the first event. A hand-written list may omit
// the initial look: append it last, never shift an explicit slot.
pub(super) fn finish(scene: &mut Scene) -> Result<(), String> {
    for id in 0..scene.wardrobes.0.len() {
        if !scene.wardrobes.0[id].is_empty() {
            let initial = current(scene, id)?.to_owned();
            insert(&mut scene.wardrobes.0[id], initial)?;
        }
    }
    Ok(())
}

fn change(scene: &mut Scene, slot: Option<usize>) -> Result<Value, String> {
    let id = scene
        .events
        .active
        .ok_or("Меняйте костюм в событии спрайта")? as usize;
    let list = &scene.wardrobes.0[id];
    let actual = current(scene, id)?;
    let len = list.len().max(1);
    let at = match slot {
        Some(n) if n < len => n,
        Some(_) => {
            return Err(format!(
                "У спрайта №{id} костюмов: {len}. Выберите номер от 1 до {len}."
            ))
        }
        None => list
            .iter()
            .position(|s| s == actual)
            .map_or(0, |n| (n + 1) % len),
    };
    // Without a list the legacy appearance is the sole costume.
    if list.is_empty() || list[at] == actual {
        return Ok(Value::Nil);
    }
    let asset = &list[at];
    if id == 0 {
        scene.costume = (asset != "default").then(|| asset.clone());
    } else {
        let sprite = scene
            .sprites
            .iter_mut()
            .find(|s| s.id as usize == id)
            .ok_or("Спрайт не найден")?;
        sprite.asset.clone_from(asset);
    }
    Ok(Value::Nil)
}

pub(super) fn wear(scene: &mut Scene, args: &[Value]) -> Result<Value, String> {
    let which = number(&args[0])?;
    if which.fract() != 0.0 || !(1.0..=LIMIT as f64).contains(&which) {
        return Err(format!("Костюм: нужен целый номер от 1 до {LIMIT}."));
    }
    change(scene, Some(which as usize - 1))
}

pub(super) fn next(scene: &mut Scene, _: &[Value]) -> Result<Value, String> {
    change(scene, None)
}

#[cfg(test)]
mod tests {
    use crate::{game::actors::relative as touching, StudioRuntime, Value};
    const BASE: &str = r#"киллэр "оонньуу" о курдук
о.сцена(50, 150)
о.спрайт(1, "png_2222222222222222", 78, 150)
о.ойуу_эп(1, "png_1111111111111111")
о.ойуу_эп(1, "png_2222222222222222")
о.ойуу_эп(1, "png_2222222222222222")
о.ойуу_эп(1, "png_3333333333333333")
о.ойуу_эп(0, "default")
о.ойуу_эп(0, "png_3333333333333333")
"#;

    #[test]
    fn actual_initial_is_second_wraps_and_does_not_change_hit_boxes() {
        let mut rt = StudioRuntime::default();
        let source = format!(
            r#"{BASE}
үлэ а() {{ о.кэлэр_ойуу() }}
о.баттаа(0, а)
о.баттаа(1, а)"#
        );
        let start = rt.start(&source);
        assert!(
            start.contains(r#""asset":"png_2222222222222222""#),
            "{start}"
        );
        for (actor, costume, hero) in [
            (1, 3, false),
            (0, 3, true),
            (1, 1, true),
            (1, 2, true),
            (0, 2, false),
        ] {
            let frame = rt.step(&format!("0 0.04 {actor}"));
            assert!(
                frame.contains(&format!(
                    r#""id":1,"asset":"png_{}","x":78,"y":150"#,
                    costume.to_string().repeat(16)
                )),
                "{frame}"
            );
            assert_eq!(frame.contains(r#""costume":"png_3333333333333333""#), hero);
            let mut scene = rt.game.as_ref().unwrap().scene.lock().unwrap();
            assert!(matches!(
                touching(&mut scene, &[Value::Int(1)]),
                Ok(Value::Bool(true))
            ));
            scene.world.move_by(-1.0, 0.0);
            assert!(matches!(
                touching(&mut scene, &[Value::Int(1)]),
                Ok(Value::Bool(false))
            ));
            scene.world.move_by(1.0, 0.0);
        }
        rt.stop();
        assert_eq!(rt.start(&source), start);
    }

    #[test]
    fn demo_opens_in_place_exactly_500ms_after_contact_and_stop_discards_wait() {
        let mut rt = StudioRuntime::default();
        let source = include_str!("../../../../examples/game/door-costumes.taas");
        let closed = rt.start(source);
        let at = |frame: &str, n: u8| {
            assert!(
                frame.contains(&format!(
                    r#""id":2,"asset":"png_ba0ecb70fea0160{n}","x":326,"y":188"#
                )),
                "{frame}"
            );
        };
        at(&closed, 1);
        for _ in 0..26 {
            at(&rt.step("2 0.04"), 1);
        }
        let contact = rt.step("2 0.04");
        at(&contact, 2);
        assert!(contact.contains(r#""x":182,"y":194"#) && contact.contains(r#""hidden":true"#));
        at(&rt.step("0 0.25"), 2);
        at(&rt.step("0 0.249"), 2);
        at(&rt.step("0 0.001"), 3);
        assert_eq!(rt.start(source), closed);
        for _ in 0..27 {
            rt.step("2 0.04");
        }
        rt.stop();
        assert!(rt.step("0 0.2").contains(r#""ok":false"#));
        assert_eq!(rt.start(source), closed);
    }

    #[test]
    fn missing_initial_is_last_and_legacy_single_look_still_works() {
        let mut rt = StudioRuntime::default();
        let source = r#"киллэр "игра" о курдук
о.спрайт(1, "default", 100, 100)
о.добавить_костюм(1, "png_1111111111111111")
үлэ а() { о.следующий_костюм() }
үлэ б() { о.надеть(1); о.следующий_костюм() }
о.при_клике(1, а)
о.при_старте(0, б)"#;
        let first = rt.start(source);
        assert!(first.contains(r#""asset":"default""#), "{first}");
        assert!(rt
            .step("0 0.01 1")
            .contains(r#""asset":"png_1111111111111111""#));
        assert_eq!(rt.step("0 0.01 1"), first);
    }

    #[test]
    fn fox_click_uses_normal_costume_calls_and_does_not_change_background_rules() {
        let mut rt = StudioRuntime::default();
        let source = r#"киллэр "оонньуу" о курдук
о.сцена(210, 150)
о.ойуу("fox")
о.ойуу_эп(0, "fox")
о.ойуу_эп(0, "snowfox")
үлэ а() { о.кэлэр_ойуу() }
о.баттаа(0, а)"#;
        let first = rt.start(source);
        assert!(first.contains(r#""costume":"fox""#), "{first}");
        let next = rt.step("0 0.04 0");
        assert!(next.contains(r#""costume":"snowfox""#), "{next}");
        assert_eq!(rt.step("0 0.04 0"), first);
        rt.stop();
        assert_eq!(rt.start(source), first);
        for rejected in [
            r#"о.фон("fox")"#,
            r#"о.ойуу("fox.png")"#,
            r#"о.ойуу("../fox")"#,
        ] {
            let frame = rt.start(&format!("киллэр \"оонньуу\" о курдук\n{rejected}"));
            assert!(frame.contains(r#""ok":false"#), "{frame}");
        }
    }

    #[test]
    fn reject_invalid_owner_slot_asset_and_late_registration() {
        let mut rt = StudioRuntime::default();
        for bad in [
            r#"о.ойуу_эп(2, "default")"#,
            r#"о.ойуу_эп(17, "default")"#,
            r#"о.ойуу_эп(1, "demo.png")"#,
            "о.ойуу_тал(1)",
            "о.кэлэр_ойуу()",
            "о.аныгы_ойуу()",
            r#"үлэ а() { о.ойуу_эп(1, "default") }; о.саҕалаа(1, а)"#,
            "үлэ а() { о.ойуу_тал(0) }; о.саҕалаа(1, а)",
            "үлэ а() { о.ойуу_тал(1.5) }; о.саҕалаа(1, а)",
            "үлэ а() { о.ойуу_тал(4) }; о.саҕалаа(1, а)",
            r#"о.ойуу_эп(1, "png_4444444444444444")
о.ойуу_эп(1, "png_5555555555555555")"#,
        ] {
            let error = rt.start(&format!("{BASE}{bad}"));
            assert!(error.contains(r#""ok":false"#), "{bad}: {error}");
        }
        assert!(rt.start(BASE).contains(r#""ok":true"#));
    }
}
