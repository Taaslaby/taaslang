use std::io::Write;
use std::process::{Command, Stdio};
use taas_studio_runtime::StudioRuntime;

const JUMP: &str = include_str!("../../../examples/game/jump.taas");

fn replay(path: &str, source: &str, goal: usize, route: &[(u8, usize)]) -> (Vec<String>, Vec<u64>) {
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
    assert_eq!(stdout.lines().count(), frames.len());
    let mut masks = Vec::new();
    for (line, frame) in stdout.lines().zip(&frames) {
        let mut fields = line.split_whitespace();
        let x = fields.next().unwrap();
        let y = fields.next().unwrap();
        let mask: u64 = fields.next().unwrap().parse().unwrap();
        let count = mask.count_ones();
        assert!(
            frame.contains(&format!(r#""x":{x},"y":{y},"score":{count},"goal":{goal}"#)),
            "{frame}"
        );
        masks.push(mask);
    }
    masks.dedup();
    (frames, masks)
}

#[test]
fn cli_and_studio_replay_the_same_world_level() {
    let source = include_str!("../../../examples/game/world.taas");
    let (frames, masks) = replay(
        "../../examples/game/world.taas",
        source,
        4,
        &[(2, 65), (8, 15)],
    );
    assert_eq!(masks, [0, 1, 3, 7, 15]);
    assert!(frames[0].contains(
        r#""world":{"width":1280,"height":480},"camera":{"x":0,"y":90,"width":420,"height":300}"#
    ));
    assert!(frames[65].contains(r#""x":1268,"y":240,"score":4"#));
    assert!(frames[65].contains(r#""camera":{"x":860,"y":90"#));
    assert!(frames[80].contains(r#""camera":{"x":860,"y":180"#));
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
    let (frames, masks) = replay("../../examples/game/jump.taas", JUMP, 3, &route);
    assert_eq!(masks, [0, 1, 3, 7]);
    assert!(frames[8].contains(r#""grounded":true"#));
    assert!(frames[9].contains(r#""grounded":false"#));
    assert!(frames
        .last()
        .unwrap()
        .contains("Бары монеталар хомулуннулар!"));
    let mut runtime = StudioRuntime::default();
    runtime.start(JUMP);
    let fresh = runtime.start(include_str!("../../../examples/game/coins.taas"));
    assert!(fresh.contains(r#""score":0,"goal":5,"gravity":0,"vy":0"#));
}

#[test]
fn custom_levels_keep_aliases_and_validate_arguments() {
    let mut runtime = StudioRuntime::default();
    for (name, gravity, jump, tick) in [
        ("оонньуу", "тардыһыы", "ыстан", "саҕырат"),
        ("ооньуу", "тардыһыы", "ыстан", "саҥарт"),
        ("игра", "гравитация", "прыжок", "обновить"),
    ] {
        let source = format!("киллэр \"{name}\" о курдук\nо.сцена(50, 288)\nо.{gravity}(900)\nүлэ {tick}(dt) {{ о.{jump}(640) }}\n");
        let initial = runtime.start(&source);
        assert!(initial.contains(r#""goal":0,"gravity":900"#), "{initial}");
        let frame = runtime.step("0 0.08");
        assert!(frame.contains(r#""vy":-568,"grounded":false"#), "{frame}");
    }
    for count in [0, 1, 9] {
        let src = format!(
            "киллэр \"оонньуу\" о курдук\nо.сцена(50, 150)\n{}о.хамсат(100, 0)\n",
            "о.монета(115, 150)\n".repeat(count)
        );
        let frame = runtime.start(&src);
        assert!(
            frame.contains(&format!(r#""score":{count},"goal":{count},"gravity":0"#)),
            "{frame}"
        );
    }
    for invalid in [
        "о.тардыһыы(-1)",
        "о.ыстан(0)",
        "о.монета(1, 1)",
        "о.сцена(50)",
        "о.эйгэ(419, 480, 50, 150)",
        "о.эйгэ(1280, 480, 1270, 100)",
        "о.камера(0, 300)",
        "о.камера(420, 301)",
        "о.тардыһыы(\"нет\")",
    ] {
        let error = runtime.start(&format!("киллэр \"оонньуу\" о курдук\n{invalid}\n"));
        assert!(error.contains(r#""ok":false"#), "{error}");
    }
}
