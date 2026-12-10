pub mod builtins;
pub mod runtime;

pub use runtime::Vm;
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
            өскөтүн саас >= 14 {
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
                өскөтүн n <= 1 {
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
                биэр x төгүл 2 эбии 1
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

            көмүллүбэтэх суох буоллун
        "#;
        let out = run_capture(code).unwrap();
        assert_eq!(out, vec!["41", "41", "[7]", "10"]);
    }

    #[test]
    fn test_class_perceptron() {
        let code = include_str!("../../../examples/perceptron.taas");
        let out = run_capture(code).unwrap();
        assert_eq!(
            out,
            vec![
                "[0, 0] -> 0",
                "[0, 1] -> 0",
                "[1, 0] -> 0",
                "[1, 1] -> 1",
            ]
        );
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
                    өскөтүн k <= 1 { биэр 1 }
                    биэр k * фак(k - 1)
                }
                биэр фак(5)
            }
            суруй(тас2())

            баар тиһик = []
            баар i = 0
            тухары i < 3 {
                баар j = i * 10
                үлэ көр() { биэр j }
                эп(тиһик, көр)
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
}
