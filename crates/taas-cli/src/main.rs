use std::env;
use std::fs;
use std::io::{self, Write};
use std::process;

use taas_vm::Vm;

fn print_usage() {
    eprintln!("TaasLang (.taas) — Сахалыы программалааһын тыла");
    eprintln!("Туттуллуута:");
    eprintln!("  taas <файл.taas>          — программаны ыытыы");
    eprintln!("  taas disasm <файл.taas>   — байткоду көрдөрүү");
    eprintln!("  taas repl                 — интерактивнай режим");
}

fn run_repl() {
    println!(
        "TaasLang {} REPL (тахсарга: 'таҕыс' эбэтэр Ctrl+C)",
        env!("CARGO_PKG_VERSION")
    );
    let mut vm = Vm::new(false);
    let stdin = io::stdin();
    let mut line = String::new();
    loop {
        print!("taas> ");
        let _ = io::stdout().flush();
        line.clear();
        if stdin.read_line(&mut line).unwrap_or(0) == 0 {
            break;
        }
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if trimmed == "таҕыс" || trimmed == "exit" {
            break;
        }
        match taas_vm::compile(trimmed) {
            Ok(func) => {
                if let Err(e) = vm.run(func) {
                    eprintln!("Толоруу сыыһата: {}", e);
                }
            }
            Err(e) => eprintln!("{}", e),
        }
    }
}

fn main() {
    let args: Vec<String> = env::args().collect();
    if args.len() < 2 {
        print_usage();
        process::exit(1);
    }

    match args[1].as_str() {
        "repl" => run_repl(),
        "disasm" => {
            if args.len() < 3 {
                print_usage();
                process::exit(1);
            }
            let src = fs::read_to_string(&args[2]).unwrap_or_else(|e| {
                eprintln!("Файлы ааҕарга сыыһа '{}': {}", args[2], e);
                process::exit(1);
            });
            match taas_vm::compile(&src) {
                Ok(func) => println!("{}", func.chunk.disassemble(&args[2])),
                Err(e) => {
                    eprintln!("{}", e);
                    process::exit(1);
                }
            }
        }
        path => {
            let src = fs::read_to_string(path).unwrap_or_else(|e| {
                eprintln!("Файлы ааҕарга сыыһа '{}': {}", path, e);
                process::exit(1);
            });
            if let Err(e) = taas_vm::run_source(&src) {
                eprintln!("{}", e);
                process::exit(1);
            }
        }
    }
}
