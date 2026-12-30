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
    assert_eq!(bytes, include_bytes!("fixtures/икки.taasm"));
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
        let valid = format!(
            "киллэр \"{name}\" о курдук\nо.{sprite}(1, \"fox\", 50, 150)\nо.{physics}(1, 900)\n"
        );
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

#[test]
fn checked_in_signal_example_is_the_current_build_of_its_folder_and_runs() {
    let examples = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../examples/modules");
    let dir = Temp::new();
    let folder = dir.0.join("сигнал");
    fs::create_dir(&folder).unwrap();
    for name in ["сигнал.taas", "module.json", "icon.svg"] {
        // A Windows checkout may have CRLF; the build must not depend on it.
        let text = fs::read_to_string(examples.join("сигнал").join(name)).unwrap();
        fs::write(
            folder.join(name),
            text.replace("\r\n", "\n").replace('\n', "\r\n"),
        )
        .unwrap();
    }
    dir.success(&["module", "build", "сигнал", "-o", "сигнал.taasm"]);
    assert!(
        fs::read(dir.0.join("сигнал.taasm")).unwrap()
            == fs::read(examples.join("сигнал.taasm")).unwrap(),
        "examples/modules/сигнал.taasm устарел: пересоберите его из папки examples/modules/сигнал"
    );
    dir.write(
        "demo.taas",
        "киллэр \"сигнал\" с курдук
с.бип(440)
с.морзе(\"... --- ...\")
с.сирена(2)
суруй(\"бэлэм\")
",
    );
    assert_eq!(
        dir.success(&["module", "run", "сигнал.taasm", "demo.taas"])
            .trim(),
        "бэлэм"
    );
    let info = dir.success(&["module", "inspect", "сигнал.taasm"]);
    assert!(info.contains(r#""needs":["дорҕоон","строка"]"#), "{info}");
}

#[test]
fn folder_module_builds_portable_taasm_v2_with_manifest_icon_and_audio_capability() {
    let dir = Temp::new();
    let folder = dir.0.join("хомус_мод");
    fs::create_dir(&folder).unwrap();
    fs::write(
        folder.join("хомус_мод.taas"),
        r#"киллэр "дорҕоон" д курдук
үлэ тыас(гц) {
    баар буф = [0.0, 0.5, -0.5, 0.25]
    д.сэмпл(буф, 8000, 0.4, 0)
    биэр гц * 2
}
"#,
    )
    .unwrap();
    fs::write(
        folder.join("icon.svg"),
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 28 28\">\n  <circle cx=\"14\" cy=\"14\" r=\"9\" fill=\"#fff\"/>\n</svg>\n",
    )
    .unwrap();
    fs::write(
        folder.join("module.json"),
        r##"{
  "schema": 1,
  "id": "khomusmod",
  "name": "хомус_мод",
  "version": 1,
  "alias": "хом",
  "title": { "sah": "Хомус", "ru": "Хомус" },
  "about": { "sah": "Хомус тыаһа", "ru": "Звук хомуса" },
  "colour": "#0f766e",
  "icon": "icon.svg",
  "blocks": [
    {
      "id": "play", "call": "тыас", "kind": "value", "output": "Number",
      "label": "хомус %1 Гц",
      "tip": { "sah": "Оонньоо", "ru": "Сыграть" },
      "args": [{ "slot": "HZ", "type": "number", "default": 220 }]
    }
  ]
}
"##,
    )
    .unwrap();
    dir.write(
        "demo.taas",
        "киллэр \"хомус_мод\" х курдук\nсуруй(х.тыас(110))\n",
    );

    let out = dir.success(&["module", "build", "хомус_мод", "-o", "хомус.taasm"]);
    assert!(out.contains("(v2)"), "{out}");
    fs::remove_dir_all(&folder).unwrap();

    let json = dir.success(&["module", "inspect", "хомус.taasm"]);
    assert!(
        json.contains(r#""version":2"#)
            && json.contains(r#""needs":["дорҕоон"]"#)
            && json.contains(r#"viewBox=\"0 0 28 28\""#),
        "{json}"
    );
    dir.success(&["check", "--module", "хомус.taasm", "demo.taas"]);
    assert_eq!(
        dir.success(&["module", "run", "хомус.taasm", "demo.taas"])
            .trim(),
        "220"
    );
}
