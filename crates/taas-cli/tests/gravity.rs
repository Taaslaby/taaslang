use std::io::Write;
use std::process::{Command, Stdio};
use taas_studio_runtime::StudioRuntime;

const JUMP: &str = include_str!("../../../examples/game/jump.taas");

/// Run one route through `taas game` and through the Studio runtime: both
/// share the core, so every CLI line must equal the Studio frame.
fn replay(path: &str, source: &str, route: &[(u16, usize)]) -> Vec<String> {
    let check = Command::new(env!("CARGO_BIN_EXE_taas"))
        .args(["check", "--game", path])
        .output()
        .unwrap();
    assert!(
        check.status.success(),
        "{}",
        String::from_utf8_lossy(&check.stderr)
    );
    let mut child = Command::new(env!("CARGO_BIN_EXE_taas"))
        .args(["game", path])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut stdin = child.stdin.take().unwrap();
    let mut runtime = StudioRuntime::default();
    let mut frames = vec![runtime.start(source)];
    for &(keys, count) in route {
        for _ in 0..count {
            writeln!(stdin, "{keys}").unwrap();
            frames.push(runtime.step(&format!("{keys} 0.08")));
        }
    }
    drop(stdin);
    let output = child.wait_with_output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let stdout = String::from_utf8(output.stdout).unwrap();
    assert_eq!(stdout.lines().collect::<Vec<_>>(), frames);
    frames
}

fn coins(frame: &str) -> usize {
    frame.matches(r#""tags":["монета"]"#).count()
}

#[test]
fn cli_and_studio_replay_the_same_world_level() {
    let source = include_str!("../../../examples/game/world.taas");
    let frames = replay(
        "../../examples/game/world.taas",
        source,
        &[(2, 65), (8, 15)],
    );
    assert!(frames[0].contains(
        r#""world":{"width":1280,"height":480},"camera":{"x":0,"y":90,"width":420,"height":300}"#
    ));
    assert_eq!(coins(&frames[0]), 4);
    assert!(frames[65].contains(r#""id":1,"shape":"sprite","costume":"fox","x":1264,"y":240"#));
    assert!(frames[65].contains(r#""camera":{"x":860,"y":90"#));
    assert!(frames[80].contains(r#""camera":{"x":860,"y":180"#));
    assert_eq!(coins(&frames[80]), 0);
    assert!(frames[80].contains("Бары монеталар хомулуннулар!"));
}

#[test]
fn cli_and_studio_replay_the_same_jump_level() {
    // Drop to the ground, jump once under each coin. Right moves 13.6 px/frame.
    let route = [
        (0, 8),
        (4, 1),
        (0, 17),
        (2, 12),
        (4, 1),
        (0, 17),
        (2, 11),
        (4, 1),
        (0, 17),
    ];
    let frames = replay("../../examples/game/jump.taas", JUMP, &route);
    assert!(frames[8].contains(r#""grounded":true"#));
    assert!(frames[9].contains(r#""grounded":false"#));
    let collected: Vec<usize> = frames.iter().map(|f| coins(f)).collect();
    let mut steps = collected.clone();
    steps.dedup();
    assert_eq!(steps, [3, 2, 1, 0]);
    assert!(frames
        .last()
        .unwrap()
        .contains("Бары монеталар хомулуннулар!"));
}

#[test]
fn module_aliases_share_one_core_and_arguments_are_validated() {
    let mut runtime = StudioRuntime::default();
    for (name, sprite, physics, jump, frame) in [
        ("оонньуу", "спрайт", "физика", "ыстан", "кадр"),
        ("ооньуу", "спрайт", "физика", "ыстан", "кадр"),
        ("игра", "спрайт", "физика", "прыжок", "каждый_кадр"),
    ] {
        let source = format!(
            "киллэр \"{name}\" о курдук\nо.{sprite}(1, \"fox\", 50, 284)\nо.{physics}(1, 900)\nүлэ а(dt) {{ о.{jump}(640) }}\nо.{frame}(1, а)\n"
        );
        let initial = runtime.start(&source);
        assert!(
            initial.contains(r#""gravity":900,"vx":0,"vy":0,"grounded":true"#),
            "{initial}"
        );
        let step = runtime.step("0 0.08");
        assert!(step.contains(r#""vy":-568,"grounded":false"#), "{step}");
    }
    for invalid in [
        "о.спрайт(1, \"fox\", 50, 50)\nо.физика(1, -1)",
        "о.спрайт(1, \"fox\", 50, 50)\nо.физика(1, \"нет\")",
        "о.эйгэ(419, 480)",
        "о.эйгэ(1280, 480.5)",
        "о.камера(0, 300)",
        "о.камера(420, 301)",
        "о.платформа(0, 0, 500, 10)",
        "о.тыас(\"сирена\")",
    ] {
        let error = runtime.start(&format!("киллэр \"оонньуу\" о курдук\n{invalid}\n"));
        assert!(error.contains(r#""ok":false"#), "{invalid}: {error}");
    }
}
