use std::io::Write;
use std::process::{Command, Stdio};

#[test]
fn coins_example_collects_all_five_coin_objects_through_the_cli() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_taas"))
        .args(["game", "../../examples/game/coins.taas"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    let mut keys = child.stdin.take().unwrap();
    // Each step moves 13.6 units. Visit the five coins in order.
    let (right, up, down) = (2, 4, 8);
    let route = [
        (right, 10),
        (up, 7),
        (right, 5),
        (down, 7),
        (right, 6),
        (down, 5),
        (right, 4),
        (up, 9),
    ];
    for (mask, frames) in route {
        for _ in 0..frames {
            writeln!(keys, "{mask}").unwrap();
        }
    }
    drop(keys);
    let output = child.wait_with_output().unwrap();
    assert!(
        output.status.success(),
        "{}",
        String::from_utf8_lossy(&output.stderr)
    );
    let frames = String::from_utf8(output.stdout).unwrap();
    let expected_frames = 1 + route.iter().map(|(_, n)| n).sum::<usize>();
    assert_eq!(frames.lines().count(), expected_frames);
    let mut left: Vec<_> = frames
        .lines()
        .map(|line| line.matches(r#""tags":["монета"]"#).count())
        .collect();
    left.dedup();
    assert_eq!(left, [5, 4, 3, 2, 1, 0]);
    assert!(frames
        .lines()
        .last()
        .unwrap()
        .contains("Бары монеталар хомулуннулар!"));
}
