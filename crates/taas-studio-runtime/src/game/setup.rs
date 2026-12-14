//! Old Coins programs drive the player directly in their frame callback,
//! without declaring a level or pickups. Preserve that specific convention,
//! not a default scene every time a project uses the game module.
use super::{callback, descriptor, Scene};
use taas_bytecode::{chunk::OpCode, value::Value};
use taas_vm::Vm;

pub(super) fn finish(vm: &Vm, scene: &mut Scene) {
    if scene.explicit_level || scene.scoped() {
        return;
    }
    let Some(tick) = callback(vm) else { return };
    let code = match &tick {
        Value::Closure(closure) => &closure.func.chunk.code,
        Value::Function(function) => &function.chunk.code,
        _ => return,
    };
    // This bounded check runs once before the first frame. Only direct
    // references to the imported game API in the global frame count. A
    // decoration's own о.хамсат, an unrelated object's x or a string in a
    // comment are not game controls. No script is run to infer the layout.
    for pair in code.windows(2) {
        let [OpCode::GetGlobal(alias), OpCode::GetProp(field)] = pair else {
            continue;
        };
        let Some(Value::Module(module)) = vm.get_global(alias) else {
            continue;
        };
        let Some((_, cmd)) = descriptor::bindings(&module.name)
            .and_then(|mut items| items.find(|(name, _)| *name == field))
        else {
            continue;
        };
        match cmd.name {
            "хамсат" | "сыал_dx" | "сыал_dy" => {
                scene.events.hero = true;
                if scene.world.coins.is_empty() {
                    scene.world.seed_classic();
                }
                return;
            }
            "таас" | "ойуу" | "тардыһыы" | "ыстан" | "x" | "y" | "vy" | "сиргэ_дуо" =>
            {
                scene.events.hero = true;
            }
            _ => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use crate::StudioRuntime;
    const GAME: &str = "киллэр \"оонньуу\" о курдук\n";
    const TREE: &str = "о.спрайт(1, \"default\", 210, 150)\n";
    const NONE: &str = r#""0":{"click":false,"hidden":true,"blink":false}"#;

    #[test]
    fn plain_scenery_does_not_create_a_player_or_pickups() {
        let mut rt = StudioRuntime::default();
        for setup in [TREE, "о.фон(\"png_1234567890abcdef\")"] {
            let frame = rt.start(&format!("{GAME}{setup}"));
            assert!(
                frame.contains(r#""goal":0"#) && frame.contains(NONE),
                "{frame}"
            );
            assert!(frame.contains(r#""coins":[]"#));
        }
        // The reserved origin is not an invisible hit box, even from a
        // sprite callback that runs after setup has finished.
        let overlap = r#"о.спрайт(1, "default", 50, 150)
үлэ а() {
    өскөтүн о.таарыйар(0) буоллаҕына {
        о.суруй("hit")
    } атыннык {
        о.суруй("clear")
    }
}
о.саҕалаа(1, а)"#;
        let absent = rt.start(&format!("{GAME}{overlap}"));
        assert!(absent.contains(r#""text":"clear""#), "{absent}");
        let present = rt.start(&format!("{GAME}о.таас(50, 150)\n{overlap}"));
        assert!(present.contains(r#""text":"hit""#), "{present}");

        for tick in ["", "о.суруй(\"о.хамсат(1, 0)\")"] {
            let frame = rt.start(&format!("{GAME}{TREE}үлэ саҕырат(dt) {{ {tick} }}"));
            assert!(
                frame.contains(r#""has_loop":true"#) && frame.contains(NONE),
                "{frame}"
            );
            let next = rt.step("0 0.04");
            assert!(
                next.contains(r#""coins":[]"#) && next.contains(NONE),
                "{next}"
            );
        }
        let click = format!("{GAME}{TREE}үлэ а() {{ о.хамсат(5, 0) }}\nо.баттаа(1, а)");
        assert!(rt.start(&click).contains(NONE));
        let next = rt.step("0 0.04 1");
        assert!(
            next.contains(NONE) && next.contains(r#""x":215,"y":150"#),
            "{next}"
        );
        assert!(rt
            .start(&format!("{GAME}{TREE}о.камера(96, 96)"))
            .contains(r#""camera":{"x":0,"y":0"#));
    }

    #[test]
    fn players_and_pickups_are_independent() {
        let mut rt = StudioRuntime::default();
        for player in [
            "о.таас(50, 150)",
            "о.ойуу(\"fox\")",
            "о.ойуу_эп(0, \"snowfox\")",
            "үлэ а() {}\nо.баттаа(0, а)",
        ] {
            let frame = rt.start(&format!("{GAME}{TREE}{player}"));
            assert!(
                frame.contains(r#""goal":0"#) && !frame.contains(NONE),
                "{frame}"
            );
        }
        let coin = "о.монета(150, 150)\n";
        let frame = rt.start(&format!("{GAME}{TREE}{coin}"));
        assert!(
            frame.contains(NONE) && frame.contains(r#""goal":1"#),
            "{frame}"
        );
        let frame = rt.start(&format!("{GAME}о.таас(55, 55)\n{}", coin.repeat(64)));
        assert!(
            frame.contains(r#""goal":64"#) && !frame.contains(NONE),
            "{frame}"
        );
        let tick = "үлэ саҕырат(dt) { о.хамсат(1, 0) }";
        for (setup, count) in [("", 5), (TREE, 5), ("о.сцена(60, 80)\n", 0), (coin, 1)] {
            let frame = rt.start(&format!("{GAME}{setup}{tick}"));
            assert!(
                frame.contains(&format!(r#""goal":{count},"#)) && !frame.contains(NONE),
                "{frame}"
            );
        }
        let ru = "киллэр \"игра\" и курдук\nүлэ обновить(dt) { и.сдвинуть(1, 0) }";
        assert!(rt.start(ru).contains(r#""goal":5,"#));
    }
}
