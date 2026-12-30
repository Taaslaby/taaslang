use taas_bytecode::value::Value;
use taas_vm::Vm;

fn execute(src: &str, fast: bool, limit: Option<u64>) -> (String, Vec<String>, String) {
    let code = taas_bytecode::compile_source_named(src, "<native-test>").expect("compile");
    let mut vm = Vm::new(true);
    vm.set_numeric_fast_path(fast);
    vm.set_step_limit(limit);
    let result = match vm.run(code) {
        Ok(Value::Float(x)) => format!("f64 {:016x}", x.to_bits()),
        Ok(Value::Float32(x)) => format!("f32 {:08x}", x.to_bits()),
        result => format!("{result:?}"),
    };
    let diagnostic = vm.last_diagnostic().map(|d| d.render()).unwrap_or_default();
    (result, vm.take_output(), diagnostic)
}

#[test]
fn same_ast_semantics_in_sakha_and_english() {
    let english = r#"
fn sum(n) {
    let i = 0
    let total = 0
    while i < n {
        i += 1
        if i == 2 { continue }
        if i > 5 { break }
        total += i
    }
    return total
}
const r = {"if": 42, "not": "if fn let"}
суруй(sum(20), r.if, r.not)
if not false and (true or 1 / 0 == 0) { суруй("сөп") } else { суруй("сыыһа") }
суруй(f"if fn let {not false}")
// while not let
"#;
    let sakha = r#"
үлэ sum(n) {
    баар i = 0
    баар total = 0
    i < n тухары {
        i += 1
        өскөтүн i == 2 буоллаҕына { салҕаа }
        өскөтүн i > 5 буоллаҕына { тохтоо }
        total += i
    }
    биэр total
}
тыытыллыбат r = {"if": 42, "not": "if fn let"}
суруй(sum(20), r.if, r.not)
өскөтүн буолбатах сыыһа уонна (сөп эбэтэр 1 / 0 == 0) буоллаҕына { суруй("сөп") } атыннык { суруй("сыыһа") }
суруй(f"if fn let {буолбатах сыыһа}")
"#;
    let (a, out, error) = execute(english, true, Some(10000));
    assert!(error.is_empty(), "{error}");
    assert_eq!((a, out, error), execute(sakha, true, Some(10000)));
    assert!(taas_vm::compile("өскөтүн сөп { суруй(1) }").is_err());
    assert!(taas_vm::compile("if true { суруй(1) }").is_ok());
}

#[test]
fn numeric_dispatch_differential_including_errors_and_budget() {
    for src in [
        "fn f(a,b) { return a+b } return f(4,5)",
        "fn f(a,b) { return a-b } return f(4,5)",
        "fn f(a,b) { return a*b } return f(4,5)",
        "fn f(a,b) { return a/b } return f(-4,5)",
        "fn f(a,b) { return a%b } return f(-4,5)",
        "fn f(a,b) { return a+b } return f(1.0,2.0)",
        "fn f(a,b) { return a+b } return f(УЧ32(1.25),УЧ32(2.5))",
        "fn f(a,b) { return a/b } return f(4,0)",
        "fn f(a,b) { return a+b } return f(9223372036854775807,1)",
        "fn f(a,b) { return a*b } return f(9223372036854775807,2)",
        "fn f(a,b) { return a+b } return f(\"саха\",7)",
        "fn f(a,b) { return a+b } return f(УЧ32(1),2.0)",
        "fn f(a) { return a+2 } return f(7)",
        "fn f(a) { while a<12 { a += 1 } return a } return f(0)",
    ] {
        let expected = execute(src, false, None);
        assert_eq!(expected, execute(src, true, None), "{src}");
        for limit in 0..45 {
            assert_eq!(
                execute(src, false, Some(limit)),
                execute(src, true, Some(limit)),
                "{src}, limit {limit}"
            );
        }
    }
}

#[test]
fn limit_still_stops_infinite_loop_with_fast_path_enabled() {
    let (_, _, error) = execute("fn f(a) { while true {a+=1} } f(0)", true, Some(1000));
    assert!(error.contains("1000"), "{error}");
}
