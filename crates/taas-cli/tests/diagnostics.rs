use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Stdio};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("taas_diagnostic_{}_{unique}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn write(&self, name: &str, text: &str) -> PathBuf {
        let path = self.0.join(name);
        std::fs::write(&path, text).unwrap();
        path
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn syntax_errors_include_source_file_and_caret_in_run_and_disasm() {
    let fixture = Fixture::new();
    let path = fixture.write("саха.taas", "баар ҕө = @");
    for disasm in [false, true] {
        let mut command = Command::new(env!("CARGO_BIN_EXE_taas"));
        if disasm {
            command.arg("disasm");
        }
        let output = command.arg(&path).output().unwrap();
        let error = String::from_utf8(output.stderr).unwrap();
        assert!(!output.status.success());
        assert!(error.contains("саха.taas:1:11"), "{error}");
        assert!(
            error.contains("баар ҕө = @") && error.contains('^'),
            "{error}"
        );
    }
}

#[test]
fn module_errors_point_to_module_source_during_import_and_later_calls() {
    for module_text in ["баар x = @", "баар x = 1 / 0", "үлэ fail() { биэр 1 / 0 }"]
    {
        let fixture = Fixture::new();
        fixture.write("helper.taas", module_text);
        let main = fixture.write("main.taas", "киллэр \"helper\"\nhelper.fail()");
        let output = Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg(main)
            .output()
            .unwrap();
        let error = String::from_utf8(output.stderr).unwrap();
        assert!(!output.status.success());
        assert!(error.contains("helper.taas:1"), "{module_text}: {error}");
        assert!(error.contains(module_text), "{error}");
        let primary = error
            .lines()
            .find(|line| line.starts_with(" --> "))
            .unwrap();
        assert!(primary.contains("helper.taas:1"), "{error}");
    }
}

#[test]
fn repl_keeps_original_function_source_and_recovers_after_errors() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg("repl")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all("үлэ fail() { биэр 1 / 0 }\nfail()\n   баар x = @\nсуруй(42)\n".as_bytes())
        .unwrap();
    let output = child.wait_with_output().unwrap();
    let error = String::from_utf8(output.stderr).unwrap();
    assert!(error.contains("үлэ fail() { биэр 1 / 0 }"), "{error}");
    assert!(error.contains("   баар x = @"), "{error}");
    assert!(String::from_utf8(output.stdout).unwrap().contains("42"));
}

#[test]
fn repl_arguments_exclude_the_repl_command() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_taas"))
        .args(["repl", "ҕҥөһү", "два слова"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all("суруй(аргуменнар())\n".as_bytes())
        .unwrap();
    let result = child.wait_with_output().unwrap();
    assert!(result.status.success());
    assert!(String::from_utf8(result.stdout)
        .unwrap()
        .contains("[ҕҥөһү, два слова]"));
}

#[test]
fn return_in_repl_finishes_command_without_exiting_session() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg("repl")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all("биэр 7\nсуруй(42)\n".as_bytes())
        .unwrap();
    let result = child.wait_with_output().unwrap();
    assert_eq!(result.status.code(), Some(0));
    assert!(String::from_utf8(result.stdout).unwrap().contains("42"));
}

#[test]
fn formatted_string_syntax_errors_keep_original_unicode_columns() {
    let fixture = Fixture::new();
    for (name, source, location) in [
        ("syntax.taas", "баар x = т\"ҕ {1 + }\"", "syntax.taas:1:19"),
        ("brace.taas", "суруй(f\"ҕ }\")", "brace.taas:1:11"),
    ] {
        let main = fixture.write(name, source);
        for disassemble in [false, true] {
            let mut command = Command::new(env!("CARGO_BIN_EXE_taas"));
            if disassemble {
                command.arg("disasm");
            }
            let output = command.arg(&main).output().unwrap();
            assert_eq!(output.status.code(), Some(1));
            let error = String::from_utf8(output.stderr).unwrap();
            assert!(
                error.contains(location) && error.contains(source) && error.contains('^'),
                "{error}"
            );
        }
    }
}

#[test]
fn lone_logical_symbols_report_original_unicode_column() {
    let fixture = Fixture::new();
    for symbol in ['&', '|'] {
        let path = fixture.write("logic.taas", &format!("баар ҕ = сөп {symbol} сыыһа"));
        let result = Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg(path)
            .output()
            .unwrap();
        assert_eq!(result.status.code(), Some(1));
        let error = String::from_utf8(result.stderr).unwrap();
        assert!(
            error.contains("logic.taas:1:14") && error.contains('^'),
            "{error}"
        );
    }
}
