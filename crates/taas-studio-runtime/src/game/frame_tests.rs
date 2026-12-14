use crate::StudioRuntime;

const GAME: &str = "киллэр \"оонньуу\" о курдук\n";
const ONE: &str = "о.спрайт(1, \"fox\", 62, 108)\n";
const GHOST: &str = r#""0":{"click":false,"hidden":true,"blink":false}"#;
const DEMO: &str = include_str!("../../../../examples/game/two-foxes.taas");

fn neutral(frame: &str) {
    for expected in [
        r#""ok":true"#,
        r#""has_loop":true"#,
        GHOST,
        r#""goal":0"#,
        r#""coins":[]"#,
    ] {
        assert!(frame.contains(expected), "{expected}: {frame}");
    }
}

#[test]
fn two_foxes_use_independent_frames_and_start_clean_after_stop() {
    let mut rt = StudioRuntime::default();
    for _ in 0..2 {
        let start = rt.start(DEMO);
        neutral(&start);
        assert!(
            start.contains(r#""x":62,"y":108"#) && start.contains(r#""x":322,"y":56"#),
            "{start}"
        );
        for step in 1..=7 {
            let frame = rt.step("0 0.05");
            neutral(&frame);
            let x = 62 + 4 * step;
            let y = if step < 7 { 72 } else { 88 };
            assert!(
                frame.contains(&format!(r#""x":{x},"y":108"#))
                    && frame.contains(&format!(r#""x":322,"y":{y}"#)),
                "step {step}: {frame}"
            );
        }
        rt.stop();
        assert!(rt.step("0 0.05").contains(r#""ok":false"#));
    }
}

#[test]
fn one_frame_per_owner_preserves_dt_and_other_event_stacks() {
    let mut rt = StudioRuntime::default();
    let code = format!(
        "{GAME}{ONE}{}",
        r#"
үлэ хэвир(dt) {
    о.хамсат(1, 0)
    о.күүт(0.5)
    о.хамсат(0, 100 * dt)
}
үлэ бат() {
    о.күүт(0.1)
    о.хамсат(0, 20)
}
о.кадр(1, хэвир)
о.баттаа(1, бат)"#
    );
    neutral(&rt.start(&code));
    let first = rt.step("0 0.05 1");
    assert!(first.contains(r#""x":63,"y":108"#), "{first}");
    // More ticks than the maximum number of pending stacks. No queue buildup.
    for i in 1..=49 {
        let frame = rt.step("0 0.01");
        neutral(&frame);
        let y = if i < 10 { 108 } else { 128 };
        assert!(
            frame.contains(&format!(r#""x":63,"y":{y}"#)),
            "tick {i}: {frame}"
        );
    }
    let wake = rt.step("0 0.01");
    assert!(wake.contains(r#""x":63,"y":133"#), "{wake}");
    let next = rt.step("0 0.01");
    assert!(next.contains(r#""x":64,"y":133"#), "{next}");
}

#[test]
fn hidden_sprite_can_resume_show_and_read_its_own_position() {
    let mut rt = StudioRuntime::default();
    let src = format!(
        "{GAME}{ONE}{}",
        r#"
үлэ а(dt) {
    о.кистээ()
    о.күүт(0.1)
    о.көрдөр()
    о.хамсат(100 - о.x(), 200 - о.y())
}
о.кадр(1, а)"#
    );
    neutral(&rt.start(&src));
    let hidden = rt.step("0 0.02");
    assert!(
        hidden.contains(r#""1":{"click":false,"hidden":true"#),
        "{hidden}"
    );
    let shown = rt.step("0 0.1");
    neutral(&shown);
    assert!(!shown.contains(r#""1":{"click":false,"hidden":true"#));
    assert!(shown.contains(r#""x":100,"y":200"#), "{shown}");
}

#[test]
fn neutral_scene_refuses_ambiguous_commands_and_bad_frame_registrations() {
    let mut rt = StudioRuntime::default();
    for setup in ["о.босхо()\n", ""] {
        let src=format!("{GAME}{setup}{ONE}үлэ а(dt) {{ о.хамсат(1,0) }}\nо.кадр(1,а)\nүлэ саҕырат(dt) {{ о.хамсат(5,0) }}");
        let advice = StudioRuntime::check(&src);
        assert!(advice.contains("actorScope"), "{advice}");
        neutral(&rt.start(&src));
        let bad = rt.step("0 0.04");
        assert!(bad.contains("нет владельца"), "{bad}");
    }
    for body in [
        "о.хамсат(1, 2)",
        "о.кистээ()",
        "о.көрдөр()",
        "о.x()",
        "о.таарыйар(1)",
        "о.босхо()",
        "үлэ а() {} \nо.кадр(1,а)",
        "үлэ а(dt) {}\nо.кадр(1,а)\nо.кадр(1,а)",
        "үлэ а(dt) {}\nо.кадр(17,а)",
        "үлэ а(dt) {}\nо.кадр(2,а)",
    ] {
        let frame = rt.start(&format!("{GAME}о.босхо()\n{ONE}{body}"));
        assert!(frame.contains(r#""ok":false"#), "{body}: {frame}");
    }
    let unowned = rt.start(&format!(
        "{GAME}{ONE}о.хамсат(1,0)\nүлэ а(dt) {{}}\nо.кадр(1,а)"
    ));
    assert!(unowned.contains("нет владельца"), "{unowned}");
    let ctx = rt.start(&format!(
        "{GAME}о.босхо()\n{ONE}үлэ а(dt) {{ о.ыстан(100) }}\nо.кадр(1,а)"
    ));
    neutral(&ctx);
    assert!(rt.step("0 0.1").contains("героя №0"));
}

#[test]
fn actor_advice_does_not_guess_at_helpers_or_break_explicit_legacy_levels() {
    let mut rt = StudioRuntime::default();
    let src=format!("{GAME}о.сцена(50,150)\n{ONE}үлэ а(dt) {{ о.хамсат(1,0) }}\nо.кадр(1,а)\nүлэ саҕырат(dt) {{ о.хамсат(5,0) }}");
    assert!(!StudioRuntime::check(&src).contains("actorScope"));
    assert!(rt.start(&src).contains(r#""ok":true"#));
    let frame = rt.step("0 0.05");
    assert!(
        frame.contains(r#""x":55,"y":150"#) && frame.contains(r#""x":63,"y":108"#),
        "{frame}"
    );
    let code=format!("{GAME}о.босхо()\n{ONE}үлэ а() {{ о.көрдөр(); о.хамсат(1,0) }}\nүлэ б(dt) {{ а() }}\nо.кадр(1,б)");
    assert!(!StudioRuntime::check(&code).contains("actorScope"));
    let touch = format!("{GAME}{ONE}үлэ а(dt) {{ суруй(о.таарыйар(1)) }}\nо.кадр(1,а)");
    assert!(StudioRuntime::check(&touch).contains("touchSelf"));
    let ru="киллэр \"игра\" и курдук\nи.пустая_сцена()\nи.спрайт(1,\"fox\",62,108)\nүлэ а(dt) { и.сдвинуть(100 * dt,0) }\nи.каждый_кадр(1,а)";
    neutral(&rt.start(ru));
    assert!(rt.step("0 0.05").contains(r#""x":67,"y":108"#));
}
