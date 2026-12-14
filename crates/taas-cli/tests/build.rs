#![cfg(windows)]
use std::path::{Path, PathBuf};
use std::process::Command;

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let n = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("taas_build_{}_{n}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        Self(dir)
    }
    fn write(&self, name: &str, text: &str) -> PathBuf {
        let path = self.0.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        path
    }
    fn build(&self, input: &Path, output: &Path) {
        let result = Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg("build")
            .arg(input)
            .arg("-o")
            .arg(output)
            .output()
            .unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn executable_runs_without_sources_path_or_cargo_and_packages_relative_imports() {
    let fixture = Fixture::new();
    let main=fixture.write("src/main.taas", "киллэр \"a/entry\" a; киллэр \"b/entry\" b; суруй(a.value(), b.value()); киллэр \"таас\"; баар r = таас.ыыт(\"суруй(3)\"); суруй(r.тахсыы[0])");
    for (name, value) in [("a", 10), ("b", 20)] {
        fixture.write(
            &format!("src/{name}/entry.taas"),
            "үлэ value() { киллэр \"helper\" h; биэр h.n }",
        );
        fixture.write(
            &format!("src/{name}/helper.taas"),
            &format!("баар n = {value}"),
        );
    }
    let exe = fixture.0.join("standalone.exe");
    fixture.build(&main, &exe);
    std::fs::remove_dir_all(fixture.0.join("src")).unwrap();
    let elsewhere = fixture.0.join("empty");
    std::fs::create_dir(&elsewhere).unwrap();
    let result = Command::new(&exe)
        .current_dir(elsewhere)
        .env("PATH", "")
        .output()
        .unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert_eq!(
        String::from_utf8(result.stdout)
            .unwrap()
            .replace("\r\n", "\n"),
        "10 20\n3\n"
    );
}

#[test]
fn all_examples_build_and_match_interpreted_output() {
    let fixture = Fixture::new();
    fixture.write(
        "examples/word_count.txt",
        include_str!("../../../examples/word_count.txt"),
    );
    let examples = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples");
    for file in std::fs::read_dir(examples).unwrap() {
        let path = file.unwrap().path();
        if path.extension().and_then(|v| v.to_str()) != Some("taas") {
            continue;
        }
        let exe = fixture
            .0
            .join(path.file_name().unwrap())
            .with_extension("exe");
        fixture.build(&path, &exe);
        let user_args: Vec<&str> = match path.file_name().and_then(|name| name.to_str()) {
            Some("word_count.taas") => vec!["examples/word_count.txt"],
            Some("search.taas") => vec!["тыла", "examples"],
            _ => Vec::new(),
        };
        let original = Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg(&path)
            .args(&user_args)
            .current_dir(&fixture.0)
            .output()
            .unwrap();
        let standalone = Command::new(exe)
            .args(&user_args)
            .current_dir(&fixture.0)
            .output()
            .unwrap();
        assert!(
            standalone.status.success(),
            "{}: {}",
            path.display(),
            String::from_utf8_lossy(&standalone.stderr)
        );
        assert_eq!(standalone.stdout, original.stdout, "{}", path.display());
    }
}

#[test]
fn build_rejects_cycles_missing_modules_and_existing_output() {
    let fixture = Fixture::new();
    let main = fixture.write("main.taas", "киллэр \"other\"");
    fixture.write("other.taas", "киллэр \"main\"");
    let exe = fixture.0.join("out.exe");
    let result = Command::new(env!("CARGO_BIN_EXE_taas"))
        .args(["build"])
        .arg(&main)
        .arg("-o")
        .arg(&exe)
        .output()
        .unwrap();
    assert!(!result.status.success());
    assert!(String::from_utf8_lossy(&result.stderr).contains("Циклический"));
    assert!(!exe.exists());
    fixture.write("main.taas", "киллэр \"missing\"");
    let result = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg("build")
        .arg(&main)
        .arg("-o")
        .arg(&exe)
        .output()
        .unwrap();
    assert!(!result.status.success());
    assert!(!exe.exists());
    fixture.write("main.taas", "суруй(1)");
    std::fs::write(&exe, b"keep").unwrap();
    let result = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg("build")
        .arg(main)
        .arg("-o")
        .arg(&exe)
        .output()
        .unwrap();
    assert!(!result.status.success());
    assert_eq!(std::fs::read(&exe).unwrap(), b"keep");
}

#[test]
fn damaged_executable_reports_load_error_instead_of_executing() {
    let fixture = Fixture::new();
    let main = fixture.write("main.taas", "суруй(42)");
    let exe = fixture.0.join("out.exe");
    fixture.build(&main, &exe);
    let mut bytes = std::fs::read(&exe).unwrap();
    let index = bytes.len() - 17;
    bytes[index] ^= 1;
    std::fs::write(&exe, bytes).unwrap();
    let result = Command::new(exe).output().unwrap();
    assert!(!result.status.success());
    assert!(String::from_utf8_lossy(&result.stderr).contains("Ошибка загрузки программы"));
    assert!(result.stdout.is_empty());
}

#[test]
fn packaged_module_keeps_runtime_error_source_after_files_are_deleted() {
    let fixture = Fixture::new();
    let main = fixture.write("src/main.taas", "киллэр \"helper\"; helper.fail()");
    fixture.write("src/helper.taas", "үлэ fail() { биэр 1 / 0 }");
    let exe = fixture.0.join("out.exe");
    fixture.build(&main, &exe);
    std::fs::remove_dir_all(fixture.0.join("src")).unwrap();
    let result = Command::new(exe).output().unwrap();
    assert!(!result.status.success());
    let error = String::from_utf8_lossy(&result.stderr);
    assert!(error.contains("helper.taas:1"), "{error}");
    assert!(error.contains("биэр 1 / 0"), "{error}");
}

#[test]
fn worker_threads_can_load_embedded_modules() {
    let fixture = Fixture::new();
    let main = fixture.write(
        "src/main.taas",
        r#"
        баар ch = сүүрүк()
        үлэ worker() { киллэр "helper" h; ыыт(ch, h.n) }
        worker тэҥҥэ саҕалаа
        суруй(ыл(ch))
    "#,
    );
    fixture.write("src/helper.taas", "баар n = 42");
    let exe = fixture.0.join("worker.exe");
    fixture.build(&main, &exe);
    std::fs::remove_dir_all(fixture.0.join("src")).unwrap();
    let result = Command::new(exe).current_dir(&fixture.0).output().unwrap();
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert_eq!(String::from_utf8(result.stdout).unwrap().trim(), "42");
}

#[test]
fn packaged_readonly_globals_keep_runtime_checks() {
    let fixture = Fixture::new();
    let main = fixture.write(
        "main.taas",
        "үлэ change() { n += 1 }; тыытыллабат n = 5; change()",
    );
    let exe = fixture.0.join("const.exe");
    fixture.build(&main, &exe);
    let result = Command::new(exe).output().unwrap();
    assert!(!result.status.success());
    assert!(String::from_utf8_lossy(&result.stderr).contains("тыытыллабат"));
}

#[test]
fn interpreted_and_standalone_arguments_preserve_unicode_spaces_and_empty_values() {
    let fixture = Fixture::new();
    let main=fixture.write("args.taas", "аргумент аргу = аргуменнар(); суруй(уһуна(аргу)); хас a иһигэр аргу { суруй(уһуна(a), a) }");
    let exe = fixture.0.join("args.exe");
    fixture.build(&main, &exe);
    let args = ["", "два слова", "ҕҥөһү", "-x"];
    let interpreted = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg(&main)
        .args(args)
        .output()
        .unwrap();
    let standalone = Command::new(&exe).args(args).output().unwrap();
    assert!(interpreted.status.success() && standalone.status.success());
    assert_eq!(interpreted.stdout, standalone.stdout);
    assert_eq!(
        String::from_utf8(standalone.stdout)
            .unwrap()
            .replace("\r\n", "\n"),
        "4\n0 \n9 два слова\n5 ҕҥөһү\n2 -x\n"
    );
    let empty = Command::new(exe).output().unwrap();
    assert_eq!(String::from_utf8(empty.stdout).unwrap().trim(), "0");
}

#[test]
fn word_counter_accepts_an_external_file_with_spaces_in_its_name() {
    let fixture = Fixture::new();
    let main = fixture.write(
        "word_count.taas",
        include_str!("../../../examples/word_count.taas"),
    );
    fixture.write("моя книга.txt", "САХА саха! ҔҤӨҺҮ.");
    let exe = fixture.0.join("counter.exe");
    fixture.build(&main, &exe);
    let original = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg(&main)
        .arg("моя книга.txt")
        .current_dir(&fixture.0)
        .output()
        .unwrap();
    std::fs::remove_file(main).unwrap();
    let standalone = Command::new(exe)
        .arg("моя книга.txt")
        .current_dir(&fixture.0)
        .output()
        .unwrap();
    assert!(original.status.success() && standalone.status.success());
    assert_eq!(original.stdout, standalone.stdout);
    assert_eq!(
        String::from_utf8(standalone.stdout)
            .unwrap()
            .replace("\r\n", "\n"),
        "саха 2\nҕҥөһү 1\nСлов: 3 Разных: 2\n"
    );
}

#[test]
fn program_exit_codes_match_in_interpreted_and_standalone_execution() {
    let fixture = Fixture::new();
    let cases = [
        ("суруй(3)", 0),
        ("биэр", 0),
        ("биэр суох", 0),
        ("биэр 0", 0),
        ("суруй(7); биэр 7; суруй(99)", 7),
        ("биэр 255", 255),
        ("биэр -1", 1),
        ("биэр 256", 1),
        ("биэр 1.0", 1),
        ("биэр \"text\"", 1),
        ("1 / 0", 1),
    ];
    for (index, (source, code)) in cases.iter().enumerate() {
        let main = fixture.write(&format!("exit_{index}.taas"), source);
        let exe = fixture.0.join(format!("exit_{index}.exe"));
        fixture.build(&main, &exe);
        let interpreted = Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg(&main)
            .output()
            .unwrap();
        let standalone = Command::new(exe).output().unwrap();
        assert_eq!(
            interpreted.status.code(),
            Some(*code),
            "{source}: {}",
            String::from_utf8_lossy(&interpreted.stderr)
        );
        assert_eq!(
            standalone.status.code(),
            Some(*code),
            "{source}: {}",
            String::from_utf8_lossy(&standalone.stderr)
        );
        assert_eq!(interpreted.stdout, standalone.stdout);
        if source.contains("99") {
            assert_eq!(String::from_utf8(standalone.stdout).unwrap().trim(), "7");
        }
    }
}

#[test]
fn function_and_module_returns_do_not_set_process_exit_code() {
    let fixture = Fixture::new();
    fixture.write("helper.taas", "баар n = 5; биэр 7");
    let main = fixture.write(
        "main.taas",
        "киллэр \"helper\"; үлэ f() { биэр 9 }; суруй(helper.n, f())",
    );
    let exe = fixture.0.join("return.exe");
    fixture.build(&main, &exe);
    for result in [
        Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg(main)
            .output()
            .unwrap(),
        Command::new(exe).output().unwrap(),
    ] {
        assert_eq!(result.status.code(), Some(0));
        assert_eq!(String::from_utf8(result.stdout).unwrap().trim(), "5 9");
    }
}

#[test]
fn word_counter_signals_bad_arguments_missing_file_and_success() {
    let fixture = Fixture::new();
    let main = fixture.write(
        "counter.taas",
        include_str!("../../../examples/word_count.taas"),
    );
    fixture.write("input.txt", "саха саха");
    let exe = fixture.0.join("counter.exe");
    fixture.build(&main, &exe);
    for (args, code) in [
        (vec![], 1),
        (vec!["one", "two"], 1),
        (vec!["missing.txt"], 1),
        (vec!["input.txt"], 0),
    ] {
        let interpreted = Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg(&main)
            .args(&args)
            .current_dir(&fixture.0)
            .output()
            .unwrap();
        let standalone = Command::new(&exe)
            .args(&args)
            .current_dir(&fixture.0)
            .output()
            .unwrap();
        assert_eq!(interpreted.status.code(), Some(code), "{args:?}");
        assert_eq!(standalone.status.code(), Some(code), "{args:?}");
        assert_eq!(interpreted.stdout, standalone.stdout);
    }
}

#[test]
fn recoverable_file_reads_match_in_source_and_executable() {
    let fixture = Fixture::new();
    let main = fixture.write(
        "counter.taas",
        include_str!("../../../examples/word_count.taas"),
    );
    fixture.write("empty.txt", "");
    std::fs::write(fixture.0.join("invalid.txt"), [0xff, 0xfe]).unwrap();
    std::fs::create_dir(fixture.0.join("directory")).unwrap();
    let exe = fixture.0.join("counter.exe");
    fixture.build(&main, &exe);
    for (input, code) in [
        ("empty.txt", 0),
        ("missing.txt", 1),
        ("invalid.txt", 1),
        ("directory", 1),
    ] {
        let source = Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg(&main)
            .arg(input)
            .current_dir(&fixture.0)
            .output()
            .unwrap();
        let binary = Command::new(&exe)
            .arg(input)
            .current_dir(&fixture.0)
            .output()
            .unwrap();
        assert_eq!(source.status.code(), Some(code));
        assert_eq!(binary.status.code(), Some(code));
        assert_eq!(source.stdout, binary.stdout);
        assert!(source.stderr.is_empty());
        assert!(binary.stderr.is_empty());
        let output = String::from_utf8(source.stdout).unwrap();
        if code == 0 {
            assert_eq!(output.trim(), "Слов: 0 Разных: 0");
        } else {
            assert!(output.contains(input));
            assert!(output.contains("Не удалось прочитать"));
        }
    }
    for call in [
        "файл.аах_тургут()",
        "файл.аах_тургут(1)",
        "файл.аах_тургут(1, 2)",
        "файл.аах(\"missing.txt\")",
    ] {
        let bad = fixture.write("bad.taas", &format!("киллэр \"файл\"; {call}"));
        let output = Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg(bad)
            .current_dir(&fixture.0)
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(1), "{call}");
        assert!(!output.stderr.is_empty(), "{call}");
    }
}

#[test]
fn packaged_runtime_errors_preserve_module_locations_and_call_trace_without_sources() {
    for initializing in [false, true] {
        let fixture = Fixture::new();
        let helper_text = if initializing {
            "баар ө = 10 / 0"
        } else {
            "үлэ fail() {\n\tбиэр 10 / 0\n}"
        };
        let helper = fixture.write("helper.taas", helper_text);
        let main = fixture.write(
            "main.taas",
            "киллэр \"helper\"\nүлэ outer() { helper.fail() }\nouter()",
        );
        let exe = fixture.0.join("error.exe");
        fixture.build(&main, &exe);
        let source = Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg(&main)
            .output()
            .unwrap();
        std::fs::remove_file(helper).unwrap();
        std::fs::remove_file(main).unwrap();
        let binary = Command::new(exe).env("PATH", "").output().unwrap();
        assert_eq!(source.status.code(), Some(1));
        assert_eq!(binary.status.code(), Some(1));
        let source_error = String::from_utf8(source.stderr).unwrap();
        let error = String::from_utf8(binary.stderr).unwrap();
        // The builder uses Windows canonical paths with the extended-length prefix.
        assert_eq!(
            source_error.replace(r"\\?\", ""),
            error.replace(r"\\?\", "")
        );
        assert!(error.contains('^'), "{error}");
        assert!(error.contains("Вызовы"), "{error}");
        if initializing {
            assert!(error.contains("helper.taas:1:13"), "{error}");
        } else {
            assert!(error.contains("helper.taas:2:10"), "{error}");
            assert!(error.contains("outer —"), "{error}");
            assert!(error.contains("fail —"), "{error}");
        }
    }
}

fn search_program(fixture: &Fixture) -> (PathBuf, PathBuf) {
    let main = fixture.write(
        "program/main.taas",
        include_str!("../../../examples/search.taas"),
    );
    fixture.write(
        "program/search/core.taas",
        include_str!("../../../examples/search/core.taas"),
    );
    let exe = fixture.0.join("поиск.exe");
    fixture.build(&main, &exe);
    (main, exe)
}

fn search_run(
    fixture: &Fixture,
    main: &Path,
    exe: &Path,
    args: &[&str],
    code: i32,
) -> (String, String) {
    let source = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg(main)
        .args(args)
        .current_dir(&fixture.0)
        .output()
        .unwrap();
    let binary = Command::new(exe)
        .args(args)
        .current_dir(&fixture.0)
        .env("PATH", "")
        .output()
        .unwrap();
    for result in [&source, &binary] {
        assert_eq!(
            result.status.code(),
            Some(code),
            "{args:?}: {} {}",
            String::from_utf8_lossy(&result.stdout),
            String::from_utf8_lossy(&result.stderr)
        );
        if code != 2 {
            assert!(
                result.stderr.is_empty(),
                "{}",
                String::from_utf8_lossy(&result.stderr)
            );
        }
    }
    assert_eq!(source.stdout, binary.stdout);
    assert_eq!(source.stderr, binary.stderr);
    let normalize = |bytes| {
        String::from_utf8(bytes)
            .unwrap()
            .replace('\\', "/")
            .replace("\r\n", "\n")
    };
    (normalize(binary.stdout), normalize(binary.stderr))
}

#[test]
fn search_finds_literal_unicode_lines_recursively_with_stable_line_numbers() {
    let fixture = Fixture::new();
    let (main, exe) = search_program(&fixture);
    fixture.write("тексты/a.txt", "саха саха\r\n\r\nСАХА\r\n  саха  \r\n");
    fixture.write("тексты/empty.txt", "");
    fixture.write("тексты/.hidden", "саха");
    fixture.write("тексты/nested space/ү.txt", "none\nсаха🙂\n");
    let link = fixture.0.join("тексты/nested space/back");
    let target = fixture.0.join("тексты");
    let junction = Command::new("cmd.exe")
        .args(["/D", "/C", "mklink", "/J"])
        .arg(link)
        .arg(target)
        .output()
        .unwrap();
    assert!(
        junction.status.success(),
        "{}",
        String::from_utf8_lossy(&junction.stderr)
    );
    let (output, _) = search_run(&fixture, &main, &exe, &["саха", "тексты"], 0);
    assert_eq!(output, "тексты/.hidden:1:саха\nтексты/a.txt:1:саха саха\nтексты/a.txt:4:  саха  \nтексты/nested space/ү.txt:2:саха🙂\n");
    assert_eq!(
        search_run(&fixture, &main, &exe, &["САХА", "тексты"], 0).0,
        "тексты/a.txt:3:САХА\n"
    );
    assert_eq!(
        search_run(&fixture, &main, &exe, &[".+", "тексты"], 1).0,
        ""
    );
    std::fs::remove_dir_all(fixture.0.join("program")).unwrap();
    let binary = Command::new(exe)
        .args(["саха", "тексты"])
        .current_dir(&fixture.0)
        .env("PATH", "")
        .output()
        .unwrap();
    assert_eq!(binary.status.code(), Some(0));
    assert_eq!(
        String::from_utf8(binary.stdout)
            .unwrap()
            .replace('\\', "/")
            .replace("\r\n", "\n"),
        output
    );
}

#[test]
fn search_continues_after_bad_utf8_and_reports_an_incomplete_search() {
    let fixture = Fixture::new();
    let (main, exe) = search_program(&fixture);
    fixture.write("texts/z.txt", "саха");
    std::fs::write(fixture.0.join("texts/a.bin"), [0xff, 0xfe]).unwrap();
    let (output, error) = search_run(&fixture, &main, &exe, &["саха", "texts"], 2);
    assert!(
        error.contains("Пропуск:") && error.contains("a.bin") && error.contains("UTF-8"),
        "{error}"
    );
    assert_eq!(output, "texts/z.txt:1:саха\n");
    let (no_matches, error) = search_run(&fixture, &main, &exe, &["нет", "texts"], 2);
    assert!(no_matches.is_empty());
    assert!(error.contains("Пропуск:"));
}

#[test]
fn search_validates_arguments_and_handles_empty_or_missing_directories() {
    let fixture = Fixture::new();
    let (main, exe) = search_program(&fixture);
    std::fs::create_dir(fixture.0.join("empty")).unwrap();
    fixture.write("file.txt", "саха");
    for args in [vec![], vec!["саха"], vec!["саха", "empty", "extra"]] {
        assert!(search_run(&fixture, &main, &exe, &args, 2)
            .1
            .contains("Использование:"));
    }
    assert!(search_run(&fixture, &main, &exe, &["", "empty"], 2)
        .1
        .contains("не должен быть пустым"));
    assert_eq!(
        search_run(&fixture, &main, &exe, &["саха", "empty"], 1).0,
        ""
    );
    for path in ["missing", "file.txt"] {
        let (output, error) = search_run(&fixture, &main, &exe, &["саха", path], 2);
        assert!(output.is_empty());
        assert!(
            error.contains("Пропуск:") && error.contains(path),
            "{error}"
        );
    }
}

#[test]
fn stderr_builtin_keeps_redirected_stdout_clean_in_source_and_executable() {
    let fixture = Fixture::new();
    let main = fixture.write("streams.taas", "баар report = алҕас_суруй; report(); report(\"ҔҤӨҺҮ\", 5, сөп); суруй(\"совпадение\"); биэр 2");
    let exe = fixture.0.join("streams.exe");
    fixture.build(&main, &exe);
    for (name, mut command) in [
        ("source", {
            let mut command = Command::new(env!("CARGO_BIN_EXE_taas"));
            command.arg(&main);
            command
        }),
        ("binary", Command::new(exe)),
    ] {
        let saved = fixture.0.join(format!("{name}.txt"));
        let output = command
            .stdout(std::fs::File::create(&saved).unwrap())
            .output()
            .unwrap();
        assert_eq!(output.status.code(), Some(2));
        assert_eq!(
            std::fs::read_to_string(saved)
                .unwrap()
                .replace("\r\n", "\n"),
            "совпадение\n"
        );
        assert_eq!(
            String::from_utf8(output.stderr)
                .unwrap()
                .replace("\r\n", "\n"),
            "\nҔҤӨҺҮ 5 сөп\n"
        );
    }
}

#[test]
fn standalone_format_strings_preserve_nested_expressions_and_runtime_locations() {
    let fixture = Fixture::new();
    let main = fixture.write(
        "format.taas",
        r#"
        баар r = {"суол": "ҕ.txt", "түмүк": [10, 20]}
        суруй(f"{r.суол}:{r.түмүк[1]}:{т"{{{уһуна(r.түмүк)}}}"}")
        алҕас_суруй(т"строка {1 + 1}")
    "#,
    );
    let exe = fixture.0.join("format.exe");
    fixture.build(&main, &exe);
    let source = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg(&main)
        .output()
        .unwrap();
    std::fs::remove_file(main).unwrap();
    let binary = Command::new(exe).env("PATH", "").output().unwrap();
    assert!(source.status.success() && binary.status.success());
    assert_eq!(source.stdout, binary.stdout);
    assert_eq!(source.stderr, binary.stderr);
    assert_eq!(
        String::from_utf8(binary.stdout).unwrap().trim(),
        "ҕ.txt:20:{2}"
    );
    assert_eq!(String::from_utf8(binary.stderr).unwrap().trim(), "строка 2");

    let main = fixture.write(
        "failure.taas",
        "үлэ fail() {\n\tбиэр f\"ҕ {10 / 0}\"\n}\nfail()",
    );
    let exe = fixture.0.join("failure.exe");
    fixture.build(&main, &exe);
    let source = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg(&main)
        .output()
        .unwrap();
    std::fs::remove_file(main).unwrap();
    let binary = Command::new(exe).output().unwrap();
    for result in [source, binary] {
        assert_eq!(result.status.code(), Some(1));
        let error = String::from_utf8(result.stderr).unwrap();
        assert!(error.contains("failure.taas:2:15"), "{error}");
        assert!(
            error.contains("биэр f\"ҕ {10 / 0}\"") && error.contains('^'),
            "{error}"
        );
        assert!(error.contains("fail —"), "{error}");
    }
}

#[test]
fn tensor_shape_errors_include_call_site_in_source_and_packaged_program() {
    let fixture = Fixture::new();
    let main = fixture.write(
        "tensor_error.taas",
        "киллэр \"тензор\"\nтензор.сигмоида([[1], [2, 3]])",
    );
    let exe = fixture.0.join("tensor_error.exe");
    fixture.build(&main, &exe);
    let source = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg(&main)
        .output()
        .unwrap();
    std::fs::remove_file(main).unwrap();
    let binary = Command::new(exe).env("PATH", "").output().unwrap();
    for result in [source, binary] {
        assert_eq!(result.status.code(), Some(1));
        assert!(result.stdout.is_empty());
        let error = String::from_utf8(result.stderr).unwrap();
        assert!(
            error.contains("тензор.сигмоида") && error.contains("разную длину"),
            "{error}"
        );
        assert!(
            error.contains("tensor_error.taas:2:16") && error.contains('^'),
            "{error}"
        );
    }
}

#[test]
fn matrix_operator_failures_keep_the_operator_source_location_in_standalone() {
    let fixture = Fixture::new();
    let main = fixture.write(
        "matrix.taas",
        "киллэр \"тензор\" т\nбаар A = т.матрица([[1, 2]])\nA @ A",
    );
    let exe = fixture.0.join("matrix.exe");
    fixture.build(&main, &exe);
    let source = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg(&main)
        .output()
        .unwrap();
    std::fs::remove_file(main).unwrap();
    let binary = Command::new(exe).env("PATH", "").output().unwrap();
    for result in [source, binary] {
        assert_eq!(result.status.code(), Some(1));
        let error = String::from_utf8(result.stderr).unwrap();
        assert!(
            error.contains("matrix.taas:3:3") && error.contains("1x2") && error.contains('^'),
            "{error}"
        );
    }
}

#[test]
fn file_import_alias_suffix_is_packaged_without_source_files() {
    let fixture = Fixture::new();
    let main = fixture.write("main.taas", "киллэр \"helper\" h курдук\nсуруй(h.answer)");
    fixture.write("helper.taas", "баар answer = 42");
    let exe = fixture.0.join("alias.exe");
    fixture.build(&main, &exe);
    let source = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg(&main)
        .output()
        .unwrap();
    std::fs::remove_file(main).unwrap();
    std::fs::remove_file(fixture.0.join("helper.taas")).unwrap();
    let binary = Command::new(exe).env("PATH", "").output().unwrap();
    assert!(source.status.success() && binary.status.success());
    assert_eq!(source.stdout, binary.stdout);
    assert_eq!(String::from_utf8(binary.stdout).unwrap().trim(), "42");
    assert!(source.stderr.is_empty() && binary.stderr.is_empty());
}

fn xor_persistence_programs(fixture: &Fixture) -> (PathBuf, PathBuf, PathBuf, PathBuf) {
    let train = fixture.write(
        "program/train.taas",
        include_str!("../../../examples/xor_model/train.taas"),
    );
    let predict = fixture.write(
        "program/predict.taas",
        include_str!("../../../examples/xor_model/predict.taas"),
    );
    fixture.write(
        "program/network.taas",
        include_str!("../../../examples/xor_model/network.taas"),
    );
    let train_exe = fixture.0.join("xor_train.exe");
    let predict_exe = fixture.0.join("xor_predict.exe");
    fixture.build(&train, &train_exe);
    fixture.build(&predict, &predict_exe);
    (train, predict, train_exe, predict_exe)
}

#[test]
fn saved_xor_model_roundtrips_and_predicts_without_training_or_sources() {
    let fixture = Fixture::new();
    let (train, predict, train_exe, predict_exe) = xor_persistence_programs(&fixture);
    let model_a = fixture.0.join("саха модель.json");
    let model_b = fixture.0.join("xor.json");
    for (mut command, path) in [
        (
            {
                let mut c = Command::new(env!("CARGO_BIN_EXE_taas"));
                c.arg(&train);
                c
            },
            &model_a,
        ),
        (Command::new(&train_exe), &model_b),
    ] {
        let result = command.arg(path).current_dir(&fixture.0).output().unwrap();
        assert!(
            result.status.success(),
            "{}",
            String::from_utf8_lossy(&result.stderr)
        );
        let output = String::from_utf8(result.stdout).unwrap();
        assert!(
            output.contains("После: 0.000478") && output.contains("Сохранено:"),
            "{output}"
        );
    }
    assert_eq!(
        std::fs::read(&model_a).unwrap(),
        std::fs::read(&model_b).unwrap()
    );
    for (left, right, expected) in [("0", "0", 0), ("0", "1", 1), ("1", "0", 1), ("1", "1", 0)] {
        let source = Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg(&predict)
            .arg(&model_a)
            .args([left, right])
            .output()
            .unwrap();
        let binary = Command::new(&predict_exe)
            .args([left, right])
            .current_dir(&fixture.0)
            .env("PATH", "")
            .output()
            .unwrap();
        assert!(source.status.success() && binary.status.success());
        assert!(source.stderr.is_empty() && binary.stderr.is_empty());
        assert_eq!(source.stdout, binary.stdout);
        assert!(String::from_utf8(binary.stdout)
            .unwrap()
            .starts_with(&format!("{left} XOR {right} = {expected} (")));
    }
    std::fs::remove_dir_all(fixture.0.join("program")).unwrap();
    let prediction = Command::new(&predict_exe)
        .args(["0", "1"])
        .current_dir(&fixture.0)
        .env("PATH", "")
        .output()
        .unwrap();
    assert!(prediction.status.success());
    assert!(String::from_utf8(prediction.stdout)
        .unwrap()
        .starts_with("0 XOR 1 = 1"));
    let trained = Command::new(train_exe)
        .arg(fixture.0.join("again.json"))
        .current_dir(&fixture.0)
        .env("PATH", "")
        .output()
        .unwrap();
    assert!(
        trained.status.success(),
        "{}",
        String::from_utf8_lossy(&trained.stderr)
    );
    assert_eq!(
        std::fs::read(fixture.0.join("again.json")).unwrap(),
        std::fs::read(model_b).unwrap()
    );
}

#[test]
fn xor_predictor_rejects_bad_inputs_invalid_json_and_incompatible_models() {
    let fixture = Fixture::new();
    let (_, predict, _, predict_exe) = xor_persistence_programs(&fixture);
    let mut cases: Vec<(Vec<&str>, i32, &str)> = vec![
        (vec![], 2, "Использование:"),
        (vec!["0"], 2, "Использование:"),
        (vec!["2", "0"], 2, "0 или 1"),
        (vec!["0.0", "1"], 2, "0 или 1"),
        (vec!["missing.json", "0", "1"], 1, "загрузить"),
    ];
    fixture.write("bad.json", "{\"W1\": [[NaN]]}");
    fixture.write("empty.json", "{}");
    fixture.write(
        "shape.json",
        "{\"W1\":[[0]],\"b1\":[[0]],\"W2\":[[0]],\"b2\":[[0]]}",
    );
    cases.extend([
        (vec!["bad.json", "0", "1"], 1, "JSON"),
        (vec!["empty.json", "0", "1"], 2, "нужны W1"),
        (vec!["shape.json", "0", "1"], 2, "Размеры модели"),
    ]);
    for (args, code, message) in cases {
        let source = Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg(&predict)
            .args(&args)
            .current_dir(&fixture.0)
            .output()
            .unwrap();
        let binary = Command::new(&predict_exe)
            .args(&args)
            .current_dir(&fixture.0)
            .output()
            .unwrap();
        for result in [source, binary] {
            assert_eq!(
                result.status.code(),
                Some(code),
                "{args:?}: {}",
                String::from_utf8_lossy(&result.stderr)
            );
            assert!(result.stdout.is_empty());
            assert!(String::from_utf8(result.stderr).unwrap().contains(message));
        }
    }
}
