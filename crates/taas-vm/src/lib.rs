pub mod builtins;
mod clock;
pub mod runtime;
pub mod stdlib;

pub use builtins::builtin_names;
pub use runtime::Vm;
pub use stdlib::ModuleBuilder;
pub use taas_bytecode::compile_source as compile;
use taas_bytecode::value::Value;

pub fn run_source(src: &str) -> Result<Value, String> {
    let func = compile(src)?;
    let mut vm = Vm::new(false);
    vm.run(func)
}

pub fn run_capture(src: &str) -> Result<Vec<String>, String> {
    let func = compile(src)?;
    let mut vm = Vm::new(true);
    vm.run(func)?;
    Ok(vm.take_output())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_sakha_basics_and_if() {
        let code = r#"
            уур аат = "Айсен"
            уур саас = 15
            өскөтүн саас >= 14 буоллаҕына {
                суруй("Дорообо, " + аат)
            } атыннык {
                суруй("Эдэр")
            }
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["Дорообо, Айсен"]);
    }

    #[test]
    fn test_recursion_fib() {
        let code = r#"
            үлэтэ фиб(n) {
                өскөтүн n <= 1 буоллаҕына {
                    төннөр n
                }
                төннөр фиб(n - 1) + фиб(n - 2)
            }
            суруй(фиб(10))
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["55"]);
    }

    #[test]
    fn test_while_and_arrays() {
        let code = r#"
            уур тиһик = [10, 20, 30]
            эп(тиһик, 40)
            тиһик[1] = 25
            уур сумма = 0
            уур i = 0
            тухары i < уһуна(тиһик) {
                сумма = сумма + тиһик[i]
                i = i + 1
            }
            суруй(сумма)
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["105"]);
    }

    #[test]
    fn test_sov_syntax_and_range() {
        let code = r#"
            баар x = 1
            арай x == 1 буоллаҕына
                ("сөп")суруй
            атыннык
                ("сыыһа")суруй

            баар саас = 2
            арай саас иһигэр (-1000 тэн 3 дылы) буоллаҕына
                ("кыра")суруй
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["сөп", "кыра"]);
    }

    #[test]
    fn test_multithreading_with_channel() {
        let code = r#"
            баар ch = сүүрүк()
            үлэ үлэһит {
                (ch, 42)ыыт
            }
            үлэһит тэҥҥэ саҕалаа
            баар түмүк = (ch)ыл
            (түмүк)суруй
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["42"]);
    }

    #[test]
    fn test_v1_tense_lazy_and_dialect() {
        let code = r#"
            үлэ көрдөрөр икки_төгүл(x) {
                биэр x * 2 + 1
            }

            // -ыа = ленивое обещание; дуо = вычислить
            баар эрэннэрии = (20)икки_төгүл-ыа
            баар бэлэм = (20)икки_төгүл-бит
            (эрэннэрии дуо)суруй
            (бэлэм)суруй

            // Диалект: һуох == суох, пустой массив
            һуох тиһик []
            (тиһик, 7)эп
            (тиһик)суруй

            // SOV-сравнение с падежом и без него
            баар z = 15.0
            арай z 12.0 -тэҥ улахан буоллаҕына z = 12.0
            арай z 10.0 улахан буоллаҕына z = 10.0
            (z)суруй

        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["41", "41", "[7]", "10"]);
    }

    #[test]
    fn test_classes_and_methods() {
        let code = include_str!("../../../examples/classes.taas");
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["12 15 101"]);
    }

    #[test]
    fn test_minus_without_spaces() {
        let code = r#"
            баар a = 5
            баар b = 2
            суруй(a-b)
            үлэ сигм(x) { биэр x }
            ((3)сигм-бит)суруй
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["3", "3"]);
    }

    #[test]
    fn test_closures_capture_and_share() {
        let code = r#"
            үлэ тас(x) {
                үлэ ис() { биэр x }
                биэр ис()
            }
            суруй(тас(7))

            үлэ ааҕааччы() {
                баар n = 0
                үлэ эбии_биир() {
                    n = n + 1
                    биэр n
                }
                биэр эбии_биир
            }
            баар c = ааҕааччы()
            c()
            c()
            суруй(c())

            үлэ тас2() {
                үлэ фак(k) {
                    өскөтүн k <= 1 буоллаҕына { биэр 1 }
                    биэр k * фак(k - 1)
                }
                биэр фак(5)
            }
            суруй(тас2())

            баар тиһик = []
            баар i = 0
            тухары i < 3 {
                баар j = i * 10
                үлэ тут() { биэр j }
                эп(тиһик, тут)
                i = i + 1
            }
            суруй(тиһик[0](), тиһик[2]())
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["7", "3", "120", "0 20"]);
    }

    #[test]
    fn test_logical_short_circuit() {
        let code = r#"
            үлэ ыарахан() {
                суруй("ааҕылынна")
                биэр сөп
            }
            арай сыыһа уонна ыарахан() буоллаҕына суруй("?")
            арай сөп эбэтэр ыарахан() буоллаҕына суруй("эбэтэр")
            суруй(1 уонна 2, суох эбэтэр 0)
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["эбэтэр", "сөп сыыһа"]);
    }

    #[test]
    fn test_vm_recovers_after_error() {
        let mut vm = Vm::new(true);
        assert!(vm.run(compile("суруй(1 / 0)").unwrap()).is_err());
        vm.run(compile("суруй(\"эрэ\")").unwrap()).unwrap();
        assert_eq!(vm.take_output(), vec!["эрэ"]);
    }

    #[test]
    fn test_user_can_override_suruj() {
        let code = r#"
            баар т = []
            үлэ суруй(x) { эп(т, x) }
            суруй(5)
            биэр т
        "#;
        let mut vm = Vm::new(true);
        let val = vm.run(compile(code).unwrap()).unwrap();
        assert_eq!(val.to_string(), "[5]");
        assert!(vm.take_output().is_empty());
    }

    #[test]
    fn test_sov_compare_with_negative_number() {
        let code = r#"
            баар z = -20.0
            арай z -12.0 кыра буоллаҕына z = -12.0
            баар a = 5
            арай a - 3 2 тэҥ буоллаҕына суруй("тэҥ")
            суруй(z, a -1)
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["тэҥ", "-12 4"]);
    }

    #[test]
    fn test_runtime_error_has_line() {
        let err = run_capture("баар a = 1\n\nсуруй(a / 0)").unwrap_err();
        assert!(err.starts_with("Толоруу сыыһата (3):"), "{err}");
    }

    #[test]
    fn test_trace_records_last_value_and_count() {
        let code =
            "баар i = 0\nтухары i < 5 {\n    i = i + 1\n}\nүлэ f(x) { биэр x }\nбаар p = (2)f-ыа";
        let mut vm = Vm::new(true);
        vm.enable_trace();
        vm.run(compile(code).unwrap()).unwrap();
        let trace = vm.take_trace();
        assert_eq!(trace[&1].0.to_string(), "0");
        assert_eq!((trace[&3].0.to_string(), trace[&3].1), ("5".to_string(), 5));
        assert!(matches!(trace[&6].0, Value::Thunk { .. }));
    }

    #[test]
    fn test_sov_while_loop() {
        let code = r#"
            баар i = 0
            баар n = 4
            баар сумма = 0
            i < n тухары {
                сумма = сумма + i
                i = i + 1
            }
            баар k = 3
            k 0 улахан тухары { k = k - 1 }
            тухары k < 2 { k = k + 1 }
            суруй(сумма, i, k)
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["6 4 2"]);
    }

    #[test]
    fn test_tal_pattern_matching() {
        let code = r#"
            үлэ кэрт(саас) {
                тал саас {
                    0 тэн 6 дылы => ("Оҕо саада")суруй
                    7 тэн 17 дылы => ("Оскуола")суруй
                    атын => ("Улахан киһи")суруй
                }
            }
            (4)кэрт
            (15.5)кэрт
            (40)кэрт

            баар кун = "субуота"
            тал кун {
                "субуота", "баскыһыанньа" => {
                    ("Сынньалаҥ")суруй
                }
                атын => ("Үлэ")суруй
            }

            баар ахсаан = 0
            тал 2 + 1 {
                1 => ахсаан = 10
                3 => ахсаан = 30
            }
            (ахсаан)суруй
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(
            out,
            vec!["Оҕо саада", "Оскуола", "Улахан киһи", "Сынньалаҥ", "30"]
        );
    }

    #[test]
    fn test_kor_is_a_plain_name_again() {
        let code = "үлэ көр(x) { биэр x * 2 }\nбаар тал_ = (21)көр\nсуруй(тал_)";
        assert_eq!(run_capture(code).unwrap(), vec!["42"]);
    }

    #[test]
    fn test_lambdas_and_host_callbacks() {
        let code = r#"
            үлэ иккитэ(f, x) {
                биэр f(f(x))
            }
            баар k = 3
            баар түмүк = иккитэ(үлэ(v) { биэр v + k }, 10)
            суруй(түмүк)
        "#;
        assert_eq!(run_capture(code).unwrap(), vec!["16"]);

        // Хостовая функция вызывает лямбду TaasLang обратно через vm.call_value
        let mut vm = Vm::new(true);
        let apply = vm.add_host_fn("ыыт_колбэк", |vm, args| {
            vm.call_value(args[0].clone(), vec![Value::Int(21)])
        });
        let m = ModuleBuilder::new("тургутуу").val("ыыт", apply).build();
        vm.register_module("тургутуу", m);
        vm.run(
            compile(
                r#"
                киллэр "тургутуу" т
                баар y = 2
                суруй(т.ыыт(үлэ(x) { биэр x * y }))
            "#,
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(vm.take_output(), vec!["42"]);
    }

    #[test]
    fn test_file_modules_and_stdlib() {
        let dir = std::env::temp_dir().join("taas_mod_test");
        let _ = std::fs::create_dir_all(&dir);
        let mod_path = dir.join("ахсаан_көмө.taas");
        std::fs::write(
            &mod_path,
            r#"
            баар кистэлэҥ = 100
            үлэ ис() { биэр кистэлэҥ }
            баар ахсаан = 0
            үлэ көрдөрөр эбии_кэрт(x) {
                ахсаан = ахсаан + 1
                биэр x + ис() + ахсаан
            }
            "#,
        )
        .unwrap();

        let mut vm = Vm::new(true);
        vm.set_base_dir(dir.clone());
        vm.run(
            compile(
                r#"
                киллэр "ахсаан_көмө" к
                киллэр "таас"
                суруй(к.эбии_кэрт(5), к.эбии_кэрт(5))
                баар r = таас.ыыт("суруй(2 + 3)")
                суруй(r.тахсыы[0], r.алҕас == "")
            "#,
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(vm.take_output(), vec!["106 107", "5 сөп"]);

        let mut vm2 = Vm::new(true);
        vm2.set_base_dir(dir.clone());
        vm2.run(compile("киллэр \"ахсаан_көмө\" к\nсуруй(к.кистэлэҥ, к.ис())").unwrap())
            .unwrap();
        assert_eq!(vm2.take_output(), vec!["100 100"]);

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn test_step_limit_stops_infinite_loop() {
        let mut vm = Vm::new(true);
        vm.set_step_limit(Some(10_000));
        let err = vm.run(compile("тухары сөп { }").unwrap()).unwrap_err();
        assert!(err.contains("[тыын]"), "{err}");
        vm.run(compile("суруй(1)").unwrap()).unwrap();
        assert_eq!(vm.take_output(), vec!["1"]);
    }

    #[test]
    fn test_thread_output_is_captured() {
        let code = r#"
            баар ch = сүүрүк()
            үлэ үлэһит {
                суруй("потоктан")
                (ch, 1)ыыт
            }
            үлэһит тэҥҥэ саҕалаа
            (ch)ыл
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["потоктан"]);
    }

    #[test]
    fn test_int_overflow_and_zero_rem_are_errors_not_panics() {
        let err = run_capture("суруй(9223372036854775807 + 1)").unwrap_err();
        assert!(err.contains("overflow"), "{err}");
        let err = run_capture("суруй((0 - 9223372036854775807 - 1) * -1)").unwrap_err();
        assert!(err.contains("overflow"), "{err}");
        let err = run_capture("суруй(5 % 0)").unwrap_err();
        assert!(err.contains("Нуулга түҥэтии"), "{err}");
    }

    #[test]
    fn test_float_zero_is_falsy_like_int_zero() {
        let out = run_capture(
            r#"
            арай 0.0 буоллаҕына ("float-да")суруй атыннык ("float-суох")суруй
            арай 0 буоллаҕына ("int-да")суруй атыннык ("int-суох")суруй
            арай 0.5 буоллаҕына ("да")суруй атыннык ("суох")суруй
        "#,
        )
        .unwrap();
        assert_eq!(out, vec!["float-суох", "int-суох", "да"]);
    }

    #[test]
    fn test_min_max_keep_int_and_array_identity_eq() {
        let out = run_capture(
            r#"
            баар т = [10, 20, 30]
            суруй(т[мин(1, 2)], т[макс(0, 1)])
            баар a = [1, 2]
            суруй(a == a, a == [1, 2])
        "#,
        )
        .unwrap();
        assert_eq!(out, vec!["20 20", "сөп сыыһа"]);
    }

    #[test]
    fn random_is_inclusive_for_integers_half_open_for_floats_and_checks_arguments() {
        let out = run_capture(
            r#"
            баар көрүлүннэ = [сыыһа, сыыһа, сыыһа, сыыһа, сыыһа, сыыһа]
            баар таһыгар = 0
            хас i иһигэр 0..2000 {
                баар n = түбэһиэх(6, 1)
                өскөтүн n < 1 эбэтэр n > 6 буоллаҕына { таһыгар += 1 } атыннык { көрүлүннэ[n - 1] = сөп }
                баар f = түбэһиэх(0.5, 1.5)
                өскөтүн f < 0.5 эбэтэр f >= 1.5 буоллаҕына { таһыгар += 1 }
            }
            суруй(таһыгар, көрүлүннэ)
            суруй(түбэһиэх(7, 7))
        "#,
        )
        .unwrap();
        assert_eq!(out, vec!["0 [сөп, сөп, сөп, сөп, сөп, сөп]", "7"]);
        for bad in ["түбэһиэх(1)", "түбэһиэх(1, \"2\")", "түбэһиэх(1, 2, 3)"] {
            assert!(run_capture(bad).is_err(), "{bad}");
        }
    }

    #[test]
    fn test_self_referential_array_prints_without_deadlock() {
        let out = run_capture("баар a = []\n(a, a)эп\nсуруй(a)").unwrap();
        assert!(out[0].contains('…'), "{:?}", out);
    }
}

#[cfg(test)]
mod removed_syntax_tests {
    use super::*;

    #[test]
    fn former_modifiers_are_ordinary_identifiers() {
        let output = run_capture(
            r#"
            баар ааттаммат = 1
            баар харыс = 2
            баар көмүллүбэтэх = 3
            баар буоллун = 4
            суруй(ааттаммат + харыс + көмүллүбэтэх + буоллун)
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["10"]);
    }

    #[test]
    fn removed_burial_statement_is_not_accepted() {
        assert!(compile("көмүллүбэтэх суох буоллун").is_err());
    }
}

#[cfg(test)]
mod core_scope_tests {
    #[test]
    fn builtins_do_not_include_studio_or_audio_features() {
        let names = super::builtin_names();
        for removed in [
            "слайдер",
            "галочка",
            "талыы",
            "иһит",
            "долгун",
            "спектр",
            "бириэмэ",
        ] {
            assert!(!names.iter().any(|name| name == removed), "{removed}");
        }
    }
}

#[cfg(test)]
mod expression_tests {
    use super::*;

    #[test]
    fn conditionals_select_one_branch_and_work_in_expression_positions() {
        let output = run_capture(
            r#"
            үлэ бэлиэ(барыта) { биэр арай барыта >= 0.0 буоллаҕына 1 атыннык 0 }
            баар x = арай сыыһа буоллаҕына 1 / 0 атыннык 7
            баар y = арай сөп буоллаҕына арай сыыһа буоллаҕына 2 атыннык 3 атыннык 4
            суруй(бэлиэ(0), бэлиэ(-1), x, y, (арай сөп буоллаҕына 5 атыннык 0) + 2)
            суруй([арай сөп буоллаҕына "а" атыннык "б"][0])
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["1 0 7 3 7", "а"]);
    }

    #[test]
    fn conditional_expression_requires_else() {
        let err = compile("баар x = арай сөп буоллаҕына 1").unwrap_err();
        assert!(err.contains("атыннык"), "{err}");
    }

    #[test]
    fn compound_assignments_work_for_globals_locals_and_captures() {
        let output = run_capture(
            r#"
            баар x = 10
            x+=2
            x-=3
            x*=4
            x%=7
            x/=2
            үлэ тоҕо() {
                баар n = 1
                үлэ эппит() { n += 2 }
                эппит()
                n *= 3
                биэр n
            }
            суруй(x, тоҕо())
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["0.5 9"]);
    }

    #[test]
    fn compound_assignment_evaluates_receiver_and_index_once_in_order() {
        let output = run_capture(
            r#"
            баар events = ""
            баар a = [10]
            үлэ массив() { events += "a"; биэр a }
            үлэ индекс() { events += "i"; биэр 0 }
            үлэ ут() { events += "v"; биэр 2 }
            массив()[индекс()] += ут()
            Слот кылаас { үлэ иниц(бэйэ) { бэйэ.n = 5 } }
            баар s = Слот()
            үлэ объект() { events += "o"; биэр s }
            объект().n *= ут()
            суруй(a[0], s.n, events)
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["12 10 aivov"]);
    }

    #[test]
    fn ranges_respect_endpoints_empty_ranges_and_match_arms() {
        let output = run_capture(
            r#"
            суруй(0 иһигэр 0..3, 3 иһигэр 0..3, 3 иһигэр 0..=3)
            суруй(2 иһигэр 2..2, 2 иһигэр 2..=2, 2 иһигэр 3..1)
            суруй(2.5 иһигэр 0..3, 3.0 иһигэр 0..3, 3.0 иһигэр 0..=3)
            суруй(3 иһигэр (0 тэн 3 дылы), 2 иһигэр [1, 2, 3])
            тал 3 { 0..3 => суруй("no") 0..=3 => суруй("yes") }
            суруй(0..3, 0..=3)
        "#,
        )
        .unwrap();
        assert_eq!(
            output,
            vec![
                "сөп сыыһа сөп",
                "сыыһа сөп сыыһа",
                "сөп сыыһа сөп",
                "сөп сөп",
                "yes",
                "0..3 0..=3"
            ]
        );
    }

    #[test]
    fn invalid_assignments_and_index_errors_are_reported() {
        assert!(compile("(1 + 2) += 3").is_err());
        for code in [
            "баар a = [1]; a[2] += 1",
            "баар a = [1]; a[-1] *= 2",
            "баар a = 1; a /= 0",
            "баар a = 1; a %= 0",
        ] {
            assert!(run_source(code).is_err(), "{code}");
        }
        assert_eq!(
            run_capture("суруй(5 / 2, 5 % 2, сыыһа уонна (1 / 0), сөп эбэтэр (1 / 0))").unwrap(),
            vec!["2.5 1 сыыһа сөп"]
        );
    }
}

#[cfg(test)]
mod scope_tests {
    use super::*;

    #[test]
    fn blocks_shadow_locals_and_assign_to_outer_bindings() {
        let output = run_capture(
            r#"
            баар x = 10
            { баар x = x + 1; { x += 2 }; суруй(x) }
            { x += 1 }
            суруй(x)
            үлэ f(x) { { баар x = x + 5; суруй(x) }; биэр x }
            суруй(f(2))
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["13", "11", "7", "2"]);
    }

    #[test]
    fn declarations_are_unique_across_binding_kinds_in_one_scope() {
        for code in [
            "баар x = 1; баар x = 2",
            "{ баар x = 1; баар x = 2 }",
            "үлэ f(x, x) { биэр x }",
            "үлэ f(x) { баар x = 2 }",
            "баар x = 1; үлэ x() {}",
            "үлэ x() {}; баар x = 1",
            "X кылаас {}; X кылаас {}",
            "киллэр \"файл\" x; баар x = 1",
            "киллэр \"файл\" x; киллэр \"таас\" x",
            "{ үлэ f() {}; үлэ f() {} }",
            "{ X кылаас {}; баар X = 1 }",
        ] {
            let err = compile(code).unwrap_err();
            assert!(err.contains("Ошибка объявления"), "{code}: {err}");
        }
        let err = compile("баар x = 1\nбаар x = 2").unwrap_err();
        assert!(err.contains("(2)") && err.contains("'x'"), "{err}");
    }

    #[test]
    fn unknown_names_and_expired_locals_report_runtime_errors() {
        for code in [
            "{ баар x = 1 }; суруй(x)",
            "{ баар x = 1 }; x = 2",
            "missing = 1",
            "{ баар x = x + 1 }",
        ] {
            let err = run_source(code).unwrap_err();
            assert!(err.contains("Толоруу сыыһата"), "{code}: {err}");
        }
    }

    #[test]
    fn repl_redeclaration_keeps_value_and_does_not_run_initializer() {
        let mut vm = Vm::new(true);
        vm.run(compile("баар x = 5; баар calls = 0; үлэ bump() { calls += 1; биэр 99 }").unwrap())
            .unwrap();
        let err = vm.run(compile("баар x = bump()").unwrap()).unwrap_err();
        assert!(err.contains("'x'"), "{err}");
        vm.run(compile("x += 2; суруй(x, calls)").unwrap()).unwrap();
        assert_eq!(vm.take_output(), vec!["7 0"]);
    }

    #[test]
    fn closures_share_a_cell_after_block_exit_and_preserve_local_recursion() {
        let output = run_capture(
            r#"
            баар inc = суох
            баар read = суох
            {
                баар x = 0
                inc = үлэ() { x += 1 }
                read = үлэ() { биэр x }
            }
            inc()
            inc()
            суруй(read())
            {
                үлэ fact(n) { биэр арай n <= 1 буоллаҕына 1 атыннык n * fact(n - 1) }
                суруй(fact(5))
            }
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["2", "120"]);
    }

    #[test]
    fn loop_iterations_capture_independent_local_cells() {
        let output = run_capture(
            r#"
            баар funcs = []
            баар i = 0
            i < 3 тухары {
                баар x = i
                эп(funcs, үлэ() { x += 10; биэр x })
                i += 1
            }
            суруй(funcs[0](), funcs[1](), funcs[0](), funcs[2]())
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["10 11 20 12"]);
    }

    #[test]
    fn escaping_closure_survives_runtime_error_in_its_scope() {
        let mut vm = Vm::new(true);
        let code = r#"
            баар saved = суох
            { баар x = 7; saved = үлэ() { x += 1; биэр x }; 1 / 0 }
        "#;
        assert!(vm.run(compile(code).unwrap()).is_err());
        vm.run(compile("суруй(saved(), saved())").unwrap()).unwrap();
        assert_eq!(vm.take_output(), vec!["8 9"]);
    }

    #[test]
    fn first_builtin_override_is_allowed_but_second_declaration_is_not() {
        let mut vm = Vm::new(true);
        vm.run(compile("үлэ уһуна(x) { биэр 42 }").unwrap())
            .unwrap();
        assert!(vm.run(compile("баар уһуна = 0").unwrap()).is_err());
        vm.run(compile("суруй(уһуна([]))").unwrap()).unwrap();
        assert_eq!(vm.take_output(), vec!["42"]);
    }

    #[test]
    fn modules_have_independent_declarations() {
        let suffix = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("taas_scope_{suffix}"));
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["one", "two"] {
            std::fs::write(
                dir.join(format!("{name}.taas")),
                "баар n = 1; үлэ inc() { n += 1; биэр n }",
            )
            .unwrap();
        }
        let mut vm = Vm::new(true);
        vm.set_base_dir(dir.clone());
        vm.run(
            compile("киллэр \"one\"; киллэр \"two\"; суруй(one.inc(), one.inc(), two.inc())")
                .unwrap(),
        )
        .unwrap();
        assert_eq!(vm.take_output(), vec!["2 3 2"]);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(test)]
mod immutable_tests {
    use super::*;

    #[test]
    fn user_example_and_both_range_spellings_work() {
        assert_eq!(
            run_capture(include_str!("../../../examples/immutable.taas")).unwrap(),
            vec!["топпун"]
        );
        assert_eq!(run_capture("тыытыллабат lo = 5; тыытыллабат hi = 10; суруй(5 иһигэр (lo тан hi дылы), 10 иһигэр (lo тэн hi дылы), 11 иһигэр (lo тан hi дылы))").unwrap(), vec!["сөп сөп сыыһа"]);
    }

    #[test]
    fn direct_and_captured_reassignments_are_compile_errors() {
        for op in ["=", "+=", "-=", "*=", "/=", "%="] {
            for code in [
                format!("тыытыллабат x = 1; x {op} 2"),
                format!("{{ тыытыллабат x = 1; x {op} 2 }}"),
                format!("үлэ outer() {{ тыытыллабат x = 1; үлэ inner() {{ x {op} 2 }} }}"),
                format!("тыытыллабат x = 1; үлэ change() {{ x {op} 2 }}"),
            ] {
                let error = compile(&code).unwrap_err();
                assert!(
                    error.contains("тыытыллабат") && error.contains("'x'"),
                    "{code}: {error}"
                );
            }
        }
    }

    #[test]
    fn shadowing_and_parameters_do_not_inherit_immutability() {
        let output = run_capture(
            r#"
            тыытыллабат x = 1
            { баар x = x + 1; x += 2; суруй(x) }
            үлэ f(x) { x += 5; биэр x }
            суруй(x, f(2))
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["4", "1 7"]);
        assert!(compile("тыытыллабат x = 1; баар x = 2").is_err());
    }

    #[test]
    fn readonly_binding_does_not_freeze_referenced_array() {
        let output = run_capture("тыытыллабат a = [1]; a[0] += 1; эп(a, 3); суруй(a)").unwrap();
        assert_eq!(output, vec!["[2, 3]"]);
    }

    #[test]
    fn late_globals_and_repl_cannot_bypass_const_check() {
        let mut vm = Vm::new(true);
        vm.run(compile("үлэ change() { x += 1 }; тыытыллабат x = 10").unwrap())
            .unwrap();
        for code in ["x = 5", "x += 2", "change()"] {
            let error = vm.run(compile(code).unwrap()).unwrap_err();
            assert!(error.contains("тыытыллабат"), "{error}");
        }
        vm.run(compile("суруй(x)").unwrap()).unwrap();
        assert_eq!(vm.take_output(), vec!["10"]);
    }

    #[test]
    fn module_global_immutability_survives_late_declaration() {
        let n = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("taas_const_{n}"));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("constant.taas"),
            "үлэ change() { x = 99 }; тыытыллабат x = 5",
        )
        .unwrap();
        let mut vm = Vm::new(true);
        vm.set_base_dir(dir.clone());
        let error = vm
            .run(compile("киллэр \"constant\" c; c.change()").unwrap())
            .unwrap_err();
        assert!(error.contains("тыытыллабат"), "{error}");
        vm.run(compile("суруй(c.x)").unwrap()).unwrap();
        assert_eq!(vm.take_output(), vec!["5"]);
        std::fs::remove_dir_all(dir).unwrap();
    }
}

#[cfg(test)]
mod conditional_alias_tests {
    use super::*;

    #[test]
    fn oskotun_is_equivalent_to_arai_in_statements_and_expressions() {
        let source = r#"
            үлэ sign(n) { биэр арай n >= 0 буоллаҕына 1 атыннык 0 }
            баар x = арай сыыһа буоллаҕына 1 / 0 атыннык 7
            арай x == 7 буоллаҕына { суруй(sign(0), sign(-1)) } атыннык { суруй("no") }
            суруй(арай сөп буоллаҕына x атыннык 0)
        "#;
        let expected = run_capture(source).unwrap();
        for word in ["өскөтүн", "өскө"] {
            assert_eq!(
                run_capture(&source.replace("арай", word)).unwrap(),
                expected
            );
        }
    }

    #[test]
    fn mixed_nested_conditionals_and_statements_work() {
        let output = run_capture(
            r#"
            баар x = өскөтүн сөп буоллаҕына арай сыыһа буоллаҕына 1 атыннык 2 атыннык 3
            өскөтүн x == 2 буоллаҕына { суруй(x) } атыннык { суруй(0) }
            арай сыыһа буоллаҕына суруй(0) атыннык өскөтүн сөп буоллаҕына суруй(4)
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["2", "4"]);
    }

    #[test]
    fn alias_expression_requires_then_marker_and_else() {
        for source in [
            "баар x = өскөтүн сөп буоллаҕына 1",
            "биэр өскөтүн сөп 1 атыннык 0",
        ] {
            assert!(compile(source).is_err(), "{source}");
        }
    }
}

#[cfg(test)]
mod required_condition_marker_tests {
    use super::*;

    #[test]
    fn all_conditional_words_require_buollagyna() {
        for word in ["арай", "өскөтүн", "өскө"] {
            for source in [
                format!("{word} сөп {{ суруй(1) }}"),
                format!("баар x = {word} сөп 1 атыннык 0"),
            ] {
                let error = compile(&source).unwrap_err();
                assert!(error.contains("буоллаҕына"), "{source}: {error}");
            }
            assert_eq!(
                run_capture(&format!("{word} сөп буоллаҕына {{ суруй(1) }}")).unwrap(),
                vec!["1"]
            );
        }
    }
}

#[cfg(test)]
mod loop_transfer_tests {
    use super::*;

    fn run_checked(source: &str) -> Result<Vec<String>, String> {
        let expected = super::run_capture(source)?;
        let package = taas_bytecode::package::Package {
            entry: compile(source)?,
            modules: std::collections::BTreeMap::new(),
        };
        let bytes = taas_bytecode::package::encode(&package)?;
        let restored = taas_bytecode::package::decode(&bytes)?;
        let mut vm = Vm::new(true);
        vm.run(restored.entry)?;
        assert_eq!(vm.take_output(), expected);
        Ok(expected)
    }

    #[test]
    fn break_and_continue_skip_the_right_statements() {
        assert_eq!(
            run_checked(include_str!("../../../examples/loops.taas")).unwrap(),
            vec!["1", "2", "4", "5", "6"]
        );
    }

    #[test]
    fn nested_loops_only_affect_the_innermost_loop() {
        let output = run_checked(
            r#"
            баар i = 0
            i < 3 тухары {
                i += 1
                баар j = 0
                тухары j < 5 {
                    j += 1
                    өскөтүн j == 2 буоллаҕына салҕаа
                    өскөтүн j == 4 буоллаҕына тохтоо
                    суруй(i, j)
                }
            }
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["1 1", "1 3", "2 1", "2 3", "3 1", "3 3"]);
    }

    #[test]
    fn transfers_close_captured_locals_through_blocks_and_match_scopes() {
        let output = run_checked(
            r#"
            үлэ collect() {
                баар items = []
                баар i = 0
                тухары i < 10 {
                    баар x = i
                    {
                        баар y = 10
                        эп(items, үлэ() { x += y; биэр x })
                        i += 1
                        тал i {
                            1, 2 => салҕаа
                            атын => тохтоо
                        }
                    }
                }
                суруй(i)
                биэр items
            }
            баар funcs = collect()
            суруй(funcs[0](), funcs[1](), funcs[2](), funcs[0]())
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["3", "10 11 12 20"]);
    }

    #[test]
    fn continue_rechecks_the_condition_and_keeps_outer_locals() {
        let output = run_checked(
            r#"
            үлэ f() {
                баар i = 0
                баар checks = 0
                үлэ cond() { checks += 1; биэр i < 3 }
                тухары cond() { баар local = 99; i += 1; салҕаа }
                биэр [i, checks]
            }
            суруй(f())
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["[3, 4]"]);
    }

    #[test]
    fn transfers_outside_current_function_loop_are_errors() {
        for keyword in ["тохтоо", "салҕаа"] {
            for source in [
                keyword.to_string(),
                format!("үлэ f() {{ {keyword} }}"),
                format!("тухары сөп {{ үлэ f() {{ {keyword} }} }}"),
            ] {
                let error = compile(&source).unwrap_err();
                assert!(
                    error.contains(keyword) && error.contains("внутри цикла"),
                    "{error}"
                );
            }
        }
        // A function's own loop remains legal when the function is declared inside another loop.
        assert_eq!(
            run_checked(
                "тухары сөп { үлэ f() { тухары сөп { тохтоо }; биэр 2 }; суруй(f()); тохтоо }"
            )
            .unwrap(),
            vec!["2"]
        );
    }
}

#[cfg(test)]
mod for_tests {
    use super::*;

    fn checked(source: &str) -> Result<Vec<String>, String> {
        let output = run_capture(source)?;
        let package = taas_bytecode::package::Package {
            entry: compile(source)?,
            modules: std::collections::BTreeMap::new(),
        };
        let restored = taas_bytecode::package::decode(&taas_bytecode::package::encode(&package)?)?;
        let mut vm = Vm::new(true);
        vm.run(restored.entry)?;
        assert_eq!(vm.take_output(), output);
        Ok(output)
    }

    #[test]
    fn user_syntax_and_ranges_work() {
        assert_eq!(
            checked(include_str!("../../../examples/for.taas")).unwrap(),
            vec!["10", "20", "30", "0", "2", "3"]
        );
        let output = checked(
            r#"
            хас x иһигэр [] { суруй("no") }
            хас x иһигэр 3..1 { суруй("no") }
            хас x иһигэр 1..1 { суруй("no") }
            хас x иһигэр 1..=1 { суруй(x) }
            хас x иһигэр (2 тан 3 дылы) { суруй(x) }
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["1", "2", "3"]);
    }

    #[test]
    fn iterable_is_evaluated_once_and_array_values_are_snapshotted() {
        let output = checked(
            r#"
            баар calls = 0
            баар a = [10, 20]
            үлэ make() { calls += 1; биэр a }
            хас x иһигэр make() { a[1] = 99; эп(a, 30); суруй(x) }
            суруй(calls, a)
            баар x = 9
            хас x иһигэр [x] { x += 1; суруй(x) }
            суруй(x)
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["10", "20", "1 [10, 99, 30, 30]", "10", "9"]);
    }

    #[test]
    fn each_iteration_has_a_separate_captured_cell_with_transfers() {
        let output = checked(
            r#"
            баар functions = []
            хас x иһигэр 0..10 {
                {
                    баар extra = 10
                    эп(functions, үлэ() { x += extra; биэр x })
                    тал x { 0, 1 => салҕаа атын => тохтоо }
                }
            }
            суруй(functions[0](), functions[1](), functions[2](), functions[0]())
            үлэ first() { хас x иһигэр [42, 43] { биэр үлэ() { биэр x } }; биэр суох }
            баар f = first()
            суруй(f())
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["10 11 12 20", "42"]);
    }

    #[test]
    fn nested_for_and_while_transfers_are_independent() {
        let output = checked(
            r#"
            хас x иһигэр 1..=3 {
                баар y = 0
                тухары y < 3 {
                    y += 1
                    өскөтүн y == 2 буоллаҕына салҕаа
                    өскөтүн x == 2 уонна y == 3 буоллаҕына тохтоо
                    суруй(x, y)
                }
            }
            баар n = 0
            тухары n < 2 { n += 1; хас x иһигэр [1, 2] { тохтоо }; суруй(n) }
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["1 1", "1 3", "2 1", "3 1", "3 3", "1", "2"]);
    }

    #[test]
    fn ranges_are_lazy_and_i64_endpoints_do_not_overflow() {
        let output = checked(
            r#"
            хас x иһигэр 9223372036854775806..=9223372036854775807 { суруй(x) }
            хас x иһигэр (-9223372036854775807 - 1)..=9223372036854775807 { суруй(x); тохтоо }
        "#,
        )
        .unwrap();
        assert_eq!(
            output,
            vec![
                "9223372036854775806",
                "9223372036854775807",
                "-9223372036854775808"
            ]
        );
    }

    #[test]
    fn invalid_sources_and_scope_leaks_are_errors() {
        for source in [
            "хас x [1] {}",
            "хас иһигэр [1] {}",
            "хас x иһигэр [1] суруй(x)",
            "хас x иһигэр [1] { баар x = 2 }",
        ] {
            assert!(compile(source).is_err(), "{source}");
        }
        for source in [
            "хас x иһигэр 5 {}",
            "хас x иһигэр суох {}",
            "хас x иһигэр \"abc\" {}",
            "хас x иһигэр [1] {}; суруй(x)",
        ] {
            assert!(run_source(source).is_err(), "{source}");
        }
    }
}

#[cfg(test)]
mod dictionary_tests {
    use super::*;

    fn checked(source: &str) -> Result<Vec<String>, String> {
        let output = run_capture(source)?;
        let package = taas_bytecode::package::Package {
            entry: compile(source)?,
            modules: std::collections::BTreeMap::new(),
        };
        let restored = taas_bytecode::package::decode(&taas_bytecode::package::encode(&package)?)?;
        let mut vm = Vm::new(true);
        vm.run(restored.entry)?;
        assert_eq!(vm.take_output(), output);
        Ok(output)
    }

    #[test]
    fn dictionaries_support_user_example_and_word_counting() {
        assert_eq!(
            checked(include_str!("../../../examples/dictionaries.taas")).unwrap(),
            vec!["Айсен", "21 3", "сөп сыыһа", "2 1"]
        );
    }

    #[test]
    fn nested_dictionaries_calls_and_conditional_values_work() {
        let output = checked(
            r#"
            үлэ make() { биэр {"nested": {"n": 2}, "f": үлэ(x) { биэр x * 2 }} }
            баар d = make()
            d["nested"]["n"] *= 3
            суруй(d["nested"]["n"], d["f"](4))
            баар a = арай сөп буоллаҕына {"x": 1} атыннык {"x": 1 / 0}
            { баар a = {}; суруй(уһуна(a)) }
            суруй(a["x"], уһуна({}))
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["6 8", "0", "1 0"]);
    }

    #[test]
    fn compound_update_evaluates_receiver_key_and_value_once() {
        let output = checked(
            r#"
            баар log = ""
            баар d = {"x": 5}
            үлэ receiver() { log += "d"; биэр d }
            үлэ key() { log += "k"; биэр "x" }
            үлэ value() { log += "v"; биэр 2 }
            receiver()[key()] += value()
            суруй(d["x"], log)
            log = ""
            баар duplicates = {key(): value(), key(): value() + 1,}
            суруй(duplicates["x"], log, уһуна(duplicates))
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["7 dkv", "3 kvkv 1"]);
    }

    #[test]
    fn readonly_names_allow_entry_updates_and_aliases_share_identity() {
        let output = checked(
            r#"
            тыытыллабат d = {"a": 1}
            баар alias = d
            alias["a"] += 2
            alias["b"] = суох
            суруй(d["a"], d["b"], d == alias, d == {"a": 3, "b": суох})
            суруй("b" иһигэр d, "missing" иһигэр d)
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["3 суох сөп сыыһа", "сөп сыыһа"]);
        assert!(compile("тыытыллабат d = {}; d = {}").is_err());
    }

    #[test]
    fn missing_keys_and_non_string_keys_are_errors() {
        for source in [
            "баар d = {}; суруй(d[\"x\"])",
            "баар d = {}; d[\"x\"] += 1",
            "баар d = {1: 2}",
            "баар d = {}; суруй(d[1])",
            "баар d = {}; d[1] = 2",
            "суруй(1 иһигэр {})",
        ] {
            let error = run_source(source).unwrap_err();
            assert!(
                error.contains("ключ") || error.contains("Ключ"),
                "{source}: {error}"
            );
        }
        for source in [
            "баар d = {\"x\" 1}",
            "баар d = {\"x\":}",
            "баар d = {\"x\":1",
        ] {
            assert!(compile(source).is_err(), "{source}");
        }
    }

    #[test]
    fn printing_cycles_and_sorted_keys_does_not_deadlock() {
        let output = checked(
            r#"
            баар d = {"z": 1, "a": 2}
            суруй(d)
            d["self"] = d
            суруй(d)
            баар a = [d]
            d["array"] = a
            суруй(a)
        "#,
        )
        .unwrap();
        assert_eq!(output[0], "{\"a\": 2, \"z\": 1}");
        assert!(output[1].contains("{…}"));
        assert!(output[2].contains('…'));
    }
}

#[cfg(test)]
mod dictionary_iteration_tests {
    use super::*;

    fn checked(source: &str) -> Result<Vec<String>, String> {
        let output = run_capture(source)?;
        let package = taas_bytecode::package::Package {
            entry: compile(source)?,
            modules: std::collections::BTreeMap::new(),
        };
        let restored = taas_bytecode::package::decode(&taas_bytecode::package::encode(&package)?)?;
        let mut vm = Vm::new(true);
        vm.run(restored.entry)?;
        assert_eq!(vm.take_output(), output);
        Ok(output)
    }

    #[test]
    fn one_name_receives_keys_and_two_names_receive_entries() {
        assert_eq!(
            checked(include_str!("../../../examples/dictionary_iteration.taas")).unwrap(),
            vec!["аат", "саас", "аат Айсен", "саас 20"]
        );
        assert_eq!(
            checked("хас k иһигэр {} { суруй(1) }; хас k, v иһигэр {} { суруй(2) }; суруй(3)")
                .unwrap(),
            vec!["3"]
        );
    }

    #[test]
    fn dictionary_snapshot_includes_values_and_iterable_runs_once() {
        let output = checked(
            r#"
            баар d = {"c": 3, "a": 1}
            баар calls = 0
            үлэ make() { calls += 1; биэр d }
            хас k, v иһигэр make() {
                d["b"] = 2
                d["c"] = 99
                суруй(k, v)
            }
            хас k иһигэр make() { суруй(k) }
            суруй(calls)
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["a 1", "c 3", "a", "b", "c", "2"]);
    }

    #[test]
    fn pair_variables_have_separate_cells_and_support_loop_transfers() {
        let output = checked(
            r#"
            баар functions = []
            хас k, v иһигэр {"d": 4, "c": 3, "b": 2, "a": 1} {
                эп(functions, үлэ() { k += "!"; v += 10; биэр [k, v] })
                өскөтүн k == "a" буоллаҕына салҕаа
                өскөтүн k == "c" буоллаҕына тохтоо
            }
            суруй(functions[0](), functions[1](), functions[2](), functions[0]())
            үлэ first() { хас k, v иһигэр {"a": 7} { биэр үлэ() { биэр [k,v] } }; биэр суох }
            баар f = first()
            суруй(f())
        "#,
        )
        .unwrap();
        assert_eq!(
            output,
            vec!["[a!, 11] [b!, 12] [c!, 13] [a!!, 21]", "[a, 7]"]
        );
    }

    #[test]
    fn nested_pair_and_single_variable_loops_keep_scope_separate() {
        let output = checked(
            r#"
            баар k = "outside"
            баар v = 99
            хас k, v иһигэр {"b": 2, "a": 1} {
                хас k иһигэр {"x": 3, "y": 4} { суруй(k, v); тохтоо }
                суруй(k, v)
            }
            суруй(k, v)
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["x 1", "a 1", "x 2", "b 2", "outside 99"]);
    }

    #[test]
    fn pair_bindings_are_copies_but_nested_references_are_shared() {
        let output = checked(
            r#"
            тыытыллабат d = {"a": [1]}
            хас k, v иһигэр d { v[0] = 2; k = "other"; v = [3] }
            суруй(d["a"][0], "other" иһигэр d)
            хас k, v иһигэр {"empty": суох} { суруй(k, v) }
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["2 сыыһа", "empty суох"]);
    }

    #[test]
    fn two_bindings_require_a_dictionary_and_names_do_not_leak() {
        for source in [
            "хас k, k иһигэр {} {}",
            "хас k, v, w иһигэр {} {}",
            "хас k, иһигэр {} {}",
            "хас k, v иһигэр {} { баар v = 1 }",
        ] {
            assert!(compile(source).is_err(), "{source}");
        }
        for source in [
            "хас k, v иһигэр [] {}",
            "хас k, v иһигэр 0..3 {}",
            "хас k, v иһигэр {} {}; суруй(v)",
        ] {
            assert!(run_source(source).is_err(), "{source}");
        }
    }
}

#[cfg(test)]
mod string_module_tests {
    use super::*;

    fn checked(source: &str) -> Result<Vec<String>, String> {
        let source = format!("киллэр \"строка\"\n{source}");
        let output = run_capture(&source)?;
        let package = taas_bytecode::package::Package {
            entry: compile(&source)?,
            modules: std::collections::BTreeMap::new(),
        };
        let restored = taas_bytecode::package::decode(&taas_bytecode::package::encode(&package)?)?;
        let mut vm = Vm::new(true);
        vm.run(restored.entry)?;
        assert_eq!(vm.take_output(), output);
        Ok(output)
    }

    #[test]
    fn lines_preserve_empty_lines_spaces_and_unicode_with_lf_and_crlf() {
        let output = checked(
            r#"
            суруй(строка.строки("саха\r\n\r\n  үөрэх  \n"))
            суруй(уһуна(строка.строки("")), уһуна(строка.строки("\n")))
            суруй(строка.строки("саха\nүөрэх"))
            суруй(строка.строки("а\rб"))
        "#,
        )
        .unwrap();
        assert_eq!(
            output,
            vec!["[саха, ,   үөрэх  ]", "0 1", "[саха, үөрэх]", "[а\rб]"]
        );
        for call in [
            "строка.строки()",
            "строка.строки(1)",
            "строка.строки(\"x\", \"y\")",
        ] {
            assert!(checked(call).is_err(), "{call}");
        }
    }

    #[test]
    fn split_handles_unicode_whitespace_and_explicit_separator() {
        let output = checked(
            r#"
            суруй(строка.разбить("  саха тыла　ҕҥөһү  "))
            суруй(строка.разбить("а::б::::", "::"))
            суруй(уһуна(строка.разбить("")), уһуна(строка.разбить("", ",")))
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["[саха, тыла, ҕҥөһү]", "[а, б, , ]", "0 1"]);
    }

    #[test]
    fn find_returns_character_position_or_nil() {
        let output = checked(
            r#"
            суруй(строка.найти("ҕҥөһү үөрэх", "үөрэх"))
            суруй(строка.найти("🙂ҕү", "ү"), строка.найти("ҕҥөһү", "һ"))
            суруй(строка.найти("саха", "нет"), строка.найти("саха", ""))
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["6", "2 3", "суох 0"]);
    }

    #[test]
    fn trim_replace_and_lowercase_preserve_sakha_letters() {
        let output = checked(
            r#"
            суруй(строка.нижний("ҔҤӨҺҮ САХА"))
            суруй(строка.обрезать(" 　ҕҥөһү 　"))
            суруй(строка.заменить("ҕ-ҕ-ҕ", "ҕ", "ү"))
            суруй(строка.заменить("саха", "а", ""))
            суруй(строка.часть("ҕҥөһү саха", 1, 3))
            суруй(строка.часть("саха", 2, 99) + "|" + строка.часть("саха", 9, 1))
        "#,
        )
        .unwrap();
        assert_eq!(
            output,
            vec!["ҕҥөһү саха", "ҕҥөһү", "ү-ү-ү", "сх", "ҥөһ", "ха|"]
        );
    }

    #[test]
    fn words_use_letter_and_digit_runs_and_skip_empty_pieces() {
        let output = checked(
            r#"
            суруй(строка.слова("ҔҤӨҺҮ, саха! Мэҥэ-Хаҥалас 123 _ x"))
            суруй(уһуна(строка.слова(" ...!? — ")))
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["[ҔҤӨҺҮ, саха, Мэҥэ, Хаҥалас, 123, x]", "0"]);
    }

    #[test]
    fn strict_argument_checks_report_errors_instead_of_coercing() {
        for call in [
            "строка.разбить()",
            "строка.разбить(1)",
            "строка.разбить(\"x\", \"\")",
            "строка.разбить(\"x\", 1)",
            "строка.разбить(\"x\", \"y\", \"z\")",
            "строка.заменить(\"x\", \"\", \"y\")",
            "строка.заменить(\"x\", 1, \"y\")",
            "строка.заменить(\"x\", \"x\", 1)",
            "строка.найти(\"x\")",
            "строка.найти(\"x\", 1)",
            "строка.обрезать(1)",
            "строка.часть(\"x\", 0)",
            "строка.часть(\"x\", -1, 1)",
            "строка.часть(\"x\", 0.5, 1)",
            "строка.нижний(1)",
            "строка.слова(суох)",
        ] {
            let error = checked(call).unwrap_err();
            assert!(error.contains("строка."), "{call}: {error}");
        }
    }

    #[test]
    fn actual_word_counter_program_counts_sakha_case_insensitively() {
        let data = format!("{:?}", include_str!("../../../examples/word_count.txt"));
        let read_result = format!("{{\"сөп\": сөп, \"түмүк\": {data}, \"алҕас\": суох}}");
        let program = include_str!("../../../examples/word_count.taas")
            .replace("файл.аах_тургут(аргу[0])", &read_result);
        let mut vm = Vm::new(true);
        vm.set_arguments(&["test.txt".to_string()]);
        vm.run(compile(&program).unwrap()).unwrap();
        assert_eq!(
            vm.take_output(),
            vec![
                "саха 2",
                "тыла 2",
                "ҕҥөһү 2",
                "үөрэх 3",
                "Слов: 9 Разных: 4"
            ]
        );
    }
}

#[cfg(test)]
mod argument_tests {
    use super::*;

    #[test]
    fn argument_declaration_and_fresh_argument_arrays_work() {
        let mut vm = Vm::new(true);
        vm.set_arguments(&["саха".to_string(), "два слова".to_string(), String::new()]);
        vm.run(
            compile(
                r#"
            аргумент аргу = аргуменнар()
            аргу[0] = "changed"
            эп(аргу, "extra")
            суруй(аргуменнар(), уһуна(аргу))
            аргу = []
            суруй(уһуна(аргу))
        "#,
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(vm.take_output(), vec!["[саха, два слова, ] 4", "0"]);
        assert!(builtin_names().iter().any(|name| name == "аргуменнар"));
    }

    #[test]
    fn arguments_are_per_vm_and_callback_calls_use_current_vm() {
        assert_eq!(
            run_capture("суруй(уһуна(аргуменнар()))").unwrap(),
            vec!["0"]
        );
        let mut vm = Vm::new(true);
        vm.set_arguments(&["first".into()]);
        let callable = vm.run(compile("биэр аргуменнар").unwrap()).unwrap();
        assert_eq!(
            vm.call_value(callable, vec![]).unwrap().to_string(),
            "[first]"
        );
        vm.set_arguments(&["second".into()]);
        vm.run(compile("суруй(аргуменнар())").unwrap()).unwrap();
        assert_eq!(vm.take_output(), vec!["[second]"]);
        assert!(
            vm.run(compile("аргуменнар(1)").unwrap())
                .unwrap_err()
                .contains("не принимает")
        );
    }

    #[test]
    fn worker_threads_receive_arguments() {
        let mut vm = Vm::new(true);
        vm.set_arguments(&["ҕҥөһү".into()]);
        vm.run(
            compile(
                r#"
            баар ch = сүүрүк()
            үлэ worker() { ыыт(ch, аргуменнар()[0]) }
            worker тэҥҥэ саҕалаа
            суруй(ыл(ch))
        "#,
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(vm.take_output(), vec!["ҕҥөһү"]);
    }

    #[test]
    fn bytecode_uses_runtime_arguments_instead_of_build_machine_arguments() {
        let package = taas_bytecode::package::Package {
            entry: compile("суруй(аргуменнар())").unwrap(),
            modules: std::collections::BTreeMap::new(),
        };
        let bytes = taas_bytecode::package::encode(&package).unwrap();
        for value in ["one", "two"] {
            let restored = taas_bytecode::package::decode(&bytes).unwrap();
            let mut vm = Vm::new(true);
            vm.set_arguments(&[value.to_string()]);
            vm.run(restored.entry).unwrap();
            assert_eq!(vm.take_output(), vec![format!("[{value}]")]);
        }
    }
}

#[cfg(test)]
mod root_return_tests {
    use super::*;

    #[test]
    fn early_root_return_clears_slots_and_preserves_escaping_closures() {
        let mut vm = Vm::new(true);
        vm.run(
            compile("баар saved = суох; { баар x = 7; saved = үлэ() { биэр x }; биэр 5 }").unwrap(),
        )
        .unwrap();
        vm.run(compile("{ баар x = 100; суруй(x) }; суруй(saved())").unwrap())
            .unwrap();
        assert_eq!(vm.take_output(), vec!["100", "7"]);
    }
}

#[cfg(test)]
mod runtime_location_tests {
    use super::*;
    use std::collections::BTreeMap;
    use taas_bytecode::{
        compile_source_named,
        package::{self, Package},
    };

    fn failing_vm(source: &str, packaged: bool) -> Vm {
        let mut function = compile_source_named(source, "саха.taas").unwrap();
        if packaged {
            function = package::decode(
                &package::encode(&Package {
                    entry: function,
                    modules: BTreeMap::new(),
                })
                .unwrap(),
            )
            .unwrap()
            .entry;
        }
        let mut vm = Vm::new(true);
        assert!(vm.run(function).is_err(), "{source}");
        vm
    }

    #[test]
    fn nested_trace_retains_unicode_columns_tabs_and_call_sites_after_packaging() {
        let source = "үлэ түп() {\n\tбиэр 10 / 0\n}\nүлэ орто() { биэр түп() }\nорто()";
        for packaged in [false, true] {
            let vm = failing_vm(source, packaged);
            let diagnostic = vm.last_diagnostic().unwrap();
            assert_eq!((diagnostic.line, diagnostic.column), (Some(2), Some(10)));
            let trace: Vec<_> = diagnostic
                .frames
                .iter()
                .map(|frame| (frame.function.as_str(), frame.line, frame.column))
                .collect();
            assert_eq!(
                trace,
                vec![
                    ("<сүрүн>", Some(5), Some(5)),
                    ("орто", Some(4), Some(22)),
                    ("түп", Some(2), Some(10))
                ]
            );
            assert!(
                diagnostic
                    .render()
                    .contains("    биэр 10 / 0\n   |             ^")
            );
        }
    }

    #[test]
    fn failing_operations_keep_their_own_position_in_nested_and_multiline_expressions() {
        for (source, line, column) in [
            ("баар ө = 1; ө / 0", 1, 15),
            ("суруй(1 + (2 / 0))", 1, 14),
            ("суруй(\n  10\n  / 0\n)", 3, 3),
            ("баар a = []; a[9]", 1, 15),
            ("баар a = 1; a.nope", 1, 14),
            ("суруй(ө)", 1, 7),
            ("киллэр \"файл\"; файл.аах_тургут(1)", 1, 31),
            ("үлэ f() {}\nf(1)", 2, 2),
            ("баар f = 1; f()", 1, 14),
            ("суруй(-\"text\")", 1, 7),
            ("баар a = 1; a /= 0", 1, 15),
            ("баар a = []; a[9] = 2", 1, 19),
            ("баар a = 1; a.nope = 2", 1, 20),
        ] {
            for packaged in [false, true] {
                let vm = failing_vm(source, packaged);
                let diagnostic = vm.last_diagnostic().unwrap();
                assert_eq!(
                    (diagnostic.line, diagnostic.column),
                    (Some(line), Some(column)),
                    "{source}: {}",
                    diagnostic.render()
                );
            }
        }
    }

    #[test]
    fn callback_trace_is_captured_before_native_call_cleanup() {
        let mut vm = Vm::new(true);
        let invoke = vm.add_host_fn("invoke", |vm, args| vm.call_value(args[0].clone(), vec![]));
        vm.set_global("invoke", invoke);
        let source = "invoke(үлэ() { биэр 1 / 0 })";
        assert!(
            vm.run(compile_source_named(source, "callback.taas").unwrap())
                .is_err()
        );
        let diagnostic = vm.last_diagnostic().unwrap();
        assert_eq!(diagnostic.column, Some(23));
        assert_eq!(diagnostic.frames.len(), 2);
        assert_eq!(diagnostic.frames[1].function, "<үлэ>");
    }

    #[test]
    fn diagnostic_is_replaced_after_repl_recovery() {
        let mut vm = failing_vm("үлэ f() { биэр 1 / 0 }; f()", false);
        assert_eq!(vm.last_diagnostic().unwrap().frames.len(), 2);
        vm.run(compile_source_named("суруй(42)", "next.taas").unwrap())
            .unwrap();
        assert!(vm.last_diagnostic().is_none());
        assert_eq!(vm.take_output(), vec!["42"]);
        assert!(
            vm.run(compile_source_named("1 / 0", "last.taas").unwrap())
                .is_err()
        );
        let diagnostic = vm.last_diagnostic().unwrap();
        assert_eq!(diagnostic.source.name, "last.taas");
        assert_eq!(diagnostic.frames.len(), 1);
    }
}

#[cfg(test)]
mod output_stream_tests {
    use super::*;

    #[test]
    fn captured_streams_are_independent_and_stderr_print_returns_nil() {
        let mut vm = Vm::new(true);
        let result = vm
            .run(
                compile(
                    r#"
            суруй("первый")
            баар report = алҕас_суруй
            report()
            report("ҔҤӨҺҮ", 5, сөп, суох, [1, 2])
            суруй("последний")
            биэр report("готово")
        "#,
                )
                .unwrap(),
            )
            .unwrap();
        assert!(matches!(result, Value::Nil));
        assert_eq!(vm.take_output(), vec!["первый", "последний"]);
        assert!(vm.take_output().is_empty());
        assert_eq!(
            vm.take_error_output(),
            vec!["", "ҔҤӨҺҮ 5 сөп суох [1, 2]", "готово"]
        );
        assert!(vm.take_error_output().is_empty());
        assert!(builtin_names().contains(&"алҕас_суруй".to_string()));
    }

    #[test]
    fn callback_and_worker_prints_use_the_same_stderr_buffer() {
        let mut vm = Vm::new(true);
        let invoke = vm.add_host_fn("invoke", |vm, args| {
            vm.call_value(args[0].clone(), vec![Value::Int(7)])
        });
        vm.set_global("invoke", invoke);
        vm.run(
            compile(
                r#"
            invoke(алҕас_суруй)
            баар ch = сүүрүк()
            үлэ worker() {
                алҕас_суруй("из потока")
                ыыт(ch, 1)
            }
            worker тэҥҥэ саҕалаа
            ыл(ch)
            суруй("готово")
        "#,
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(vm.take_output(), vec!["готово"]);
        assert_eq!(vm.take_error_output(), vec!["7", "из потока"]);
    }

    #[test]
    fn nested_runs_expose_stderr_separately_from_vm_failure() {
        let mut vm = Vm::new(true);
        vm.run(
            compile(
                r#"
            киллэр "таас"
            баар r = таас.ыыт("суруй(1); алҕас_суруй(2)")
            суруй(r.тахсыы, r.алҕас_тахсыы, r.алҕас)
            баар bad = таас.ыыт("алҕас_суруй(3); 1 / 0")
            суруй(bad.алҕас_тахсыы)
            суруй(уһуна(bad.алҕас) > 0)
        "#,
            )
            .unwrap(),
        )
        .unwrap();
        assert_eq!(vm.take_output(), vec!["[1] [2] ", "[3]", "сөп"]);
        assert!(vm.take_error_output().is_empty());
    }
}

#[cfg(test)]
mod dictionary_dot_and_enumeration_tests {
    use super::*;

    fn checked(source: &str) -> Vec<String> {
        let expected = run_capture(source).unwrap();
        let package = taas_bytecode::package::Package {
            entry: compile(source).unwrap(),
            modules: std::collections::BTreeMap::new(),
        };
        let restored =
            taas_bytecode::package::decode(&taas_bytecode::package::encode(&package).unwrap())
                .unwrap();
        let mut vm = Vm::new(true);
        vm.run(restored.entry).unwrap();
        assert_eq!(vm.take_output(), expected);
        expected
    }

    #[test]
    fn dictionary_dot_reads_and_writes_exact_keys_including_keywords_and_functions() {
        let output = checked(
            r#"
            тыытыллабат r = {"сөп": сөп, "түмүк": 5, "суох": 7, "хас": 8, "тыл": 9, "уур": 10}
            суруй(r.сөп, r.түмүк, r.суох, r.хас, r.тыл, r.уур)
            r.түмүк += 2
            r.алҕас = "сообщение"
            r.функция = үлэ(x) { биэр x * 2 }
            суруй(r["түмүк"], r["алҕас"], r.функция(3))
            r["сөп"] = сыыһа
            суруй(r.сөп)
            баар a = {"nested": r}
            a.nested.түмүк *= 2
            суруй(r.түмүк)
        "#,
        );
        assert_eq!(
            output,
            vec!["сөп 5 7 8 9 10", "7 сообщение 6", "сыыһа", "14"]
        );
    }

    #[test]
    fn dot_compound_assignment_evaluates_receiver_once_and_missing_key_is_an_error() {
        assert_eq!(
            checked(
                r#"
            баар calls = 0
            баар d = {"x": 1}
            үлэ get() { calls += 1; биэр d }
            get().x += 4
            суруй(calls, d.x)
        "#
            ),
            vec!["1 5"]
        );
        for source in ["баар d = {}; d.missing", "баар d = {}; d.missing += 1"] {
            assert!(run_source(source).unwrap_err().contains("ключ"));
        }
    }

    #[test]
    fn explicit_enumeration_handles_scalar_and_nested_elements_without_destructuring() {
        assert_eq!(
            checked(
                r#"
            хас i, x иһигэр нүөмэрдээ([10, 20]) { суруй(i, x) }
            хас i, x иһигэр нүөмэрдээ([[1, 2], [3], []], 1) { суруй(i, x) }
            хас i, x иһигэр нүөмэрдээ([сөп, суох], -1) { суруй(i, x) }
        "#
            ),
            vec![
                "0 10",
                "1 20",
                "1 [1, 2]",
                "2 [3]",
                "3 []",
                "-1 сөп",
                "0 суох"
            ]
        );
    }

    #[test]
    fn enumeration_is_reusable_and_one_name_receives_an_index_value_array() {
        assert_eq!(
            checked(
                r#"
            баар e = нүөмэрдээ(["а", "б"])
            суруй(уһуна(e), e == e)
            хас pair иһигэр e { суруй(pair) }
            хас i, x иһигэр e { суруй(i, x) }
            хас i, x иһигэр e {
                хас j, y иһигэр e { суруй(i, j) }
            }
        "#
            ),
            vec![
                "2 сөп", "[0, а]", "[1, б]", "0 а", "1 б", "0 0", "0 1", "1 0", "1 1"
            ]
        );
    }

    #[test]
    fn enumeration_snapshots_at_call_time_and_preserves_nested_reference_values() {
        assert_eq!(
            checked(
                r#"
            баар a = [[1], [2]]
            баар e = нүөмэрдээ(a, 5)
            a[0][0] = 9
            a[1] = [7]
            эп(a, [3])
            хас i, x иһигэр e { суруй(i, x); эп(a, [4]) }
        "#
            ),
            vec!["5 [9]", "6 [2]"]
        );
    }

    #[test]
    fn enumerated_loop_closures_and_transfers_keep_independent_iteration_bindings() {
        assert_eq!(
            checked(
                r#"
            баар calls = 0
            үлэ items() { calls += 1; биэр [10, 20, 30, 40] }
            баар saved = []
            хас i, x иһигэр нүөмэрдээ(items()) {
                эп(saved, үлэ() { биэр [i, x] })
                өскөтүн i == 0 буоллаҕына салҕаа
                өскөтүн i == 2 буоллаҕына тохтоо
            }
            суруй(calls)
            хас f иһигэр saved { суруй(f()) }
        "#
            ),
            vec!["1", "[0, 10]", "[1, 20]", "[2, 30]"]
        );
    }

    #[test]
    fn enumeration_validates_types_arity_and_integer_boundaries() {
        for call in [
            "нүөмэрдээ()",
            "нүөмэрдээ(1)",
            "нүөмэрдээ({})",
            "нүөмэрдээ([], 1.0)",
            "нүөмэрдээ([], суох)",
            "нүөмэрдээ([], 0, 1)",
            "нүөмэрдээ([1, 2], 9223372036854775807)",
        ] {
            assert!(
                run_source(call).unwrap_err().contains("нүөмэрдээ"),
                "{call}"
            );
        }
        assert_eq!(
            checked(
                r#"
            хас i, x иһигэр нүөмэрдээ([5], 9223372036854775807) { суруй(i, x) }
            хас i, x иһигэр нүөмэрдээ([], 9223372036854775807) { суруй("нельзя") }
        "#
            ),
            vec!["9223372036854775807 5"]
        );
        for source in ["хас i, x иһигэр [1, 2] {}", "хас i, x иһигэр [[1, 2]] {}"]
        {
            assert!(run_source(source).unwrap_err().contains("нүөмэрдээ"));
        }
    }
}

#[cfg(test)]
mod format_string_tests {
    use super::*;

    fn checked(source: &str) -> Vec<String> {
        let output = run_capture(source).unwrap();
        let function = compile(source).unwrap();
        let bytes = taas_bytecode::package::encode(&taas_bytecode::package::Package {
            entry: function,
            modules: std::collections::BTreeMap::new(),
        })
        .unwrap();
        let mut vm = Vm::new(true);
        vm.run(taas_bytecode::package::decode(&bytes).unwrap().entry)
            .unwrap();
        assert_eq!(vm.take_output(), output);
        output
    }

    #[test]
    fn prefixes_are_equivalent_and_ordinary_strings_and_identifier_names_are_unchanged() {
        assert_eq!(
            checked(
                r#"
            баар f = 7
            баар т = 8
            суруй(f, т)
            суруй(f"")
            суруй(т"Саха ҔҤӨҺҮ")
            суруй("{x}: {{JSON}}")
            суруй(f"{f}:{т}", т"{f}:{т}")
        "#
            ),
            vec!["7 8", "", "Саха ҔҤӨҺҮ", "{x}: {{JSON}}", "7:8 7:8"]
        );
    }

    #[test]
    fn insertions_accept_properties_indexes_arithmetic_calls_and_conditionals() {
        assert_eq!(
            checked(
                r#"
            баар r = {"сөп": сөп, "түмүк": [10, 20]}
            суруй(f"{r.сөп}: {r.түмүк[1] + 1}; {уһуна(r.түмүк)}")
            суруй(т"{арай сыыһа буоллаҕына 1 атыннык 2}")
            суруй(f"{ {"key": [3, 4]}["key"][0] }")
            суруй(f"{(үлэ(x) { биэр x * 2 })(5)}")
        "#
            ),
            vec!["сөп: 21; 2", "2", "3", "10"]
        );
    }

    #[test]
    fn nested_templates_quotes_and_braces_inside_expression_strings_are_balanced() {
        assert_eq!(
            checked(
                r#"
            баар x = 4
            суруй(f"outer {т"{{{x + 1}}}"} end")
            суруй(f"{"}"}{"{"}")
            суруй(f"{{{x}}}")
            суруй(f"{ {"brace": "}"}["brace"] }")
        "#
            ),
            vec!["outer {5} end", "}{", "{4}", "}"]
        );
    }

    #[test]
    fn escaped_braces_and_string_escapes_do_not_evaluate_literal_text() {
        assert_eq!(
            checked(
                r#"
            суруй(f"{{missing}} \{also_missing\}")
            суруй(т"\"quoted\"\t\\")
            суруй(f"a\nb\rc")
            суруй(f"\\{3}")
        "#
            ),
            vec![
                "{missing} {also_missing}",
                "\"quoted\"\t\\",
                "a\nb\rc",
                "\\3"
            ]
        );
    }

    #[test]
    fn expression_values_use_print_formatting_including_collections_and_cycles() {
        let output = checked(
            r#"
            суруй(f"{сөп}|{сыыһа}|{суох}|{[1, 2]}|{ {"b": 2, "a": 1} }")
            баар d = {}
            d.self = d
            суруй(f"{d}")
        "#,
        );
        assert_eq!(output[0], "сөп|сыыһа|суох|[1, 2]|{\"a\": 1, \"b\": 2}");
        assert!(output[1].contains("{…}"));
    }

    #[test]
    fn expressions_run_once_left_to_right_and_are_converted_before_the_next_expression() {
        assert_eq!(
            checked(
                r#"
            баар n = 0
            үлэ next() { n += 1; биэр n }
            суруй(f"{next()}:{next()}", n)
            баар d = {"x": 0}
            үлэ change() { d.x = 1; биэр "changed" }
            суруй(f"{d}|{change()}|{d}")
        "#
            ),
            vec!["1:2 2", "{\"x\": 0}|changed|{\"x\": 1}"]
        );
    }

    #[test]
    fn multiline_insertions_ignore_braces_in_comments_and_capture_function_variables() {
        assert_eq!(
            checked(
                r#"
            үлэ make(x) { биэр үлэ() { биэр f"x={x}" } }
            баар saved = make(9)
            суруй(saved())
            суруй(f"строка {1 // } ignored
                + 2}
продолжение")
        "#
            ),
            vec!["x=9", "строка 3\nпродолжение"]
        );
    }

    #[test]
    fn malformed_templates_report_errors_and_nesting_is_bounded() {
        for source in [
            r#"f"{}""#,
            r#"т"{ }""#,
            r#"f"a }""#,
            r#"f"{1 2}""#,
            r#"f"{1 +}""#,
            r#"f"{[1, 2)}""#,
            r#"f"{(1]}""#,
            r#"f"{баар x = 1}""#,
            r#"f"{1; 2}""#,
            r#"f"{1"#,
            r#"f"unfinished"#,
            r#"f"{1}"#,
        ] {
            assert!(compile(source).is_err(), "{source}");
        }
        let mut source = "1".to_string();
        for _ in 0..64 {
            source = format!("f\"{{{source}}}\"");
        }
        assert_eq!(run_capture(&format!("суруй({source})")).unwrap(), vec!["1"]);
        source = format!("f\"{{{source}}}\"");
        let error = compile(&source).unwrap_err();
        assert!(error.contains("вложенность"), "{error}");
    }
}

#[cfg(test)]
mod tensor_program_tests {
    use super::*;

    #[test]
    fn tensor_mlp_backprop_gradient_matches_numerical_loss_derivative() {
        let source = r#"
            киллэр "тензор" т
            баар X = т.матрица([[0.2, -0.1], [0.3, 0.7]])
            баар Y = т.матрица([[0.0], [1.0]])
            баар W1 = т.матрица([[0.1, -0.2], [0.4, 0.3]])
            баар b1 = т.матрица([[0.05, -0.05]])
            баар W2 = т.матрица([[0.2], [-0.3]])
            баар b2 = т.матрица([[0.1]])
            үлэ loss() {
                баар h = т.сигмоида(X @ W1 + b1)
                биэр т.сыыһа(т.сигмоида(h @ W2 + b2), Y)
            }
            баар z1 = X @ W1 + b1
            баар a1 = т.сигмоида(z1)
            баар z2 = a1 @ W2 + b2
            баар a2 = т.сигмоида(z2)
            баар d2 = (a2 - Y) * т.производная_сигмоиды(z2)
            баар d1 = (d2 @ W2.T) * т.производная_сигмоиды(z1)
            баар dw1 = X.T @ d1
            баар values = т.массив(W1)
            баар original = values[0][0]
            баар eps = 0.00001
            values[0][0] = original + eps
            W1 = т.матрица(values)
            баар plus = loss()
            values[0][0] = original - eps
            W1 = т.матрица(values)
            баар minus = loss()
            суруй(dw1[0][0], (plus - minus) / (2 * eps))
        "#;
        let output = run_capture(source).unwrap();
        let gradients: Vec<f64> = output[0]
            .split_whitespace()
            .map(|n| n.parse().unwrap())
            .collect();
        assert!(gradients[0].abs() > 1e-6);
        assert!((gradients[0] - gradients[1]).abs() < 1e-8, "{gradients:?}");
    }

    #[test]
    fn actual_xor_example_trains_both_layers_and_predicts_all_four_cases() {
        let output = run_capture(include_str!("../../../examples/xor.taas")).unwrap();
        let before: f64 = output[0].strip_prefix("До: ").unwrap().parse().unwrap();
        let after: f64 = output[1].strip_prefix("После: ").unwrap().parse().unwrap();
        assert!(
            after < 0.001 && after < before / 100.0,
            "{before} -> {after}"
        );
        for (line, expected) in
            output[2..]
                .iter()
                .zip(["[0, 0] -> 0", "[0, 1] -> 1", "[1, 0] -> 1", "[1, 1] -> 0"])
        {
            assert!(line.starts_with(expected), "{line}");
        }
        assert_eq!(output.len(), 6);
    }
}

#[cfg(test)]
mod logical_symbol_tests {
    use super::*;

    fn checked(source: &str) -> Vec<String> {
        let output = run_capture(source).unwrap();
        let bytes = taas_bytecode::package::encode(&taas_bytecode::package::Package {
            entry: compile(source).unwrap(),
            modules: std::collections::BTreeMap::new(),
        })
        .unwrap();
        let mut vm = Vm::new(true);
        vm.run(taas_bytecode::package::decode(&bytes).unwrap().entry)
            .unwrap();
        assert_eq!(output, vm.take_output());
        output
    }

    #[test]
    fn symbols_and_words_mix_with_identical_precedence_and_leave_inequality_intact() {
        assert_eq!(
            checked(
                r#"
            суруй(сөп || сыыһа && сыыһа, сөп эбэтэр сыыһа уонна сыыһа)
            суруй(!0 == сөп, буолбатах 0 == сөп)
            суруй(!!0, !(2 < 3), 2 != 3)
            суруй(!сыыһа уонна (сыыһа || сөп))
            баар a = 2
            баар n = 3
            арай a n-тан кыра && !сыыһа буоллаҕына { суруй("кыра") }
        "#
            ),
            vec!["сөп сөп", "сөп сөп", "сыыһа сыыһа сөп", "сөп", "кыра"]
        );
    }

    #[test]
    fn symbolic_logical_operators_short_circuit_and_return_booleans() {
        assert_eq!(
            checked(
                r#"
            баар calls = 0
            үлэ touch() { calls += 1; биэр 5 }
            суруй(0 && touch(), 1 || touch(), calls)
            суруй(1 && touch(), 0 || touch(), calls)
            суруй(сыыһа && (1 / 0), сөп || (1 / 0))
            баар r = {"сөп": сыыһа}
            өскөтүн !r.сөп || touch() буоллаҕына { суруй(calls) }
        "#
            ),
            vec!["сыыһа сөп 0", "сөп сөп 2", "сыыһа сөп", "2"]
        );
    }

    #[test]
    fn lone_ampersand_pipe_and_incomplete_symbol_sequences_are_errors() {
        for source in [
            "сөп & сыыһа",
            "сөп | сыыһа",
            "сөп &&",
            "сөп ||",
            "сөп &&& сыыһа",
            "сөп ||| сыыһа",
            "!",
        ] {
            assert!(compile(source).is_err(), "{source}");
        }
    }
}

#[cfg(test)]
mod named_neural_pass_tests {
    use super::*;

    #[test]
    fn actual_backward_pass_preserves_parameters_and_matches_numerical_gradient() {
        let definitions = include_str!("../../../examples/xor.taas")
            .split("суруй(f\"До:")
            .next()
            .unwrap();
        let source = format!(
            "{}\n{}",
            definitions,
            r#"
            баар before = f"{W1}|{b1}|{W2}|{b2}"
            баар cache = инники_барыы(X)
            баар grad = төттөрү_барыы(cache, Y)
            суруй(before == f"{W1}|{b1}|{W2}|{b2}")
            баар values = т.массив(W1)
            баар original = values[0][0]
            баар eps = 0.00001
            values[0][0] = original + eps
            W1 = т.матрица(values)
            баар plus = т.сыыһа(инники_барыы(X).тахсыы, Y)
            values[0][0] = original - eps
            W1 = т.матрица(values)
            баар minus = т.сыыһа(инники_барыы(X).тахсыы, Y)
            values[0][0] = original
            W1 = т.матрица(values)
            суруй(grad.dw1[0][0], (plus - minus) / (2 * eps))
            обновить_веса(grad, rate)
            суруй(before != f"{W1}|{b1}|{W2}|{b2}")
        "#
        );
        let output = run_capture(&source).unwrap();
        assert_eq!(output[0], "сөп");
        let values: Vec<f64> = output[1]
            .split_whitespace()
            .map(|n| n.parse().unwrap())
            .collect();
        assert!(values[0].abs() > 1e-6);
        assert!((values[0] - values[1]).abs() < 1e-8, "{values:?}");
        assert_eq!(output[2], "сөп");
    }
}

#[cfg(test)]
mod matrix_operator_tests {
    use super::*;

    fn checked(code: &str) -> Vec<String> {
        let source = format!("киллэр \"тензор\" т; {code}");
        let expected = run_capture(&source).unwrap();
        let bytes = taas_bytecode::package::encode(&taas_bytecode::package::Package {
            entry: compile(&source).unwrap(),
            modules: std::collections::BTreeMap::new(),
        })
        .unwrap();
        let mut vm = Vm::new(true);
        vm.run(taas_bytecode::package::decode(&bytes).unwrap().entry)
            .unwrap();
        assert_eq!(expected, vm.take_output());
        expected
    }

    #[test]
    fn products_hadamard_bias_scalar_operations_and_precedence_are_distinct() {
        assert_eq!(
            checked(
                r#"
            баар A = т.матрица([[1, 2], [3, 4]])
            баар B = т.матрица([[5, 6], [7, 8]])
            баар b = т.матрица([[10, 20]])
            суруй(A @ B, A * B)
            суруй(A @ B + b, A + b)
            суруй(A + 1, 1 + A, 1 - A, -A)
            суруй(A * 2, 2 * A, A / 2)
            суруй(A @ B * 2 == (A @ B) * 2)
            суруй(A @ B.T == A @ (B.T))
        "#
            ),
            vec![
                "[[19, 22], [43, 50]] [[5, 12], [21, 32]]",
                "[[29, 42], [53, 70]] [[11, 22], [13, 24]]",
                "[[2, 3], [4, 5]] [[2, 3], [4, 5]] [[0, -1], [-2, -3]] [[-1, -2], [-3, -4]]",
                "[[2, 4], [6, 8]] [[2, 4], [6, 8]] [[0.5, 1], [1.5, 2]]",
                "сөп",
                "сөп"
            ]
        );
    }

    #[test]
    fn matrix_shape_indexing_transpose_and_iteration_are_readable() {
        assert_eq!(
            checked(
                r#"
            баар A = т.матрица([[1, 2, 3], [4, 5, 6]])
            суруй(A.форма, A.строки, A.столбцы, A[1][2], уһуна(A), уһуна(A[0]))
            суруй(A.T, A.T.T == A)
            хас row иһигэр A { суруй(row) }
            хас i, row иһигэр нүөмэрдээ(A, 1) { суруй(i, row[0]) }
            хас value иһигэр A[0] { суруй(value) }
            суруй(f"матрица={A}")
        "#
            ),
            vec![
                "[2, 3] 2 3 6 2 3",
                "[[1, 4], [2, 5], [3, 6]] сөп",
                "[1, 2, 3]",
                "[4, 5, 6]",
                "1 1",
                "2 4",
                "1",
                "2",
                "3",
                "матрица=[[1, 2, 3], [4, 5, 6]]"
            ]
        );
    }

    #[test]
    fn wrappers_copy_input_and_compound_updates_preserve_earlier_values() {
        assert_eq!(
            checked(
                r#"
            баар source = [[1, 2]]
            баар W = т.матрица(source)
            баар saved = W
            source[0][0] = 100
            баар copy = т.массив(W)
            copy[0][1] = 200
            W += 1
            W *= 2
            W -= 1
            W /= 3
            суруй(W, saved, saved[0][0])
            баар shape = W.форма
            shape[0] = 99
            суруй(W.форма)
        "#
            ),
            vec!["[[1, 1.6666666666666667]] [[1, 2]] 1", "[1, 2]"]
        );
    }

    #[test]
    fn native_functions_propagate_matrix_type_and_legacy_arrays_still_work() {
        assert_eq!(
            checked(
                r#"
            баар A = т.матрица([[1, 2], [3, 4]])
            суруй((A + т.матрица([[1, 1]])).форма)
            суруй(т.сигмоида(A).форма, т.производная_сигмоиды(A).форма)
            суруй(т.relu(A).форма, т.производная_relu(A).форма)
            суруй(т.сумма_строк(A).форма, (A * 2).форма)
            суруй(т.транспонировать(A).форма, т.поэлементно_умножить(A, A).форма)
            суруй(т.сыыһа(A, A))
            баар legacy = т.нули(1, 2)
            legacy[0][0] = 7
            суруй(legacy, т.матрица([[1, 2]]) @ т.матрица([[3], [4]]))
        "#
            ),
            vec![
                "[2, 2]",
                "[2, 2] [2, 2]",
                "[2, 2] [2, 2]",
                "[1, 2] [2, 2]",
                "[2, 2] [2, 2]",
                "0",
                "[[7, 0]] [[11]]"
            ]
        );
    }

    #[test]
    fn invalid_matrix_operations_reject_implicit_array_coercion_and_mutation() {
        for expression in [
            "A + [[1,2]]",
            "[[1,2]] + A",
            "[[1,2]] @ [[1],[2]]",
            "A @ 2",
            "A @ A",
            "A * т.матрица([[1],[2]])",
            "A / 0",
            "A / A",
            "A + сөп",
            "A[-1]",
            "A[1]",
            "A[0][2]",
            "A[0][0.0]",
            "A[0][0] = 7",
            "A[0][0] += 1",
            "A[0] = [3,4]",
        ] {
            let source = format!("киллэр \"тензор\" т; баар A = т.матрица([[1,2]]); {expression}");
            assert!(run_source(&source).is_err(), "{expression}");
        }
        assert!(run_source("[[1,2]] * [[3,4]]").is_err());
        assert!(run_source("киллэр \"тензор\" т; т.матрица([])").is_err());
        assert!(run_source("киллэр \"тензор\" т; т.матрица([[1], [2,3]])").is_err());
    }

    #[test]
    fn removed_tensor_arithmetic_is_not_exported_and_array_append_still_works() {
        let module = stdlib::tensor::build();
        let Value::Module(module) = module else {
            panic!("module")
        };
        let exports = module.exports.lock().unwrap();
        for name in ["эп", "көҕүрэт", "төгүллээ"] {
            assert!(!exports.contains_key(name), "{name}");
        }
        drop(exports);
        assert_eq!(
            run_capture("баар a = []; эп(a, 5); суруй(a)").unwrap(),
            vec!["[5]"]
        );
    }

    #[test]
    fn matmul_compound_assignment_updates_variables_and_containers_once() {
        let src = r#"
киллэр "тензор" т курдук
баар A = т.матрица([[1, 2], [3, 4]])
баар B = т.матрица([[2, 0], [1, 2]])
A @= B
суруй(A)

баар d = {"m": т.матрица([[1, 2]])}
d.m @= т.матрица([[3], [4]])
суруй(d.m)

баар calls = 0
үлэ idx() { calls += 1; биэр 0 }
баар arr = [т.матрица([[2, 1]])]
arr[idx()] @= т.матрица([[5], [6]])
суруй(calls, arr[0])
"#;
        assert_eq!(
            run_capture(src).unwrap(),
            vec!["[[4, 4], [10, 8]]", "[[11]]", "1 [[16]]"]
        );
        assert!(
            run_source("киллэр \"тензор\" т; тыытыллабат A = т.матрица([[1]]); A @= A").is_err()
        );
    }

    #[test]
    fn large_i64_comparisons_and_mixed_float_equality_are_exact() {
        let src = r#"
баар a = 9007199254740992
баар b = 9007199254740993
баар f = 9007199254740992.0
суруй(a < b, b > a, a <= b, b >= a, a == b, a != b)
суруй(a == f, b == f, b > f, f < b, b <= f, f >= b)
суруй(f иһигэр a..b, f иһигэр b..=b, 9223372036854775807 < 9223372036854775808.0)
суруй(-9223372036854775807 - 1 == -9223372036854775808.0)
"#;
        assert_eq!(
            run_capture(src).unwrap(),
            vec![
                "сөп сөп сөп сөп сыыһа сөп",
                "сөп сыыһа сөп сөп сыыһа сыыһа",
                "сөп сыыһа сөп",
                "сөп",
            ]
        );
    }
}

#[cfg(test)]
mod contextual_import_alias_tests {
    use super::*;

    #[test]
    fn alias_suffix_works_with_native_modules_and_keyword_named_members() {
        let output = run_capture(
            r#"
            киллэр "тензор" т курдук
            суруй(т.сыыһа([[1]], [[0]]))
            киллэр "строка" с курдук
            суруй(с.нижний("САХА"))
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["1", "саха"]);
    }

    #[test]
    fn suffix_is_contextual_optional_and_does_not_consume_the_next_line() {
        let output = run_capture(
            r#"
            баар курдук = 7
            киллэр "тензор" т
            курдук += 1
            суруй(курдук, т.нули(1, 1))
        "#,
        )
        .unwrap();
        assert_eq!(output, vec!["8 [[0]]"]);
        assert_eq!(
            run_capture("киллэр \"тензор\" курдук; суруй(курдук.нули(1, 1))").unwrap(),
            vec!["[[0]]"]
        );
    }
}

#[cfg(test)]
mod removed_arithmetic_word_tests {
    use super::*;
    use taas_frontend::lexer::{Lexer, token::TokenKind};

    #[test]
    fn old_arithmetic_words_are_identifiers_and_comparisons_remain_supported() {
        let tokens = Lexer::new("эбии көҕүрэт төгүл түҥэт").tokenize().unwrap();
        assert!(
            tokens[..4]
                .iter()
                .all(|token| matches!(token.kind, TokenKind::Ident(_)))
        );
        assert_eq!(run_capture("баар эбии = 7; суруй(эбии, 2 + 3, 5 - 2, 2 * 3, 6 / 2); арай 2 3-тан кыра буоллаҕына суруй(1)").unwrap(), vec!["7 5 3 6 3", "1"]);
        for name in ["эп", "көҕүрэт", "төгүллээ"] {
            assert!(run_source(&format!("киллэр \"тензор\" т; т.{name}([[1]], [[2]])")).is_err());
        }
    }
}

#[test]
fn cpu_annotations_guard_parameters_returns_and_captured_assignments() {
    let valid = include_str!("../../../examples/types.taas");
    assert_eq!(run_capture(valid).unwrap(), vec!["6"]);

    for (source, expected) in [
        ("баар x: БЧ64 = 1.0", "БЧ64"),
        ("баар x: УЧ64 = 1", "УЧ64"),
        ("баар x: Логика = 1", "Логика"),
        ("баар x: БЧ64 = 1; үлэ f() { x = 1.0 }; f()", "БЧ64"),
        ("үлэ f(x: БЧ64) { биэр x }; f(1.0)", "Параметр"),
        ("үлэ f(x: БЧ64) { x = 1.0 }; f(1)", "БЧ64"),
        ("үлэ f(): БЧ64 { биэр 1.0 }; f()", "Возвращаемое значение"),
        ("үлэ f(): БЧ64 { баар x = 1 }; f()", "Возвращаемое значение"),
        (
            "үлэ f() { баар x: БЧ64 = 1; үлэ g() { x += 2.0 }; g() }; f()",
            "БЧ64",
        ),
    ] {
        let error = run_capture(source).expect_err(source);
        assert!(error.contains(expected), "{source}: {error}");
    }
}

#[test]
fn float32_rounds_each_operation_and_preserves_its_type() {
    let source = r#"
        баар x: УЧ32 = УЧ32(16777216)
        x += УЧ32(1)
        суруй((x - УЧ32(16777216)) == УЧ32(0))
        баар y: УЧ32 = -УЧ32(3) * УЧ32(0.5) / УЧ32(2)
        баар wide: УЧ64 = УЧ64(y)
        суруй(wide, y < УЧ32(0))
        суруй(f"УЧ32: {y}")
    "#;
    let values = run_capture(source).unwrap();
    // Check the numeric result separately from the language's boolean display spelling.
    assert_eq!(
        values,
        run_capture(r#"суруй(1 == 1); суруй(-0.75, 1 == 1); суруй("УЧ32: -0.75")"#).unwrap()
    );
}

#[test]
fn float32_rejects_implicit_numeric_conversions() {
    for source in [
        "баар x: УЧ32 = 0.5",
        "баар x: УЧ64 = УЧ32(0.5)",
        "суруй(УЧ32(2) + 1)",
        "суруй(УЧ32(2) / 2.0)",
        "суруй(УЧ32(2) < 3.0)",
        "суруй(УЧ32(2) / УЧ32(0))",
        r#"суруй(УЧ32("2"))"#,
        "суруй(УЧ32())",
    ] {
        assert!(run_capture(source).is_err(), "{source}");
    }
}

#[test]
fn float32_vectors_support_swizzles_indexing_and_broadcast() {
    let source = r#"
        баар uv: хайы2<УЧ32> = хайы2<УЧ32>(УЧ32(0.25), УЧ32(0.75))
        баар result: хайы4<УЧ32> = хайы4<УЧ32>(uv.gr, uv[0], УЧ32(1))
        result *= УЧ32(2)
        суруй(result)
        суруй((УЧ32(2) - result).zw)
        суруй(-хайы3<УЧ32>())
        суруй(хайы2<УЧ32>(УЧ32(2)) / хайы2<УЧ32>(УЧ32(4)))
    "#;
    assert_eq!(
        run_capture(source).unwrap(),
        [
            "(1.5, 0.5, 0.5, 2)",
            "(1.5, 0)",
            "(-0, -0, -0)",
            "(0.5, 0.5)"
        ]
    );
}

#[test]
fn float32_vectors_reject_wrong_shapes_and_component_types() {
    for source in [
        "баар v: хайы2<УЧ32> = хайы3<УЧ32>()",
        "суруй(хайы2<УЧ32>(0.5))",
        "суруй(хайы3<УЧ32>(хайы2<УЧ32>()))",
        "суруй(хайы2<УЧ32>() + хайы4<УЧ32>())",
        "суруй(хайы2<УЧ32>().z)",
        "суруй(хайы2<УЧ32>().xr)",
        "суруй(хайы2<УЧ32>()[-1])",
        "баар v = хайы2<УЧ32>(); v[0] = УЧ32(1)",
    ] {
        assert!(run_capture(source).is_err(), "{source}");
    }
}

#[test]
fn vector_component_writes_rebind_values_and_preserve_dict_aliases() {
    let source = r#"
        баар дьү: хайы4<УЧ32> = хайы4<УЧ32>(УЧ32(1))
        баар copy = дьү
        үлэ edit() { дьү.r = УЧ32(0.5) }
        edit()
        дьү.g *= УЧ32(0.25)
        дьү.b = УЧ32(0.75)
        суруй(дьү.b, дьү, copy)
        тыытыллабат d = {"r": 1}
        баар alias = d
        d.r += 2
        alias.r = 4
        суруй(d.r)
    "#;
    assert_eq!(
        run_capture(source).unwrap(),
        ["0.75 (0.5, 0.25, 0.75, 1) (1, 1, 1, 1)", "4"]
    );
}

#[test]
fn vector_component_writes_reject_invalid_targets() {
    for source in [
        "тыытыллабат v = хайы2<УЧ32>(); v.r = УЧ32(1)",
        "баар v = хайы2<УЧ32>(); v.b = УЧ32(1)",
        "баар v = хайы2<УЧ32>(); v.rg = УЧ32(1)",
        "баар v = хайы2<УЧ32>(); v.r = 1.0",
    ] {
        assert!(run_capture(source).is_err(), "{source}");
    }
}

#[test]
fn matrix2_applies_column_major_transform() {
    let source = r#"
        үлэ применить(m: матрица2<УЧ32>, v: хайы2<УЧ32>): хайы2<УЧ32> { биэр m @ v }
        баар m = матрица2<УЧ32>(хайы2<УЧ32>(УЧ32(1), УЧ32(2)), хайы2<УЧ32>(УЧ32(3), УЧ32(4)))
        суруй(применить(m, хайы2<УЧ32>(УЧ32(2), УЧ32(3))))
    "#;
    assert_eq!(run_capture(source).unwrap(), ["(11, 16)"]);
    for source in [
        "суруй(матрица2<УЧ32>(хайы3<УЧ32>(), хайы2<УЧ32>()))",
        "суруй(матрица2<УЧ32>(хайы2<УЧ32>(), хайы2<УЧ32>()) @ хайы3<УЧ32>())",
        "суруй(матрица2<УЧ32>(хайы2<УЧ32>(), хайы2<УЧ32>()) * хайы2<УЧ32>())",
    ] {
        assert!(run_capture(source).is_err(), "{source}");
    }
}

#[cfg(test)]
mod sakha_syntax_tests {
    use super::*;

    #[test]
    fn ablative_and_tense_vowel_harmony_work_without_breaking_subtraction() {
        let out = run_capture(
            r#"
            баар оҕо = 10
            баар күн = 5
            баар булт = 8
            баар а = 3
            арай а оҕо-ттон кыра буоллаҕына суруй("ттон")
            арай оҕо күн-нэн улахан буоллаҕына суруй("нэн")
            арай булт күн-тэн улахан буоллаҕына суруй("тэн")
            арай а булт-тан кыра буоллаҕына суруй("тан")
            арай 12 10-тон улахан буоллаҕына суруй("тон")
            арай 1 4-төн кыра буоллаҕына суруй("төн")
            арай 2 5-дэн кыра буоллаҕына суруй("дэн")
            арай 6 3-дан улахан буоллаҕына суруй("дан")

            // Граница слова: a-танк остаётся вычитанием переменной танк
            баар танк = 2
            суруй(оҕо-танк)

            // Сингармонизм суффиксов времени (-бүт, -бут, -пыт, -мит, -мүт)
            үлэ көр(x) { биэр x + 1 }
            үлэ оҥор(x) { биэр x * 2 }
            үлэ сап(x) { биэр x + 10 }
            үлэ кэм(x) { биэр x - 1 }
            суруй((4)көр-бүт, (3)оҥор-бут, (2)сап-пыт, (5)кэм-мит)
        "#,
        )
        .unwrap();
        assert_eq!(
            out,
            vec!["ттон", "нэн", "тэн", "тан", "тон", "төн", "дэн", "дан", "8", "5 6 12 4"]
        );
    }

    #[test]
    fn hyphenated_ranges_work_in_membership_loops_match_and_alongside_comparisons() {
        let out = run_capture(
            r#"
            баар балык = 2
            баар эт = 4
            суруй(3 иһигэр 0-ттан 6 дылы, 7 иһигэр 0-ттан 6 дылы)
            суруй(3 иһигэр (балык-тан эт дылы))

            баар сумма = 0
            хас биирдии i иһигэр 1-тэн 4 диэри {
                сумма += i
            }
            суруй(сумма)

            арай 5 10-тан кыра уонна 3 иһигэр 1-тэн 5 дылы буоллаҕына суруй("обе")
            арай 3 иһигэр 1-тэн 5 дылы уонна 5 10-тан кыра буоллаҕына суруй("обратно")

            тал 4 {
                0-ттан 2 дылы => суруй("кыра")
                3-тэн 6 дылы => суруй("орто")
                атын => суруй("улахан")
            }
        "#,
        )
        .unwrap();
        assert_eq!(out, vec!["сөп сыыһа", "сөп", "10", "обе", "обратно", "орто"]);
    }

    #[test]
    fn postfix_negation_and_negative_conditional_work_naturally() {
        let out = run_capture(
            r#"
            баар r = {"сөп": сыыһа, "түмүк": 42}
            өскөтүн r.сөп буолбатах буоллаҕына {
                суруй("постфикс")
            }
            өскөтүн r.сөп буолбатаҕына {
                суруй("буолбатаҕына")
            } атыннык {
                суруй("өскө")
            }

            // Условное выражение с буолбатаҕына и короткое замыкание невыбранной ветки
            баар x = 0
            баар safe = арай x == 0 буолбатаҕына 10 / x атыннык 99
            баар ok = өскөтүн x == 5 буолбатаҕына "атын" атыннык "биэс"
            суруй(safe, ok)

            // Постпозиционное буолбатах со сравнениями, принадлежностью и логикой
            суруй(
                1 == 2 буолбатах,
                5 иһигэр [1, 2, 3] буолбатах,
                10 5-тэн кыра буолбатах,
                сыыһа буолбатах уонна сыыһа буолбатах,
                сөп буолбатах == сыыһа
            )

            // Перенос строки не склеивает префиксное буолбатах с предыдущей строкой
            баар z = 1
            буолбатах сыыһа
            суруй(z)
        "#,
        )
        .unwrap();
        assert_eq!(
            out,
            vec![
                "постфикс",
                "буолбатаҕына",
                "99 атын",
                "сөп сөп сөп сөп сөп",
                "1"
            ]
        );
        for bad in [
            "өскөтүн 1 2 тэҥ буолбатах буолбатаҕына { суруй(1) }",
            "баар x = сөп\nөскөтүн x буолбатах буолбатаҕына { суруй(1) }",
            "суруй(1 == 2 буолбатах буолбатах)",
        ] {
            let err = run_capture(bad).unwrap_err();
            assert!(
                err.contains("буолбатах"),
                "expected clear double-negation syntax error for `{bad}`, got: {err}"
            );
        }
        // Символическое '!' остаётся только префиксным
        assert!(compile("баар x = сөп !").is_err());
    }

    #[test]
    fn has_biirdii_is_optional_and_contextual() {
        let out = run_capture(
            r#"
            баар биирдии = 100
            баар тиһик = []
            хас биирдии x иһигэр [1, 2, 3] {
                эп(тиһик, x * 2)
            }
            баар пары = ""
            хас биирдии k, v иһигэр {"а": 1, "б": 2} {
                пары += f"{k}={v};"
            }
            баар с = 0
            хас биирдии иһигэр [4, 5] {
                с += биирдии
            }
            суруй(биирдии, тиһик, пары, с)
        "#,
        )
        .unwrap();
        assert_eq!(out, vec!["100 [2, 4, 6] а=1;б=2; 9"]);
    }
}
