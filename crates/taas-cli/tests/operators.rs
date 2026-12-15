use std::{
    io::Write,
    process::{Command, Stdio},
};

#[test]
fn native_repl_runs_spoken_comparisons_and_negation_without_eager_side_effects() {
    let mut child = Command::new(env!("CARGO_BIN_EXE_taas"))
        .arg("repl")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    child.stdin.take().unwrap().write_all(concat!(
        "суруй(7 -2 < 6, 8 1+2+3+4 кыра, 2 (1+2)-тан кыра, 2 2 тэҥ < 3)\n",
        "үлэ f(x,y) { биэр {\"кыра\": [x+y]} }\n",
        "суруй(2 (f(1, 2).кыра[0] + 4)-төн кыра, f(1, 2).кыра[0] 4 кыра)\n",
        "суруй(!суох, !!сөп, буолбатах буолбатах сыыһа, сыыһа буолбатах, (сөп буолбатах) буолбатах)\n",
        "баар a = сөп; баар b = сыыһа; суруй(a && !a, a || !a, b && !b, b || !b)\n",
        "суруй(!(a && b) == ((!a) || (!b)), !(a || b) == ((!a) && (!b)))\n",
        "суруй(!1 == 2, !(1 == 2), 1 == 2 буолбатах, сыыһа || сөп && сөп)\n",
        "баар calls = 0; үлэ bump() { calls += 1; биэр сөп }\n",
        "суруй(сыыһа && bump(), сөп || bump(), сыыһа && (1 / 0), сөп || (1 / 0), calls)\n",
        "суруй(сөп && bump(), сыыһа || bump(), calls)\n",
        "арай сыыһа буолбатаҕына { суруй(17) } атыннык { суруй(99) }\n",
        "арай (сөп буолбатах) буолбатаҕына { суруй(23) }\n",
        "арай сөп буолбатаҕына { суруй(99) } атыннык { суруй(27) }\n",
        "exit\n",
    ).as_bytes()).unwrap();
    let result = child.wait_with_output().unwrap();
    assert!(result.status.success());
    assert!(
        result.stderr.is_empty(),
        "{}",
        String::from_utf8_lossy(&result.stderr)
    );
    let out = String::from_utf8(result.stdout).unwrap();
    let values: Vec<_> = out
        .lines()
        .filter_map(|line| line.strip_prefix("taas> "))
        .map(|s| s.trim_start_matches("taas> "))
        .filter(|s| !s.is_empty())
        .collect();
    assert_eq!(
        values,
        [
            "сөп сөп сөп сыыһа",
            "сөп сөп",
            "сөп сөп сыыһа сөп сөп",
            "сыыһа сөп сыыһа сөп",
            "сөп сөп",
            "сыыһа сөп сөп сөп",
            "сыыһа сөп сыыһа сөп 0",
            "сөп сөп 2",
            "17",
            "23",
            "27",
        ]
    );
}
