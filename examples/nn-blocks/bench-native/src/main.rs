use std::{hint::black_box, time::Instant};
use taas_bytecode::value::FunctionObj;
use taas_studio_runtime::StudioRuntime;
use taas_vm::Vm;

const SOURCE: &str = include_str!("../../xor-nn.taas");
const STEPS: u64 = 100_000;
const WARMUP: usize = 10;
const SAMPLES: usize = 31;

fn vm_with_limit(limit: u64) -> Vm {
    let mut vm = Vm::new(true);
    vm.set_step_limit(Some(limit));
    vm
}

fn minimum_steps(function: &FunctionObj) -> u64 {
    let (mut low, mut high) = (0, STEPS);
    assert!(vm_with_limit(high).run(function.clone()).is_ok());
    while high - low > 1 {
        let middle = (low + high) / 2;
        match vm_with_limit(middle).run(function.clone()) {
            Ok(_) => high = middle,
            Err(error) => {
                assert!(error.contains("[тыын]"), "{error}");
                low = middle;
            }
        }
    }
    high
}

fn summarize(label: &str, values: &mut [f64]) {
    values.sort_by(f64::total_cmp);
    let p95 = (values.len() * 95).div_ceil(100) - 1;
    println!("{label}: median {:.4} ms; p95 {:.4} ms", values[values.len() / 2], values[p95]);
}

fn main() {
    // Match the source filename used by Studio to compare the same path.
    let f = taas_bytecode::compile_source_named(SOURCE, "блоктар.taas").unwrap();
    let mut sample_a = Vec::with_capacity(SAMPLES);
    let mut sample_b = Vec::with_capacity(SAMPLES);
    for i in 0..WARMUP + SAMPLES {
        let start = Instant::now();
        let data = black_box(StudioRuntime::run(black_box(SOURCE)));
        let total = start.elapsed().as_secs_f64() * 1_000.0;
        assert!(data.contains(r#""ok":true"#), "{data}");
        assert!(data.contains("XOR 0 1 -> 1"), "{data}");

        let mut vm = vm_with_limit(STEPS);
        let fresh = f.clone();
        let start = Instant::now();
        black_box(vm.run(black_box(fresh))).unwrap();
        let execute = start.elapsed().as_secs_f64() * 1_000.0;
        assert!(vm.take_output().iter().any(|line| line.starts_with("XOR 1 0 -> 1")));

        if i >= WARMUP {
            sample_a.push(total);
            sample_b.push(execute);
        }
    }
    println!("{WARMUP} warmups, {SAMPLES} samples; 70 epochs / 280 SGD updates; threshold 0.5");
    println!("VM instruction budget: {} / {STEPS}", minimum_steps(&f));
    summarize("Native release (compile + VM + Rust JSON)", &mut sample_a);
    summarize("Native release (only Vm::run, with captured output)", &mut sample_b);
}