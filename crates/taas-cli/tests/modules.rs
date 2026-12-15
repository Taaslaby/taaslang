use std::fs;
use std::path::PathBuf;
use std::process::{Command, Output};
use std::sync::atomic::{AtomicUsize, Ordering};

struct Temp(PathBuf);
impl Temp {
    fn new() -> Self {
        static NEXT: AtomicUsize = AtomicUsize::new(0);
        let path = std::env::temp_dir().join(format!(
            "taas-module-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::Relaxed)
        ));
        fs::create_dir(&path).unwrap();
        Self(path)
    }

    fn run(&self, args: &[&str]) -> Output {
        Command::new(env!("CARGO_BIN_EXE_taas"))
            .args(args)
            .current_dir(&self.0)
            .output()
            .unwrap()
    }

    fn success(&self, args: &[&str]) -> String {
        let out = self.run(args);
        assert!(
            out.status.success(),
            "{}",
            String::from_utf8_lossy(&out.stderr)
        );
        String::from_utf8(out.stdout).unwrap()
    }

    fn write(&self, name: &str, data: impl AsRef<[u8]>) {
        fs::write(self.0.join(name), data).unwrap()
    }
}
impl Drop for Temp {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn binary_is_portable_and_does_not_need_the_original_sources() {
    let dir = Temp::new();
    dir.write(
        "икки.taas",
        include_str!("../../../examples/modules/икки.taas"),
    );
    dir.write(
        "demo.taas",
        include_str!("../../../examples/modules/demo.taas"),
    );
    dir.success(&["module", "build", "икки.taas", "-o", "portable.taasm"]);
    assert!(!dir
        .run(&["module", "build", "икки.taas", "-o", "portable.taasm"])
        .status
        .success());
    let bytes = fs::read(dir.0.join("portable.taasm")).unwrap();
    assert_eq!(
        bytes,
        include_bytes!("../../../studio/tests/fixtures/икки.taasm")
    );
    fs::remove_file(dir.0.join("икки.taas")).unwrap();
    let json = dir.success(&["module", "inspect", "portable.taasm"]);
    assert!(json.contains("иккилээ"));
    dir.success(&["check", "--module", "portable.taasm", "demo.taas"]);
    assert_eq!(
        dir.success(&["module", "run", "portable.taasm", "demo.taas"])
            .trim(),
        "42"
    );

    for call in ["м.иккилээ()", "м.биллибэт(1)"] {
        dir.write(
            "wrong.taas",
            format!("киллэр \"икки\" м курдук\nсуруй({call})\n"),
        );
        assert!(!dir
            .run(&["check", "--module", "portable.taasm", "wrong.taas"])
            .status
            .success());
        assert!(!dir
            .run(&["module", "run", "portable.taasm", "wrong.taas"])
            .status
            .success());
    }
    dir.write("bad.taasm", b"TAASMOD9");
    assert!(!dir
        .run(&["module", "inspect", "bad.taasm"])
        .status
        .success());
    assert!(!dir
        .run(&["module", "run", "bad.taasm", "demo.taas"])
        .status
        .success());
}

#[test]
fn game_catalogue_validates_types_and_keeps_old_spellings_hidden() {
    let dir = Temp::new();
    let json = dir.success(&["module", "describe", "оонньуу"]);
    assert!(json.contains("кэлэр_ойуу") && !json.contains("аныгы_ойуу"));
    assert!(json.contains("taas_game_physics") && !json.contains("taas_game_hero"));
    for (name, sprite, physics) in [
        ("оонньуу", "спрайт", "физика"),
        ("ооньуу", "спрайт", "физика"),
        ("игра", "спрайт", "физика"),
    ] {
        let valid = format!("киллэр \"{name}\" о курдук\nо.{sprite}(1, \"fox\", 50, 150)\nо.{physics}(1, 900)\n");
        dir.write("level.taas", &valid);
        dir.success(&["check", "--game", "level.taas"]);
        assert!(dir
            .success(&["game", "level.taas"])
            .contains(r#""id":1,"shape":"sprite","costume":"fox","x":50,"y":150"#));
        dir.write("level.taas", valid.replace("900", "\"нет\""));
        assert!(!dir.run(&["check", "--game", "level.taas"]).status.success());
        assert!(!dir.run(&["game", "level.taas"]).status.success());
    }
}
