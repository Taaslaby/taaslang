use crate::StudioRuntime;

const START: &str = r#"киллэр "оонньуу" о курдук
о.босхо()
о.спрайт(1, "fox", 120, 150)
о.спрайт(2, "default", 152, 150)
"#;
const DEMO: &str = include_str!("../../../../examples/game/fox-tree.taas");

fn ok(frame: &str) {
    assert!(frame.contains(r#""ok":true"#), "{frame}");
}

#[test]
fn fox_changes_once_on_the_inclusive_edge_then_again_only_on_reentry() {
    let mut rt = StudioRuntime::default();
    let first = rt.start(DEMO);
    ok(&first);
    for marker in [
        r#""actorNames":{"1":"Саһыл","2":"Харыйа"}"#,
        r#""goal":0"#,
        r#""coins":[]"#,
        r#""0":{"click":false,"hidden":true"#,
        r#""id":1,"asset":"fox","x":120"#,
    ] {
        assert!(first.contains(marker), "{first}");
    }
    for _ in 0..23 {
        assert!(rt.step("2 0.04").contains(r#""asset":"fox""#));
    }
    for _ in 0..101 {
        let f = rt.step("2 0.04");
        assert!(
            f.contains(r#""id":1,"asset":"snowfox","x":216,"y":150"#)
                && f.contains(r#""id":2,"asset":"default","x":248,"y":150"#),
            "{f}"
        );
    }
    assert!(rt.step("1 0.04").contains(r#""asset":"snowfox","x":212"#));
    assert!(rt.step("2 0.04").contains(r#""asset":"fox","x":216"#));
    rt.stop();
    assert_eq!(rt.start(DEMO), first);
}

#[test]
fn pair_is_symmetric_hidden_missing_and_self_are_false_and_actor_zero_can_be_named() {
    let mut rt = StudioRuntime::default();
    let src = format!(
        r#"{START}
о.таас(180, 150)
о.аат(0, "Таас")
үлэ а() {{
    өскөтүн о.таарыйар(2) уонна о.таарыйаллар(1, 2) уонна о.таарыйаллар(2, 1) буоллаҕына {{ суруй("A") }}
    өскөтүн о.таарыйаллар(0, 2) уонна о.таарыйаллар(2, 0) буоллаҕына {{ суруй("B") }}
    өскөтүн о.таарыйаллар(1, 1) эбэтэр о.таарыйаллар(1, 16) буоллаҕына {{ суруй("bad") }}
    о.кистээ()
    өскөтүн о.таарыйаллар(1, 2) эбэтэр о.таарыйаллар(2, 1) буоллаҕына {{ суруй("hidden") }}
}}
о.саҕалаа(1, а)"#
    );
    let frame = rt.start(&src);
    ok(&frame);
    assert!(
        frame.contains(r#""actorNames":{"0":"Таас"}"#) && frame.contains(r#""output":["A","B"]"#),
        "{frame}"
    );
    let gap = rt.start(&src.replace(", 152, 150)", ", 153, 150)"));
    assert!(gap.contains(r#""output":["B"]"#), "{gap}");
}

#[test]
fn snapshot_is_sorted_by_owner_then_target_before_any_handler_can_hide_itself() {
    let mut rt = StudioRuntime::default();
    let code = format!(
        r#"{START}
о.спрайт(3, "default", 120, 182)
үлэ а() {{ суруй("12"); о.кистээ(); о.күүт(0.08); о.көрдөр() }}
үлэ б() {{ суруй("13") }}
үлэ в() {{ суруй("21") }}
о.таарыйдаҕына(2, 1, в)
о.таарыйдаҕына(1, 3, б)
о.таарыйдаҕына(1, 2, а)"#
    );
    let first = rt.start(&code);
    ok(&first);
    assert!(
        first.contains(r#""output":[]"#) && first.contains(r#""has_loop":true"#),
        "{first}"
    );
    for _ in 0..2 {
        let enter = rt.step("0 0.04");
        assert!(
            enter.contains(r#""output":["12","13","21"]"#)
                && enter.contains(r#""1":{"click":false,"hidden":true"#),
            "{enter}"
        );
        let hidden = rt.step("0 0.04");
        assert!(hidden.contains(r#""output":[]"#), "{hidden}");
    }
    rt.stop();
    assert_eq!(rt.start(&code), first);
    assert!(rt.step("0 0.04").contains(r#""output":["12","13","21"]"#));
}

#[test]
fn refuse_invalid_names_missing_actors_duplicate_subscriptions_and_misleading_pairs() {
    let mut rt = StudioRuntime::default();
    for tail in [
        "о.аат(1, \"   \")",
        "о.аат(1, \"1234567890123456789012345\")",
        "о.аат(1, \"не/имя\")",
        "о.аат(1, \"Саһыл\")\nо.аат(2, \"  САҺЫЛ \")",
        "о.аат(1, \"А\")\nо.аат(1, \"Б\")",
        "о.аат(0, \"Нету\")",
        "о.аат(3, \"Нету\")",
        "о.таарыйдаҕына(1, 0, а)",
        "о.таарыйдаҕына(1, 1, а)",
        "о.таарыйдаҕына(3, 1, а)",
        "о.таарыйдаҕына(1, 2, а)\nо.таарыйдаҕына(1, 2, а)",
        "о.таарыйаллар(1, 17)",
        "о.таарыйдаҕына(1, 2, б)",
    ] {
        let out = rt.start(&format!("{START}үлэ а() {{}}\nүлэ б(dt) {{}}\n{tail}"));
        assert!(out.contains(r#""ok":false"#), "{tail} {out}");
    }
    for (tail, hint) in [
        ("о.таарыйаллар(2, 2)", "touchSelf"),
        ("о.таарыйдаҕына(2, 2, а)", "touchSelf"),
        ("о.таарыйаллар(7, 2)", "touchMissing"),
        ("о.таарыйдаҕына(1, 9, а)", "touchMissing"),
    ] {
        let report = StudioRuntime::check(&format!("{START}үлэ а() {{}}\n{tail}"));
        assert!(report.contains(hint), "{tail} {report}");
    }
    let ru = r#"киллэр "игра" и курдук
и.пустая_сцена()
и.спрайт(1, "fox", 120, 150)
и.спрайт(2, "default", 120, 150)
и.имя(1, "Лиса")
үлэ а() { өскөтүн и.касаются(2, 1) буоллаҕына { и.текст("Да") } }
и.при_касании(1, 2, а)"#;
    ok(&rt.start(ru));
    assert!(rt.step("0 0.04").contains(r#""text":"Да""#));
}

#[test]
fn signals_before_and_after_contact_share_one_cascade_limit() {
    let mut rt = StudioRuntime::default();
    for (count, success) in [(31, true), (32, false)] {
        let sends = "о.ыыт(\"x\")\n".repeat(count);
        let code = format!("{START}үлэ саҕырат(dt) {{\n{sends}}}\nүлэ а() {{ о.ыыт(\"x\") }}\nо.таарыйдаҕына(1,2,а)");
        ok(&rt.start(&code));
        let out = rt.step("0 0.04");
        if success {
            ok(&out);
        } else {
            assert!(out.contains("Слишком много сообщений"), "{out}");
        }
    }
}
