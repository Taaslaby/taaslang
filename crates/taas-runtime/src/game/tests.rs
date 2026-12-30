//! End-to-end tests of the object core through the same API Studio uses.
use crate::HostRuntime;

const GAME: &str = "киллэр \"оонньуу\" о курдук\n";

fn ok(frame: &str) {
    assert!(frame.contains(r#""ok":true"#), "{frame}");
}

fn bad(frame: &str) {
    assert!(frame.contains(r#""ok":false"#), "{frame}");
}

/// (x, y, vy) of one object, read from the live scene.
fn state(rt: &HostRuntime, id: u32) -> Option<(f64, f64, f64)> {
    let scene = rt.game.as_ref()?.scene.lock().ok()?;
    let o = scene.objects.get(id)?;
    Some((o.body.x, o.body.y, o.body.vy))
}

fn count(frame: &str) -> usize {
    frame.matches(r#""shape":"#).count()
}

#[test]
fn an_empty_program_has_no_hidden_player_coins_or_level() {
    let mut rt = HostRuntime::default();
    let frame = rt.start(GAME);
    ok(&frame);
    assert!(
        frame.contains(r#""has_loop":false,"world":{"width":420,"height":300},"camera":{"x":0,"y":0,"width":420,"height":300},"objects":[]"#),
        "{frame}"
    );
    for removed in [
        "о.таас(1, 2)",
        "о.монета(1, 2)",
        "о.сцена(1, 2)",
        "о.кураанах()",
        "о.ахсаан()",
    ] {
        bad(&rt.start(&format!("{GAME}{removed}")));
    }
}

#[test]
fn every_object_is_the_same_kind_and_commands_need_an_owner() {
    let mut rt = HostRuntime::default();
    let src = format!(
        "{GAME}о.спрайт(1, \"fox\", 50, 150)\nо.спрайт(2, \"coin\", 300, 150)\nүлэ а(dt) {{ о.хамсат(10, 0) }}\nо.кадр(2, а)"
    );
    let frame = rt.start(&src);
    ok(&frame);
    assert_eq!(count(&frame), 2);
    assert!(
        frame.contains(
            r#""id":1,"shape":"sprite","costume":"fox","x":50,"y":150,"w":32,"h":32,"visible":true"#
        ),
        "{frame}"
    );
    ok(&rt.step("0 0.04"));
    assert_eq!(state(&rt, 2).unwrap().0, 310.0);
    for unowned in [
        "о.хамсат(1, 0)",
        "о.x()",
        "о.бу()",
        "үлэ а(dt) { о.хамсат(1, 0) }\nо.кадр(0, а)",
    ] {
        let src = format!("{GAME}о.спрайт(1, \"fox\", 50, 150)\n{unowned}");
        let first = rt.start(&src);
        if first.contains(r#""ok":true"#) {
            bad(&rt.step("0 0.04"));
        }
        assert!(HostRuntime::check(&src).contains("actorScope"), "{unowned}");
    }
    // Numbers stay stable and visible in the frame; 0 is the stage, not an object.
    for wrong in [
        "о.спрайт(0, \"fox\", 50, 50)",
        "о.спрайт(1000, \"fox\", 50, 50)",
        "о.спрайт(1, \"fox\", 5, 50)",
    ] {
        bad(&rt.start(&format!("{GAME}{wrong}")));
    }
}

#[test]
fn handles_read_and_write_built_in_and_custom_properties() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.спрайт(1, "fox", 50, 150)
баар лиса = о.объект(1)
лиса.x = 100
лиса.очко = 2
лиса.очко += 3
суруй(лиса.x, лиса.y, лиса.очко, лиса.номер, лиса.ойуу, лиса.көстөр, лиса == о.объект(1))
лиса.ойуу = "snowfox"
лиса.көстөр = сыыһа
суруй(лиса.ойуу, лиса.көстөр, лиса)"#
    );
    let frame = rt.start(&src);
    ok(&frame);
    assert!(
        frame.contains(r#""output":["100 150 5 1 fox сөп сөп","snowfox сыыһа <объект №1>"]"#),
        "{frame}"
    );
    for wrong in [
        "лиса.нету",
        "лиса.номер = 3",
        "лиса.x = 5000",
        "лиса.көстөр = 1",
        "о.объект(7)",
    ] {
        bad(&rt.start(&format!(
            "{GAME}о.спрайт(1, \"fox\", 50, 150)\nбаар лиса = о.объект(1)\nсуруй({wrong})"
        )));
    }
}

#[test]
fn clones_copy_everything_get_new_numbers_and_run_their_own_start() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.спрайт(1, "coin", 50, 50)
о.бэлиэ(1, "монета")
баар копия = о.хос_оҥор(1)
копия.x = 100
үлэ саҥа() {{ суруй(т"копия {{о.бу().номер}}") ; о.хамсат(0, 10) }}
о.хос_саҕалаа(1, саҥа)
үлэ кадр(dt) {{ о.хамсат(1, 0) }}
о.кадр(1, кадр)
үлэ клик() {{ баар к = о.хос_оҥор(о.бу()) }}
о.баттаа(1, клик)"#
    );
    let frame = rt.start(&src);
    ok(&frame);
    // The setup copy runs its clone start once the game begins.
    assert!(frame.contains(r#""output":["копия 1000"]"#), "{frame}");
    assert!(
        frame.contains(r#""id":1000,"shape":"sprite","costume":"coin","x":100,"y":60"#),
        "{frame}"
    );
    assert!(frame.contains(r#""origin":1,"tags":["монета"]"#), "{frame}");
    let step = rt.step("0 0.04 1000");
    // The copy has the frame handler too; a copy of a copy runs the start.
    assert!(step.contains(r#""output":["копия 1001"]"#), "{step}");
    assert_eq!(count(&step), 3);
    assert_eq!(state(&rt, 1000).unwrap().0, 101.0);
    // Created before this step's frame scripts ran: it moves from the next step.
    assert_eq!(state(&rt, 1001).unwrap(), (100.0, 70.0, 0.0));
}

#[test]
fn deleting_stops_scripts_cancels_waits_and_frees_contacts() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.спрайт(1, "fox", 60, 150)
о.спрайт(2, "coin", 100, 150)
о.бэлиэ(2, "монета")
үлэ кадр(dt) {{ о.хамсат(10, 0) }}
о.кадр(1, кадр)
үлэ булла() {{ о.сот(о.атына()); суруй("хом") }}
о.таарыйдаҕына(1, "монета", булла)
үлэ ыраах() {{ о.күүт(0.05); суруй("ситтэ") }}
о.саҕалаа(2, ыраах)
үлэ бэйэтин() {{ о.сот(о.бу()); суруй("бу суох буолуохтаах") }}
о.баттаа(1, бэйэтин)"#
    );
    ok(&rt.start(&src));
    let mut output = String::new();
    for _ in 0..3 {
        output.push_str(&rt.step("0 0.04"));
    }
    assert_eq!(output.matches("хом").count(), 1, "{output}");
    assert!(!output.contains("ситтэ"), "{output}");
    assert!(state(&rt, 2).is_none());
    let gone = rt.step("0 0.04 1");
    ok(&gone);
    assert!(!gone.contains("бу суох") && count(&gone) == 0, "{gone}");
    bad(&rt.start(&format!(
        "{GAME}о.спрайт(1, \"fox\", 50, 150)\nо.сот(1)\nо.сот(1)"
    )));
}

#[test]
fn contacts_by_tag_fire_once_per_entry_and_see_the_other_object() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.спрайт(1, "fox", 100, 150)
о.спрайт(2, "default", 131, 150)
о.бэлиэ(2, "агас")
о.спрайт(3, "default", 100, 181)
о.бэлиэ(3, "агас")
үлэ таарыйда() {{ суруй(о.атына().номер, о.таарыйар("агас"), о.таарыйсаллар(2, 1)) }}
о.таарыйдаҕына(1, "агас", таарыйда)
үлэ кадр(dt) {{ о.хамсат(0, 0) }}
о.кадр(1, кадр)"#
    );
    ok(&rt.start(&src));
    let first = rt.step("0 0.04");
    assert!(
        first.contains(r#""output":["2 сөп сөп","3 сөп сөп"]"#),
        "{first}"
    );
    assert!(rt.step("0 0.04").contains(r#""output":[]"#));
    for wrong in [
        "о.таарыйдаҕына(1, 1, а)",
        "о.таарыйдаҕына(0, 1, а)",
        "о.таарыйдаҕына(1, \"\", а)",
        "о.таарыйдаҕына(1, 9, а)\nо.таарыйдаҕына(1, 9, а)",
        "о.таарыйдаҕына(5, 1, а)",
    ] {
        bad(&rt.start(&format!(
            "{GAME}о.спрайт(1, \"fox\", 50, 50)\nүлэ а() {{}}\n{wrong}"
        )));
    }
}

#[test]
fn physics_platforms_and_teleports_follow_one_rule_for_all_bodies() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}баар п = о.платформа(100, 200, 100, 20)
о.спрайт(1, "fox", 150, 100)
о.рамка(1, 24, 24)
о.физика(1, 900)
о.спрайт(2, "default", 300, 100)
үлэ клик() {{ о.тур(150, 210) }}
о.баттаа(1, клик)
үлэ сыҕарыт() {{ п.x = 260 }}
о.баттаа(2, сыҕарыт)"#
    );
    let frame = rt.start(&src);
    ok(&frame);
    assert!(
        frame.contains(r#""shape":"rect","costume":"platform","x":150,"y":210,"w":100,"h":20"#),
        "{frame}"
    );
    assert!(frame.contains(r#""tags":["платформа"]"#), "{frame}");
    for _ in 0..8 {
        ok(&rt.step("0 0.25"));
    }
    assert_eq!(state(&rt, 1).unwrap(), (150.0, 188.0, 0.0));
    assert_eq!(state(&rt, 2).unwrap(), (300.0, 100.0, 0.0));
    let refused = rt.step("0 0.04 1");
    bad(&refused);
    assert!(refused.contains("платформы"), "{refused}");
    // A platform is an ordinary object: moving it drops the body standing on it.
    ok(&rt.start(&src));
    for _ in 0..8 {
        ok(&rt.step("0 0.25"));
    }
    ok(&rt.step("0 0.04 2"));
    for _ in 0..4 {
        ok(&rt.step("0 0.25"));
    }
    assert_eq!(state(&rt, 1).unwrap().1, 288.0);
}

#[test]
fn horizontal_velocity_solid_walls_and_jumps_work_without_special_cases() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.платформа(300, 0, 20, 300)
о.спрайт(1, "fox", 100, 150)
о.кытаанах(1)
баар лиса = о.объект(1)
лиса.vx = 200
о.спрайт(2, "fox", 50, 284)
о.физика(2, 900)
үлэ ыстаа(dt) {{ өскөтүн о.сиргэ_дуо() буоллаҕына {{ о.ыстан(300) }} }}
о.кадр(2, ыстаа)"#
    );
    ok(&rt.start(&src));
    for _ in 0..8 {
        ok(&rt.step("0 0.25"));
    }
    assert_eq!(state(&rt, 1).unwrap(), (284.0, 150.0, 0.0));
    ok(&rt.step("0 0.1"));
    assert!(state(&rt, 2).unwrap().1 < 284.0);
    bad(&rt.start(&format!(
        "{GAME}о.спрайт(1, \"fox\", 50, 50)\nүлэ а() {{ о.ыстан(100) }}\nо.саҕалаа(1, а)"
    )));
}

#[test]
fn queries_count_and_nearest_by_tag_and_camera_follows_any_object() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.эйгэ(1280, 480)
о.спрайт(1, "fox", 1000, 300)
о.спрайт(2, "coin", 900, 300)
о.спрайт(3, "coin", 1050, 300)
о.бэлиэ(2, "монета")
о.бэлиэ(3, "монета")
о.камера_батыс(1)
үлэ а() {{ суруй(о.ахсаана("монета"), о.чугас("монета").номер, о.чугас("суох_метка")); о.камера_батыс(0) }}
о.саҕалаа(1, а)
үлэ кадр(dt) {{ о.хамсат(-100, 0) }}
о.кадр(1, кадр)"#
    );
    let frame = rt.start(&src);
    ok(&frame);
    assert!(frame.contains(r#""output":["2 3 суох"]"#), "{frame}");
    // Following stopped in the start handler: the camera keeps its place.
    assert!(frame.contains(r#""camera":{"x":0,"y":0,"#), "{frame}");
    let src = src.replace("; о.камера_батыс(0)", "");
    let frame = rt.start(&src);
    assert!(
        frame.contains(r#""camera":{"x":790,"y":150,"width":420,"height":300}"#),
        "{frame}"
    );
    let next = rt.step("0 0.04");
    assert!(next.contains(r#""camera":{"x":690,"#), "{next}");
    bad(&rt.start(&format!("{GAME}о.камера_батыс(4)")));
    bad(&rt.start(&format!(
        "{GAME}о.спрайт(1, \"fox\", 1000, 100)\nо.эйгэ(500, 300)"
    )));
}

#[test]
fn keys_pointer_messages_waits_and_stage_events_share_one_scheduler() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.спрайт(1, "fox", 50, 150)
үлэ сцена(dt) {{
    өскөтүн о.баттаммыт("Space") буоллаҕына {{ о.ыыт("бар") }}
    өскөтүн о.ыйынньык_баттаммыт() буоллаҕына {{ суруй(о.ыйынньык_x()) }}
}}
о.кадр(0, сцена)
үлэ бар() {{ о.хамсат(5, 0); о.күүт(0.08); о.хамсат(5, 0) }}
о.ыл(1, "бар", бар)
үлэ мэник() {{ суруй("сцена ылла") }}
о.ыл(0, "бар", мэник)"#
    );
    ok(&rt.start(&src));
    let pressed = rt.step("16 0.04");
    assert!(pressed.contains(r#""output":["сцена ылла"]"#), "{pressed}");
    assert_eq!(state(&rt, 1).unwrap().0, 55.0);
    ok(&rt.step("0 0.08"));
    assert_eq!(state(&rt, 1).unwrap().0, 60.0);
    assert!(rt
        .step("0 0.04 p=12.5,40,1")
        .contains(r#""output":["12.5"]"#));
    bad(&rt.step("0 0.04 p=1,2"));
    bad(&rt.start(&format!("{GAME}үлэ а() {{}}\nо.баттаа(0, а)")));
}

#[test]
fn all_game_examples_start_and_the_coin_routes_finish() {
    let mut rt = HostRuntime::default();
    for (name, src) in [
        (
            "coins",
            include_str!("../../../../examples/game/coins.taas"),
        ),
        ("jump", include_str!("../../../../examples/game/jump.taas")),
        (
            "world",
            include_str!("../../../../examples/game/world.taas"),
        ),
        (
            "platformer",
            include_str!("../../../../examples/game/platformer.taas"),
        ),
        (
            "fox-tree",
            include_str!("../../../../examples/game/fox-tree.taas"),
        ),
        (
            "two-bodies",
            include_str!("../../../../examples/game/two-bodies.taas"),
        ),
        (
            "two-foxes",
            include_str!("../../../../examples/game/two-foxes.taas"),
        ),
        (
            "two-players",
            include_str!("../../../../examples/game/two-players.taas"),
        ),
        (
            "door-costumes",
            include_str!("../../../../examples/game/door-costumes.taas"),
        ),
        (
            "clones",
            include_str!("../../../../examples/game/clones.taas"),
        ),
        (
            "levels",
            include_str!("../../../../examples/game/levels.taas"),
        ),
    ] {
        let frame = rt.start(src);
        assert!(frame.contains(r#""ok":true"#), "{name}: {frame}");
        for _ in 0..20 {
            assert!(rt.step("0 0.04").contains(r#""ok":true"#), "{name}");
        }
    }
    // Coins: walk the classic route, every coin is a deleted object.
    let mut frame = rt.start(include_str!("../../../../examples/game/coins.taas"));
    for (mask, frames) in [
        (2, 10),
        (4, 7),
        (2, 5),
        (8, 7),
        (2, 6),
        (8, 5),
        (2, 4),
        (4, 9),
    ] {
        for _ in 0..frames {
            frame = rt.step(&format!("{mask} 0.08"));
        }
    }
    assert!(
        frame.contains("Бары монеталар хомулуннулар!") && count(&frame) == 1,
        "{frame}"
    );
}

#[test]
fn fox_tree_changes_costume_once_at_the_inclusive_edge() {
    let mut rt = HostRuntime::default();
    let demo = include_str!("../../../../examples/game/fox-tree.taas");
    ok(&rt.start(demo));
    let mut frame = String::new();
    for _ in 0..30 {
        frame = rt.step("2 0.04");
    }
    assert!(
        frame.contains(r#""id":1,"shape":"sprite","costume":"snowfox","x":216"#),
        "{frame}"
    );
    for _ in 0..5 {
        frame = rt.step("2 0.04");
    }
    assert!(frame.contains(r#""costume":"snowfox","x":216"#), "{frame}");
    assert!(rt.step("1 0.04").contains(r#""costume":"snowfox","x":212"#));
    assert!(rt.step("2 0.04").contains(r#""costume":"fox","x":216"#));
}

#[test]
fn solid_bodies_block_and_carry_each_other_in_number_order() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.спрайт(1, "default", 100, 284)
о.кытаанах(1)
о.спрайт(2, "fox", 100, 100)
о.физика(2, 900)
о.кытаанах(2)
о.спрайт(3, "fox", 40, 284)
о.кытаанах(3)
үлэ бар(dt) {{ о.хамсат(10, 0) }}
о.кадр(3, бар)
үлэ кадр(dt) {{ суруй(о.сиргэ_дуо()) }}
о.кадр(2, кадр)"#
    );
    ok(&rt.start(&src));
    let mut frame = String::new();
    for _ in 0..8 {
        frame = rt.step("0 0.25");
    }
    // №2 stands on top of the solid №1; №3 walks into №1 and stops at its side.
    assert_eq!(state(&rt, 2).unwrap(), (100.0, 252.0, 0.0));
    assert_eq!(state(&rt, 3).unwrap().0, 68.0);
    assert!(frame.contains(r#""output":["сөп"]"#), "{frame}");
    // A hidden solid is not an obstacle.
    let hidden = src
        .replace(
            "о.кадр(2, кадр)",
            "о.кадр(2, кадр)\nүлэ кис() {{ о.кистээ() }}\nо.саҕалаа(1, кис)",
        )
        .replace("{{", "{")
        .replace("}}", "}");
    ok(&rt.start(&hidden));
    for _ in 0..8 {
        rt.step("0 0.25");
    }
    // №3 walks through where the hidden box stands; №2 now rides on №3.
    assert_eq!(state(&rt, 3).unwrap().0, 120.0);
    assert_eq!(state(&rt, 2).unwrap().1, 252.0);
}

#[test]
fn children_follow_rotate_and_scale_with_the_parent_and_copy_and_delete_as_a_subtree() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.спрайт(1, "default", 100, 150)
о.спрайт(2, "coin", 140, 150)
о.аат(2, "Башня")
о.спрайт(3, "coin", 160, 150)
о.ийэ(2, 1)
о.ийэ(3, 2)
үлэ бар(dt) {{ о.хамсат(10, 0) }}
о.кадр(1, бар)
үлэ клик() {{
    о.эргит(90)
    суруй(о.бул(о.бу(), "Башня").номер, уһуна(о.бу().оҕолоро))
    баар копия = о.хос_оҥор(о.бу())
    суруй(уһуна(копия.оҕолоро), копия.оҕолоро[0].ийэтэ == копия)
}}
о.баттаа(1, клик)"#
    );
    let frame = rt.start(&src);
    ok(&frame);
    assert!(
        frame.contains(r#""id":3,"shape":"sprite","costume":"coin","x":160,"y":150"#),
        "{frame}"
    );
    assert!(frame.contains(r#""parent":2"#), "{frame}");
    ok(&rt.step("0 0.04"));
    assert_eq!(state(&rt, 3).unwrap().0, 170.0);
    // A quarter turn swings the children below the parent.
    let turned = rt.step("0 0.04 1");
    assert!(turned.contains(r#""output":["2 1","1 сөп"]"#), "{turned}");
    let (x, y, _) = state(&rt, 3).unwrap();
    assert!(
        (x - 120.0).abs() < 1e-6 && (y - 210.0).abs() < 1e-6,
        "{x} {y}"
    );
    assert_eq!(count(&turned), 6);
    // Deleting the parent removes the whole subtree.
    let del = format!("{GAME}о.спрайт(1, \"default\", 100, 150)\nо.спрайт(2, \"coin\", 140, 150)\nо.ийэ(2, 1)\nо.сот(1)");
    let gone = rt.start(&del);
    assert!(gone.contains(r#""objects":[]"#), "{gone}");
    bad(&rt.start(&format!("{GAME}о.спрайт(1, \"default\", 100, 150)\nо.спрайт(2, \"coin\", 140, 150)\nо.ийэ(1, 2)\nо.ийэ(2, 1)")));
}

#[test]
fn a_template_is_inert_and_its_copies_come_alive_with_children_and_events() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.спрайт(1, "fox", 60, 150)
о.спрайт(2, "coin", 200, 50)
о.спрайт(3, "coin", 210, 50)
о.ийэ(3, 2)
о.физика(2, 900)
о.бэлиэ(2, "монета")
о.халыып(2)
үлэ кадр(dt) {{ о.хамсат(0, 1) }}
о.кадр(2, кадр)
үлэ саҕа() {{ суруй("халыып үлэлээтэ") }}
о.саҕалаа(2, саҕа)
үлэ саҥа() {{ суруй(т"тыыннаах {{о.бу().номер}}") }}
о.хос_саҕалаа(2, саҥа)
үлэ ыл() {{ суруй("тиийдэ") }}
о.ыл(2, "кэл", ыл)
үлэ баттаа() {{ баар к = о.хос_оҥор(2) ; к.x = 60 ; к.y = 150 ; о.ыыт("кэл") }}
о.баттаа(1, баттаа)
үлэ таарыйда() {{ суруй("таарыйда") }}
о.таарыйдаҕына(1, "монета", таарыйда)"#
    );
    let frame = rt.start(&src);
    ok(&frame);
    assert!(!frame.contains("халыып үлэлээтэ"), "{frame}");
    // Template and its child are hidden in the frame and do not fall.
    assert!(frame.contains(r#""id":2,"shape":"sprite","costume":"coin","x":200,"y":50,"w":32,"h":32,"visible":false"#), "{frame}");
    assert!(frame.contains(r#""id":3,"shape":"sprite","costume":"coin","x":210,"y":50,"w":32,"h":32,"visible":false"#), "{frame}");
    let step = rt.step("0 0.1");
    assert!(!step.contains("таарыйда"), "{step}");
    assert_eq!(state(&rt, 2).unwrap(), (200.0, 50.0, 0.0));
    // A click makes a live copy of the whole subtree that falls, runs, hears and touches.
    let step = rt.step("0 0.04 1");
    assert!(step.contains("тыыннаах 1000"), "{step}");
    assert!(step.contains("тиийдэ"), "{step}");
    assert!(
        step.contains(r#""id":1000,"#) && step.contains(r#""id":1001,"#),
        "{step}"
    );
    let later = rt.step("0 0.04");
    assert_eq!(
        (step.clone() + &later).matches("таарыйда").count(),
        1,
        "{step}{later}"
    );
    assert!(
        later.contains(r#""id":1000,"shape":"sprite","costume":"coin""#),
        "{later}"
    );
    assert!(state(&rt, 1000).unwrap().1 > 150.0);
    assert_eq!(state(&rt, 2).unwrap(), (200.0, 50.0, 0.0));
}

#[test]
fn media_frames_follow_game_time_and_sound_is_a_one_frame_event() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.спрайт(1, "fox", 70, 50)
о.спрайт(2, "coin", 130, 50)
о.кадр_анимации("anim_1122334455667788", "png_0000111122223333", 80, 0)
о.кадр_анимации("anim_1122334455667788", "png_aaaabbbbccccdddd", 40, 0)
үлэ а() {{
    о.тыас("wav_0123456789abcdef")
    о.анимация("anim_1122334455667788")
}}
о.саҕалаа(1, а)
үлэ б() {{ о.стоп_анимации() }}
о.баттаа(1, б)"#
    );
    let first = rt.start(&src);
    ok(&first);
    assert!(
        first.contains(r#""costume":"png_0000111122223333""#),
        "{first}"
    );
    assert!(first.contains(r#""sounds":["wav_0123456789abcdef"]"#));
    assert!(first.contains(r#""costume":"coin""#));
    let frame = rt.step("0 0.04");
    assert!(frame.contains(r#""index":0,"playing":true"#) && !frame.contains("sounds"));
    let frame = rt.step("0 0.04");
    assert!(
        frame.contains(r#""costume":"png_aaaabbbbccccdddd""#),
        "{frame}"
    );
    assert!(frame.contains(r#""index":1,"playing":true"#));
    assert!(rt.step("0 0.04").contains(r#""index":1,"playing":false"#));
    assert!(rt.step("0 0.2").contains(r#""index":1,"playing":false"#));
    assert!(rt.step("0 0.04 1").contains(r#""costume":"fox""#));
    assert_eq!(state(&rt, 1).unwrap(), (70.0, 50.0, 0.0));
    ok(&rt.stop());
    let looped = src
        .replace(", 80, 0)", ", 80, 1)")
        .replace(", 40, 0)", ", 40, 1)");
    ok(&rt.start(&looped));
    assert!(rt.step("0 0.2").contains(r#""index":1,"playing":true"#));
    assert!(rt.step("0 0.04").contains(r#""index":0,"playing":true"#));
    // A normal costume change overrides animation on that object only.
    ok(&rt.start(&src.replace("стоп_анимации()", "ойуу_тал(\"fox\")")));
    let bare = rt.step("0 0.04 1");
    assert!(!bare.contains("animation") && bare.contains(r#""costume":"fox""#));
}

#[test]
fn hud_panel_and_style_persist_across_button_updates() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r##"{GAME}о.худ_панель("box", 20, 180, 380, 100, "#141419")
о.худ_стиль("box", "#141419", "#efebe1", 12, 14, 2, 85, "glass")
үлэ к() {{ о.суруй("ok") }}
о.худ_кнопка("go", "Вперёд", 40, 220, 140, 44, к)
о.худ_стиль("go", "#eab64d", "#111116", 14, 15, 2, 100, "pixel")"##
    );
    let first = rt.start(&src);
    ok(&first);
    assert!(first.contains(r#""kind":"panel""#), "{first}");
    assert!(first.contains(r#""style":"glass""#), "{first}");
    assert!(first.contains(r#""style":"pixel""#), "{first}");
    assert!(first.contains(r##""bg":"#eab64d""##), "{first}");
    assert!(first.contains(r##""fg":"#111116""##), "{first}");
    assert!(first.contains(r#""radius":14"#), "{first}");
    assert!(first.contains(r#""font":15"#), "{first}");
    let clicked = rt.step("0 0.016 h=go");
    ok(&clicked);
    assert!(clicked.contains(r#""text":"ok""#), "{clicked}");
    bad(&rt.start(&format!(
        r##"{GAME}о.худ_стиль("go", "#ffffff", "#000000", 8, 12, 1, 100, "nope")"##
    )));
}

#[test]
fn animation_controls_restart_speed_frame_and_queries() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.кадр_анимации("anim_1122334455667788", "png_0000111122223333", 100, 0)
о.кадр_анимации("anim_1122334455667788", "png_aaaabbbbccccdddd", 100, 0)
о.спрайт(1, "fox", 80, 80)
үлэ старт() {{
    о.анимация_түргэнэ(200)
    о.анимация("anim_1122334455667788")
    о.суруй(о.билиҥҥи_анимация())
}}
о.саҕалаа(1, старт)
үлэ кадр(dt) {{
    өскөтүн о.баттаммыт("Space") буоллаҕына {{
        о.анимация_саҥаттан("anim_1122334455667788")
    }}
    өскөтүн о.баттаммыт("Right") буоллаҕына {{
        о.анимация_кадр(2)
    }}
    өскөтүн о.анимация_барар() буоллаҕына {{
        о.суруй(т"{{о.анимация_нүөмэрэ()}}")
    }}
}}
о.кадр(1, кадр)"#
    );
    let first = rt.start(&src);
    ok(&first);
    assert!(
        first.contains(r#""text":"anim_1122334455667788""#),
        "{first}"
    );
    // At 200% speed, 0.05s advances 100ms → moves to frame 2 (index 1).
    let f1 = rt.step("0 0.05");
    assert!(f1.contains(r#""index":1,"playing":true"#), "{f1}");
    // Another 0.05s finishes the non-looping clip.
    let f2 = rt.step("0 0.05");
    assert!(f2.contains(r#""index":1,"playing":false"#), "{f2}");
    // Press Space (bit 16) → restart from frame 1!
    let f3 = rt.step("16 0.01");
    assert!(f3.contains(r#""index":0,"playing":true"#), "{f3}");
    // Press Right (bit 2) → jump directly to frame 2!
    let f4 = rt.step("2 0.01");
    assert!(f4.contains(r#""index":1,"playing":true"#), "{f4}");
}

#[test]
fn media_rejects_bad_ids_limits_duration_and_wrong_scope() {
    let mut rt = HostRuntime::default();
    let valid = r#"о.кадр_анимации("anim_1122334455667788", "png_0000111122223333", 80, 0)"#;
    for invalid in [
        valid.replace("png_", "wav_"),
        valid.replace("anim_", "png_"),
        valid.replace("80,", "29,"),
        valid.replace("80,", "5001,"),
        valid.replace("80,", "30.5,"),
        valid.replace(", 0)", ", 2)"),
        format!("{valid}\n{}", valid.replace(", 0)", ", 1)")),
        format!("{valid}\n").repeat(65),
        r#"о.тыас("file.wav")"#.to_owned(),
        r#"о.тыас("wav_0123456789abcdeg")"#.to_owned(),
        r#"о.анимация("anim_1122334455667788")"#.to_owned(),
    ] {
        bad(&rt.start(&format!("{GAME}{invalid}")));
    }
    let missing = format!(
        "{GAME}о.спрайт(1, \"fox\", 50, 50)\nүлэ а() {{ о.анимация(\"anim_1122334455667788\") }}\nо.саҕалаа(1, а)"
    );
    let error = rt.start(&missing);
    bad(&error);
    assert!(error.contains("анимацию проекта"), "{error}");
    let sounds = "о.тыас(\"wav_0123456789abcdef\")\n".repeat(12);
    let frame = rt.start(&format!("{GAME}{sounds}"));
    ok(&frame);
    assert_eq!(frame.matches("wav_0123456789abcdef").count(), 8);
}

#[test]
fn debug_reports_only_calls_executed_in_this_frame_and_keeps_real_owners() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}о.спрайт(1, "fox", 100, 150)
о.спрайт(2, "coin", 250, 150)
үлэ а(dt) {{
    өскөтүн о.баттаммыт("Space") буоллаҕына {{
        о.кистээ()
    }}
    о.хамсат(5, 0)
    о.күүт(0.08)
    о.хамсат(2, 0)
}}
о.кадр(2, а)"#
    );
    let initial = rt.debug_start(&src);
    ok(&initial);
    assert!(initial.contains(r#""trace":["#), "{initial}");
    assert!(!initial.contains("taas_sprite_frame"));
    let next = rt.step("0 0.04");
    ok(&next);
    assert!(
        next.contains(r#""owner":2,"line":8,"block":"taas_game_move""#),
        "{next}"
    );
    assert!(!next.contains("taas_sprite_hide"));
    assert!(rt.step("0 0.04").contains(r#""trace":[]"#));
    let resumed = rt.step("0 0.04");
    assert!(
        resumed.contains(r#""owner":2,"line":10,"block":"taas_game_move""#),
        "{resumed}"
    );
    assert_eq!(state(&rt, 2).unwrap().0, 257.0);
    ok(&rt.stop());
    let normal = rt.start(&src);
    assert!(!normal.contains("trace"));
    assert!(!rt.step("0 0.04").contains("trace"));
    let many = "о.тыас(\"монета\")\n".repeat(100);
    let traced = rt.debug_start(&format!("{GAME}{many}"));
    ok(&traced);
    assert!(traced.contains(r#""omitted":36"#));
    assert_eq!(traced.matches("taas_game_sound").count(), 64);

    let with_vars = format!(
        r#"{GAME}баар очко = 10
о.спрайт(1, "fox", 50, 50)
үлэ шаг(dt) {{ очко += 5 }}
о.кадр(1, шаг)"#
    );
    let v0 = rt.debug_start(&with_vars);
    ok(&v0);
    assert!(
        v0.contains(r#""vars":[{"name":"очко","value":"10"}]"#),
        "{v0}"
    );
    let v1 = rt.step("0 0.04");
    ok(&v1);
    assert!(
        v1.contains(r#""vars":[{"name":"очко","value":"15"}]"#),
        "{v1}"
    );
    ok(&rt.stop());
    assert!(!rt.start(&with_vars).contains(r#""vars""#));
}

#[test]
fn hud_buttons_bars_text_speech_and_scenes_work_end_to_end() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r#"{GAME}баар очко = 0

үлэ кн_старт() {{
    очко = 10
    о.сцена_көс("Таһым 1")
}}

үлэ сцена_меню() {{
    о.худ_суруй("title", "Саһыл оонньуута", 110, 60)
    о.худ_кнопка("play", "Оонньоо!", 130, 140, 160, 40, кн_старт)
}}

үлэ герой_саҕалаа() {{
    о.эт("Айаннаатыбыт!")
}}

үлэ сцена_1() {{
    о.спрайт(1, "fox", 80, 180)
    о.спрайт(2, "default", 80, 230)
    о.рамка(2, 120, 20)
    о.кытаанах(2)
    о.физика(1, 900)
    о.саҕалаа(1, герой_саҕалаа)
    о.худ_суруй("score", "Очко: " + очко, 16, 16)
    о.худ_шкала("hp", 75, 100, 16, 46, 120, "күөх")
}}

о.сцена("Меню", сцена_меню)
о.сцена("Таһым 1", сцена_1)
о.сцена_көс("Меню")
"#
    );
    let menu = rt.start(&src);
    ok(&menu);
    assert!(menu.contains(r#""has_loop":true"#), "{menu}");
    assert!(menu.contains(r#""scene":"Меню""#), "{menu}");
    assert!(menu.contains(r#""kind":"button""#), "{menu}");
    assert!(menu.contains(r#""id":"play""#), "{menu}");

    // Clicking the HUD button switches to "Таһым 1" while preserving global score = 10.
    let level = rt.step("0 0.04 h=play");
    ok(&level);
    assert!(level.contains(r#""scene":"Таһым 1""#), "{level}");
    assert!(level.contains(r#""text":"Очко: 10""#), "{level}");
    assert!(level.contains(r#""kind":"bar""#), "{level}");
    assert!(level.contains(r##""color":"#2e9d68""##), "{level}");
    assert!(level.contains(r#""solid":true"#), "{level}");
    assert!(level.contains(r#""speech":"Айаннаатыбыт!""#), "{level}");

    // Solid object #2 acts as a real platform for physical hero #1.
    let after = rt.step("0 0.2");
    ok(&after);
    assert!(
        state(&rt, 1).unwrap().1 <= 205.0,
        "hero lands on solid object #2"
    );
}

#[test]
fn background_themes_hex_colors_and_png_work_and_validate() {
    let mut rt = HostRuntime::default();
    for theme in ["алаас", "түүн", "куйаар", "хаар", "хаспах"] {
        let f = rt.start(&format!("{GAME}о.фон(\"{theme}\")\n"));
        ok(&f);
        assert!(f.contains(&format!(r#""background":"{theme}""#)), "{f}");
    }
    let hex = rt.start(&format!("{GAME}о.фон(\"#1A2B3C\")\n"));
    ok(&hex);
    assert!(hex.contains(r##""background":"#1a2b3c""##), "{hex}");
    let by_color = rt.start(&format!("{GAME}о.фон_өҥ(\"#0F172A\")\n"));
    ok(&by_color);
    assert!(
        by_color.contains(r##""background":"#0f172a""##),
        "{by_color}"
    );
    let reset = rt.start(&format!("{GAME}о.фон(\"түүн\")\nо.фон(\"default\")\n"));
    ok(&reset);
    assert!(!reset.contains(r#""background""#), "{reset}");
    bad(&rt.start(&format!("{GAME}о.фон(\"unknown_theme\")\n")));
    bad(&rt.start(&format!("{GAME}о.фон(\"#123\")\n")));
    bad(&rt.start(&format!("{GAME}о.фон_өҥ(\"түүн\")\n")));
}

#[test]
fn scratch_extensions_timer_ask_keys_glide_aim_bounce_looks_stop_and_pen_module() {
    let mut rt = HostRuntime::default();
    let src = format!(
        r##"{GAME}киллэр "бөрүө" б курдук
баар аат = ""
баар баттанна = 0
баар дистанция = 0

о.спрайт(1, "fox", 50, 50)
о.спрайт(2, "coin", 150, 50)

үлэ старт() {{
    о.тунуй(40)
    о.үөһэ_таһаар()
    б.өҥ("#ff3366")
    б.халыҥ(4)
    б.түһэр()
    дистанция = о.ырааҕа(2)
    о.эргий_диэки(2)
    о.хардыы(20)
    о.ыйыт("Аатыҥ кимий?")
    аат = о.хоруй()
    о.эт("Дорообо, " + аат)
    о.сыҕарый(200, 100, 0.2)
}}

үлэ кл_e() {{
    баттанна += 1
}}

о.саҕалаа(1, старт)
о.клавиша_баттанна(1, "E", кл_e)
"##
    );
    let f0 = rt.start(&src);
    ok(&f0);
    // Hero walked 20 px from x=50 toward coin at (150,50), drew a pen stroke, set ghost=40, and paused on ask.
    assert!(f0.contains(r#""ghost":40"#), "{f0}");
    assert!(f0.contains(r#""layer":1"#), "{f0}");
    assert!(f0.contains(r#""ask":"Аатыҥ кимий?""#), "{f0}");
    assert!(
        f0.contains(r##""pen":[[50.00,50.00,70.00,50.00,"#ff3366",4.00]]"##),
        "{f0}"
    );

    // Submit answer and press KeyE (bit 9 = 512).
    let f1 = rt.step("512 0.1 a=%D0%90%D0%B9%D1%82%D0%B0%D0%BB");
    ok(&f1);
    assert!(!f1.contains(r#""ask":"#), "{f1}");
    assert!(f1.contains(r#""speech":"Дорообо, Айтал""#), "{f1}");
    // Glide started (0.1s out of 0.2s) and drew additional pen segment.
    let f2 = rt.step("512 0.12");
    ok(&f2);
    let (x, y, _) = state(&rt, 1).unwrap();
    assert!(
        (x - 200.0).abs() < 1.0 && (y - 100.0).abs() < 1.0,
        "glided to ({x}, {y})"
    );

    // Verify timer + reset, edge bounce, and stop-all.
    let src2 = format!(
        r#"{GAME}баар т1 = 0
баар т2 = 0
о.спрайт(1, "fox", 400, 100)
үлэ шаг(dt) {{
    о.хамсат(10, 0)
    о.кытыыттан_тэй()
    т1 = о.таймер()
    өскөтүн т1 >= 0.1 буоллаҕына {{
        о.таймер_ыраастаа()
        т2 = о.таймер()
        о.тохтот()
    }}
}}
о.кадр(1, шаг)
"#
    );
    ok(&rt.start(&src2));
    let s1 = rt.step("0 0.06");
    ok(&s1);
    assert!(!s1.contains(r#""stopped":true"#), "{s1}");
    // Angle should have bounced from 0 to 180 on the right wall.
    assert!(s1.contains(r#""angle":180"#), "{s1}");
    let s2 = rt.step("0 0.06");
    ok(&s2);
    assert!(s2.contains(r#""stopped":true"#), "{s2}");
}

#[test]
fn tilemap_auto_collisions_and_parallax_layers_work_end_to_end() {
    let mut rt = HostRuntime::default();
    // Solid grass floor at row 8 (y = 192..216), solid stone wall at col 8 rows 5..7,
    // decorative water (~) and foliage (f) that must NOT block movement.
    let src = format!(
        r##"{GAME}о.эйгэ(840, 300)
о.камера(420, 300)
о.каарта(24, "2,8:g*10;8,5:s;8,6:s;8,7:s;3,7:~*2;5,7:f")
о.параллакс("хайалар", 0.2, "#4b7288", 62, 85)
о.параллакс("ойуур", 0.5, "#2f6b58", 76, 100)
о.спрайт(1, "fox", 120, 120)
о.рамка(1, 24, 24)
о.физика(1, 900)
үлэ кадр(dt) {{
    өскөтүн о.баттаммыт("Right") буоллаҕына {{ о.хамсат(120 * dt, 0) }}
}}
о.кадр(1, кадр)
"##
    );
    let f0 = rt.start(&src);
    ok(&f0);
    assert!(f0.contains(r#""tiles":{"size":24,"data":""#), "{f0}");
    assert!(
        f0.contains(
            r##""parallax":[{"kind":"хайалар","speed":0.2,"color":"#4b7288","y":62,"opacity":85}"##
        ),
        "{f0}"
    );

    // Hero drops onto the grass tile row 8 (top = 192, hero hh = 12 => y = 180)
    // passing right through decorative water/foliage at row 7.
    for _ in 0..8 {
        ok(&rt.step("0 0.1"));
    }
    let (x0, y0, _) = state(&rt, 1).unwrap();
    assert!(
        (y0 - 180.0).abs() < 0.01,
        "expected hero to land on grass tile top 180, got ({x0}, {y0})"
    );

    // Walk right (bit 1 = Right = 2) into the solid stone wall at col 8 (x = 192, hero hw = 12 => stops at 180).
    for _ in 0..10 {
        ok(&rt.step("2 0.1"));
    }
    let (x1, y1, _) = state(&rt, 1).unwrap();
    assert!(
        (x1 - 180.0).abs() < 0.01 && (y1 - 180.0).abs() < 0.01,
        "expected stop at stone wall x=180, got ({x1}, {y1})"
    );

    // Validation catches bad tile size, bad kind, out-of-bounds, and bad parallax.
    bad(&rt.start(&format!("{GAME}о.каарта(20, \"0,0:g\")\n")));
    bad(&rt.start(&format!("{GAME}о.каарта(24, \"0,0:z\")\n")));
    bad(&rt.start(&format!("{GAME}о.каарта(24, \"99,0:g\")\n")));
    bad(&rt.start(&format!(
        "{GAME}о.параллакс(\"unknown\", 0.2, \"#112233\", 50, 100)\n"
    )));
    bad(&rt.start(&format!(
        "{GAME}о.параллакс(\"хайалар\", 5.0, \"#112233\", 50, 100)\n"
    )));
    bad(&rt.start(&format!(
        "{GAME}о.параллакс(\"хайалар\", 0.2, \"red\", 50, 100)\n"
    )));
}
