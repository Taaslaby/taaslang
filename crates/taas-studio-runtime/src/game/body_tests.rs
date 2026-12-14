use crate::StudioRuntime;
const DEMO: &str = include_str!("../../../../examples/game/two-bodies.taas");
const SETUP: &str = r#"киллэр "оонньуу" о курдук
о.босхо()
о.спрайт(1, "fox", 110, 50)
о.спрайт(2, "snowfox", 310, 50)
"#;

fn ok(out: &str) {
    assert!(out.contains(r#""ok":true"#), "{out}");
}

fn state(rt: &StudioRuntime, id: u8) -> (f64, f64, f64, f64) {
    let scene = rt.game.as_ref().unwrap().scene.lock().unwrap();
    let b = scene.body(id).unwrap();
    (b.x, b.y, b.vy, b.gravity)
}

#[test]
fn enabled_sprite_lands_other_is_stationary_and_a_click_applies_one_impulse() {
    let mut rt = StudioRuntime::default();
    let frame = rt.start(DEMO);
    ok(&frame);
    assert!(
        frame.contains(r#""goal":0"#) && frame.contains(r#""0":{"click":false,"hidden":true"#),
        "{frame}"
    );
    for _ in 0..3 {
        ok(&rt.step("0 0.25"));
    }
    assert_eq!(state(&rt, 1), (116., 209., 0., 900.));
    assert_eq!(state(&rt, 2), (300., 60., 0., 0.));
    // 25 integration slices, one input. An extra click in midair cannot
    // restart the jump. y(t) = 209 - 410*t + 450*t*t.
    for (t, key) in [(0.25, "0 0.25 1"), (0.50, "0 0.25 1")] {
        ok(&rt.step(key));
        let (_, y, vy, _) = state(&rt, 1);
        assert!((y - (209. - 410. * t + 450. * t * t)).abs() < 1e-8);
        assert_eq!(vy, -410. + 900. * t);
    }
    for _ in 0..4 {
        ok(&rt.step("0 0.25"));
        assert_eq!(state(&rt, 2), (300., 60., 0., 0.));
    }
    assert_eq!(state(&rt, 1), (116., 209., 0., 900.));
    rt.stop();
    assert_eq!(rt.start(DEMO), frame);
}

#[test]
fn distinct_gravities_advance_without_any_loop_handlers_or_coin_collection() {
    let mut rt = StudioRuntime::default();
    let src = format!("{SETUP}о.монета(110, 80)\nо.физика(1, 900)\nо.физика(2, 400)");
    let first = rt.start(&src);
    ok(&first);
    assert!(first.contains(r#""has_loop":true"#));
    ok(&rt.step("0 0.20"));
    let expected = [state(&rt, 1), state(&rt, 2)];
    assert!((expected[0].1 - 68.).abs() < 1e-8);
    assert!((expected[1].1 - 58.).abs() < 1e-8);
    assert_eq!((expected[0].2, expected[1].2), (180., 80.));
    ok(&rt.start(&src));
    for _ in 0..8 {
        ok(&rt.step("0 0.025"));
    }
    assert_eq!([state(&rt, 1), state(&rt, 2)], expected);
    for _ in 0..8 {
        let f = rt.step("0 0.25");
        assert!(f.contains(r#""score":0,"goal":1"#), "{f}");
    }
    assert_eq!(state(&rt, 1), (110., 284., 0., 900.));
    assert_eq!(state(&rt, 2), (310., 284., 0., 400.));
}

#[test]
fn sleeping_script_does_not_stop_fall_disable_clears_velocity_and_substep_remainder() {
    let mut rt = StudioRuntime::default();
    let src = format!(
        r#"{SETUP}
о.физика(1, 900)
үлэ а() {{ о.күүт(0.10); о.тардыһыы(0) }}
үлэ б() {{ о.тардыһыы(900) }}
о.саҕалаа(1, а)
о.баттаа(1, б)"#
    );
    ok(&rt.start(&src));
    ok(&rt.step("0 0.095"));
    let flying = state(&rt, 1);
    assert!(flying.1 > 50. && flying.2 == 81.);
    ok(&rt.step("0 0.005"));
    ok(&rt.step("0 0.25"));
    assert_eq!(state(&rt, 1), (110., flying.1, 0., 0.));
    ok(&rt.step("0 0.005 1"));
    assert_eq!(state(&rt, 1), (110., flying.1, 0., 900.));
    ok(&rt.step("0 0.005"));
    assert_eq!(state(&rt, 1).2, 9.);
}

#[test]
fn post_integration_contact_uses_shared_half_size_and_does_not_block_motion() {
    let mut rt = StudioRuntime::default();
    let setup = SETUP.replace("310, 50", "110, 100");
    let src = format!(
        r#"{setup}
о.физика(1, 900)
үлэ а() {{ суруй("hit") }}
о.таарыйдаҕына(1, 2, а)"#
    );
    ok(&rt.start(&src));
    assert!(rt.step("0 0.19").contains(r#""output":[]"#));
    let hit = rt.step("0 0.02");
    assert!(hit.contains(r#""output":["hit"]"#), "{hit}");
    assert!(rt.step("0 0.25").contains(r#""output":[]"#));
    assert!(state(&rt, 1).1 > state(&rt, 2).1);
}

#[test]
fn same_platform_geometry_blocks_walls_and_ceiling_only_for_solid_sprites() {
    let mut rt = StudioRuntime::default();
    let src = format!(
        r#"{SETUP}
о.платформа(200, 16, 20, 200)
о.платформа(72, 20, 60, 10)
о.физика(1, 900)
үлэ а() {{ о.хамсат(180, 0) }}
үлэ б() {{ о.хамсат(-250, 0) }}
о.саҕалаа(1, а)
о.саҕалаа(2, б)"#
    );
    ok(&rt.start(&src));
    assert_eq!(state(&rt, 1).0, 184.);
    assert_eq!(state(&rt, 2).0, 60.);
    ok(&rt.start(&src.replace("(180, 0)", "(0, -180)")));
    assert_eq!(state(&rt, 1).1, 46.);
}

#[test]
fn invalid_body_requests_do_not_materialize_missing_actors_or_embed_them_in_platforms() {
    let mut rt = StudioRuntime::default();
    for tail in [
        "о.физика(0, 900)",
        "о.физика(3, 900)",
        "о.физика(17, 900)",
        "о.физика(1, -1)",
        "о.физика(1, 10001)",
        "о.физика(1, \"g\")",
        "о.платформа(100, 40, 100, 100)\nо.физика(1, 900)",
        "о.физика(1, 900)\nо.платформа(100, 40, 100, 100)",
        "о.спрайт(1, \"fox\", 12, 12)\nо.физика(1, 900)",
    ] {
        let out = rt.start(&format!("{SETUP}{tail}"));
        assert!(out.contains(r#""ok":false"#), "{tail} {out}");
    }
    let static_scene = rt.start(&format!("{SETUP}о.физика(1, 0)"));
    assert!(
        static_scene.contains(r#""has_loop":false"#),
        "{static_scene}"
    );
    let hero = rt.start(&format!("{SETUP}о.таас(180, 50)\nо.физика(0, 400)"));
    ok(&hero);
    ok(&rt.step("0 0.25"));
    assert_eq!(state(&rt, 0).2, 100.);
    assert_eq!(state(&rt, 1), (110., 50., 0., 0.));
}
