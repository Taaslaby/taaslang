use crate::StudioRuntime;

const BASE: &str = r#"киллэр "оонньуу" о курдук
о.сцена(100, 100)
о.спрайт(1, "default", 122, 100)
о.спрайт(2, "default", 300, 100)
"#;

fn run(rt: &mut StudioRuntime, body: &str) -> String {
    let frame = rt.start(&format!("{BASE}{body}"));
    assert!(frame.contains(r#""ok":true"#), "{frame}");
    frame
}

#[test]
fn wait_500ms_does_not_block_keys_physics_signals_or_other_scripts() {
    let mut rt = StudioRuntime::default();
    let start = run(
        &mut rt,
        r#"
о.тардыһыы(900)
үлэ свет() {
    о.кистээ_мс(250)
    о.күүт(0.5)
    о.хамсат(5, 0)
    о.ыыт("open")
}
үлэ ключ() { о.кистээ() }
үлэ дверь() { о.хамсат(0, -40); о.суруй("open") }
үлэ саҕырат(dt) {
    өскөтүн о.баттаммыт("Right") буоллаҕына { о.хамсат(4, 0) }
}
о.ыл(0, "key", свет)
о.ыл(1, "key", ключ)
о.ыл(2, "open", дверь)
о.ыыт("key")
"#,
    );
    assert!(start.contains(r#""blink":true"#) && start.contains(r#""hidden":true"#));
    let early = rt.step("2 0.25");
    assert!(
        early.contains(r#""x":104,"y":1"#) && early.contains(r#""vy":225"#),
        "{early}"
    );
    assert!(!early.contains(r#""blink":true"#));
    let last = rt.step("2 0.249");
    assert!(
        last.contains(r#""x":108,"y":"#) && last.contains(r#""x":300,"y":100"#),
        "{last}"
    );
    let wake = rt.step("0 0.001");
    assert!(
        wake.contains(r#""x":113,"y":"#)
            && wake.contains(r#""x":300,"y":60"#)
            && wake.contains(r#""text":"open""#),
        "{wake}"
    );
    assert!(rt.step("0 0.2").contains(r#""x":300,"y":60"#));
}

#[test]
fn paused_stack_keeps_local_slots_callers_loop_and_shared_closure_updates() {
    let mut rt = StudioRuntime::default();
    // Another actor updates both a global and a closure over the local x
    // while the first actor sleeps inside an expression in a nested function.
    let first = run(
        &mut rt,
        r#"
баар change = суох
баар total = 0
үлэ helper(n) {
    о.күүт(0.1)
    биэр n * 2
}
үлэ a() {
    баар x = 1
    change = үлэ() { x += 10 }
    баар value = 5 + helper(4)
    хас i иһигэр [1, 2] {
        x += i
        о.күүт(0.1)
    }
    change()
    суруй(value, x, total)
    о.хамсат(value + x, 0)
}
үлэ b() {
    change()
    total += 7
    о.күүт(0.15)
    change()
    total += 1
}
о.саҕалаа(1, a)
о.саҕалаа(2, b)
"#,
    );
    assert!(first.contains(r#""has_loop":true"#));
    assert!(rt.step("0 0.1").contains(r#""output":[]"#));
    assert!(rt.step("0 0.1").contains(r#""output":[]"#));
    let done = rt.step("0 0.1");
    assert!(
        done.contains(r#""output":["13 34 8"]"#) && done.contains(r#""x":169,"y":100"#),
        "{done}"
    );
}

#[test]
fn multiple_same_owner_receivers_run_by_deadline_then_fifo() {
    let mut rt = StudioRuntime::default();
    let start = run(
        &mut rt,
        r#"
үлэ a() { о.күүт(0.2); суруй("A") }
үлэ b() { о.күүт(0.15); суруй("B") }
үлэ c() { о.күүт(0.2); суруй("C") }
үлэ d() { о.ыыт("key"); суруй("sender") }
о.ыл(1, "key", a)
о.ыл(1, "key", b)
о.ыл(1, "key", c)
о.саҕалаа(0, d)
"#,
    );
    assert!(start.contains(r#""output":["sender"]"#));
    let f = rt.step("0 0.25");
    assert!(f.contains(r#""output":["B","A","C"]"#), "{f}");
    assert!(rt.step("0 0.25").contains(r#""output":[]"#));
}

#[test]
fn click_deadline_starts_on_click_and_stop_restart_drop_all_continuations() {
    let mut rt = StudioRuntime::default();
    let body = r#"
үлэ a() { о.күүт(0.5); о.хамсат(8, 0) }
о.баттаа(1, a)
"#;
    let first = run(&mut rt, body);
    assert!(rt.step("0 0.25 1").contains(r#""x":122,"y":100"#));
    assert!(rt.step("0 0.25").contains(r#""x":122,"y":100"#));
    rt.stop();
    assert!(rt.step("0 0.25").contains(r#""ok":false"#));
    assert_eq!(run(&mut rt, body), first);
    for _ in 0..3 {
        assert!(rt.step("0 0.25").contains(r#""x":122,"y":100"#));
    }
    rt.step("0 0.25 1");
    assert!(rt.step("0 0.25").contains(r#""x":122,"y":100"#));
    assert!(rt.step("0 0.25").contains(r#""x":130,"y":100"#));
}

#[test]
fn bad_duration_context_or_native_recursion_report_an_error_never_a_false_pause() {
    let mut rt = StudioRuntime::default();
    for arg in ["0", "-1", "0.0001", "60.001", "\"0.5\"", ""] {
        let start = rt.start(&format!(
            "{BASE}үлэ a() {{ о.күүт({arg}) }}\nо.саҕалаа(0,a)"
        ));
        assert!(start.contains(r#""ok":false"#), "{arg}: {start}");
    }
    let top = rt.start(&format!("{BASE}о.күүт(1)"));
    assert!(top.contains("старт, клик или сообщение"), "{top}");
    run(&mut rt, "үлэ саҕырат(dt) { о.күүт(0.5) }");
    let tick = rt.step("0 0.1");
    assert!(tick.contains("старт, клик или сообщение"), "{tick}");
    let class = rt.start(&format!(
        r#"{BASE}
Класс кылаас {{ үлэ иниц(бэйэ) {{ о.күүт(0.1) }} }}
үлэ a() {{ Класс() }}
о.саҕалаа(1, a)"#
    ));
    assert!(class.contains("конструкторе"), "{class}");
    run(
        &mut rt,
        r#"киллэр "игра" г курдук
үлэ a() { г.ждать(0.001); о.суруй("OK") }
о.саҕалаа(1, a)"#,
    );
    assert!(rt.step("0 0.001").contains(r#""text":"OK""#));
}

#[test]
fn capacity_and_aggregate_step_budget_are_bounded_and_reset() {
    let mut rt = StudioRuntime::default();
    let listener = "о.ыл(1, \"A\", a)\n";
    let setup = "үлэ a() { о.күүт(60) }\nо.ыыт(\"A\")\n";
    let full = run(&mut rt, &format!("{setup}{}", listener.repeat(32)));
    assert!(full.contains(r#""has_loop":true"#));
    let overloaded = rt.start(&format!("{BASE}{setup}{}", listener.repeat(33)));
    assert!(overloaded.contains("32 стопок"), "{overloaded}");
    let busy = "үлэ a() { баар i = 0; тухары i < 1000 { i += 1 } }\nо.ыыт(\"A\")\n";
    let over = rt.start(&format!("{BASE}{busy}{}", listener.repeat(32)));
    assert!(over.contains("за один шаг"), "{over}");
    assert_eq!(
        run(&mut rt, &format!("{setup}{}", listener.repeat(32))),
        full
    );
}

#[test]
fn error_after_resume_preserves_guest_line_and_ends_the_game() {
    let mut rt = StudioRuntime::default();
    run(
        &mut rt,
        "үлэ inner() {\nо.күүт(0.1)\nсуруй(3 / 0)\n}\nүлэ outer() { inner() }\nо.саҕалаа(1,outer)",
    );
    let error = rt.step("0 0.1");
    assert!(
        error.contains(r#""ok":false"#)
            && error.contains("суруй(3 / 0)")
            && error.contains("inner"),
        "{error}"
    );
    assert!(rt.step("0 0.1").contains(r#""ok":false"#));
}
