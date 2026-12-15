use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

struct Fixture(PathBuf);
impl Fixture {
    fn new() -> Self {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let path = std::env::temp_dir().join(format!("taas-check-{}-{nonce}", std::process::id()));
        std::fs::create_dir(&path).unwrap();
        Self(path)
    }
    fn write(&self, name: &str, text: &str) -> PathBuf {
        let path = self.0.join(name);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, text).unwrap();
        path
    }
    fn check(&self, path: &Path) -> Output {
        Command::new(env!("CARGO_BIN_EXE_taas"))
            .arg("check")
            .arg(path)
            .current_dir(&self.0)
            .stdin(Stdio::null())
            .output()
            .unwrap()
    }
    fn source(&self, source: &str) -> Output {
        self.check(&self.write("main.taas", source))
    }
}
impl Drop for Fixture {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}
fn success(result: Output) -> String {
    assert!(
        result.status.success(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    assert!(result.stderr.is_empty());
    String::from_utf8(result.stdout).unwrap()
}
fn failure(result: Output) -> String {
    assert_eq!(result.status.code(), Some(1));
    assert!(result.stdout.is_empty());
    String::from_utf8(result.stderr).unwrap()
}

#[test]
fn check_never_executes_top_level_modules_functions_io_or_training() {
    let fixture = Fixture::new();
    fixture.write("helper.taas", "киллэр \"файл\" ф; ф.суруй(\"module-effect.txt\", \"bad\"); үлэ work() { ф.суруй(\"call-effect.txt\", \"bad\") }");
    let output = success(fixture.source(
        r#"
        киллэр "файл" ф
        киллэр "helper" h
        h.work()
        ф.суруй("main-effect.txt", "bad")
        суруй("THIS MUST NOT PRINT")
        баар text = ф.аах("nonexistent-data.txt")
        аах()
        сөп тухары { h.work() }
    "#,
    ));
    assert!(output.contains("файлов: 2"));
    assert!(!output.contains("THIS MUST NOT PRINT"));
    assert_eq!(std::fs::read_dir(&fixture.0).unwrap().count(), 2);
    success(fixture.source("суруй(1 / 0)")); // Static check is not execution or a proof of runtime safety.
}

#[test]
fn unknown_unicode_name_reports_source_column_and_spelling_suggestion() {
    let fixture = Fixture::new();
    let source = "баар число = 5\nсуруй(чисол)";
    let path = fixture.write("саха.taas", source);
    let error = failure(fixture.check(&path));
    assert!(
        error.contains("саха.taas:2:7")
            && error.contains("чисол")
            && error.contains("имелось в виду «число»"),
        "{error}"
    );
    assert!(error.contains("суруй(чисол)") && error.contains('^'));
    let nested = failure(fixture.source("баар число = 5\nүлэ f() { биэр f\"ҕ {чисол}\" }"));
    assert!(
        nested.contains("чисол") && nested.contains("число"),
        "{nested}"
    );
}

#[test]
fn scopes_closures_shadowing_recursion_and_forward_globals_are_accepted() {
    let fixture = Fixture::new();
    success(fixture.source(r#"
        үлэ f(n) { өскөтүн n <= 0 буоллаҕына биэр later; биэр g(n - 1) }
        үлэ g(n) { биэр f(n) }
        баар later = 7
        баар saved = суох
        { баар x = 2; үлэ local(n) { өскөтүн n == 0 буоллаҕына биэр x; биэр local(n - 1) }; saved = үлэ() { биэр local(3) } }
        суруй(f(2), saved())
        хас i, x иһигэр нүөмэрдээ([1, 2]) { баар y = x; суруй(i, y) }
        класс кылаас { үлэ иниц(бэйэ, x) { бэйэ.x = x }; үлэ get(бэйэ) { биэр бэйэ.x } }
        баар item = класс(1)
        суруй(item.get())
    "#));
}

#[test]
fn expired_locals_initialization_reads_and_unknown_assignments_are_rejected() {
    let fixture = Fixture::new();
    for source in [
        "суруй(x); баар x = 1",
        "{ баар x = 1 }; суруй(x)",
        "баар x = x + 1",
        "үлэ f() { биэр typo }",
        "missing = 1",
        "missing += 1",
        "үлэ outer() { үлэ inner() { биэр late_local }; баар late_local = 1 }",
    ] {
        let error = failure(fixture.source(source));
        assert!(error.contains("не объявлено"), "{source}: {error}");
    }
}

#[test]
fn known_function_alias_lambda_and_constructor_arities_are_checked() {
    let fixture = Fixture::new();
    for source in [
        "үлэ f(x, y) { биэр x }; f(1)",
        "үлэ f(x) { биэр x }; баар alias = f; alias()",
        "баар f = үлэ(x) { биэр x }; f(1, 2)",
        "C кылаас { үлэ иниц(бэйэ, x) { бэйэ.x = x } }; C()",
    ] {
        let error = failure(fixture.source(source));
        assert!(
            error.contains("число аргументов") && error.contains('^'),
            "{source}: {error}"
        );
    }
}

#[test]
fn standard_function_arities_and_module_member_suggestions_are_checked() {
    let fixture = Fixture::new();
    for source in [
        "уһуна()",
        "аргуменнар(1)",
        "киллэр \"строка\" с; с.разбить(\"a\", \"b\", \"c\")",
        "киллэр \"тензор\" т; т.сохранить(\"weights.json\")",
    ] {
        let error = failure(fixture.source(source));
        assert!(error.contains("число аргументов"), "{error}");
    }
    let error = failure(fixture.source("киллэр \"строка\" с; с.разбть(\"x\")"));
    assert!(
        error.contains("разбить") && error.contains("разбть"),
        "{error}"
    );
    let error = failure(fixture.source("киллэр \"тензор\" т; т.төгүллээ([[1]], [[2]])"));
    assert!(error.contains("В модуле нет имени"));
    success(fixture.source("суруй(); суруй(1, 2, 3); синус(0, 42); аах(); нүөмэрдээ([])"));
}

#[test]
fn imports_are_checked_transitively_with_their_own_sources_and_function_arities() {
    let fixture = Fixture::new();
    fixture.write("lib/helper.taas", "үлэ sum(x, y) { биэр x + y }");
    fixture.write(
        "lib/entry.taas",
        "киллэр \"helper\" h; үлэ value() { биэр h.sum(1, 2) }",
    );
    let main = fixture.write(
        "main.taas",
        "киллэр \"lib/entry\" m курдук; суруй(m.value())",
    );
    assert!(success(fixture.check(&main)).contains("файлов: 3"));
    fixture.write(
        "lib/entry.taas",
        "киллэр \"helper\" h; үлэ value() { биэр h.sum(1) }",
    );
    let error = failure(fixture.check(&main));
    assert!(
        error.contains("entry.taas:1:") && error.contains("число аргументов"),
        "{error}"
    );
    fixture.write("lib/helper.taas", "үлэ sum(x, y) { биэр опечатка }");
    let error = failure(fixture.check(&main));
    assert!(
        error.contains("helper.taas:1:") && error.contains("опечатка"),
        "{error}"
    );
}

#[test]
fn missing_imports_cycles_and_syntax_or_declaration_errors_fail_without_execution() {
    let fixture = Fixture::new();
    assert!(
        failure(fixture.source("үлэ never() { киллэр \"missing\" }; суруй(1)"))
            .contains("не найден")
    );
    fixture.write("helper.taas", "киллэр \"main\" m");
    assert!(failure(fixture.source("киллэр \"helper\" h")).contains("Циклический импорт"));
    assert!(failure(fixture.source("баар x = @")).contains("main.taas:1:10"));
    assert!(failure(fixture.source("баар x = 1; баар x = 2")).contains("уже объявлено"));
    assert!(failure(fixture.source("тохтоо")).contains("цикла"));
}

#[test]
fn dynamic_callable_parameters_dictionaries_and_rebindings_are_not_guessed() {
    let fixture = Fixture::new();
    success(fixture.source(
        r#"
        үлэ apply(f, x) { биэр f(x) }
        баар d = {"fn": үлэ(x) { биэр x }}
        суруй(apply(d.fn, 1))
        баар f = үлэ(x) { биэр x }
        f = үлэ(x, y) { биэр x + y }
        суруй(f(1, 2))
        киллэр "тензор" т
        үлэ argument_shadows_module(т) { биэр т.любое_поле(1, 2, 3) }
    "#,
    ));
}

#[test]
fn every_repository_example_checks_including_nested_training_and_prediction_sources() {
    let fixture = Fixture::new();
    fn walk(path: &Path, fixture: &Fixture) {
        for entry in std::fs::read_dir(path).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                walk(&path, fixture);
            } else if path.extension().and_then(|e| e.to_str()) == Some("taas") {
                let mode = path
                    .components()
                    .find_map(|part| match part.as_os_str().to_str() {
                        Some("game") => Some("--game"),
                        Some("story") => Some("--story"),
                        _ => None,
                    });
                if let Some(mode) = mode {
                    success(
                        Command::new(env!("CARGO_BIN_EXE_taas"))
                            .args(["check", mode])
                            .arg(&path)
                            .output()
                            .unwrap(),
                    );
                } else {
                    success(fixture.check(&path));
                }
            }
        }
    }
    walk(
        &Path::new(env!("CARGO_MANIFEST_DIR")).join("../../examples"),
        &fixture,
    );
}

#[test]
fn check_story_is_explicit_and_checks_arity_without_running_callbacks() {
    let fixture = Fixture::new();
    let program = r#"киллэр "кэпсээн" к курдук
үлэ choose() { к.эт("конец") }
к.эт("вопрос")
к.талыы("а", choose, "б", choose)
суруй(1 / 0)"#;
    let check = |text| {
        Command::new(env!("CARGO_BIN_EXE_taas"))
            .args(["check", "--story"])
            .arg(fixture.write("main.taas", text))
            .output()
            .unwrap()
    };
    success(check(program));
    assert!(failure(fixture.source(program)).contains("не найден"));
    assert!(failure(check("киллэр \"кэпсээн\" к курдук\nк.талыы(1)")).contains("число аргументов"));
    assert!(failure(check("киллэр \"кэпсээн\" к курдук\nк.typo()")).contains("В модуле нет имени"));
}

#[test]
fn check_command_rejects_bad_usage_and_missing_source() {
    for args in [
        vec!["check"],
        vec!["check", "missing.taas"],
        vec!["check", "one.taas", "two.taas"],
    ] {
        let result = Command::new(env!("CARGO_BIN_EXE_taas"))
            .args(args)
            .output()
            .unwrap();
        assert!(!result.status.success());
        assert!(!result.stderr.is_empty());
    }
}

#[test]
fn check_reports_known_argument_types_at_the_argument() {
    let fixture = Fixture::new();
    let error =
        failure(fixture.source("үлэ эб(а: БЧ64, б: БЧ64): БЧ64 { биэр а + б }\nэб(\"2\", 3)"));
    assert!(
        error.contains("Аргумент «а» ожидает БЧ64, получено строка"),
        "{error}"
    );
    assert!(error.contains(":2:4"), "{error}");
    success(fixture.source("үлэ эб(а: БЧ64): БЧ64 { биэр а }; эб(2)"));
}

#[test]
fn check_uses_imported_signatures_and_annotated_results() {
    let fixture = Fixture::new();
    fixture.write("math.taas", "үлэ f(x: УЧ32): УЧ32 { биэр x }");
    let error =
        failure(fixture.source("киллэр \"math\" м\nүлэ g(x: БЧ64) { биэр x }\ng(м.f(УЧ32(0.5)))"));
    assert!(
        error.contains("Аргумент «x» ожидает БЧ64, получено УЧ32"),
        "{error}"
    );
    let error = failure(fixture.source("киллэр \"math\" м\nм.f(0.5)"));
    assert!(error.contains("ожидает УЧ32, получено УЧ64"), "{error}");
    success(fixture.source("киллэр \"math\" м\nм.f(УЧ32(0.5))"));
}

#[test]
fn check_defers_unknown_arguments_and_reassigned_functions_to_runtime() {
    let fixture = Fixture::new();
    success(fixture.source(
        r#"
        үлэ f(x: БЧ64) { биэр x }
        үлэ g(value) { биэр f(value) }
        f = үлэ(x) { биэр x }
        f("строка")
    "#,
    ));
    success(fixture.source(
        r#"
        үлэ f(x: БЧ64) { биэр x }
        үлэ g(value) { биэр f(value) }
    "#,
    ));
}

#[test]
fn check_reports_known_initializer_and_assignment_mismatches() {
    let fixture = Fixture::new();
    for source in [
        "баар x: БЧ64 = \"три\"",
        "баар x: БЧ64 = 2\nx = \"три\"",
        "баар x: БЧ64 = 2; үлэ f() { x = \"три\" }",
        "үлэ f(x: БЧ64) { x = \"три\" }",
    ] {
        let error = failure(fixture.source(source));
        assert!(
            error.contains("Переменная «x» ожидает БЧ64, получено строка"),
            "{error}"
        );
    }
    success(fixture.source(
        r#"
        баар x: БЧ64 = 2
        баар y = x
        y = "динамическая переменная"
        { баар x = "локальная"; x = 1.0 }
        x = 3
    "#,
    ));
}

#[test]
fn check_validates_explicit_returns_in_their_own_function() {
    let fixture = Fixture::new();
    let error = failure(fixture.source("үлэ яркость(): УЧ32 {\n    биэр 0.5\n}"));
    assert!(
        error.contains("Возвращаемое значение ожидает УЧ32, получено УЧ64"),
        "{error}"
    );
    assert!(error.contains(":2:10"), "{error}");
    let error = failure(fixture.source("үлэ f(): БЧ64 { биэр }"));
    assert!(error.contains("получено пустое значение"), "{error}");
    success(fixture.source(
        r#"
        үлэ outer(x: БЧ64): БЧ64 {
            үлэ inner() { биэр "свой результат" }
            биэр x
        }
        үлэ dynamic(x): БЧ64 {
            баар a: БЧ64 = x
            a = x
            биэр x
        }
    "#,
    ));
}

#[test]
fn game_check_warns_about_self_without_executing_or_rejecting_dynamic_calls() {
    let fixture = Fixture::new();
    let run = |source: &str| {
        let path = fixture.write("collision.taas", source);
        let output = Command::new(env!("CARGO_BIN_EXE_taas"))
            .args(["check", "--game"])
            .arg(path)
            .current_dir(&fixture.0)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "{}",
            String::from_utf8_lossy(&output.stderr)
        );
        assert!(!String::from_utf8_lossy(&output.stdout).contains("DO NOT RUN"));
        String::from_utf8(output.stderr).unwrap()
    };
    let src = "киллэр \"оонньуу\" о курдук\nо.спрайт(1, \"fox\", 50, 50)\nсуруй(\"DO NOT RUN\", о.таарыйсаллар(1, 1))\n";
    let warning = run(src);
    assert!(
        warning.contains("collision.taas:3:") && warning.contains("самого себя"),
        "{warning}"
    );
    assert!(run("киллэр \"оонньуу\" о курдук\nбаар n = 0\nсуруй(о.таарыйсаллар(1, n))").is_empty());
}
