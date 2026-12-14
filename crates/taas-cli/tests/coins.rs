use std::io::Write;
use std::process::{Command, Stdio};

#[test]
fn coins_callback_collects_all_five_coins() {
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
    let mut masks: Vec<_> = frames
        .lines()
        .map(|line| line.split_whitespace().nth(2).unwrap())
        .collect();
    masks.dedup();
    assert_eq!(masks, ["0", "1", "3", "7", "15", "31"]);
    let label: String = "Все монеты собраны!"
        .bytes()
        .map(|byte| format!("{byte:02x}"))
        .collect();
    assert_eq!(
        frames.lines().last().unwrap().split_whitespace().nth(3),
        Some(label.as_str())
    );
}
